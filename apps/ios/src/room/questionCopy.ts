// Ownership: The words on a question card that core's COPY does not carry yet: labels, footers, states.
// Kept in the app lane until a core copy task adds them; every sentence is plain, past tense once closed, and none of
// them is an approval verb (Run, Approve, Allow).
import { PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";

export const QUESTION_COPY = {
  offline: "You're offline. Answer when you're back.",
  answerFailed: "Couldn't send your answer. Try again.",
  placeholder: "Or say it in your own words",
  closedThreeDays: "Nobody answered in three days, so this closed.",
  footerOpen: "Question, open until {when}",
  footerAnswered: "Question, answered",
  footerClosed: "Question, closed",
  youReplied: "You replied",
  send: "Send",
} as const;

const name = (agent: AgentHandle): string => PARTICIPANT_DEFAULTS[agent].displayName;

/** "Muse asks", past tense once the card is closed or answered: "Muse asked". */
export function askLabel(agent: AgentHandle, open: boolean): string {
  return `${name(agent)} ${open ? "asks" : "asked"}`;
}

/** The offline sentence the live provider also throws. */
export const QUESTION_OFFLINE_SENTENCE = QUESTION_COPY.offline;

/** "Nobody answered in three days, so this closed. Reply to Duet if it still matters." */
export function expiredSentence(agent: AgentHandle): string {
  return `${QUESTION_COPY.closedThreeDays} Reply to ${name(agent)} if it still matters.`;
}

/** Closed for another reason: the asker left, or the room was archived. `withdrawn` has no stored reason, so it says what is known. */
export function withdrawnSentence(agent: AgentHandle, askerStillHere: boolean): string {
  return askerStillHere ? "This question was closed." : `Closed when ${name(agent)} left the room.`;
}
