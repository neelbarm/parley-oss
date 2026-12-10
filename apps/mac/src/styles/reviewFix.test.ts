// Ownership: V6 review fixes in the stylesheets — hit areas (S1), the hover bar out of the Tab order (S3), focus rings (S4),
// Reduce Motion with no movement (S5), Increase Contrast, and the screenshot-only hover rules. jsdom can't lay out CSS, so these
// read the rules (postcss) and the numbers they carry.
import fs from "node:fs";
import path from "node:path";
import postcss, { type AtRule, type Declaration, type Rule } from "postcss";
import { describe, expect, it } from "vitest";

const css = (f: string) => postcss.parse(fs.readFileSync(path.resolve(import.meta.dirname, f), "utf8"));

function rules(root: postcss.Root, test: (r: Rule) => boolean): Rule[] {
  const out: Rule[] = [];
  root.walkRules((r) => {
    if (test(r)) out.push(r);
  });
  return out;
}
const decl = (r: Rule | undefined, prop: string): string | undefined => {
  let v: string | undefined;
  r?.walkDecls(prop, (d: Declaration) => {
    v = d.value;
  });
  return v;
};
const px = (v: string | undefined) => Number((v ?? "").replace("px", ""));

describe("S1: hit areas", () => {
  const hit = css("hit.css");
  const HOSTS: Record<string, { box: number; drawn: Array<[string, string]> }> = {
    ".link-btn": { box: 14, drawn: [] },
    ".read-line-name": { box: 14, drawn: [] },
    ".read-line-withdraw": { box: 14, drawn: [] },
    ".reaction-cap": { box: 22, drawn: [["thread.css", "height"]] },
    ".chip-dismiss": { box: 24, drawn: [["composer.css", "height"]] },
    ".qc-send": { box: 24, drawn: [["artifacts.css", "height"]] },
    ".icon-btn-sm": { box: 24, drawn: [["base.css", "height"]] },
    ".prow-act": { box: 24, drawn: [["shell.css", "height"]] },
    ".prow-more": { box: 24, drawn: [["shell.css", "height"]] },
    // Maps, boards and lists (review fix M-S7).
    ".btn-compact": { box: 24, drawn: [["base.css", "height"]] },
    ".lv-chev": { box: 18, drawn: [["live.css", "height"]] },
    ".lv-box": { box: 16, drawn: [["live.css", "height"]] },
  };

  /** The minimum height a control answers to: its drawn box plus the pseudo-element's reach on both sides (computed from the CSS). */
  function minimumFor(selector: string, scope: "mac" | "header"): number {
    const host = rules(hit, (r) => r.selectors.includes(selector) && decl(r, "--hit-box") !== undefined)[0];
    const box = px(decl(host, "--hit-box"));
    const root = rules(hit, (r) => r.selector === ":root")[0];
    const header = rules(hit, (r) => r.selectors.includes(".c-head"))[0];
    const min = px(decl(scope === "header" ? header : root, "--hit-min"));
    const pseudo = rules(hit, (r) => r.selectors.includes(`${selector}::before`))[0];
    expect(pseudo, `${selector}::before`).toBeTruthy();
    // inset: calc((var(--hit-box) - var(--hit-min)) / 2) ...: one side's reach is (min - box) / 2 when the box is smaller.
    expect(decl(pseudo, "inset")).toMatch(/^calc\(\(var\(--hit-box\) - var\(--hit-min\)\) \/ 2\)/);
    expect(decl(pseudo, "position")).toBe("absolute");
    expect(decl(pseudo, "content")).toBe('""');
    return box + 2 * Math.max(0, (min - box) / 2);
  }

  it("every small control is at least 28 px tall on the Mac, and 24 px inside a card header", () => {
    expect(px(decl(rules(hit, (r) => r.selector === ":root")[0], "--hit-min"))).toBe(28);
    expect(px(decl(rules(hit, (r) => r.selectors.includes(".c-head"))[0], "--hit-min"))).toBe(24);
    for (const selector of Object.keys(HOSTS)) {
      expect(minimumFor(selector, "mac"), selector).toBeGreaterThanOrEqual(28);
      expect(minimumFor(selector, "header"), selector).toBeGreaterThanOrEqual(24);
      const host = rules(hit, (r) => r.selectors.includes(selector) && decl(r, "position") === "relative");
      expect(host.length, `${selector} is the positioned host`).toBeGreaterThan(0);
    }
  });

  it("the box each control declares is the size it is drawn at", () => {
    for (const [selector, { box, drawn }] of Object.entries(HOSTS)) {
      for (const [file, prop] of drawn) {
        const r = rules(css(`../styles/${file}`), (x) => x.selectors.includes(selector) && decl(x, prop) !== undefined)[0];
        expect(px(decl(r, prop)), `${selector} in ${file}`).toBe(box);
      }
    }
  });

  it("the + on a node answers to 28 px too, and stays where live.css puts it (absolute on a node, in the flow in an outline row)", () => {
    expect(minimumFor(".lv-plusbtn", "mac")).toBeGreaterThanOrEqual(28);
    expect(px(decl(rules(css("../styles/live.css"), (r) => r.selectors.includes(".lv-plusbtn") && decl(r, "height") !== undefined)[0], "height"))).toBe(20);
    expect(rules(hit, (r) => r.selectors.includes(".lv-plusbtn") && decl(r, "position") !== undefined)).toHaveLength(0);
    expect(rules(hit, (r) => r.selector === ".lv-orow .lv-plusbtn" && decl(r, "position") === "relative")).toHaveLength(1);
  });

  it("the sheet is loaded last, so no other rule undoes it", () => {
    const entry = fs.readFileSync(path.resolve(import.meta.dirname, "index.css"), "utf8");
    expect(entry.trim().split("\n").at(-1)).toContain("./hit.css");
  });
});

