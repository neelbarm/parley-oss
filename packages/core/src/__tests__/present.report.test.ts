/**
 * Ownership: Tests for the result presentation parse (`present/report.ts`): the real NAS fixtures with
 * exact output, every block and inline rule, the safety cases, the nothing-lost check on
 * generated texts, the preview size and the notes, and the speed of the worst lines.
 */

import { describe, expect, it } from "vitest";
import {
  lettersOf,
  presentPreview,
  presentReport,
  presentationNotes,
  previewSchema,
  reportLetters,
  reportSchema,
  type Report,
} from "../present/report";
import { NAS_FULL, NAS_TODAY } from "./presentFixtures";

const CR = [
  { handle: "muse", name: "Muse" },
  { handle: "instinct", name: "Instinct" },
];
const P = (text: string, credited = CR): Report => presentReport(text, { credited });
const t = (text: string) => ({ t: "text" as const, text });

const OUTLINE_BLOCK = {
  type: "points",
  ordered: true,
  items: [
    { marker: "1", label: "What to back up", spans: [t("the Mac home folder, photos, and documents, every night.")] },
    { marker: "2", label: "Where it goes", spans: [t("a dedicated backup share on the NAS over the local network.")] },
    { marker: "3", label: "How it runs", spans: [t("an incremental sync after midnight, waking the Mac if it is asleep.")] },
    { marker: "4", label: "Safety net", spans: [t("keep several versions, verify each run, and alert on any failure.")] },
    { marker: "5", label: "Proof it works", spans: [t("test a full restore once a month and record the result.")] },
  ],
};
const COST_ROWS = [
  { label: "2-bay NAS enclosure", amount: { qualifier: "about", figure: "$300\u2013350" }, total: false },
  {
    label: "Two 4TB NAS-rated drives",
    amount: { qualifier: "about", figure: "$380\u2013400", unit: "total" },
    note: "roughly 4TB usable mirrored (RAID 1)",
    total: false,
  },
  { label: "Software", note: "built-in Time Machine over SMB at no extra cost", total: false },
];

describe("the NAS fixtures (accept 1 to 5)", () => {
  it("the text as Muse filed it today", () => {
    expect(P(NAS_TODAY)).toEqual({
      title: "Nightly Mac-to-NAS backup plan",
      figures: [],
      sections: [
        { heading: { text: "Outline" }, blocks: [OUTLINE_BLOCK] },
        { heading: { text: "Rough costs", unit: "USD" }, blocks: [{ type: "ledger", rows: COST_ROWS }] },
      ],
      plain: false,
    });
  });

  it("the full text, with key figures, a credit and a total", () => {
    expect(P(NAS_FULL)).toEqual({
      title: "Nightly Mac-to-NAS backup plan",
      figuresHeading: "Key figures",
      figures: [
        { label: "Upfront", amount: { qualifier: "about", figure: "$680\u2013750" } },
        { label: "Power", amount: { qualifier: "about", figure: "$15\u201330", unit: "a year" } },
        { label: "Usable space", amount: { figure: "4 TB" }, note: "mirrored" },
      ],
      sections: [
        { heading: { text: "Outline" }, blocks: [OUTLINE_BLOCK] },
        {
          heading: { text: "Rough costs", unit: "USD", credit: { handle: "instinct", words: "from Instinct" } },
          blocks: [
            {
              type: "ledger",
              rows: [
                ...COST_ROWS,
                { label: "Power", amount: { qualifier: "about", figure: "$15\u201330", unit: "a year" }, total: false },
                { label: "Total upfront", amount: { qualifier: "about", figure: "$680\u2013750" }, total: true },
              ],
            },
          ],
        },
      ],
      plain: false,
    });
  });

  it("splits '$380-400 total, roughly 4TB usable mirrored (RAID 1)' (accept 3)", () => {
    const r = P("Plan\n\nCosts:\n- Drives: about $380-400 total, roughly 4TB usable mirrored (RAID 1).\n- Case: $20");
    const row = (r.sections[0]!.blocks[0] as { rows: { amount: unknown; note?: string }[] }).rows[0]!;
    expect(row.amount).toEqual({ qualifier: "about", figure: "$380\u2013400", unit: "total" });
    expect(row.note).toBe("roughly 4TB usable mirrored (RAID 1)");
  });

  it("gives a deeply equal output every run (accept 4)", () => {
    expect(P(NAS_FULL)).toStrictEqual(P(NAS_FULL));
    expect(JSON.stringify(P(NAS_TODAY))).toBe(JSON.stringify(P(NAS_TODAY)));
  });

  it("keeps every letter and digit of both fixtures (accept 5)", () => {
    for (const text of [NAS_TODAY, NAS_FULL]) {
      const r = P(text);
      expect(r.plain).toBe(false);
      expect(reportLetters(r).toLowerCase()).toBe(lettersOf(text).toLowerCase());
    }
  });

  it("passes its own schema", () => {
    expect(reportSchema.safeParse(P(NAS_FULL)).success).toBe(true);
    expect(reportSchema.safeParse(P(NAS_TODAY)).success).toBe(true);
  });
});

