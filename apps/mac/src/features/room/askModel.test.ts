// Ownership: the blind-ask roll-call model and the verdict card's pure parts (D3 14.2). Written before the model.
import { describe, expect, it } from "vitest";
import type { AskView } from "../../data/asks";
import { verdictRefusal } from "../../data/asks";
import { answersWord, buildBlindCard, joinNames, verdictSection } from "./askModel";

const base = (extra: Partial<AskView> = {}): AskView => ({
  id: "ask1",
  messageId: "m1",
  question: "Which one?",
  targets: ["muse", "instinct", "duet", "dots"],
  answers: { muse: "m2", instinct: "m3" },
  compareArtifactId: null,
  createdAt: 1,
  updatedAt: 1,
  blind: true,
  closedAt: null,
  absent: [],
  primaryAnswerId: null,
  verdictArtifactId: null,
  chair: null,
  arrivals: [
    { handle: "muse", messageId: "m2", index: 1, answeredAt: 1_000 },
    { handle: "instinct", messageId: "m3", index: 2, answeredAt: 2_000 },
  ],
  ...extra,
});
const input = { roomName: "Main", thinking: [] as string[], pingable: new Set<string>(["dots"]) };

describe("names and counts", () => {
  it("joins names the way the mock writes them", () => {
    expect(joinNames(["Duet"])).toBe("Duet");
    expect(joinNames(["Duet", "Dots"])).toBe("Duet and Dots");
    expect(joinNames(["Muse", "Duet", "Dots"])).toBe("Muse, Duet and Dots");
    expect(answersWord(1)).toBe("the answer");
    expect(answersWord(2)).toBe("both answers");
    expect(answersWord(3)).toBe("all three answers");
    expect(answersWord(5)).toBe("all 5 answers");
  });
});

describe("the sealed roll-call", () => {
  it("says who is in, who is still out and who can be pinged", () => {
    const card = buildBlindCard({ ask: base(), ...input });
    expect(card.phase).toBe("sealed");
    expect(card.tally).toBe("2 of 4 in");
    expect(card.seats.map((s) => [s.handle, s.state, s.ping])).toEqual([
      ["muse", "in", false],
      ["instinct", "in", false],
      ["duet", "out", false],
      ["dots", "out", true],
    ]);
  });
  it("names the absent members before the owner closes it", () => {
    const card = buildBlindCard({ ask: base(), ...input });
    expect(card.closeNote).toBe("Duet and Dots will be named absent, and both answers open to every agent in Main.");
  });
  it("says writing while a turn runs, and covers one answer and none", () => {
    expect(buildBlindCard({ ask: base(), ...input, thinking: ["duet"] }).seats.find((s) => s.handle === "duet")?.state).toBe("writing");
    const one = buildBlindCard({ ask: base({ answers: { muse: "m2" }, arrivals: [{ handle: "muse", messageId: "m2", index: 1, answeredAt: 1 }] }), ...input });
    expect(one.closeNote).toBe("Instinct, Duet and Dots will be named absent, and the answer opens to every agent in Main.");
    const none = buildBlindCard({ ask: base({ answers: {}, arrivals: [] }), ...input });
    expect(none.closeNote).toBe("Muse, Instinct, Duet and Dots will be named absent. Nothing has come in, so the ask closes with no answers.");
  });
});

describe("the closed roll-call", () => {
  const closed = base({ closedAt: 5_000, absent: ["duet", "dots"], primaryAnswerId: "m3" });
  it("names the absent members and marks the basis", () => {
    const card = buildBlindCard({ ask: closed, ...input });
    expect(card.phase).toBe("closed");
    expect(card.seats.map((s) => [s.handle, s.state, s.isBasis])).toEqual([
      ["muse", "answered", false],
      ["instinct", "answered", true],
      ["duet", "absent", false],
      ["dots", "absent", false],
    ]);
    expect(card.sentence).toBe(
      "Open: every agent in Main can now read both answers, in the order they came in. Duet and Dots were absent: the ask closed without their answers.",
    );
  });
  it("covers one absent member and a full house", () => {
    const one = buildBlindCard({ ask: base({ closedAt: 5_000, absent: ["dots"], answers: { muse: "m2", instinct: "m3", duet: "m4" }, arrivals: [] }), ...input });
    expect(one.sentence).toBe("Open: every agent in Main can now read all three answers, in the order they came in. Dots was absent: the ask closed without its answer.");
    const all = buildBlindCard({ ask: base({ closedAt: 5_000, absent: [], targets: ["muse", "instinct"] }), ...input });
    expect(all.sentence).toBe("Open: every agent in Main can now read both answers, in the order they came in.");
  });
  it("numbers the answers in arrival order", () => {
    const card = buildBlindCard({ ask: closed, ...input });
    expect(card.numbers).toEqual({ m2: { n: 1, of: 2 }, m3: { n: 2, of: 2 } });
  });
});

describe("the verdict", () => {
  const blocks = (items: Array<{ type: "heading" | "text"; text: string }>) => ({ blocks: items }) as never;
  it("finds the section that names the disagreement", () => {
    const found = verdictSection(
      blocks([
        { type: "heading", text: "The call" },
        { type: "text", text: "Go." },
        { type: "heading", text: "Where we still disagree" },
        { type: "text", text: "Muse wants A." },
        { type: "text", text: "Instinct wants B." },
        { type: "heading", text: "What would change the answer" },
        { type: "text", text: "Nothing." },
      ]),
      "Where we still disagree",
    );
    expect(found).toBe("Muse wants A.\n\nInstinct wants B.");
  });
  it("reads a heading the server accepts with a tail (\"Where we still disagree: cost\"), as taskCouncilMissingSections does", () => {
    const found = verdictSection(
      blocks([
        { type: "heading", text: "Where we still disagree: cost" },
        { type: "text", text: "Muse wants A." },
      ]),
      "Where we still disagree",
    );
    expect(found).toBe("Muse wants A.");
  });
  it("reads a disagreement written as a callout or a checklist", () => {
    const found = verdictSection(
      blocks([
        { type: "heading", text: "Where we still disagree" },
        { type: "callout", text: "Cost." },
        { type: "checklist", items: [{ text: "Muse: A" }, { text: "Instinct: B" }] },
      ] as never),
      "Where we still disagree",
    );
    expect(found).toBe("Cost.\n\nMuse: A\nInstinct: B");
  });
  it("treats a section with no text under it as missing, so no credit line sits over nothing", () => {
    expect(verdictSection(blocks([{ type: "heading", text: "Where we still disagree" }, { type: "heading", text: "What would change the answer" }]), "Where we still disagree")).toBeNull();
  });
  it("says nothing when the section is missing, so the card can say so in its own words", () => {
    expect(verdictSection(blocks([{ type: "heading", text: "The call" }, { type: "text", text: "Go." }]), "Where we still disagree")).toBeNull();
  });
  it("words every refusal without the server's text", () => {
    for (const code of ["ASK_SEALED", "NOT_ENOUGH_ANSWERS", "NOT_A_MEMBER", "NOT_CONNECTED", "CANNOT_POST", "NOT_FOUND"]) {
      const words = verdictRefusal(code, "Muse");
      expect(words.length).toBeGreaterThan(10);
      expect(words).not.toMatch(/[A-Z_]{6,}/);
    }
    expect(verdictRefusal("NOT_CONNECTED", "Dots")).toMatch(/Dots is reached by Ping/);
    expect(verdictRefusal("SOMETHING_NEW", "Muse")).toBe("Couldn't ask for the verdict. Try again.");
  });
});
