// Ownership: The question card as a pure view model: which of its five states it is in, the label, the
// footer, the answered line and the sentence VoiceOver reads. The card renders from `question`, never from the message
// text (which is the plain degraded line old clients read). No colour, no layout.
import { PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";
import type { QuestionView } from "../data/types";
import { askLabel, expiredSentence, QUESTION_COPY, withdrawnSentence } from "./questionCopy";

export type QuestionCardState =
  | { kind: "open"; footer: string }
  | { kind: "answered"; viaText: boolean; chosen: string; footer: string; at: number | null }
  | { kind: "closed"; sentence: string; footer: string };

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** "Friday": the day the card stops taking answers. */
export function openUntil(expiresAt: number): string {
  return WEEKDAYS[new Date(expiresAt).getDay()]!;
}

export function questionState(q: QuestionView, membersNow: readonly string[]): QuestionCardState {
  switch (q.status) {
    case "open":
      return { kind: "open", footer: QUESTION_COPY.footerOpen.replace("{when}", openUntil(q.expiresAt)) };
    case "answered": {
      const chosen = q.answerIndex !== null ? (q.options[q.answerIndex] ?? q.answerText ?? "") : (q.answerText ?? "");
      return { kind: "answered", viaText: q.answerIndex === null, chosen, footer: QUESTION_COPY.footerAnswered, at: q.answeredAt };
    }
    case "expired":
      return { kind: "closed", sentence: expiredSentence(q.agent), footer: QUESTION_COPY.footerClosed };
    case "withdrawn":
      return { kind: "closed", sentence: withdrawnSentence(q.agent, membersNow.includes(q.agent)), footer: QUESTION_COPY.footerClosed };
  }
}

/** "Muse asks" while open, "Muse asked" once it is not. This label is what separates a card from an approval card. */
export function cardLabel(q: QuestionView): string {
  return askLabel(q.agent, q.status === "open");
}

/** The one line an answered card keeps: the chosen option, or "You replied". */
export function answeredLine(s: Extract<QuestionCardState, { kind: "answered" }>): string {
  return s.viaText ? QUESTION_COPY.youReplied : s.chosen;
}

/** "Question from Muse. Which night…? Four options." / "Answered: Hold them until Friday, by you, 9:26." */
export function cardAccessibilityLabel(q: QuestionView, s: QuestionCardState, time: (ts: number) => string): string {
  const who = PARTICIPANT_DEFAULTS[q.agent as AgentHandle].displayName;
  if (s.kind === "answered") return `Answered: ${answeredLine(s)}, by you${s.at !== null ? `, ${time(s.at)}` : ""}.`;
  if (s.kind === "closed") return `Question from ${who}, closed. ${q.text} ${s.sentence}`;
  const n = q.options.length;
  const words = ["zero", "one", "two", "three", "four"][n] ?? String(n);
  return `Question from ${who}. ${q.text} ${words[0]!.toUpperCase()}${words.slice(1)} option${n === 1 ? "" : "s"}.`;
}

/** The quote inset on a slip that quotes a card: "Instinct asked" above the question. */
export function quoteLabelForCard(q: QuestionView): string {
  return `${PARTICIPANT_DEFAULTS[q.agent as AgentHandle].displayName} asked`;
}
