/**
 * Ownership: Whole-backend audit fixes (`convex/auditFixes.test.ts`). One block per finding; each
 * test failed before its fix.
 */

import { convexTest } from "convex-test";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { runHostTurn, type HostLlmClient } from "./hostEngine";
import { handleMcpRequest } from "./mcp";
import { getFileSigningSecret, signScopedToken, verifyScopedToken } from "./signedTokens";
import schema from "./schema";
import { sha256Hex } from "./validation";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const TEST_CODE = "parley_audit_fixes_setup_12345";

async function pair(t: ReturnType<typeof convexTest>): Promise<string> {
  const paired = await t.mutation(api.auth.pairDevice, {
    setupCode: TEST_CODE,
    deviceName: "Audit Mac",
    platform: "mac",
  });
  if (!paired.ok) throw new Error("Pairing failed");
  return paired.sessionToken;
}

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function agentToken(
  t: ReturnType<typeof convexTest>,
  session: string,
  participant: "duet" | "muse" | "instinct" | "dots",
): Promise<string> {
  return (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant })).token;
}

/** An ActionCtx over convex-test that counts the function calls an HTTP action would make. */
function countingCtx(t: ReturnType<typeof convexTest>): { ctx: ActionCtx; calls: string[]; names: string[] } {
  const calls: string[] = [];
  const names: string[] = [];
  const runQ = t.query as unknown as (ref: unknown, args: unknown) => Promise<unknown>;
  const runM = t.mutation as unknown as (ref: unknown, args: unknown) => Promise<unknown>;
  const ctx = {
    runQuery: (ref: unknown, args: unknown) => {
      calls.push("query");
      return runQ(ref, args);
    },
    runMutation: (ref: unknown, args: unknown) => {
      calls.push("mutation");
      names.push(getFunctionName(ref as Parameters<typeof getFunctionName>[0]));
      return runM(ref, args);
    },
  } as unknown as ActionCtx;
  return { ctx, calls, names };
}

async function mainRoomId(t: ReturnType<typeof convexTest>): Promise<Id<"rooms">> {
  return await t.run(async (ctx) => {
    const rooms = await ctx.db.query("rooms").take(50);
    const room = rooms.find((r) => (r as { slug?: string }).slug === "main");
    if (!room) throw new Error("no main room");
    return room._id as Id<"rooms">;
  });
}

