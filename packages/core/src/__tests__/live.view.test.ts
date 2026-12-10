/**
 * Ownership: Tests for the live layout (no overlap), outline (VoiceOver order), tiered agent read
 * (budget) and the live module's purity (B7).
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  LIVE_CAPS,
  liveAgentView,
  liveBoxesOverlap,
  liveCanonicalDoc,
  liveEdit,
  liveLayout,
  liveOutline,
  liveOutlineLabel,
  type LiveAgentNode,
  type LiveDoc,
  type LiveNode,
} from "../live";
import { ids, int, pick, rng } from "./liveFixtures";

function node(id: string, parentId: string | null, author: LiveNode["author"], extra: Partial<LiveNode> = {}): LiveNode {
  return { id, parentId, order: 0, text: id, author, createdV: 1, ...extra };
}

/** A random map tree of n nodes, depth <= 6, random text lengths. */
function randomTree(r: () => number, n: number): LiveDoc {
  const nodes: LiveNode[] = [];
  const depth = new Map<string, number>();
  for (let i = 0; i < n; i += 1) {
    const open = nodes.filter((x) => (depth.get(x.id) ?? 1) < 6);
    const parent = nodes.length === 0 || r() < 0.08 || open.length === 0 ? null : pick(r, open);
    const id = `n${i}`;
    nodes.push(node(id, parent ? parent.id : null, pick(r, ["owner", "muse", "duet"] as const), { order: int(r, 0, 9), text: "x".repeat(int(r, 1, 80)) }));
    depth.set(id, parent ? (depth.get(parent.id) ?? 1) + 1 : 1);
  }
  return liveCanonicalDoc({ kind: "map", version: 1, nodes, unseen: [], loose: [] });
}

describe("live layout", () => {
  it("never overlaps nodes for random trees up to 300 nodes, with collapsed branches and odd sizes (property)", () => {
    for (let seed = 1; seed <= 120; seed += 1) {
      const r = rng(40000 + seed);
      const n = seed <= 10 ? 300 : int(r, 1, 300);
      const d = randomTree(r, n);
      const collapsed = d.nodes.filter(() => r() < 0.05).map((x) => x.id);
      const measure = seed % 2 === 0 ? (x: LiveNode) => ({ width: 20 + (x.text.length * 13) % 290, height: 20 + (x.text.length * 7) % 45 }) : undefined;
      const layout = liveLayout(d, { collapsed, ...(measure ? { measure } : {}), gapY: seed % 3 === 0 ? 0 : 10 });
      const boxes = layout.boxes;
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          if (liveBoxesOverlap(boxes[i]!, boxes[j]!)) {
            throw new Error(`seed ${seed}: ${boxes[i]!.id} overlaps ${boxes[j]!.id}`);
          }
        }
      }
      // Everything not hidden by a collapse is laid out once, plus the root sheet.
      const hidden = boxes.reduce((s, b) => s + b.hiddenCount, 0);
      expect(boxes.length).toBe(n - hidden + 1);
      expect(new Set(boxes.map((b) => b.id)).size).toBe(boxes.length);
      expect(layout.edges.length).toBe(boxes.length - 1);
      for (const b of boxes) {
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.y + b.height).toBeLessThanOrEqual(layout.height + 1e-9);
      }
      // Edges run from the parent's right edge to the child's left edge, left to right.
      for (const e of layout.edges) expect(e.x2).toBeGreaterThan(e.x1);
    }
  });

  it("grows left to right, centres a parent on its children and leaves Loose out", () => {
    const d: LiveDoc = liveCanonicalDoc({
      kind: "map",
      version: 2,
      nodes: [
        node("a", null, "owner", { order: 0 }),
        node("b", "a", "muse", { order: 0 }),
        node("c", "a", "muse", { order: 1 }),
        node("loose", null, "duet", { order: 0 }),
      ],
      unseen: [],
      loose: [{ nodeId: "loose", reason: "parent_removed", version: 2 }],
    });
    const layout = liveLayout(d);
    const by = new Map(layout.boxes.map((b) => [b.id, b]));
    expect(by.has("loose")).toBe(false);
    expect(by.get("b")!.x).toBeGreaterThan(by.get("a")!.x);
    expect(by.get("b")!.y).toBeLessThan(by.get("c")!.y);
    const mid = (k: string) => by.get(k)!.y + by.get(k)!.height / 2;
    expect(mid("a")).toBeCloseTo((mid("b") + mid("c")) / 2, 6);
    expect(layout.edges.find((e) => e.to === "b")!.path.startsWith("M")).toBe(true);
    expect(liveLayout(d, { root: null }).boxes.some((b) => b.id === null)).toBe(false);
  });
});

