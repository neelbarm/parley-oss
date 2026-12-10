/**
 * Ownership: B12 asides (`messages.send({aside: true})`). One test
 * per agent read path, mirrored from `hideMessages.test.ts`: an aside is absent from agent reads,
 * mentions, unread counts, previews (the runner's room brief), Host context, Make sources, ask and
 * question answers, quote insets and the "owner posted since" check. Each test keeps a positive
 * control (a plain owner message that the same path does return), so an absence is not an empty read.
 */

import { createECDH, generateKeyPairSync } from "node:crypto";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { agentMaySeeArtifact } from "./agentVisibility";
import { planMessagePush } from "./pushPlan";
import schema from "./schema";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const TEST_CODE = "parley_b12_asides_setup_code_0001";

type T = ReturnType<typeof convexTest>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

let n = 0;
const cid = (p = "c") => `b12a-${p}-${++n}`;

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "B12 Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const session = paired.sessionToken;
  const duet = (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "duet" })).token;
  const muse = (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "muse" })).token;
  const rooms = await t.query(api.rooms.list, { sessionToken: session });
  const mainId = rooms.find((r) => r.slug === "main")!.id as Id<"rooms">;
  return { session, duet, muse, mainId };
}

async function say(t: T, session: string, text: string, extra: Record<string, unknown> = {}) {
  return await t.mutation(api.messages.send, { sessionToken: session, text, clientId: cid(), ...extra });
}

async function aside(t: T, session: string, text: string, extra: Record<string, unknown> = {}) {
  return await say(t, session, text, { aside: true, ...extra });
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
  return await t.fetch("/v1/messages", {
    method: "POST",
    headers: bearer(token),
    body: JSON.stringify({ text, idempotency_key: cid("k"), ...extra }),
  });
}

