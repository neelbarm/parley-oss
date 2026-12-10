// Ownership: the reaction and question side of a feed window. `RoomMessage` (core) carries neither, so they live in
// `RoomState.reactions` / `RoomState.questions` by message id, filled the same way by the live and demo backends.
import { AGENT_HANDLES, PARTICIPANT_HANDLES, isReactionGlyph, normalizeReactionGlyph, type ParticipantHandle } from "@parley/core";
import type { z } from "zod";
import type { glyphGroupSchema, questionViewSchema } from "./live/convexApi";
import type { QuestionStatusView, QuestionView, ReactionGroupView } from "./types";

type FeedGlyphGroup = z.infer<typeof glyphGroupSchema>;
type FeedQuestion = z.infer<typeof questionViewSchema>;

const isHandle = (h: string): h is ParticipantHandle => (PARTICIPANT_HANDLES as readonly string[]).includes(h);
const STATUSES: readonly string[] = ["open", "answered", "expired", "withdrawn"];

/** Closed glyph set only: a group with an unknown glyph is dropped, never drawn as something else. Never reads an emoji. */
export function toReactionGroups(groups: readonly FeedGlyphGroup[] | undefined): ReactionGroupView[] {
  const out: ReactionGroupView[] = [];
  for (const g of groups ?? []) {
    if (!isReactionGlyph(g.glyph)) continue;
    const participants = g.participants.filter(isHandle);
    if (participants.length === 0) continue;
    out.push({
      glyph: normalizeReactionGlyph(g.glyph),
      participants,
      notes: g.notes.flatMap((n) => (isHandle(n.participant) ? [{ participant: n.participant, note: n.note }] : [])),
    });
  }
  return out;
}

export function toQuestionView(q: FeedQuestion | null | undefined): QuestionView | null {
  if (!q) return null;
  const agent = (AGENT_HANDLES as readonly string[]).includes(q.agent) ? (q.agent as QuestionView["agent"]) : null;
  if (!agent) return null;
  return {
    id: q.id,
    agent,
    text: q.text,
    options: q.options,
    allowText: q.allowText,
    status: (STATUSES.includes(q.status) ? q.status : "unknown") as QuestionStatusView,
    answerIndex: q.answerIndex,
    answerText: q.answerText,
    answeredAt: q.answeredAt,
    answerMessageId: q.answerMessageId,
    expiresAt: q.expiresAt,
    createdAt: q.createdAt,
  };
}

export type Annotations = {
  reactions: Record<string, ReactionGroupView[]>;
  questions: Record<string, QuestionView>;
};

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Folds the annotations of a feed window into the previous ones. A message that appears in the window with nothing on it
 * loses its entry; a message outside the window keeps what it had. Entries that did not change keep their reference, so a
 * slip subscribed to its own id does not draw again when its neighbour is reacted to.
 */
export function mergeAnnotations(
  prev: Annotations,
  window: ReadonlyArray<{ id: string; glyphs?: readonly FeedGlyphGroup[] | undefined; question?: FeedQuestion | null | undefined }>,
): Annotations {
  let reactions = prev.reactions;
  let questions = prev.questions;
  for (const m of window) {
    const nextGroups = toReactionGroups(m.glyphs);
    const hadGroups = reactions[m.id];
    if (nextGroups.length === 0) {
      if (hadGroups) {
        reactions = { ...reactions };
        delete reactions[m.id];
      }
    } else if (!hadGroups || !same(hadGroups, nextGroups)) {
      reactions = { ...reactions, [m.id]: nextGroups };
    }
    const nextQuestion = toQuestionView(m.question);
    const hadQuestion = questions[m.id];
    if (!nextQuestion) {
      if (hadQuestion) {
        questions = { ...questions };
        delete questions[m.id];
      }
    } else if (!hadQuestion || !same(hadQuestion, nextQuestion)) {
      questions = { ...questions, [m.id]: nextQuestion };
    }
  }
  return reactions === prev.reactions && questions === prev.questions ? prev : { reactions, questions };
}

/** The glyph order a capsule row draws in (capsules sit in glyph order). */
const GLYPH_ORDER: readonly string[] = ["yes", "no", "keep", "unclear", "later", "pass"];

/** The owner's toggle on one glyph: the owner's dot joins or leaves the group, in the order people reacted; an empty group goes. */
export function toggleOwnerGlyph(groups: readonly ReactionGroupView[] | undefined, glyph: ReactionGroupView["glyph"]): ReactionGroupView[] {
  const list = (groups ?? []).map((g) => ({ ...g }));
  const at = list.findIndex((g) => g.glyph === glyph);
  if (at < 0) {
    list.push({ glyph, participants: ["owner"], notes: [] });
  } else {
    const g = list[at]!;
    list[at] = g.participants.includes("owner")
      ? { ...g, participants: g.participants.filter((p) => p !== "owner") }
      : { ...g, participants: [...g.participants, "owner"] };
  }
  return list
    .filter((g) => g.participants.length > 0)
    .sort((a, b) => GLYPH_ORDER.indexOf(a.glyph) - GLYPH_ORDER.indexOf(b.glyph));
}

/** What an answered card looks like before the feed says so. */
export function answeredQuestion(q: QuestionView, answer: { option?: number; text?: string }, at: number, messageId: string | null): QuestionView {
  return {
    ...q,
    status: "answered",
    answerIndex: answer.option ?? null,
    answerText: answer.text?.trim() ? answer.text.trim() : null,
    answeredAt: at,
    answerMessageId: messageId,
  };
}
