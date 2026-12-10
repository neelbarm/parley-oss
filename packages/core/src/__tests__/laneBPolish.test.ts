/**
 * Ownership: Lane-B polish, core (2026-12-09): the change count beside "N new" agrees with the change line,
 * and `liveTallyOps` counts what the capsule sentence counts.
 */

import { describe, expect, it } from "vitest";
import { liveTallyOps, playgroundChangeCount, playgroundChangeLine, type LiveAppliedOp, type SinceSeenEntry } from "../index";

const e = (author: SinceSeenEntry["author"], p: Partial<SinceSeenEntry>): SinceSeenEntry => ({ author, added: 0, moved: 0, changed: 0, removed: 0, versions: 0, ...p });

describe("playgroundChangeCount", () => {
  it("sums others' changes and versions, never the owner's own, and is 0 for nothing", () => {
    expect(playgroundChangeCount(undefined)).toBe(0);
    expect(playgroundChangeCount([])).toBe(0);
    const rows = [e("muse", { added: 2, moved: 1 }), e("duet", { changed: 1, removed: 1, versions: 2 }), e("owner", { added: 9, versions: 9 })];
    expect(playgroundChangeCount(rows)).toBe(7);
  });

  it("is zero exactly when the change line is empty", () => {
    for (const rows of [[e("owner", { added: 3 })], [e("muse", { versions: 1 })], [e("muse", { removed: 1 })], []]) {
      expect(playgroundChangeCount(rows) === 0).toBe(playgroundChangeLine(rows, { sinceLabel: "9:10" }) === null);
    }
  });
});

describe("liveTallyOps", () => {
  it("separates reworded words from other edits and ticks", () => {
    const ops: LiveAppliedOp[] = [
      { kind: "add", id: "a", author: "muse", parentId: null, parentText: null },
      { kind: "edit", id: "b", author: "muse", fields: ["text"] },
      { kind: "edit", id: "c", author: "muse", fields: ["note"] },
      { kind: "edit", id: "d", author: "muse", fields: ["done"], ticked: true },
      { kind: "move", id: "e", author: "muse", parentId: null, parentText: null, fromParentId: "x", fromParentText: "To do" },
      { kind: "remove", id: "f", author: "muse", count: 1 },
    ];
    expect(liveTallyOps(ops)).toEqual({ added: 1, moved: 1, edited: 1, reworded: 1, ticked: 1, unticked: 0, removed: 1 });
  });
});