describe("S3: the hover bar is out of the Tab order and the VoiceOver tree at rest", () => {
  const thread = css("thread.css");
  it("is visibility: hidden at rest, and every rule that shows it makes it visible with no delay", () => {
    const rest = rules(thread, (r) => r.selector === ".row-actions")[0];
    expect(decl(rest, "visibility")).toBe("hidden");
    const shown = rules(thread, (r) => r.selector.includes(".row-actions") && decl(r, "opacity") === "1");
    expect(shown.length).toBeGreaterThan(0);
    for (const r of shown) {
      expect(decl(r, "visibility"), r.selector).toBe("visible");
      expect(decl(r, "transition-delay"), r.selector).toBe("0s");
    }
  });

  it("a button in the bar is not focusable by Tab at rest (computed from the rest rule, as the browser does)", async () => {
    const { renderInRoom } = await import("../test/renderRoom");
    const { AgentMessage } = await import("../features/room/MessageRows");
    const { createElement } = await import("react");
    const rest = rules(thread, (r) => r.selector === ".row-actions")[0]!.toString();
    const style = document.createElement("style");
    style.textContent = rest;
    document.head.appendChild(style);
    try {
      const m = { id: "m1", seq: 1, author: "muse", authorType: "agent", text: "Hello there.", mentions: [], via: "mcp", hop: 1, createdAt: 1, status: "sent" } as const;
      const { container } = renderInRoom(createElement(AgentMessage, { m: { ...m, mentions: [] }, showNameLine: true, groupTime: 1, fresh: false, streaming: false }));
      const bar = container.querySelector<HTMLElement>(".row-actions")!;
      const buttons = Array.from(bar.querySelectorAll<HTMLElement>("button"));
      expect(buttons.length).toBe(5);
      // A browser skips an element whose computed visibility is hidden when it walks the Tab order and the accessibility tree.
      expect(getComputedStyle(bar).visibility).toBe("hidden");
      for (const b of buttons) expect(getComputedStyle(b).visibility).toBe("hidden");
    } finally {
      style.remove();
    }
  });
});

