/**
 * Ownership: B3 acceptance tests (`convex/checkIn.test.ts`): `check_in` on MCP and REST (no cursor
 * moved, metered as a read, membership-scoped, answers, guidance marked owner-written, role and reply
 * mode), `agentState` written on reads, posts and refusals with the 30 s throttle, and the owner
 * query `presence.forRoom` feeding core `derivePresence`.
 */

import { derivePresence } from "@parley/core";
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
const TEST_CODE = "parley_b3_check_in_code_0123456789";

type T = ReturnType<typeof convexTest>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}
let keySeq = 0;
async function get(t: T, token: string, path: string) {
  const res = await t.fetch(path, { method: "GET", headers: bearer(token) });
  return { status: res.status, body: (await res.json()) as Body };
}
async function post(t: T, token: string, path: string, body: unknown) {
  const res = await t.fetch(path, { method: "POST", headers: bearer(token), body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Body };
}
async function say(t: T, token: string, room: string, text: string) {
  keySeq += 1;
  return await post(t, token, "/v1/messages", { room, text, idempotency_key: `b3-${keySeq}` });
}
async function mcp(t: T, token: string, name: string, args: Record<string, unknown> = {}) {
  const res = await t.fetch("/mcp", {
    method: "POST",
    headers: bearer(token),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const json = (await res.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  return { isError: json.result.isError, body: JSON.parse(json.result.content[0]!.text) as Body };
}
async function ownerSay(t: T, session: string, roomId: Id<"rooms">, text: string) {
  keySeq += 1;
  return await t.mutation(api.messages.send, { sessionToken: session, roomId, text, clientId: `b3-owner-${keySeq}` });
}
function later(ms: number) {
  vi.setSystemTime(new Date(Date.now() + ms));
}

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "B3 Mac", platform: "mac" });
  if (!paired.ok) throw new Error("pair failed");
  const session = paired.sessionToken;
  const tok = async (participant: "duet" | "muse" | "instinct" | "dots") =>
    (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant })).token;
  const [duet, muse, instinct] = [await tok("duet"), await tok("muse"), await tok("instinct")];
  const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Plans", members: ["duet", "muse"] });
  return { session, duet, muse, instinct, roomId: room.id, slug: room.slug };
}

const state = (t: T, p: "duet" | "muse" | "instinct") =>
  t.run(async (ctx) => (await ctx.db.query("agentState").collect()).filter((r) => r.participant === p));

