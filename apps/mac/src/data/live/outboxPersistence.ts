// Ownership: keeps unsent messages (pending/failed outbox items) across restarts in the webview's local storage, keyed per room.
// Only message text and ids are stored — never the session token (that lives in the Keychain).
import { retryOutboxMessage, type OutboxItem, type OutboxState } from "@parley/core";
import { z } from "zod";
import { outboxFlagsOf, withOutboxFlags } from "../asks";

export type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "parley.outbox.v1";
const MAX_ITEMS = 50;
export const MAIN_OUTBOX_KEY = "__main__";
/** Older unsent messages come back as "Not sent — Retry" instead of silently going out a day later. */
export const AUTO_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

const itemSchema = z.object({
  clientId: z.string().min(1).max(128),
  roomId: z.string().min(1).max(128).optional(),
  text: z.string().min(1).max(20_000),
  replyTo: z.string().optional(),
  topic: z.string().optional(),
  aside: z.boolean().optional(),
  blind: z.boolean().optional(),
  status: z.enum(["pending", "failed"]),
  attempts: z.number().int().min(1),
  createdAt: z.number(),
  updatedAt: z.number(),
  error: z.string().optional(),
});
const fileSchema = z.object({ v: z.literal(1), items: z.array(itemSchema).max(MAX_ITEMS) });

export function defaultStorage(): KeyValueStore | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Writes active (pending/failed) items across all rooms; removes the key when none exist. Never throws. */
export function saveOutboxByRoom(storage: KeyValueStore | null, byRoom: ReadonlyMap<string, OutboxState>): void {
  if (!storage) return;
  try {
    const items: Array<z.infer<typeof itemSchema>> = [];
    for (const [roomKey, state] of byRoom.entries()) {
      for (const i of state.items) {
        if (i.status !== "pending" && i.status !== "failed") continue;
        items.push({
          clientId: i.clientId,
          ...(roomKey !== MAIN_OUTBOX_KEY ? { roomId: roomKey } : {}),
          text: i.text,
          ...(i.replyTo !== undefined ? { replyTo: i.replyTo } : {}),
          ...(i.topic !== undefined ? { topic: i.topic } : {}),
          ...outboxFlagsOf(i),
          status: i.status,
          attempts: i.attempts,
          createdAt: i.createdAt,
          updatedAt: i.updatedAt,
          ...(i.error !== undefined ? { error: i.error } : {}),
        });
      }
    }
    const capped = items.slice(-MAX_ITEMS);
    if (capped.length === 0) storage.removeItem(KEY);
    else storage.setItem(KEY, JSON.stringify({ v: 1, items: capped }));
  } catch {
    /* storage full or blocked: the in-memory outbox still works for this run */
  }
}

/** Single-room compatibility wrapper used by unit tests. */
export function saveOutbox(storage: KeyValueStore | null, state: OutboxState): void {
  saveOutboxByRoom(storage, new Map([[MAIN_OUTBOX_KEY, state]]));
}

export function clearOutbox(storage: KeyValueStore | null): void {
  try {
    storage?.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Loads the saved outbox grouped by room key (`MAIN_OUTBOX_KEY` when `roomId` is omitted).
 * Recent items go back to `pending` so they retry with the same `clientId`; items older than 24 h stay `failed`.
 */
export function loadOutboxByRoomForLaunch(storage: KeyValueStore | null, now = Date.now()): Map<string, OutboxState> {
  const result = new Map<string, OutboxState>();
  if (!storage) return result;
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return result;
    const parsed = fileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      storage.removeItem(KEY);
      return result;
    }
    for (const item of parsed.data.items) {
      const roomKey = item.roomId ?? MAIN_OUTBOX_KEY;
      const prev = result.get(roomKey) ?? { items: [] };
      const recent = now - item.createdAt < AUTO_RETRY_WINDOW_MS;
      const base: OutboxItem = withOutboxFlags({
        clientId: item.clientId,
        text: item.text,
        ...(item.replyTo !== undefined ? { replyTo: item.replyTo } : {}),
        ...(item.topic !== undefined ? { topic: item.topic } : {}),
        status: item.status,
        attempts: item.attempts,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        ...(item.error !== undefined ? { error: item.error } : {}),
      }, { ...(item.aside ? { aside: true } : {}), ...(item.blind ? { blind: true } : {}) });
      let next: OutboxState = { items: [...prev.items, base] };
      if (item.status === "failed" && recent) next = retryOutboxMessage(next, item.clientId, now);
      if (item.status === "pending" && !recent) {
        next = {
          items: next.items.map((i) =>
            i.clientId === item.clientId ? { ...i, status: "failed", error: "Not sent before Parley closed." } : i,
          ),
        };
      }
      result.set(roomKey, next);
    }
    return result;
  } catch {
    return new Map();
  }
}

/** Single-room compatibility wrapper used by unit tests. */
export function loadOutboxForLaunch(storage: KeyValueStore | null, now = Date.now()): OutboxState {
  const byRoom = loadOutboxByRoomForLaunch(storage, now);
  return { items: Array.from(byRoom.values()).flatMap((s) => s.items) };
}

export function countPendingOutboxByRoom(byRoom: ReadonlyMap<string, OutboxState>): number {
  let total = 0;
  for (const state of byRoom.values()) {
    for (const item of state.items) {
      if (item.status === "pending") total += 1;
    }
  }
  return total;
}
