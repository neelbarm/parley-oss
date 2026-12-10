/**
 * Ownership: Tests for live sentences: version summary, Loose, capsule, table line.
 */

import { describe, expect, it } from "vitest";
import {
  liveCanonicalDoc,
  liveCapsuleSentence,
  liveChangeSummary,
  liveEdit,
  liveLooseSentence,
  liveLooseSentences,
  liveTableChangeLine,
  type LiveAppliedOp,
  type LiveChange,
  type LiveDoc,
  type LiveNode,
} from "../live";
import { AUTHORS, ids, pick, randomDoc, randomOps, rng } from "./liveFixtures";

type Ch = Pick<LiveChange, "author" | "acceptedBy" | "ops">;

const add = (author: LiveNode["author"], parentText: string | null, id = "x"): LiveAppliedOp => ({ kind: "add", id, author, parentId: parentText, parentText });
const move = (author: LiveNode["author"]): LiveAppliedOp => ({ kind: "move", id: "m", author, parentId: "p", parentText: "Doing", fromParentId: "q", fromParentText: "To do" });

describe("live summary sentences", () => {
  it("writes the version sentence for adds grouped by place", () => {
    expect(liveChangeSummary("map", { author: "muse", ops: [add("muse", "Food"), add("muse", "Food"), add("muse", "Costs")] })).toBe(
      "Muse added 3: two under Food, one under Costs.",
    );
    expect(liveChangeSummary("map", { author: "muse", ops: [add("muse", "Food")] })).toBe("Muse added 1 under Food.");
    expect(liveChangeSummary("map", { author: "duet", ops: [add("duet", null), add("duet", null)] })).toBe("Duet added 2 at the top level.");
    expect(liveChangeSummary("list", { author: "duet", ops: [add("duet", "This week")] })).toBe("Duet added 1 under This week.");
    expect(liveChangeSummary("list", { author: "duet", ops: [add("duet", null)] })).toBe("Duet added 1.");
    expect(liveChangeSummary("board", { author: "duet", ops: [add("duet", "Doing")] })).toBe("Duet added 1 card to Doing.");
    const many = ["A", "B", "C", "D"].map((p) => add("muse", p));
    expect(liveChangeSummary("map", { author: "muse", ops: many })).toBe("Muse added 4 in 4 places.");
  });

  it("writes moves, edits, ticks and removals, cards named on a board", () => {
    expect(liveChangeSummary("board", { author: "muse", ops: [move("duet"), move("muse"), add("muse", "Doing")] })).toBe(
      "Muse moved 2 cards and added 1 to Doing.",
    );
    expect(
      liveChangeSummary("list", {
        author: "duet",
        ops: [
          { kind: "edit", id: "a", author: "duet", fields: ["done"], ticked: true },
          { kind: "edit", id: "b", author: "duet", fields: ["text"] },
          { kind: "remove", id: "c", author: "duet", count: 1 },
        ],
      }),
    ).toBe("Duet reworded 1, ticked 1 and removed 1.");
  });

  it("writes the owner's own sentences: re-attach, restore, discard, from a slip, accepted proposals", () => {
    const re = (author: LiveNode["author"]): LiveAppliedOp => ({ kind: "reattach", id: "r", author, parentId: "costs", parentText: "Costs" });
    expect(liveChangeSummary("map", { author: "owner", ops: [re("muse"), re("muse")] })).toBe("You re-attached Muse's 2 under Costs.");
    expect(liveChangeSummary("map", { author: "owner", ops: [re("muse"), re("dots")] })).toBe("You re-attached 2 under Costs.");
    expect(liveChangeSummary("map", { author: "owner", ops: [{ kind: "restore", toVersion: 9 }] })).toBe("You restored version 9.");
    expect(liveChangeSummary("map", { author: "owner", ops: [{ kind: "discard", id: "d", author: "muse", count: 1 }, { kind: "discard", id: "e", author: "muse", count: 1 }] })).toBe(
      "You discarded 2 loose.",
    );
    expect(liveChangeSummary("map", { author: "owner", ops: [add("dots", "Food")] })).toBe("You added 1 from Dots under Food.");
    expect(liveChangeSummary("map", { author: "owner", ops: [add("owner", "Food")] })).toBe("You added 1 under Food.");
    expect(
      liveChangeSummary("map", { author: "instinct", acceptedBy: "owner", ops: [{ kind: "edit", id: "a", author: "muse", fields: ["text"] }] }),
    ).toBe("Instinct reworded 1, accepted by you.");
  });

  it("writes the Loose sentence per kind and per author", () => {
    expect(liveLooseSentence("map", "muse", 2)).toBe("Muse added 2 under a branch you removed.");
    expect(liveLooseSentence("board", "duet", 1)).toBe("Duet added 1 to a column you removed.");
    expect(liveLooseSentences("map", [{ author: "muse" }, { author: "duet" }, { author: "muse" }])).toEqual([
      "Muse added 2 under a branch you removed.",
      "Duet added 1 under a branch you removed.",
    ]);
  });

  it("writes the capsule under the bar and the table change line", () => {
    const changes: Ch[] = [
      { author: "muse", ops: [move("duet"), move("muse")] },
      { author: "owner", ops: [add("owner", "Doing")] },
      { author: "duet", ops: [add("duet", "Doing")] },
      { author: "instinct", acceptedBy: "owner", ops: [add("instinct", "Doing")] },
    ];
    expect(liveCapsuleSentence("board", changes, { sinceLabel: "9:10" })).toBe("Muse moved 2 cards and Duet added 1 since 9:10");
    expect(liveCapsuleSentence("board", changes, { sinceLabel: "9:10", compact: true })).toBe("3 changes since 9:10");
    const mapChanges: Ch[] = [
      { author: "muse", ops: [add("muse", "Food"), add("muse", "Food"), add("muse", "Food")] },
      { author: "instinct", ops: [add("instinct", "Costs"), add("instinct", "Costs")] },
    ];
    expect(liveCapsuleSentence("map", mapChanges, { sinceLabel: "9:10" })).toBe("Muse added 3 and Instinct added 2 since 9:10");
    expect(liveCapsuleSentence("map", mapChanges.slice(0, 1), { sinceLabel: "9:10", looseCount: 2 })).toBe("Muse added 3 since 9:10. 2 are loose.");
    expect(liveCapsuleSentence("map", [{ author: "owner", ops: [add("owner", "Food")] }], { sinceLabel: "9:10" })).toBeNull();
    expect(liveTableChangeLine(changes, { sinceLabel: "9:10" })).toBe("2 moved and 1 new since 9:10");
    expect(liveTableChangeLine(mapChanges, { sinceLabel: "9:10", only: "muse" })).toBe("3 new from Muse since 9:10");
    expect(liveTableChangeLine([], { sinceLabel: "9:10" })).toBeNull();
  });

  it("keeps every sentence within 160 characters, whatever the text (property)", () => {
    const long = "W".repeat(200);
    for (let seed = 1; seed <= 300; seed += 1) {
      const r = rng(30000 + seed);
      const kind = (["map", "board", "list"] as const)[seed % 3];
      const base = randomDoc(r, kind, 40);
      const start: LiveDoc = liveCanonicalDoc({ ...base, nodes: base.nodes.map((n) => ({ ...n, text: r() < 0.5 ? long.slice(0, 120) : n.text })) });
      const actor = pick(r, AUTHORS);
      const res = liveEdit({ doc: start, actor, ops: randomOps(r, start, actor), newId: ids(`s${seed}`) });
      if (!res.change) continue;
      const s = liveChangeSummary(kind, res.change);
      expect(s.length).toBeLessThanOrEqual(160);
      expect(s.length).toBeGreaterThan(5);
      const cap = liveCapsuleSentence(kind, [res.change, res.change], { sinceLabel: "12:45", looseCount: 300 });
      if (cap) expect(cap.length).toBeLessThanOrEqual(160);
    }
    const groups = ["A", "B", "C"].map((p) => p + long);
    expect(liveChangeSummary("map", { author: "instinct", ops: groups.map((g) => add("instinct", g)) }).length).toBeLessThanOrEqual(160);
  });
});
