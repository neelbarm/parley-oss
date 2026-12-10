/**
 * Ownership: B8 core tests for Playground helpers (`packages/core/src/playground.ts`): lede, the live
 * thumbnail shape, since-seen tallies and the change line, On the table, node ids, thumbnail sniff,
 * and the worst-case size of one change row against the ops budget.
 */

import { describe, expect, it } from "vitest";
import {
  LIVE_CAPS,
  addSinceSeen,
  artifactLede,
  LEDE_SOURCE_CHARS,
  changedSinceSeen,
  documentVersionSummary,
  liveChangeTally,
  liveCreatedSummary,
  liveEdit,
  liveEmptyDoc,
  liveIdCouldHaveExisted,
  liveRemovedIdsAfter,
  LIVE_REMOVED_IDS_KEPT,
  liveNodeId,
  liveRestore,
  liveShape,
  onTheTable,
  PLAYGROUND_LIMITS,
  playgroundChangeLine,
  sniffThumbBytes,
  type LiveDoc,
  type LiveOp,
} from "../index";
import { randomDoc, rng } from "./liveFixtures";

const ids = (v: number) => (_t: string, i: number) => liveNodeId(v, i);

function build(kind: LiveDoc["kind"], ops: LiveOp[]): LiveDoc {
  const doc = liveEmptyDoc(kind);
  return liveEdit({ doc, actor: "owner", ops, newId: ids(1) }).doc;
}

describe("lede", () => {
  it("takes plain text from blocks, markdown and text kinds, capped at 240 at a word", () => {
    const blocks = JSON.stringify({
      blocks: [
        { type: "heading", text: "Lisbon in May" },
        { type: "text", text: "Two rooms are on hold until Friday." },
        { type: "checklist", items: [{ id: "a", text: "Book the train" }] },
      ],
    });
    expect(artifactLede("blocks", blocks)).toBe("Lisbon in May Two rooms are on hold until Friday. Book the train");
    expect(artifactLede("markdown", "# Plan\n\n- **Stay** in [Alfama](https://x.y)\n")).toBe("Plan Stay in Alfama");
    const long = artifactLede("markdown", "word ".repeat(200))!;
    expect(long.length).toBeLessThanOrEqual(240);
    expect(long.endsWith("…")).toBe(true);
    expect(artifactLede("csv", "a,b\n1,2")).toBe("a,b 1,2");
  });
  it("runs in linear time on hostile markdown up to the 200 KB post cap (B8 review S1)", () => {
    const hostile = [
      "[".repeat(200_000),
      "![".repeat(100_000),
      "[".repeat(100_000) + "]".repeat(100_000),
      "[a](".repeat(50_000),
      "```".repeat(66_000),
      "x".repeat(8_000) + "[".repeat(192_000),
    ];
    for (const md of hostile) {
      const started = performance.now();
      artifactLede("markdown", md);
      // Was 46 s for 200 KB of "[" (quadratic). Generous for a loaded machine.
      expect(performance.now() - started).toBeLessThan(250);
    }
    // Only the first 8 KB is read: text past it never reaches the lede.
    expect(artifactLede("markdown", " ".repeat(LEDE_SOURCE_CHARS) + "late words")).toBeNull();
    expect(artifactLede("code", " ".repeat(LEDE_SOURCE_CHARS) + "late")).toBeNull();
    // B9 review N4: the cut never leaves half an emoji.
    const emoji = artifactLede("markdown", "a ".repeat(60) + "😀".repeat(200))!;
    expect(emoji).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(emoji.endsWith("😀…") || emoji.endsWith(" …") || emoji.endsWith("a…")).toBe(true);
    // Links still collapse to their text.
    expect(artifactLede("markdown", "See ![map](https://x.y/a.png) and [the plan](https://x.y/p)")).toBe("See map and the plan");
  });
  it("is null for files, live kinds, broken blocks and empty text", () => {
    expect(artifactLede("image", "x")).toBeNull();
    expect(artifactLede("map", "x")).toBeNull();
    expect(artifactLede("blocks", "{not json")).toBeNull();
    expect(artifactLede("markdown", "   ")).toBeNull();
  });
});

