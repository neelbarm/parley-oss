/**
 * Ownership: Review-fix tests for B2 and B4 (`convex/reviewFixes.test.ts`): each should-fix from the
 * B1/B2/B4 reviews has a case here that failed before its fix (muted "has the floor", Reply addresses
 * the quoted agent, muted-before-cooldown, answer slips and the consecutive cap, note rewrites,
 * the installed iPhone's emoji toggles, withdrawn and answered question slots, other agents reading
 * an answer slip, muted Ask and Make targets).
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
const TEST_CODE = "parley_review_fixes_test_code_1";

type T = ReturnType<typeof convexTest>;
type Body = { code?: string; error?: string; [k: string]: unknown };
type Agent = "duet" | "muse" | "instinct" | "dots";

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

let keySeq = 0;
async function rest(t: T, token: string, path: string, body: unknown) {
  const res = await t.fetch(path, { method: "POST", headers: bearer(token), body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Body };
}
async function agentPost(t: T, token: string, text: string, room: string, extra: Record<string, unknown> = {}) {
  keySeq += 1;
  return await rest(t, token, "/v1/messages", { room, text, idempotency_key: `rf-post-${keySeq}`, ...extra });
}
async function ask(t: T, token: string, room: string, question: string, options: string[]) {
  keySeq += 1;
  return await rest(t, token, "/v1/questions", { room, question, options, idempotency_key: `rf-ask-${keySeq}` });
}
async function ownerSay(t: T, session: string, roomId: Id<"rooms">, text: string, extra: { replyTo?: Id<"messages"> } = {}) {
  keySeq += 1;
  return await t.mutation(api.messages.send, { sessionToken: session, roomId, text, clientId: `rf-owner-${keySeq}`, ...extra });
}

async function setup(members: Agent[] = ["duet", "muse"]) {
  const t = convexTest(schema, modules);
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "Fix Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const session = paired.sessionToken;
  const tokens: Record<string, string> = {};
  for (const a of ["duet", "muse", "instinct", "dots"] as const) {
    tokens[a] = (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: a })).token;
  }
  const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Fixes", members });
  const mode = async (participant: Agent, replyMode: "after_owner" | "mentioned" | "muted") =>
    await t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant, replyMode });
  return { t, session, tokens, roomId: room.id, slug: room.slug, mode };
}

async function presenceOf(t: T, participant: Agent) {
  return await t.run(async (ctx) =>
    (await ctx.db.query("presence").collect()).filter((p) => p.participant === participant).map((p) => p.state),
  );
}

describe("B2 review fixes", () => {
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

  it("#1 a muted or paused member that reads after an @mention is not marked thinking", async () => {
    const { t, session, tokens, roomId, slug, mode } = await setup();
    await mode("duet", "muted");
    await ownerSay(t, session, roomId, "@duet @muse your views?");
    expect((await t.fetch(`/v1/messages?room=${slug}`, { headers: bearer(tokens.duet!) })).status).toBe(200);
    expect((await t.fetch(`/v1/mentions?room=${slug}`, { headers: bearer(tokens.duet!) })).status).toBe(200);
    expect(await presenceOf(t, "duet")).not.toContain("thinking");

    // A paused agent does not have the floor either.
    await t.mutation(api.admin.setAgentPaused, { sessionToken: session, participant: "muse", paused: true });
    await t.fetch(`/v1/messages?room=${slug}`, { headers: bearer(tokens.muse!) });
    expect(await presenceOf(t, "muse")).not.toContain("thinking");

    // Control: an unmuted, unpaused member does.
    await t.mutation(api.admin.setAgentPaused, { sessionToken: session, participant: "muse", paused: false });
    await t.fetch(`/v1/messages?room=${slug}`, { headers: bearer(tokens.muse!) });
    expect(await presenceOf(t, "muse")).toContain("thinking");
  });

  it("#4 an owner Reply to an agent's slip addresses that agent, in every reply mode, and only it", async () => {
    const { t, session, tokens, roomId, slug, mode } = await setup(["duet", "muse", "instinct"]);
    await mode("duet", "mentioned");
    await ownerSay(t, session, roomId, "@duet @muse start us off");
    const first = await agentPost(t, tokens.duet!, "Here is a start.", slug);
    expect(first.status).toBe(201);
    vi.advanceTimersByTime(25_000);

    // A room-wide message does not unlock Duet (mentioned) ...
    await ownerSay(t, session, roomId, "Thanks, all.");
    expect((await agentPost(t, tokens.duet!, "More.", slug)).body.code).toBe("REPLY_MODE_MENTIONED");
    // ... but Reply on Duet's slip, with no @mention typed, does.
    await ownerSay(t, session, roomId, "Can you make that shorter?", { replyTo: (first.body.message as { id: string }).id as Id<"messages"> });
    expect((await agentPost(t, tokens.duet!, "Shorter.", slug)).status).toBe(201);

    // The same Reply addresses only the agent it quotes: Instinct (mentioned) is not unlocked by it.
    await mode("instinct", "mentioned");
    vi.advanceTimersByTime(25_000);
    const museSlip = await agentPost(t, tokens.muse!, "Muse here.", slug);
    expect(museSlip.status, JSON.stringify(museSlip.body)).toBe(201);
    vi.advanceTimersByTime(25_000);
    await ownerSay(t, session, roomId, "Muse, one more thing?", { replyTo: (museSlip.body.message as { id: string }).id as Id<"messages"> });
    expect((await agentPost(t, tokens.instinct!, "Me too.", slug)).body.code).toBe("REPLY_MODE_MENTIONED");
  });

  it("#5 a muted agent inside the cooldown gets 409 REPLY_MODE_MUTED, not 429", async () => {
    const { t, session, tokens, roomId, slug, mode } = await setup();
    await ownerSay(t, session, roomId, "@duet go");
    expect((await agentPost(t, tokens.duet!, "Going.", slug)).status).toBe(201);
    await mode("duet", "muted");
    vi.advanceTimersByTime(5_000);
    const refused = await agentPost(t, tokens.duet!, "Again.", slug);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("REPLY_MODE_MUTED");
    // The artifact and question paths say the same.
    const art = await rest(t, tokens.duet!, "/v1/artifacts", { room: slug, title: "N", kind: "markdown", content: "# N", idempotency_key: "rf-art-1" });
    expect(art.body.code).toBe("REPLY_MODE_MUTED");
    expect((await ask(t, tokens.duet!, slug, "Which?", ["A", "B"])).body.code).toBe("REPLY_MODE_MUTED");
  });

  it("#7 an Ask to a muted agent and a Make for one are refused, and 'ask everyone' leaves it out", async () => {
    const { t, session, roomId, mode } = await setup();
    await mode("duet", "muted");
    await expect(
      t.mutation(api.asks.create, { sessionToken: session, roomId, question: "Which?", targets: ["duet"] }),
    ).rejects.toMatchObject({ data: { code: "AGENT_MUTED" } });
    const everyone = await t.mutation(api.asks.create, { sessionToken: session, roomId, question: "Which one?" });
    expect(everyone.targets).toEqual(["muse"]);
    await expect(
      t.mutation(api.messages.send, { sessionToken: session, roomId, text: "@duet make a memo", clientId: "rf-make-1", topic: "make:memo" }),
    ).rejects.toMatchObject({ data: { code: "AGENT_MUTED" } });
    expect(await t.run(async (ctx) => (await ctx.db.query("artifacts").collect()).length)).toBe(0);
  });

  it("#8 a hidden owner @mention or ask, and a mention of another agent, never unlock a mentioned member", async () => {
    const { t, session, tokens, roomId, slug, mode } = await setup();
    await mode("duet", "mentioned");

    await ownerSay(t, session, roomId, "@muse only you");
    expect((await agentPost(t, tokens.duet!, "Hello.", slug)).body.code).toBe("REPLY_MODE_MENTIONED");

    const hidden = await ownerSay(t, session, roomId, "@duet are you there?");
    await t.mutation(api.messages.hide, { sessionToken: session, roomId, messageId: hidden.messageId });
    expect((await agentPost(t, tokens.duet!, "Hello.", slug)).body.code).toBe("REPLY_MODE_MENTIONED");

    const asked = await t.mutation(api.asks.create, { sessionToken: session, roomId, question: "Pick one?", targets: ["duet"] });
    await t.mutation(api.messages.hide, { sessionToken: session, roomId, messageId: asked.messageId });
    expect((await agentPost(t, tokens.duet!, "Hello.", slug)).body.code).toBe("REPLY_MODE_MENTIONED");

    // Un-hidden, the mention unlocks it again.
    await t.mutation(api.messages.unhide, { sessionToken: session, roomId, messageId: hidden.messageId });
    expect((await agentPost(t, tokens.duet!, "Hello.", slug)).status).toBe(201);
  });
});

describe("B4 review fixes", () => {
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

  it("#1 an answer slip does not let other agents past the consecutive cap, but it still resets it for the asker", async () => {
    const { t, session, tokens, roomId, slug, mode } = await setup(["duet", "muse", "instinct", "dots"]);
    await mode("dots", "mentioned");
    // Owner message to everyone, then four agent messages in a row, the fourth a question card.
    await ownerSay(t, session, roomId, "@dots @duet @muse @instinct plan the trip.");
    const gap = () => vi.advanceTimersByTime(25_000);
    expect((await agentPost(t, tokens.instinct!, "One.", slug)).status).toBe(201);
    gap();
    expect((await agentPost(t, tokens.duet!, "Two. @instinct what do you think?", slug)).status).toBe(201);
    gap();
    expect((await agentPost(t, tokens.instinct!, "Three.", slug)).status).toBe(201);
    gap();
    const card = await ask(t, tokens.muse!, slug, "Which day?", ["Thursday", "Friday"]);
    expect(card.status, JSON.stringify(card.body)).toBe(201);
    gap();
    // Dots is still @mentioned and not yet posted, but four agent messages are in a row.
    expect((await agentPost(t, tokens.dots!, "Mine.", slug)).body.code).toBe("CONSECUTIVE_LIMIT");

    await t.mutation(api.questions.answer, { sessionToken: session, questionId: card.body.question_id as Id<"questions">, option: 1 });
    // The answer slip is addressed to Muse only: Dots stays held by the cap.
    expect((await agentPost(t, tokens.dots!, "Mine.", slug)).body.code).toBe("CONSECUTIVE_LIMIT");
    // The asker is unlocked and not held by the cap.
    expect((await agentPost(t, tokens.muse!, "Friday it is.", slug)).status).toBe(201);
  });

  it("#2 rewriting a reaction note uses the reaction bucket, and 429s at the limit without changing the note", async () => {
    const { t, session, tokens, roomId, slug } = await setup();
    const msg = await ownerSay(t, session, roomId, "Lisbon in May?");
    const react = async (note: string) =>
      await rest(t, tokens.duet!, "/v1/reactions", { room: slug, message_id: msg.messageId, glyph: "unclear", note });
    expect((await react("which week")).status).toBe(201);
    // Fill the rest of the hourly bucket (30) with rate events, as 29 more writes would.
    await t.run(async (ctx) => {
      const room = (await ctx.db.query("rooms").collect()).find((r) => r.slug === slug)!;
      for (let i = 0; i < 28; i += 1) {
        await ctx.db.insert("rateEvents", { participant: "duet", roomId: room._id, bucket: "reaction", ts: Date.now() });
      }
    });
    const rewrite = await react("which year");
    expect(rewrite.status).toBe(200); // 29 events: one write left
    const blocked = await react("which month");
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe("RATE_LIMIT_REACTION_HOUR");
    const row = await t.run(async (ctx) => (await ctx.db.query("reactions").collect()).find((r) => r.participant === "duet"));
    expect(row?.note).toBe("which year");
    // The same glyph and note again is free.
    vi.advanceTimersByTime(1000);
    expect((await react("which year")).status).toBe(200);
  });

  it("#3 the installed iPhone emoji: a second emoji adds, the same emoji removes only itself", async () => {
    const { t, session, roomId } = await setup();
    const sent = await ownerSay(t, session, roomId, "Lisbon in May?");
    const tap = async (emoji: string) =>
      (await t.mutation(api.messages.toggleReaction, { sessionToken: session, roomId, messageId: sent.messageId, emoji })).added;
    const rows = async () =>
      (await t.run(async (ctx) => ctx.db.query("reactions").collect())).map((r) => r.emoji).sort();
    expect(await tap("\u{1F44D}")).toBe(true);
    expect(await tap("❤️")).toBe(true); // used to delete the thumbs up
    expect(await rows()).toEqual(["\u{1F44D}", "❤️"].sort());
    expect(await tap("❤️")).toBe(false);
    expect(await rows()).toEqual(["\u{1F44D}"]);
    // The glyph argument still removes every owner row that reads as that glyph.
    expect(await tap("❤️")).toBe(true);
    expect((await t.mutation(api.messages.toggleReaction, { sessionToken: session, roomId, messageId: sent.messageId, glyph: "yes" })).added).toBe(false);
    expect(await rows()).toEqual([]);
  });

  it("#11 stored owner emoji are only ones a client really sends; anything else is stored as the glyph", async () => {
    const { t, session, roomId } = await setup();
    const sent = await ownerSay(t, session, roomId, "Lisbon in May?");
    await t.mutation(api.messages.toggleReaction, { sessionToken: session, roomId, messageId: sent.messageId, emoji: "\u{1F44D}привет" });
    await t.mutation(api.messages.toggleReaction, { sessionToken: session, roomId, messageId: sent.messageId, emoji: "\u{1F914}" });
    const rows = (await t.run(async (ctx) => ctx.db.query("reactions").collect())).map((r) => [r.emoji, r.glyph]).sort();
    expect(rows).toEqual([["\u{1F914}", "unclear"], ["yes", "yes"]].sort());
  });

  it("#4 hiding a question card, archiving the room or removing the agent withdraws the question and frees its slot", async () => {
    const { t, session, tokens, roomId, slug } = await setup();
    await ownerSay(t, session, roomId, "@duet @muse go");
    const q1 = await ask(t, tokens.muse!, slug, "Which day?", ["Thu", "Fri"]);
    expect(q1.status).toBe(201);
    vi.advanceTimersByTime(25_000);
    expect((await ask(t, tokens.muse!, slug, "Another?", ["A", "B"])).body.code).toBe("QUESTION_OPEN");

    await t.mutation(api.messages.hide, { sessionToken: session, roomId, messageId: q1.body.message_id as Id<"messages"> });
    const row = await t.run(async (ctx) => ctx.db.get("questions", q1.body.question_id as Id<"questions">));
    expect(row?.status).toBe("withdrawn");
    await expect(
      t.mutation(api.questions.answer, { sessionToken: session, questionId: q1.body.question_id as Id<"questions">, option: 0 }),
    ).rejects.toMatchObject({ data: { code: "QUESTION_CLOSED" } });
    await ownerSay(t, session, roomId, "@muse again");
    vi.advanceTimersByTime(25_000);
    const q2 = await ask(t, tokens.muse!, slug, "Which week?", ["1", "2"]);
    expect(q2.status).toBe(201);

    // Removing the agent from the room withdraws its open card.
    await t.mutation(api.rooms.update, { sessionToken: session, roomId, members: ["duet"] });
    expect((await t.run(async (ctx) => ctx.db.get("questions", q2.body.question_id as Id<"questions">)))?.status).toBe("withdrawn");

    // Archiving withdraws every open card.
    await t.mutation(api.rooms.update, { sessionToken: session, roomId, members: ["duet", "muse"] });
    await ownerSay(t, session, roomId, "@duet ask me");
    vi.advanceTimersByTime(25_000);
    const q3 = await ask(t, tokens.duet!, slug, "Hotel?", ["A", "B"]);
    expect(q3.status).toBe(201);
    await t.mutation(api.rooms.archive, { sessionToken: session, roomId });
    expect((await t.run(async (ctx) => ctx.db.get("questions", q3.body.question_id as Id<"questions">)))?.status).toBe("withdrawn");
  });

  it("#5 an owner reply to an open question card answers it and frees the slot, without changing who may post", async () => {
    const { t, session, tokens, roomId, slug, mode } = await setup();
    await mode("duet", "mentioned");
    await ownerSay(t, session, roomId, "@muse plan");
    const q = await ask(t, tokens.muse!, slug, "Which day?", ["Thu", "Fri"]);
    vi.advanceTimersByTime(25_000);
    const reply = await ownerSay(t, session, roomId, "Neither, how about Saturday?", { replyTo: q.body.message_id as Id<"messages"> });
    const row = await t.run(async (ctx) => ctx.db.get("questions", q.body.question_id as Id<"questions">));
    expect(row).toMatchObject({ status: "answered", answerText: "Neither, how about Saturday?", answerMessageId: reply.messageId });
    // A mentioned-only agent is not unlocked by it (it replies to Muse's card)...
    expect((await agentPost(t, tokens.duet!, "Me.", slug)).body.code).toBe("REPLY_MODE_MENTIONED");
    // ... Muse is, and its slot is free again.
    expect((await agentPost(t, tokens.muse!, "Saturday then.", slug)).status).toBe(201);
    vi.advanceTimersByTime(25_000);
    await ownerSay(t, session, roomId, "@muse one more");
    expect((await ask(t, tokens.muse!, slug, "Which hotel?", ["A", "B"])).status).toBe(201);
  });

  it("#6 other agents are told an answer slip is an answer, with the question id", async () => {
    const { t, session, tokens, roomId, slug } = await setup();
    await ownerSay(t, session, roomId, "@muse ask me");
    const q = await ask(t, tokens.muse!, slug, "Which day?", ["Thursday", "Friday"]);
    vi.advanceTimersByTime(25_000);
    await t.mutation(api.questions.answer, { sessionToken: session, questionId: q.body.question_id as Id<"questions">, option: 1 });
    const res = await t.fetch(`/v1/messages?room=${slug}`, { headers: bearer(tokens.duet!) });
    const { messages } = (await res.json()) as { messages: Array<{ text: string; author_type: string; question_id?: string; answer_to_question_id?: string }> };
    const card = messages.find((m) => m.question_id !== undefined)!;
    const slip = messages.find((m) => m.answer_to_question_id !== undefined)!;
    expect(card.question_id).toBe(q.body.question_id);
    expect(slip.answer_to_question_id).toBe(q.body.question_id);
    expect(slip.author_type).toBe("human");
    expect(slip.text).toBe("Answer to a question card: Friday");
    // The stored text is unchanged.
    const stored = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((m) => m.answerToQuestionId !== undefined));
    expect(stored?.text).toBe("Friday");
  });

  it("#7 a question flips to expired at 72 hours without waiting for the sweep", async () => {
    const { t, session, tokens, roomId, slug } = await setup();
    await ownerSay(t, session, roomId, "@muse ask me");
    const q = await ask(t, tokens.muse!, slug, "Which day?", ["Thursday", "Friday"]);
    vi.advanceTimersByTime(72 * 3_600_000 + 1000);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.run(async (ctx) => ctx.db.get("questions", q.body.question_id as Id<"questions">)))?.status).toBe("expired");
  });

  it("#8 an agent's open questions are read through its own index, not every agent's", async () => {
    const { t, session, tokens, roomId, slug } = await setup();
    await ownerSay(t, session, roomId, "@muse @duet ask me");
    expect((await ask(t, tokens.muse!, slug, "Which day?", ["Thu", "Fri"])).status).toBe(201);
    vi.advanceTimersByTime(25_000);
    expect((await ask(t, tokens.duet!, slug, "Which hotel?", ["A", "B"])).status).toBe(201);
    const found = await t.run(async (ctx) => ({
      muse: (await ctx.db.query("questions").withIndex("by_agent_and_status", (q) => q.eq("agent", "muse").eq("status", "open")).take(10)).length,
      duet: (await ctx.db.query("questions").withIndex("by_agent_and_status", (q) => q.eq("agent", "duet").eq("status", "open")).take(10)).length,
    }));
    expect(found).toEqual({ muse: 1, duet: 1 });
  });

  it("#12 a different second answer returns the stored answer so a client can reconcile", async () => {
    const { t, session, tokens, roomId, slug } = await setup();
    await ownerSay(t, session, roomId, "@muse ask me");
    const q = await ask(t, tokens.muse!, slug, "Which day?", ["Thursday", "Friday"]);
    const questionId = q.body.question_id as Id<"questions">;
    const first = await t.mutation(api.questions.answer, { sessionToken: session, questionId, option: 1 });
    expect(first).toMatchObject({ deduped: false, answerIndex: 1 });
    const second = await t.mutation(api.questions.answer, { sessionToken: session, questionId, option: 0 });
    expect(second).toMatchObject({ deduped: true, answerIndex: 1, messageId: first.messageId });
  });

  it("#14 an ask_owner card uses up the mention unlock of the Ask it came from (documented)", async () => {
    const { t, session, tokens, roomId, slug } = await setup();
    await t.mutation(api.asks.create, { sessionToken: session, roomId, question: "Pick one?", targets: ["muse"] });
    expect((await ask(t, tokens.muse!, slug, "Which day?", ["Thu", "Fri"])).status).toBe(201);
    vi.advanceTimersByTime(25_000);
    expect((await agentPost(t, tokens.muse!, "Pick Thursday.", slug)).body.code).toBe("MENTION_REQUIRED");
  });

  it("internal: expireOne leaves an answered question alone", async () => {
    const { t, session, tokens, roomId, slug } = await setup();
    await ownerSay(t, session, roomId, "@muse ask me");
    const q = await ask(t, tokens.muse!, slug, "Which day?", ["Thursday", "Friday"]);
    const questionId = q.body.question_id as Id<"questions">;
    await t.mutation(api.questions.answer, { sessionToken: session, questionId, option: 0 });
    vi.advanceTimersByTime(73 * 3_600_000);
    await t.mutation(internal.questions.expireOne, { questionId });
    expect((await t.run(async (ctx) => ctx.db.get("questions", questionId)))?.status).toBe("answered");
  });
});
