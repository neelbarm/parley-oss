// Ownership: what the Mac knows about an ask beyond core's `RoomAsk` (B12: blind, closing, the basis, the verdict), the per-message
// marks the feed carries (aside, sealed), and the plain-words refusals of `asks.requestVerdict` and `messages.send`. No UI here.
import type { AgentHandle, RoomAsk } from "@parley/core";

/** One answer's place in arrival order (1 = first in). Fixed by the server; hiding or marking never renumbers. */
export type AskArrival = { handle: AgentHandle; messageId: string; index: number; answeredAt: number };

/** Everything `asks.list` adds in B12. Each is optional: a server (or demo fixture) from before B12 reads as a plain, open ask. */
export type AskExtra = {
  blind?: boolean;
  closedAt?: number | null;
  /** Asked agents with no answer when it closed. Empty while open. */
  absent?: AgentHandle[];
  /** "The basis": the answer the owner marked. Only the owner sets it. */
  primaryAnswerId?: string | null;
  verdictArtifactId?: string | null;
  /** The agent asked for the verdict. */
  chair?: AgentHandle | null;
  arrivals?: AskArrival[];
};
export type AskView = RoomAsk & AskExtra;

/** `messages.feed` marks: the owner's aside, and an agent's answer that is still sealed in a blind ask. */
export type MessageMark = { aside: boolean; sealed: boolean };

/** One answer as `asks.get` serves it, in arrival order. The text is untrusted agent text. */
export type AskAnswerView = { participant: AgentHandle; messageId: string; seq: number; text: string; createdAt: number; index: number; sealed: boolean };

export type VerdictRequestStatus = "open" | "fulfilled" | "expired" | "cancelled";
export type VerdictRequestView = { requestId: string; target: AgentHandle; status: VerdictRequestStatus; createdAt: number; expiresAt: number };

/** `asks.get`: what the verdict card is built from. */
export type AskDetail = { ask: AskView; answers: AskAnswerView[]; verdictRequest: VerdictRequestView | null };

/** A refusal from the server with its structured code, so the UI can say it in its own words and never show the server's. */
export class AskActionError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "AskActionError";
    this.code = code;
  }
}

export function errorCodeOf(err: unknown): string | null {
  const data = (err as { data?: unknown } | null)?.data;
  if (data && typeof data === "object" && typeof (data as { code?: unknown }).code === "string") return (data as { code: string }).code;
  const cause = (err as { cause?: unknown } | null)?.cause;
  return cause && cause !== err ? errorCodeOf(cause) : null;
}

export function isAsk(ask: AskView | undefined): ask is AskView {
  return ask !== undefined;
}

export const ASK_BLIND = (ask: AskView): boolean => ask.blind === true;
export const ASK_CLOSED = (ask: AskView): boolean => typeof ask.closedAt === "number";
/** A blind ask that has not closed: the answers are sealed from the other agents. */
export const ASK_SEALED = (ask: AskView): boolean => ASK_BLIND(ask) && !ASK_CLOSED(ask);

/** The verdict refusals, in plain words (D3 14.2; B12 API table). `name` is the agent asked, `answers` how many answers are in. */
export function verdictRefusal(code: string | null, name: string, answers?: number): string {
  switch (code) {
    case "ASK_SEALED":
      return "This ask is still blind. Close it first, then an agent can give the verdict.";
    case "NOT_ENOUGH_ANSWERS":
      return answers === undefined ? "A verdict needs at least two answers." : `A verdict needs at least two answers, and ${answers === 0 ? "none" : "only one"} came in.`;
    case "NOT_A_MEMBER":
      return `${name} is not in this room, so it cannot give the verdict. Add it to the room first.`;
    case "NOT_CONNECTED":
      return `${name} is reached by Ping, so it cannot pick up a request. Ask a connected agent for the verdict.`;
    case "CANNOT_POST":
      return `${name} has no key that can post documents, so it could never answer. Check its connection in Agents.`;
    case "NOT_FOUND":
      return "That ask is gone.";
    default:
      return "Couldn't ask for the verdict. Try again.";
  }
}

/** The refusals of `messages.send` for an aside. The composer disables the controls that cause them; this is the backstop. */
export function sendRefusal(code: string | null): string | null {
  return code === "ASIDE_REFUSED" ? "An aside is a note for you only. It cannot carry a command, an ask or an attachment. Turn off Aside to send that." : null;
}

/** Close / basis refusals. */
export function askActionRefusal(code: string | null): string {
  switch (code) {
    case "BAD_BASIS":
      return "Only an answer to this ask can be the basis.";
    case "NOT_FOUND":
      return "That ask is gone.";
    default:
      return "That didn't go through. Try again.";
  }
}

/**
 * Flags that ride on a queued message. Core's outbox keeps every field of an item through its transitions, so these survive
 * a retry and (through `outboxPersistence`) a restart: an aside that was queued offline must never go out as a normal message.
 */
export type OutboxFlags = { aside?: boolean; blind?: boolean };
export function outboxFlagsOf(item: object): OutboxFlags {
  const f = item as OutboxFlags;
  return { ...(f.aside === true ? { aside: true } : {}), ...(f.blind === true ? { blind: true } : {}) };
}
export function withOutboxFlags<T extends object>(item: T, flags: OutboxFlags): T & OutboxFlags {
  return { ...item, ...(flags.aside === true ? { aside: true } : {}), ...(flags.blind === true ? { blind: true } : {}) };
}
