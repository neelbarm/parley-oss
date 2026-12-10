/**
 * Ownership: Needs you (`packages/core/src/needs.ts`).
 * The row kinds, the order they sit in, and the one sentence each says. The server builds the
 * rows from indexed reads; the clients draw them and pick each row's actions from its `kind`.
 * Jobs never appears here: no desk listing is a Needs-you source (10.3).
 */

import { PARTICIPANT_DEFAULTS } from "./constants";
import type { ParticipantHandle } from "./constants";
import { stripControlAndBidiChars } from "./text";

export const NEEDS_LIMITS = {
  /** Rows read per source (9: "each read takes at most 50"). */
  perSource: 50,
  sentenceChars: 220,
} as const;

export type NeedsKind =
  | "connection_call"
  | "action"
  | "question"
  | "suggestion"
  | "proposal"
  | "loose"
  | "flag";

/**
 * Where a row sits: connection approvals, then other approvals, then questions, suggested to-dos,
 * proposals and loose nodes together (oldest first), then agent flags. A flag blocks nobody, so it
 * never sits above something an agent is waiting on.
 */
export function needsRank(kind: NeedsKind): number {
  switch (kind) {
    case "connection_call":
      return 0;
    case "action":
      return 1;
    case "flag":
      return 3;
    default:
      return 2;
  }
}

export type NeedsFlagKind = "stale" | "refusals";

export type NeedsTarget =
  | {
      type: "action";
      actionId: string;
      payloadHash: string;
      expiresAt: number;
      /** `mcp_tool_call` only: the exact arguments, pretty-printed, to show before the owner approves. */
      argsDisplay: string | null;
    }
  | {
      type: "question";
      questionId: string;
      messageId: string;
      options: string[];
      allowText: boolean;
      expiresAt: number;
    }
  | { type: "suggestion"; itemId: string; updatedAt: number }
  | { type: "proposal"; proposalId: string; artifactId: string }
  | { type: "loose"; artifactId: string; count: number }
  | { type: "flag"; flag: NeedsFlagKind; at: number | null; count: number | null };

export type NeedsRowShape<Room> = {
  kind: NeedsKind;
  roomId: Room | null;
  agent: ParticipantHandle;
  sentence: string;
  createdAt: number;
  target: NeedsTarget;
};

/** Oldest first inside a band; ties keep the same order on every read. */
export function compareNeeds(
  a: { kind: NeedsKind; createdAt: number; sentence: string },
  b: { kind: NeedsKind; createdAt: number; sentence: string },
): number {
  const rank = needsRank(a.kind) - needsRank(b.kind);
  if (rank !== 0) return rank;
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.sentence < b.sentence ? -1 : a.sentence > b.sentence ? 1 : 0;
}

/** Display name of a participant for a sentence ("Duet"). */
export function needsName(handle: string): string {
  if (handle === "owner") return "You";
  const known = (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[handle];
  return known?.displayName ?? handle;
}

/** Plain, one line, no hidden characters, bounded. Agent-written words never become markup. */
export function needsPlain(text: string, max: number = NEEDS_LIMITS.sentenceChars): string {
  const clean = stripControlAndBidiChars(text).replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…` : clean;
}

export function connectionCallSentence(agent: string, tool: string, connector: string): string {
  return `${needsName(agent)} wants to run ${needsPlain(tool, 60)} on ${needsPlain(connector, 60)}.`;
}

export function actionSentence(
  type: "ping_agent" | "ask_everyone" | "post_as_owner",
  proposedBy: string,
  targets: readonly string[],
): string {
  const who = needsName(proposedBy);
  const wants = who === "You" ? "want" : "wants";
  if (type === "ping_agent") {
    const target = targets[0];
    return target ? `${who} ${wants} to ping ${needsName(target)}.` : `${who} ${wants} to ping an agent.`;
  }
  if (type === "ask_everyone") {
    return targets.length > 0
      ? `${who} ${wants} to ask ${targets.map(needsName).join(", ")}.`
      : `${who} ${wants} to ask everyone.`;
  }
  return `${who} ${wants} to post as you.`;
}

export function questionSentence(agent: string, question: string): string {
  return `${needsName(agent)} asks: ${needsPlain(question, 160)}`;
}

export function suggestionSentence(agent: string, kind: "todo" | "deadline" | "event", text: string): string {
  const noun = kind === "todo" ? "a to-do" : kind === "deadline" ? "a deadline" : "an event";
  return `${needsName(agent)} suggests ${noun}: ${needsPlain(text, 160)}`;
}

export function proposalSentence(agent: string, title: string): string {
  return `${needsName(agent)} suggests changes to ${needsPlain(title, 80)}.`;
}

export function looseSentence(count: number, title: string): string {
  return `${count} loose ${count === 1 ? "thought" : "thoughts"} on ${needsPlain(title, 80)}.`;
}

export function flagSentence(flag: NeedsFlagKind, agent: string, count: number | null): string {
  const who = needsName(agent);
  return flag === "stale"
    ? `${who} hasn't checked in lately.`
    : `${who} was turned away ${count ?? 3} times in a row.`;
}
