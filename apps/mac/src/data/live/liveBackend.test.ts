// Ownership: LiveBackend against a fake Convex client — feed-gap backfill after sleep, outbox retry on launch, sign-out.
import { enqueueOutboxMessage } from "@parley/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (value: unknown) => void;
type RecordedUpdate = { id: number; name: string; args: Record<string, unknown>; cb: Handler; unsubscribed: boolean };
const fake = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  updates: [] as RecordedUpdate[],
  queries: [] as Array<{ name: string; args: Record<string, unknown> }>,
  mutations: [] as Array<{ name: string; args: Record<string, unknown> }>,
  nextSubId: 0,
  total: 0,
  failBackfillOnce: false,
  closed: 0,
  sendResolver: null as ((v: { deduped: boolean; messageId: string; seq: number }) => void) | null,
  failRoomsUpdate: false,
  sendRejecter: null as ((err: Error) => void) | null,
  artifactDetail: null as unknown,
  /** What a mutation answers, by function name (an Error is thrown). */
  results: new Map<string, unknown>(),
}));

vi.mock("convex/browser", async () => {
  const { getFunctionName: nameOf } = await import("convex/server");
  const window = (before: number | undefined, limit: number) => {
    const upto = before === undefined ? fake.total + 1 : before;
    const all = Array.from({ length: fake.total }, (_, i) => i + 1).filter((s) => s < upto);
    const seqs = all.slice(-limit);
    return { hasMore: all.length > seqs.length, seqs };
  };
  const feedMsg = (seq: number) => ({
    id: `m${seq}`, seq, author: "duet", authorType: "agent", text: `t${seq}`, replyTo: null, mentions: [], artifactId: null,
    artifactVersion: null, askId: null, topic: null, via: "mcp", clientId: null, status: "sent", hop: 0, hasControlChars: false, createdAt: seq,
  });
  class ConvexClient {
    onUpdate(ref: never, args: Record<string, unknown>, cb: Handler) {
      const name = nameOf(ref);
      const id = ++fake.nextSubId;
      const rec: RecordedUpdate = { id, name, args, cb, unsubscribed: false };
      fake.updates.push(rec);
      fake.handlers.set(name, cb);
      return () => {
        rec.unsubscribed = true;
      };
    }
    subscribeToConnectionState() {
      return () => undefined;
    }
    connectionState() {
      return { isWebSocketConnected: true, hasEverConnected: true };
    }
    async query(ref: never, args: Record<string, unknown>) {
      const name = nameOf(ref);
      fake.queries.push({ name, args });
      if (name === "messages:feed") {
        if (fake.failBackfillOnce) {
          fake.failBackfillOnce = false;
          throw new Error("network");
        }
        const w = window(args["beforeSeq"] as number | undefined, Number(args["limit"]));
        return { roomName: "Parley", roomPaused: false, nextSeq: fake.total + 1, hasMore: w.hasMore, messages: w.seqs.map(feedMsg) };
      }
      if (name === "auth:listDevices") {
        return { devices: [{ id: "dev1", name: "Mac", platform: "mac", createdAt: 1, lastSeenAt: 1, revokedAt: null, isCurrent: true }], isDone: true, continueCursor: "" };
      }
      if (name === "artifacts:get") {
        return fake.artifactDetail;
      }
      return null;
    }
    async mutation(ref: never, args: Record<string, unknown>) {
      const name = nameOf(ref);
      fake.mutations.push({ name, args });
      if (name === "rooms:update" && fake.failRoomsUpdate) throw new Error("update failed");
      if (fake.results.has(name)) {
        const r = fake.results.get(name);
        if (r instanceof Error) throw r;
        return r;
      }
      if (name === "messages:send") {
        if (fake.sendRejecter) {
          return await new Promise((_, reject) => {
            fake.sendRejecter = reject;
          });
        }
        if (fake.sendResolver) {
          return await new Promise((resolve) => {
            fake.sendResolver = resolve;
          });
        }
        return { deduped: false, messageId: "srv1", seq: 9999 };
      }
      return null;
    }
    async close() {
      fake.closed += 1;
    }
  }
  return { ConvexClient, __feedMsg: feedMsg, __window: window };
});

