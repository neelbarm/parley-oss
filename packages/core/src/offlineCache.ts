/**
 * Ownership: Pure feed-slice merge, gap detection/backfill and the on-device cache format (`packages/core/src/offlineCache.ts`).
 * The cache holds the last feed page and unsent outbox items only — no tokens, keys or session data.
 */

import { z } from "zod";
import { MAX_CLIENT_ID_CHARS, MAX_MESSAGE_CHARS } from "./constants";
import { messageSchema, messageStatusSchema } from "./schemas";

type Seqd = { readonly seq: number };

/** Upserts `incoming` into `existing` by `seq` (incoming wins) and returns rows sorted by `seq`. */
export function upsertBySeq<T extends Seqd>(existing: readonly T[], incoming: readonly T[]): T[] {
  const bySeq = new Map<number, T>();
  for (const row of existing) bySeq.set(row.seq, row);
  for (const row of incoming) bySeq.set(row.seq, row);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/**
 * Applies a new live slice to the rows already held: rows older than the slice are kept, rows inside the
 * slice are replaced by the live ones (so a row the server no longer lists disappears). When `hasMore` is false,
 * `latest` is the whole visible feed from the start of the room, so anything missing from it (e.g. hidden) is dropped.
 */
export function mergeFeedWindow<T extends Seqd>(
  previous: readonly T[],
  latest: readonly T[],
  opts?: { hasMore?: boolean },
): T[] {
  if (opts?.hasMore === false) return [...latest];
  if (latest.length === 0) return [...previous];
  const first = Math.min(...latest.map((r) => r.seq));
  return upsertBySeq(
    previous.filter((r) => r.seq < first),
    latest,
  );
}

/**
 * After background/reconnect: the live slice may start past the newest row we already had.
 * Returns the missing seq range (inclusive), or null when the slice connects to what we hold.
 */
export function findFeedGap(
  previousNewestSeq: number | null,
  latestFirstSeq: number | null,
): { fromSeq: number; toSeq: number } | null {
  if (previousNewestSeq === null || latestFirstSeq === null) return null;
  if (latestFirstSeq <= previousNewestSeq + 1) return null;
  return { fromSeq: previousNewestSeq + 1, toSeq: latestFirstSeq - 1 };
}

export type FeedPage<T extends Seqd> = { rows: readonly T[]; hasMore: boolean };

/**
 * Walks backwards from `beforeSeq` until every seq above `afterSeq` is covered.
 * `closed` is false if the pages ran out or `maxPages` was hit first (the caller then drops its stale older rows).
 */
export async function backfillFeedGap<T extends Seqd>(opts: {
  fetchPage: (beforeSeq: number) => Promise<FeedPage<T>>;
  beforeSeq: number;
  afterSeq: number;
  maxPages?: number;
}): Promise<{ rows: T[]; closed: boolean }> {
  const maxPages = opts.maxPages ?? 20;
  let cursor = opts.beforeSeq;
  let rows: T[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const res = await opts.fetchPage(cursor);
    if (res.rows.length === 0) return { rows, closed: false };
    rows = upsertBySeq(rows, res.rows);
    const oldest = rows[0]!.seq;
    if (oldest <= opts.afterSeq + 1) return { rows: rows.filter((r) => r.seq > opts.afterSeq), closed: true };
    if (!res.hasMore || oldest >= cursor) return { rows, closed: false };
    cursor = oldest;
  }
  return { rows, closed: false };
}

export const CACHE_VERSION = 1;
export const MAX_CACHED_ROWS = 60;

// `messageSchema` is strict; the cache is a local copy, so a field a newer server adds is dropped, not a reason to lose the room.
const cachedMessageSchema = messageSchema.strip().extend({
  reactions: z.array(z.object({ emoji: z.string().max(32), count: z.number().int().min(0), mine: z.boolean() })).max(64),
  // B12 (WEB13 review): the owner's aside is cached as an aside. Optional, so every cache written before it still parses; without it a cached aside
  // either came back as an ordinary bubble or, left out, vanished for good once it was older than the live feed page.
  aside: z.boolean().optional(),
});
export type CachedMessage = z.infer<typeof cachedMessageSchema>;

const cachedOutboxItemSchema = z
  .object({
    clientId: z.string().min(1).max(MAX_CLIENT_ID_CHARS),
    text: z.string().max(MAX_MESSAGE_CHARS),
    replyTo: z.string().max(128).optional(),
    topic: z.string().max(200).optional(),
    status: messageStatusSchema,
    attempts: z.number().int().min(0),
    createdAt: z.number(),
    updatedAt: z.number(),
    error: z.string().max(500).optional(),
  })
  .strict();
export type CachedOutboxItem = z.infer<typeof cachedOutboxItemSchema>;

export const roomCacheSchema = z
  .object({
    v: z.literal(CACHE_VERSION),
    deviceId: z.string().min(1).max(128),
    savedAt: z.number(),
    roomName: z.string().max(200),
    hasMoreOlder: z.boolean(),
    messages: z.array(cachedMessageSchema).max(MAX_CACHED_ROWS),
    outbox: z.array(cachedOutboxItemSchema).max(100),
  })
  .strict();
export type RoomCache = z.infer<typeof roomCacheSchema>;

type OutboxLike = {
  readonly clientId: string;
  readonly text: string;
  readonly replyTo?: string | undefined;
  readonly topic?: string | undefined;
  readonly status: "pending" | "sent" | "failed";
  readonly attempts: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly error?: string | undefined;
};

/** Serialises the newest feed page and the unsent outbox (sent items are already on the server and are dropped). */
export function serializeRoomCache(input: {
  deviceId: string;
  roomName: string;
  hasMoreOlder: boolean;
  messages: readonly CachedMessage[];
  outbox: readonly OutboxLike[];
  nowTs?: number;
}): string {
  const cache: RoomCache = {
    v: CACHE_VERSION,
    deviceId: input.deviceId,
    savedAt: input.nowTs ?? Date.now(),
    roomName: input.roomName,
    hasMoreOlder: input.hasMoreOlder,
    messages: input.messages.slice(-MAX_CACHED_ROWS).map((m) => JSON.parse(JSON.stringify(m)) as CachedMessage),
    outbox: input.outbox
      .filter((i) => i.status !== "sent")
      .map((i) => ({
        clientId: i.clientId,
        text: i.text,
        ...(i.replyTo !== undefined ? { replyTo: i.replyTo } : {}),
        ...(i.topic !== undefined ? { topic: i.topic } : {}),
        status: i.status,
        attempts: i.attempts,
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
        ...(i.error !== undefined ? { error: i.error } : {}),
      })),
  };
  return JSON.stringify(cache);
}

/** Parses and validates a stored cache; anything malformed, from another version or another device is ignored. */
export function parseRoomCache(raw: string | null | undefined, deviceId: string): RoomCache | null {
  if (!raw) return null;
  try {
    const parsed = roomCacheSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.deviceId !== deviceId) return null;
    return parsed.data;
  } catch {
    return null;
  }
}
