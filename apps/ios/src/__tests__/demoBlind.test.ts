// Ownership: WEB13 — the demo data reaches every state the room draws for asides, blind asks and the verdict.
import { BLIND_DEMO_VARIANTS, blindDemo, isBlindDemo, type BlindDemoVariant } from "../data/demoBlind";
import { blindView, verdictCardOf } from "../room/blindView";

const NOW = Date.parse("2026-12-09T10:00:00");
const demo = (v: BlindDemoVariant) => blindDemo(v, NOW, "demo-main");

it("every variant is a known state", () => {
  expect(BLIND_DEMO_VARIANTS.every(isBlindDemo)).toBe(true);
  expect(isBlindDemo("slips")).toBe(false);
});
it("aside: two asides, one quoted by a later message, none carrying an ask", () => {
  const d = demo("aside");
  expect(d.messages.filter((m) => m.aside)).toHaveLength(2);
  expect(d.messages.some((m) => !m.aside && m.replyTo === "b4")).toBe(true);
  expect(d.messages.filter((m) => m.aside).every((m) => !m.askId && m.author === "owner")).toBe(true);
});
it("blind: sealed, two in, two out, answers sealed", () => {
  const d = demo("blind");
  const v = blindView(d.asks[0]!, { thinking: [], pingOnly: ["dots"] });
  expect([v.phase, v.answered, v.total]).toEqual(["sealed", 2, 4]);
  expect(d.messages.filter((m) => m.askId && m.author !== "owner").every((m) => m.sealed)).toBe(true);
});
it("blindall opened by itself with nobody absent; blindone has one answer", () => {
  const all = blindView(demo("blindall").asks[0]!, { thinking: [], pingOnly: [] });
  expect([all.phase, all.absentSentence, all.canVerdict]).toEqual(["closed", null, true]);
  expect(demo("blindone").asks[0]!.answers).toEqual({ muse: "b3" });
});
it("blindclosed names Duet and Dots absent and unseals the answers", () => {
  const d = demo("blindclosed");
  expect(d.asks[0]!.absent).toEqual(["duet", "dots"]);
  expect(d.messages.some((m) => m.sealed)).toBe(false);
  expect(blindView(d.asks[0]!, { thinking: [], pingOnly: [] }).canVerdict).toBe(true);
});
it("verdict: filed, with the basis, a chair and a named disagreement; the asked and expired ones carry the request", () => {
  const d = demo("verdict");
  const ask = d.asks[0]!;
  expect(ask.verdictArtifactId).toBe("verdict1");
  expect(ask.primaryAnswerId).toBe("b4");
  const card = verdictCardOf({ ask, answers: [], artifactText: d.content["verdict1-v1"]! });
  expect(card.disagreement).toMatch(/Muse wants one tool/);
  expect(card.missing).toEqual([]);
  expect(demo("verdictasked").verdictRequest?.status).toBe("open");
  expect(demo("verdictexpired").verdictRequest?.status).toBe("expired");
});