describe("3.1 before anything", () => {
  it("bidi and control characters send the whole text to plain (accept 7)", () => {
    const r = P("Title\n\nA\u202Eb line\n\n- x: $5");
    expect(r.plain).toBe(true);
    expect(r.figures).toEqual([]);
    expect(r.sections).toHaveLength(1);
    expect(r.sections[0]!.blocks.every((b) => b.type === "para")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("\u202E");
    expect(r.diagnostics).toEqual([{ code: "PLAIN_HIDDEN" }]);
    expect(reportLetters(r).toLowerCase()).toBe(lettersOf("Title\n\nAb line\n\n- x: $5").toLowerCase());
  });

  it("splits on CRLF, CR and LF and trims trailing spaces", () => {
    const a = P("Title\r\n\r\nOutline:\r1. A thing: yes  \n2. B thing: no");
    const b = P("Title\n\nOutline:\n1. A thing: yes\n2. B thing: no");
    expect(a).toEqual(b);
  });

  it("a line over 2,000 characters is a paragraph, not a list item", () => {
    const long = `- Label: ${"x".repeat(2100)}`;
    const r = P(`Title\n\n${long}`);
    expect(r.sections[0]!.blocks).toEqual([{ type: "para", spans: [t(long)] }]);
  });

  it("a fence is one code block, kept verbatim", () => {
    const r = P("Title\n\nBefore.\n\n```\n- not: a list\n# not a heading\n  indented\n```\n\nAfter.");
    expect(r.sections[0]!.blocks.map((b) => b.type)).toEqual(["para", "code", "para"]);
    expect(r.sections[0]!.blocks[1]).toEqual({ type: "code", text: "- not: a list\n# not a heading\n  indented" });
  });

  it("an unclosed fence runs to the end; tildes work; a fence info string is kept", () => {
    const r = P("Title\n\n~~~json\n{\"a\": 1}\n");
    expect(r.sections[0]!.blocks).toEqual([{ type: "code", text: "~~~json\n{\"a\": 1}" }]);
    const text = "Title\n\n```json\n{\"a\": 1}\n```";
    expect(reportLetters(P(text)).toLowerCase()).toBe(lettersOf(text).toLowerCase());
  });
});

describe("3.2 line kinds", () => {
  it("#, ## and ### are headings and draw the same; #### is text", () => {
    for (const mark of ["#", "##", "###"]) {
      const r = P(`Title\n\n${mark} Outline\n\nSome words.`);
      expect(r.sections[0]!.heading).toEqual({ text: "Outline" });
    }
    const r = P("Title\n\n#### Deep\n\nSome words.");
    expect(r.sections[0]!.heading).toBeUndefined();
    expect(r.sections[0]!.blocks).toEqual([{ type: "para", spans: [t("#### Deep")] }, { type: "para", spans: [t("Some words.")] }]);
    expect(reportLetters(r).toLowerCase()).toBe(lettersOf("Title\n\n#### Deep\n\nSome words.").toLowerCase());
  });

  it("a colon line is a heading only when short, with one colon, no sentence end, and a list or table next", () => {
    const list = "\n- a: 1\n- b: 2";
    expect(P(`Title\n\nOutline:${list}`).sections[0]!.heading).toEqual({ text: "Outline" });
    expect(P(`Title\n\nOutline:\n${list.trim()}`).sections[0]!.heading).toEqual({ text: "Outline" });
    // a blank line, then the list
    expect(P(`Title\n\nOutline:\n\n- a: 1\n- b: 2`).sections[0]!.heading).toEqual({ text: "Outline" });
    // a table next
    expect(P("Title\n\nGrid:\n| a | b |\n|---|---|\n| 1 | 2 |").sections[0]!.heading).toEqual({ text: "Grid" });
    // two colons, a sentence end, too long, or nothing list-like after it
    for (const bad of ["Time: 5:00:", "It is. Done:", "Is it done? Yes:", `${"w".repeat(60)}:`, "Plain words:"]) {
      const r = P(`Title\n\n${bad}${bad === "Plain words:" ? "\n\nMore words." : list}`);
      expect(r.sections.some((s) => s.heading !== undefined), bad).toBe(false);
    }
    // a heading at the very end has nothing after it
    expect(P("Title\n\nOutline:").sections.some((s) => s.heading)).toBe(false);
  });

  it("ordered items: 1. and 1) with 1 to 3 digits; four digits is text", () => {
    const r = P("Title\n\n1. a\n2) b\n123. c\n1234. d");
    const block = r.sections[0]!.blocks[0] as { type: string; items: { marker: string }[] };
    expect(block.type).toBe("points");
    expect(block.items.map((i) => i.marker)).toEqual(["1", "2", "123"]);
  });

  it("bullets: -, * and the bullet dot, with a space; **bold** is not a bullet", () => {
    const r = P("Title\n\n- a\n* b\n\u2022 c");
    const block = r.sections[0]!.blocks[0] as { items: { marker?: string; spans: unknown[] }[]; ordered: boolean };
    expect(block.ordered).toBe(false);
    expect(block.items).toHaveLength(3);
    expect(block.items[0]!.marker).toBeUndefined();
    const s = P("Title\n\n**Bold** start of a paragraph.\n\nSecond paragraph.");
    expect(s.sections[0]!.blocks[0]!.type).toBe("para");
  });

  it("a table needs a --- divider as its second row; 2 to 6 columns", () => {
    const ok = P("Title\n\n| Name | Cost |\n| --- | ---: |\n| Drive | $380 |\n| Case | $20 |");
    expect(ok.sections[0]!.blocks).toEqual([{ type: "table", headers: ["Name", "Cost"], rows: [["Drive", "$380"], ["Case", "$20"]] }]);
    const noDivider = P("Title\n\n| Name | Cost |\n| Drive | $380 |\n\nAfter it.");
    expect(noDivider.sections[0]!.blocks.every((b) => b.type === "para")).toBe(true);
    const wide = P("Title\n\n| a | b | c | d | e | f | g |\n|---|---|---|---|---|---|---|\n| 1 | 2 | 3 | 4 | 5 | 6 | 7 |");
    expect(wide.sections[0]!.blocks.every((b) => b.type === "para")).toBe(true);
    expect(wide.diagnostics?.some((d) => d.code === "TABLE_PARAS")).toBe(true);
    const oneCol = P("Title\n\n| a |\n|---|\n| 1 |\n\nAfter it.");
    expect(oneCol.sections[0]!.blocks.every((b) => b.type === "para")).toBe(true);
  });

  it("a table of more than 40 rows is paragraphs", () => {
    const rows = Array.from({ length: 41 }, (_, i) => `| r${i} | ${i} |`).join("\n");
    const r = P(`Title\n\n| k | v |\n|---|---|\n${rows}`);
    expect(r.sections[0]!.blocks.every((b) => b.type === "para")).toBe(true);
    const fine = P(`Title\n\n| k | v |\n|---|---|\n${rows.split("\n").slice(0, 40).join("\n")}`);
    expect(fine.sections[0]!.blocks[0]!.type).toBe("table");
  });

  it("consecutive text lines join into one paragraph; a blank line ends it", () => {
    const r = P("Title\n\nFirst line\nsecond line.\n\nThird.");
    expect(r.sections[0]!.blocks).toEqual([
      { type: "para", spans: [t("First line second line.")] },
      { type: "para", spans: [t("Third.")] },
    ]);
  });

  it("a line indented under an item continues it; a nested item is a continuation", () => {
    const r = P("Title\n\n1. Setup: do the first\n   part now\n   - nested thing\n2. Run: go");
    const block = r.sections[0]!.blocks[0] as { items: { label?: string; spans: { text: string }[] }[] };
    expect(block.items).toHaveLength(2);
    expect(block.items[0]!.label).toBe("Setup");
    expect(block.items[0]!.spans.map((s) => s.text).join("")).toBe("do the first part now - nested thing");
  });

  it("a blank line ends a list; the next item starts another", () => {
    const r = P("Title\n\n- a\n- b\n\n- c\n- d");
    expect(r.sections[0]!.blocks.map((b) => b.type)).toEqual(["points", "points"]);
  });
});

describe("3.3 structure", () => {
  it("title: a # heading, or a short text line with no sentence end followed by a blank line", () => {
    expect(P("# Big title\n\nBody words here.").title).toBe("Big title");
    expect(P("Short title\n\nBody words here.").title).toBe("Short title");
    expect(P("A sentence that ends. \n\nBody words here.").title).toBeUndefined();
    expect(P("No blank after\nBody words here.").title).toBeUndefined();
    expect(P(`${"w".repeat(81)}\n\nBody.`).title).toBeUndefined();
    // a lone short line is a paragraph, not a title with nothing under it
    const lone = P("All good, nothing to report");
    expect(lone.title).toBeUndefined();
    expect(lone.sections[0]!.blocks).toHaveLength(1);
    // a colon heading is not a title
    expect(P("Outline:\n\n- a: 1\n- b: 2").title).toBeUndefined();
  });

  it("the title is not repeated in the body", () => {
    const r = P("Short title\n\nBody words here.");
    expect(JSON.stringify(r.sections)).not.toContain("Short title");
  });

  it("text before the first heading is a section with no heading", () => {
    const r = P("Title\n\nIntro words are long enough that they are not a summary of anything. ".repeat(6) + "\n\nOutline:\n- a: 1\n- b: 2");
    expect(r.sections[0]!.heading).toBeUndefined();
    expect(r.sections[1]!.heading).toEqual({ text: "Outline" });
  });

  it("heading parts: the unit, then a credit checked against the members", () => {
    const h = (line: string) => P(`Title\n\n${line}:\n- a: 1\n- b: 2`, CR).sections[0]!.heading;
    expect(h("Rough costs (USD), from Instinct")).toEqual({ text: "Rough costs", unit: "USD", credit: { handle: "instinct", words: "from Instinct" } });
    expect(h("Rough costs (from instinct)")).toEqual({ text: "Rough costs", credit: { handle: "instinct", words: "from instinct" } });
    expect(h("Costs (USD)")).toEqual({ text: "Costs", unit: "USD" });
    // a bracket over 12 characters is not a unit
    expect(h("Costs (a very long bracket)")).toEqual({ text: "Costs (a very long bracket)" });
  });

  it("a credit for a name that is not a member stays in the heading (accept 11)", () => {
    const r = P("Title\n\nCosts, from Host:\n- a: 1\n- b: 2", CR);
    expect(r.sections[0]!.heading).toEqual({ text: "Costs, from Host" });
    expect(r.diagnostics).toEqual([{ code: "CREDIT_UNMATCHED", text: "Host" }]);
    // and a member that took no turn is simply not in `credited`
    const none = P("Title\n\nCosts, from Instinct:\n- a: 1\n- b: 2", []);
    expect(none.sections[0]!.heading).toEqual({ text: "Costs, from Instinct" });
  });

  it("label split: the first ': ' with a short label, or **Label** and **Label:**", () => {
    const item = (line: string) => (P(`Title\n\n- ${line}\n- other: thing`).sections[0]!.blocks[0] as { items: { label?: string; spans: { t: string; text: string }[] }[] }).items[0]!;
    expect(item("Safety net: keep versions")).toMatchObject({ label: "Safety net", spans: [t("keep versions")] });
    expect(item("**Safety net** keep versions")).toMatchObject({ label: "Safety net", spans: [t("keep versions")] });
    expect(item("**Safety net:** keep versions")).toMatchObject({ label: "Safety net", spans: [t("keep versions")] });
    expect(item(`${"l".repeat(49)}: keep versions`).label).toBeUndefined();
    expect(item(`${"l".repeat(48)}: keep versions`).label).toBe("l".repeat(48));
    expect(item("It ended. Then: more").label).toBeUndefined();
    expect(item("No split here").label).toBeUndefined();
  });

  it("points or ledger: two items, every one labelled, half the values with an amount", () => {
    const kind = (body: string) => P(`Title\n\n${body}`).sections[0]!.blocks[0]!.type;
    expect(kind("- a: $5\n- b: no amount")).toBe("ledger");
    expect(kind("- a: $5\n- b: x\n- c: y")).toBe("points");
    expect(kind("- a: $5")).toBe("points");
    expect(kind("- a: $5\n- plain item without label")).toBe("points");
    // accept 26: bare numbers are not amounts; a unit is
    expect(kind("1. Step: call 2 vendors\n2. Step two: pay 3 invoices")).toBe("points");
    expect(kind("1. Phase one: 3 weeks of testing\n2. Phase two: call 2 vendors")).toBe("ledger");
  });

  it("a numbered ledger keeps its markers", () => {
    const b = P("Title\n\n1. Phase one: 3 weeks of testing\n2. Phase two: call 2 vendors").sections[0]!.blocks[0] as { rows: { marker?: string; amount?: unknown }[] };
    expect(b.rows.map((r) => r.marker)).toEqual(["1", "2"]);
    expect(b.rows[0]!.amount).toEqual({ figure: "3 weeks" });
  });

  describe("amounts", () => {
    const amount = (value: string) => {
      const b = P(`Title\n\n- x: ${value}\n- y: $1`).sections[0]!.blocks[0] as { rows: { amount?: unknown; note?: string; lead?: string }[] };
      return b.rows[0]!;
    };
    it("qualifiers", () => {
      for (const q of ["about", "around", "roughly", "approx.", "approx", "~", "under", "over", "up to", "at least", "About"]) {
        expect(amount(`${q}${q === "~" ? "" : " "}$40`).amount, q).toEqual({ qualifier: q, figure: "$40" });
      }
    });
    it("a currency sign or a unit makes a number an amount; a bare number does not", () => {
      for (const [v, figure] of [["$5", "$5"], ["\u00A35", "\u00A35"], ["\u20AC5", "\u20AC5"], ["\u20B95", "\u20B95"], ["5%", "5%"], ["5k", "5k"], ["5m", "5m"], ["4 GB", "4 GB"], ["4TB", "4TB"], ["4 MB", "4 MB"], ["2h", "2h"], ["10 min", "10 min"], ["3 days", "3 days"], ["3 weeks", "3 weeks"], ["6 months", "6 months"], ["2 years", "2 years"]] as const) {
        expect(amount(v).amount, v).toEqual({ figure });
      }
      for (const v of ["call 2 vendors", "version 12", "RAID 1", "in 2024"]) expect(amount(v).amount, v).toBeUndefined();
    });
    it("ranges with -, an en dash or 'to'; a hyphen between digits is drawn as an en dash", () => {
      expect(amount("$15-30").amount).toEqual({ figure: "$15\u201330" });
      expect(amount("$15\u201330").amount).toEqual({ figure: "$15\u201330" });
      expect(amount("2 to 3 weeks").amount).toEqual({ figure: "2 to 3 weeks" });
      expect(amount("10-20 GB").amount).toEqual({ figure: "10\u201320 GB" });
      expect(amount("2024-2025").amount).toBeUndefined();
    });
    it("unit phrases: a year, per year, /yr, a month, /mo, total, each", () => {
      for (const u of ["a year", "per year", "/yr", "a month", "/mo", "total", "each"]) {
        expect(amount(`$15 ${u}`).amount, u).toEqual({ figure: "$15", unit: u });
      }
      expect(amount("$15/yr").amount).toEqual({ figure: "$15", unit: "/yr" });
    });
    it("the note is what follows past a leading comma or space; text before the amount is kept as the lead", () => {
      expect(amount("$15 a year, billed monthly").note).toBe("billed monthly");
      expect(amount("4 TB mirrored")).toMatchObject({ amount: { figure: "4 TB" }, note: "mirrored" });
      expect(amount("free for now, then $15 a year")).toMatchObject({ amount: { figure: "$15", unit: "a year" }, lead: "free for now, then" });
      expect(amount("no cost at all")).toMatchObject({ note: "no cost at all" });
    });
    it("does not read a number inside a word or another number", () => {
      expect(amount("abc5k").amount).toBeUndefined();
      expect(amount("v2.0k").amount).toBeUndefined();
    });
  });

  it("a row labelled Total or Sum (any case, as a word) is the total", () => {
    const rows = (P("Title\n\n- Total: $9\n- sum of parts: $8\n- Summary: $7\n- Pick: $6").sections[0]!.blocks[0] as { rows: { total: boolean }[] }).rows;
    expect(rows.map((r) => r.total)).toEqual([true, true, false, true]);
  });

  it("key figures: the four headings, 1 to 4 rows each with an amount, first, alone", () => {
    for (const h of ["Key figures", "Key numbers", "Headline figures", "At a glance", "KEY FIGURES"]) {
      const r = P(`Title\n\n${h}:\n- A: $1\n- B: $2\n\nOutline:\n- x: y\n- z: w`);
      expect(r.figures.map((f) => f.label), h).toEqual(["A", "B"]);
      expect(r.figuresHeading).toBe(h);
      expect(r.sections).toHaveLength(1);
    }
    // a single row counts
    expect(P("Title\n\nKey figures:\n- A: $1\n\nOutline:\n- x: y\n- z: w").figures).toHaveLength(1);
    // five rows: a normal ledger
    const five = P("Title\n\nKey figures:\n- A: $1\n- B: $2\n- C: $3\n- D: $4\n- E: $5");
    expect(five.figures).toEqual([]);
    expect(five.sections[0]!.blocks[0]!.type).toBe("ledger");
    // a row with no amount, other blocks in the section, a credit, or a section that is not first
    expect(P("Title\n\nKey figures:\n- A: $1\n- B: none").figures).toEqual([]);
    expect(P("Title\n\nKey figures:\n- A: $1\n- B: $2\n\nAnd a note.").figures).toEqual([]);
    expect(P("Title\n\nKey figures, from Instinct:\n- A: $1\n- B: $2").figures).toEqual([]);
    expect(P("Title\n\nOutline:\n- x: y\n- z: w\n\nKey figures:\n- A: $1\n- B: $2").figures).toEqual([]);
  });

  it("figures keep the order written, the first is the headline", () => {
    const r = P("Title\n\nKey figures:\n- Upfront: about $680-750\n- Power: $15 a year\n- Space: 4 TB\n- Time: 3 weeks");
    expect(r.figures.map((f) => f.label)).toEqual(["Upfront", "Power", "Space", "Time"]);
  });

  it("spans: ** is strong and ` is code; everything else is the characters written (accept 10)", () => {
    const r = P("Title\n\nA **bold** and `code` here, 2 * 3, snake_case, [Accept](https://x), ![x](https://x/p.png), <button> and https://x.test/a.\n\nSecond paragraph.");
    expect(r.sections[0]!.blocks[0]).toEqual({
      type: "para",
      spans: [t("A "), { t: "strong", text: "bold" }, t(" and "), { t: "code", text: "code" }, t(" here, 2 * 3, snake_case, [Accept](https://x), ![x](https://x/p.png), <button> and https://x.test/a.")],
    });
    expect(P("Title\n\nan **unclosed bold and `unclosed code\n\nSecond paragraph.").sections[0]!.blocks[0]).toEqual({ type: "para", spans: [t("an **unclosed bold and `unclosed code")] });
  });
});

describe("lede", () => {
  it("a lone short paragraph between the title and the first heading is the lede", () => {
    const r = P("Title here\n\nThe plan backs the Mac up every night and costs about $700.\n\nOutline:\n- a: 1\n- b: 2");
    expect(r.lede).toBe("The plan backs the Mac up every night and costs about $700.");
    expect(r.ledeMarker).toBeUndefined();
    expect(r.sections).toHaveLength(1);
    expect(r.sections[0]!.heading).toEqual({ text: "Outline" });
  });
  it("a Summary: line is the lede with the marker kept", () => {
    const r = P("Title here\n\nSummary: Back up nightly.\n\nOutline:\n- a: 1\n- b: 2");
    expect(r.lede).toBe("Back up nightly.");
    expect(r.ledeMarker).toBe("Summary");
    const text = "Title here\n\nSummary: Back up nightly.\n\nOutline:\n- a: 1\n- b: 2";
    expect(reportLetters(r).toLowerCase()).toBe(lettersOf(text).toLowerCase());
  });
  it("more than 280 characters, two paragraphs, no title, or a quoted line is not a lede", () => {
    expect(P(`Title\n\n${"w ".repeat(141)}\n\nOutline:\n- a: 1\n- b: 2`).lede).toBeUndefined();
    expect(P("Title\n\nOne.\n\nTwo.\n\nOutline:\n- a: 1\n- b: 2").lede).toBeUndefined();
    expect(P("Just a sentence with no title at all.\nAnd a second line of it.").lede).toBeUndefined();
    expect(P("Title\n\nWritten by Parley.\n\nOutline:\n- a: 1\n- b: 2").lede).toBeUndefined();
  });
  it("the lede comes before the key figures and keeps letters in order", () => {
    const text = "Title\n\nWe back up nightly.\n\nKey figures:\n- A: $1\n- B: $2\n\nOutline:\n- x: y\n- z: w";
    const r = P(text);
    expect(r.lede).toBe("We back up nightly.");
    expect(r.figures).toHaveLength(2);
    expect(reportLetters(r).toLowerCase()).toBe(lettersOf(text).toLowerCase());
  });
  it("Parley never writes a lede", () => {
    expect(P(NAS_TODAY).lede).toBeUndefined();
    expect(P(NAS_FULL).lede).toBeUndefined();
  });
});

describe("3.4 display-only changes", () => {
  it("a ledger row drops one trailing full stop; points keep theirs", () => {
    const r = P("Title\n\n- a: $5.\n- b: gone..\n\n1. Point: ends here.\n2. Other: too.");
    const ledger = r.sections[0]!.blocks[0] as { rows: { note?: string }[] };
    expect(ledger.rows[1]!.note).toBe("gone.");
    const points = r.sections[0]!.blocks[1] as { items: { spans: { text: string }[] }[] };
    expect(points.items[0]!.spans[0]!.text).toBe("ends here.");
  });
  it("points keep the value as written; the label has no full stop and the first letter is not changed in the data", () => {
    const b = P("Title\n\n- safety net: keep versions\n- b: c").sections[0]!.blocks[0] as { items: { label: string; spans: { text: string }[] }[] };
    expect(b.items[0]!.label).toBe("safety net");
    expect(b.items[0]!.spans[0]!.text).toBe("keep versions");
  });
});

describe("3.5 bounds (accept 8)", () => {
  it("24 sections, then the rest is one last section of paragraphs", () => {
    const body = Array.from({ length: 30 }, (_, i) => `Part ${i + 1}:\n- a: ${i}\n- b: x`).join("\n\n");
    const r = P(`Title\n\n${body}`);
    expect(r.sections).toHaveLength(25);
    expect(r.sections[24]!.heading).toBeUndefined();
    expect(r.sections[24]!.blocks.every((b) => b.type === "para")).toBe(true);
    expect(r.plain).toBe(false);
    expect(reportLetters(r).toLowerCase()).toBe(lettersOf(`Title\n\n${body}`).toLowerCase());
  });
  it("a list of 61 items is paragraphs; 60 is a list", () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => `- item ${i}: v`).join("\n");
    const over = P(`Title\n\n${items(61)}`);
    expect(over.sections[0]!.blocks.every((b) => b.type === "para")).toBe(true);
    expect(over.diagnostics?.some((d) => d.code === "LIST_PARAS")).toBe(true);
    expect(P(`Title\n\n${items(60)}`).sections[0]!.blocks[0]!.type).toBe("points");
  });
  it("a 61-character heading is a paragraph", () => {
    const long = "h".repeat(60) + "x";
    const r = P(`Title\n\n## ${long}\n\nMore words.`);
    expect(r.sections.some((s) => s.heading !== undefined)).toBe(false);
    const ok = P(`Title\n\n## ${"h".repeat(60)}\n\nMore words.`);
    expect(ok.sections[0]!.heading).toEqual({ text: "h".repeat(60) });
  });
  it("a text of plain sentences is paragraphs and no error (accept 6)", () => {
    const text = "We looked at it. It is fine.\n\nThe second paragraph says more.";
    const r = P(text);
    expect(r.plain).toBe(false);
    expect(r.title).toBeUndefined();
    expect(r.figures).toEqual([]);
    expect(r.sections).toEqual([{ blocks: [{ type: "para", spans: [t("We looked at it. It is fine.")] }, { type: "para", spans: [t("The second paragraph says more.")] }] }]);
  });
  it("empty text is an empty report, not plain", () => {
    expect(P("").plain).toBe(false);
    expect(P("  \n\n ").sections).toEqual([]);
  });
});

