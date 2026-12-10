// Ownership: WEB13 — the blind ask's view-model (pure): seats and counts while sealed, who closing now would leave out, the closed card,
// the number and note under each answer, and the verdict's positions, basis, absent members and named disagreement.
import type { AskView } from "../data/types";
import { answerNoteOf, blindView, verdictCardOf } from "../room/blindView";

const T0 = new Date(2026, 11, 9, 9, 30).getTime();
const ask = (p: Partial<AskView> = {}): AskView => ({
  id: "a1", messageId: "m1", question: "Restic or Borg?", targets: ["muse", "instinct", "duet", "dots"], answers: { muse: "m2", instinct: "m3" },
  compareArtifactId: null, createdAt: T0, updatedAt: T0, blind: true, closedAt: null, absent: [], primaryAnswerId: null, verdictArtifactId: null, chair: null,
  seats: [
    { handle: "muse", answeredAt: T0 + 60_000, arrivalIndex: 1 },
    { handle: "instinct", answeredAt: T0 + 120_000, arrivalIndex: 2 },
    { handle: "duet", answeredAt: null, arrivalIndex: null },
    { handle: "dots", answeredAt: null, arrivalIndex: null },
  ], ...p,
});

describe("blindView while sealed", () => {
  const v = blindView(ask(), { thinking: ["duet"], pingOnly: ["dots"] });
  it("counts who is in and names every seat's state", () => {
    expect(v.phase).toBe("sealed");
    expect(v.head).toBe("2 of 4 in");
    expect(v.seats.map((s) => [s.name, s.state])).toEqual([["Muse", "in"], ["Instinct", "in"], ["Duet", "writing"], ["Dots", "out"]]);
    expect(v.seats[3]!.ping).toBe(true);
  });
  it("says what each seat reads and what VoiceOver says", () => {
    expect(v.seats[0]!.visible).toMatch(/^in at /);
    expect(v.seats[2]!.visible).toBe("writing");
    expect(v.seats[3]!.visible).toBe("still out");
    expect(v.seats[3]!.spoken).toBe("Dots, still out");
  });
  it("closing now names exactly who will be absent", () => {
    expect(v.willBeAbsent).toEqual(["duet", "dots"]);
    expect(v.closeSentence).toBe("Closing now leaves out Duet and Dots. They cannot answer after that.");
  });
  it("with every agent in, there is nobody to name and the ask opens by itself", () => {
    const all = blindView(ask({ answers: { muse: "m2", instinct: "m3", duet: "m4", dots: "m5" }, seats: undefined }), { thinking: [], pingOnly: [] });
    expect(all.willBeAbsent).toEqual([]);
    expect(all.closeSentence).toBe("Every agent is in. The answers open to the room.");
  });
  it("nobody in yet cannot be closed into an empty ask", () => {
    const none = blindView(ask({ answers: {}, seats: undefined }), { thinking: [], pingOnly: [] });
    expect(none.canClose).toBe(false);
    expect(blindView(ask(), { thinking: [], pingOnly: [] }).canClose).toBe(true);
  });
  it("the sealed line is Parley's fixed sentence", () => {
    expect(v.sealedLine).toBe("Sealed: no agent can read another's answer. You see every answer with its name.");
  });
});

describe("blindView once closed", () => {
  const closed = ask({ closedAt: T0 + 600_000, absent: ["duet", "dots"] });
  const v = blindView(closed, { thinking: [], pingOnly: [] });
  it("heads the card with the time and the count and marks absent seats", () => {
    expect(v.phase).toBe("closed");
    expect(v.head).toMatch(/^Closed at .*, 2 of 4 answered$/);
    expect(v.seats.map((s) => s.state)).toEqual(["in", "in", "absent", "absent"]);
    expect(v.seats[2]!.visible).toBe("absent");
  });
  it("names the absent agents and says since when the room reads the answers", () => {
    expect(v.absentSentence).toBe("Absent: Duet and Dots. They did not answer before the ask closed.");
    expect(v.openedLine).toMatch(/^Open to the room since /);
    expect(v.sealedLine).toBeNull();
    expect(v.canClose).toBe(false);
  });
  it("one absent agent reads in the singular", () => {
    expect(blindView(ask({ closedAt: T0, absent: ["dots"] }), { thinking: [], pingOnly: [] }).absentSentence).toBe("Absent: Dots. It did not answer before the ask closed.");
  });
  it("nobody absent has no sentence", () => {
    expect(blindView(ask({ closedAt: T0, absent: [] }), { thinking: [], pingOnly: [] }).absentSentence).toBeNull();
  });
  it("a verdict can be asked for at two answers or more, never twice, and not before it closes", () => {
    expect(v.canVerdict).toBe(true);
    expect(blindView(ask({ closedAt: T0, answers: { muse: "m2" }, seats: undefined }), { thinking: [], pingOnly: [] }).canVerdict).toBe(false);
    expect(blindView(closed, { thinking: [], pingOnly: [] }).canVerdict).toBe(true);
    expect(blindView(ask({ closedAt: T0, verdictArtifactId: "art1" }), { thinking: [], pingOnly: [] }).canVerdict).toBe(false);
    expect(blindView(ask(), { thinking: [], pingOnly: [] }).canVerdict).toBe(false);
  });
});

