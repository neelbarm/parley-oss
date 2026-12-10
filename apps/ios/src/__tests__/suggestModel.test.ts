// Ownership: The pure rules of suggested edits on a document, the room ledger and "On the table": picks are held on the
// device, one write sends them with the version the owner was shown, the words are Parley's own, and agent text is cleaned before it is drawn.
import type { DiffItem } from "@parley/core";
import {
  afterSentence,
  clampDiffText,
  itemVerb,
  ledgerDateline,
  ledgerProposalHead,
  ledgerSwitchLine,
  pickCounts,
  picksSentence,
  primaryLabel,
  resolvedSentence,
  setPick,
  writeIsReject,
  subLine,
  suggestionsLine,
  tableLimit,
  tableChangeLine,
  waitingWords,
  writeRequest,
  writtenSentence,
  type Picks,
} from "../suggest/model";

const item = (index: number, op: DiffItem["op"]): DiffItem => ({ index, op, unitKind: "paragraph", currentIndex: index, proposedIndex: index, before: "a", after: "b", beforeText: "a", afterText: "b", base: null, conflict: false, conflictReason: null });
const items = [item(0, "replace"), item(1, "add"), item(2, "remove"), item(3, "replace")];
const none: Picks = new Map();

describe("picks are held on the device", () => {
  it("accepts, rejects, and takes a pick back by pressing it again", () => {
    let p = setPick(none, 1, "accepted");
    expect(p.get(1)).toBe("accepted");
    p = setPick(p, 1, "rejected");
    expect(p.get(1)).toBe("rejected");
    p = setPick(p, 1, "rejected");
    expect(p.has(1)).toBe(false);
  });
  it("counts accepted, rejected and open", () => {
    const p = setPick(setPick(none, 0, "accepted"), 2, "rejected");
    expect(pickCounts(items, p)).toEqual({ accepted: 1, rejected: 1, open: 2 });
  });
  it("ignores a pick for an item that is not in the diff", () => {
    expect(pickCounts(items, new Map([[9, "accepted" as const]]))).toEqual({ accepted: 0, rejected: 0, open: 4 });
  });
});

describe("the one write", () => {
  it("sends only the accepted positions, with the version the owner was shown", () => {
    const p = setPick(setPick(none, 3, "accepted"), 0, "accepted");
    expect(writeRequest(items, p, 4)).toEqual({ decision: "accept", items: [0, 3], expectedVersion: 4 });
  });
  it("accepts everything with no picks list, still bound to the version", () => {
    const all = items.reduce((m, it) => setPick(m, it.index, "accepted"), none);
    expect(writeRequest(items, all, 4)).toEqual({ decision: "accept", expectedVersion: 4 });
  });
  it("rejects when nothing is accepted, and leaves open items out", () => {
    expect(writeRequest(items, setPick(none, 1, "rejected"), 4)).toEqual({ decision: "reject" });
    expect(writeRequest(items, none, 4)).toEqual({ decision: "reject" });
  });
  it("names the button by what it will do", () => {
    expect(primaryLabel(items, none, 5)).toBe("Reject all 4");
    expect(primaryLabel(items, setPick(none, 0, "accepted"), 5)).toBe("Write version 5");
  });
});