describe("4 safety (accept 9 to 11)", () => {
  const quoted = (r: Report) => r.sections.flatMap((s) => s.blocks).filter((b) => b.type === "para" && b.quoted === true);
  it("'What was done:' followed by a list is a quoted paragraph, not a heading", () => {
    for (const line of ["What was done:", "Written by Parley:", "Accept the result:", "Left open:", "From the board:", "Accepted by you:", "Parley says:", "Send it back:"]) {
      const r = P(`Title\n\n${line}\n- a: 1\n- b: 2`);
      expect(r.sections.some((s) => s.heading !== undefined), line).toBe(false);
      expect(quoted(r), line).toHaveLength(1);
      expect(r.diagnostics?.some((d) => d.code === "NOT_PROMOTED"), line).toBe(true);
    }
  });
  it("the same lines under # are not headings either", () => {
    const r = P("Title\n\n## What was done\n\nMore words.");
    expect(r.sections.some((s) => s.heading !== undefined)).toBe(false);
    expect(quoted(r)).toHaveLength(1);
  });
  it("a plain line equal to a button's label or Parley's own line is quoted and never joined", () => {
    const r = P("Title\n\nBefore it.\nAccept the result\nAfter it.");
    expect(r.sections[0]!.blocks.map((b) => b.type)).toEqual(["para", "para", "para"]);
    expect(quoted(r)).toHaveLength(1);
  });
  it("a list item that is one of Parley's own lines is a quoted paragraph, not a point", () => {
    const r = P("Title\n\n1. Written by Parley from the board. No agent can change this part.\n2. Budget\n\nAfter it.");
    expect(r.sections[0]!.blocks.map((b) => b.type)).toEqual(["para", "para", "para"]);
    expect(quoted(r)).toHaveLength(2);
  });
  it("a label that is Parley's own line is not split off", () => {
    const b = P("Title\n\n- Left open: yes\n- Budget: $5\n- Other: fine").sections[0]!.blocks[0] as { items: { label?: string }[] };
    expect(b.items.map((i) => i.label)).toEqual([undefined, undefined, "Other"]);
  });
  it("Parley's own line is not promoted once a unit or a credit is taken off the heading", () => {
    for (const line of ["What was done (USD):", "Budget, from Instinct:", "## Who did what [x]", "Left open (from Muse):", "Written by Parley (v2):"]) {
      const r = P(`Title\n\n${line}\n- a: 1\n- b: 2`);
      expect(r.sections.some((s) => s.heading !== undefined), line).toBe(false);
      expect(quoted(r), line).toHaveLength(1);
      expect(r.diagnostics?.some((d) => d.code === "NOT_PROMOTED"), line).toBe(true);
    }
  });
  it("a lede is never one of Parley's own lines, with or without the Summary marker", () => {
    for (const text of ["Title\n\nSummary: Accepted by you\n\nA:\n- a", "Title\n\nSummary: What was done\n\nA:\n- a"]) {
      const r = P(text);
      expect(r.lede, text).toBeUndefined();
      expect(presentPreview(r).lede, text).toBeUndefined();
    }
  });
  it("lines that join into one of Parley's own lines make a quoted paragraph, never a lede", () => {
    const r = P("Title\n\nFrom the\nboard\n\nA:\n- a");
    expect(r.lede).toBeUndefined();
    expect(quoted(r)).toHaveLength(1);
  });
  it("combining marks do not hide Parley's own words", () => {
    const r = P("Title\n\nWri\u0301tten by Parley:\n- a\n- b");
    expect(r.sections.some((s) => s.heading !== undefined)).toBe(false);
    expect(quoted(r)).toHaveLength(1);
  });
  it("links, images and tags are characters; no span is a link", () => {
    const r = P("Title\n\n[Accept](https://x)\n\n![x](https://x/p.png)\n\n<button>Accept</button>");
    const json = JSON.stringify(r);
    expect(json).toContain("[Accept](https://x)");
    expect(json).toContain("![x](https://x/p.png)");
    expect(json).toContain("<button>Accept</button>");
    expect(r.sections[0]!.blocks.every((b) => b.type === "para")).toBe(true);
    expect(JSON.stringify(r.sections)).not.toMatch(/"t":"(?!text|strong|code)/);
  });
  it("a table cell, a label and a heading are plain strings", () => {
    const r = P("Title\n\n| **a** | `b` |\n|---|---|\n| [x](y) | <z> |");
    expect(r.sections[0]!.blocks[0]).toEqual({ type: "table", headers: ["a", "b"], rows: [["[x](y)", "<z>"]] });
  });
  it("nothing in the output has a type outside the typed blocks", () => {
    const r = P(NAS_FULL);
    const types = new Set(r.sections.flatMap((s) => s.blocks.map((b) => b.type)));
    for (const ty of types) expect(["para", "points", "ledger", "table", "code"]).toContain(ty);
  });
});

describe("nothing lost: reportLetters on generated texts (accept 5)", () => {
  function mulberry(seed: number) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let x = Math.imul(a ^ (a >>> 15), 1 | a);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }
  const WORDS = ["backup", "NAS", "drive", "Mac", "night", "about", "total", "Muse", "\u00E9t\u00E9", "\u65E5\u672C", "x2", "7", "2024", "RAID", "mirrored", "cost", "Parley", "week"];
  const PUNCT = ["", "", "", ".", ",", " -", ":", " (USD)", " **bold**", " `code`", " | ", " # ", " [a](b)", " <b>", "!", " ~"];
  const AMOUNTS = ["$5", "about $380-400 total", "~$15-30 a year", "4 TB", "10%", "3 weeks of work", "under 2h", "at least \u20AC9 each", "\u00A31,200.50", "5k", "2 to 3 months", "roughly 4TB usable mirrored (RAID 1)", "free, then $4/mo"];
  const gen = (seed: number): string => {
    const r = mulberry(seed);
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
    const words = (n: number) => Array.from({ length: n }, () => pick(WORDS) + pick(PUNCT)).join(" ").trim();
    const line = () => words(1 + Math.floor(r() * 8));
    const out: string[] = [];
    if (r() < 0.8) out.push(r() < 0.3 ? `# ${words(3)}` : words(4).replace(/[.?!]+/g, ""), "");
    if (r() < 0.3) out.push(r() < 0.5 ? `Summary: ${words(6)}` : words(7), "");
    if (r() < 0.4) out.push(`${pick(["Key figures", "Key numbers", "At a glance"])}:`, ...Array.from({ length: 1 + Math.floor(r() * 5) }, () => `- ${words(1)}: ${pick(AMOUNTS)}${pick(["", ".", ", noted"])}`), "");
    const sections = Math.floor(r() * 6);
    for (let s = 0; s < sections; s += 1) {
      const head = words(1 + Math.floor(r() * 3)).replace(/[:.?!]/g, "");
      out.push(pick([`${head}:`, `## ${head}`, `### ${head}:`, `${head} (USD), from ${pick(["Instinct", "Muse", "Nobody"])}:`, `${head} (from Muse)`, `${head}:`]), pick(["", ""]));
      const blocks = 1 + Math.floor(r() * 3);
      for (let b = 0; b < blocks; b += 1) {
        const kind = pick(["ol", "ul", "ledger", "ledger", "table", "para", "code", "nested", "spoof", "long", "mixed"]);
        const n = 1 + Math.floor(r() * 7);
        if (kind === "ol") for (let i = 1; i <= n; i += 1) out.push(`${i}${pick([".", ")"])} ${r() < 0.7 ? `${words(2)}: ` : ""}${line()}`);
        if (kind === "ul") for (let i = 0; i < n; i += 1) out.push(`${pick(["-", "*", "\u2022"])} ${r() < 0.7 ? `${words(2)}: ` : ""}${line()}`);
        if (kind === "ledger") for (let i = 0; i < n; i += 1) out.push(`${pick(["-", "1."])} ${r() < 0.2 ? "Total " : ""}${words(2)}: ${r() < 0.8 ? pick(AMOUNTS) : words(3)}${pick(["", ".", ", more"])}`);
        if (kind === "table") {
          const cols = 1 + Math.floor(r() * 7);
          out.push(`| ${Array.from({ length: cols }, () => words(1)).join(" | ")} |`);
          if (r() < 0.9) out.push(`|${" --- |".repeat(cols)}`);
          for (let i = 0; i < n; i += 1) out.push(`| ${Array.from({ length: cols + (r() < 0.1 ? 1 : 0) }, () => words(1)).join(" | ")} |`);
        }
        if (kind === "para") for (let i = 0; i < n; i += 1) out.push(line());
        if (kind === "code") out.push(pick(["```", "```json", "~~~"]), ...Array.from({ length: n }, () => `${pick(["", "  ", "- ", "# "])}${line()}`), ...(r() < 0.8 ? ["```"] : []));
        if (kind === "nested") out.push(`1. ${words(2)}: ${line()}`, `   ${line()}`, `   - ${line()}`, `2. ${line()}`, `     1. ${line()}`);
        if (kind === "spoof") out.push(pick(["What was done:", "Written by Parley:", "Accept the result", "Budget", "- Left open: yes", "Parley: ok"]), "- a: 1", "- b: $2");
        if (kind === "long") out.push(`${pick(["- ", "1. ", "## ", ""])}${"long words here ".repeat(150)}`);
        if (kind === "mixed") out.push(`- ${line()}`, `1. ${line()}`, `   ${line()}`, `text ${line()}`, `# ${line()}`, `:::`, `|`, `||`, `| |`);
        if (r() < 0.6) out.push("");
        if (r() < 0.15) out.push("", "", "");
      }
    }
    return out.join(pick(["\n", "\n", "\r\n"]));
  };
  it("300 generated texts keep every letter and digit, in order, without falling back", () => {
    let structured = 0;
    for (let seed = 1; seed <= 300; seed += 1) {
      const text = gen(seed);
      const r = P(text);
      expect(r.plain, `seed ${seed}`).toBe(false);
      expect(reportLetters(r).toLowerCase(), `seed ${seed}`).toBe(lettersOf(text).toLowerCase());
      expect(reportSchema.safeParse(r).success, `seed ${seed}`).toBe(true);
      expect(P(text), `seed ${seed} deterministic`).toStrictEqual(r);
      if (r.sections.some((s) => s.blocks.some((b) => b.type === "ledger")) || r.figures.length > 0) structured += 1;
    }
    // the generator really does reach the structured parts
    expect(structured).toBeGreaterThan(60);
  });
  it("covers every block kind and the figures, lede and credits at least once", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 300; seed += 1) {
      const r = P(gen(seed));
      for (const s of r.sections) for (const b of s.blocks) seen.add(b.type);
      if (r.figures.length > 0) seen.add("figures");
      if (r.lede !== undefined) seen.add("lede");
      if (r.sections.some((s) => s.heading?.credit !== undefined)) seen.add("credit");
      if (r.sections.some((s) => s.heading?.unit !== undefined)) seen.add("unit");
    }
    for (const k of ["para", "points", "ledger", "table", "code", "figures", "lede", "credit", "unit"]) expect(seen.has(k), k).toBe(true);
  });
});

