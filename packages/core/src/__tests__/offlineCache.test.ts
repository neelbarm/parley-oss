/**
 * Ownership: Tests for feed-window merge, gap backfill and the on-device cache format.
 */

import { describe, expect, it } from "vitest";
import {
  backfillFeedGap,
  findFeedGap,
  mergeFeedWindow,
  parseRoomCache,
  serializeRoomCache,
  upsertBySeq,
  type CachedMessage,
} from "../offlineCache";

const row = (seq: number, extra: Partial<CachedMessage> = {}): CachedMessage => ({
  id: `m${seq}`,
  seq,
  author: "owner",
  authorType: "human",
  text: `message ${seq}`,
  mentions: [],
  via: "app",
  hop: 0,
  createdAt: 1_000 + seq,
  reactions: [],
  ...extra,
});
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => row(a + i));

describe("mergeFeedWindow", () => {
  it("keeps previous rows and replaces rows inside the live window", () => {
    const prev = [...range(1, 5), row(6, { text: "old" })];
    const merged = mergeFeedWindow(prev, [row(5), row(6, { text: "new" }), row(7)]);
    expect(merged.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(merged.find((r) => r.seq === 6)?.text).toBe("new");
  });
  it("drops a retained row the live window no longer lists, and keeps everything for an empty window unless hasMore is false", () => {
    expect(mergeFeedWindow(range(1, 4), [row(1), row(2), row(4)]).map((r) => r.seq)).toEqual([1, 2, 4]);
    expect(mergeFeedWindow(range(1, 3), []).map((r) => r.seq)).toEqual([1, 2, 3]);
    // When hasMore is false, latest is the entire visible feed from the start: oldest hidden or all hidden must disappear.
    expect(mergeFeedWindow(range(1, 4), [row(2), row(3), row(4)], { hasMore: false }).map((r) => r.seq)).toEqual([2, 3, 4]);
    expect(mergeFeedWindow(range(1, 3), [], { hasMore: false })).toEqual([]);
  });
});

describe("findFeedGap", () => {
  it("detects a window that starts past newest + 1", () => {
    expect(findFeedGap(60, 62)).toEqual({ fromSeq: 61, toSeq: 61 });
    expect(findFeedGap(60, 150)).toEqual({ fromSeq: 61, toSeq: 149 });
  });
  it("is null when contiguous, overlapping or unknown", () => {
    expect(findFeedGap(60, 61)).toBeNull();
    expect(findFeedGap(60, 30)).toBeNull();
    expect(findFeedGap(null, 10)).toBeNull();
    expect(findFeedGap(10, null)).toBeNull();
  });
});

describe("backfillFeedGap", () => {
  const server = range(1, 400);
  const page = (limit: number) => async (before: number) => {
    const rows = server.filter((r) => r.seq < before).slice(-limit);
    return { rows, hasMore: rows.length > 0 && rows[0]!.seq > 1 };
  };

  it("pages backwards until the gap closes and returns only the missing rows", async () => {
    // Held up to seq 100; the live window now starts at 341 (60 rows: 341..400).
    const res = await backfillFeedGap({ fetchPage: page(50), beforeSeq: 341, afterSeq: 100 });
    expect(res.closed).toBe(true);
    expect(res.rows.map((r) => r.seq)).toEqual(Array.from({ length: 240 }, (_, i) => 101 + i));
    const all = mergeFeedWindow(upsertBySeq(range(1, 100), res.rows), server.slice(340));
    expect(all.map((r) => r.seq)).toEqual(server.map((r) => r.seq));
  });

  it("reports closed=false when the page budget runs out so the caller can drop stale rows", async () => {
    const res = await backfillFeedGap({ fetchPage: page(50), beforeSeq: 341, afterSeq: 5, maxPages: 2 });
    expect(res.closed).toBe(false);
    expect(res.rows.length).toBe(100);
  });

  it("stops on an empty page", async () => {
    const res = await backfillFeedGap({ fetchPage: async () => ({ rows: [], hasMore: false }), beforeSeq: 50, afterSeq: 1 });
    expect(res).toEqual({ rows: [], closed: false });
  });
});

describe("room cache format", () => {
  const outbox = [
    { clientId: "cli_1", text: "queued", status: "pending" as const, attempts: 1, createdAt: 1, updatedAt: 1 },
    { clientId: "cli_2", text: "bad", status: "failed" as const, attempts: 2, createdAt: 2, updatedAt: 3, error: "Not sent", replyTo: "m5" },
    { clientId: "cli_3", text: "done", status: "sent" as const, attempts: 1, createdAt: 3, updatedAt: 3 },
  ];

  it("round-trips the last page and unsent outbox items, dropping sent ones", () => {
    const raw = serializeRoomCache({ deviceId: "dev1", roomName: "Parley", hasMoreOlder: true, messages: range(1, 100), outbox, nowTs: 5 });
    const cache = parseRoomCache(raw, "dev1");
    expect(cache?.messages).toHaveLength(60);
    expect(cache?.messages.at(-1)?.seq).toBe(100);
    expect(cache?.outbox.map((i) => i.clientId)).toEqual(["cli_1", "cli_2"]);
    expect(cache?.outbox[1]).toMatchObject({ status: "failed", replyTo: "m5", error: "Not sent" });
    expect(cache?.hasMoreOlder).toBe(true);
  });

  it("ignores another device's cache, malformed JSON, wrong versions and tampered rows", () => {
    const raw = serializeRoomCache({ deviceId: "dev1", roomName: "Parley", hasMoreOlder: false, messages: range(1, 3), outbox: [] });
    expect(parseRoomCache(raw, "dev2")).toBeNull();
    expect(parseRoomCache("{nope", "dev1")).toBeNull();
    expect(parseRoomCache(null, "dev1")).toBeNull();
    expect(parseRoomCache(raw.replace('"v":1', '"v":2'), "dev1")).toBeNull();
    expect(parseRoomCache(raw.replace('"seq":1,', '"seq":"x",'), "dev1")).toBeNull();
  });

  it("never stores anything token-shaped: only message, outbox and room fields", () => {
    const raw = serializeRoomCache({ deviceId: "dev1", roomName: "Parley", hasMoreOlder: false, messages: range(1, 2), outbox });
    expect(Object.keys(JSON.parse(raw) as object).sort()).toEqual(["deviceId", "hasMoreOlder", "messages", "outbox", "roomName", "savedAt", "v"]);
  });
});

describe("V6 core: an additive server field does not empty a room's offline cache", () => {
  it("a message with a field this client does not know still parses; the unknown field is dropped", () => {
    const raw = serializeRoomCache({ deviceId: "dev1", roomName: "Main", hasMoreOlder: false, messages: [row(1), row(2)], outbox: [], nowTs: 5 });
    const doc = JSON.parse(raw) as { messages: Record<string, unknown>[] };
    doc.messages[1]!.futureServerField = { anything: true };
    const cache = parseRoomCache(JSON.stringify(doc), "dev1");
    expect(cache).not.toBeNull();
    expect(cache!.messages.map((m) => m.seq)).toEqual([1, 2]);
    expect("futureServerField" in cache!.messages[1]!).toBe(false);
  });

  it("the envelope and a malformed message are still refused", () => {
    const raw = serializeRoomCache({ deviceId: "dev1", roomName: "Main", hasMoreOlder: false, messages: [row(1)], outbox: [], nowTs: 5 });
    const doc = JSON.parse(raw) as Record<string, unknown> & { messages: Record<string, unknown>[] };
    expect(parseRoomCache(JSON.stringify({ ...doc, extra: 1 }), "dev1")).toBeNull();
    doc.messages[0]!.seq = "one";
    expect(parseRoomCache(JSON.stringify(doc), "dev1")).toBeNull();
  });
});