describe("node ids", () => {
  it("are version.index and a made-up id cannot have existed", () => {
    expect(liveNodeId(12, 3)).toBe("12.3");
    expect(liveIdCouldHaveExisted("12.3", 12)).toBe(true);
    expect(liveIdCouldHaveExisted("13.0", 12)).toBe(false);
    expect(liveIdCouldHaveExisted("0.0", 12)).toBe(false);
    expect(liveIdCouldHaveExisted("made-up", 12)).toBe(false);
    expect(liveIdCouldHaveExisted("1.2.3", 12)).toBe(false);
    // B8 review N14: the recently-removed list, newest last, capped; restored ids leave it.
    const gone = (id: string) => ({ id, before: {}, after: null });
    const back = (id: string) => ({ id, before: null, after: {} });
    expect(liveRemovedIdsAfter([], [gone("1.0"), gone("1.1")])).toEqual(["1.0", "1.1"]);
    expect(liveRemovedIdsAfter(["1.0", "1.1"], [back("1.0"), gone("2.0")])).toEqual(["1.1", "2.0"]);
    const many = Array.from({ length: LIVE_REMOVED_IDS_KEPT }, (_, i) => `1.${i}`);
    expect(liveRemovedIdsAfter(many, [gone("9.0")])).toEqual([...many.slice(1), "9.0"]);
  });
});

describe("live shape (thumbnail)", () => {
  it("keeps at most 24 nodes, parents first, and every top-level branch of a map", () => {
    const r = rng(8);
    for (let i = 0; i < 80; i += 1) {
      const kind = (["map", "board", "list"] as const)[i % 3]!;
      const doc = randomDoc(r, kind, 300);
      const shape = liveShape(doc);
      expect(shape.nodes.length).toBeLessThanOrEqual(24);
      shape.nodes.forEach((n, at) => {
        expect(n.parent).toBeLessThan(at);
        if (n.parent >= 0) expect(n.depth).toBe(shape.nodes[n.parent]!.depth + 1);
        else expect(n.depth).toBe(1);
        expect(n.text.length).toBeLessThanOrEqual(PLAYGROUND_LIMITS.shapeTextChars);
      });
      expect(shape.version).toBe(doc.version);
      expect(shape.loose).toBe(doc.loose.length);
      if (kind === "map") {
        const loose = new Set(doc.loose.map((l) => l.nodeId));
        const tops = doc.nodes.filter((n) => n.parentId === null && !loose.has(n.id)).length;
        expect(shape.nodes.filter((n) => n.depth === 1).length).toBe(Math.min(tops, 24));
      }
      // The JSON stays small (it lives on the artifacts row).
      expect(JSON.stringify(shape).length).toBeLessThan(4_000);
    }
  });
  it("draws a board as up to 6 columns of 3 cards, rings unseen, and ticks list rows", () => {
    const board = build("board", [
      ...Array.from({ length: 8 }, (_, i) => ({ op: "add" as const, temp_id: `c${i}`, parent_id: null, text: `Col ${i}` })),
      ...Array.from({ length: 5 }, (_, i) => ({ op: "add" as const, temp_id: `k${i}`, parent_id: "c0", text: `Card ${i}` })),
    ]);
    const shape = liveShape({ ...board, unseen: [board.nodes.find((n) => n.text === "Card 0")!.id] });
    expect(shape.nodes.filter((n) => n.depth === 1)).toHaveLength(6);
    expect(shape.nodes.filter((n) => n.depth === 2)).toHaveLength(3);
    expect(shape.nodes.filter((n) => n.unseen)).toHaveLength(1);
    expect(shape.containers).toBe(8);
    expect(shape.items).toBe(5);
    const list = build("list", [
      { op: "add", temp_id: "s", parent_id: null, text: "This week", section: true },
      { op: "add", temp_id: "r", parent_id: "s", text: "Pack" },
    ]);
    const ls = liveShape(list);
    expect(ls.nodes.map((n) => [n.text, n.done])).toEqual([["This week", undefined], ["Pack", false]]);
  });
});

describe("since seen and the change line", () => {
  it("tallies per author and reads as one sentence", () => {
    let s = addSinceSeen(undefined, "muse", { added: 3 });
    s = addSinceSeen(s, "duet", { moved: 2, added: 1 });
    s = addSinceSeen(s, "muse", { added: 1 });
    s = addSinceSeen(s, "owner", { added: 9 });
    expect(playgroundChangeLine(s, { sinceLabel: "9:10" })).toBe("2 moved and 5 new since 9:10");
    expect(playgroundChangeLine(s, { sinceLabel: "9:10", only: "muse" })).toBe("4 new from Muse since 9:10");
    expect(playgroundChangeLine([], { sinceLabel: "9:10" })).toBeNull();
    expect(playgroundChangeLine(addSinceSeen(undefined, "muse", { versions: 2 }), { sinceLabel: "9:10" })).toBe("2 new versions since 9:10");
  });
  it("counts a change's ops", () => {
    const doc = build("map", [{ op: "add", temp_id: "a", parent_id: null, text: "Food" }]);
    const res = liveEdit({
      doc,
      actor: "muse",
      ops: [
        { op: "add", temp_id: "x", parent_id: "1.0", text: "Tapas" },
        { op: "add", temp_id: "y", parent_id: "1.0", text: "Fish" },
      ],
      newId: ids(2),
    });
    expect(liveChangeTally(res.change!)).toEqual({ added: 2, moved: 0, changed: 0, removed: 0 });
  });
});