describe("live outline", () => {
  it("is the same tree in VoiceOver order, Loose first, collapsed branches counted", () => {
    const d: LiveDoc = liveCanonicalDoc({
      kind: "map",
      version: 3,
      nodes: [
        node("food", null, "muse", { order: 0, text: "Food" }),
        node("tapas", "food", "muse", { order: 1, text: "Tapas" }),
        node("fish", "food", "duet", { order: 0, text: "Fish", editedBy: "owner", editedV: 3 }),
        node("bar", "tapas", "muse", { text: "Bar" }),
        node("costs", null, "owner", { order: 1, text: "Costs" }),
        node("lost", null, "muse", { text: "Lost" }),
      ],
      unseen: ["tapas"],
      loose: [{ nodeId: "lost", reason: "parent_removed", version: 3 }],
    });
    const o = liveOutline(d, { collapsed: ["tapas"] });
    expect(o.loose.map((x) => x.id)).toEqual(["lost"]);
    expect(o.rows.map((x) => `${x.depth}:${x.id}`)).toEqual(["1:food", "2:fish", "2:tapas", "1:costs"]);
    const tapas = o.rows.find((x) => x.id === "tapas")!;
    expect(tapas).toMatchObject({ isNew: true, collapsed: true, hiddenCount: 1, position: 2, setSize: 2 });
    expect(liveOutlineLabel("map", tapas)).toBe("Tapas. By Muse. New. 2 of 2 under Food. 1 inside, collapsed.");
    expect(liveOutlineLabel("map", o.rows.find((x) => x.id === "fish")!)).toBe("Fish. By Duet. Placed or reworded by you. 1 of 2 under Food.");
    expect(liveOutlineLabel("map", o.loose[0]!)).toBe("Lost. By Muse. 1 of 1 in Loose.");
  });

  it("reads board cards and list rows for VoiceOver", () => {
    const board = liveCanonicalDoc({
      kind: "board",
      version: 1,
      nodes: [node("doing", null, "owner", { text: "Doing" }), node("k", "doing", "muse", { text: "Paint colours for the hall" })],
      unseen: ["k"],
      loose: [],
    });
    const bo = liveOutline(board);
    expect(liveOutlineLabel("board", bo.rows[0]!)).toBe("Doing, 1 card.");
    expect(liveOutlineLabel("board", bo.rows[1]!)).toBe("Paint colours for the hall. By Muse. New. 1 of 1 in Doing.");
    const list = liveCanonicalDoc({
      kind: "list",
      version: 1,
      nodes: [node("w", null, "owner", { text: "This week" }), node("r", "w", "duet", { text: "Download the plan", done: false })],
      unseen: [],
      loose: [],
    });
    expect(liveOutlineLabel("list", liveOutline(list).rows[1]!)).toBe("Download the plan. Not done. Added by Duet. 1 of 1 in This week.");
  });
});

function walk(nodes: readonly LiveAgentNode[], fn: (n: LiveAgentNode, depth: number) => void, depth = 1): void {
  for (const n of nodes) {
    fn(n, depth);
    if (n.children) walk(n.children, fn, depth + 1);
  }
}

