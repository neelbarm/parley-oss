// Ownership: MAC4 on the live backend — one `presence:forRoom` subscription per open room (re-opened, never stacked, on a room switch),
// read tolerantly into room state; guidance rides `rooms:update`; roles and reply modes go through `roomMembers:set` and are watched by
// `roomMembers:list`. Lights and sentences are facts plus the clock: ageing them makes no query and no new subscription.
import { describe, expect, it, vi, beforeEach } from "vitest";

type Handler = (value: unknown) => void;
const fake = vi.hoisted(() => ({
  subs: [] as Array<{ name: string; args: Record<string, unknown>; cb: Handler; onErr?: (err: unknown) => void; live: boolean }>,
  queries: [] as string[],
  mutations: [] as Array<{ name: string; args: Record<string, unknown> }>,
}));

vi.mock("convex/browser", async () => {
  const { getFunctionName: nameOf } = await import("convex/server");
  class ConvexClient {
    onUpdate(ref: never, args: Record<string, unknown>, cb: Handler, onErr?: (err: unknown) => void) {
      const sub = { name: nameOf(ref), args, cb, ...(onErr ? { onErr } : {}), live: true };
      fake.subs.push(sub);
      return () => void (sub.live = false);
    }
    subscribeToConnectionState() {
      return () => undefined;
    }
    connectionState() {
      return { isWebSocketConnected: true, hasEverConnected: true };
    }
    async query(ref: never) {
      fake.queries.push(nameOf(ref));
      return null;
    }
    async mutation(ref: never, args: Record<string, unknown>) {
      const name = nameOf(ref);
      fake.mutations.push({ name, args });
      if (name === "rooms:update") return { id: "r1", slug: "main", name: "Main", purpose: null, members: ["duet", "host"], paused: false, order: 0, guidance: "Short answers.", guidanceUpdatedAt: 5, archivedAt: null };
      return null;
    }
    async close() {}
  }
  return { ConvexClient };
});

import { LiveBackend } from "./liveBackend";
import type { KeyValueStore } from "./outboxPersistence";
import { seatsOf } from "../../features/presence/usePresence";

const mem = (): KeyValueStore => {
  let v: string | null = null;
  return { getItem: () => v, setItem: (_k, x) => void (v = x), removeItem: () => void (v = null) };
};
const room = (id: string, slug: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, slug, name, purpose: null, members: ["duet", "muse", "host"], paused: false, order: slug === "main" ? 0 : 1, unreadCount: 0, unreadCapped: false, lastMessage: null, ...extra,
});
const row = (participant: string, extra: Record<string, unknown> = {}) => ({
  participant, displayName: participant, mode: "connected", agentPaused: false, roomPaused: false, replyMode: "after_owner", role: null, addressed: true,
  cooldownUntil: null, cooldownPosts: 0, lastReadAt: 1_000, lastReadAnywhereAt: 1_000, lastCheckInAt: 1_000, lastPostAt: null, readGapsMs: [], cursorSeq: 3,
  ownerLastSeq: 3, ownerUnread: 0, hasFloor: false, floorUntil: null, roomName: "Main", refusalStreak: 0, lastRefusalCode: null, lastRefusalAt: null, repeatedPost: false, ...extra,
});
const live = (name: string) => fake.subs.filter((s) => s.name === name && s.live);

function start() {
  const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, mem());
  const stop = backend.start();
  fake.subs.find((s) => s.name === "rooms:list")!.cb([room("r1", "main", "Main"), room("r2", "health", "Health")]);
  return { backend, stop };
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.queries.length = 0;
  fake.mutations.length = 0;
});

