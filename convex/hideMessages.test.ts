/**
 * Ownership: Tests for owner message hiding (`messages.hide` / `unhide` / `listHidden`) and that
 * hidden messages are excluded from the owner feed, agent REST + MCP reads, mentions, Host context
 * and `read_room`, unread counts and room previews (`convex/hideMessages.test.ts`).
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
const TEST_CODE = "parley_hide_messages_setup_12345";

type T = ReturnType<typeof convexTest>;

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, {
    setupCode: TEST_CODE,
    deviceName: "Hide Mac",
    platform: "mac",
  });
  if (!paired.ok) throw new Error("Pairing failed");
  const session = paired.sessionToken;
  const duet = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "duet" });
  return { session, duetToken: duet.token };
}

async function restTexts(t: T, token: string, path: string): Promise<string[]> {
  const res = await t.fetch(path, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  const json = (await res.json()) as { messages?: Array<{ text: string }>; mentions?: Array<{ text: string }> };
  return (json.messages ?? json.mentions ?? []).map((m) => m.text);
}

async function mcpCall(t: T, token: string, name: string, args: Record<string, unknown>) {
  const res = await t.fetch("/mcp", {
    method: "POST",
    headers: bearer(token),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = (await res.json()) as { result: { content: Array<{ text: string }> } };
  return JSON.parse(body.result.content[0]!.text) as Record<string, unknown>;
}

describe("Owner hides messages", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.ANTHROPIC_API_KEY;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  it("hidden messages leave the feed, agent reads, mentions, Host reads, unread counts and previews; unhide restores", async () => {
    const t = convexTest(schema, modules);
    const { session, duetToken } = await setup(t);

    const keep = await t.mutation(api.messages.send, { sessionToken: session, text: "@duet keep this", clientId: "c-keep" });
    const secret = await t.mutation(api.messages.send, { sessionToken: session, text: "@duet SECRET smoke noise", clientId: "c-secret" });
    const agentNoise = await t.mutation(api.messages.postAsAgent, { sessionToken: session, participant: "dots", text: "dots noise", clientId: "c-dots" });

    const rooms0 = await t.query(api.rooms.list, { sessionToken: session });
    const main0 = rooms0.find((r) => r.slug === "main")!;
    expect(main0.lastMessage?.preview).toBe("dots noise");
    expect(main0.unreadCount).toBe(1);

    await t.mutation(api.messages.hide, { sessionToken: session, messageId: secret.messageId });
    await t.mutation(api.messages.hide, { sessionToken: session, messageId: agentNoise.messageId });
    // Idempotent
    const again = await t.mutation(api.messages.hide, { sessionToken: session, messageId: secret.messageId });
    expect(again.hiddenAt).toBeGreaterThan(0);

    // Owner feed (all three branches)
    const feed = await t.query(api.messages.feed, { sessionToken: session });
    expect(feed.messages.map((m) => m.text)).toEqual(["@duet keep this"]);
    const after = await t.query(api.messages.feed, { sessionToken: session, afterSeq: 0 });
    expect(after.messages.map((m) => m.text)).toEqual(["@duet keep this"]);
    const before = await t.query(api.messages.feed, { sessionToken: session, beforeSeq: 1000 });
    expect(before.messages.map((m) => m.text)).toEqual(["@duet keep this"]);
    // Page limits count visible rows only
    const one = await t.query(api.messages.feed, { sessionToken: session, limit: 1 });
    expect(one.messages).toHaveLength(1);
    expect(one.hasMore).toBe(false);

    // Room preview + owner unread count
    const rooms1 = await t.query(api.rooms.list, { sessionToken: session });
    const main1 = rooms1.find((r) => r.slug === "main")!;
    expect(main1.lastMessage?.preview).toBe("@duet keep this");
    expect(main1.unreadCount).toBe(0);

    // Agent unread (before any read moves the cursor) + REST reads + mentions
    const roomsRes = await t.fetch("/v1/rooms", { headers: { Authorization: `Bearer ${duetToken}` } });
    const agentRooms = (await roomsRes.json()) as { rooms: Array<{ slug: string; unread_for_you: number }> };
    expect(agentRooms.rooms.find((r) => r.slug === "main")!.unread_for_you).toBe(1);
    expect(await restTexts(t, duetToken, "/v1/messages")).toEqual(["@duet keep this"]);
    expect(await restTexts(t, duetToken, "/v1/mentions")).toEqual(["@duet keep this"]);

    // Agent MCP reads
    const mcpRead = await mcpCall(t, duetToken, "read_messages", {});
    expect((mcpRead.messages as Array<{ text: string }>).map((m) => m.text)).toEqual(["@duet keep this"]);
    const mcpMentions = await mcpCall(t, duetToken, "list_mentions", {});
    expect((mcpMentions.mentions as Array<{ text: string }>).map((m) => m.text)).toEqual(["@duet keep this"]);

    // Host read_room + run context
    const roomId = main1.id;
    const hostRead = await t.query(internal.host.toolReadRoom, { roomId });
    expect(hostRead.messages.map((m) => m.text)).toEqual(["@duet keep this"]);
    const hostByAgent = await t.query(internal.host.toolReadRoom, { roomId, agent: "dots" });
    expect(hostByAgent.messages).toHaveLength(0);
    const prep = await t.mutation(internal.host.prepareScheduledHostRun, { roomId, feature: "reply" });
    const hostCtx = await t.query(internal.host.getHostRunContext, {
      roomId,
      messageId: prep.messageId,
      feature: "reply",
      sourceMessageIds: [keep.messageId, secret.messageId],
    });
    const contextText = JSON.stringify(hostCtx);
    expect(contextText).not.toContain("SECRET");
    expect(contextText).not.toContain("dots noise");
    expect(contextText).toContain("keep this");
    const hiddenTrigger = await t.query(internal.host.getHostRunContext, {
      roomId,
      messageId: prep.messageId,
      feature: "reply",
      triggerMessageId: secret.messageId,
    });
    expect(hiddenTrigger.allowed).toBe(false);
    expect(JSON.stringify(hiddenTrigger)).not.toContain("SECRET");

    // listHidden: per room and across rooms, most recently hidden first
    const hiddenMain = await t.query(api.messages.listHidden, {
      sessionToken: session,
      roomId,
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(hiddenMain.page.map((m) => m.id)).toEqual([agentNoise.messageId, secret.messageId]);
    const hiddenAll = await t.query(api.messages.listHidden, {
      sessionToken: session,
      paginationOpts: { numItems: 1, cursor: null },
    });
    expect(hiddenAll.page).toHaveLength(1);
    expect(hiddenAll.isDone).toBe(false);

    // Unhide restores everywhere
    expect((await t.mutation(api.messages.unhide, { sessionToken: session, messageId: secret.messageId })).unhidden).toBe(true);
    expect((await t.mutation(api.messages.unhide, { sessionToken: session, messageId: secret.messageId })).unhidden).toBe(false);
    const restored = await t.query(api.messages.feed, { sessionToken: session });
    // (the trailing Host row is the thinking placeholder from prepareScheduledHostRun above)
    expect(restored.messages.map((m) => m.text).slice(0, 2)).toEqual(["@duet keep this", "@duet SECRET smoke noise"]);
    expect(await restTexts(t, duetToken, "/v1/mentions?since=0")).toEqual(["@duet keep this", "@duet SECRET smoke noise"]);
  });

  it("a hidden mention no longer lets the agent post; a hidden ask captures nothing; reply_to hides existence", async () => {
    const t = convexTest(schema, modules);
    const { session, duetToken } = await setup(t);
    const post = async (text: string, extra: Record<string, unknown> = {}) =>
      t.fetch("/v1/messages", {
        method: "POST",
        headers: bearer(duetToken),
        body: JSON.stringify({ text, idempotency_key: `k-${text}-${Math.random()}`, ...extra }),
      });

    // Loop rules: the owner's @duet mention authorises a post only while it is visible.
    const ask = await t.mutation(api.messages.send, { sessionToken: session, text: "@duet do X", clientId: "c-x" });
    await t.mutation(api.messages.hide, { sessionToken: session, messageId: ask.messageId });
    const denied = await post("replying to hidden");
    expect(denied.status).toBeGreaterThanOrEqual(400);
    expect(((await denied.json()) as { code?: string }).code).toBe("MENTION_REQUIRED");
    await t.mutation(api.messages.unhide, { sessionToken: session, messageId: ask.messageId });
    expect((await post("now allowed")).status).toBe(201);

    // reply_to: hidden id and hidden seq look exactly like a missing message.
    const secret = await t.mutation(api.messages.send, { sessionToken: session, text: "@duet SECRET", clientId: "c-s" });
    await t.mutation(api.messages.hide, { sessionToken: session, messageId: secret.messageId });
    const feedAll = await t.query(api.messages.listHidden, { sessionToken: session, paginationOpts: { numItems: 5, cursor: null } });
    const hiddenSeq = feedAll.page.find((m) => m.id === secret.messageId)!.seq;
    const byId = await post("r1", { reply_to: secret.messageId });
    const bySeq = await post("r2", { reply_to: String(hiddenSeq) });
    const missing = await post("r3", { reply_to: "999999" });
    expect(byId.status).toBe(bySeq.status);
    expect(bySeq.status).toBe(missing.status);

    // Asks: a hidden question captures no answers, even through its explicit askId.
    const created = await t.mutation(api.asks.create, { sessionToken: session, question: "Hidden question?", targets: ["duet"] });
    const askRow = await t.run(async (ctx) => (await ctx.db.get("asks", created.askId))!);
    await t.mutation(api.messages.hide, { sessionToken: session, messageId: askRow.messageId });
    const stray = await t.mutation(api.messages.postAsAgent, { sessionToken: session, participant: "duet", text: "unrelated chatter", clientId: "c-st" });
    expect(stray.askId).toBeNull();
    const explicit = await t.mutation(api.messages.postAsAgent, { sessionToken: session, participant: "duet", text: "explicit", askId: created.askId, clientId: "c-ex" });
    expect(explicit.askId).toBeNull();
    expect(Object.keys((await t.run(async (ctx) => (await ctx.db.get("asks", created.askId))!)).answers)).toEqual([]);
    // Unhidden, the same agent post is captured as the answer.
    await t.mutation(api.messages.unhide, { sessionToken: session, messageId: askRow.messageId });
    const answered = await t.mutation(api.messages.postAsAgent, { sessionToken: session, participant: "duet", text: "real answer", clientId: "c-an" });
    expect(answered.askId).toBe(created.askId);
  });

  it("refuses non-owner callers and mismatched rooms", async () => {
    const t = convexTest(schema, modules);
    const { session } = await setup(t);
    const msg = await t.mutation(api.messages.send, { sessionToken: session, text: "hello", clientId: "c1" });
    await expect(
      t.mutation(api.messages.hide, { sessionToken: "parley_dev_not_a_session_000000000", messageId: msg.messageId }),
    ).rejects.toThrow();
    const other = await t.mutation(api.rooms.create, { sessionToken: session, name: "Other", members: ["duet"] });
    await expect(
      t.mutation(api.messages.hide, { sessionToken: session, messageId: msg.messageId, roomId: other.id as Id<"rooms"> }),
    ).rejects.toThrow(/not found/i);
    // Works in archived rooms too.
    const inOther = await t.mutation(api.messages.send, { sessionToken: session, roomId: other.id, text: "x", clientId: "c2" });
    await t.mutation(api.rooms.archive, { sessionToken: session, roomId: other.id });
    const res = await t.mutation(api.messages.hide, { sessionToken: session, messageId: inOther.messageId });
    expect(res.roomId).toBe(other.id);
  });
});
