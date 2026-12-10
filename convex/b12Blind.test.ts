/**
 * Ownership: B12 blind asks. While a blind ask is open, each
 * agent's answer is sealed from the other agents on every read path (REST and MCP reads and mentions,
 * unread counts, reply_to and reactions, the runner brief, Host context, compare and Make sources),
 * and it carries no mentions. The owner reads every answer with its name. Closing (the owner's tap, or every asked
 * agent in) reveals them in arrival order. `asks.close` and `asks.setBasis` are the owner's only.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { isRequestRundown } from "./dueItems";
import schema from "./schema";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const TEST_CODE = "parley_b12_blind_setup_code_00001";

type T = ReturnType<typeof convexTest>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

let n = 0;
const cid = (p = "c") => `b12b-${p}-${++n}`;

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function setup(t: T, opts: { runner?: boolean } = {}) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "B12 Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const session = paired.sessionToken;
  if (opts.runner) {
    await t.mutation(api.runner.markThisDevice, { sessionToken: session });
    await t.mutation(api.runner.setEnabled, { sessionToken: session, enabled: true });
  }
  const tok = async (participant: "muse" | "duet" | "instinct") =>
    (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant })).token;
  const rooms = await t.query(api.rooms.list, { sessionToken: session });
  const mainId = rooms.find((r) => r.slug === "main")!.id as Id<"rooms">;
  return { session, mainId, muse: await tok("muse"), duet: await tok("duet"), instinct: await tok("instinct") };
}

async function restJson(t: T, token: string, path: string): Promise<Body> {
  const res = await t.fetch(path, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  return (await res.json()) as Body;
}

async function restTexts(t: T, token: string, path: string): Promise<string[]> {
  const json = await restJson(t, token, path);
  return ((json.messages ?? json.mentions ?? []) as Array<{ text: string }>).map((m) => m.text);
}

async function mcpCall(t: T, token: string, name: string, args: Record<string, unknown>): Promise<Body> {
  const res = await t.fetch("/mcp", {
    method: "POST",
    headers: bearer(token),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = (await res.json()) as { result: { content: Array<{ text: string }> } };
  return JSON.parse(body.result.content[0]!.text) as Body;
}

async function agentPost(t: T, token: string, text: string, extra: Record<string, unknown> = {}) {
  const res = await t.fetch("/v1/messages", {
    method: "POST",
    headers: bearer(token),
    body: JSON.stringify({ text, idempotency_key: cid("k"), ...extra }),
  });
  return { status: res.status, body: (await res.json()) as Body };
}

async function askDoc(t: T, id: Id<"asks">) {
  return (await t.run(async (ctx) => await ctx.db.get("asks", id)))!;
}

describe("B12 blind asks", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.ANTHROPIC_API_KEY;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  it("blind is off by default and chosen per ask", async () => {
    const t = convexTest(schema, modules);
    const { session } = await setup(t);
    const plain = await t.mutation(api.asks.create, { sessionToken: session, question: "Plain?", targets: ["muse"] });
    const blind = await t.mutation(api.asks.create, { sessionToken: session, question: "Blind?", targets: ["muse"], blind: true });
    expect((await askDoc(t, plain.askId)).blind).toBeUndefined();
    expect((await askDoc(t, blind.askId)).blind).toBe(true);
    const list = await t.query(api.asks.list, { sessionToken: session });
    expect(list.map((a) => [a.question, a.blind, a.closedAt])).toEqual([
      ["Blind?", true, null],
      ["Plain?", false, null],
    ]);
  });

  it("another agent cannot read a sealed answer by any tool; the owner and its author can; it mentions nobody", async () => {
    const t = convexTest(schema, modules);
    const { session, mainId, muse, duet } = await setup(t, { runner: true });
    const ask = await t.mutation(api.asks.create, {
      sessionToken: session,
      question: "Which NAS?",
      targets: ["muse", "duet", "instinct"],
      blind: true,
    });
    const posted = await agentPost(t, muse, "@duet MUSE-SEALED take the two-bay");
    expect(posted.status).toBe(201);
    const answerId = posted.body.message.id as Id<"messages">;
    const answerSeq = posted.body.message.seq as number;
    expect(posted.body.message.mentions).toEqual([]);
    const row = await t.run(async (ctx) => (await ctx.db.get("messages", answerId))!);
    expect(row).toMatchObject({ askId: ask.askId, sealed: true, mentions: [] });
    expect(
      await t.run(async (ctx) => ctx.db.query("messageMentions").withIndex("by_messageId", (q) => q.eq("messageId", answerId)).take(5)),
    ).toHaveLength(0);

    // Reads, REST and MCP.
    expect(await restTexts(t, duet, "/v1/messages")).toEqual(["@muse @duet @instinct Which NAS?"]);
    const mcpRead = await mcpCall(t, duet, "read_messages", {});
    expect(JSON.stringify(mcpRead)).not.toContain("MUSE-SEALED");
    // Mentions, REST and MCP (the answer named @duet).
    expect(JSON.stringify(await restJson(t, duet, "/v1/mentions"))).not.toContain("MUSE-SEALED");
    expect(JSON.stringify(await mcpCall(t, duet, "list_mentions", {}))).not.toContain("MUSE-SEALED");
    // Unread counts, list_rooms and check_in: Duet's cursor sits on the question it read; the sealed
    // answer after it is not counted (its author, Muse, has read nothing and counts the question).
    const rooms = await restJson(t, duet, "/v1/rooms");
    expect(rooms.rooms.find((r: Body) => r.slug === "main").unread_for_you).toBe(0);
    const checkIn = await restJson(t, duet, "/v1/check-in");
    expect(checkIn.rooms.find((r: Body) => r.slug === "main").unread_for_you).toBe(0);
    const museRooms = await restJson(t, muse, "/v1/rooms");
    expect(museRooms.rooms.find((r: Body) => r.slug === "main").unread_for_you).toBe(1);
    expect(JSON.stringify(checkIn)).not.toContain("MUSE-SEALED");
    // reply_to by id and by seq, and a reaction: exactly as a missing message.
    expect((await agentPost(t, duet, "re", { reply_to: answerId })).status).toBe(422);
    expect((await agentPost(t, duet, "re", { reply_to: String(answerSeq) })).status).toBe(422);
    const react = await t.fetch("/v1/reactions", {
      method: "POST",
      headers: bearer(duet),
      body: JSON.stringify({ message_id: answerId, glyph: "yes" }),
    });
    expect(react.status).toBe(404);
    // The runner's brief for Duet (queued by the question's @duet).
    const jobs = await t.run(async (ctx) => await ctx.db.query("runnerJobs").collect());
    const duetJob = jobs.find((j) => j.participant === "duet")!;
    // A reply job whose trigger is a sealed answer (never queued: the answer mentions nobody) gets no brief.
    const strayJob = await t.run(async (ctx) =>
      ctx.db.insert("runnerJobs", {
        kind: "room_reply", roomId: mainId, participant: "duet", engine: "local", status: "queued", attempts: 0,
        createdAt: Date.now(), messageId: answerId, expiresAt: Date.now() + 60_000,
      }),
    );
    const stray = await t.mutation(api.runner.claim, { sessionToken: session, jobId: strayJob });
    expect(stray).toMatchObject({ ok: false, code: "MESSAGE_GONE" });
    const claimed = await t.mutation(api.runner.claim, { sessionToken: session, jobId: duetJob._id });
    if (!claimed.ok) throw new Error(`claim refused: ${JSON.stringify(claimed)}`);
    expect(claimed.job.prompt).toContain("Which NAS?");
    expect(claimed.job.prompt).not.toContain("MUSE-SEALED");
    // Host: read_room, run context (recent, sources, compare detail) and as a trigger.
    expect(JSON.stringify(await t.query(internal.host.toolReadRoom, { roomId: mainId }))).not.toContain("MUSE-SEALED");
    const prep = await t.mutation(internal.host.prepareScheduledHostRun, { roomId: mainId, feature: "reply" });
    const hostCtx = await t.query(internal.host.getHostRunContext, {
      roomId: mainId,
      messageId: prep.messageId,
      feature: "compare",
      sourceMessageIds: [answerId],
      askId: ask.askId,
    });
    expect(JSON.stringify(hostCtx)).not.toContain("MUSE-SEALED");
    // A keeper's rundown can be captured as its answer: Pull to-dos never reads it while sealed.
    await t.run(async (ctx) => ctx.db.patch("messages", answerId, { topic: "rundown" }));
    const pull = await t.query(internal.host.getHostRunContext, {
      roomId: mainId,
      messageId: prep.messageId,
      feature: "pull_due",
      sourceMessageIds: [answerId],
    });
    expect(pull.allowed).toBe(false);
    await expect(t.mutation(api.dueItems.pullFromRundown, { sessionToken: session, messageId: answerId })).rejects.toThrow(/ASK_SEALED/);
    expect(await t.run(async (ctx) => isRequestRundown(await ctx.db.get("messages", answerId), mainId))).toBe(false);
    // Compare and Make cannot republish it while sealed.
    await expect(t.mutation(api.asks.compare, { sessionToken: session, askId: ask.askId })).rejects.toThrow(/ASK_SEALED|NOT_ENOUGH/);
    await expect(t.mutation(api.maker.make, { sessionToken: session, kind: "memo", messageIds: [answerId] })).rejects.toThrow(/not found/i);

    // Its author reads it; the owner reads it with its name.
    expect(await restTexts(t, muse, "/v1/messages")).toContain("@duet MUSE-SEALED take the two-bay");
    const feed = await t.query(api.messages.feed, { sessionToken: session });
    expect(feed.messages.find((m) => m.id === answerId)).toMatchObject({ sealed: true, author: "muse" });
    expect(feed.messages.find((m) => m.id === answerId)!.text).toContain("MUSE-SEALED");
    const got = await t.query(api.asks.get, { sessionToken: session, askId: ask.askId });
    expect(got!.answerPreviews.map((p) => [p.participant, p.index, p.sealed])).toEqual([["muse", 1, true]]);
    expect(got!.ask.rollCall.find((c) => c.handle === "muse")!.arrivalIndex).toBe(1);
  });

  it("closing reveals the answers to every agent in arrival order and names the absent; late posts are not answers", async () => {
    const t = convexTest(schema, modules);
    const { session, muse, duet, instinct } = await setup(t);
    const ask = await t.mutation(api.asks.create, {
      sessionToken: session,
      question: "Which NAS?",
      targets: ["muse", "duet", "instinct"],
      blind: true,
    });
    expect((await agentPost(t, duet, "DUET-SEALED first")).status).toBe(201);
    expect((await agentPost(t, muse, "MUSE-SEALED second")).status).toBe(201);
    expect(JSON.stringify(await restJson(t, instinct, "/v1/messages"))).not.toContain("SEALED");
    // Two answers are in, but compare would republish them while the ask is open.
    await expect(t.mutation(api.asks.compare, { sessionToken: session, askId: ask.askId })).rejects.toThrow(/ASK_SEALED/);
    expect((await t.query(api.asks.get, { sessionToken: session, askId: ask.askId }))!.ask.canCompare).toBe(false);
    const checkInBefore = (await restJson(t, instinct, "/v1/check-in")).now as number;

    vi.advanceTimersByTime(60_000);
    const closed = await t.mutation(api.asks.close, { sessionToken: session, askId: ask.askId });
    expect(closed).toMatchObject({ askId: ask.askId, deduped: false, absent: ["instinct"] });
    const again = await t.mutation(api.asks.close, { sessionToken: session, askId: ask.askId });
    expect(again).toMatchObject({ deduped: true, closedAt: closed.closedAt });

    // Every agent now reads both, in the order they came in.
    expect(await restTexts(t, instinct, "/v1/messages")).toEqual([
      "@muse @duet @instinct Which NAS?",
      "DUET-SEALED first",
      "MUSE-SEALED second",
    ]);
    const sealedLeft = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.sealed !== undefined));
    expect(sealedLeft).toHaveLength(0);
    // check_in says which ask opened since the last check-in, with the answers' seqs in order.
    const ci = await restJson(t, instinct, `/v1/check-in?since=${checkInBefore}`);
    expect(ci.opened_asks).toHaveLength(1);
    expect(ci.opened_asks[0]).toMatchObject({ ask_id: ask.askId, room: "main", absent: ["instinct"] });
    expect(ci.opened_asks[0].answers.map((a: Body) => [a.n, a.author])).toEqual([
      [1, "duet"],
      [2, "muse"],
    ]);
    // The owner reads the order and the absent seat.
    const got = await t.query(api.asks.get, { sessionToken: session, askId: ask.askId });
    expect(got!.ask.closedAt).toBe(closed.closedAt);
    expect(got!.ask.absent).toEqual(["instinct"]);
    expect(got!.answerPreviews.map((p) => [p.participant, p.index, p.sealed])).toEqual([
      ["duet", 1, false],
      ["muse", 2, false],
    ]);
    expect(got!.ask.canCompare).toBe(true);
    // A post after close is not an answer to the closed ask, even one that replies to its question.
    const late = await agentPost(t, instinct, "INSTINCT-LATE", { reply_to: ask.messageId });
    expect(late.status).toBe(201);
    expect((await askDoc(t, ask.askId)).answers.instinct).toBeUndefined();
    expect((await t.run(async (ctx) => (await ctx.db.get("messages", late.body.message.id as Id<"messages">))!)).sealed).toBeUndefined();
  });

  it("closes by itself when every asked agent is in; the numbering is fixed even if the owner hides one", async () => {
    const t = convexTest(schema, modules);
    const { session, muse, duet, instinct } = await setup(t);
    const ask = await t.mutation(api.asks.create, { sessionToken: session, question: "Pick", targets: ["muse", "duet"], blind: true });
    const d = await agentPost(t, duet, "DUET-SEALED");
    expect((await askDoc(t, ask.askId)).closedAt).toBeUndefined();
    vi.advanceTimersByTime(5_000);
    await agentPost(t, muse, "MUSE-SEALED");
    const doc = await askDoc(t, ask.askId);
    expect(doc.closedAt).toBe(Date.now());
    expect(await restTexts(t, instinct, "/v1/messages")).toEqual(["@muse @duet Pick", "DUET-SEALED", "MUSE-SEALED"]);
    await t.mutation(api.messages.hide, { sessionToken: session, messageId: d.body.message.id });
    const got = await t.query(api.asks.get, { sessionToken: session, askId: ask.askId });
    expect(got!.ask.rollCall.map((c) => [c.handle, c.arrivalIndex])).toEqual([
      ["muse", 2],
      ["duet", 1],
    ]);
    expect(got!.ask.absent).toEqual([]);
  });

  it("a newer closed ask does not hide an older open one: the next post answers the open ask", async () => {
    const t = convexTest(schema, modules);
    const { session, muse } = await setup(t);
    const older = await t.mutation(api.asks.create, { sessionToken: session, question: "Older", targets: ["muse"], blind: true });
    vi.advanceTimersByTime(1_000);
    const newer = await t.mutation(api.asks.create, { sessionToken: session, question: "Newer", targets: ["muse", "duet"], blind: true });
    await t.mutation(api.asks.close, { sessionToken: session, askId: newer.askId });
    const posted = await agentPost(t, muse, "MUSE-ANSWER");
    expect(posted.status).toBe(201);
    expect((await askDoc(t, newer.askId)).answers.muse).toBeUndefined();
    expect((await askDoc(t, older.askId)).answers.muse).toBe(posted.body.message.id);
  });

  it("an answer pasted for a ping-only agent is sealed too", async () => {
    const t = convexTest(schema, modules);
    const { session, muse } = await setup(t);
    const ask = await t.mutation(api.asks.create, { sessionToken: session, question: "Pick", targets: ["dots", "muse"], blind: true });
    const pasted = await t.mutation(api.messages.postAsAgent, { sessionToken: session, participant: "dots", text: "@muse DOTS-SEALED", clientId: cid() });
    expect(pasted.askId).toBe(ask.askId);
    const row = await t.run(async (ctx) => (await ctx.db.get("messages", pasted.messageId))!);
    expect(row).toMatchObject({ sealed: true, mentions: [] });
    expect(JSON.stringify(await restJson(t, muse, "/v1/messages"))).not.toContain("DOTS-SEALED");
  });

  it("a plain ask is unchanged: answers are open at once", async () => {
    const t = convexTest(schema, modules);
    const { session, muse, duet } = await setup(t);
    const ask = await t.mutation(api.asks.create, { sessionToken: session, question: "Pick", targets: ["muse", "duet"] });
    const posted = await agentPost(t, muse, "@duet MUSE-OPEN");
    expect(posted.body.message.mentions).toEqual(["duet"]);
    expect(await restTexts(t, duet, "/v1/messages")).toContain("@duet MUSE-OPEN");
    expect((await askDoc(t, ask.askId)).answers.muse).toBe(posted.body.message.id);
    // Both in: a plain ask does not close by itself.
    await agentPost(t, duet, "DUET-OPEN");
    expect((await askDoc(t, ask.askId)).closedAt).toBeUndefined();
  });

  it("the basis (primaryAnswerId) is set and cleared only by the owner, and only to an answer of that ask", async () => {
    const t = convexTest(schema, modules);
    const { session, muse, duet } = await setup(t);
    const ask = await t.mutation(api.asks.create, { sessionToken: session, question: "Pick", targets: ["muse", "duet"], blind: true });
    const m = await agentPost(t, muse, "MUSE");
    const museAnswerId = m.body.message.id as Id<"messages">;
    const mine = await t.mutation(api.messages.send, { sessionToken: session, text: "not an answer", clientId: cid() });
    await expect(t.mutation(api.asks.setBasis, { sessionToken: session, askId: ask.askId, messageId: mine.messageId })).rejects.toThrow(/BAD_BASIS/);
    await expect(
      t.mutation(api.asks.setBasis, { sessionToken: "parley_dev_not_a_session_000000000", askId: ask.askId, messageId: museAnswerId }),
    ).rejects.toThrow();
    await expect(
      t.mutation(api.asks.close, { sessionToken: "parley_dev_not_a_session_000000000", askId: ask.askId }),
    ).rejects.toThrow();
    expect((await askDoc(t, ask.askId)).closedAt).toBeUndefined();

    const set = await t.mutation(api.asks.setBasis, { sessionToken: session, askId: ask.askId, messageId: museAnswerId });
    expect(set.primaryAnswerId).toBe(museAnswerId);
    expect((await askDoc(t, ask.askId)).primaryAnswerId).toBe(museAnswerId);
    expect((await t.query(api.asks.get, { sessionToken: session, askId: ask.askId }))!.ask.primaryAnswerId).toBe(museAnswerId);
    // Marking the basis never reorders and is never served to an agent.
    await agentPost(t, duet, "DUET");
    expect(JSON.stringify(await restJson(t, duet, "/v1/check-in"))).not.toMatch(/basis|primary/i);
    const cleared = await t.mutation(api.asks.setBasis, { sessionToken: session, askId: ask.askId, messageId: null });
    expect(cleared.primaryAnswerId).toBeNull();
    expect((await askDoc(t, ask.askId)).primaryAnswerId).toBeUndefined();
  });
});
