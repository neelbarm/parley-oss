// Ownership: the words of a Mac alert (the Mac table), one sentence per planner reason. The planner decides whether
// an alert happens; this only says it. The sentences that the push also says (mention, answer, question, rundown, the quiet-hours
// count) come from core's `alertSentence` / `heldAlertsSentence`, the functions `buildPushPayload` uses, so the two cannot drift; the
// Mac puts the room in the title and ends with a full stop. Needs you and due items read differently on the Mac by design (14.5);
// Needs you is core's `approvalAlertSentence`, for the open room and every other room alike (MAC13).
// Names, rooms and previews come in already cleaned (plain, one line); nothing here reads agent text.
import { alertSentence, approvalAlertSentence } from "@parley/core";

/** The planner reasons that can produce a Mac banner (core `AlertReason`, the ones that are not "never"). */
export type SpokenReason = "mention" | "reply" | "question" | "agent_message" | "needs" | "due" | "rundown";

export type Words = { title: string; body: string };

export type WordsInput = {
  reason: SpokenReason;
  /** The agent's display name ("Muse"). For a group, the joined names ("Muse and Instinct"). */
  who: string;
  /** The room's name, or null. */
  room: string | null;
  previews: boolean;
  /** The start of the message (or the to-do's text), plain and one line. Empty when there is none. */
  preview: string;
  /** For a group: how many new messages. */
  count?: number;
  /** For a due item: the clock ("10:00 AM"), and whether the owner timed it personally. */
  clock?: string;
  timedByHim?: boolean;
};

export function alertWords(i: WordsInput): Words {
  const where = i.room ?? "Parley";
  const withText = (sentence: string) => (i.previews && i.preview ? { title: `${i.who} in ${where}`, body: i.preview } : { title: where, body: sentence });
  switch (i.reason) {
    case "mention":
    case "reply":
    case "question":
      return withText(`${alertSentence(i.reason, i.who)}.`);
    case "agent_message": {
      // A group never shows message text, previews or not.
      const n = i.count ?? 1;
      return { title: where, body: `${n} new ${n === 1 ? "message" : "messages"} from ${i.who}.` };
    }
    case "needs":
      // Previews on: Parley's own sentence for the request (D3 14.5), when there is one; never agent prose.
      if (i.previews && i.preview) return { title: "Needs you", body: i.preview };
      return { title: "Needs you", body: `${approvalAlertSentence(i.who, where)}.` };
    case "due": {
      const title = `Due at ${i.clock ?? ""}`.trim();
      if (i.previews && i.preview) return { title, body: i.preview };
      return { title, body: i.timedByHim ? "A to-do you timed." : "A to-do is due." };
    }
    case "rundown":
      // "Instinct's rundown is in" without its last two words is the previews-on title.
      if (i.previews && i.preview) return { title: alertSentence("rundown", i.who).replace(/ is in$/, ""), body: i.preview };
      return { title: "Today", body: `${alertSentence("rundown", i.who)}.` };
  }
}

/** "Muse", "Muse and Instinct", "Muse, Duet and Instinct". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
