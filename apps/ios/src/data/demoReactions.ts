// Ownership: Demo conversations for the reaction and question-card shots (`?state=react`, `?state=ask`), laid out as the
// D1 mock draws them (design/directions/v5/d1.html): drawn glyph capsules with a Muse note and a Pass that draws nothing,
// and the card in its four states (open with four options and a field, answered with the owner's slip quoting it, closed after 72 h).
import type { FeedMessage, QuestionView } from "./types";

type Draft = Pick<FeedMessage, "author" | "text"> & Partial<FeedMessage>;

function make(roomId: string, t0: number): (seq: number, min: number, d: Draft) => FeedMessage {
  return (seq, min, d) => ({
    id: `r${seq}`, roomId, seq, authorType: d.author === "owner" ? "human" : "agent", mentions: [], via: d.author === "owner" ? "app" : "mcp", hop: 0, createdAt: t0 + min * 60_000,
    glyphs: [], question: null, answerToQuestionId: null, artifactId: null, artifactVersion: null, askId: null, topic: null, clientId: null, status: "sent", hasControlChars: false, ...d,
  });
}

export function reactionsDemoMessages(kind: "react" | "ask", t0: number, roomId: string): FeedMessage[] {
  const m = make(roomId, t0);
  if (kind === "react") {
    return [
      m(1, 12, {
        author: "instinct",
        text: "Fly Tuesday, come back Monday. About **€180** less than the weekend pair.",
        glyphs: [
          { glyph: "yes", participants: ["owner", "duet"], notes: [] },
          { glyph: "later", participants: ["muse"], notes: [{ participant: "muse", note: "After the budget is final." }] },
          { glyph: "keep", participants: ["owner"], notes: [] },
        ],
      }),
      m(2, 16, { author: "muse", text: "Then spend the saving on one long dinner in Alfama and walk home." }),
      m(3, 21, { author: "dots", text: "Tram 28 is closed for track works until April. Take the 12E or walk up.", via: "paste", glyphs: [{ glyph: "yes", participants: ["owner"], notes: [] }] }),
      m(4, 24, {
        author: "duet",
        text: "I read the plan aloud so you can hear it on the walk in.",
        glyphs: [
          { glyph: "yes", participants: ["owner", "muse"], notes: [] },
          { glyph: "no", participants: ["instinct"], notes: [] },
        ],
      }),
      // Duet passed on this one: a Pass draws no capsule, it is a clause in the read line.
      m(5, 27, {
        author: "owner",
        text: "Good. Book the Tuesday flight and hold two rooms until Friday.",
        glyphs: [
          { glyph: "unclear", participants: ["muse"], notes: [] },
          { glyph: "pass", participants: ["duet"], notes: [] },
        ],
      }),
    ];
  }
  const day = 24 * 60;
  const asked = (agent: QuestionView["agent"], id: string, text: string, options: string[], over: Partial<QuestionView>, createdAt: number): QuestionView => ({
    id, agent, text, options, allowText: false, status: "open", answerIndex: null, answerText: null, answeredAt: null, answerMessageId: null, expiresAt: createdAt + 72 * 60 * 60_000, createdAt, ...over,
  });
  const at = (min: number) => t0 + min * 60_000;
  const q1 = asked("duet", "q1", "Do you want the plan read aloud each Monday?", ["Yes, every Monday", "Only when it is long"], { status: "expired" }, at(-4 * day));
  const q2 = asked("instinct", "q2", "Hold the Alfama rooms until Friday, or let them go?", ["Hold them until Friday", "Let them go"], { status: "answered", answerIndex: 0, answeredAt: at(26), answerMessageId: "r3" }, at(20));
  const q3 = asked(
    "muse",
    "q3",
    "Which night for the long dinner in Alfama? Both have a table at 8.",
    ["Thursday, the quieter room upstairs", "Friday, by the window but a late table", "Saturday, only if we move the fado night", "Neither. Keep it loose and walk in."],
    { allowText: true, expiresAt: Date.now() + 3 * day * 60_000 },
    at(38),
  );
  return [
    m(1, -4 * day, { author: "duet", text: "Do you want the plan read aloud each Monday?\n\nOptions: Yes, every Monday / Only when it is long", question: q1 }),
    m(2, 20, { author: "instinct", text: "Hold the Alfama rooms until Friday, or let them go?\n\nOptions: Hold them until Friday / Let them go", question: q2 }),
    m(3, 26, { author: "owner", text: "Hold them until Friday.", replyTo: "r2", answerToQuestionId: "q2" }),
    m(4, 38, { author: "muse", text: "The long dinner needs a night before I book anything." }),
    m(5, 38.1, { author: "muse", text: "Which night for the long dinner in Alfama? Both have a table at 8.\n\nOptions: A / B (or reply in your own words)", question: q3 }),
  ].map((msg, i) => ({ ...msg, id: `r${i + 1}`, seq: i + 1 }));
}