describe("live tiered read for agents", () => {
  it("gives the first two levels in full, id and text to depth 4, child_count beyond", () => {
    const nodes: LiveNode[] = [];
    let parent: string | null = null;
    for (let d = 1; d <= 6; d += 1) {
      const id = `d${d}`;
      nodes.push(node(id, parent, d % 2 ? "muse" : "owner", { text: `level ${d}` }));
      parent = id;
    }
    const view = liveAgentView({ doc: liveCanonicalDoc({ kind: "map", version: 7, nodes, unseen: [], loose: [] }), title: "Trip" });
    const seen: Array<[number, LiveAgentNode]> = [];
    walk(view.outline, (n, depth) => seen.push([depth, n]));
    expect(seen.map(([d]) => d)).toEqual([1, 2, 3, 4]);
    expect(seen[0]![1]).toMatchObject({ id: "d1", author: "muse", author_type: "agent" });
    expect(seen[1]![1]).toMatchObject({ id: "d2", author: "owner", author_type: "human" });
    // B9: compact nodes name their author too (every string from another participant carries it).
    expect(seen[2]![1]).toMatchObject({ id: "d3", author: "muse", author_type: "agent" });
    expect(seen[2]![1].note).toBeUndefined();
    expect(seen[3]![1]).toMatchObject({ id: "d4", child_count: 1 });
    expect(view).toMatchObject({ version: 7, title: "Trip", policy: "open", artifact_kind: "map", loose_count: 0 });
    expect(view.truncated).toBeUndefined();
    // Focus: the subtree under the focus node in full, all the way down.
    const focused = liveAgentView({ doc: liveCanonicalDoc({ kind: "map", version: 7, nodes, unseen: [], loose: [] }), title: "Trip", focusNodeId: "d3" });
    const f: LiveAgentNode[] = [];
    walk(focused.outline, (n) => f.push(n));
    expect(f.map((n) => n.id)).toEqual(["d1", "d2", "d3", "d4", "d5", "d6"]);
    expect(f.find((n) => n.id === "d6")).toMatchObject({ author: "owner", author_type: "human" });
    expect(f.find((n) => n.id === "d1")).toMatchObject({ author: "muse", author_type: "agent" });
  });

  it("stays within its character budget at every kind's caps (property)", () => {
    const full = (kind: LiveDoc["kind"], r: () => number): LiveDoc => {
      const cap = LIVE_CAPS[kind].textChars;
      const nodes: LiveNode[] = [];
      if (kind === "map") {
        const tree = randomTree(r, 300);
        return { ...tree, nodes: tree.nodes.map((n) => ({ ...n, text: "y".repeat(cap), note: "z".repeat(280) })) };
      }
      if (kind === "board") {
        for (let c = 0; c < 8; c += 1) nodes.push(node(`c${c}`, null, "owner", { order: c, text: "C".repeat(cap) }));
        for (let k = 0; k < 200; k += 1) nodes.push(node(`k${k}`, `c${k % 8}`, "duet", { order: k, text: "\"".repeat(cap), due: "2026-12-18" }));
      } else {
        for (let s = 0; s < 5; s += 1) nodes.push(node(`s${s}`, null, "owner", { order: s, text: "S".repeat(cap) }));
        for (let i = 0; i < 300; i += 1) nodes.push(node(`r${i}`, `s${i % 5}`, "muse", { order: i, done: i % 2 === 0, text: "R".repeat(cap), note: "n".repeat(280) }));
      }
      return liveCanonicalDoc({ kind, version: 50, nodes, unseen: [], loose: [] });
    };
    for (const kind of ["map", "board", "list"] as const) {
      const d = full(kind, rng(kind.length));
      for (const budget of [600, 2_000, 8_000, 16_000, 64_000]) {
        const view = liveAgentView({ doc: d, title: "T".repeat(200), budgetChars: budget, ...(kind === "map" ? { focusNodeId: d.nodes[5]!.id } : {}) });
        expect(JSON.stringify(view).length).toBeLessThanOrEqual(budget);
        if (budget <= 16_000) expect(view.truncated).toBe(true);
      }
    }
    // A small object fits whole and says nothing about truncation.
    const small = liveEdit({
      doc: { kind: "list", version: 0, nodes: [], unseen: [], loose: [] },
      actor: "owner",
      ops: [{ op: "add", temp_id: "a", parent_id: null, text: "Milk" }],
      newId: ids("o"),
    }).doc;
    const view = liveAgentView({ doc: small, title: "Shopping" });
    expect(view.truncated).toBeUndefined();
    expect(view.outline).toEqual([{ id: "o-a", text: "Milk", author: "owner", author_type: "human", done: false }]);
    expect(view.children_are).toBe("rows");
  });
});

describe("live module purity", () => {
  it("imports only zod and core modules: no React, React Native, DOM, Convex or Node", () => {
    const dir = path.resolve(__dirname, "../live");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".ts"));
    expect(files.sort()).toEqual(["engine.ts", "index.ts", "layout.ts", "outline.ts", "read.ts", "schema.ts", "summary.ts", "tree.ts"]);
    for (const f of files) {
      const src = fs.readFileSync(path.join(dir, f), "utf8");
      const specifiers = [...src.matchAll(/\bfrom\s+["']([^"']+)["']/g)].map((m) => m[1]!);
      for (const s of specifiers) expect(s === "zod" || s.startsWith("./") || s.startsWith("../"), `${f} imports ${s}`).toBe(true);
      expect(src, f).not.toMatch(/\b(?:window|document|navigator|HTMLElement|localStorage|requestAnimationFrame|Date\.now|Math\.random)\b/);
      expect(src, f).not.toMatch(/\brequire\(|\bimport\(/);
    }
  });
});