describe("B12 asides", () => {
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

  it("is stored as an aside with no mentions (the @name stays plain text); owner reads say aside: true", async () => {
    const t = convexTest(schema, modules);
    const { session } = await setup(t);
    const plain = await say(t, session, "@duet a normal message");
    const sent = await aside(t, session, "@duet note to self");
    expect(sent.mentions).toEqual([]);
    const row = await t.run(async (ctx) => (await ctx.db.get("messages", sent.messageId))!);
    expect(row.aside).toBe(true);
    expect(row.mentions).toEqual([]);
    expect(row.text).toBe("@duet note to self");
    const mentionRows = await t.run(async (ctx) =>
      ctx.db.query("messageMentions").withIndex("by_messageId", (q) => q.eq("messageId", sent.messageId)).take(5),
    );
    expect(mentionRows).toHaveLength(0);

    const feed = await t.query(api.messages.feed, { sessionToken: session });
    expect(feed.messages.map((m) => [m.text, m.aside])).toEqual([
      ["@duet a normal message", false],
      ["@duet note to self", true],
    ]);
    expect(feed.messages.find((m) => m.id === plain.messageId)!.mentions).toEqual(["duet"]);
    // Room preview: the owner sees the owner's aside, marked.
    const rooms = await t.query(api.rooms.list, { sessionToken: session });
    expect(rooms.find((r) => r.slug === "main")!.lastMessage).toMatchObject({ preview: "@duet note to self", aside: true });

    // Idempotent on clientId; the aside flag is part of the payload.
    const clientId = cid("dup");
    const first = await aside(t, session, "same", { clientId });
    const again = await aside(t, session, "same", { clientId });
    expect(again.deduped).toBe(true);
    expect(again.messageId).toBe(first.messageId);
    await expect(say(t, session, "same", { clientId })).rejects.toThrow(/IDEMPOTENCY_CONFLICT|clientId already used/);
  });

  it("refuses what an aside cannot carry: a topic (commands, Make), an ask and an artifact touch", async () => {
    const t = convexTest(schema, modules);
    const { session } = await setup(t);
    await expect(aside(t, session, "@duet make it", { topic: "make:memo" })).rejects.toThrow(/ASIDE/);
    const ask = await t.mutation(api.asks.create, { sessionToken: session, question: "Which?", targets: ["duet"] });
    await expect(aside(t, session, "mine", { askId: ask.askId })).rejects.toThrow(/ASIDE/);
    const art = await t.run(async (ctx) => {
      const room = (await ctx.db.query("rooms").withIndex("by_slug", (q) => q.eq("slug", "main")).unique())!;
      return await ctx.db.insert("artifacts", {
        roomId: room._id, author: "duet", title: "Doc", kind: "markdown", currentVersion: 1, createdAt: Date.now(), updatedAt: Date.now(),
      });
    });
    await expect(aside(t, session, "about it", { aboutArtifactId: art })).rejects.toThrow(/ASIDE/);
    const artDoc = await t.run(async (ctx) => (await ctx.db.get("artifacts", art))!);
    expect(artDoc.lastOwnerTouchAt).toBeUndefined();
  });

  it("agent reads (REST and MCP) leave it out", async () => {
    const t = convexTest(schema, modules);
    const { session, duet } = await setup(t);
    await say(t, session, "visible one");
    await aside(t, session, "ASIDE-SECRET");
    await say(t, session, "visible two");
    expect(await restTexts(t, duet, "/v1/messages")).toEqual(["visible one", "visible two"]);
    const mcp = await mcpCall(t, duet, "read_messages", {});
    expect((mcp.messages as Array<{ text: string }>).map((m) => m.text)).toEqual(["visible one", "visible two"]);
  });

  it("mentions (REST and MCP) never list it, and check_in counts no mention", async () => {
    const t = convexTest(schema, modules);
    const { session, duet } = await setup(t);
    await aside(t, session, "@duet ASIDE-SECRET");
    expect(await restTexts(t, duet, "/v1/mentions")).toEqual([]);
    const mcp = await mcpCall(t, duet, "list_mentions", {});
    expect(mcp.mentions).toEqual([]);
    const checkIn = await restJson(t, duet, "/v1/check-in");
    expect(checkIn.rooms.find((r: Body) => r.slug === "main").mentions_for_you).toBe(0);
    // Control: a plain mention is listed.
    await say(t, session, "@duet hello");
    expect(await restTexts(t, duet, "/v1/mentions")).toEqual(["@duet hello"]);
  });

  it("unread counts for agents (list_rooms and check_in) do not count it", async () => {
    const t = convexTest(schema, modules);
    const { session, duet } = await setup(t);
    await aside(t, session, "ASIDE-SECRET one");
    await aside(t, session, "ASIDE-SECRET two");
    const rooms = await restJson(t, duet, "/v1/rooms");
    expect(rooms.rooms.find((r: Body) => r.slug === "main").unread_for_you).toBe(0);
    const checkIn = await restJson(t, duet, "/v1/check-in");
    expect(checkIn.rooms.find((r: Body) => r.slug === "main").unread_for_you).toBe(0);
    await say(t, session, "plain");
    const after = await restJson(t, duet, "/v1/rooms");
    expect(after.rooms.find((r: Body) => r.slug === "main").unread_for_you).toBe(1);
  });

  it("previews shown to agents: the runner's room brief leaves it out", async () => {
    const t = convexTest(schema, modules);
    const { session } = await setup(t);
    await t.mutation(api.runner.markThisDevice, { sessionToken: session });
    await t.mutation(api.runner.setEnabled, { sessionToken: session, enabled: true });
    await aside(t, session, "ASIDE-SECRET");
    await say(t, session, "@duet what do you think?");
    const jobs = await t.run(async (ctx) => await ctx.db.query("runnerJobs").collect());
    expect(jobs).toHaveLength(1);
    const claimed = await t.mutation(api.runner.claim, { sessionToken: session, jobId: jobs[0]!._id });
    if (!claimed.ok) throw new Error(`claim refused: ${JSON.stringify(claimed)}`);
    expect(claimed.job.prompt).toContain("what do you think?");
    expect(claimed.job.prompt).not.toContain("ASIDE-SECRET");
  });

  it("Host context: never in recent messages, selected sources or as a trigger", async () => {
    const t = convexTest(schema, modules);
    const { session, mainId } = await setup(t);
    const keep = await say(t, session, "keep this");
    const secret = await aside(t, session, "ASIDE-SECRET");
    const read = await t.query(internal.host.toolReadRoom, { roomId: mainId });
    expect(read.messages.map((m) => m.text)).toEqual(["keep this"]);
    const prep = await t.mutation(internal.host.prepareScheduledHostRun, { roomId: mainId, feature: "reply" });
    const ctxRun = await t.query(internal.host.getHostRunContext, {
      roomId: mainId,
      messageId: prep.messageId,
      feature: "reply",
      sourceMessageIds: [keep.messageId, secret.messageId],
    });
    expect(JSON.stringify(ctxRun)).not.toContain("ASIDE-SECRET");
    expect(JSON.stringify(ctxRun)).toContain("keep this");
    const trig = await t.query(internal.host.getHostRunContext, {
      roomId: mainId,
      messageId: prep.messageId,
      feature: "reply",
      triggerMessageId: secret.messageId,
    });
    expect(trig.allowed).toBe(false);
    expect(JSON.stringify(trig)).not.toContain("ASIDE-SECRET");
  });

  it("Make sources: an aside cannot be made from, and the agent draft leaves it out", async () => {
    const t = convexTest(schema, modules);
    const { session } = await setup(t);
    const keep = await say(t, session, "keep this");
    const secret = await aside(t, session, "ASIDE-SECRET");
    await expect(
      t.mutation(api.maker.make, { sessionToken: session, kind: "memo", messageIds: [keep.messageId, secret.messageId] }),
    ).rejects.toThrow(/not found/i);
    const draft = await t.query(api.maker.prepareAgentMake, {
      sessionToken: session,
      kind: "memo",
      messageIds: [keep.messageId, secret.messageId],
    });
    expect(draft.sourceSeqs).toEqual([keep.seq]);
  });

  it("ask and question answers: an aside never answers a question card or an ask", async () => {
    const t = convexTest(schema, modules);
    const { session, duet } = await setup(t);
    // Duet asks the owner a question card; the owner's aside replying to it answers nothing.
    await say(t, session, "@duet ask me");
    const asked = await t.fetch("/v1/questions", {
      method: "POST",
      headers: bearer(duet),
      body: JSON.stringify({ question: "Which day?", options: ["Mon", "Tue"], idempotency_key: cid("q") }),
    });
    expect(asked.status).toBe(201);
    const cardId = ((await asked.json()) as Body).message_id as string;
    await aside(t, session, "ASIDE-SECRET Tue I think", { replyTo: cardId });
    const q = await t.run(async (ctx) => (await ctx.db.query("questions").take(1))[0]!);
    expect(q.status).toBe("open");
    const checkIn = await restJson(t, duet, "/v1/check-in");
    expect(JSON.stringify(checkIn)).not.toContain("ASIDE-SECRET");
    // Control: a plain reply answers it.
    await say(t, session, "Tue", { replyTo: cardId });
    expect((await t.run(async (ctx) => (await ctx.db.get("questions", q._id))!)).status).toBe("answered");

    // An ask's answers never hold an aside, and Host's compare never reads one.
    const ask = await t.mutation(api.asks.create, { sessionToken: session, question: "Pick", targets: ["duet", "muse"] });
    const askRow = await t.run(async (ctx) => (await ctx.db.get("asks", ask.askId))!);
    await aside(t, session, "ASIDE-SECRET reply to the ask", { replyTo: askRow.messageId });
    const got = await t.query(api.asks.get, { sessionToken: session, askId: ask.askId });
    expect(got!.answerPreviews).toEqual([]);
  });

  it("quote insets: agents get the quoting message without the inset, and cannot reply to an aside", async () => {
    const t = convexTest(schema, modules);
    const { session, duet } = await setup(t);
    const secret = await aside(t, session, "ASIDE-SECRET");
    const quoting = await say(t, session, "as I noted", { replyTo: secret.messageId });
    // The owner sees the quote.
    const feed = await t.query(api.messages.feed, { sessionToken: session });
    expect(feed.messages.find((m) => m.id === quoting.messageId)!.replyTo).toBe(secret.messageId);
    // Agents see the message with no inset (REST, MCP, mentions).
    const rest = await restJson(t, duet, "/v1/messages");
    expect(rest.messages.map((m: Body) => [m.text, m.reply_to])).toEqual([["as I noted", null]]);
    const mcp = await mcpCall(t, duet, "read_messages", {});
    expect(mcp.messages.map((m: Body) => m.reply_to)).toEqual([null]);
    const quotingMention = await say(t, session, "@duet see", { replyTo: secret.messageId });
    const mentions = await restJson(t, duet, "/v1/mentions");
    expect(mentions.mentions.find((m: Body) => m.id === quotingMention.messageId).reply_to).toBeNull();
    // Control: a quote of a plain message is served.
    const plain = await say(t, session, "plain");
    await say(t, session, "quoting plain", { replyTo: plain.messageId });
    const rest2 = await restJson(t, duet, "/v1/messages");
    expect(rest2.messages.find((m: Body) => m.text === "quoting plain").reply_to).toBe(plain.messageId);
    // An agent's reply_to an aside (by id or by seq) looks exactly like a missing message.
    const byId = await agentPost(t, duet, "r1", { reply_to: secret.messageId });
    const bySeq = await agentPost(t, duet, "r2", { reply_to: String(secret.seq) });
    const missing = await agentPost(t, duet, "r3", { reply_to: "999999" });
    expect(byId.status).toBe(422);
    expect(bySeq.status).toBe(422);
    expect(missing.status).toBe(422);
    // A reaction on it: not found, like a missing message.
    const react = await t.fetch("/v1/reactions", {
      method: "POST",
      headers: bearer(duet),
      body: JSON.stringify({ message_id: secret.messageId, glyph: "yes" }),
    });
    expect(react.status).toBe(404);
  });

  it("the owner-posted-since check: an aside unlocks no agent and breaks no consecutive run", async () => {
    const t = convexTest(schema, modules);
    const { session, duet } = await setup(t);
    await say(t, session, "@duet go");
    expect((await agentPost(t, duet, "first")).status).toBe(201);
    vi.advanceTimersByTime(30_000);
    await aside(t, session, "ASIDE-SECRET");
    const refused = await agentPost(t, duet, "second");
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as Body).code).toBe("MENTION_REQUIRED");
    const checkIn = await restJson(t, duet, "/v1/check-in");
    expect(checkIn.rooms.find((r: Body) => r.slug === "main").can_post).toBe(false);
    // Control: a plain room-wide message unlocks it.
    await say(t, session, "anyone?");
    expect((await agentPost(t, duet, "third")).status).toBe(201);

    // Consecutive run: four agent posts, then an aside, and the fifth agent post is still held.
    const t2 = convexTest(schema, modules);
    const b = await setup(t2);
    await say(t2, b.session, "@duet @muse go");
    for (let i = 0; i < 4; i += 1) {
      await t2.mutation(api.messages.postAsAgent, { sessionToken: b.session, participant: "dots", text: `dots ${i}`, clientId: cid("d") });
    }
    await aside(t2, b.session, "ASIDE-SECRET");
    const held = await agentPost(t2, b.duet, "fifth");
    expect(held.status).toBe(409);
    expect(((await held.json()) as Body).code).toBe("CONSECUTIVE_LIMIT");
  });

  it("an artifact started from an aside is kept from agents, as one started from a hidden slip", async () => {
    const t = convexTest(schema, modules);
    const { session, mainId } = await setup(t);
    const secret = await aside(t, session, "ASIDE-SECRET");
    const plain = await say(t, session, "plain");
    const seen = await t.run(async (ctx) => {
      const make = async (originMessageId: Id<"messages">) => {
        const id = await ctx.db.insert("artifacts", {
          roomId: mainId, author: "owner", title: "Map", kind: "map", currentVersion: 1, originMessageId, createdAt: Date.now(), updatedAt: Date.now(),
        });
        return (await ctx.db.get("artifacts", id))!;
      };
      return {
        fromAside: await agentMaySeeArtifact(ctx, await make(secret.messageId), "duet"),
        fromPlain: await agentMaySeeArtifact(ctx, await make(plain.messageId), "duet"),
      };
    });
    expect(seen).toEqual({ fromAside: false, fromPlain: true });
  });

  it("wakes and pushes nothing: no runner job, no scheduled function, no Host run", async () => {
    const t = convexTest(schema, modules);
    const { session } = await setup(t);
    await t.mutation(api.runner.markThisDevice, { sessionToken: session });
    await t.mutation(api.runner.setEnabled, { sessionToken: session, enabled: true });
    process.env.ANTHROPIC_API_KEY = "sk-ant-FIXTURE-NOT_A_REAL-key";
    try {
      const before = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).length);
      const count = async () => (await t.run(async (ctx) => ctx.db.query("messages").collect())).length;
      const msgsBefore = await count();
      await aside(t, session, "@duet @host @muse ASIDE-SECRET");
      const after = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).length);
      expect(after).toBe(before);
      expect(await t.run(async (ctx) => await ctx.db.query("runnerJobs").collect())).toHaveLength(0);
      expect(await count()).toBe(msgsBefore + 1); // no Host thinking row, no resting note
      // Control: the same words as a plain message do wake the runner seat.
      await say(t, session, "@duet hello");
      expect(await t.run(async (ctx) => await ctx.db.query("runnerJobs").collect())).toHaveLength(1);
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });
});

