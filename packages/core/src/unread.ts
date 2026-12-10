/**
 * Ownership: Unread message computation and monotonic `seq` read-cursor helpers (`packages/core/src/unread.ts`).
 */

import { PARTICIPANT_DEFAULTS, type ParticipantHandle } from "./constants";
import type { RoomMessage } from "./schemas";

export type ReadCursorEntry = {
  participant: ParticipantHandle;
  lastSeq: number;
  updatedAt: number;
};

/** Monotonically advances a read cursor; never moves backwards or below 0. */
export function advanceReadCursor(
  currentSeq: number,
  candidateSeq: number,
): number {
  const safeCurrent =
    Number.isFinite(currentSeq) && currentSeq >= 0 ? Math.floor(currentSeq) : 0;
  const safeCandidate =
    Number.isFinite(candidateSeq) && candidateSeq >= 0
      ? Math.floor(candidateSeq)
      : 0;
  return Math.max(safeCurrent, safeCandidate);
}

/** Counts messages after `lastReadSeq` not authored by `viewerHandle`. */
export function computeUnreadCount(
  messages: readonly Pick<RoomMessage, "seq" | "author">[],
  lastReadSeq: number,
  viewerHandle: ParticipantHandle = "owner",
): number {
  let count = 0;
  for (const msg of messages) {
    if (msg.seq > lastReadSeq && msg.author !== viewerHandle) {
      count += 1;
    }
  }
  return count;
}

/** Returns the lowest `seq` of an unread non-viewer message, or `null`. */
export function getFirstUnreadSeq(
  messages: readonly Pick<RoomMessage, "seq" | "author">[],
  lastReadSeq: number,
  viewerHandle: ParticipantHandle = "owner",
): number | null {
  let first: number | null = null;
  for (const msg of messages) {
    if (msg.seq > lastReadSeq && msg.author !== viewerHandle) {
      if (first === null || msg.seq < first) {
        first = msg.seq;
      }
    }
  }
  return first;
}

function joinNames(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

export type AgentReadLineSummary = {
  seq: number;
  participants: ParticipantHandle[];
  label: string;
};

/**
 * Summarizes the farthest `seq` reached by connected agents for the read-line pill,
 * e.g. `"Duet & Muse caught up to #218"`. Returns `null` if no agent has read anything.
 */
export function formatAgentReadLine(
  cursors: readonly ReadCursorEntry[],
): AgentReadLineSummary | null {
  const agentCursors = cursors.filter(
    (c) =>
      c.participant !== "owner" &&
      c.participant !== "host" &&
      c.lastSeq > 0,
  );
  if (agentCursors.length === 0) {
    return null;
  }

  let maxSeq = 0;
  for (const c of agentCursors) {
    if (c.lastSeq > maxSeq) {
      maxSeq = c.lastSeq;
    }
  }
  if (maxSeq <= 0) {
    return null;
  }

  const atMax = agentCursors
    .filter((c) => c.lastSeq === maxSeq)
    .map((c) => c.participant);
  const displayNames = atMax.map(
    (handle) => PARTICIPANT_DEFAULTS[handle].displayName,
  );

  return {
    seq: maxSeq,
    participants: atMax,
    label: `${joinNames(displayNames)} caught up to #${maxSeq}`,
  };
}