describe("whole-backend audit fixes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.ANTHROPIC_API_KEY;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("#1 upload cleanup reads only never-finalized uploads, not every finalized row", async () => {
    const t = convexTest(schema, modules);
    await pair(t);
    const roomId = await mainRoomId(t);
    const now = Date.now();
    await t.run(async (ctx) => {
      for (let i = 0; i < 40; i += 1) {
        await ctx.db.insert("uploads", {
          roomId,
          attributedTo: "owner",
          filedBy: "owner",
          filename: `done-${i}.md`,
          declaredMime: "text/markdown",
          size: 10,
          sha256: `f${i}`,
          expiresAt: now - 3 * 60 * 60 * 1000 - i,
          usedAt: now - 3 * 60 * 60 * 1000,
          createdAt: now - 3 * 60 * 60 * 1000,
        });
      }
      await ctx.db.insert("uploads", {
        roomId,
        attributedTo: "owner",
        filedBy: "owner",
        filename: "abandoned.md",
        declaredMime: "text/markdown",
        size: 10,
        sha256: "abandoned",
        expiresAt: now - 2 * 60 * 60 * 1000,
        createdAt: now - 2 * 60 * 60 * 1000,
      });
    });
    const res = await t.mutation(internal.uploads.cleanupExpiredUploads, {});
    expect(res.deletedUploads).toBe(1);
    expect(res.scanned).toBe(1);
    const left = await t.run(async (ctx) => (await ctx.db.query("uploads").take(100)).length);
    expect(left).toBe(40);
  });

  it("#2 owner mutations never patch the device doc; lastSeenAt lives in deviceSeen", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const deviceBefore = await t.run(async (ctx) => await ctx.db.query("devices").first());
    vi.setSystemTime(Date.now() + 61_000);
    await t.mutation(api.messages.markRead, { sessionToken: session, seq: 0 });
    vi.setSystemTime(Date.now() + 61_000);
    await t.mutation(api.messages.markRead, { sessionToken: session, seq: 0 });
    const deviceAfter = await t.run(async (ctx) => await ctx.db.query("devices").first());
    expect(deviceAfter).toEqual(deviceBefore);
    const seen = await t.run(async (ctx) => await ctx.db.query("deviceSeen").take(5));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.lastSeenAt).toBe(Date.now());
    const info = await t.query(api.auth.sessionInfo, { sessionToken: session });
    expect(info.lastSeenAt).toBe(Date.now());
    const list = await t.query(api.auth.listDevices, { sessionToken: session });
    expect(list.devices[0]!.lastSeenAt).toBe(Date.now());
    // Throttled: another call 10 s later writes nothing.
    const seenAt = Date.now();
    vi.setSystemTime(seenAt + 10_000);
    await t.mutation(api.messages.markRead, { sessionToken: session, seq: 0 });
    const after = await t.run(async (ctx) => (await ctx.db.get("deviceSeen", seen[0]!._id))!.lastSeenAt);
    expect(after).toBe(seenAt);
  });

  it("#3 an MCP tool call costs one function call besides the HTTP action (no pre-auth query)", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const token = await agentToken(t, session, "duet");
    const { ctx, calls } = countingCtx(t);
    const res = await handleMcpRequest(
      ctx,
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "check_in", arguments: {} } },
      await sha256Hex(token),
    );
    expect(res.status).toBe(200);
    expect(calls).toEqual(["mutation"]);

    // A bad token still gets HTTP 401 with zero writes.
    const bad = countingCtx(t);
    const before = await t.run(async (c) => (await c.db.query("rateEvents").take(500)).length);
    const res401 = await handleMcpRequest(
      bad.ctx,
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "check_in", arguments: {} } },
      await sha256Hex("not-a-real-token-at-all"),
    );
    expect(res401.status).toBe(401);
    expect(res401.headers.get("WWW-Authenticate")).toBe("Bearer");
    const after = await t.run(async (c) => (await c.db.query("rateEvents").take(500)).length);
    expect(after).toBe(before);

    // initialize still names the caller.
    const init = countingCtx(t);
    const initRes = await handleMcpRequest(
      init.ctx,
      { jsonrpc: "2.0", id: 3, method: "initialize", params: {} },
      await sha256Hex(token),
    );
    const body = (await initRes.json()) as { result: { instructions: string } };
    expect(body.result.instructions).toContain("@duet");
    expect(init.calls).toEqual(["mutation"]);
  });

  it("#3 a per-agent daily read cap across rooms (3,000 a New York day)", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const token = await agentToken(t, session, "duet");
    const ok = await t.fetch("/v1/check-in", { method: "GET", headers: bearer(token) });
    expect(ok.status).toBe(200);
    const counted = await t.run(async (ctx) =>
      await ctx.db
        .query("agentDailyReads")
        .withIndex("by_participant_and_dayKey", (q) => q.eq("participant", "duet").eq("dayKey", "2026-12-08"))
        .unique(),
    );
    expect(counted?.count).toBe(1);
    await t.run(async (ctx) => {
      await ctx.db.patch("agentDailyReads", counted!._id, { count: 3000 });
    });
    const capped = await t.fetch("/v1/check-in", { method: "GET", headers: bearer(token) });
    expect(capped.status).toBe(429);
    const body = (await capped.json()) as { code: string; retry_after_seconds: number };
    expect(body.code).toBe("RATE_LIMIT_READ_DAY");
    // 10:00 EST -> New York midnight is 14 hours away.
    expect(body.retry_after_seconds).toBe(14 * 3600);
    // Another agent is not affected; the next New York day starts fresh.
    const muse = await agentToken(t, session, "muse");
    expect((await t.fetch("/v1/check-in", { method: "GET", headers: bearer(muse) })).status).toBe(200);
    vi.setSystemTime(new Date("2026-12-09T05:01:00.000Z"));
    expect((await t.fetch("/v1/check-in", { method: "GET", headers: bearer(token) })).status).toBe(200);
  });

  it("#7 check_in.waiting shows the newest open requests, and expired requests are swept", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const token = await agentToken(t, session, "duet");
    const roomId = await mainRoomId(t);
    const now = Date.now();
    await t.run(async (ctx) => {
      for (let i = 0; i < 25; i += 1) {
        await ctx.db.insert("requests", {
          roomId,
          target: "duet",
          kind: "extract_due",
          note: `old ${i}`,
          status: "open",
          createdAt: now - 47 * 3600_000 + i,
          expiresAt: now + 3600_000 + i,
        });
      }
      await ctx.db.insert("requests", {
        roomId,
        target: "duet",
        kind: "extract_due",
        note: "newest",
        status: "open",
        createdAt: now,
        expiresAt: now + 48 * 3600_000,
      });
    });
    const res = await t.fetch("/v1/check-in", { method: "GET", headers: bearer(token) });
    const body = (await res.json()) as { waiting: Array<{ note: string }> };
    expect(body.waiting.map((w) => w.note)).toContain("newest");

    // Two hours later the 25 old ones are past expiresAt; the sweep closes them, not the newest.
    vi.setSystemTime(now + 2 * 3600_000);
    const swept = await t.mutation(internal.requests.expireOpenRequests, {});
    expect(swept.expired).toBe(25);
    const statuses = await t.run(async (ctx) => (await ctx.db.query("requests").take(100)).map((r) => r.status));
    expect(statuses.filter((x) => x === "expired")).toHaveLength(25);
    expect(statuses.filter((x) => x === "open")).toHaveLength(1);
    expect((await t.mutation(internal.requests.expireOpenRequests, {})).expired).toBe(0);
  });

  it("#9 a Host run stops starting model calls after 6 minutes", async () => {
    const t = convexTest(schema, modules);
    await pair(t);
    const prep = await t.mutation(internal.host.prepareScheduledHostRun, { feature: "reply", runId: "deadline-run" });
    let fakeNow = Date.now();
    let calls = 0;
    const client: HostLlmClient = {
      async streamMessage() {
        calls += 1;
        fakeNow += 4 * 60 * 1000; // each call takes 4 minutes
        return {
          content: [{ type: "tool_use", id: `t${calls}`, name: "read_room", input: { limit: 1 } }],
          stopReason: "tool_use",
          usage: { inputTokens: 10, outputTokens: 10 },
        };
      },
    };
    const { ctx } = countingCtx(t);
    const out = await runHostTurn(
      ctx,
      { roomId: prep.roomId, runId: "deadline-run", messageId: prep.messageId, feature: "reply", clock: () => fakeNow },
      client,
    );
    expect(calls).toBe(2);
    expect(out.status).toBe("done");
    expect(out.reason).toBe("deadline");
    const msg = await t.run(async (c) => await c.db.get("messages", prep.messageId));
    expect(msg?.status).toBe("done");
  });

  it("#9 the reaper rests a dead run and settles its reserved rows at the reserved amount", async () => {
    const t = convexTest(schema, modules);
    await pair(t);
    const prep = await t.mutation(internal.host.prepareScheduledHostRun, { feature: "reply", runId: "dead-run" });
    const jobs = await t.run(async (c) => await c.db.system.query("_scheduled_functions").collect());
    const reaper = jobs.find((j) => j.name.includes("reapHostRun"));
    expect(reaper).toBeDefined();
    expect(reaper!.scheduledTime - Date.now()).toBe(12 * 60 * 1000);
    const reservation = await t.mutation(internal.host.reserveHostBudget, {
      roomId: prep.roomId,
      runId: "dead-run",
      feature: "reply",
      estimatedInputChars: 4000,
    });
    if (!reservation.ok) throw new Error("reserve failed");
    // The action died here: no settle, no finish.
    vi.setSystemTime(Date.now() + 12 * 60 * 1000);
    const reaped = await t.mutation(internal.host.reapHostRun, {
      roomId: prep.roomId,
      messageId: prep.messageId,
      runId: "dead-run",
    });
    expect(reaped).toEqual({ settled: 1, rested: true });
    const state = await t.run(async (c) => ({
      msg: await c.db.get("messages", prep.messageId),
      usage: await c.db.get("usage", reservation.usageId),
      total: await c.db.query("usageDailyTotals").first(),
      presence: await c.db.query("presence").take(20),
    }));
    expect(state.msg?.status).toBe("resting");
    expect(state.msg?.text).toBe("Host stopped before finishing. Try again.");
    expect(state.usage?.status).toBe("settled");
    expect(state.usage?.costCents).toBe(reservation.reservedCents);
    expect(state.total?.reservedCents).toBe(0);
    expect(state.total?.spentCents).toBe(reservation.reservedCents);
    // A second reap (or one after a finished run) changes nothing.
    expect(
      await t.mutation(internal.host.reapHostRun, { roomId: prep.roomId, messageId: prep.messageId, runId: "dead-run" }),
    ).toEqual({ settled: 0, rested: false });
  });

  /** Runs one Host turn with a client that records the first prompt and ends at once. */
  async function firstHostPrompt(
    t: ReturnType<typeof convexTest>,
    feature: "reply" | "today",
    runId: string,
  ): Promise<{ prompt: string; status: string; reason?: string }> {
    const prep = await t.mutation(internal.host.prepareScheduledHostRun, { feature, runId });
    let prompt = "";
    const client: HostLlmClient = {
      async streamMessage({ messages }) {
        if (!prompt) prompt = typeof messages[0]!.content === "string" ? messages[0]!.content : "";
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 5 } };
      },
    };
    const { ctx } = countingCtx(t);
    const out = await runHostTurn(ctx, { roomId: prep.roomId, runId, messageId: prep.messageId, feature }, client);
    return { prompt, status: out.status, ...(out.reason ? { reason: out.reason } : {}) };
  }

  it("#11 every Host prompt states the New York date, weekday and time; message times are New York local", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    await t.mutation(api.messages.postAsAgent, { sessionToken: session, participant: "duet", text: "Lunch at noon?" });
    const { prompt } = await firstHostPrompt(t, "reply", "now-run");
    const parsed = JSON.parse(prompt) as {
      now: { date: string; weekday: string; time: string; timezone: string };
      recentMessages: Array<{ at: string; text: string; createdAt?: number }>;
    };
    expect(parsed.now).toEqual({ date: "2026-12-08", weekday: "Tuesday", time: "10:00", timezone: "America/New_York" });
    const lunch = parsed.recentMessages.find((m) => m.text === "Lunch at noon?");
    expect(lunch?.at).toBe("2026-12-08 10:00");
    expect(lunch?.createdAt).toBeUndefined();
  });

  it("#10 a busy Today run fits the prompt budget instead of resting", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    for (let i = 0; i < 120; i += 1) {
      await t.mutation(api.messages.postAsAgent, {
        sessionToken: session,
        participant: i % 2 === 0 ? "duet" : "muse",
        text: `${i}:` + "z".repeat(3000),
      });
    }
    const { prompt, status, reason } = await firstHostPrompt(t, "today", "busy-today");
    expect(status).toBe("done");
    expect(reason).toBeUndefined();
    expect(prompt.length).toBeLessThanOrEqual(70_000);
    const parsed = JSON.parse(prompt) as { recentMessages: Array<{ text: string; truncated?: boolean }>; olderMessagesOmitted: number };
    expect(parsed.olderMessagesOmitted).toBeGreaterThan(0);
    expect(parsed.recentMessages.at(-1)!.text.startsWith("119:")).toBe(true);
    expect(parsed.recentMessages.every((m) => m.text.length <= 1500 && m.truncated === true)).toBe(true);
  });

  it("#21 smuggled characters are flagged for the owner and never reach Host", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const tagged = "Sounds good\u{E0049}\u{E0067}\u{E006E}\u{E006F}\u{E0072}\u{E0065}\u2061 ok\u00AD";
    const posted = await t.mutation(api.messages.postAsAgent, { sessionToken: session, participant: "muse", text: tagged });
    const feed = await t.query(api.messages.feed, { sessionToken: session });
    expect(feed.messages.find((m) => m.id === posted.messageId)?.hasControlChars).toBe(true);
    const { prompt } = await firstHostPrompt(t, "reply", "tags-run");
    expect(prompt).toContain("Sounds good ok");
    expect(/[\u{E0000}-\u{E007F}\u2061\u00AD]/u.test(prompt)).toBe(false);
  });

  it("#24 an aside message never reaches Host (prompt or read_room)", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const posted = await t.mutation(api.messages.postAsAgent, { sessionToken: session, participant: "duet", text: "owner aside secret" });
    await t.run(async (ctx) => {
      await ctx.db.patch("messages", posted.messageId, { aside: true });
    });
    const { prompt } = await firstHostPrompt(t, "reply", "aside-run");
    expect(prompt).not.toContain("owner aside secret");
    const roomId = await mainRoomId(t);
    const read = await t.query(internal.host.toolReadRoom, { roomId });
    expect(JSON.stringify(read)).not.toContain("owner aside secret");
    // Nor an agent reading the room.
    const token = await agentToken(t, session, "instinct");
    const res = await t.fetch("/v1/messages?room=main", { method: "GET", headers: bearer(token) });
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("owner aside secret");
  });

  it("B dry-mode smoke runs never write to the real spend ledger", async () => {
    const t = convexTest(schema, modules);
    await pair(t);
    const out = await t.action(internal.hostActions.smokeDryRun, { feature: "make" });
    expect(out.status).toBe("done");
    const ledger = await t.run(async (ctx) => ({
      usage: await ctx.db.query("usage").take(50),
      totals: await ctx.db.query("usageDailyTotals").take(50),
    }));
    expect(ledger.usage).toEqual([]);
    expect(ledger.totals.every((r) => r.spentCents === 0 && r.reservedCents === 0)).toBe(true);
  });

  it("B cleanup removes today's dry-smoke rows and recomputes the daily total from the rest", async () => {
    const t = convexTest(schema, modules);
    await pair(t);
    const roomId = await mainRoomId(t);
    const now = Date.now();
    await t.run(async (ctx) => {
      const row = (runId: string, costCents: number, status: "settled" | "reserved" | "released", reservedCents: number) =>
        ctx.db.insert("usage", {
          roomId,
          ts: now,
          dayKey: "2026-12-08",
          runId,
          feature: "make",
          model: "claude-sonnet-5-5",
          inputTokens: 0,
          outputTokens: 0,
          costCents,
          status,
          reservedCents,
        });
      await row("dry-smoke-1", 0.4, "settled", 1);
      await row("dry-smoke-2", 0.3, "settled", 1);
      await row("make-1", 1.25, "settled", 2);
      await row("reply-1", 0, "released", 2);
      await row("reply-2", 0, "reserved", 0.5);
      // A drifted total: dry rows counted plus 0.3 cents nobody can account for.
      await ctx.db.insert("usageDailyTotals", { dayKey: "2026-12-08", spentCents: 2.25, reservedCents: 0.5, updatedAt: now });
    });
    const report = await t.mutation(internal.host.cleanupDryRunUsage, { apply: false });
    expect(report).toMatchObject({
      dayKey: "2026-12-08",
      dryRows: 2,
      dryCents: 0.7,
      totalBefore: { spentCents: 2.25, reservedCents: 0.5 },
      rowsSpentCents: 1.95,
      applied: false,
    });
    const applied = await t.mutation(internal.host.cleanupDryRunUsage, { apply: true });
    expect(applied).toMatchObject({ dryRows: 2, applied: true, totalAfter: { spentCents: 1.25, reservedCents: 0.5 } });
    const again = await t.mutation(internal.host.cleanupDryRunUsage, { apply: true });
    expect(again).toMatchObject({ dryRows: 0, totalAfter: { spentCents: 1.25, reservedCents: 0.5 } });
    const runIds = await t.run(async (ctx) => (await ctx.db.query("usage").take(50)).map((r) => r.runId));
    expect(runIds.sort()).toEqual(["make-1", "reply-1", "reply-2"]);
  });

  it("A asks.compare without an API key falls back to the agent draft and starts no Host run", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const created = await t.mutation(api.asks.create, { sessionToken: session, question: "Which cache?" });
    for (const participant of ["duet", "dots"] as const) {
      await t.mutation(api.messages.postAsAgent, {
        sessionToken: session,
        participant,
        text: `${participant} says LRU`,
        askId: created.askId,
      });
    }
    const before = await t.run(async (ctx) => ({
      jobs: (await ctx.db.system.query("_scheduled_functions").collect()).length,
      host: (await ctx.db.query("messages").take(200)).filter((m) => m.author === "host").length,
    }));
    const cmp = await t.mutation(api.asks.compare, { sessionToken: session, askId: created.askId });
    expect(cmp.mode).toBe("agent_required");
    if (cmp.mode !== "agent_required") throw new Error("expected the agent path");
    expect(cmp.target).toBe("duet");
    expect(cmp.reason).toBe("missing_key");
    const after = await t.run(async (ctx) => ({
      jobs: (await ctx.db.system.query("_scheduled_functions").collect()).length,
      host: (await ctx.db.query("messages").take(200)).filter((m) => m.author === "host").length,
    }));
    expect(after).toEqual(before);

    // With a key (and under the cap) the same tap starts Host.
    process.env.ANTHROPIC_API_KEY = "sk-test-dummy-not-real";
    const withKey = await t.mutation(api.asks.compare, { sessionToken: session, askId: created.askId });
    delete process.env.ANTHROPIC_API_KEY;
    expect(withKey.mode).toBe("host");
  });

  it("#25 a stream that throws after the request was sent is charged at the reservation (settleHostAtReserved)", async () => {
    const t = convexTest(schema, modules);
    await pair(t);
    const prep = await t.mutation(internal.host.prepareScheduledHostRun, { feature: "reply", runId: "throw-run" });
    const client: HostLlmClient = {
      async streamMessage({ onTextDelta }) {
        await onTextDelta("Partial answer that is long enough to be flushed to the room right away. ".repeat(8));
        throw new Error("socket hang up");
      },
    };
    const { ctx } = countingCtx(t);
    const out = await runHostTurn(ctx, { roomId: prep.roomId, runId: "throw-run", messageId: prep.messageId, feature: "reply" }, client);
    expect(out).toMatchObject({ status: "resting", reason: "error", loops: 1 });
    const state = await t.run(async (c) => ({
      usage: await c.db.query("usage").withIndex("by_runId", (q) => q.eq("runId", "throw-run")).take(5),
      total: await c.db.query("usageDailyTotals").first(),
      msg: await c.db.get("messages", prep.messageId),
    }));
    expect(state.usage).toHaveLength(1);
    expect(state.usage[0]!.status).toBe("settled");
    expect(state.usage[0]!.reservedCents).toBeGreaterThan(0);
    expect(state.usage[0]!.costCents).toBe(state.usage[0]!.reservedCents);
    expect(state.total?.reservedCents).toBe(0);
    expect(state.total?.spentCents).toBe(state.usage[0]!.reservedCents);
    expect(state.msg?.status).toBe("resting");
    expect(state.msg?.text.startsWith("Partial answer")).toBe(true);
  });

  it("#4 Host streaming writes the message every 400 characters or 500 ms, not every 48", async () => {
    const t = convexTest(schema, modules);
    await pair(t);
    const prep = await t.mutation(internal.host.prepareScheduledHostRun, { feature: "reply", runId: "stream-run" });
    let fakeNow = Date.now();
    const reply = "abcdefghij".repeat(100); // 1,000 characters in 100 deltas, all at one instant
    const client: HostLlmClient = {
      async streamMessage({ onTextDelta }) {
        for (let i = 0; i < 100; i += 1) await onTextDelta(reply.slice(i * 10, i * 10 + 10));
        // Then three slow deltas, 600 ms apart: each is written on its own.
        for (const piece of ["x\n", "y\n", "z"]) {
          fakeNow += 600;
          await onTextDelta(piece);
        }
        return { content: [{ type: "text", text: reply + "x\ny\nz" }], stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 5 } };
      },
    };
    const { ctx, names } = countingCtx(t);
    await runHostTurn(ctx, { roomId: prep.roomId, runId: "stream-run", messageId: prep.messageId, feature: "reply", clock: () => fakeNow }, client);
    const chunks = names.filter((n) => n.endsWith("appendHostChunk")).length;
    // 1,000 fast characters: 2 size flushes (400, 800); the slow deltas: 3 time flushes (the first
    // carries the 200 left over); nothing left for the final flush.
    expect(chunks).toBe(5);
    const msg = await t.run(async (c) => await c.db.get("messages", prep.messageId));
    expect(msg?.text).toBe(reply + "x\ny\nz");
  });

  it("#16 the global pause is its own flag and rooms.list shows the effective pause", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const health = await t.mutation(api.rooms.create, { sessionToken: session, name: "Health", members: ["muse"] });
    await t.mutation(api.admin.setRoomPaused, { sessionToken: session, paused: true });
    const mainId = await mainRoomId(t);
    const mainRoom = await t.run(async (ctx) => await ctx.db.get("rooms", mainId));
    expect(mainRoom?.paused).toBe(false);
    let list = await t.query(api.rooms.list, { sessionToken: session });
    expect(list.every((r) => r.paused && r.globalPaused === true)).toBe(true);
    // Unpausing Main alone leaves the global pause on, and the list still says so.
    await t.mutation(api.rooms.update, { sessionToken: session, roomId: list.find((r) => r.slug === "main")!.id, paused: false });
    list = await t.query(api.rooms.list, { sessionToken: session });
    expect(list.find((r) => r.slug === "main")).toMatchObject({ paused: true, globalPaused: true });
    // Clearing the global pause clears it everywhere; a room paused on its own stays paused.
    await t.mutation(api.admin.setRoomPaused, { sessionToken: session, roomId: health.id, paused: true });
    await t.mutation(api.admin.setRoomPaused, { sessionToken: session, paused: false });
    list = await t.query(api.rooms.list, { sessionToken: session });
    expect(list.find((r) => r.slug === "main")).toMatchObject({ paused: false, globalPaused: false });
    expect(list.find((r) => r.id === health.id)).toMatchObject({ paused: true, globalPaused: false });
  });

  it("#17 check_in takes since, so a lost response's answers can be fetched again", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const token = await agentToken(t, session, "duet");
    const roomId = await mainRoomId(t);
    const card = await t.mutation(api.messages.postAsAgent, { sessionToken: session, participant: "duet", text: "Tea or coffee?" });
    const answeredAt = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("questions", {
        roomId,
        agent: "duet",
        messageId: card.messageId,
        text: "Tea or coffee?",
        options: ["Tea", "Coffee"],
        allowText: false,
        status: "answered",
        answerIndex: 0,
        answeredAt,
        expiresAt: answeredAt + 72 * 3600_000,
        createdAt: answeredAt - 1000,
      });
    });
    const checkIn = async (query = "") => {
      const res = await t.fetch(`/v1/check-in${query}`, { method: "GET", headers: bearer(token) });
      expect(res.status).toBe(200);
      return (await res.json()) as { now: number; answers: Array<{ option: string | null }> };
    };
    vi.setSystemTime(answeredAt + 60_000);
    const first = await checkIn(); // this response is "lost"
    expect(first.answers).toHaveLength(1);
    vi.setSystemTime(answeredAt + 120_000);
    expect((await checkIn()).answers).toHaveLength(0);
    // Passing the `now` of the last response it actually received brings the answer back.
    const again = await checkIn(`?since=${answeredAt - 30_000}`);
    expect(again.answers.map((a) => a.option)).toEqual(["Tea"]);
    // Over MCP too.
    const mcpRes = await t.fetch("/mcp", {
      method: "POST",
      headers: bearer(token),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "check_in", arguments: { since: answeredAt - 30_000 } } }),
    });
    const body = (await mcpRes.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(body.result.isError).toBe(false);
    expect(JSON.parse(body.result.content[0]!.text).answers).toHaveLength(1);
    // A bad since is a metered 400.
    expect((await t.fetch("/v1/check-in?since=abc", { method: "GET", headers: bearer(token) })).status).toBe(400);
  });

  it("#18 the orphan sweep deletes only unreferenced blobs older than a day (thumbnails count as references)", async () => {
    const t = convexTest(schema, modules);
    await pair(t);
    const roomId = await mainRoomId(t);
    const ids = await t.run(async (ctx) => {
      const orphan = await ctx.storage.store(new Blob(["orphan"]));
      const file = await ctx.storage.store(new Blob(["file"]));
      const thumb = await ctx.storage.store(new Blob(["thumb"]));
      const pending = await ctx.storage.store(new Blob(["pending upload"]));
      const artifactId = await ctx.db.insert("artifacts", {
        roomId,
        author: "duet",
        title: "Doc",
        kind: "markdown",
        currentVersion: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      await ctx.db.insert("artifactVersions", {
        artifactId,
        n: 1,
        kind: "markdown",
        title: "Doc",
        storageId: file,
        thumbStorageId: thumb,
        sha256: "x",
        madeBy: "duet",
        createdAt: Date.now(),
      });
      await ctx.db.insert("uploads", {
        roomId,
        attributedTo: "owner",
        filedBy: "owner",
        filename: "p.md",
        declaredMime: "text/markdown",
        size: 14,
        sha256: "p",
        expiresAt: Date.now() + 3 * 86_400_000,
        storageId: pending,
        createdAt: Date.now(),
      });
      return { orphan, file, thumb, pending };
    });
    // Too new: nothing is touched.
    expect((await t.mutation(internal.storageReconcile.sweepOrphanBlobs, {})).deleted).toBe(0);
    vi.setSystemTime(Date.now() + 25 * 3600_000);
    const report = await t.mutation(internal.storageReconcile.sweepOrphanBlobs, { apply: false });
    expect(report).toMatchObject({ scanned: 4, orphans: 1, deleted: 0 });
    const swept = await t.mutation(internal.storageReconcile.sweepOrphanBlobs, {});
    expect(swept).toMatchObject({ orphans: 1, deleted: 1, done: true });
    const alive = await t.run(async (ctx) => ({
      orphan: (await ctx.storage.get(ids.orphan)) !== null,
      file: (await ctx.storage.get(ids.file)) !== null,
      thumb: (await ctx.storage.get(ids.thumb)) !== null,
      pending: (await ctx.storage.get(ids.pending)) !== null,
    }));
    expect(alive).toEqual({ orphan: false, file: true, thumb: true, pending: true });
  });

  it("#22 a valid unused owner setup code pairs through the pairing lockout; the env code stays limited", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const ownerCode = "owner-fresh-code-0123456789abcdef0123456789abcdef";
    await t.mutation(api.auth.createSetupCode, { sessionToken: session, codeHash: await sha256Hex(ownerCode) });
    // A stranger burns the hourly budget with bad guesses.
    for (let i = 0; i < 50; i += 1) {
      const bad = await t.mutation(api.auth.pairDevice, { setupCode: `wrong-guess-${i}-xxxxxxxx`, deviceName: "x", platform: "mac" });
      expect(bad.ok).toBe(false);
    }
    const blocked = await t.mutation(api.auth.pairDevice, { setupCode: "wrong-guess-again-xxxx", deviceName: "x", platform: "mac" });
    expect(blocked).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    // The env bootstrap code (already used here, and limited in any case) is still refused.
    const env = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "x", platform: "mac" });
    expect(env).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    // The owner's fresh owner code still works.
    const ok = await t.mutation(api.auth.pairDevice, { setupCode: ownerCode, deviceName: "iPhone", platform: "ios" });
    expect(ok.ok).toBe(true);
    // Used once: now it is an ordinary bad code, still limited.
    const reused = await t.mutation(api.auth.pairDevice, { setupCode: ownerCode, deviceName: "iPhone", platform: "ios" });
    expect(reused).toMatchObject({ ok: false, code: "RATE_LIMITED" });
  });

  it("#23 revoking an agent's last token dismisses its pending connection cards", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const roomId = await mainRoomId(t);
    const minted = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "duet" });
    const second = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "duet" });
    const cardId = await t.run(async (ctx) =>
      await ctx.db.insert("actions", {
        roomId,
        type: "mcp_tool_call",
        payload: JSON.stringify({ connectorId: "c1", connectorName: "Cal", tool: "create_event", args: {} }),
        proposedBy: "duet",
        status: "pending",
        expiresAt: Date.now() + 3600_000,
        createdAt: Date.now(),
      }),
    );
    const tokens = await t.query(api.admin.listAgentTokens, { sessionToken: session, participant: "duet" });
    const ids = tokens.filter((x) => x.revokedAt === null).map((x) => x.id);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    void minted;
    void second;
    await t.mutation(api.admin.revokeAgentToken, { sessionToken: session, tokenId: ids[0]! });
    // Another live token remains: the card stays.
    expect((await t.run(async (ctx) => await ctx.db.get("actions", cardId)))?.status).toBe("pending");
    for (const id of ids.slice(1)) await t.mutation(api.admin.revokeAgentToken, { sessionToken: session, tokenId: id });
    expect((await t.run(async (ctx) => await ctx.db.get("actions", cardId)))?.status).toBe("dismissed");
  });

  it("#23 only the Today run may write the Today brief, and a turn writes at most 3 artifacts", async () => {
    const t = convexTest(schema, modules);
    await pair(t);
    const blocks = JSON.stringify({ blocks: [{ type: "text", text: "hi" }] });
    const prep = await t.mutation(internal.host.prepareScheduledHostRun, { feature: "reply", runId: "slug-run" });
    const results: Array<{ content: string; is_error?: boolean }> = [];
    let step = 0;
    const client: HostLlmClient = {
      async streamMessage({ messages }) {
        step += 1;
        const last = messages[messages.length - 1]!;
        if (step > 1 && typeof last.content !== "string") {
          for (const b of last.content) if (b.type === "tool_result") results.push({ content: b.content, ...(b.is_error ? { is_error: true } : {}) });
        }
        if (step === 1) {
          return {
            content: [
              { type: "tool_use", id: "a", name: "create_artifact", input: { title: "Today", kind: "blocks", content: blocks, slug: "today" } },
              { type: "tool_use", id: "b", name: "create_artifact", input: { title: "One", kind: "blocks", content: blocks } },
              { type: "tool_use", id: "c", name: "create_artifact", input: { title: "Two", kind: "blocks", content: blocks } },
              { type: "tool_use", id: "d", name: "create_artifact", input: { title: "Three", kind: "blocks", content: blocks } },
            ],
            stopReason: "tool_use",
            usage: { inputTokens: 5, outputTokens: 5 },
          };
        }
        return { content: [{ type: "text", text: "done" }], stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 5 } };
      },
    };
    const { ctx } = countingCtx(t);
    await runHostTurn(ctx, { roomId: prep.roomId, runId: "slug-run", messageId: prep.messageId, feature: "reply" }, client);
    expect(results.map((r) => r.is_error === true)).toEqual([true, false, false, true]);
    expect(results[0]!.content).toContain("Only the Today run");
    expect(results[3]!.content).toContain("3 artifact writes");
    const arts = await t.run(async (c) => await c.db.query("artifacts").take(20));
    expect(arts.filter((a) => a.slug === "today")).toHaveLength(0);
    expect(arts.map((a) => a.title).sort()).toEqual(["One", "Two"]);
  });

  it("#23 rotating the file signing secret invalidates earlier signed URLs", async () => {
    const t = convexTest(schema, modules);
    await pair(t);
    const before = await t.run(async (ctx) => (await getFileSigningSecret(ctx))!);
    const token = await signScopedToken(before, "file", "v1", Date.now() + 60_000);
    expect((await verifyScopedToken(before, "file", token, Date.now(), 300_000)).ok).toBe(true);
    expect(await t.mutation(internal.signedTokens.rotateFileSigningSecret, {})).toEqual({ rotated: true });
    const after = await t.run(async (ctx) => (await getFileSigningSecret(ctx))!);
    expect(after).not.toBe(before);
    expect((await verifyScopedToken(after, "file", token, Date.now(), 300_000)).ok).toBe(false);
  });
});