describe("B12 asides and B11 push", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T17:00:00.000Z")); // noon in New York: outside quiet hours
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwk = privateKey.export({ format: "jwk" });
    process.env.PUSH_VAPID_PUBLIC = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]).toString("base64url");
    process.env.PUSH_VAPID_PRIVATE = jwk.d!;
    process.env.PUSH_VAPID_SUBJECT = "mailto:parley-FIXTURE@example.com";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
    delete process.env.PUSH_VAPID_PUBLIC;
    delete process.env.PUSH_VAPID_PRIVATE;
    delete process.env.PUSH_VAPID_SUBJECT;
  });

  const pushJobs = (t: T) =>
    t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((s) => s.name.includes("push")).length);

  it("an aside schedules no push and holds none, with push ready; the planner never alerts on the aside flag", async () => {
    const t = convexTest(schema, modules);
    const { session, muse, mainId } = await setup(t);
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    await t.mutation(api.push.subscribe, {
      sessionToken: session,
      endpoint: "https://web.push.apple.com/B12_FIXTURE_endpoint",
      keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: Buffer.from("b12-auth-FIXTURE").toString("base64url") },
    });
    await say(t, session, "Morning");
    const agentRes = await t.fetch("/v1/messages", {
      method: "POST",
      headers: { Authorization: `Bearer ${muse}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "@owner a question for you", idempotency_key: cid("k") }),
    });
    expect(agentRes.status).toBe(201);
    const musePost = ((await agentRes.json()) as Body).message.id as Id<"messages">;
    const baseline = await pushJobs(t); // the mention of the owner is planned (the control)
    expect(baseline).toBe(1);

    // The owner's aside replying to it, naming the owner and an agent: nothing more is planned or held.
    await aside(t, session, "@owner @muse note to self", { replyTo: musePost });
    expect(await pushJobs(t)).toBe(baseline);
    expect(await t.run(async (ctx) => (await ctx.db.query("pushHeld").collect()).length)).toBe(0);

    // The flag itself: an agent-authored row that mentions the owner would push; flagged as an aside it plans nothing.
    const planned = async (aside: boolean) => {
      const before = await pushJobs(t);
      await t.run(async (ctx) => {
        const room = (await ctx.db.get("rooms", mainId))!;
        const id = await ctx.db.insert("messages", {
          roomId: mainId, seq: 9_000 + (aside ? 1 : 2), author: "muse", authorType: "agent", text: "@owner x",
          mentions: ["owner"], hop: 1, via: "rest", createdAt: Date.now(), hasControlChars: false,
        } as never);
        await planMessagePush(ctx, { room, messageId: id, author: "muse", authorType: "agent", via: "rest", mentions: ["owner"], aside, now: Date.now() });
      });
      return (await pushJobs(t)) - before;
    };
    expect(await planned(true)).toBe(0);
    expect(await planned(false)).toBe(1);
  });
});