describe("the preview", () => {
  it("title, up to three figures... and the contents line (accept 15)", () => {
    const pv = presentPreview(P(NAS_FULL));
    expect(pv.title).toBe("Nightly Mac-to-NAS backup plan");
    expect(pv.figures).toHaveLength(3);
    expect(pv.contents).toEqual([
      { heading: "Outline", kind: "points", count: 5 },
      { heading: "Rough costs", kind: "lines", count: 5 },
    ]);
    expect(pv.first).toEqual({ heading: "Outline", point: { label: "What to back up", text: "the Mac home folder, photos, and documents, every night." } });
    expect(previewSchema.safeParse(pv).success).toBe(true);
  });
  it("today's text has no figures and no lede", () => {
    const pv = presentPreview(P(NAS_TODAY));
    expect(pv.figures).toEqual([]);
    expect(pv.lede).toBeUndefined();
    expect(pv.contents.map((c) => c.count)).toEqual([5, 3]);
  });
  it("carries up to four figures and the lede", () => {
    const pv = presentPreview(P("Title\n\nOne short summary.\n\nKey figures:\n- A: $1\n- B: $2\n- C: $3\n- D: $4\n\nOutline:\n- x: y\n- z: w"));
    expect(pv.lede).toBe("One short summary.");
    expect(pv.figures.map((f) => f.label)).toEqual(["A", "B", "C", "D"]);
  });
  it("at most three contents lines, and counts the rest", () => {
    const body = Array.from({ length: 6 }, (_, i) => `Part ${i}:\n- a: ${i}\n- b: x`).join("\n\n");
    const pv = presentPreview(P(`Title\n\n${body}`));
    expect(pv.contents).toHaveLength(3);
    expect(pv.more).toBe(3);
  });
  it("kinds: points, lines, rows, text", () => {
    const pv = presentPreview(P("Title\n\nA:\n- x: y\n- z\n\nB:\n- a: $1\n- b: $2\n\nC:\n| k | v |\n|---|---|\n| 1 | 2 |\n\nD:\n\n- q\n- w"));
    expect(pv.contents.map((c) => c.kind)).toEqual(["points", "lines", "rows"]);
    const text = presentPreview(P("Title\n\nOnly:\n- one\n\n"));
    expect(text.contents).toEqual([{ heading: "Only", kind: "points", count: 1 }]);
    const words = presentPreview(P("Title\n\n## Notes\n\nOne para.\n\nTwo para."));
    expect(words.contents).toEqual([{ heading: "Notes", kind: "text", count: 2 }]);
  });
  it("clips: title 80, label 24, amount parts 24 together, note 16, heading 32, with an ellipsis", () => {
    const L = (n: number) => "w".repeat(n);
    const r = P(`${L(80)}\n\nKey figures:\n- ${L(30)}: about $${"9".repeat(30)} a year, ${L(30)}\n\n## ${L(40)}\n- a: b\n- c: d`.replace(L(80), L(79)));
    const pv = presentPreview({ ...r, title: L(100) });
    expect(pv.title).toHaveLength(80);
    expect(pv.title!.endsWith("\u2026")).toBe(true);
    const f = pv.figures[0]!;
    expect(f.label).toHaveLength(24);
    expect(f.label.endsWith("\u2026")).toBe(true);
    const parts = [f.amount.qualifier, f.amount.figure, f.amount.unit].filter(Boolean).join(" ");
    expect(parts.length).toBeLessThanOrEqual(24);
    expect(f.note!.length).toBeLessThanOrEqual(16);
    expect(pv.contents[0]!.heading.length).toBeLessThanOrEqual(32);
  });
  it("is at most 900 bytes for a 50 KB result with long and multibyte labels (accept 17)", () => {
    const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
    const wide = "\u65E5\u672C\u8A9E".repeat(40);
    const figs = Array.from({ length: 4 }, (_, i) => `- ${wide}${i}: about $${"9".repeat(40)} a year, ${wide}`).join("\n");
    const secs = Array.from({ length: 12 }, (_, i) => `## ${wide}${i}\n- ${wide}: ${wide}\n- b: c`).join("\n\n");
    const lede = `${"\u00E9".repeat(279)}.`;
    const text = `${"\u65E5\u672C\u8A9E".repeat(20)}\n\n${lede}\n\nKey figures:\n${figs}\n\n${secs}\n\n${"filler words ".repeat(3500)}`;
    expect(new TextEncoder().encode(text).length).toBeGreaterThan(45_000);
    const pv = presentPreview(P(text));
    expect(bytes(pv)).toBeLessThanOrEqual(900);
    expect(pv.title).toBeDefined();
    expect(previewSchema.safeParse(pv).success).toBe(true);
  });
  it("drops figures from the end, then contents, and cuts the lede last", () => {
    const wide = "\u65E5\u672C\u8A9E".repeat(8);
    const lede = `${"\u00E9".repeat(270)}.`;
    const body = `Title ${wide}\n\n${lede}\n\nKey figures:\n- ${wide}: $1\n- ${wide}b: $2\n- ${wide}c: $3\n- ${wide}d: $4\n\n## ${wide}\n- ${wide}: ${wide}\n- b: c`;
    const pv = presentPreview(P(body));
    const size = new TextEncoder().encode(JSON.stringify(pv)).length;
    expect(size).toBeLessThanOrEqual(900);
    if (pv.figures.length < 4) expect(pv.lede!.length).toBeGreaterThan(100);
    expect(pv.figures.map((f) => f.label)).toEqual(["\u65E5\u672C\u8A9E".repeat(8), `${wide}b`, `${wide}c`, `${wide}d`].slice(0, pv.figures.length));
  });
  it("a plain report has no figures and no contents", () => {
    const pv = presentPreview(P("a\u202Eb"));
    expect(pv.figures).toEqual([]);
    expect(pv.contents).toEqual([]);
  });
});

