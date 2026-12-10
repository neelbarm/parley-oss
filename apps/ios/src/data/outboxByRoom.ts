// Ownership: Per-room outbox (pure). Queued and failed lines are keyed by the room they were written in, so a send
// always lands (and marks read) in that room even after you switch. `__main__` is Main before its real id is known.
import { type OutboxItem, type OutboxState } from "@parley/core";
import { z } from "zod";
import { MAIN_KEY } from "./rooms";

export type OutboxMap = Readonly<Record<string, OutboxState>>;

export const EMPTY_OUTBOX: OutboxState = { items: [] };

/** `__main__` means Main's real id once `rooms.list` has answered. */
export function resolveRoomKey(key: string, mainId: string | null): string {
  return key === MAIN_KEY && mainId ? mainId : key;
}

export function outboxFor(map: OutboxMap, key: string, mainId: string | null): OutboxState {
  return map[resolveRoomKey(key, mainId)] ?? EMPTY_OUTBOX;
}

/** Applies `fn` to one room's outbox; an emptied room drops out of the map. */
export function updateRoomOutbox(map: OutboxMap, key: string, mainId: string | null, fn: (prev: OutboxState) => OutboxState): OutboxMap {
  const k = resolveRoomKey(key, mainId);
  const prev = map[k] ?? EMPTY_OUTBOX;
  const next = fn(prev);
  if (next === prev) return map;
  const out: Record<string, OutboxState> = { ...map };
  if (next.items.length === 0) delete out[k];
  else out[k] = next;
  return out;
}

/** Once Main's real id is known, anything saved under `__main__` moves there (deduped by clientId). */
export function mergeMainKey(map: OutboxMap, mainId: string): OutboxMap {
  const legacy = map[MAIN_KEY];
  if (!legacy) return map;
  const existing = map[mainId] ?? EMPTY_OUTBOX;
  const seen = new Set(existing.items.map((i) => i.clientId));
  const out: Record<string, OutboxState> = { ...map };
  delete out[MAIN_KEY];
  out[mainId] = { items: [...existing.items, ...legacy.items.filter((i) => !seen.has(i.clientId))] };
  return out;
}

/** Messages still waiting to send, across every room. */
export function pendingTotal(map: OutboxMap): number {
  let n = 0;
  for (const s of Object.values(map)) n += s.items.filter((i) => i.status === "pending").length;
  return n;
}

const itemSchema = z.object({
  clientId: z.string().min(1).max(128),
  text: z.string().max(20_000),
  replyTo: z.string().max(128).optional(),
  topic: z.string().max(200).optional(),
  aside: z.boolean().optional(),
  blind: z.boolean().optional(),
  status: z.enum(["pending", "failed"]),
  attempts: z.number().int().min(0),
  createdAt: z.number(),
  updatedAt: z.number(),
  error: z.string().max(500).optional(),
});
const fileSchema = z.object({ v: z.literal(2), deviceId: z.string(), rooms: z.record(z.string().max(128), z.array(itemSchema).max(200)) });

/** Only lines that still need the owner (pending or failed) are saved; a sent line is in the feed already. */
export function serializeOutboxMap(map: OutboxMap, deviceId: string): string {
  const rooms: Record<string, z.infer<typeof itemSchema>[]> = {};
  for (const [k, s] of Object.entries(map)) {
    const keep = s.items
      .filter((i) => i.status === "pending" || i.status === "failed")
      .map((i) => ({
        clientId: i.clientId,
        text: i.text,
        ...(i.replyTo ? { replyTo: i.replyTo } : {}),
        ...(i.topic ? { topic: i.topic } : {}),
        // The kind of line is part of what it is: a replay after a relaunch must not turn an aside into a message to the room.
        ...(i.aside ? { aside: true } : {}),
        ...(i.blind ? { blind: true } : {}),
        status: i.status as "pending" | "failed",
        attempts: i.attempts,
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
        ...(i.error ? { error: i.error.slice(0, 500) } : {}),
      }));
    if (keep.length) rooms[k] = keep;
  }
  return JSON.stringify({ v: 2, deviceId, rooms });
}

export function parseOutboxMap(raw: string | null, deviceId: string): OutboxMap | null {
  if (!raw) return null;
  try {
    const parsed = fileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.deviceId !== deviceId) return null;
    const out: Record<string, OutboxState> = {};
    for (const [k, items] of Object.entries(parsed.data.rooms)) {
      if (items.length) out[k] = { items: items as OutboxItem[] };
    }
    return out;
  } catch {
    return null;
  }
}