import * as await_convex_values from "convex/values";
import { LiveBackend } from "./liveBackend";
import type { KeyValueStore } from "./outboxPersistence";

const feedMsg = (seq: number) => ({
  id: `m${seq}`, seq, author: "duet", authorType: "agent", text: `t${seq}`, replyTo: null, mentions: [], artifactId: null,
  artifactVersion: null, askId: null, topic: null, via: "mcp", clientId: null, status: "sent", hop: 0, hasControlChars: false, createdAt: seq,
});
const feedWindow = (from: number, to: number, hasMore = true) => ({
  roomName: "Parley", roomPaused: false, nextSeq: to + 1, hasMore,
  messages: Array.from({ length: to - from + 1 }, (_, i) => feedMsg(from + i)),
});

function memory(initial?: string): KeyValueStore & { dump(): string | null } {
  let v: string | null = initial ?? null;
  return { getItem: () => v, setItem: (_k, x) => void (v = x), removeItem: () => void (v = null), dump: () => v };
}

beforeEach(() => {
  fake.handlers.clear();
  fake.updates.length = 0;
  fake.queries.length = 0;
  fake.mutations.length = 0;
  fake.nextSubId = 0;
  fake.total = 0;
  fake.failBackfillOnce = false;
  fake.closed = 0;
  fake.sendResolver = null;
  fake.sendRejecter = null;
  fake.failRoomsUpdate = false;
  fake.artifactDetail = null;
  fake.results.clear();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

describe("LiveBackend feed gap after sleep", () => {
  it("backfills with beforeSeq until the gap closes, leaving a contiguous feed", async () => {
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
    const stop = backend.start();
    fake.total = 300;
    fake.handlers.get("messages:feed")?.(feedWindow(1, 50));
    expect(backend.getState().messages.length).toBe(50);

    // The Mac slept; the live window is now the newest 50 (251–300).
    fake.handlers.get("messages:feed")?.(feedWindow(251, 300));
    await settle();

    const seqs = backend.getState().messages.map((m) => m.seq);
    expect(seqs[0]).toBe(1);
    expect(seqs.at(-1)).toBe(300);
    expect(seqs).toEqual(Array.from({ length: 300 }, (_, i) => i + 1));
    const before = fake.queries.filter((q) => q.name === "messages:feed").map((q) => q.args["beforeSeq"]);
    expect(before.length).toBeGreaterThan(0);
    expect(before[0]).toBe(251);
    stop();
  });

  it("does not fetch when the new window overlaps what is stored", async () => {
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
    const stop = backend.start();
    fake.total = 80;
    fake.handlers.get("messages:feed")?.(feedWindow(1, 50));
    fake.handlers.get("messages:feed")?.(feedWindow(31, 80));
    await settle();
    expect(backend.getState().messages.length).toBe(80);
    expect(fake.queries.filter((q) => q.name === "messages:feed")).toHaveLength(0);
    stop();
  });

  it("retries a failed backfill instead of leaving the gap", async () => {
    vi.useFakeTimers();
    try {
      const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
      const stop = backend.start();
      fake.total = 120;
      fake.handlers.get("messages:feed")?.(feedWindow(1, 50));
      fake.failBackfillOnce = true;
      fake.handlers.get("messages:feed")?.(feedWindow(71, 120));
      await vi.advanceTimersByTimeAsync(2500);
      expect(backend.getState().messages.map((m) => m.seq)).toEqual(Array.from({ length: 120 }, (_, i) => i + 1));
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("LiveBackend Ask about it", () => {
  it("messages.send carries aboutArtifactId when the draft is about a live object, and no key when it is not", async () => {
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
    const stop = backend.start();
    backend.send("About “Food, mostly local”: is it too much?", "cli_about", { aboutArtifactId: "live-map-1" });
    backend.send("plain", "cli_plain");
    await settle();
    const sends = fake.mutations.filter((m) => m.name === "messages:send");
    const about = sends.find((m) => m.args["clientId"] === "cli_about")!;
    expect(about.args).toMatchObject({ text: "About “Food, mostly local”: is it too much?", clientId: "cli_about", via: "app", aboutArtifactId: "live-map-1" });
    expect(Object.keys(sends.find((m) => m.args["clientId"] === "cli_plain")!.args)).not.toContain("aboutArtifactId");
    stop();
  });

  it("a retry sends the same about", async () => {
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
    const stop = backend.start();
    // The first send hangs, then fails; the retry must carry the same object.
    fake.sendRejecter = () => undefined;
    backend.send("About “x”: hi", "cli_r", { aboutArtifactId: "live-board-2" });
    await settle();
    const reject = fake.sendRejecter;
    fake.sendRejecter = null;
    reject?.(new Error("offline"));
    await settle();
    backend.retry("cli_r");
    await settle();
    const sends = fake.mutations.filter((m) => m.name === "messages:send" && m.args["clientId"] === "cli_r");
    expect(sends).toHaveLength(2);
    expect(sends.map((m) => m.args["aboutArtifactId"])).toEqual(["live-board-2", "live-board-2"]);
    stop();
  });
});

describe("LiveBackend asides and blind asks", () => {
  const make = (storage = memory()) => new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, storage);

  it("sends an aside with aside true, wins over @everyone, drops topic and about, and creates no ask", async () => {
    const backend = make();
    const stop = backend.start();
    backend.send("@everyone note to self", "cli_a", { aside: true, topic: "x", aboutArtifactId: "live-1" });
    await settle();
    const sent = fake.mutations.find((m) => m.name === "messages:send" && m.args["clientId"] === "cli_a")!;
    expect(sent.args).toMatchObject({ aside: true });
    expect(Object.keys(sent.args)).not.toContain("topic");
    expect(Object.keys(sent.args)).not.toContain("aboutArtifactId");
    expect(fake.mutations.some((m) => m.name === "asks:create")).toBe(false);
    stop();
  });

  it("a plain message has no aside key", async () => {
    const backend = make();
    const stop = backend.start();
    backend.send("hello", "cli_p");
    await settle();
    expect(Object.keys(fake.mutations.find((m) => m.args["clientId"] === "cli_p")!.args)).not.toContain("aside");
    stop();
  });

  it("a retry and a restart both stay an aside", async () => {
    const storage = memory();
    const backend = make(storage);
    const stop = backend.start();
    fake.sendRejecter = () => undefined;
    backend.send("private", "cli_r", { aside: true });
    await settle();
    const reject = fake.sendRejecter;
    fake.sendRejecter = null;
    reject?.(new Error("offline"));
    await settle();
    backend.retry("cli_r");
    await settle();
    expect(fake.mutations.filter((m) => m.args["clientId"] === "cli_r").map((m) => m.args["aside"])).toEqual([true, true]);
    stop();
  });

  it("a restart sends a queued aside as an aside", async () => {
    const storage = memory();
    const backend = make(storage);
    const stop = backend.start();
    fake.sendRejecter = () => undefined; // the send never lands before the app quits
    backend.send("private", "cli_q", { aside: true });
    await settle();
    stop();
    fake.sendRejecter = null;
    fake.mutations.length = 0;
    const again = make(memory(storage.dump() ?? undefined));
    expect(again.getState().outbox.items.map((i) => i.clientId)).toEqual(["cli_q"]);
    const stop2 = again.start();
    await settle();
    expect(fake.mutations.find((m) => m.args["clientId"] === "cli_q")?.args["aside"]).toBe(true);
    stop2();
  });

  it("creates a blind ask with blind true and a plain one without the key", async () => {
    const backend = make();
    const stop = backend.start();
    backend.send("@everyone which NAS?", "cli_b", { blind: true });
    backend.send("@everyone and this?", "cli_n");
    await settle();
    const creates = fake.mutations.filter((m) => m.name === "asks:create");
    expect(creates.find((m) => String(m.args["question"]).includes("which NAS"))?.args).toMatchObject({ blind: true });
    expect(Object.keys(creates.find((m) => String(m.args["question"]).includes("this?"))!.args)).not.toContain("blind");
    stop();
  });
});

describe("LiveBackend B12 ask calls against the server's shapes (convex/asks.ts)", () => {
  const make = () => new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
  const { ConvexError } = await_convex_values;

  it("close, basis (set and cleared with an explicit null) and verdict send exactly the server's args", async () => {
    const backend = make();
    const stop = backend.start();
    await settle();
    fake.results.set("asks:close", { askId: "ask1", closedAt: 5, absent: ["dots"], deduped: false });
    fake.results.set("asks:setBasis", { askId: "ask1", primaryAnswerId: null });
    fake.results.set("asks:requestVerdict", { requestId: "req1", created: true, target: "muse", expiresAt: 9 });
    await backend.closeAsk("ask1");
    await backend.setAskBasis("ask1", "m2");
    await backend.setAskBasis("ask1", null);
    expect(await backend.requestVerdict("ask1", "muse")).toEqual({ created: true });
    const call = (n: string) => fake.mutations.filter((m) => m.name === n).map(({ args }) => { const { sessionToken: _t, roomId: _r, ...rest } = args; return rest; });
    expect(call("asks:close")).toEqual([{ askId: "ask1" }]);
    expect(call("asks:setBasis")).toEqual([{ askId: "ask1", messageId: "m2" }, { askId: "ask1", messageId: null }]);
    expect(fake.mutations.find((m) => m.name === "asks:setBasis" && m.args["messageId"] === null)!.args).toHaveProperty("messageId", null);
    expect(call("asks:requestVerdict")).toEqual([{ askId: "ask1", target: "muse" }]);
    stop();
  });

  it.each(["ASK_SEALED", "NOT_ENOUGH_ANSWERS", "NOT_A_MEMBER", "NOT_CONNECTED", "CANNOT_POST", "NOT_FOUND"])("keeps the server's %s code on a verdict refusal", async (code) => {
    const backend = make();
    const stop = backend.start();
    await settle();
    fake.results.set("asks:requestVerdict", new ConvexError({ code, message: "raw" }));
    await expect(backend.requestVerdict("ask1", "muse")).rejects.toMatchObject({ name: "AskActionError", code });
    stop();
  });

  it("says ASIDE_REFUSED in Parley's words on the failed slip", async () => {
    const backend = make();
    const stop = backend.start();
    await settle();
    fake.results.set("messages:send", new ConvexError({ code: "ASIDE_REFUSED", message: "RAW SERVER TEXT" }));
    backend.send("note", "cli_z", { aside: true });
    await settle();
    const item = backend.getState().outbox.items.find((i) => i.clientId === "cli_z")!;
    expect(item.status).toBe("failed");
    expect(item.error).toMatch(/^An aside is a note for you only\./);
    expect(item.error).not.toContain("RAW SERVER TEXT");
    stop();
  });

  it("reads asks.get exactly as the server returns it", async () => {
    const backend = make();
    const stop = backend.start();
    await settle();
    let got: unknown = undefined;
    const off = backend.watchAsk("ask1", (d) => void (got = d));
    const cell = (handle: string, status: string, id: string | null, n: number | null, at: number | null) => ({ handle, displayName: handle, status, answerMessageId: id, answerSeq: id ? 2 : null, arrivalIndex: n, answeredAt: at });
    fake.handlers.get("asks:get")!({
      ask: {
        id: "ask1", messageId: "m1", question: "Q", targets: ["muse", "instinct", "dots"], answers: { muse: "m2", instinct: "m3" }, compareArtifactId: null,
        answeredCount: 2, canCompare: true, rollCall: [cell("muse", "answered", "m2", 2, 20), cell("instinct", "answered", "m3", 1, 10), cell("dots", "pending_ping", null, null, null)],
        createdAt: 1, updatedAt: 2, blind: true, closedAt: 30, absent: ["dots"], primaryAnswerId: "m3", verdictArtifactId: "a9", chair: "muse",
      },
      answerPreviews: [
        { participant: "instinct", messageId: "m3", seq: 3, text: "B", createdAt: 10, index: 1, sealed: false },
        { participant: "muse", messageId: "m2", seq: 2, text: "A", createdAt: 20, index: 2, sealed: false },
      ],
      verdictRequest: { requestId: "r1", target: "muse", status: "fulfilled", createdAt: 25, expiresAt: 99 },
    });
    expect(got).toMatchObject({
      ask: { blind: true, closedAt: 30, absent: ["dots"], primaryAnswerId: "m3", verdictArtifactId: "a9", chair: "muse", arrivals: [{ handle: "instinct", index: 1 }, { handle: "muse", index: 2 }] },
      answers: [{ participant: "instinct", index: 1 }, { participant: "muse", index: 2 }],
      verdictRequest: { status: "fulfilled", target: "muse" },
    });
    off();
    stop();
  });
});

describe("LiveBackend outbox persistence", () => {
  it("restores a pending send from the last run and retries it with the same clientId", async () => {
    const storage = memory();
    const seeded = enqueueOutboxMessage({ items: [] }, { text: "left behind", clientId: "cli_keep" }).state;
    storage.setItem("parley.outbox.v1", JSON.stringify({ v: 1, items: seeded.items.map((i) => ({ ...i })) }));
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, storage);
    expect(backend.getState().outbox.items.map((i) => i.clientId)).toEqual(["cli_keep"]);
    const stop = backend.start();
    await settle();
    const sent = fake.mutations.find((m) => m.name === "messages:send");
    expect(sent?.args["clientId"]).toBe("cli_keep");
    expect(sent?.args["text"]).toBe("left behind");
    stop();
  });

  it("persists new sends and forgets them once acknowledged by the feed", async () => {
    const storage = memory();
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, storage);
    const stop = backend.start();
    backend.send("hello", "cli_new");
    expect(storage.dump()).toContain("cli_new");
    await settle();
    // Server ack arrives; the feed then contains the message with the same clientId.
    fake.total = 1;
    fake.handlers.get("messages:feed")?.({ ...feedWindow(1, 1), messages: [{ ...feedMsg(1), author: "owner", authorType: "human", clientId: "cli_new" }] });
    await settle();
    expect(storage.dump()).toBeNull();
    stop();
  });
});

describe("LiveBackend sign-out", () => {
  it("revokes this device, clears unsent drafts, and reports signed-out exactly once", async () => {
    const storage = memory();
    const ended = vi.fn();
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), ended, storage);
    const stop = backend.start();
    backend.send("draft", "cli_x");
    await backend.signOut();
    const revoked = fake.mutations.find((m) => m.name === "auth:revokeDevice");
    expect(revoked?.args["deviceId"]).toBe("dev1");
    expect(storage.dump()).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledWith("signed-out");
    stop();
  });
});

describe("LiveBackend room switching and per-room outbox", () => {
  const twoRooms = [
    { id: "room-main", slug: "main", name: "Main", purpose: null, members: ["duet", "muse", "host"], paused: false, order: 0, unreadCount: 0, unreadCapped: false, lastMessage: null },
    { id: "room-health", slug: "health", name: "Health", purpose: "Sleep", members: ["muse", "duet", "host"], paused: false, order: 1, unreadCount: 2, unreadCapped: false, lastMessage: null },
  ];

  it("passes roomId on every room-scoped subscription, query, and mutation after switching rooms", async () => {
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
    const stop = backend.start();
    fake.handlers.get("rooms:list")?.(twoRooms);
    const mainSubs = fake.updates.filter((u) => !/^(rooms:|auth:|admin:listAgents$)/.test(u.name));
    const staleMainFeed = mainSubs.filter((u) => u.name === "messages:feed").at(-1);
    fake.updates.length = 0;
    fake.queries.length = 0;
    fake.mutations.length = 0;

    backend.switchRoom("room-health");
    expect(backend.getState().currentRoomId).toBe("room-health");

    // Finding 7: all 8 previous room subscriptions are unsubscribed on switch, and late callbacks are ignored.
    const activeMainSubs = mainSubs.slice(-8);
    expect(activeMainSubs).toHaveLength(8);
    for (const s of activeMainSubs) {
      expect(s.unsubscribed, `expected ${s.name} to be unsubscribed on room switch`).toBe(true);
    }
    staleMainFeed?.cb({
      roomName: "Main",
      roomPaused: false,
      nextSeq: 901,
      hasMore: false,
      messages: [{ ...feedMsg(900), text: "late main leak" }],
    });
    expect(backend.getState().messages).toEqual([]);
    expect(backend.getState().roomName).toBe("Health");

    const expectedRoomSubs = [
      "messages:feed",
      "messages:getCursors",
      "artifacts:list",
      "artifacts:listPins",
      "admin:getSettings",
      "asks:list",
      "admin:listPendingActions",
      "host:status",
      // One presence subscription per room (MAC4): lights and sentences age on the client's clock, so nothing re-queries.
      "presence:forRoom",
    ];
    expect(fake.updates.map((u) => u.name).sort()).toEqual([...expectedRoomSubs].sort());

    fake.total = 200;
    fake.handlers.get("messages:feed")?.(feedWindow(51, 100, true));
    await backend.loadOlder();
    // Trigger gap backfill as well.
    fake.handlers.get("messages:feed")?.(feedWindow(151, 200, true));
    await settle();

    await backend.getArtifact("art-health");
    backend.send("health check", "cli_h1");
    backend.markRead(200);
    await backend.pin("art-health");
    await backend.unpin("art-health");
    await backend.tick("art-health", "item1", true);
    await backend.setRoomPaused(true);
    await settle();

    // Finding 7: assert every recorded call except global allowlist carries roomId === "room-health".
    const GLOBAL_ALLOW = /^(rooms:|auth:|admin:listAgents$)/;
    for (const call of [...fake.updates, ...fake.queries, ...fake.mutations]) {
      if (!GLOBAL_ALLOW.test(call.name)) {
        expect(call.args["roomId"], `${call.name} omitted roomId`).toBe("room-health");
      }
    }
    expect(fake.queries.some((q) => q.name === "messages:feed")).toBe(true);
    expect(fake.queries.some((q) => q.name === "artifacts:get")).toBe(true);
    expect(fake.mutations.some((m) => m.name === "messages:send")).toBe(true);
    expect(fake.mutations.some((m) => m.name === "messages:markRead")).toBe(true);
    expect(fake.mutations.some((m) => m.name === "artifacts:pin")).toBe(true);
    expect(fake.mutations.some((m) => m.name === "artifacts:unpin")).toBe(true);
    expect(fake.mutations.some((m) => m.name === "artifacts:tickChecklistItem")).toBe(true);
    expect(fake.mutations.some((m) => m.name === "admin:setRoomPaused")).toBe(true);
    stop();
  });

  it("finding 16: reorderRooms restores the previous order when an update fails", async () => {
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
    const stop = backend.start();
    const three = [...twoRooms, { ...twoRooms[1]!, id: "room-wealth", slug: "wealth", name: "Wealth", order: 2 }];
    fake.handlers.get("rooms:list")?.(three);
    const before = backend.getState().rooms.map((r) => r.id);
    fake.failRoomsUpdate = true;
    await expect(backend.reorderRooms(["room-wealth", "room-health"])).rejects.toThrow();
    expect(backend.getState().rooms.map((r) => r.id)).toEqual(before);
    stop();
  });

  it("finding 2: ignores stale markRead call when roomId does not match the active room", async () => {
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
    const stop = backend.start();
    fake.handlers.get("rooms:list")?.(twoRooms);
    backend.switchRoom("room-health");
    fake.mutations.length = 0;

    (backend as unknown as { markRead(seq: number, roomId?: string): void }).markRead(900, "room-main");
    await settle();

    expect(fake.mutations.filter((m) => m.name === "messages:markRead")).toHaveLength(0);
    expect(backend.getState().lastReadSeq).toBe(0);
    stop();
  });

  it("finding 3: marks legacy __main__ outbox item failed when rooms:list merges it before rejection", async () => {
    const storage = memory();
    const seeded = enqueueOutboxMessage({ items: [] }, { text: "legacy pending", clientId: "cli_legacy" }).state;
    storage.setItem("parley.outbox.v1", JSON.stringify({ v: 1, items: seeded.items.map((i) => ({ ...i })) }));
    fake.sendRejecter = () => undefined;

    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, storage);
    const stop = backend.start();
    const rejectSend = fake.sendRejecter;
    fake.sendRejecter = null;

    // rooms:list arrives while the legacy send is still in flight, migrating "__main__" -> "room-main".
    fake.handlers.get("rooms:list")?.(twoRooms);
    rejectSend?.(new Error("Room is paused"));
    await settle();

    const item = backend.getState().outbox.items.find((i) => i.clientId === "cli_legacy");
    expect(item?.status).toBe("failed");
    expect(backend.getState().pendingSendTotal).toBe(0);
    stop();
  });

  it("delivers queued outbox messages to the room they were written in even after switching rooms", async () => {
    const storage = memory();
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, storage);
    const stop = backend.start();
    fake.handlers.get("rooms:list")?.(twoRooms);

    backend.switchRoom("room-health");
    fake.sendResolver = (v) => v;
    const origMutation = fake.mutations;
    // Capture first send resolver, then switch to main before it resolves.
    backend.send("write in health", "cli_health_1");
    const pendingResolver = fake.sendResolver;
    expect(pendingResolver).toBeTruthy();
    fake.sendResolver = null;

    expect(backend.getState().outbox.items.map((i) => i.clientId)).toEqual(["cli_health_1"]);
    backend.switchRoom("room-main");
    expect(backend.getState().outbox.items).toEqual([]);

    backend.send("write in main", "cli_main_1");
    pendingResolver?.({ deduped: false, messageId: "srv_h1", seq: 42 });
    await settle();

    const sends = origMutation.filter((m) => m.name === "messages:send");
    expect(sends).toHaveLength(2);
    expect(sends[0]?.args["roomId"]).toBe("room-health");
    expect(sends[0]?.args["text"]).toBe("write in health");
    expect(sends[1]?.args["roomId"]).toBe("room-main");
    expect(sends[1]?.args["text"]).toBe("write in main");

    const markReads = origMutation.filter((m) => m.name === "messages:markRead");
    expect(markReads.some((mr) => mr.args["roomId"] === "room-health" && mr.args["seq"] === 42)).toBe(true);
    stop();
  });
});