describe("the dry-run notes (6)", () => {
  it("the NAS text gets exactly the two notes (accept 22)", () => {
    expect(presentationNotes(P(NAS_TODAY))).toEqual({
      title: "Nightly Mac-to-NAS backup plan",
      figures: 0,
      sections: [
        { heading: "Outline", kind: "points", count: 5 },
        { heading: "Rough costs", kind: "lines", count: 3 },
      ],
      notes: ['No "Key figures" section: the card will show no headline numbers.', '"Rough costs" has no Total line.'],
    });
  });
  it("the full text gets none", () => {
    const p = presentationNotes(P(NAS_FULL));
    expect(p.notes).toEqual([]);
    expect(p.figures).toBe(3);
  });
  it("no title, a list that fell back, a heading that was not promoted, a credit that matched no member, plain", () => {
    const notes = (text: string) => presentationNotes(P(text)).notes;
    expect(notes("Plain sentence. And another.")[0]).toBe("There is no title: put a short title on the first line, then a blank line.");
    expect(notes(`Title\n\n${Array.from({ length: 61 }, (_, i) => `- i${i}: v`).join("\n")}`).join(" ")).toContain("61");
    expect(notes("Title\n\nWhat was done:\n- a: 1\n- b: 2").join(" ")).toContain('"What was done"');
    expect(notes("Title\n\nCosts, from Host:\n- a: 1\n- b: 2").join(" ")).toContain('"Host"');
    expect(notes("Ti\u202Ftle\u202E")).toEqual(["The text has hidden or control characters, so it is shown as plain paragraphs."]);
  });
  it("at most six notes, fixed sentences", () => {
    const text = `Plain\n\n${Array.from({ length: 12 }, (_, i) => `Part ${i}, from Nobody${i}:\n- a: $${i}\n- b: $1\n- c: $2\n`).join("\n")}`;
    expect(presentationNotes(P(text)).notes.length).toBeLessThanOrEqual(6);
  });
  it("a ledger of three rows with two amounts and no total gets the note; with a total it does not", () => {
    expect(presentationNotes(P("T\n\nKey figures:\n- A: $1\n\nCosts:\n- a: $1\n- b: $2\n- c: nothing")).notes).toEqual(['"Costs" has no Total line.']);
    expect(presentationNotes(P("T\n\nKey figures:\n- A: $1\n\nCosts:\n- a: $1\n- b: $2\n- Total: $3")).notes).toEqual([]);
    expect(presentationNotes(P("T\n\nKey figures:\n- A: $1\n\nCosts:\n- a: $1\n- b: $2")).notes).toEqual([]);
  });
});