describe("on the table", () => {
  const item = (at: number | null, by: "owner" | "muse" | null, seen: number | null) => ({ lastChangeAt: at, lastChangeBy: by, ownerSeenAt: seen });
  it("keeps someone else's changes since the owner looked, newest first, at most three", () => {
    const items = [item(5, "muse", 1), item(9, "muse", null), item(7, "owner", 1), item(3, "muse", 4), item(8, "muse", 2), item(6, "muse", 1), item(null, null, null)];
    expect(onTheTable(items).map((i) => i.lastChangeAt)).toEqual([9, 8, 6]);
    expect(onTheTable(items, 2)).toHaveLength(2);
    expect(changedSinceSeen(item(null, null, null))).toBe(false);
    expect(changedSinceSeen(item(3, "muse", 4))).toBe(false);
  });
});

describe("sentences", () => {
  it("names the first version and document versions", () => {
    expect(liveCreatedSummary("map", "owner", 0)).toBe("You started this map.");
    expect(liveCreatedSummary("board", "owner", 4)).toBe("You started this board with 4.");
    expect(documentVersionSummary("muse", 1)).toBe("Muse made this.");
    expect(documentVersionSummary("muse", 3)).toBe("Muse wrote version 3.");
  });
});

describe("thumbnail sniff", () => {
  it("accepts JPEG and WebP up to 24 KB and nothing else", () => {
    const jpeg = new Uint8Array(100);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
    expect(sniffThumbBytes(jpeg)).toBe("image/jpeg");
    const webp = new Uint8Array(100);
    webp.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
    webp.set([..."WEBPVP8 "].map((c) => c.charCodeAt(0)), 8);
    expect(sniffThumbBytes(webp)).toBe("image/webp");
    const big = new Uint8Array(24 * 1024 + 1);
    big.set([0xff, 0xd8, 0xff]);
    expect(sniffThumbBytes(big)).toBeNull();
    const png = new Uint8Array(100);
    png.set([0x89, 0x50, 0x4e, 0x47]);
    expect(sniffThumbBytes(png)).toBeNull();
    const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>");
    expect(sniffThumbBytes(svg)).toBeNull();
  });
});

describe("ops budget: the worst single change fits one row", () => {
  it("a full 300-node map with 280-char notes, replaced by a restore, is under the row cap", () => {
    const caps = LIVE_CAPS.map;
    const ops: LiveOp[] = [];
    for (let i = 0; i < caps.maxItems; i += 1) {
      ops.push({
        op: "add",
        temp_id: `t${i}`,
        parent_id: i < 6 ? (i === 0 ? null : `t${i - 1}`) : `t${i % 5}`,
        text: "x".repeat(caps.textChars),
        note: "n".repeat(280),
        due: "2026-12-31",
      });
    }
    const full = liveEdit({ doc: liveEmptyDoc("map"), actor: "owner", ops, newId: ids(1) });
    expect(full.doc.nodes).toHaveLength(300);
    // Every node reworded by the owner, so before and after images differ for all 300.
    const edits: LiveOp[] = full.doc.nodes.map((n) => ({ op: "edit", id: n.id, text: "y".repeat(caps.textChars), note: "m".repeat(280) }));
    const reworded = liveEdit({ doc: full.doc, actor: "owner", ops: edits, newId: ids(2) });
    const restore = liveRestore(reworded.doc, full.doc);
    const worst = Math.max(
      JSON.stringify(full.change).length,
      JSON.stringify(reworded.change).length,
      JSON.stringify(restore.change).length,
    );
    expect(worst).toBeGreaterThan(16 * 1024); // the reason the 16 KB figure was replaced
    expect(worst).toBeLessThan(PLAYGROUND_LIMITS.opsRowMaxBytes);
    expect(worst).toBeLessThan(PLAYGROUND_LIMITS.opsBudgetBytes / 2);
  });
});