describe("answerNoteOf", () => {
  it("is nothing for an ask that is not blind or a message that is not an answer", () => {
    expect(answerNoteOf(ask({ blind: false }), "m2", false)).toBeNull();
    expect(answerNoteOf(ask(), "zzz", false)).toBeNull();
  });
  it("while sealed it says sealed, not a number", () => {
    expect(answerNoteOf(ask(), "m2", true)).toEqual({ kind: "sealed", text: "Sealed from the other agents", spoken: "Sealed from the other agents" });
  });
  it("once open it numbers in arrival order and flags the basis", () => {
    const open = ask({ closedAt: T0, primaryAnswerId: "m3" });
    expect(answerNoteOf(open, "m2", false)).toMatchObject({ kind: "numbered", text: "Answer 1 of 2", basis: false });
    expect(answerNoteOf(open, "m3", false)).toMatchObject({ kind: "numbered", text: "Answer 2 of 2", basis: true });
  });
});

describe("verdictCardOf", () => {
  const answers = [
    { participant: "muse" as const, messageId: "m2", seq: 2, text: "Restic. Simple and quick.\nMore words.", createdAt: 1, index: 1, sealed: false },
    { participant: "instinct" as const, messageId: "m3", seq: 3, text: "Borg for the dedupe ratio.", createdAt: 2, index: 2, sealed: false },
  ];
  const art = ["## The call", "Restic.", "## How sure", "Fairly.", "## Where we still disagree", "Instinct would take Borg for ratio.", "Muse weighs restore time.", "## What would change the answer", "A 10 TB library."].join("\n");
  const v = verdictCardOf({ ask: ask({ closedAt: T0, absent: ["duet", "dots"], primaryAnswerId: "m3", verdictArtifactId: "art1", chair: "muse" }), answers, artifactText: art });
  it("lists positions in arrival order with the basis marked and only the first line of each", () => {
    expect(v.positions.map((p) => [p.name, p.n, p.line, p.basis])).toEqual([["Muse", 1, "Restic. Simple and quick.", false], ["Instinct", 2, "Borg for the dedupe ratio.", true]]);
  });
  it("names the absent agents and the chair", () => {
    expect(v.absentSentence).toBe("Absent: Duet and Dots.");
    expect(v.chairLine).toBe("Muse wrote this verdict.");
  });
  it("carries the disagreement section as plain text, without the other sections", () => {
    expect(v.disagreement).toBe("Instinct would take Borg for ratio.\nMuse weighs restore time.");
    expect(v.missing).toEqual([]);
  });
  it("a verdict with no such section says so in Parley's words and does not invent one", () => {
    const bad = verdictCardOf({ ask: ask({ closedAt: T0, verdictArtifactId: "art1", chair: "muse" }), answers, artifactText: "## The call\nRestic." });
    expect(bad.disagreement).toBeNull();
    expect(bad.missing).toContain("Where we still disagree");
    expect(bad.missingLine).toBe("This verdict has no Where we still disagree section, so Parley cannot say where they differ.");
  });
  it("no text yet is not a missing section", () => {
    const wait = verdictCardOf({ ask: ask({ closedAt: T0, verdictArtifactId: "art1" }), answers, artifactText: null });
    expect(wait.disagreement).toBeNull();
    expect(wait.missingLine).toBeNull();
  });
  it("controls and bidi marks never reach the screen", () => {
    const evil = verdictCardOf({ ask: ask({ closedAt: T0, verdictArtifactId: "a" }), answers: [{ ...answers[0]!, text: "Hi‮evil\u0007" }], artifactText: "## Where we still disagree\nA‮b" });
    expect(evil.positions[0]!.line).toBe("Hievil");
    expect(evil.disagreement).toBe("Ab");
  });
});

describe("WEB13 review: a live verdict is a blocks artifact (B12 requires kind blocks with four heading blocks)", () => {
  const blocks = JSON.stringify({
    blocks: [
      { type: "heading", level: 2, text: "The call" },
      { type: "text", text: "Use restic." },
      { type: "heading", level: 2, text: "How sure" },
      { type: "text", text: "Fairly sure." },
      { type: "heading", level: 2, text: "Where we still disagree" },
      { type: "text", text: "Muse wants one tool; Instinct keeps Borg open past 8 TB." },
      { type: "checklist", items: [{ id: "a", text: "Run a restore drill" }] },
      { type: "heading", level: 2, text: "What would change the answer" },
      { type: "text", text: "A slow restore." },
    ],
  });
  it("names the disagreement from the heading block, and reports nothing missing", () => {
    const v = verdictCardOf({ ask: ask({ closedAt: T0, verdictArtifactId: "art1", chair: "muse" }), answers: [], artifactText: blocks });
    expect(v.disagreement).toBe("Muse wants one tool; Instinct keeps Borg open past 8 TB.\nRun a restore drill");
    expect(v.missing).toEqual([]);
    expect(v.missingLine).toBeNull();
  });
});