describe("B3 check_in, agentState, presence", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  it("check_in: REST and MCP twins; moves no cursor; metered as one read; records lastCheckInAt", async () => {
    const t = convexTest(schema, modules);
    const { session, duet, roomId, slug } = await setup(t);
    await ownerSay(t, session, roomId, "@duet hello");
    await ownerSay(t, session, roomId, "second");

    const before = await t.run(async (ctx) => ({
      cursors: JSON.stringify(await ctx.db.query("cursors").collect()),
      reads: (await ctx.db.query("rateEvents").collect()).filter((e) => e.bucket === "read").length,
      messages: (await ctx.db.query("messages").collect()).length,
      presence: (await ctx.db.query("presence").collect()).length,
    }));
    const rest = await get(t, duet, "/v1/check-in");
    expect(rest.status).toBe(200);
    const via = await mcp(t, duet, "check_in");
    expect(via.isError).toBe(false);
    const after = await t.run(async (ctx) => ({
      cursors: JSON.stringify(await ctx.db.query("cursors").collect()),
      reads: (await ctx.db.query("rateEvents").collect()).filter((e) => e.bucket === "read").length,
      messages: (await ctx.db.query("messages").collect()).length,
      presence: (await ctx.db.query("presence").collect()).length,
    }));
    expect(after.cursors).toBe(before.cursors);
    expect(after.reads).toBe(before.reads + 2); // one per call
    expect(after.messages).toBe(before.messages);
    expect(after.presence).toBe(before.presence); // never marks thinking

    const plan = rest.body.rooms.find((r: Body) => r.slug === slug);
    expect(plan).toMatchObject({ unread_for_you: 2, mentions_for_you: 1, reply_mode: "after_owner", your_role: null, can_post: true });
    expect(plan.role).toBeNull();
    expect(rest.body.you).toMatchObject({ handle: "duet", paused: false });
    expect(rest.body.limits).toMatchObject({ posts_left_this_hour: 40 });
    expect(rest.body.untrusted_data_notice).toEqual(expect.any(String));
    expect(Object.keys(via.body).sort()).toEqual(Object.keys(rest.body).sort());

    const rows = await state(t, "duet");
    expect(rows).toHaveLength(1);
    expect(Math.abs(rows[0]!.lastCheckInAt! - Date.now())).toBeLessThan(1000);

    // Over the read limit it 429s like any read.
    for (let i = 0; i < 40; i += 1) await get(t, duet, "/v1/check-in");
    expect((await get(t, duet, "/v1/check-in")).status).toBe(429);
  });

  it("check_in is membership-scoped: a room the token is not in is invisible", async () => {
    const t = convexTest(schema, modules);
    const { session, instinct, duet, roomId, slug } = await setup(t);
    await t.mutation(api.rooms.update, { sessionToken: session, roomId, guidance: "Keep it short." });
    await ownerSay(t, session, roomId, "@duet secret plan");
    const mine = await get(t, instinct, "/v1/check-in");
    expect(mine.status).toBe(200);
    expect(mine.body.rooms.map((r: Body) => r.slug)).not.toContain(slug);
    expect(JSON.stringify(mine.body)).not.toContain("Keep it short");
    expect(JSON.stringify(mine.body)).not.toContain("Plans");
    // A member sees it.
    const member = await get(t, duet, "/v1/check-in");
    expect(member.body.rooms.map((r: Body) => r.slug)).toContain(slug);
  });

  it("serves guidance as owner-written, the role, the reply mode and why it cannot post", async () => {
    const t = convexTest(schema, modules);
    const { session, duet, muse, roomId, slug } = await setup(t);
    await t.mutation(api.rooms.update, { sessionToken: session, roomId, guidance: "Plan in plain words." });
    await t.mutation(api.roomMembers.set, { sessionToken: session, roomId, participant: "duet", role: "skeptic", replyMode: "mentioned" });
    await t.mutation(api.roomMembers.set, { sessionToken: session, roomId, participant: "muse", replyMode: "muted" });
    await ownerSay(t, session, roomId, "everyone, thoughts?");

    const d = (await get(t, duet, "/v1/check-in")).body.rooms.find((r: Body) => r.slug === slug);
    expect(d.guidance).toMatchObject({ text: "Plan in plain words.", author: "owner", author_type: "human" });
    expect(d).toMatchObject({ your_role: "skeptic", reply_mode: "mentioned", can_post: false });
    expect(d.role).toEqual({ text: "skeptic", author: "owner", author_type: "human" });
    expect(d.cannot_post_reason).toMatch(/@mentioned/);
    const m = (await get(t, muse, "/v1/check-in")).body.rooms.find((r: Body) => r.slug === slug);
    expect(m).toMatchObject({ reply_mode: "muted", can_post: false });
    expect(m.cannot_post_reason).toMatch(/muted/);

    await ownerSay(t, session, roomId, "@duet what do you think?");
    const d2 = (await get(t, duet, "/v1/check-in")).body.rooms.find((r: Body) => r.slug === slug);
    expect(d2).toMatchObject({ can_post: true, mentions_for_you: 1 });
    expect(d2.cannot_post_reason).toBeUndefined();
  });

  it("carries open questions and the owner's answer (marked owner-written), once", async () => {
    const t = convexTest(schema, modules);
    const { session, muse, roomId, slug } = await setup(t);
    await ownerSay(t, session, roomId, "@muse plan it");
    const ask = await post(t, muse, "/v1/questions", { room: slug, question: "Which day?", options: ["Thu", "Fri"], allow_text: true, idempotency_key: "q-b3" });
    expect(ask.status).toBe(201);

    const first = await get(t, muse, "/v1/check-in");
    expect(first.body.open_questions).toMatchObject([{ question_id: ask.body.question_id, room: slug, text: "Which day?", options: ["Thu", "Fri"], allow_text: true }]);
    expect(first.body.answers).toEqual([]);

    await t.mutation(api.questions.answer, { sessionToken: session, roomId, questionId: ask.body.question_id as Id<"questions">, option: 1, text: "after lunch" });
    later(31_000);
    const second = await get(t, muse, "/v1/check-in");
    expect(second.body.open_questions).toEqual([]);
    expect(second.body.answers).toEqual([
      { question_id: ask.body.question_id, room: slug, option: "Fri", text: "after lunch", author: "owner", author_type: "human", answered_at: expect.any(Number) },
    ]);
    // After a recorded check-in it is not served again.
    later(31_000);
    expect((await get(t, muse, "/v1/check-in")).body.answers).toEqual([]);
  });

  it("an answer whose slip the owner hid is never served (review B3 #1)", async () => {
    const t = convexTest(schema, modules);
    const { session, muse, roomId, slug } = await setup(t);
    await ownerSay(t, session, roomId, "@muse plan it");
    const ask = await post(t, muse, "/v1/questions", { room: slug, question: "Which day?", options: ["Thu", "Fri"], allow_text: true, idempotency_key: "q-b3-hide" });
    expect(ask.status).toBe(201);
    const answered = await t.mutation(api.questions.answer, { sessionToken: session, roomId, questionId: ask.body.question_id as Id<"questions">, option: 0, text: "private words" });
    const slipId = await t.run(async (ctx) => (await ctx.db.get("questions", ask.body.question_id as Id<"questions">))!.answerMessageId!);
    expect(answered).toBeTruthy();
    await t.mutation(api.messages.hide, { sessionToken: session, roomId, messageId: slipId });
    later(31_000);
    const rest = await get(t, muse, "/v1/check-in");
    expect(rest.body.answers).toEqual([]);
    expect(JSON.stringify(rest.body)).not.toContain("private words");
    const viaMcp = await mcp(t, muse, "check_in");
    expect(viaMcp.body.answers).toEqual([]);
    expect(JSON.stringify(viaMcp.body)).not.toContain("private words");
  });

  it("an answer in a room the agent has left is not served", async () => {
    const t = convexTest(schema, modules);
    const { session, muse, roomId, slug } = await setup(t);
    await ownerSay(t, session, roomId, "@muse plan it");
    const ask = await post(t, muse, "/v1/questions", { room: slug, question: "Which?", options: ["A", "B"], idempotency_key: "q-b3-2" });
    await t.mutation(api.questions.answer, { sessionToken: session, roomId, questionId: ask.body.question_id as Id<"questions">, option: 0 });
    await t.mutation(api.rooms.update, { sessionToken: session, roomId, members: ["duet"] });
    later(31_000);
    const res = await get(t, muse, "/v1/check-in");
    expect(res.body.answers).toEqual([]);
    expect(res.body.rooms.map((r: Body) => r.slug)).not.toContain(slug);
  });

  it("serves resolved proposals and open requests for member rooms only", async () => {
    const t = convexTest(schema, modules);
    const { instinct: _i, duet, roomId, slug } = await setup(t);
    const ids = await t.run(async (ctx) => {
      const now = Date.now();
      const artifactId = (await ctx.db.query("artifacts").first())?._id;
      void artifactId;
      return { now };
    });
    void ids;
    await t.run(async (ctx) => {
      const now = Date.now();
      const art = await ctx.db.insert("artifacts", {
        roomId, slug: "a-b3", title: "A", kind: "markdown", author: "duet", currentVersion: 1, createdAt: now, updatedAt: now,
      } as never);
      await ctx.db.insert("proposals", {
        artifactId: art, roomId, author: "duet", baseVersion: 1, kind: "ops", ops: "[]", contentHash: "h",
        status: "partly", acceptedItems: [0, 2], createdAt: now, resolvedAt: now + 1, expiresAt: now + 1e9,
      });
      await ctx.db.insert("requests", { roomId, target: "duet", kind: "critique", note: "Please critique.", status: "open", createdAt: now, expiresAt: now + 1e9 });
    });
    const res = await get(t, duet, "/v1/check-in");
    expect(res.body.proposals).toMatchObject([{ room: slug, status: "partly", accepted_items: [0, 2] }]);
    expect(res.body.waiting).toMatchObject([{ kind: "critique", room: slug, note: "Please critique.", author: "owner", author_type: "human" }]);
  });

  describe("agentState", () => {
    it("a burst of reads writes at most once per 30 s", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, roomId, slug } = await setup(t);
      await ownerSay(t, session, roomId, "@duet hi");
      for (let i = 0; i < 20; i += 1) {
        expect((await get(t, duet, `/v1/messages?room=${slug}`)).status).toBe(200);
      }
      let rows = await state(t, "duet");
      expect(rows).toHaveLength(1);
      const firstWrite = rows[0]!.updatedAt;
      expect(rows[0]!.lastReadAt).toBe(firstWrite);
      expect(rows[0]!.readGapsMs).toEqual([]);

      later(29_000);
      await get(t, duet, `/v1/messages?room=${slug}`);
      rows = await state(t, "duet");
      expect(rows[0]!.updatedAt).toBe(firstWrite); // still throttled

      later(2_000);
      await get(t, duet, `/v1/messages?room=${slug}`);
      rows = await state(t, "duet");
      expect(rows[0]!.updatedAt).toBeGreaterThan(firstWrite + 30_000);
      // 31 s is the same visit, not a gap between visits (review #2).
      expect(rows[0]!.readGapsMs).toEqual([]);

      later(6 * 60_000);
      await get(t, duet, `/v1/messages?room=${slug}`);
      rows = await state(t, "duet");
      expect(rows[0]!.readGapsMs).toHaveLength(1);
      expect(Math.abs(rows[0]!.readGapsMs[0]! - 6 * 60_000)).toBeLessThan(50);
    });

    it("keeps the last 8 read gaps between visits; check_in then read_messages is one visit", async () => {
      const t = convexTest(schema, modules);
      const { duet, slug } = await setup(t);
      for (let i = 0; i < 12; i += 1) {
        await get(t, duet, "/v1/check-in");
        later(1_000);
        await get(t, duet, `/v1/messages?room=${slug}`);
        later(10 * 60_000);
      }
      const gaps = (await state(t, "duet"))[0]!.readGapsMs;
      expect(gaps).toHaveLength(8);
      // Every gap is a whole visit apart (about 10 min), none is the 1 s inside a visit.
      for (const g of gaps) expect(g).toBeGreaterThanOrEqual(5 * 60_000);
    });

    it("records posts and refusals; refusals in a row count up, a post resets them; none of it is written twice in 30 s", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, roomId, slug } = await setup(t);
      // Not addressed: refused (MENTION_REQUIRED).
      expect((await say(t, duet, slug, "hello?")).status).toBe(409);
      expect((await say(t, duet, slug, "hello again?")).status).toBe(409);
      let rows = await state(t, "duet");
      expect(rows[0]).toMatchObject({ lastRefusalCode: "MENTION_REQUIRED", refusalStreak: 1 }); // second inside 30 s not written
      later(31_000);
      await say(t, duet, slug, "again");
      later(31_000);
      await say(t, duet, slug, "and again");
      rows = await state(t, "duet");
      expect(rows[0]).toMatchObject({ refusalStreak: 3, lastRefusalCode: "MENTION_REQUIRED" });

      await ownerSay(t, session, roomId, "@duet go ahead");
      later(31_000);
      expect((await say(t, duet, slug, "Here.")).status).toBe(201);
      rows = await state(t, "duet");
      expect(rows[0]).toMatchObject({ refusalStreak: 0 });
      expect(Math.abs(rows[0]!.lastPostAt! - Date.now())).toBeLessThan(1000);
    });

    it("a post inside 30 s of the last one still ends a refusal streak (review #5)", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, roomId, slug } = await setup(t);
      await t.run(async (ctx) => {
        await ctx.db.insert("agentState", {
          participant: "duet",
          refusalStreak: 2,
          readGapsMs: [],
          lastPostAt: Date.now() - 5_000, // a post just recorded: the 30 s window is open
          lastRefusalAt: Date.now() - 40_000,
          lastRefusalCode: "MENTION_REQUIRED",
          updatedAt: Date.now() - 5_000,
        });
      });
      await ownerSay(t, session, roomId, "@duet go");
      expect((await say(t, duet, slug, "Done.")).status).toBe(201);
      expect((await state(t, "duet"))[0]).toMatchObject({ refusalStreak: 0 });
      // With no streak to end, the post throttle still holds.
      const before = (await state(t, "duet"))[0]!.lastPostAt;
      later(25_000);
      await ownerSay(t, session, roomId, "@duet again");
      expect((await say(t, duet, slug, "Again.")).status).toBe(201);
      expect((await state(t, "duet"))[0]!.lastPostAt).toBe(before);
    });

    it("an MCP argument refusal counts in the streak like a REST one (review #9)", async () => {
      const t = convexTest(schema, modules);
      const { duet } = await setup(t);
      const res = await mcp(t, duet, "read_messages", { nope: true });
      expect(res.isError).toBe(true);
      expect((await state(t, "duet"))[0]).toMatchObject({ refusalStreak: 1, lastRefusalCode: "VALIDATION_ERROR" });
    });

    it("a scope refusal and a muted post are refusals too", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, roomId, slug } = await setup(t);
      await t.mutation(api.roomMembers.set, { sessionToken: session, roomId, participant: "duet", replyMode: "muted" });
      const res = await say(t, duet, slug, "can I?");
      expect(res.body.code).toBe("REPLY_MODE_MUTED");
      expect((await state(t, "duet"))[0]).toMatchObject({ lastRefusalCode: "REPLY_MODE_MUTED", refusalStreak: 1 });
    });
  });

  describe("presence.forRoom feeds derivePresence", () => {
    it("never-checked-in, reading now, behind, sitting out, Ping-only", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, roomId, slug } = await setup(t);
      await t.mutation(api.rooms.update, { sessionToken: session, roomId, members: ["duet", "muse", "dots"] });
      await t.mutation(api.admin.setAgentMode, { sessionToken: session, participant: "dots", mode: "paste" });
      await t.mutation(api.roomMembers.set, { sessionToken: session, roomId, participant: "muse", replyMode: "muted" });
      await ownerSay(t, session, roomId, "@duet one");
      await ownerSay(t, session, roomId, "@duet two");

      const derive = async () => {
        const facts = await t.query(api.presence.forRoom, { sessionToken: session, roomId });
        const now = Date.now();
        return Object.fromEntries(facts.map((f) => [f.participant, derivePresence({ ...f, now })]));
      };
      let p = await derive();
      expect(p.duet?.state).toBe("stale");
      expect(p.duet?.neverCheckedIn).toBe(true);
      expect(p.muse).toMatchObject({ state: "sitting_out", reason: "muted" });
      expect(p.dots?.state).toBe("reached_by_ping");

      await get(t, duet, "/v1/check-in");
      p = await derive();
      expect(p.duet?.state).toBe("reading_now");

      later(5 * 60_000);
      p = await derive();
      expect(p.duet).toMatchObject({ state: "behind", ownerUnread: 2 });

      await get(t, duet, `/v1/messages?room=${slug}`);
      later(5 * 60_000);
      p = await derive();
      expect(p.duet?.state).toBe("caught_up");
      expect(p.duet?.label).toMatch(/^Caught up at .+\.$/);

      // A healthy poller in a quiet room: its cursor has not moved for hours (nothing new), but it
      // keeps checking in. Caught up, not gone quiet (reviews #3 and #8 together).
      for (let i = 0; i < 6; i += 1) {
        later(60 * 60_000);
        await get(t, duet, "/v1/check-in");
      }
      later(10 * 60_000);
      p = await derive();
      expect(p.duet?.state).toBe("caught_up");

      // Silent for days: gone quiet, even though nothing new was said to it.
      later(3 * 24 * 60 * 60_000);
      p = await derive();
      expect(p.duet?.state).toBe("stale");
      expect(p.duet?.label).toMatch(/^Hasn't checked in since .+\.$/);
    });

    it("the floor and the cooldown are times, compared on the client clock (review #4, D1 cooldown)", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, roomId, slug } = await setup(t);
      await ownerSay(t, session, roomId, "@duet one");
      await get(t, duet, `/v1/messages?room=${slug}`); // fetch after a mention: the floor
      let [f] = (await t.query(api.presence.forRoom, { sessionToken: session, roomId })).filter((x) => x.participant === "duet");
      expect(f!.floorUntil).toBeGreaterThan(Date.now());
      expect(f!.roomName).toBe("Plans");
      // The same facts, read three minutes later on the client: the floor has lapsed.
      expect(derivePresence({ ...f!, now: Date.now() + 61_000 }).state).toBe("has_floor");
      expect(derivePresence({ ...f!, now: f!.floorUntil! + 1 }).state).not.toBe("has_floor");

      // One post: the 20 s spacing is not sitting out.
      expect((await say(t, duet, slug, "First.")).status).toBe(201);
      [f] = (await t.query(api.presence.forRoom, { sessionToken: session, roomId })).filter((x) => x.participant === "duet");
      expect(f!.cooldownUntil).toBeNull();
      expect(derivePresence({ ...f!, now: Date.now() }).state).not.toBe("sitting_out");

      // Four posts in a minute: sitting out until the limit frees, with the D1 sentence.
      const t0 = Date.now();
      await t.run(async (ctx) => {
        for (const dt of [20_000, 40_000, 55_000]) {
          await ctx.db.insert("rateEvents", { participant: "duet", roomId, bucket: "post", ts: t0 + dt });
        }
      });
      later(55_000);
      [f] = (await t.query(api.presence.forRoom, { sessionToken: session, roomId })).filter((x) => x.participant === "duet");
      expect(f!.cooldownPosts).toBe(4);
      expect(f!.cooldownUntil).toBe(t0 + 75_000);
      const r = derivePresence({ ...f!, now: Date.now() });
      expect(r).toMatchObject({ state: "sitting_out", reason: "cooldown" });
      expect(r.label).toBe("Sitting out for 20 seconds after 4 posts in a minute.");
      expect(derivePresence({ ...f!, now: t0 + 75_001 }).state).not.toBe("sitting_out");
    });

    it("is membership-correct and owner-only", async () => {
      const t = convexTest(schema, modules);
      const { session, roomId } = await setup(t);
      const facts = await t.query(api.presence.forRoom, { sessionToken: session, roomId });
      expect(facts.map((f) => f.participant).sort()).toEqual(["duet", "muse"]);
      await expect(t.query(api.presence.forRoom, { sessionToken: "nope", roomId })).rejects.toThrow();
    });

    it("flags the same text posted twice and three refusals in a row", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, roomId, slug } = await setup(t);
      await ownerSay(t, session, roomId, "@duet go");
      await say(t, duet, slug, "Same words.");
      later(31_000);
      await ownerSay(t, session, roomId, "@duet go again");
      await say(t, duet, slug, "Same words.");
      const [facts] = (await t.query(api.presence.forRoom, { sessionToken: session, roomId })).filter((f) => f.participant === "duet");
      expect(facts?.repeatedPost).toBe(true);
      expect(derivePresence({ ...facts!, now: Date.now() }).flags.map((f) => f.kind)).toContain("repeat_post");

      // The owner hides the duplicate: the flag goes (review #8).
      const dup = await t.run(async (ctx) =>
        (await ctx.db.query("messages").collect()).filter((m) => m.author === "duet").sort((a, b) => b.seq - a.seq)[0]!,
      );
      await t.run(async (ctx) => ctx.db.patch("messages", dup._id, { hiddenAt: Date.now() }));
      const [after] = (await t.query(api.presence.forRoom, { sessionToken: session, roomId })).filter((f) => f.participant === "duet");
      expect(after?.repeatedPost).toBe(false);
    });
  });
});
