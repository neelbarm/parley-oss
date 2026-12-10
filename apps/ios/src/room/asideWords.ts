// Ownership: The words of an aside, pure. Every sentence is Parley's own and is fixed: none is built from a message.
// An aside is a note only the owner reads. It is drawn hollow, with a lock and the word "Aside", never with a status colour.
import { formatShortTime } from "../lib/format";

export const ASIDE_COPY = {
  word: "Aside",
  /** The label strip over the field while it is on. */
  strip: "No agent reads this.",
  /** A name typed after "@": nothing opens and nobody is pinged. */
  stripName: "Asides mention nobody.",
  /** Offline, on the phone: it queues like any message and stays an aside. */
  stripOffline: "Kept when you're back online.",
  turnOff: "Turn off",
  send: "Add aside",
  placeholder: (room: string) => `Note to yourself in ${room}`,
  toggleLabel: "Aside",
  toggleHint: "Notes only you can read.",
  plusOff: "Attachments are off in an aside",
  /** Where the read receipt would be. */
  notSent: "Not sent to any agent.",
  /** Inside a bubble that quotes one: drawn for the owner only. */
  quoteLabel: "Your aside. Only you see this quote.",
  announceOn: "Aside on. No agent reads what you write.",
  announceOff: "Aside off. Messages go to the room.",
  field: (room: string) => `Aside in ${room}. No agent reads this.`,
} as const;

/** The strip's line for the state the owner is in. */
export function asideStripLine(s: { nameTyped: boolean; offline: boolean }): string {
  if (s.nameTyped) return ASIDE_COPY.stripName;
  if (s.offline) return ASIDE_COPY.stripOffline;
  return ASIDE_COPY.strip;
}

/** What VoiceOver reads for a sent aside. */
export function asideSpoken(createdAt: number, text: string): string {
  const words = text.trim();
  return `Your aside, ${formatShortTime(createdAt)}: ${words}${/[.!?…]$/.test(words) ? "" : "."} ${ASIDE_COPY.notSent}`;
}

/** The refusal the server gives an aside that carries a topic, a question or an attachment (`ASIDE_REFUSED`). */
export const ASIDE_REFUSED_WORDS = "An aside cannot carry a topic, a question or an attachment.";
