// Ownership: tests for feed-gap detection and backfill after sleep (live window starts past the stored newest message).
import type { RoomMessage } from "@parley/core";
import { describe, expect, it } from "vitest";
import { mergeMessages } from "../store";
import { backfillGap, findGap } from "./backfill";

const msg = (seq: number): RoomMessage => ({
  id: `m${seq}`,
  seq,
  author: "duet",
  authorType: "agent",
  text: `t${seq}`,
  replyTo: null,
  mentions: [],
  artifactId: null,
  artifactVersion: null,
  askId: null,
  topic: null,
  via: "mcp",
  clientId: null,
  status: "sent",
  hop: 0,
  hasControlChars: false,
  createdAt: seq,
});
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => msg(a + i));

/** Fake server feed: messages 1..total, `beforeSeq` returns the `limit` messages just before it, ascending. */
function fakeServer(total: number, limit: number) {
  const calls: number[] = [];
  return {
    calls,
    fetchBefore: async (beforeSeq: number) => {
      calls.push(beforeSeq);
      const all = range(1, total).filter((m) => m.seq < beforeSeq);
      const messages = all.slice(-limit);
      return { messages, hasMore: all.length > messages.length };
    },
  };
}

describe("findGap", () => {
  it("is null when the window overlaps or touches what we hold", () => {
    expect(findGap(range(1, 50), range(30, 79))).toBeNull();
    expect(findGap(range(1, 50), range(51, 100))).toBeNull();
  });
  it("is null for an empty store (first load) or an empty window", () => {
    expect(findGap([], range(1, 50))).toBeNull();
    expect(findGap(range(1, 5), [])).toBeNull();
  });
  it("detects a gap when the window starts more than one past our newest", () => {
    expect(findGap(range(1, 50), range(200, 249))).toEqual({ beforeSeq: 200, closeAtSeq: 51 });
  });
});

describe("backfillGap", () => {
  it("pages backwards until the gap closes, leaving a contiguous list", async () => {
    const stored = range(1, 50);
    const window = range(251, 300);
    const gap = findGap(stored, window);
    expect(gap).not.toBeNull();
    const server = fakeServer(300, 50);
    const filled = await backfillGap(gap!, server.fetchBefore);
    const merged = mergeMessages(mergeMessages(stored, window), filled);
    expect(merged.map((m) => m.seq)).toEqual(range(1, 300).map((m) => m.seq));
    expect(server.calls).toEqual([251, 201, 151, 101]);
  });
  it("stops when the server has no more (history was trimmed)", async () => {
    const server = fakeServer(300, 50);
    const gap = { beforeSeq: 60, closeAtSeq: 5 };
    const filled = await backfillGap(gap, server.fetchBefore);
    expect(Math.min(...filled.map((m) => m.seq))).toBe(1);
    expect(server.calls.length).toBe(2);
  });
  it("closes in one page when the gap is small", async () => {
    const server = fakeServer(120, 50);
    const gap = findGap(range(1, 100), range(111, 120))!;
    const filled = await backfillGap(gap, server.fetchBefore);
    expect(Math.min(...filled.map((m) => m.seq))).toBeLessThanOrEqual(101);
    expect(mergeMessages(mergeMessages(range(1, 100), range(111, 120)), filled).map((m) => m.seq)).toEqual(range(1, 120).map((m) => m.seq));
    expect(server.calls).toEqual([111]);
  });
});