describe("one presence subscription per room", () => {
  it("opens exactly one `presence:forRoom` for the open room and moves it on a room switch", () => {
    const { backend, stop } = start();
    expect(live("presence:forRoom")).toHaveLength(1);
    expect(live("presence:forRoom")[0]!.args["roomId"]).toBe("r1");
    backend.switchRoom("r2");
    expect(live("presence:forRoom")).toHaveLength(1);
    expect(live("presence:forRoom")[0]!.args["roomId"]).toBe("r2");
    backend.switchRoom("r1");
    expect(live("presence:forRoom")).toHaveLength(1);
    stop();
  });

  it("reads the facts into room state: a row missing a core fact is dropped (no claim), additive fields from an older deployment default", () => {
    const { backend, stop } = start();
    const older = (() => {
      const { floorUntil: _f, lastReadAnywhereAt: _l, roomName: _r, cooldownPosts: _c, ...rest } = row("muse");
      return rest;
    })();
    live("presence:forRoom")[0]!.cb([
      row("duet", { floorUntil: 9_999, lastReadAnywhereAt: 2_000, roomName: "Main" }),
      row("not-an-agent"),
      { participant: "instinct" },
      row("dots", { lastReadAt: "yesterday" }),
      row("muse", { cursorSeq: undefined }),
      older,
    ]);
    const p = backend.getState().presence!;
    expect(p.roomId).toBe("r1");
    // A garbled or partial row is "no facts", never "has never checked in".
    expect(p.facts.map((f) => f.participant)).toEqual(["duet", "muse"]);
    expect(p.facts[0]).toMatchObject({ floorUntil: 9_999, lastReadAnywhereAt: 2_000, roomName: "Main" });
    expect(p.facts[1]).toMatchObject({ participant: "muse", lastReadAnywhereAt: null, floorUntil: null, roomName: "", cooldownPosts: 0, lastReadAt: 1_000 });
    live("presence:forRoom")[0]!.cb("garbage");
    expect(backend.getState().presence!.facts).toHaveLength(2);
    stop();
  });

  it("a room switch clears the old facts, and a late answer for the old room is ignored", () => {
    const { backend, stop } = start();
    const first = live("presence:forRoom")[0]!;
    first.cb([row("duet")]);
    backend.switchRoom("r2");
    expect(backend.getState().presence).toBeNull();
    first.cb([row("muse")]);
    expect(backend.getState().presence).toBeNull();
    live("presence:forRoom")[0]!.cb([row("duet", { roomName: "Health" })]);
    expect(backend.getState().presence!.roomId).toBe("r2");
    stop();
  });

  it("ageing the facts on the clock makes no query and opens no subscription", () => {
    const { backend, stop } = start();
    fake.subs.find((s) => s.name === "admin:listAgents")!.cb([{ handle: "duet", kind: "agent", displayName: "Duet", mode: "connected", paused: false, activeTokens: 1, lastUsedAt: 50_000 }]);
    live("presence:forRoom")[0]!.cb([row("duet", { lastReadAt: 100_000, lastReadAnywhereAt: 100_000, lastCheckInAt: 100_000, cursorSeq: 3 })]);
    const subs = fake.subs.length;
    const queries = fake.queries.length;
    const at = (now: number) => seatsOf(backend.getState(), now, "room").find((s) => s.handle === "duet")!;
    expect(at(110_000)).toMatchObject({ lightState: "reading", sentence: "Reading now." });
    expect(at(100_000 + 61_000).lightState).toBe("on");
    expect(at(100_000 + 61_000).sentence).toMatch(/^Caught up at /);
    expect(at(100_000 + 3 * 3_600_000)).toMatchObject({ lightState: "none" });
    expect(fake.subs.length).toBe(subs);
    expect(fake.queries.length).toBe(queries);
    expect(fake.mutations).toEqual([]);
    stop();
  });

  it("presence:forRoom failure sets presence to null and logs without putting the room in error", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { backend, stop } = start();
    const sub = live("presence:forRoom")[0]!;
    sub.cb([row("duet")]);
    expect(backend.getState().presence).not.toBeNull();
    sub.onErr?.(new Error("presence unavailable"));
    expect(backend.getState().phase).not.toBe("error");
    expect(backend.getState().error).toBeNull();
    expect(backend.getState().presence).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    stop();
  });
});

describe("guidance, roles and reply modes", () => {
  it("rooms carry their guidance, and guidance rides rooms:update (null clears it)", async () => {
    const { backend, stop } = start();
    fake.subs.find((s) => s.name === "rooms:list")!.cb([room("r1", "main", "Main", { guidance: "Plan the trip.", guidanceUpdatedAt: 42 })]);
    expect(backend.getState().rooms[0]).toMatchObject({ guidance: "Plan the trip.", guidanceUpdatedAt: 42 });
    await backend.updateRoom("r1", { guidance: "Short answers." });
    expect(fake.mutations.at(-1)).toMatchObject({ name: "rooms:update", args: { roomId: "r1", guidance: "Short answers." } });
    expect(backend.getState().rooms[0]).toMatchObject({ guidance: "Short answers.", guidanceUpdatedAt: 5 });
    await backend.updateRoom("r1", { guidance: null });
    expect(fake.mutations.at(-1)!.args["guidance"]).toBeNull();
    await backend.updateRoom("r1", { name: "Main" });
    expect("guidance" in fake.mutations.at(-1)!.args).toBe(false);
    stop();
  });

  it("sets a role and a reply mode for one agent in one room through roomMembers:set", async () => {
    const { backend, stop } = start();
    await backend.setMemberSettings("r2", "muse", { role: "Days and places" });
    expect(fake.mutations.at(-1)).toMatchObject({ name: "roomMembers:set", args: { roomId: "r2", participant: "muse", role: "Days and places" } });
    expect("replyMode" in fake.mutations.at(-1)!.args).toBe(false);
    await backend.setMemberSettings("r2", "muse", { replyMode: "mentioned" });
    expect(fake.mutations.at(-1)!.args).toMatchObject({ participant: "muse", replyMode: "mentioned" });
    expect("role" in fake.mutations.at(-1)!.args).toBe(false);
    await backend.setMemberSettings("r1", "duet", { role: null });
    expect(fake.mutations.at(-1)!.args["role"]).toBeNull();
    stop();
  });

  it("watches a room's role words and reply modes with roomMembers:list, tolerantly, and stops when asked", () => {
    const { backend, stop } = start();
    const seen: unknown[] = [];
    const off = backend.watchMemberSettings("r2", (s) => seen.push(s));
    const sub = live("roomMembers:list")[0]!;
    expect(sub.args["roomId"]).toBe("r2");
    sub.cb([{ participant: "muse", role: "Days", replyMode: "mentioned", updatedAt: 3 }, { participant: "ghost", role: null, replyMode: "muted", updatedAt: null }, { participant: "duet", role: null, replyMode: "weird", updatedAt: null }]);
    expect(seen.at(-1)).toEqual([
      { participant: "muse", role: "Days", replyMode: "mentioned", updatedAt: 3 },
      { participant: "duet", role: null, replyMode: "after_owner", updatedAt: null },
    ]);
    off();
    expect(live("roomMembers:list")).toHaveLength(0);
    stop();
  });
});