describe("LiveBackend tolerant artifacts and hidden messages", () => {
  it("loads audio, video, and unknown-kind artifacts with preview metadata without failing the room", async () => {
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
    const stop = backend.start();
    const audioRow = {
      id: "art-audio",
      author: "muse",
      title: "Voice note.wav",
      kind: "audio",
      currentVersion: 1,
      filedBy: "owner",
      ticks: {},
      slug: null,
      pinOrder: 0,
      hasControlChars: false,
      createdAt: 10,
      updatedAt: 10,
      preview: { bytes: 2048, mime: "audio/wav", durationMs: 1500, width: null, height: null, pageCount: null, waveform: new Array(48).fill(64) },
    };
    const videoRow = {
      id: "art-video",
      author: "duet",
      title: "Walkthrough.mp4",
      kind: "video",
      currentVersion: 1,
      filedBy: null,
      ticks: {},
      slug: null,
      pinOrder: null,
      hasControlChars: false,
      createdAt: 20,
      updatedAt: 20,
      preview: { bytes: 65536, mime: "video/mp4", durationMs: 9000, width: 1080, height: 1920, pageCount: null, waveform: null },
    };
    const unknownRow = {
      id: "art-future",
      author: "instinct",
      title: "Spatial scene",
      kind: "hologram",
      currentVersion: 1,
      filedBy: null,
      ticks: {},
      slug: null,
      pinOrder: null,
      hasControlChars: false,
      createdAt: 30,
      updatedAt: 30,
      preview: { bytes: 512, mime: "application/x-hologram", durationMs: null, width: null, height: null, pageCount: null, waveform: null },
    };

    fake.handlers.get("artifacts:list")?.([audioRow, videoRow, unknownRow]);
    fake.handlers.get("artifacts:listPins")?.([audioRow]);

    const { artifacts, pins } = backend.getState();
    expect(Object.keys(artifacts).sort()).toEqual(["art-audio", "art-future", "art-video"]);
    expect(artifacts["art-audio"]?.kind).toBe("audio");
    expect(artifacts["art-audio"]?.preview?.durationMs).toBe(1500);
    expect(artifacts["art-video"]?.kind).toBe("video");
    expect(artifacts["art-video"]?.preview?.height).toBe(1920);
    expect(artifacts["art-future"]?.kind).toBe("hologram");
    expect(pins).toEqual(["art-audio"]);

    fake.artifactDetail = {
      artifact: unknownRow,
      versions: [
        {
          id: "ver-1",
          n: 1,
          kind: "hologram",
          title: "Spatial scene",
          size: 512,
          madeBy: "instinct",
          url: null,
          createdAt: 30,
          preview: unknownRow.preview,
        },
      ],
    };
    const detail = await backend.getArtifact("art-future");
    expect(detail?.artifact.kind).toBe("hologram");
    expect(detail?.versions[0]?.preview?.mime).toBe("application/x-hologram");
    stop();
  });

  it("removes messages locally when they disappear from the server feed (hidden)", async () => {
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
    const stop = backend.start();

    fake.handlers.get("messages:feed")?.(feedWindow(1, 3, false));
    expect(backend.getState().messages.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);

    // Message 2 is hidden on the server: the live feed returns [m1, m3].
    fake.handlers.get("messages:feed")?.({
      roomName: "Parley",
      roomPaused: false,
      nextSeq: 4,
      hasMore: false,
      messages: [feedMsg(1), feedMsg(3)],
    });
    expect(backend.getState().messages.map((m) => m.id)).toEqual(["m1", "m3"]);

    // All remaining messages hidden: empty feed clears local messages too.
    fake.handlers.get("messages:feed")?.({
      roomName: "Parley",
      roomPaused: false,
      nextSeq: 4,
      hasMore: false,
      messages: [],
    });
    expect(backend.getState().messages).toEqual([]);
    stop();
  });

  it("removes hidden messages inside the live window while keeping loaded older history", async () => {
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
    const stop = backend.start();
    fake.total = 100;

    // Initial window 51..100, then loadOlder loads 1..50.
    fake.handlers.get("messages:feed")?.(feedWindow(51, 100, true));
    await backend.loadOlder();
    expect(backend.getState().messages).toHaveLength(100);

    // Server hides m75 and m100; newest-50 window shifts down to 49..74, 76..99.
    const nextWindow = [
      ...Array.from({ length: 26 }, (_, i) => feedMsg(49 + i)),
      ...Array.from({ length: 24 }, (_, i) => feedMsg(76 + i)),
    ];
    fake.handlers.get("messages:feed")?.({
      roomName: "Parley",
      roomPaused: false,
      nextSeq: 101,
      hasMore: true,
      messages: nextWindow,
    });
    const ids = backend.getState().messages.map((m) => m.id);
    expect(ids).not.toContain("m75");
    expect(ids).not.toContain("m100");
    expect(ids).toContain("m1");
    expect(ids).toContain("m48");
    expect(ids).toHaveLength(98);
    stop();
  });
});