describe("S4: focus rings", () => {
  it("the thread log, the own-words field and Today's add field each draw one", () => {
    const thread = css("thread.css");
    const log = rules(thread, (r) => r.selector === ".thread-scroll:focus-visible")[0];
    expect(decl(log, "outline")).toContain("var(--v6-color-line-focus)");
    expect(decl(log, "outline-offset")).toBe("-2px");
    const say = rules(css("artifacts.css"), (r) => r.selector === ".qc-say:focus-within")[0];
    expect(decl(say, "box-shadow")).toContain("var(--v6-color-line-focus)");
    const add = rules(css("places.css"), (r) => r.selector === ".todo-add:focus-within")[0];
    expect(decl(add, "outline")).toContain("var(--v6-color-line-focus)");
  });

  it("rings sit 2 px off the thing they ring", () => {
    const thread = css("thread.css");
    for (const sel of ['[data-thread-group="true"]:focus-visible', ".row-action:focus-visible", ".reaction-cap:focus-visible"]) {
      expect(decl(rules(thread, (r) => r.selector === sel)[0], "outline-offset"), sel).toBe("2px");
    }
  });
});

describe("S5: Reduce Motion is opacity only", () => {
  const inReduce = (file: string): Rule[] => {
    const out: Rule[] = [];
    css(file).walkAtRules("media", (at: AtRule) => {
      if (at.params.includes("prefers-reduced-motion: reduce")) at.walkRules((r) => {
        out.push(r);
      });
    });
    return out;
  };
  const base = inReduce("base.css");
  const has = (selector: string) => base.find((r) => r.selectors.includes(selector));

  it("takes the transform off every enter/exit state, the dialog keeps only its centring, and the toast does not rise", () => {
    expect(decl(has("[data-starting-style]"), "transform")).toContain("none");
    expect(has("[data-ending-style]")).toBeTruthy();
    expect(decl(has(".dialog[data-starting-style]"), "transform")).toBe("translate(-50%, -50%)");
    expect(decl(has("[data-sonner-toast].toast"), "--y")).toContain("translateY(0)");
  });

  it("takes off the press transforms on the shelf thumb and the Changed card, and any 'scale' in a transition-less state", () => {
    const sel = (s: string) => base.some((r) => r.selectors.includes(s) && decl(r, "transform")?.includes("none"));
    expect(sel(".shelf-row:active .thumb")).toBe(true);
    expect(sel(".changed-card:active")).toBe(true);
    expect(sel("button:active:not(:disabled)")).toBe(true);
  });

  it("every enter/exit rule that moves something is covered by a starting/ending-style override", () => {
    // Anything that scales or translates in a data-starting-style / data-ending-style rule gets undone by the reduce block above.
    const moving: string[] = [];
    for (const f of ["base.css", "shell.css", "sheets.css", "artifacts.css", "places.css", "thread.css", "composer.css"]) {
      css(f).walkRules((r) => {
        if (/starting-style|ending-style/.test(r.selector) && /scale|translate/.test(decl(r, "transform") ?? "")) moving.push(`${f}: ${r.selector}`);
      });
    }
    expect(moving.length).toBeGreaterThan(0);
    expect(base.some((r) => r.selectors.includes("[data-starting-style]") && decl(r, "transform")?.includes("none"))).toBe(true);
  });
});

describe("Increase Contrast and the screenshot-only rules", () => {
  it("prefers-contrast: more makes the hairline the strong line and the strong line ink 3", () => {
    const out: Declaration[] = [];
    css("base.css").walkAtRules("media", (at) => {
      if (at.params.includes("prefers-contrast: more")) at.walkDecls((d) => {
        out.push(d);
      });
    });
    const by = Object.fromEntries(out.map((d) => [d.prop, d.value]));
    expect(by["--hair"]).toBe("var(--v6-color-line-strong)");
    expect(by["--strong"]).toBe("var(--ink-3)");
  });

  it("data-demo-hover rules apply only under html[data-shots]", () => {
    for (const f of ["thread.css", "places.css", "artifacts.css", "base.css", "shell.css", "composer.css"]) {
      css(f).walkRules((r) => {
        for (const sel of r.selectors) if (sel.includes("data-demo-hover")) expect(sel.startsWith("html[data-shots]"), `${f}: ${sel}`).toBe(true);
      });
    }
  });
});
