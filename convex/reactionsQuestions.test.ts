/**
 * Ownership: B4 acceptance tests (`convex/reactionsQuestions.test.ts`): the closed glyph set on the
 * owner and agent paths, agent `react` (REST and MCP), `ask_owner` question cards, owner
 * `questions.answer` unlocking only the asker, 72-hour expiry and
 * idempotency.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const TEST_CODE = "parley_b4_reactions_questions_code_1";
const HOUR = 3_600_000;

type T = ReturnType<typeof convexTest>;
type Body = { code?: string; error?: string; [k: string]: unknown };

async function setupSession(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, {
    setupCode: TEST_CODE,
    deviceName: "B4 Mac",
    platform: "mac",
  });
  if (!paired.ok) throw new Error("Pairing failed");
  return paired.sessionToken;
}

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

let keySeq = 0;
async function rest(t: T, token: string, path: string, body: unknown) {
  const res = await t.fetch(path, { method: "POST", headers: bearer(token), body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Body };
}

async function agentPost(t: T, token: string, text: string, room: string) {
  keySeq += 1;
  return await rest(t, token, "/v1/messages", { room, text, idempotency_key: `b4-post-${keySeq}` });
}

async function react(t: T, token: string, body: Record<string, unknown>) {
  return await rest(t, token, "/v1/reactions", body);
}

async function ask(t: T, token: string, room: string, question: string, options: string[], extra: Record<string, unknown> = {}) {
  keySeq += 1;
  return await rest(t, token, "/v1/questions", {
    room,
    question,
    options,
    idempotency_key: `b4-ask-${keySeq}`,
    ...extra,
  });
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

async function ownerSay(t: T, session: string, roomId: Id<"rooms">, text: string) {
  keySeq += 1;
  return await t.mutation(api.messages.send, { sessionToken: session, roomId, text, clientId: `b4-owner-${keySeq}` });
}

async function setup(t: T, members: Array<"duet" | "muse" | "instinct"> = ["duet", "muse"]) {
  const session = await setupSession(t);
  const duet = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "duet" });
  const muse = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "muse" });
  const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Plans", members });
  return { session, duet: duet.token, muse: muse.token, roomId: room.id, slug: room.slug };
}

async function feed(t: T, session: string, roomId: Id<"rooms">) {
  return await t.query(api.messages.feed, { sessionToken: session, roomId, limit: 100 });
}

async function counts(t: T) {
  return await t.run(async (ctx) => ({
    messages: (await ctx.db.query("messages").collect()).length,
    mentions: (await ctx.db.query("messageMentions").collect()).length,
    presence: JSON.stringify(
      (await ctx.db.query("presence").collect()).map((p) => [p.participant, p.state, p.updatedAt]),
    ),
    actions: (await ctx.db.query("actions").collect()).length,
    scheduled: (await ctx.db.system.query("_scheduled_functions").collect()).length,
    postEvents: (await ctx.db.query("rateEvents").collect()).filter((e) => e.bucket === "post").length,
  }));
}

describe("B4 reactions and questions", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.ANTHROPIC_API_KEY;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  describe("owner toggleReaction: closed glyph set", () => {
    it("toggles a glyph, maps legacy emoji to the set, refuses pass and words, keeps emoji rows readable", async () => {
      const t = convexTest(schema, modules);
      const { session, roomId } = await setup(t);
      const sent = await ownerSay(t, session, roomId, "Lisbon in May?");

      expect((await t.mutation(api.messages.toggleReaction, { sessionToken: session, roomId, messageId: sent.messageId, glyph: "keep" })).added).toBe(true);
      // The installed iPhone build still sends emoji: it maps to the nearest glyph.
      expect((await t.mutation(api.messages.toggleReaction, { sessionToken: session, roomId, messageId: sent.messageId, emoji: "\u{1F44D}" })).added).toBe(true);
      const stored = await t.run(async (ctx) => ctx.db.query("reactions").collect());
      expect(stored.map((r) => [r.emoji, r.glyph]).sort()).toEqual([["keep", "keep"], ["\u{1F44D}", "yes"]]);

      for (const bad of [{ glyph: "pass" as const }, { emoji: "pass" }, { emoji: "hello" }, { emoji: "" }, {}]) {
        await expect(
          t.mutation(api.messages.toggleReaction, { sessionToken: session, roomId, messageId: sent.messageId, ...bad }),
        ).rejects.toMatchObject({ data: { code: "VALIDATION_ERROR" } });
      }

      // An old free-form row (emoji only, no glyph) is still readable and reads as a glyph.
      await t.run(async (ctx) => {
        await ctx.db.insert("reactions", { roomId, messageId: sent.messageId, participant: "duet", emoji: "\u{1F525}", createdAt: Date.now() });
      });
      const msg = (await feed(t, session, roomId)).messages.find((m) => m.id === sent.messageId)!;
      expect(msg.reactions).toEqual(
        expect.arrayContaining([
          { emoji: "keep", count: 1, participants: ["owner"] },
          { emoji: "\u{1F44D}", count: 1, participants: ["owner"] },
          { emoji: "\u{1F525}", count: 1, participants: ["duet"] },
        ]),
      );
      expect(msg.glyphs).toEqual([
        { glyph: "yes", participants: ["owner", "duet"], notes: [] },
        { glyph: "keep", participants: ["owner"], notes: [] },
      ]);

      // Toggling Yes by glyph removes the owner's emoji-stored Yes as well.
      expect((await t.mutation(api.messages.toggleReaction, { sessionToken: session, roomId, messageId: sent.messageId, glyph: "yes" })).added).toBe(false);
      const after = await t.run(async (ctx) => ctx.db.query("reactions").collect());
      expect(after.filter((r) => r.participant === "owner").map((r) => r.glyph)).toEqual(["keep"]);
    });
  });

  describe("agent react", () => {
    it("REST and MCP set glyphs (incl. Pass); keep is refused readably; set, not toggle", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, muse, roomId, slug } = await setup(t);
      const sent = await ownerSay(t, session, roomId, "Lisbon in May?");

      const yes = await react(t, duet, { room: slug, message_id: sent.messageId, glyph: "yes", note: "May works" });
      expect(yes.status).toBe(201);
      expect(yes.body).toMatchObject({ ok: true, deduped: false, glyph: "yes" });
      const again = await react(t, duet, { room: slug, message_id: sent.messageId, glyph: "yes", note: "May works" });
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({ ok: true, deduped: true });

      const pass = await mcpCall(t, muse, "react", { room: slug, message_id: sent.messageId, glyph: "pass" });
      expect(pass.isError).toBe(false);
      expect(pass.body).toMatchObject({ ok: true, glyph: "pass" });

      const keepRest = await react(t, duet, { room: slug, message_id: sent.messageId, glyph: "keep" });
      expect(keepRest.status).toBe(422);
      expect(keepRest.body.code).toBe("GLYPH_OWNER_ONLY");
      expect(keepRest.body.error).toMatch(/owner/);
      const keepMcp = await mcpCall(t, muse, "react", { room: slug, message_id: sent.messageId, glyph: "keep" });
      expect(keepMcp.isError).toBe(true);
      expect(keepMcp.body.code).toBe("GLYPH_OWNER_ONLY");
      const emoji = await react(t, duet, { room: slug, message_id: sent.messageId, glyph: "\u{1F44D}" });
      expect(emoji.status).toBe(422);
      expect(emoji.body.code).toBe("INVALID_GLYPH");

      const rows = await t.run(async (ctx) => ctx.db.query("reactions").collect());
      expect(rows.map((r) => [r.participant, r.glyph, r.emoji, r.note ?? null]).sort()).toEqual([
        ["duet", "yes", "yes", "May works"],
        ["muse", "pass", "pass", null],
      ]);

      const msg = (await feed(t, session, roomId)).messages.find((m) => m.id === sent.messageId)!;
      // Pass draws no capsule: the legacy array (old clients) leaves it out; the glyph view has it.
      expect(msg.reactions).toEqual([{ emoji: "yes", count: 1, participants: ["duet"] }]);
      expect(msg.glyphs).toEqual([
        { glyph: "yes", participants: ["duet"], notes: [{ participant: "duet", note: "May works" }] },
        { glyph: "pass", participants: ["muse"], notes: [] },
      ]);
    });

    it("at most 2 glyphs per agent per message and 30 per hour", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, roomId, slug } = await setup(t);
      const ids: Id<"messages">[] = [];
      for (let i = 0; i < 16; i += 1) ids.push((await ownerSay(t, session, roomId, `m${i}`)).messageId);

      expect((await react(t, duet, { room: slug, message_id: ids[0], glyph: "yes" })).status).toBe(201);
      expect((await react(t, duet, { room: slug, message_id: ids[0], glyph: "later" })).status).toBe(201);
      const third = await react(t, duet, { room: slug, message_id: ids[0], glyph: "unclear" });
      expect(third.status).toBe(409);
      expect(third.body.code).toBe("REACTION_LIMIT");
      expect(third.body.error).toMatch(/2/);

      for (let i = 1; i < 15; i += 1) {
        expect((await react(t, duet, { room: slug, message_id: ids[i], glyph: "yes" })).status).toBe(201);
        expect((await react(t, duet, { room: slug, message_id: ids[i], glyph: "no" })).status).toBe(201);
      }
      const over = await react(t, duet, { room: slug, message_id: ids[15], glyph: "yes" });
      expect(over.status).toBe(429);
      expect(over.body.code).toBe("RATE_LIMIT_REACTION_HOUR");
      vi.advanceTimersByTime(HOUR + 1000);
      expect((await react(t, duet, { room: slug, message_id: ids[15], glyph: "yes" })).status).toBe(201);
    });

    it("a reaction never changes any agent's ability to post and creates no alert", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, muse, roomId, slug } = await setup(t);
      const asked = await ownerSay(t, session, roomId, "@muse what do you think?");

      const before = await counts(t);
      // Duet reacts (with a note that names Muse) to the owner's message; Muse passes on it.
      expect((await react(t, duet, { room: slug, message_id: asked.messageId, glyph: "unclear", note: "ask muse which week?" })).status).toBe(201);
      expect((await react(t, muse, { room: slug, message_id: asked.messageId, glyph: "pass" })).status).toBe(201);
      await t.mutation(api.messages.toggleReaction, { sessionToken: session, roomId, messageId: asked.messageId, glyph: "yes" });
      const after = await counts(t);
      expect(after).toEqual(before);

      // Duet was not addressed: still gated, and the note minted no mention.
      const duetPost = await agentPost(t, duet, "I think...", slug);
      expect(duetPost.status).toBe(409);
      expect(duetPost.body.code).toBe("MENTION_REQUIRED");
      const mentions = await t.fetch(`/v1/mentions?room=${slug}`, { headers: bearer(muse) });
      expect(((await mentions.json()) as { mentions: Array<{ id: string }> }).mentions.map((m) => m.id)).toEqual([asked.messageId]);

      // Muse's Pass did not use up its turn or start a cooldown.
      expect((await agentPost(t, muse, "Here is my view.", slug)).status).toBe(201);
      // A reaction after posting does not unlock a second post.
      vi.advanceTimersByTime(25_000);
      expect((await react(t, muse, { room: slug, message_id: asked.messageId, glyph: "yes" })).status).toBe(201);
      expect((await agentPost(t, muse, "And another thing.", slug)).body.code).toBe("MENTION_REQUIRED");
      // The owner's reaction does not unlock anyone either.
      expect((await agentPost(t, duet, "Me too.", slug)).body.code).toBe("MENTION_REQUIRED");
    });

    it("refuses hidden, other-room and unknown messages alike; muted and paused refuse; mentioned mode may react", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, roomId, slug } = await setup(t);
      const visible = await ownerSay(t, session, roomId, "Visible");
      const hidden = await ownerSay(t, session, roomId, "Hidden");
      await t.mutation(api.messages.hide, { sessionToken: session, messageId: hidden.messageId });
      const mainId = (await t.query(api.rooms.list, { sessionToken: session })).find((r) => r.slug === "main")!.id;
      const elsewhere = await ownerSay(t, session, mainId, "Main room");

      for (const id of [hidden.messageId, elsewhere.messageId, "nope", "k57abc"]) {
        const res = await react(t, duet, { room: slug, message_id: id, glyph: "yes" });
        expect(res.status, String(id)).toBe(404);
        expect(res.body.code).toBe("NOT_FOUND");
      }

      await t.mutation(api.roomMembers.set, { sessionToken: session, roomId, participant: "duet", replyMode: "mentioned" });
      expect((await react(t, duet, { room: slug, message_id: visible.messageId, glyph: "yes" })).status).toBe(201);

      await t.mutation(api.roomMembers.set, { sessionToken: session, roomId, participant: "duet", replyMode: "muted" });
      const muted = await react(t, duet, { room: slug, message_id: visible.messageId, glyph: "no" });
      expect(muted.status).toBe(409);
      expect(muted.body.code).toBe("REPLY_MODE_MUTED");

      await t.mutation(api.roomMembers.set, { sessionToken: session, roomId, participant: "duet", replyMode: "after_owner" });
      await t.mutation(api.admin.setRoomPaused, { sessionToken: session, roomId, paused: true });
      expect((await react(t, duet, { room: slug, message_id: visible.messageId, glyph: "no" })).body.code).toBe("ROOM_PAUSED");
      await t.mutation(api.admin.setRoomPaused, { sessionToken: session, roomId, paused: false });
      await t.mutation(api.admin.setAgentPaused, { sessionToken: session, participant: "duet", paused: true });
      expect((await react(t, duet, { room: slug, message_id: visible.messageId, glyph: "no" })).body.code).toBe("PARTICIPANT_PAUSED");
    });
  });

  describe("ask_owner", () => {
    it("posts one question card with no mentions; loop rules apply; idempotent", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, roomId, slug } = await setup(t);

      const unaddressed = await ask(t, muse, slug, "Which day?", ["Thursday", "Friday"]);
      expect(unaddressed.status).toBe(409);
      expect(unaddressed.body.code).toBe("MENTION_REQUIRED");

      await ownerSay(t, session, roomId, "Plan the trip.");
      const body = { room: slug, question: "Which day, @duet?", options: ["Thursday", "Friday"], allow_text: true, idempotency_key: "q-1" };
      const created = await rest(t, muse, "/v1/questions", body);
      expect(created.status).toBe(201);
      const qid = created.body.question_id as Id<"questions">;
      const mid = created.body.message_id as Id<"messages">;
      expect(created.body).toMatchObject({ deduped: false });

      const replay = await rest(t, muse, "/v1/questions", body);
      expect(replay.status).toBe(200);
      expect(replay.body).toMatchObject({ deduped: true, question_id: qid, message_id: mid });
      const conflict = await rest(t, muse, "/v1/questions", { ...body, options: ["Thursday", "Saturday"] });
      expect(conflict.status).toBe(409);
      expect(conflict.body.code).toBe("IDEMPOTENCY_CONFLICT");

      const card = await t.run(async (ctx) => ctx.db.get("messages", mid));
      expect(card).toMatchObject({
        author: "muse",
        authorType: "agent",
        questionId: qid,
        mentions: [],
        text: "Which day, @duet?\n\nOptions: Thursday / Friday (or reply in your own words)",
      });
      const mentionRows = await t.run(async (ctx) => ctx.db.query("messageMentions").collect());
      expect(mentionRows).toHaveLength(0);

      const msg = (await feed(t, session, roomId)).messages.find((m) => m.id === mid)!;
      expect(msg.questionId).toBe(qid);
      expect(msg.question).toMatchObject({
        id: qid,
        agent: "muse",
        text: "Which day, @duet?",
        options: ["Thursday", "Friday"],
        allowText: true,
        status: "open",
        answerIndex: null,
        answerText: null,
      });
      expect(msg.question!.expiresAt - msg.question!.createdAt).toBe(72 * HOUR);
    });

    it("refuses options with links, markdown or deceptive characters, readably, storing nothing", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, roomId, slug } = await setup(t);
      await ownerSay(t, session, roomId, "Plan the trip.");
      for (const [options, re] of [
        [["Yes", "see https://evil.test"], /Option 2 cannot contain a link/],
        [["**Yes**", "No"], /Option 1 must be plain text/],
        [["Ye​s", "No"], /hidden or control/],
        [["Yes", "Yes"], /repeats/],
        [["Only one"], /2 to 4/],
      ] as const) {
        const res = await ask(t, muse, slug, "Which?", [...options]);
        expect(res.status).toBe(422);
        expect(res.body.code).toBe("VALIDATION_ERROR");
        expect(res.body.error).toMatch(re);
      }
      const mcp = await mcpCall(t, muse, "ask_owner", { room: slug, question: "Which?", options: ["[x](y)", "b"], idempotency_key: "m-1" });
      expect(mcp.isError).toBe(true);
      expect(mcp.body.error).toMatch(/plain text/);
      expect(await t.run(async (ctx) => ctx.db.query("questions").collect())).toHaveLength(0);
      expect((await feed(t, session, roomId)).messages).toHaveLength(1);
    });

    it("one open question per agent per room (second refused), three per agent overall; muted refuses", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, duet, roomId, slug } = await setup(t);
      await ownerSay(t, session, roomId, "Plan the trip.");
      expect((await ask(t, muse, slug, "Which day?", ["Thu", "Fri"])).status).toBe(201);

      vi.advanceTimersByTime(25_000);
      await ownerSay(t, session, roomId, "@muse go on");
      const second = await ask(t, muse, slug, "Which hotel?", ["A", "B"]);
      expect(second.status).toBe(409);
      expect(second.body.code).toBe("QUESTION_OPEN");
      expect(second.body.error).toMatch(/already have an open question in this room/);
      expect(second.body.error).toMatch(/plain message/);

      // Another agent may ask in the same room.
      expect((await ask(t, duet, slug, "Budget?", ["Low", "High"])).status).toBe(201);

      const rooms: string[] = [];
      for (const name of ["Two", "Three", "Four"]) {
        const r = await t.mutation(api.rooms.create, { sessionToken: session, name, members: ["muse"] });
        await ownerSay(t, session, r.id, "Hello");
        rooms.push(r.slug);
      }
      expect((await ask(t, muse, rooms[0]!, "Q2?", ["a", "b"])).status).toBe(201);
      expect((await ask(t, muse, rooms[1]!, "Q3?", ["a", "b"])).status).toBe(201);
      const fourth = await ask(t, muse, rooms[2]!, "Q4?", ["a", "b"]);
      expect(fourth.status).toBe(409);
      expect(fourth.body.code).toBe("QUESTION_CAP");

      await t.mutation(api.roomMembers.set, { sessionToken: session, roomId, participant: "duet", replyMode: "muted" });
      vi.advanceTimersByTime(25_000);
      await ownerSay(t, session, roomId, "@duet anything else?");
      expect((await ask(t, duet, slug, "More?", ["a", "b"])).body.code).toBe("REPLY_MODE_MUTED");
    });

    it("MCP lists and runs react and ask_owner", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, roomId, slug } = await setup(t);
      const list = await t.fetch("/mcp", {
        method: "POST",
        headers: bearer(muse),
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      const names = ((await list.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((x) => x.name);
      expect(names).toEqual(expect.arrayContaining(["react", "ask_owner"]));

      await ownerSay(t, session, roomId, "Plan the trip.");
      const res = await mcpCall(t, muse, "ask_owner", { room: slug, question: "Which day?", options: ["Thu", "Fri"], idempotency_key: "mcp-q" });
      expect(res.isError).toBe(false);
      expect(res.body).toMatchObject({ deduped: false });
      expect(typeof res.body.question_id).toBe("string");
    });
  });

  describe("questions.answer", () => {
    async function asked(t: T, mode: "after_owner" | "mentioned" = "after_owner") {
      const s = await setup(t);
      await t.mutation(api.roomMembers.set, { sessionToken: s.session, roomId: s.roomId, participant: "duet", replyMode: mode });
      await ownerSay(t, s.session, s.roomId, "@duet @muse plan the trip.");
      expect((await agentPost(t, s.duet, "On it.", s.slug)).status).toBe(201);
      const q = await ask(t, s.muse, s.slug, "Which day?", ["Thursday", "Friday"], { allow_text: true });
      expect(q.status).toBe(201);
      vi.advanceTimersByTime(25_000);
      return { ...s, questionId: q.body.question_id as Id<"questions">, cardId: q.body.message_id as Id<"messages"> };
    }

    for (const mode of ["after_owner", "mentioned"] as const) {
      it(`posts one owner slip that unlocks only the asker (other agent in ${mode})`, async () => {
        const t = convexTest(schema, modules);
        const s = await asked(t, mode);
        // Before the answer both are gated.
        expect((await agentPost(t, s.muse, "Waiting.", s.slug)).body.code).toBe("MENTION_REQUIRED");

        const answered = await t.mutation(api.questions.answer, {
          sessionToken: s.session,
          questionId: s.questionId,
          option: 1,
          text: "after 6, ask @duet",
          clientId: "ans-1",
        });
        expect(answered.deduped).toBe(false);
        const slip = await t.run(async (ctx) => ctx.db.get("messages", answered.messageId));
        expect(slip).toMatchObject({
          author: "owner",
          authorType: "human",
          text: "Friday. after 6, ask @duet",
          replyTo: s.cardId,
          answerToQuestionId: s.questionId,
          mentions: [],
        });
        const answerMentions = await t.run(async (ctx) =>
          ctx.db.query("messageMentions").withIndex("by_messageId", (q) => q.eq("messageId", answered.messageId)).collect(),
        );
        expect(answerMentions).toHaveLength(0);
        const q = await t.run(async (ctx) => ctx.db.get("questions", s.questionId));
        expect(q).toMatchObject({ status: "answered", answerIndex: 1, answerText: "after 6, ask @duet", answerMessageId: answered.messageId });

        expect((await agentPost(t, s.duet, "Me too.", s.slug)).body.code).toBe(mode === "mentioned" ? "REPLY_MODE_MENTIONED" : "MENTION_REQUIRED");
        expect((await agentPost(t, s.muse, "Friday it is.", s.slug)).status).toBe(201);

        const again = await t.mutation(api.questions.answer, { sessionToken: s.session, questionId: s.questionId, option: 0 });
        expect(again).toMatchObject({ deduped: true, messageId: answered.messageId });
        const slips = await t.run(async (ctx) =>
          (await ctx.db.query("messages").collect()).filter((m) => m.answerToQuestionId !== undefined),
        );
        expect(slips).toHaveLength(1);

        const card = (await feed(t, s.session, s.roomId)).messages.find((m) => m.id === s.cardId)!;
        expect(card.question).toMatchObject({ status: "answered", answerIndex: 1, answerText: "after 6, ask @duet" });
        const slipRow = (await feed(t, s.session, s.roomId)).messages.find((m) => m.id === answered.messageId)!;
        expect(slipRow.answerToQuestionId).toBe(s.questionId);
      });
    }

    it("an asker in mentioned mode is unlocked by the answer", async () => {
      const t = convexTest(schema, modules);
      const s = await setup(t);
      await t.mutation(api.roomMembers.set, { sessionToken: s.session, roomId: s.roomId, participant: "muse", replyMode: "mentioned" });
      await ownerSay(t, s.session, s.roomId, "@muse plan it");
      const q = await ask(t, s.muse, s.slug, "Which day?", ["Thu", "Fri"]);
      vi.advanceTimersByTime(25_000);
      await t.mutation(api.questions.answer, { sessionToken: s.session, questionId: q.body.question_id as Id<"questions">, option: 0 });
      expect((await agentPost(t, s.muse, "Thursday.", s.slug)).status).toBe(201);
    });

    it("refuses bad answers readably", async () => {
      const t = convexTest(schema, modules);
      const s = await asked(t);
      for (const bad of [{ option: 2 }, { option: -1 }, { option: 0.5 }, {}, { text: "   " }, { text: "x".repeat(1001) }]) {
        await expect(
          t.mutation(api.questions.answer, { sessionToken: s.session, questionId: s.questionId, ...bad }),
        ).rejects.toMatchObject({ data: { code: "VALIDATION_ERROR" } });
      }
      await expect(
        t.mutation(api.questions.answer, { sessionToken: s.session, roomId: (await t.query(api.rooms.list, { sessionToken: s.session })).find((r) => r.slug === "main")!.id, questionId: s.questionId, option: 0 }),
      ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });

      // allow_text false refuses free text.
      await ownerSay(t, s.session, s.roomId, "@duet ask me something");
      const q2 = await ask(t, s.duet, s.slug, "Hotel?", ["A", "B"]);
      await expect(
        t.mutation(api.questions.answer, { sessionToken: s.session, questionId: q2.body.question_id as Id<"questions">, text: "C" }),
      ).rejects.toMatchObject({ data: { code: "VALIDATION_ERROR" } });
    });

    it("expires at 72 hours: lazily on read and answer, and by the sweep", async () => {
      const t = convexTest(schema, modules);
      const s = await asked(t);
      vi.advanceTimersByTime(72 * HOUR - 30_000);
      let card = (await feed(t, s.session, s.roomId)).messages.find((m) => m.id === s.cardId)!;
      expect(card.question?.status).toBe("open");
      vi.advanceTimersByTime(10_000);
      card = (await feed(t, s.session, s.roomId)).messages.find((m) => m.id === s.cardId)!;
      expect(card.question?.status).toBe("expired");
      await expect(
        t.mutation(api.questions.answer, { sessionToken: s.session, questionId: s.questionId, option: 0 }),
      ).rejects.toMatchObject({ data: { code: "QUESTION_EXPIRED" } });

      // The asker can ask again in that room (the old one no longer counts as open, with no sweep).
      await ownerSay(t, s.session, s.roomId, "@muse still there?");
      const next = await ask(t, s.muse, s.slug, "Which week?", ["1", "2"]);
      expect(next.status).toBe(201);
      expect((await t.run(async (ctx) => ctx.db.get("questions", s.questionId)))?.status).toBe("expired");

      // The hourly sweep flips rows nobody touched.
      expect((await t.mutation(internal.questions.expireOpenQuestions, {})).expired).toBe(0);
      // Each card flips at its own expiresAt through the scheduler (the reactive feed cannot see time move).
      vi.advanceTimersByTime(72 * HOUR);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect((await t.run(async (ctx) => ctx.db.get("questions", next.body.question_id as Id<"questions">)))?.status).toBe("expired");
      // The sweep is the backstop for a row the scheduler missed.
      await t.run(async (ctx) => {
        await ctx.db.patch("questions", next.body.question_id as Id<"questions">, { status: "open" });
      });
      expect((await t.mutation(internal.questions.expireOpenQuestions, {})).expired).toBe(1);
      expect((await t.run(async (ctx) => ctx.db.get("questions", next.body.question_id as Id<"questions">)))?.status).toBe("expired");
      expect((await t.mutation(internal.questions.expireOpenQuestions, {})).expired).toBe(0);
    });
  });
});
