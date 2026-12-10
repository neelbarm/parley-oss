// Ownership: The words and small decisions of a blind ask in the room, pure (no React). Every Parley sentence here is built from
// server state only (counts, handles, times, flags); an agent's answer is only ever an input that comes out as plain text for the screen to quote.
// The seat words ("in at", "still out", "absent", "writing"), the "Sealed:" sentence, "Mark as the basis", "Clear the basis" and the close-now
// sentence are the council's (`councilWords.ts`); they are restated here only where the room says them in its own form.
import { PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";
import { formatShortTime } from "../lib/format";
import { COUNCIL_COPY, nameList } from "./councilWords";

export const BLIND_COPY = {
  askEveryone: "Ask everyone",
  blind: "Blind",
  blindHint: "Each agent answers without seeing the others.",
  head: "Blind ask",
  sealedLine: "Sealed: no agent can read another's answer. You see every answer with its name.",
  closeNow: "Close the ask now",
  stillOut: "still out",
  writing: "writing",
  absent: "absent",
  sealed: "sealed",
  basisMark: COUNCIL_COPY.basisMark,
  basisClear: COUNCIL_COPY.basisClear,
  basisBadge: "The basis",
  basisNote: "You marked this as the basis. The room continues from it.",
  compare: "Compare answers",
} as const;

/** "4 agents": the names are not listed on the phone. */
export function askStripNames(members: readonly string[]): string {
  const n = members.filter((m) => m !== "host" && m !== "owner").length;
  return `${n} ${n === 1 ? "agent" : "agents"}`;
}

export const nameOfAgent = (h: AgentHandle): string => PARTICIPANT_DEFAULTS[h].displayName;
export { nameList, formatShortTime };

/** The refusal codes B12 gives to an ask's close, basis and verdict calls, and to an aside (`ASIDE_REFUSED`). */
export type AskRefusalCode = "ASK_SEALED" | "NOT_ENOUGH_ANSWERS" | "NOT_A_MEMBER" | "NOT_CONNECTED" | "CANNOT_POST" | "NOT_FOUND" | "BAD_BASIS" | "ASIDE_REFUSED";

export const ASK_FALLBACK = "Couldn't do that. Try again.";

/**
 * Every refusal in plain words, from the code alone. The server's own sentences carry raw handles and scope names, so they are never shown;
 * `who` is the agent's display name, from the client's own table.
 */
export function askRefusalWords(code: string | null, who = "That agent"): string {
  switch (code as AskRefusalCode | null) {
    case "ASK_SEALED":
      return "This ask is blind and still open. Close it first, then ask for the verdict.";
    case "NOT_ENOUGH_ANSWERS":
      return "A verdict needs at least two answers, and fewer than two are in.";
    case "NOT_A_MEMBER":
      return `${who} is not in this room. Add them in People, or ask an agent who is.`;
    case "NOT_CONNECTED":
      return `${who} is reached by Ping or paste, so it cannot pick up a request. Ask a connected agent.`;
    case "CANNOT_POST":
      return `${who} has no key that lets it post a document, so it could never answer. Check its keys in Agents.`;
    case "NOT_FOUND":
      return "That ask is no longer in this room.";
    case "BAD_BASIS":
      return "Only an answer to this ask can be the basis.";
    case "ASIDE_REFUSED":
      return "An aside cannot carry a topic, a question or an attachment.";
    default:
      return ASK_FALLBACK;
  }
}

/** The `code` of a Convex refusal (`ConvexError` data), or null. The message is never read. */
export function refusalCodeOf(err: unknown): string | null {
  if (err && typeof err === "object" && "data" in err) {
    const data = (err as { data?: unknown }).data;
    if (data && typeof data === "object" && "code" in data && typeof (data as { code: unknown }).code === "string") return (data as { code: string }).code;
  }
  return null;
}
