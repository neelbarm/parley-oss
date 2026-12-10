/**
 * Ownership: B6 acceptance tests (`convex/desks.test.ts`): desk keepers (owner setter, membership),
 * `post_desk` over REST and MCP (keeper only, News and Jobs addresses, zero outbound requests,
 * room rules, the daily limit, the 14 kept, the Growth plan, Jobs upserts), `needs.list` and
 * `needs.count` (order, bounds, counts equal rows), `today.get` and `today.summary` desk summaries,
 * and the binding Jobs tests: no job row can reach Due, This week, Needs you, any count or a
 * notification plan.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const sources = (
  import.meta as unknown as {
    glob: (pattern: string, opts: { query: string; import: string; eager: true }) => Record<string, string>;
  }
).glob("./*.ts", { query: "?raw", import: "default", eager: true });

const coreSources = (
  import.meta as unknown as {
    glob: (pattern: string, opts: { query: string; import: string; eager: true }) => Record<string, string>;
  }
).glob("../packages/core/src/desks.ts", { query: "?raw", import: "default", eager: true });

const TEST_CODE = "parley_b6_desks_setup_code_000001";
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
// Wednesday 9 December 2026, 10:00 in New York (EST).
const WED_10AM = "2026-12-09T15:00:00.000Z";

type T = ReturnType<typeof convexTest>;
type Body = { code?: string; error?: string; post_id?: string; plan?: string; [k: string]: unknown };

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function rest(t: T, token: string, path: string, body: unknown) {
  const res = await t.fetch(path, { method: "POST", headers: bearer(token), body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Body };
}

async function postDesk(t: T, token: string, desk: string, payload: Record<string, unknown>) {
  return await rest(t, token, `/v1/desks/${desk}`, payload);
}

async function mcpCall(t: T, token: string, name: string, args: Record<string, unknown>) {
  const res = await t.fetch("/mcp", {
    method: "POST",
    headers: bearer(token),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const json = (await res.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  return { isError: json.result.isError, body: JSON.parse(json.result.content[0]!.text) as Body };
}

let seq = 0;
async function ownerSay(t: T, session: string, text: string, roomId?: Id<"rooms">) {
  seq += 1;
  return await t.mutation(api.messages.send, {
    sessionToken: session,
    ...(roomId ? { roomId } : {}),
    text,
    clientId: `b6-owner-${seq}`,
  });
}

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "B6 Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const session = paired.sessionToken;
  const mk = async (participant: "instinct" | "muse" | "duet" | "dots", scopes?: Array<"chat:read" | "chat:post" | "today:write">) =>
    (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant, ...(scopes ? { scopes } : {}) })).token;
  const main = await t.run(async (ctx) => (await ctx.db.query("rooms").collect()).find((r) => r.slug === "main"));
  return {
    session,
    instinct: await mk("instinct"),
    muse: await mk("muse"),
    duet: await mk("duet"),
    dots: await mk("dots", ["chat:read", "chat:post", "today:write"]),
    readOnly: await mk("duet", ["chat:read"]),
    mainId: main!._id,
  };
}

const keep = async (t: T, session: string, key: "growth" | "news" | "jobs", keeper: "muse" | "instinct" | "duet" | "dots" | null, roomId?: Id<"rooms">) =>
  await t.mutation(api.desks.setKeeper, { sessionToken: session, key, keeper, ...(roomId ? { roomId } : {}) });

const news = (n = 2) => ({
  items: Array.from({ length: n }, (_, i) => ({ headline: `Headline ${i}`, why: `Why it matters ${i}`, url: `https://news.example.com/story-${i}` })),
});
const jobsPost = (extra: Record<string, unknown>[] = [], sentence = "Nothing new this week.") => ({ sentence, listings: extra });
const listing = (n: number, extra: Record<string, unknown> = {}) => ({
  role: `Engineer ${n}`,
  company: "Acme",
  place: "Remote",
  fit: "Fits your stack.",
  url: `https://acme.example/jobs/${n}`,
  ...extra,
});

async function table<K extends "deskPosts" | "jobListings" | "dueItems" | "messages" | "desks" | "actions" | "questions">(t: T, name: K) {
  return await t.run(async (ctx) => await ctx.db.query(name).collect());
}

async function footprint(t: T) {
  return await t.run(async (ctx) => ({
    messages: (await ctx.db.query("messages").collect()).length,
    mentions: (await ctx.db.query("messageMentions").collect()).length,
    actions: (await ctx.db.query("actions").collect()).length,
    dueItems: (await ctx.db.query("dueItems").collect()).length,
    scheduled: (await ctx.db.system.query("_scheduled_functions").collect()).length,
    postEvents: (await ctx.db.query("rateEvents").collect()).filter((e) => e.bucket === "post").length,
    readEvents: (await ctx.db.query("rateEvents").collect()).filter((e) => e.bucket === "read").length,
  }));
}

describe("B6 desks, Jobs, Needs you", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(WED_10AM));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.ANTHROPIC_API_KEY;
    seq = 0;
    // The server must make zero outbound requests: the spy sits under every test, and it passes
    // through to the real fetch so a stray call would also be visible as a failure.
    fetchSpy = vi.spyOn(globalThis, "fetch");
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  describe("keeper assignment (owner setter)", () => {
    it("sets, shows and clears a keeper; the room defaults to Main", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await setup(t);
      const set = await keep(t, session, "news", "muse");
      expect(set).toEqual({ key: "news", keeper: "muse", roomId: mainId });
      const list = await t.query(api.desks.list, { sessionToken: session });
      expect(list.map((d) => [d.key, d.keeper])).toEqual([["growth", null], ["news", "muse"], ["jobs", null]]);
      await keep(t, session, "news", null);
      expect((await t.query(api.desks.list, { sessionToken: session })).find((d) => d.key === "news")?.keeper).toBeNull();
    });

    it("the keeper must be a member of the desk's room, and a connecting agent", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      const health = await t.mutation(api.rooms.create, { sessionToken: session, name: "Health", members: ["duet"] });
      await expect(keep(t, session, "growth", "muse", health.id)).rejects.toThrow(/not a member/);
      await expect(keep(t, session, "growth", "dots")).rejects.toThrow(/Ping or paste/);
      expect((await keep(t, session, "growth", "duet", health.id)).roomId).toBe(health.id);
      await t.mutation(api.rooms.archive, { sessionToken: session, roomId: health.id });
      await expect(keep(t, session, "growth", "duet", health.id)).rejects.toThrow(/archived/);
    });

    it("needs the owner's session", async () => {
      const t = convexTest(schema, modules);
      await setup(t);
      await expect(t.mutation(api.desks.setKeeper, { sessionToken: "x".repeat(32), key: "news", keeper: "muse" })).rejects.toThrow();
      await expect(t.query(api.needs.list, { sessionToken: "x".repeat(32) })).rejects.toThrow();
      await expect(t.query(api.needs.count, { sessionToken: "x".repeat(32) })).rejects.toThrow();
    });
  });

  describe("post_desk: only the keeper", () => {
    it("the keeper posts over REST; anyone else, and a desk with no keeper, is refused with nothing stored", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, duet } = await setup(t);
      const none = await postDesk(t, muse, "news", news());
      expect(none.status).toBe(403);
      expect(none.body.code).toBe("NOT_DESK_KEEPER");
      await keep(t, session, "news", "muse");
      const other = await postDesk(t, duet, "news", news());
      expect(other.status).toBe(403);
      expect(other.body.code).toBe("NOT_DESK_KEEPER");
      expect(await table(t, "deskPosts")).toHaveLength(0);
      const ok = await postDesk(t, muse, "news", news(3));
      expect(ok.status).toBe(201);
      expect(typeof ok.body.post_id).toBe("string");
      expect(ok.body.desk).toBe("news");
      const stored = await table(t, "deskPosts");
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ desk: "news", author: "muse" });
      // Keeping News does not make Muse the keeper of Growth.
      expect((await postDesk(t, muse, "growth", { lead: "x" })).body.code).toBe("NOT_DESK_KEEPER");
    });

    it("the MCP twin lists post_desk and gives the same results", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, duet } = await setup(t);
      const list = await t.fetch("/mcp", { method: "POST", headers: bearer(muse), body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
      const tools = ((await list.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((x) => x.name);
      expect(tools).toContain("post_desk");
      await keep(t, session, "growth", "muse");
      const ok = await mcpCall(t, muse, "post_desk", { desk: "growth", lead: "Week 6 of 12.", meter: { done: 3, total: 4, label: "3 of 4 runs" }, note: "Easy week." });
      expect(ok.isError).toBe(false);
      expect(typeof ok.body.post_id).toBe("string");
      const notKeeper = await mcpCall(t, duet, "post_desk", { desk: "growth", lead: "x" });
      expect(notKeeper.isError).toBe(true);
      expect(notKeeper.body.code).toBe("NOT_DESK_KEEPER");
      const bad = await mcpCall(t, muse, "post_desk", { desk: "growth", lead: "x", surprise: true });
      expect(bad.isError).toBe(true);
      expect(bad.body.code).toBe("VALIDATION_ERROR");
      const noDesk = await mcpCall(t, muse, "post_desk", { lead: "x" });
      expect(noDesk.body.code).toBe("VALIDATION_ERROR");
      expect(await table(t, "deskPosts")).toHaveLength(1);
    });

    it("a read-only token, an unknown desk and a body that names another desk are refused", async () => {
      const t = convexTest(schema, modules);
      const { session, readOnly, muse } = await setup(t);
      await keep(t, session, "news", "duet");
      const ro = await postDesk(t, readOnly, "news", news());
      expect(ro.status).toBe(403);
      expect(ro.body.code).toBe("FORBIDDEN");
      await keep(t, session, "news", "muse");
      expect((await postDesk(t, muse, "sports", news())).status).toBe(404);
      const mismatch = await postDesk(t, muse, "news", { desk: "jobs", ...news() });
      expect(mismatch.status).toBe(422);
      expect(mismatch.body.code).toBe("VALIDATION_ERROR");
      expect(await table(t, "deskPosts")).toHaveLength(0);
    });
  });

  describe("post_desk: News and Jobs addresses, and zero outbound requests", () => {
    const bad: Array<[string, string]> = [
      ["http", "http://news.example.com/a"],
      ["credentials", "https://user:pw@news.example.com/a"],
      ["query string", "https://news.example.com/a?utm_source=x"],
      ["fragment", "https://news.example.com/a#top"],
      ["port", "https://news.example.com:8443/a"],
      ["javascript", "javascript:alert(1)"],
      ["ip address", "https://192.168.1.1/a"],
      ["localhost", "https://localhost/a"],
    ];

    it.each(bad)("News refuses %s", async (_name, url) => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      await keep(t, session, "news", "muse");
      const res = await postDesk(t, muse, "news", { items: [{ headline: "H", why: "W", url }] });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("VALIDATION_ERROR");
      expect(String(res.body.error)).toContain("items[0].url");
      expect(await table(t, "deskPosts")).toHaveLength(0);
    });

    it.each(bad)("Jobs refuses %s", async (_name, url) => {
      const t = convexTest(schema, modules);
      const { session, instinct } = await setup(t);
      await keep(t, session, "jobs", "instinct");
      const res = await postDesk(t, instinct, "jobs", jobsPost([listing(1, { url })]));
      expect(res.status).toBe(422);
      expect(String(res.body.error)).toContain("listings[0].url");
      expect(await table(t, "deskPosts")).toHaveLength(0);
      expect(await table(t, "jobListings")).toHaveLength(0);
    });

    it("nothing on the post path can make a request: no fetch, no action, no scheduler in the code it runs", () => {
      const http = sources["./http.ts"] ?? "";
      const route = http.slice(http.indexOf('pathPrefix: "/v1/desks/"'), http.indexOf("function isParleyProdEnv"));
      expect(route.length).toBeGreaterThan(200);
      const gateway = sources["./gateway.ts"] ?? "";
      const handler = gateway.slice(gateway.indexOf("export const postDesk"));
      expect(handler.length).toBeGreaterThan(200);
      const core = coreSources["../packages/core/src/desks.ts"] ?? "";
      expect(core.length).toBeGreaterThan(200);
      for (const [name, text] of [["desks.ts", sources["./desks.ts"] ?? ""], ["postDesk", handler], ["route", route], ["core desks", core]] as const) {
        expect(text, name).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|runAction|scheduler|runAfter|runAt|WebSocket/);
      }
      // `postDesk` is a mutation: Convex refuses `fetch` inside one, so it could not even if it tried.
      expect(handler).toMatch(/^export const postDesk = internalMutation/);
    });

    it("a valid post stores the address as https host and path, and the server opens nothing", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, instinct } = await setup(t);
      await keep(t, session, "news", "muse");
      await keep(t, session, "jobs", "instinct");
      fetchSpy.mockClear();
      const n = await postDesk(t, muse, "news", { items: [{ headline: "H", why: "W", url: "HTTPS://News.Example.com/Story" }] });
      expect(n.status).toBe(201);
      expect(JSON.parse((await table(t, "deskPosts"))[0]!.payload)).toEqual({
        items: [{ headline: "H", why: "W", url: "https://news.example.com/Story" }],
      });
      const j = await postDesk(t, instinct, "jobs", jobsPost([listing(1)]));
      expect(j.status).toBe(201);
      // Refused posts with bad addresses too.
      await postDesk(t, muse, "news", { items: [{ headline: "H", why: "W", url: "http://evil.example/a" }] });
      await mcpCall(t, muse, "post_desk", { desk: "news", items: [{ headline: "H", why: "W", url: "https://news.example.com/b" }] });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("the page never shows an address as anything but its host and stored text", async () => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      await keep(t, session, "news", "muse");
      await postDesk(t, muse, "news", news(5));
      const page = await t.query(api.today.get, { sessionToken: session });
      const newsDesk = page.desks.find((d) => d.key === "news")!;
      expect(newsDesk.summary).toMatchObject({ kind: "news", total: 5 });
      if (newsDesk.summary?.kind === "news") {
        expect(newsDesk.summary.headlines).toHaveLength(3);
        expect(newsDesk.summary.headlines[0]).toMatchObject({ host: "news.example.com" });
      }
    });
  });

  describe("post_desk: room rules and limits (file_items' rules)", () => {
    it("a muted keeper is refused; a member who must be @mentioned is not gated (a desk post is no chat message)", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, mainId } = await setup(t);
      await keep(t, session, "news", "muse");
      await t.mutation(api.roomMembers.set, { sessionToken: session, participant: "muse", replyMode: "mentioned" });
      expect((await postDesk(t, muse, "news", news())).status).toBe(201);
      vi.advanceTimersByTime(MIN);
      await t.mutation(api.roomMembers.set, { sessionToken: session, participant: "muse", replyMode: "muted" });
      const muted = await postDesk(t, muse, "news", news());
      expect(muted.status).toBe(409);
      expect(muted.body.code).toBe("REPLY_MODE_MUTED");
      expect(await table(t, "deskPosts")).toHaveLength(1);
      expect(mainId).toBeTruthy();
    });

    it("refuses when the keeper left the room, the room is archived or paused, or the agent is paused", async () => {
      const t = convexTest(schema, modules);
      const { session, duet } = await setup(t);
      const health = await t.mutation(api.rooms.create, { sessionToken: session, name: "Health", members: ["duet", "muse"] });
      await keep(t, session, "growth", "duet", health.id);
      expect((await postDesk(t, duet, "growth", { lead: "One" })).status).toBe(201);
      vi.advanceTimersByTime(MIN);

      await t.mutation(api.admin.setAgentPaused, { sessionToken: session, participant: "duet", paused: true });
      expect((await postDesk(t, duet, "growth", { lead: "Two" })).body.code).toBe("PARTICIPANT_PAUSED");
      await t.mutation(api.admin.setAgentPaused, { sessionToken: session, participant: "duet", paused: false });

      await t.mutation(api.admin.setRoomPaused, { sessionToken: session, roomId: health.id, paused: true });
      expect((await postDesk(t, duet, "growth", { lead: "Two" })).body.code).toBe("ROOM_PAUSED");
      await t.mutation(api.admin.setRoomPaused, { sessionToken: session, roomId: health.id, paused: false });
      vi.advanceTimersByTime(MIN);

      await t.mutation(api.rooms.update, { sessionToken: session, roomId: health.id, members: ["muse"] });
      const left = await postDesk(t, duet, "growth", { lead: "Three" });
      expect(left.status).toBe(403);
      expect(left.body.code).toBe("FORBIDDEN");
      await t.mutation(api.rooms.update, { sessionToken: session, roomId: health.id, members: ["muse", "duet"] });

      await t.mutation(api.rooms.archive, { sessionToken: session, roomId: health.id });
      expect((await postDesk(t, duet, "growth", { lead: "Four" })).body.code).toBe("ROOM_ARCHIVED");
      expect(await table(t, "deskPosts")).toHaveLength(1);
    });

    it("is a read, not a post: no message, mention, action, to-do, scheduled job or post event, and refusals meter too", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, duet } = await setup(t);
      await keep(t, session, "news", "muse");
      const before = await footprint(t);
      const ok = await postDesk(t, muse, "news", news());
      expect(ok.status).toBe(201);
      const after = await footprint(t);
      expect(after).toEqual({ ...before, readEvents: before.readEvents + 1 });
      await postDesk(t, duet, "news", news());
      await postDesk(t, muse, "news", { items: [] });
      expect((await footprint(t)).readEvents).toBe(before.readEvents + 3);
    });

    it("takes at most 4 posts a New York day per desk, and the next day resets", async () => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      await keep(t, session, "news", "muse");
      for (let i = 0; i < 4; i += 1) {
        expect((await postDesk(t, muse, "news", news(1))).status).toBe(201);
        vi.advanceTimersByTime(MIN);
      }
      const fifth = await postDesk(t, muse, "news", news(1));
      expect(fifth.status).toBe(409);
      expect(fifth.body.code).toBe("DESK_DAILY_LIMIT");
      expect(await table(t, "deskPosts")).toHaveLength(4);
      vi.setSystemTime(new Date("2026-12-10T15:00:00.000Z"));
      expect((await postDesk(t, muse, "news", news(1))).status).toBe(201);
    });

    it("keeps the newest 14 posts per desk", async () => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      await keep(t, session, "news", "muse");
      for (let d = 0; d < 5; d += 1) {
        vi.setSystemTime(new Date(Date.parse(WED_10AM) + d * DAY));
        for (let i = 0; i < 4; i += 1) {
          expect((await postDesk(t, muse, "news", news(1))).status).toBe(201);
          vi.advanceTimersByTime(MIN);
        }
      }
      const rows = await table(t, "deskPosts");
      expect(rows).toHaveLength(14);
      const newest = Math.max(...rows.map((r) => r.createdAt));
      expect(newest).toBeGreaterThan(Date.parse(WED_10AM) + 4 * DAY);
    });
  });

  describe("Growth plan", () => {
    it("sets the plan once; a different one waits for the owner's tap; keep-from-agents and foreign documents read as not found", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, mainId } = await setup(t);
      const health = await t.mutation(api.rooms.create, { sessionToken: session, name: "Health", members: ["muse"] });
      await keep(t, session, "growth", "muse", health.id);
      const mkArt = async (roomId: Id<"rooms">, title: string, extra: Record<string, unknown> = {}) =>
        await t.run(async (ctx) =>
          ctx.db.insert("artifacts", { roomId, author: "owner", title, kind: "markdown", currentVersion: 1, createdAt: Date.now(), updatedAt: Date.now(), ...extra }),
        );
      const planA = await mkArt(health.id, "Plan A");
      const planB = await mkArt(health.id, "Plan B");
      const hidden = await mkArt(health.id, "Private", { ownerOnly: true });
      const foreign = await mkArt(mainId, "Elsewhere");

      for (const id of [hidden, foreign]) {
        const r = await postDesk(t, muse, "growth", { lead: "x", plan_artifact_id: id });
        expect(r.status).toBe(404);
      }
      expect((await postDesk(t, muse, "growth", { lead: "x", plan_artifact_id: "nope" })).status).toBe(404);
      expect(await table(t, "deskPosts")).toHaveLength(0);

      const first = await postDesk(t, muse, "growth", { lead: "Week 1", plan_artifact_id: planA });
      expect(first.body.plan).toBe("set");
      vi.advanceTimersByTime(MIN);
      expect((await postDesk(t, muse, "growth", { lead: "Week 2", plan_artifact_id: planA })).body.plan).toBe("unchanged");
      vi.advanceTimersByTime(MIN);
      const swap = await postDesk(t, muse, "growth", { lead: "Week 3", plan_artifact_id: planB });
      expect(swap.status).toBe(201);
      expect(swap.body.plan).toBe("needs_owner");
      const desk = (await t.query(api.desks.list, { sessionToken: session })).find((d) => d.key === "growth")!;
      expect(desk.planArtifactId).toBe(planA);

      await t.mutation(api.desks.setPlan, { sessionToken: session, artifactId: planB });
      expect((await t.query(api.desks.get, { sessionToken: session, key: "growth" })).plan).toEqual({ id: planB, title: "Plan B" });
      await expect(t.mutation(api.desks.setPlan, { sessionToken: session, artifactId: foreign })).rejects.toThrow(/not in the Growth/);
    });
  });

  describe("Jobs desk storage", () => {
    it("upserts listings by address, never resurrects a dismissed one or un-keeps a kept one, and stores the sentence only in the post", async () => {
      const t = convexTest(schema, modules);
      const { session, instinct } = await setup(t);
      await keep(t, session, "jobs", "instinct");
      const first = await postDesk(t, instinct, "jobs", jobsPost([listing(1), listing(2), listing(3), listing(1)], "Three this week."));
      expect(first.status).toBe(201);
      let rows = await table(t, "jobListings");
      expect(rows).toHaveLength(3);
      expect(rows.every((r) => r.state === "new")).toBe(true);
      expect(JSON.parse((await table(t, "deskPosts"))[0]!.payload)).toEqual({ sentence: "Three this week." });

      const byRole = (n: number) => rows.find((r) => r.role === `Engineer ${n}`)!;
      await t.mutation(api.desks.setListingState, { sessionToken: session, listingId: byRole(1)._id, state: "kept" });
      await t.mutation(api.desks.setListingState, { sessionToken: session, listingId: byRole(2)._id, state: "dismissed" });
      await expect(
        t.mutation(api.desks.setListingState, { sessionToken: session, listingId: byRole(2)._id, state: "kept" }),
      ).rejects.toThrow(/stays dismissed/);
      const unchanged = byRole(3).updatedAt;

      vi.advanceTimersByTime(MIN);
      const again = await postDesk(t, instinct, "jobs", jobsPost([listing(1, { fit: "Better fit now." }), listing(2), listing(3)], "Still three."));
      expect(again.status).toBe(201);
      rows = await table(t, "jobListings");
      expect(rows).toHaveLength(3);
      expect(byRole(1)).toMatchObject({ state: "kept", fit: "Better fit now." });
      expect(byRole(2).state).toBe("dismissed");
      expect(byRole(3)).toMatchObject({ state: "new", updatedAt: unchanged });

      const page = await t.query(api.desks.get, { sessionToken: session, key: "jobs" });
      expect(page.jobs?.new.map((l) => l.role)).toEqual(["Engineer 3"]);
      expect(page.jobs?.kept.map((l) => l.role)).toEqual(["Engineer 1"]);
      expect(page.jobs?.kept[0]).toMatchObject({ host: "acme.example", url: "https://acme.example/jobs/1" });
      expect(Object.keys(page.jobs ?? {}).sort()).toEqual(["kept", "new"]);
    });

    it("holds at most 60 listings the owner has not dismissed, refusing the whole post and saving nothing", async () => {
      const t = convexTest(schema, modules);
      const { session, instinct } = await setup(t);
      await keep(t, session, "jobs", "instinct");
      for (let batch = 0; batch < 3; batch += 1) {
        const res = await postDesk(t, instinct, "jobs", jobsPost(Array.from({ length: 20 }, (_, i) => listing(batch * 20 + i))));
        expect(res.status).toBe(201);
        vi.advanceTimersByTime(MIN);
      }
      expect(await table(t, "jobListings")).toHaveLength(60);
      const over = await postDesk(t, instinct, "jobs", jobsPost([listing(100)], "One more."));
      expect(over.status).toBe(409);
      expect(over.body.code).toBe("JOBS_FULL");
      expect(await table(t, "jobListings")).toHaveLength(60);
      expect(await table(t, "deskPosts")).toHaveLength(3);
      // An update to a listing it already has still goes through at the cap.
      expect((await postDesk(t, instinct, "jobs", jobsPost([listing(5, { fit: "New words." })]))).status).toBe(201);
    });
  });

  describe("check_in duties", () => {
    it("lists the desks an agent keeps, when it last posted, and whether today's post is due", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, duet } = await setup(t);
      await keep(t, session, "news", "muse");
      const duties = async (token: string) => {
        const res = await t.fetch("/v1/check-in", { method: "GET", headers: bearer(token) });
        return ((await res.json()) as { duties: Array<{ desk: string; last_post_at: number | null; due: boolean }> }).duties;
      };
      expect(await duties(duet)).toEqual([]);
      expect(await duties(muse)).toEqual([{ desk: "news", last_post_at: null, due: true }]);
      await postDesk(t, muse, "news", news(1));
      const after = await duties(muse);
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ desk: "news", due: false });
      expect(after[0]!.last_post_at).toBeGreaterThan(0);
    });
  });

  describe("needs.list and needs.count", () => {
    async function seedEverything(t: T) {
      const s = await setup(t);
      const { session, mainId, muse, dots } = s;
      await ownerSay(t, session, "Morning everyone");
      const now = Date.now();
      // Oldest first among the middle band: a loose node, a suggestion, a question, a proposal.
      const art = await t.run(async (ctx) =>
        ctx.db.insert("artifacts", { roomId: mainId, author: "owner", title: "Lisbon plan", kind: "markdown", currentVersion: 1, createdAt: now, updatedAt: now }),
      );
      await t.run(async (ctx) => {
        await ctx.db.insert("liveDocs", {
          artifactId: art, roomId: mainId, kind: "map", version: 1,
          nodes: [{ id: "n2", parentId: null, order: 0, text: "Stray", author: "muse", createdV: 1 }],
          unseen: [], loose: [{ nodeId: "n2", reason: "parent removed", version: 1 }], hasLoose: true,
          lastOwnerTouchAt: now, updatedAt: now - 5 * MIN,
        });
        await ctx.db.insert("proposals", {
          artifactId: art, roomId: mainId, author: "duet", baseVersion: 1, kind: "ops", ops: "[]", contentHash: "h",
          status: "open", createdAt: now - 1 * MIN, expiresAt: now + 14 * DAY,
        });
      });
      // A suggested to-do (Dots has today:write), then an open question.
      vi.advanceTimersByTime(MIN);
      await rest(t, dots, "/v1/today/items", { items: [{ text: "Renew the passport", key: "passport" }] });
      vi.advanceTimersByTime(MIN);
      await rest(t, muse, "/v1/questions", { question: "Thursday or Friday?", options: ["Thursday", "Friday"], idempotency_key: "q1" });
      // Pending actions: a ping (asks.create) and a connection call.
      await t.mutation(api.asks.create, { sessionToken: session, question: "Anyone free?", targets: ["duet"] });
      const callPayload = JSON.stringify({ connectorId: "c1", connectorName: "Google Calendar", tool: "create_event", args: { title: "Lunch" } });
      await t.run(async (ctx) =>
        ctx.db.insert("actions", {
          roomId: mainId, type: "mcp_tool_call", payload: callPayload, proposedBy: "duet", status: "pending",
          payloadHash: "hash-1", expiresAt: Date.now() + HOUR, createdAt: Date.now() - 30 * MIN,
        }),
      );
      // Flags: Instinct came once, long ago; Duet was turned away 3 times in a row.
      await t.run(async (ctx) => {
        await ctx.db.insert("agentState", { participant: "instinct", refusalStreak: 0, readGapsMs: [HOUR], lastReadAt: Date.now() - 10 * HOUR, updatedAt: Date.now() });
        await ctx.db.insert("agentState", {
          participant: "duet", refusalStreak: 3, lastRefusalCode: "COOLDOWN_ACTIVE", lastRefusalAt: Date.now() - 2 * MIN,
          readGapsMs: [HOUR], lastReadAt: Date.now() - 5 * MIN, updatedAt: Date.now(),
        });
      });
      return s;
    }

    it("is empty and zero on a fresh install (no flag for an agent that never came)", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      expect(await t.query(api.needs.list, { sessionToken: session })).toEqual([]);
      expect(await t.query(api.needs.count, { sessionToken: session })).toEqual({ count: 0 });
    });

    it("connection approvals come first, then other approvals, then the rest oldest first, then flags last", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await seedEverything(t);
      const rows = await t.query(api.needs.list, { sessionToken: session });
      expect(rows.map((r) => r.kind)).toEqual([
        "connection_call",
        "action",
        "loose",
        "proposal",
        "suggestion",
        "question",
        "flag",
        "flag",
      ]);
      // The middle band is oldest first.
      const middle = rows.filter((r) => ["loose", "proposal", "suggestion", "question"].includes(r.kind));
      expect(middle.map((r) => r.createdAt)).toEqual([...middle.map((r) => r.createdAt)].sort((a, b) => a - b));
      expect(rows[0]).toMatchObject({
        sentence: "Duet wants to run create_event on Google Calendar.",
        agent: "duet",
        roomId: mainId,
        target: { type: "action", payloadHash: "hash-1" },
      });
      const args = (rows[0]!.target as { argsDisplay: string | null }).argsDisplay;
      expect(JSON.parse(args ?? "null")).toMatchObject({ tool: "create_event", args: { title: "Lunch" } });
      expect(rows[1]).toMatchObject({ kind: "action", sentence: "You want to ping Duet." });
      expect(rows.find((r) => r.kind === "question")).toMatchObject({
        sentence: "Muse asks: Thursday or Friday?",
        target: { type: "question", options: ["Thursday", "Friday"], allowText: false },
      });
      expect(rows.find((r) => r.kind === "suggestion")).toMatchObject({ sentence: "Dots suggests a to-do: Renew the passport", agent: "dots" });
      expect(rows.find((r) => r.kind === "proposal")?.sentence).toBe("Duet suggests changes to Lisbon plan.");
      expect(rows.find((r) => r.kind === "loose")?.sentence).toBe("1 loose thought on Lisbon plan.");
      expect(rows.filter((r) => r.kind === "flag").map((r) => r.sentence).sort()).toEqual([
        "Duet was turned away 3 times in a row.",
        "Instinct hasn't checked in lately.",
      ]);
      // Every row carries the same keys.
      for (const r of rows) expect(Object.keys(r).sort()).toEqual(["agent", "createdAt", "kind", "roomId", "sentence", "target"]);
    });

    it("the counts match the rows: needs.count, today.get and today.summary all agree", async () => {
      const t = convexTest(schema, modules);
      const { session } = await seedEverything(t);
      const rows = await t.query(api.needs.list, { sessionToken: session });
      expect(rows.length).toBe(8);
      expect(await t.query(api.needs.count, { sessionToken: session })).toEqual({ count: rows.length });
      const page = await t.query(api.today.get, { sessionToken: session });
      expect(page.needs.count).toBe(rows.length);
      // MAC13: the approvals among the same rows ride along (pending actions and connection calls, not the owner's own).
      const approvalIds = rows.flatMap((r) =>
        (r.kind === "action" || r.kind === "connection_call") && r.agent !== "owner" ? [(r.target as { actionId: string }).actionId] : [],
      );
      expect(approvalIds.length).toBeGreaterThan(0);
      expect(page.needs.approvals!.map((a) => a.id).sort()).toEqual(approvalIds.sort());
      expect((await t.query(api.today.summary, { sessionToken: session })).needs).toEqual({ count: rows.length });
      // Resolving one changes all three together.
      const q = rows.find((r) => r.kind === "question")!.target as { questionId: string };
      await t.run(async (ctx) => ctx.db.patch("questions", q.questionId as Id<"questions">, { status: "withdrawn" }));
      expect(await t.query(api.needs.count, { sessionToken: session })).toEqual({ count: 7 });
      expect((await t.query(api.today.get, { sessionToken: session })).needs.count).toBe(7);
      expect((await t.query(api.needs.list, { sessionToken: session })).length).toBe(7);
    });

    it("leaves out expired actions and questions, archived rooms, paused and Ping agents' flags, and open requests", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId, muse } = await setup(t);
      const side = await t.mutation(api.rooms.create, { sessionToken: session, name: "Trips", members: ["duet", "muse"] });
      await ownerSay(t, session, "hello");
      await ownerSay(t, session, "hello trips", side.id);
      const now = Date.now();
      await t.run(async (ctx) => {
        await ctx.db.insert("actions", { roomId: mainId, type: "ping_agent", payload: JSON.stringify({ target: "duet" }), proposedBy: "host", status: "pending", expiresAt: now - 1, createdAt: now - HOUR });
        await ctx.db.insert("actions", { roomId: side.id, type: "ping_agent", payload: JSON.stringify({ target: "duet" }), proposedBy: "host", status: "pending", expiresAt: now + HOUR, createdAt: now });
        await ctx.db.insert("requests", { roomId: mainId, target: "muse", kind: "expand", status: "open", createdAt: now, expiresAt: now + HOUR });
        // Dots is reached by Ping; Duet is paused: neither is flagged however stale.
        await ctx.db.insert("agentState", { participant: "dots", refusalStreak: 5, readGapsMs: [], lastReadAt: now - 40 * HOUR, updatedAt: now });
        await ctx.db.insert("agentState", { participant: "duet", refusalStreak: 5, readGapsMs: [], lastReadAt: now - 40 * HOUR, updatedAt: now });
      });
      await t.mutation(api.admin.setAgentPaused, { sessionToken: session, participant: "duet", paused: true });
      const q = await rest(t, muse, "/v1/questions", { question: "Soon gone?", options: ["Yes", "No"], idempotency_key: "q-exp" });
      expect(q.status).toBe(201);
      expect((await t.query(api.needs.count, { sessionToken: session })).count).toBe(2); // the side-room ping and the question
      await t.mutation(api.rooms.archive, { sessionToken: session, roomId: side.id });
      expect((await t.query(api.needs.count, { sessionToken: session })).count).toBe(1);
      vi.advanceTimersByTime(73 * HOUR);
      expect(await t.query(api.needs.list, { sessionToken: session })).toEqual([]);
    });

    it("serves a payload hash for an older row that never stored one, the same one admin.listPendingActions serves", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await setup(t);
      const payload = JSON.stringify({ connectorId: "c1", connectorName: "Mail", tool: "send", args: { to: "a" } });
      const id = await t.run(async (ctx) =>
        ctx.db.insert("actions", { roomId: mainId, type: "mcp_tool_call", payload, proposedBy: "duet", status: "pending", expiresAt: Date.now() + HOUR, createdAt: Date.now() }),
      );
      const [row] = await t.query(api.needs.list, { sessionToken: session });
      const admin = (await t.query(api.admin.listPendingActions, { sessionToken: session, status: "pending" })).find((a) => a.id === id)!;
      expect(row!.target).toMatchObject({ type: "action", actionId: id });
      expect((row!.target as { payloadHash: string }).payloadHash).toMatch(/^[0-9a-f]{64}$/);
      expect((row!.target as { payloadHash: string }).payloadHash).toBe(admin.payloadHash);
    });

    it("reads at most 50 per source", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await setup(t);
      const now = Date.now();
      await t.run(async (ctx) => {
        for (let i = 0; i < 70; i += 1) {
          await ctx.db.insert("actions", { roomId: mainId, type: "ping_agent", payload: JSON.stringify({ target: "duet" }), proposedBy: "host", status: "pending", expiresAt: now + HOUR, createdAt: now - i });
        }
      });
      const rows = await t.query(api.needs.list, { sessionToken: session });
      expect(rows).toHaveLength(50);
      expect((await t.query(api.needs.count, { sessionToken: session })).count).toBe(50);
    });
  });

  describe("today.get and today.summary desk summaries", () => {
    it("shows each desk's keeper, room and latest post; Jobs last, as one sentence", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, instinct, duet, mainId } = await setup(t);
      await keep(t, session, "growth", "duet");
      await keep(t, session, "news", "muse");
      await keep(t, session, "jobs", "instinct");
      await postDesk(t, duet, "growth", { lead: "Week 6 of 12.", meter: { done: 3, total: 4, label: "3 of 4 runs" }, note: "Easy week." });
      await postDesk(t, muse, "news", news(5));
      await postDesk(t, instinct, "jobs", jobsPost([listing(1), listing(2)], "Two kept. None closes before Friday."));
      const page = await t.query(api.today.get, { sessionToken: session });
      expect(page.desks.map((d) => d.key)).toEqual(["growth", "news", "jobs"]);
      expect(page.desks.map((d) => d.keeper)).toEqual(["duet", "muse", "instinct"]);
      expect(page.desks.every((d) => d.roomId === mainId)).toBe(true);
      expect(page.desks[0]!.summary).toEqual({
        kind: "growth", lead: "Week 6 of 12.", meter: { done: 3, total: 4, label: "3 of 4 runs" }, note: "Easy week.", planArtifactId: null,
      });
      expect(page.desks[1]!.summary).toMatchObject({ kind: "news", total: 5 });
      expect(page.desks[2]!.summary).toEqual({ kind: "jobs", sentence: "Two kept. None closes before Friday." });
      // Nothing of the listings: not in the stored payload, not anywhere in the page.
      expect(JSON.stringify(page)).not.toMatch(/acme|Engineer/);

      const summary = await t.query(api.today.summary, { sessionToken: session });
      expect(summary.desks.map((d) => [d.key, d.keeper, d.postedAt !== null])).toEqual([
        ["growth", "duet", true], ["news", "muse", true], ["jobs", "instinct", true],
      ]);
      expect(JSON.stringify(summary)).not.toMatch(/acme|Engineer|Two kept/);
    });
  });

  describe("Jobs never count, never wait on the owner, never notify (binding)", () => {
    it("a Jobs post that closes today changes nothing on Today except Jobs' own sentence", async () => {
      const t = convexTest(schema, modules);
      const { session, instinct, dots } = await setup(t);
      await keep(t, session, "jobs", "instinct");
      // Real content on the page, so a leak would show against something.
      await t.mutation(api.dueItems.add, { sessionToken: session, text: "Call the landlord" });
      await t.mutation(api.dueItems.add, { sessionToken: session, text: "Dentist", kind: "event", day: "2026-12-11" });
      await rest(t, dots, "/v1/today/items", { items: [{ text: "Suggested thing", key: "s1" }] });

      const snap = async () => {
        const page = await t.query(api.today.get, { sessionToken: session });
        const summary = await t.query(api.today.summary, { sessionToken: session });
        return {
          due: page.due, dueOpenCount: page.dueOpenCount, week: page.week, weekCount: page.weekCount,
          suggested: page.suggested, needs: page.needs, summaryDue: summary.due, summaryWeek: summary.weekCount,
          summaryNeeds: summary.needs, list: await t.query(api.needs.list, { sessionToken: session }),
          count: await t.query(api.needs.count, { sessionToken: session }),
        };
      };
      const before = await snap();
      const foot = await footprint(t);
      expect(before.count.count).toBe(1);

      fetchSpy.mockClear();
      const res = await postDesk(
        t, instinct, "jobs",
        jobsPost([listing(1, { closes_day: "2026-12-09" }), listing(2, { closes_day: "2026-12-10" }), listing(3, { closes_day: "2026-12-11" })], "Three open. One closes today."),
      );
      expect(res.status).toBe(201);
      expect(fetchSpy).not.toHaveBeenCalled();

      expect(await snap()).toEqual(before);
      const after = await footprint(t);
      // No to-do, no message, no mention, no action, no scheduled function (so no notification
      // plan), no post event; the only metered thing is the one read.
      expect(after).toEqual({ ...foot, readEvents: foot.readEvents + 1 });
      const items = await table(t, "dueItems");
      expect(items.some((i) => /Engineer|Acme|jobs/i.test(i.text))).toBe(false);
      expect(items.every((i) => i.alertAt === undefined)).toBe(true);

      // Only the Jobs sentence moved.
      const page = await t.query(api.today.get, { sessionToken: session });
      expect(page.desks.at(-1)).toMatchObject({ key: "jobs", summary: { kind: "jobs", sentence: "Three open. One closes today." } });
    });

    it("job rows written straight to the table (new, kept) never reach Due, This week, Needs you or any count", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      const now = Date.now();
      await t.run(async (ctx) => {
        for (const [i, state] of (["new", "kept", "new"] as const).entries()) {
          await ctx.db.insert("jobListings", {
            urlHash: `h${i}`, url: `https://acme.example/jobs/${i}`, role: `Engineer ${i}`, company: "Acme", state,
            closesDay: "2026-12-09", postedBy: "instinct", firstSeenAt: now, updatedAt: now,
          });
        }
      });
      const page = await t.query(api.today.get, { sessionToken: session });
      expect(page.due).toEqual([]);
      expect(page.week).toEqual([]);
      expect(page.dueOpenCount).toBe(0);
      expect(page.weekCount).toBe(0);
      expect(page.suggested).toEqual([]);
      expect(page.needs.count).toBe(0);
      expect(JSON.stringify(page)).not.toMatch(/Engineer|acme/i);
      const summary = await t.query(api.today.summary, { sessionToken: session });
      expect(summary).toMatchObject({ due: { open: 0, done: 0 }, weekCount: 0, suggestedCount: 0, needs: { count: 0 } });
      expect(JSON.stringify(summary)).not.toMatch(/Engineer|acme/i);
      expect(await t.query(api.needs.list, { sessionToken: session })).toEqual([]);
      expect(await t.query(api.needs.count, { sessionToken: session })).toEqual({ count: 0 });
      expect((await table(t, "dueItems")).length).toBe(0);
    });

    it("no module that feeds Due, This week, Needs you or a count reads jobListings", () => {
      const read = (name: string) => sources[`./${name}.ts`] ?? "";
      for (const name of ["today", "needs", "dueItems"]) {
        const text = read(name);
        expect(text.length, name).toBeGreaterThan(100);
        expect(text, `${name}.ts must not query jobListings`).not.toMatch(/["']jobListings["']/);
      }
      // The only readers of the table.
      const readers = Object.entries(sources)
        .filter(([file, text]) => /["']jobListings["']/.test(text) && !file.endsWith(".test.ts"))
        .map(([file]) => file)
        .sort();
      expect(readers).toEqual(["./desks.ts"]);
    });

    it("a Jobs post plans no alert: the Jobs desk file and the post path never touch the due-item alert fields", () => {
      const desks = sources["./desks.ts"] ?? "";
      expect(desks).not.toMatch(/alertAt|alertHeld|planAlert|scheduler|dueItems/);
    });
  });
});
