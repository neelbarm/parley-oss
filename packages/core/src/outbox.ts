/**
 * Ownership: Idempotent client outbox state machine (`packages/core/src/outbox.ts`).
 * Transitions `pending -> sent | failed` with stable `clientId` reconciliation against `seq`.
 */

import type { MessageStatus } from "./constants";
import type { RoomMessage } from "./schemas";

export type OutboxItem = {
  readonly clientId: string;
  readonly text: string;
  readonly replyTo?: string | undefined;
  readonly topic?: string | undefined;
  /** An aside (B12): only the owner reads it. Kept on the item so a retry or a replay after a relaunch is still an aside. */
  readonly aside?: boolean | undefined;
  /** A blind Ask everyone (B12): sealed from the other agents. Kept for the same reason. */
  readonly blind?: boolean | undefined;
  readonly status: MessageStatus;
  readonly attempts: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly serverMessageId?: string | undefined;
  readonly serverSeq?: number | undefined;
  readonly error?: string | undefined;
};

export type OutboxState = {
  readonly items: readonly OutboxItem[];
};

export function createOutboxState(): OutboxState {
  return { items: [] };
}

/** Generates a unique idempotent `clientId` when the caller does not supply one. */
export function generateClientId(nowTs = Date.now()): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `cli_${nowTs}_${hex}`;
}

/** Enqueues a new outgoing message in `pending` state (idempotent if `clientId` exists). */
export function enqueueOutboxMessage(
  state: OutboxState,
  input: {
    text: string;
    replyTo?: string;
    topic?: string;
    aside?: boolean;
    blind?: boolean;
    clientId?: string;
    nowTs?: number;
  },
): { state: OutboxState; item: OutboxItem } {
  const now = input.nowTs ?? Date.now();
  const clientId = input.clientId ?? generateClientId(now);
  const existing = state.items.find((item) => item.clientId === clientId);
  if (existing) {
    return { state, item: existing };
  }

  const item: OutboxItem = {
    clientId,
    text: input.text,
    ...(input.replyTo !== undefined ? { replyTo: input.replyTo } : {}),
    ...(input.topic !== undefined ? { topic: input.topic } : {}),
    ...(input.aside ? { aside: true } : {}),
    ...(input.blind ? { blind: true } : {}),
    status: "pending",
    attempts: 1,
    createdAt: now,
    updatedAt: now,
  };

  return {
    state: { items: [...state.items, item] },
    item,
  };
}

/** Marks an outbox item as confirmed `sent` with server `messageId` and `seq`. */
export function markOutboxSent(
  state: OutboxState,
  clientId: string,
  ack: { messageId: string; seq: number; nowTs?: number },
): OutboxState {
  const now = ack.nowTs ?? Date.now();
  return {
    items: state.items.map((item) =>
      item.clientId === clientId
        ? {
            ...item,
            status: "sent",
            serverMessageId: ack.messageId,
            serverSeq: ack.seq,
            error: undefined,
            updatedAt: now,
          }
        : item,
    ),
  };
}

/** Transitions a `pending` outbox item to `failed` while retaining its `clientId`. */
export function markOutboxFailed(
  state: OutboxState,
  clientId: string,
  error: string,
  nowTs = Date.now(),
): OutboxState {
  return {
    items: state.items.map((item) =>
      item.clientId === clientId
        ? {
            ...item,
            status: "failed",
            error,
            updatedAt: nowTs,
          }
        : item,
    ),
  };
}

/** Moves a `failed` item back to `pending` using the exact same `clientId`. */
export function retryOutboxMessage(
  state: OutboxState,
  clientId: string,
  nowTs = Date.now(),
): OutboxState {
  return {
    items: state.items.map((item) =>
      item.clientId === clientId && item.status === "failed"
        ? {
            ...item,
            status: "pending",
            attempts: item.attempts + 1,
            error: undefined,
            updatedAt: nowTs,
          }
        : item,
    ),
  };
}

/** Removes an outbox item by `clientId` (e.g. user dismissed a failed send). */
export function dismissOutboxMessage(
  state: OutboxState,
  clientId: string,
): OutboxState {
  return {
    items: state.items.filter((item) => item.clientId !== clientId),
  };
}

/**
 * Reconciles outbox items against confirmed live room messages by `clientId` or `serverMessageId`.
 * Sent items stay in the queue until the live feed contains them so there is no UI flicker.
 */
export function reconcileOutboxWithFeed(
  state: OutboxState,
  serverMessages: readonly Pick<RoomMessage, "id" | "seq" | "clientId">[],
): OutboxState {
  const confirmedClientIds = new Set<string>();
  const confirmedMessageIds = new Set<string>();
  for (const msg of serverMessages) {
    if (msg.clientId) {
      confirmedClientIds.add(msg.clientId);
    }
    confirmedMessageIds.add(msg.id);
  }
  return {
    items: state.items.filter(
      (item) =>
        !confirmedClientIds.has(item.clientId) &&
        !(item.serverMessageId && confirmedMessageIds.has(item.serverMessageId)),
    ),
  };
}

/** Returns unresolved (`pending` or `failed`) items in send order. */
export function getActiveOutboxItems(state: OutboxState): OutboxItem[] {
  return state.items.filter(
    (item) => item.status === "pending" || item.status === "failed",
  );
}