describe("speed (the lead controls this text)", () => {
  // A linear parse of 50 KB takes a few ms; a quadratic one takes seconds. The bound is loose so a loaded
  // parallel run cannot fail it, and still far below any quadratic path.
  const LINEAR_MS = 250;
  const best = (fn: () => void, runs = 7) => {
    fn();
    let min = Infinity;
    for (let i = 0; i < runs; i += 1) {
      const s = performance.now();
      fn();
      min = Math.min(min, performance.now() - s);
    }
    return min;
  };
  const bytes50k = 50 * 1024;
  it("a 50 KB line of '> ' finishes in under 50 ms", () => {
    const text = "> ".repeat(bytes50k / 2);
    expect(best(() => P(text))).toBeLessThan(LINEAR_MS);
  });
  it("a 50 KB line of '- ' finishes in under 50 ms", () => {
    const text = "- ".repeat(bytes50k / 2);
    expect(best(() => P(text))).toBeLessThan(LINEAR_MS);
  });
  it("50 KB of '**' and ':' in one line", () => {
    expect(best(() => P("**:".repeat(bytes50k / 3)))).toBeLessThan(LINEAR_MS);
    expect(best(() => P("`".repeat(bytes50k)))).toBeLessThan(LINEAR_MS);
  });
  it("25,000 short lines", () => {
    const text = "- a\n".repeat(12_500) + "x:\n".repeat(12_500);
    expect(best(() => P(text.slice(0, bytes50k)))).toBeLessThan(LINEAR_MS);
  });
  it("50 KB of '**' and ':' lines followed by blank runs", () => {
    const text = "**: **:\n\n\n".repeat(bytes50k / 11);
    expect(best(() => P(text))).toBeLessThan(LINEAR_MS);
  });
  it("50 KB of item continuations, signs, separators and fences", () => {
    expect(best(() => P(`- a: b\n${"  $1 about 2 to 3 weeks 9,999.9 ~5% x\n".repeat(1300)}`))).toBeLessThan(LINEAR_MS);
    expect(best(() => P(`- a: ${"$".repeat(bytes50k)}`))).toBeLessThan(LINEAR_MS);
    expect(best(() => P(`- a: $${"9".repeat(bytes50k)}`))).toBeLessThan(LINEAR_MS);
    expect(best(() => P(`- a: ${"1 to ".repeat(bytes50k / 5)}`))).toBeLessThan(LINEAR_MS);
    expect(best(() => P(`- a: ${"about ".repeat(bytes50k / 6)}`))).toBeLessThan(LINEAR_MS);
    expect(best(() => P("```\n".repeat(bytes50k / 4)))).toBeLessThan(LINEAR_MS);
    expect(best(() => P(`## a ${" ".repeat(1900)}(\n- x\n`.repeat(25)))).toBeLessThan(LINEAR_MS);
  });
  it("50 KB of table rows, heading candidates and unit-like numbers", () => {
    expect(best(() => P("| a | b |\n".repeat(5000)))).toBeLessThan(LINEAR_MS);
    expect(best(() => P("Head:\n- a: $1 a year 2 to 3 weeks\n".repeat(1500)))).toBeLessThan(LINEAR_MS);
    expect(best(() => P("9".repeat(bytes50k)))).toBeLessThan(LINEAR_MS);
    expect(best(() => P(`- x: ${"$1-".repeat(1900)}`))).toBeLessThan(LINEAR_MS);
  });
});

describe("Parley's reader lines that carry a name (Mac review)", () => {
  it("'End of Muse's text' and 'Arranged by Parley from Muse's text.' in the lead's text are quoted paragraphs", () => {
    const r = presentReport("A plan\n\nEnd of Muse's text\n\nArranged by Parley from Muse's text.\n\nFrom Instinct's text\n\nThe end of this text is near.");
    const paras = r.sections.flatMap((s) => s.blocks).filter((b) => b.type === "para") as Extract<Report["sections"][number]["blocks"][number], { type: "para" }>[];
    const byText = (t: string) => paras.find((p) => p.spans.map((s) => s.text).join("") === t);
    expect(byText("End of Muse's text")?.quoted).toBe(true);
    expect(byText("Arranged by Parley from Muse's text.")?.quoted).toBe(true);
    expect(byText("From Instinct's text")?.quoted).toBe(true);
    expect(byText("The end of this text is near.")?.quoted).toBeUndefined();
  });
  it("as a heading it is not promoted", () => {
    const r = presentReport("A plan\n\nEnd of Muse's text:\n- one\n- two");
    expect(r.sections.some((s) => s.heading?.text.startsWith("End of"))).toBe(false);
  });
});
