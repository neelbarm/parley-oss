/**
 * Ownership: Tests for how a result reaches the card and the agents: the `report` block (Parley writes it,
 * no agent can), `taskComposeResult` writing the lead's raw text as `report` blocks with `credited`, the
 * dry-run `check` field, the notes in the `revise` brief, the agent guidance and the copy strings.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AGENT_RESULT_GUIDE,
  BLOCKS_SCHEMA_DESCRIPTION,
  TASK_COPY,
  blockSchema,
  blocksArtifactSchema,
  parleyMarkers,
  presentReport,
  presentationNotes,
  taskBuildBrief,
  taskComposeResult,
  taskTurnInputSchema,
  validateArtifactContent,
  type Block,
  type TaskTicket,
} from "../index";
import { NAS_FULL, NAS_TODAY } from "./presentFixtures";
import { TaskSim, members } from "./taskFixtures";

const CREDITED = [
  { handle: "muse", name: "Muse" },
  { handle: "instinct", name: "Instinct" },
];

function rowsOf() {
  const sim = new TaskSim({ members: members("claude", "codex") }).start();
  return { state: sim.state, log: sim.log, endedAt: sim.now };
}
const reportBlocks = (blocks: readonly Block[]) => blocks.filter((b): b is Extract<Block, { type: "report" }> => b.type === "report");

describe("the report block", () => {
  it("is a block Parley can store: text 1 to 20,000, credited at most 8, nothing else", () => {
    expect(blockSchema.safeParse({ type: "report", text: "x" }).success).toBe(true);
    expect(blockSchema.safeParse({ type: "report", text: "x".repeat(20_000) }).success).toBe(true);
    expect(blockSchema.safeParse({ type: "report", text: "x".repeat(20_001) }).success).toBe(false);
    expect(blockSchema.safeParse({ type: "report", text: "" }).success).toBe(false);
    expect(blockSchema.safeParse({ type: "report", text: "x", credited: [{ handle: "muse", name: "Muse" }] }).success).toBe(true);
    const nine = Array.from({ length: 9 }, (_, i) => ({ handle: `h${i}`, name: `N${i}` }));
    expect(blockSchema.safeParse({ type: "report", text: "x", credited: nine }).success).toBe(false);
    expect(blockSchema.safeParse({ type: "report", text: "x", extra: 1 }).success).toBe(false);
  });

  it("is not in the description agents read", () => {
    expect(BLOCKS_SCHEMA_DESCRIPTION).not.toMatch(/report/i);
  });

  it("no agent path accepts it: validateArtifactContent refuses it unless Parley opts in (accept 14)", () => {
    const content = JSON.stringify({ blocks: [{ type: "text", text: "hi" }, { type: "report", text: "Title\n\nBody." }] });
    const refused = validateArtifactContent("blocks", content);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.reportBlock).toBe(true);
      expect(refused.issues[0]).toMatchObject({ path: "blocks.1.type" });
    }
    const allowed = validateArtifactContent("blocks", content, { allowReport: true });
    expect(allowed.ok).toBe(true);
    // The old blocks still pass, and the reader side (schema) still parses a stored card.
    expect(validateArtifactContent("blocks", JSON.stringify({ blocks: [{ type: "text", text: "hi" }] })).ok).toBe(true);
    expect(blocksArtifactSchema.safeParse(JSON.parse(content)).success).toBe(true);
  });
});

describe("taskComposeResult writes report blocks", () => {
  it("only when asked: by default the lead's text is escaped text blocks, as before, so a client without `report` still opens the card", () => {
    const card = taskComposeResult({ ...rowsOf(), resultText: "## What was done\n[x](https://e.example)", endReason: "accepted", credited: CREDITED });
    expect(reportBlocks(card.blocks)).toEqual([]);
    const lead = card.blocks.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n");
    expect(lead).toContain("\\## What was done");
    expect(lead).toContain("\\[x]");
  });

  it("the lead's raw text, as written, in report blocks under Parley's byline", () => {
    const card = taskComposeResult({ ...rowsOf(), resultText: NAS_FULL, endReason: "accepted", reportBlocks: true, credited: CREDITED });
    expect(blocksArtifactSchema.safeParse(card).success).toBe(true);
    expect(card.blocks[0]).toEqual({ type: "heading", level: 2, text: "Result" });
    expect(card.blocks[1]).toEqual({ type: "text", text: "Written by Claude." });
    const reports = reportBlocks(card.blocks);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toEqual({ type: "report", text: NAS_FULL, credited: CREDITED });
    // No escapes: the page is drawn from typed blocks, so the characters stay as written.
    expect(JSON.stringify(card)).not.toContain("\\\\#");
    expect(card.blocks.filter((b) => b.type === "text" && b.text.includes("NAS"))).toEqual([]);
  });

  it("credited sits on the first report block only, and is left off when nobody is credited", () => {
    const long = Array.from({ length: 9_000 }, (_, i) => `Line ${i} words`).join("\n");
    const card = taskComposeResult({ ...rowsOf(), resultText: long, endReason: "accepted", reportBlocks: true, credited: CREDITED });
    const reports = reportBlocks(card.blocks);
    expect(reports.length).toBeGreaterThan(2);
    expect(reports[0]!.credited).toEqual(CREDITED);
    for (const r of reports.slice(1)) expect(r.credited).toBeUndefined();
    for (const r of reports) expect(r.text.length).toBeLessThanOrEqual(20_000);
    const none = reportBlocks(taskComposeResult({ ...rowsOf(), resultText: "Plain.", endReason: "accepted", reportBlocks: true }).blocks);
    expect(none[0]!.credited).toBeUndefined();
  });

  it("joining the report blocks with a newline gives back the text, and the same page", () => {
    for (const text of [NAS_TODAY, NAS_FULL, "One line", "a\n\n\nb\n\n", "Title\r\n\r\nBody\rmore"]) {
      const reports = reportBlocks(taskComposeResult({ ...rowsOf(), resultText: text, endReason: "accepted", reportBlocks: true }).blocks);
      const joined = reports.map((r) => r.text).join("\n");
      expect(presentReport(joined, { credited: CREDITED })).toEqual(presentReport(text.replace(/\r\n|\r/g, "\n").replace(/\n+$/, ""), { credited: CREDITED }));
    }
    const long = `Title\n\n${"w".repeat(45_000)}\n\nAfter.`;
    const reports = reportBlocks(taskComposeResult({ ...rowsOf(), resultText: long, endReason: "accepted", reportBlocks: true }).blocks);
    for (const r of reports) expect(r.text.length).toBeLessThanOrEqual(20_000);
    const joined = reports.map((r) => r.text).join("\n");
    expect(joined.replace(/\s/g, "")).toBe(long.replace(/\s/g, ""));
    expect(presentReport(joined, { credited: [] }).plain).toBe(false);
  });

  it("Parley's own words in the lead's text stay data: the byline and facts are unchanged and no heading block comes from it", () => {
    const text = "## What was done\n| 1 | x |\n\nWritten by Parley.\n# Budget";
    const card = taskComposeResult({ ...rowsOf(), resultText: text, endReason: "accepted", reportBlocks: true });
    const headings = card.blocks.filter((b) => b.type === "heading").map((b) => (b as { text: string }).text);
    expect(headings).toEqual([TASK_COPY.result.resultHeading, TASK_COPY.result.doneHeading, TASK_COPY.result.openHeading, TASK_COPY.result.whoHeading, TASK_COPY.result.budgetHeading, TASK_COPY.result.logHeading]);
    expect(reportBlocks(card.blocks)[0]!.text).toBe(text);
    // and the parse keeps them out of the headings
    const r = presentReport(text, { credited: [] });
    expect(r.sections.some((s) => s.heading !== undefined)).toBe(false);
  });

  it("an expired, stopped or taken-over task has no report block", () => {
    for (const endReason of ["expired", "stopped", "taken_over"] as const) {
      expect(reportBlocks(taskComposeResult({ ...rowsOf(), endReason, resultText: "ignored" }).blocks)).toEqual([]);
    }
  });
});

describe("the check field on a turn", () => {
  const base = { task_id: "t1", ticket_id: "k1", idempotency_key: "key-1", result: { content: "Title\n\nBody." } };
  it("is accepted as true beside a result", () => {
    expect(taskTurnInputSchema.safeParse({ ...base, check: true }).success).toBe(true);
    expect(taskTurnInputSchema.parse({ ...base, check: true }).check).toBe(true);
    expect(taskTurnInputSchema.parse(base).check).toBeUndefined();
  });
  it("is nothing else", () => {
    expect(taskTurnInputSchema.safeParse({ ...base, check: false }).success).toBe(false);
    expect(taskTurnInputSchema.safeParse({ ...base, check: "yes" }).success).toBe(false);
  });
});

describe("the revise brief carries the notes", () => {
  it("your_turn.presentation holds the title, counts, sections and notes", () => {
    const sim = new TaskSim({ members: members("claude", "codex") }).start();
    const presentation = presentationNotes(presentReport(NAS_TODAY, { credited: CREDITED }));
    const ticket: TaskTicket = {
      id: "k1",
      participant: "claude",
      reason: "revise",
      from: "owner",
      note: "Add the numbers.",
      hop: 0,
      status: "open",
      refusals: 0,
      createdAt: sim.now,
      presentation,
    };
    const brief = taskBuildBrief({ taskId: "t1", state: sim.state, reader: "claude", ticket, log: [] });
    expect(brief.your_turn?.presentation).toEqual(presentation);
    expect(brief.your_turn?.presentation?.notes).toHaveLength(2);
    const other = taskBuildBrief({ taskId: "t1", state: sim.state, reader: "claude", ticket: { ...ticket, presentation: undefined }, log: [] });
    expect(other.your_turn?.presentation).toBeUndefined();
  });
});

describe("agent guidance and copy", () => {
  it("the guide has the eight rules of 7 and the summary line", () => {
    for (const phrase of [
      "How to write a result that reads well",
      "First line: a short title",
      "write a summary of two or three lines",
      "Key figures:",
      "- Label: amount",
      "Rough costs (USD):",
      "1. Label: sentence.",
      "End a cost list with `- Total: amount.`",
      "Rough costs (USD), from Instinct:",
      '"check": true',
      "presentation.notes",
      "under 50 KB",
    ]) {
      expect(AGENT_RESULT_GUIDE, phrase).toContain(phrase);
    }
  });
  it("docs/AGENT-SETUP.md carries the same guide", () => {
    const doc = fs.readFileSync(path.resolve(__dirname, "../../../../docs/AGENT-SETUP.md"), "utf8");
    expect(doc).toContain(AGENT_RESULT_GUIDE);
    expect(doc).toContain("`presentation`");
    expect(doc).toContain("422 SHAPE");
  });
  it("the copy strings", () => {
    const P = TASK_COPY.present;
    expect(P.arranged.replace("{name}", "Muse")).toBe("Arranged by Parley from Muse's text.");
    expect([P.asWritten, P.arrangedView, P.fromBoard, P.writtenByParley]).toEqual(["As written", "Arranged", "From the board", "Written by Parley"]);
    expect(P.keyFigures.replace("{name}", "Muse")).toBe("Muse's key figures");
    expect(P.fromText.replace("{name}", "Muse")).toBe("From Muse's text");
    expect(Object.keys(P.notes)).toHaveLength(9);
  });
  it("parleyMarkers now holds the board card's own words", () => {
    const m = parleyMarkers();
    for (const w of ["what was done", "left open", "who did what", "budget", "from the board", "written by parley"]) expect(m.has(w), w).toBe(true);
  });
});