describe("Parley's sentences", () => {
  it("says the head line from the kind of change", () => {
    expect(itemVerb("replace")).toBe("would rewrite this");
    expect(itemVerb("add")).toBe("would add this");
    expect(itemVerb("remove")).toBe("would remove this");
  });
  it("says the picks and what they will become", () => {
    const p = setPick(setPick(none, 0, "accepted"), 2, "rejected");
    expect(picksSentence(pickCounts(items, p), 5, "muse")).toBe("1 accepted, 1 rejected, 2 open. What you accept becomes version 5, credited to Muse and accepted by you. Anything still open is left out.");
  });
  it("adds the old-base sentence only when the base is old", () => {
    const at = Date.parse("2026-12-09T21:38:00");
    expect(subLine({ author: "muse", count: 4, at, baseVersion: 3, currentVersion: 4 }).rest).toMatch(/^suggested 4 changes at .*\. Made against version 3, shown against version 4, the one you have\.$/);
    expect(subLine({ author: "muse", count: 1, at, baseVersion: 4, currentVersion: 4 }).rest).toMatch(/^suggested 1 change at [^.]*\.$/);
    expect(subLine({ author: "muse", count: 1, at, baseVersion: 4, currentVersion: 4 }).name).toBe("Muse");
  });
  it("says what was written and what is left", () => {
    expect(writtenSentence(5, "muse")).toBe("Version 5 written, credited to Muse");
    expect(afterSentence({ author: "muse", total: 4, at: Date.parse("2026-12-09T21:38:00"), accepted: 3, rejected: 1 })).toMatch(/^None open\. Of Muse's 4 from .* you accepted 3 and rejected 1\.$/);
  });
});

describe("agent text is cleaned and bounded before it is drawn", () => {
  it("strips control and bidi characters", () => {
    expect(clampDiffText("a‮b\u0007c")).toBe("abc");
  });
  it("cuts a very long unit with an ellipsis", () => {
    const out = clampDiffText("x".repeat(5000));
    expect(out.length).toBeLessThanOrEqual(1501);
    expect(out.endsWith("…")).toBe(true);
  });
  it("leaves nothing for a missing text", () => {
    expect(clampDiffText(null)).toBe("");
  });
});

describe("the ledger's words", () => {
  it("says the dateline with the waiting count only when something waits", () => {
    expect(ledgerDateline("Main", 0)).toBe("what Main has agreed");
    expect(ledgerDateline("Main", 3)).toBe("what Main has agreed, 3 waiting for you");
    expect(waitingWords(1)).toBe("1 waiting for you");
  });
  it("says what the switch does, and the cap only when it is close", () => {
    expect(ledgerSwitchLine(true, "Main", 11)).toBe("On. Agents in Main get these 11 rows each time they check in.");
    expect(ledgerSwitchLine(true, "Main", 36)).toBe("On. Agents in Main get these 36 rows each time they check in. Agents receive the newest 40.");
    expect(ledgerSwitchLine(false, "Main", 11)).toBe("Off. The rows stay here for you. Agents stop receiving them and can no longer propose.");
  });
  it("heads a proposal by the section its row would land in", () => {
    expect(ledgerProposalHead({ op: "add" }, "Decisions")).toBe("proposes a decision");
    expect(ledgerProposalHead({ op: "add" }, "Open questions")).toBe("proposes a question");
    expect(ledgerProposalHead({ op: "add" }, "Something else")).toBe("proposes a row");
    expect(ledgerProposalHead({ op: "edit" }, "Decisions")).toBe("would reword the row above");
    expect(ledgerProposalHead({ op: "remove" }, "Decisions")).toBe("would remove the row above");
  });
});

describe("on the table", () => {
  it("holds two on the phone", () => {
    expect(tableLimit()).toBe(2);
  });
  it("says what changed with the marks first and the key filter counting one agent's changes", () => {
    const since = [
      { author: "muse", added: 2, moved: 0, changed: 0, removed: 0, versions: 0 },
      { author: "duet", added: 3, moved: 2, changed: 0, removed: 0, versions: 0 },
    ];
    expect(tableChangeLine(since as never, "9:10 AM", null)).toBe("2 moved and 5 new since 9:10 AM");
    expect(tableChangeLine(since as never, "9:10 AM", "muse")).toBe("2 new from Muse since 9:10 AM");
    expect(tableChangeLine([], "9:10 AM", null)).toBeNull();
  });
  it("says that something waits on a document or the ledger, and nothing when nothing does", () => {
    expect(suggestionsLine(0, "markdown", false)).toBeNull();
    expect(suggestionsLine(1, "markdown", false)).toBe("A suggestion waits");
    expect(suggestionsLine(3, "markdown", false)).toBe("3 suggestions wait");
    expect(suggestionsLine(3, "list", true)).toBe("3 proposals wait");
    expect(suggestionsLine(2, "map", false)).toBeNull();
  });
});

describe("B10 UI review: the write that throws everything away is never the bright button or a bare keystroke", () => {
  it("is a reject while nothing is accepted, and a write once one is", () => {
    expect(writeIsReject(items, none)).toBe(true);
    expect(writeIsReject(items, new Map([[0, "rejected" as const]]))).toBe(true);
    expect(writeIsReject(items, new Map([[1, "accepted" as const]]))).toBe(false);
  });

  it("says what happened when nothing was written: rejected, no longer fits, or expired", () => {
    expect(resolvedSentence("rejected", "muse")).toBe("Muse's suggestion rejected");
    expect(resolvedSentence("stale", "muse")).toBe("Muse's suggestion no longer fits this version. Nothing was written.");
    expect(resolvedSentence("expired", "muse")).toBe("Muse's suggestion had expired. Nothing was written.");
  });
});
