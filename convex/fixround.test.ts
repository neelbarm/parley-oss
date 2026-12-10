/**
 * Ownership: M1a fix-round regression suite (`convex/fixround.test.ts`): metering of every
 * agent outcome, pairing lockout/single-use setup codes, non-finite numbers, hash-bound
 * pending actions, cursor migrations, `/files` hardening, bounded bodies, and auth separation.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { insertPendingAction } from "./room";
import {
  MAX_REQUEST_BYTES,
  PAIRING_RATE_LIMIT,
  RATE_LIMITS,
  sha256Hex,
  type AgentHandle,
} from "./validation";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");

const SETUP_CODE = "parley_fixround_setup_code_0123456789";
type T = ReturnType<typeof convexTest>;

async function pair(t: T, code = SETUP_CODE, name = "Test Mac") {
  return await t.mutation(api.auth.pairDevice, {
    setupCode: code,
    deviceName: name,
    platform: "mac",
  });
}

async function session(t: T): Promise<string> {
  const res = await pair(t);
  if (!res.ok) throw new Error(`pair failed: ${res.code}`);
  return res.sessionToken;
}

async function agentToken(
  t: T,
  sessionToken: string,
  participant: AgentHandle,
  scopes?: Array<"chat:read" | "chat:post" | "artifacts:write">,
): Promise<string> {
  const issued = await t.mutation(api.admin.createAgentToken, {
    sessionToken,
    participant,
    ...(scopes ? { scopes } : {}),
    revokeExisting: true,
  });
  return issued.token;
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function readEvents(t: T, participant: AgentHandle): Promise<number> {
  return await t.run(async (ctx) => {
    const rows = await ctx.db.query("rateEvents").collect();
    return rows.filter(
      (r) => r.participant === participant && r.bucket === "read",
    ).length;
  });
}

async function hash(code: string): Promise<string> {
  return await sha256Hex(code);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-08T12:00:00.000Z"));
  process.env.OWNER_SETUP_CODE = SETUP_CODE;
});

afterEach(() => {
  vi.useRealTimers();
  delete process.env.OWNER_SETUP_CODE;
});

describe("fix 1: every agent outcome is metered", () => {
  it("meters duplicate replays, 422/403/409 refusals and returns 429 over the limit", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);
    const muse = await agentToken(t, s, "muse");
    const readOnly = await agentToken(t, s, "dots", ["chat:read"]);
    await t.mutation(api.messages.send, {
      sessionToken: s,
      text: "@muse go",
      clientId: "c-1",
    });

    expect(await readEvents(t, "muse")).toBe(0);

    // Fresh success: a post event, no read event
    const ok = await t.fetch("/v1/messages", {
      method: "POST",
      headers: bearer(muse),
      body: JSON.stringify({ text: "hello", idempotency_key: "k-1" }),
    });
    expect(ok.status).toBe(201);
    expect(await readEvents(t, "muse")).toBe(0);

    // Duplicate replay -> metered
    const replay = await t.fetch("/v1/messages", {
      method: "POST",
      headers: bearer(muse),
      body: JSON.stringify({ text: "hello", idempotency_key: "k-1" }),
    });
    expect(replay.status).toBe(200);
    expect(await readEvents(t, "muse")).toBe(1);

    // 409 idempotency conflict -> metered
    const conflict = await t.fetch("/v1/messages", {
      method: "POST",
      headers: bearer(muse),
      body: JSON.stringify({ text: "different", idempotency_key: "k-1" }),
    });
    expect(conflict.status).toBe(409);
    expect(await readEvents(t, "muse")).toBe(2);

    // 400 strict-body refusal from an authenticated caller -> metered
    const strict = await t.fetch("/v1/messages", {
      method: "POST",
      headers: bearer(muse),
      body: JSON.stringify({ text: "x", idempotency_key: "k-2", extra: true }),
    });
    expect(strict.status).toBe(400);
    expect(await readEvents(t, "muse")).toBe(3);

    // 422 validation failure in the gateway (empty text) -> metered
    const empty = await t.fetch("/v1/messages", {
      method: "POST",
      headers: bearer(muse),
      body: JSON.stringify({ text: "", idempotency_key: "k-3" }),
    });
    expect(empty.status).toBe(422);
    expect(await readEvents(t, "muse")).toBe(4);

    // 403 scope refusal (chat:read-only token posting) -> metered
    const forbidden = await t.fetch("/v1/messages", {
      method: "POST",
      headers: bearer(readOnly),
      body: JSON.stringify({ text: "x", idempotency_key: "k-4" }),
    });
    expect(forbidden.status).toBe(403);
    expect(await readEvents(t, "dots")).toBe(1);

    // 403 inside postArtifact (artifacts:write without chat:post) -> metered
    const artifactOnly = await agentToken(t, s, "duet", ["artifacts:write"]);
    const art403 = await t.fetch("/v1/artifacts", {
      method: "POST",
      headers: bearer(artifactOnly),
      body: JSON.stringify({
        title: "A",
        kind: "markdown",
        content: "# a",
        idempotency_key: "a-1",
      }),
    });
    expect(art403.status).toBe(403);
    expect(await readEvents(t, "duet")).toBe(1);

    // Drain the read budget with refusals, then 429
    for (let i = 4; i < RATE_LIMITS.readPerMin; i += 1) {
      await t.fetch("/v1/messages", {
        method: "POST",
        headers: bearer(muse),
        body: JSON.stringify({ text: "", idempotency_key: `d-${i}` }),
      });
    }
    const limited = await t.fetch("/v1/messages", {
      method: "POST",
      headers: bearer(muse),
      body: JSON.stringify({ text: "", idempotency_key: "d-final" }),
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBeTruthy();
  });

  it("meters 409 loop-rule refusals and 422 read argument errors", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);
    const instinct = await agentToken(t, s, "instinct");

    // No owner mention yet -> MENTION_REQUIRED (409)
    const loop = await t.fetch("/v1/messages", {
      method: "POST",
      headers: bearer(instinct),
      body: JSON.stringify({ text: "unprompted", idempotency_key: "l-1" }),
    });
    expect(loop.status).toBe(409);
    expect((await loop.json()).code).toBe("MENTION_REQUIRED");
    expect(await readEvents(t, "instinct")).toBe(1);

    const metaBefore = await readEvents(t, "instinct");
    const bad = await t.fetch("/v1/messages?limit=9999", {
      headers: bearer(instinct),
    });
    expect(bad.status).toBe(422);
    // A refused read still consumes exactly one read event (the meter, not two)
    expect(await readEvents(t, "instinct")).toBe(metaBefore + 1);
  });

  it("authenticates before reading the body: bad token gets 401 with no events, valid token with malformed body is metered", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);
    const muse = await agentToken(t, s, "muse");

    const badToken = await t.fetch("/v1/messages", {
      method: "POST",
      headers: bearer("parley_tok_not_a_real_token_0123456789"),
      body: "{not json",
    });
    expect(badToken.status).toBe(401);
    const totalEvents = await t.run(async (ctx) =>
      (await ctx.db.query("rateEvents").collect()).length,
    );
    expect(totalEvents).toBe(0);

    const malformed = await t.fetch("/v1/messages", {
      method: "POST",
      headers: bearer(muse),
      body: "{not json",
    });
    expect(malformed.status).toBe(400);
    expect(await readEvents(t, "muse")).toBe(1);

    const mcpMalformed = await t.fetch("/mcp", {
      method: "POST",
      headers: bearer(muse),
      body: "{not json",
    });
    expect(mcpMalformed.status).toBe(400);
    expect(await readEvents(t, "muse")).toBe(2);
  });

  it("listMentions cursor follows the last mention row even if its message vanished", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);
    const muse = await agentToken(t, s, "muse");
    await t.mutation(api.messages.send, {
      sessionToken: s,
      text: "@muse one",
      clientId: "m-1",
    });
    await t.mutation(api.messages.send, {
      sessionToken: s,
      text: "@muse two",
      clientId: "m-2",
    });
    // Delete the SECOND mentioning message but leave its mention row dangling.
    await t.run(async (ctx) => {
      const msgs = await ctx.db.query("messages").collect();
      const second = msgs.find((m) => m.text === "@muse two")!;
      await ctx.db.delete("messages", second._id);
    });
    const res = await t.fetch("/v1/mentions", { headers: bearer(muse) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mentions.length).toBe(1);
    expect(body.next_cursor).toBe(2);
  });
});

describe("fix 2 & 3: pairing lockout and single-use setup codes", () => {
  it("a stranger's few bad guesses do not lock the owner out; 50 failures do, and it recovers", async () => {
    const t = convexTest(schema, modules);
    for (let i = 0; i < 5; i += 1) {
      const bad = await pair(t, "wrong_setup_code_12345");
      expect(bad.ok).toBe(false);
    }
    const ok = await pair(t);
    expect(ok.ok).toBe(true);

    const t2 = convexTest(schema, modules);
    for (let i = 0; i < PAIRING_RATE_LIMIT.maxFailedPerWindow; i += 1) {
      await pair(t2, "wrong_setup_code_12345");
    }
    const blocked = await pair(t2);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe("RATE_LIMITED");
    // Recovery after the window
    vi.advanceTimersByTime(PAIRING_RATE_LIMIT.windowMs + 1000);
    expect((await pair(t2)).ok).toBe(true);
  });

  it("prunes expired attempt rows on every call, including failures", async () => {
    const t = convexTest(schema, modules);
    for (let i = 0; i < 10; i += 1) await pair(t, "wrong_setup_code_12345");
    expect(
      (await t.run(async (ctx) => ctx.db.query("pairingAttempts").collect())).length,
    ).toBe(10);
    vi.advanceTimersByTime(PAIRING_RATE_LIMIT.windowMs + 1000);
    const failed = await pair(t, "wrong_setup_code_12345");
    expect(failed.ok).toBe(false);
    // The 10 stale rows are gone; only the fresh failure remains
    expect(
      (await t.run(async (ctx) => ctx.db.query("pairingAttempts").collect())).length,
    ).toBe(1);
  });

  it("bootstrap env code works exactly once; paired devices keep working", async () => {
    const t = convexTest(schema, modules);
    const first = await pair(t, SETUP_CODE, "CLI");
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = await pair(t, SETUP_CODE, "Attacker");
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe("INVALID_SETUP_CODE");
    // Existing session untouched
    const info = await t.query(api.auth.sessionInfo, {
      sessionToken: first.sessionToken,
    });
    expect(info.name).toBe("CLI");
  });

  it("burnBootstrapSetupCode retires the env code on an already-paired deployment", async () => {
    const t = convexTest(schema, modules);
    expect((await t.mutation(internal.auth.burnBootstrapSetupCode, {})).burned).toBe(true);
    expect((await t.mutation(internal.auth.burnBootstrapSetupCode, {})).burned).toBe(false);
    const res = await pair(t);
    expect(res.ok).toBe(false);
  });

  it("owner-minted setup codes are single-use, expire, and retire the previous unused code", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);

    const codeA = "parley_setup_owner_minted_A_0123456789";
    const codeB = "parley_setup_owner_minted_B_0123456789";
    await t.mutation(api.auth.createSetupCode, {
      sessionToken: s,
      codeHash: await hash(codeA),
    });
    // Minting B retires unused A
    await t.mutation(api.auth.createSetupCode, {
      sessionToken: s,
      codeHash: await hash(codeB),
    });
    expect((await pair(t, codeA, "A")).ok).toBe(false);
    const viaB = await pair(t, codeB, "Phone");
    expect(viaB.ok).toBe(true);
    expect((await pair(t, codeB, "Replay")).ok).toBe(false);

    // Expiry
    const codeC = "parley_setup_owner_minted_C_0123456789";
    await t.mutation(api.auth.createSetupCode, {
      sessionToken: s,
      codeHash: await hash(codeC),
    });
    vi.advanceTimersByTime(PAIRING_RATE_LIMIT.setupCodeTtlMs + 1000);
    expect((await pair(t, codeC, "Late")).ok).toBe(false);

    // Invalid hash shape and unauthenticated minting are refused
    await expect(
      t.mutation(api.auth.createSetupCode, { sessionToken: s, codeHash: "nope" }),
    ).rejects.toThrow();
    await expect(
      t.mutation(api.auth.createSetupCode, {
        sessionToken: "parley_dev_unpaired_000000",
        codeHash: await hash("x".repeat(40)),
      }),
    ).rejects.toThrow();
  });

  it("two concurrent pairings with the same code yield exactly one device", async () => {
    const t = convexTest(schema, modules);
    const results = await Promise.all([
      pair(t, SETUP_CODE, "Racer 1"),
      pair(t, SETUP_CODE, "Racer 2"),
    ]);
    expect(results.filter((r) => r.ok).length).toBe(1);
    const devices = await t.run(async (ctx) => ctx.db.query("devices").collect());
    expect(devices.length).toBe(1);
  });

  it("listDevices paginates every pairing, revoked included", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);
    for (let i = 0; i < 4; i += 1) {
      const code = `parley_setup_pagination_${i}_0123456789`;
      await t.mutation(api.auth.createSetupCode, {
        sessionToken: s,
        codeHash: await hash(code),
      });
      expect((await pair(t, code, `Dev ${i}`)).ok).toBe(true);
      vi.advanceTimersByTime(1000);
    }
    const page1 = await t.query(api.auth.listDevices, {
      sessionToken: s,
      paginationOpts: { numItems: 3, cursor: null },
    });
    expect(page1.devices.length).toBe(3);
    expect(page1.isDone).toBe(false);
    const page2 = await t.query(api.auth.listDevices, {
      sessionToken: s,
      paginationOpts: { numItems: 3, cursor: page1.continueCursor },
    });
    expect(page2.devices.length).toBe(2);
    expect(page2.isDone).toBe(true);
    expect(page1.devices.every((d) => typeof d.createdAt === "number")).toBe(true);
  });
});

describe("fix 4: non-finite numbers", () => {
  it("rejects NaN/Infinity caps and cursors, and clamps limits", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      await expect(
        t.mutation(api.admin.updateSettings, { sessionToken: s, hostDailyCapCents: bad }),
      ).rejects.toThrow(/finite/);
      await expect(
        t.query(api.messages.feed, { sessionToken: s, beforeSeq: bad }),
      ).rejects.toThrow(/finite/);
      await expect(
        t.query(api.messages.feed, { sessionToken: s, afterSeq: bad }),
      ).rejects.toThrow(/finite/);
      await expect(
        t.mutation(api.messages.markRead, { sessionToken: s, seq: bad }),
      ).rejects.toThrow();
    }

    // Limits clamp to the default instead of poisoning the query bound
    for (const limit of [Number.NaN, Number.POSITIVE_INFINITY, -5, 1e12]) {
      const feed = await t.query(api.messages.feed, { sessionToken: s, limit });
      expect(feed.messages.length).toBeLessThanOrEqual(100);
      const list = await t.query(api.artifacts.list, { sessionToken: s, limit });
      expect(Array.isArray(list)).toBe(true);
    }
    const settings = await t.mutation(api.admin.updateSettings, {
      sessionToken: s,
      hostDailyCapCents: 12345678,
    });
    expect(settings.hostDailyCapCents).toBe(200);
  });
});

describe("fix 5: pending actions are hash-bound and expire", () => {
  async function seed(t: T, payload: string, ttlMs?: number) {
    return await t.run(async (ctx) => {
      const room = await ctx.db.query("rooms").first();
      return await insertPendingAction(ctx, {
        roomId: room!._id,
        type: "ping_agent",
        payload,
        proposedBy: "host",
        ...(ttlMs !== undefined ? { ttlMs } : {}),
      });
    });
  }

  it("approves only with the exact payload hash; changed or missing hash is refused", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);
    const id = await seed(t, JSON.stringify({ target: "muse" }));
    const [row] = await t.query(api.admin.listPendingActions, { sessionToken: s });
    expect(row!.payloadHash).toBe(await hash(JSON.stringify({ target: "muse" })));
    expect(row!.expiresAt).toBeGreaterThan(Date.now());

    await expect(
      t.mutation(api.admin.resolvePendingAction, { sessionToken: s, actionId: id, decision: "approve" }),
    ).rejects.toThrow(/PAYLOAD_CHANGED/);
    await expect(
      t.mutation(api.admin.resolvePendingAction, {
        sessionToken: s,
        actionId: id,
        decision: "approve",
        payloadHash: await hash("something else"),
      }),
    ).rejects.toThrow(/PAYLOAD_CHANGED/);

    // Payload mutated after being shown: the displayed hash no longer binds
    const shown = row!.payloadHash;
    await t.run(async (ctx) => {
      await ctx.db.patch("actions", id, { payload: JSON.stringify({ target: "duet" }) });
    });
    await expect(
      t.mutation(api.admin.resolvePendingAction, {
        sessionToken: s,
        actionId: id,
        decision: "approve",
        payloadHash: shown,
      }),
    ).rejects.toThrow(/PAYLOAD_CHANGED/);
  });

  it("approves a matching action once and is idempotent-refusing afterwards", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);
    const id = await seed(t, "{\"a\":1}");
    const [row] = await t.query(api.admin.listPendingActions, { sessionToken: s });
    const res = await t.mutation(api.admin.resolvePendingAction, {
      sessionToken: s,
      actionId: id,
      decision: "approve",
      payloadHash: row!.payloadHash,
    });
    expect(res.status).toBe("approved");
    await expect(
      t.mutation(api.admin.resolvePendingAction, {
        sessionToken: s,
        actionId: id,
        decision: "approve",
        payloadHash: row!.payloadHash,
      }),
    ).rejects.toThrow(/INVALID_STATE/);
  });

  it("an expired action is persisted as expired and cannot be approved", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);
    const id = await seed(t, "{\"b\":2}", 60_000);
    const [row] = await t.query(api.admin.listPendingActions, { sessionToken: s });
    vi.advanceTimersByTime(61_000);

    const listed = await t.query(api.admin.listPendingActions, { sessionToken: s });
    expect(listed[0]!.status).toBe("expired");
    const stillPending = await t.query(api.admin.listPendingActions, {
      sessionToken: s,
      status: "pending",
    });
    expect(stillPending.length).toBe(0);

    const res = await t.mutation(api.admin.resolvePendingAction, {
      sessionToken: s,
      actionId: id,
      decision: "approve",
      payloadHash: row!.payloadHash,
    });
    expect(res.status).toBe("expired");
    const stored = await t.run(async (ctx) => ctx.db.get("actions", id));
    expect(stored?.status).toBe("expired");
  });
});

describe("fix 6: migrations paginate with a cursor", () => {
  it("migrates > 200 messages and > 200 inline versions across batches", async () => {
    const t = convexTest(schema, modules);
    await session(t);
    const total = 230;
    await t.run(async (ctx) => {
      const room = await ctx.db.query("rooms").first();
      const artId = await ctx.db.insert("artifacts", {
        roomId: room!._id,
        author: "instinct",
        title: "Legacy",
        kind: "markdown",
        currentVersion: total,
        createdAt: 1,
        updatedAt: 1,
      });
      for (let i = 0; i < total; i += 1) {
        await ctx.db.insert("messages", {
          roomId: room!._id,
          seq: 1000 + i,
          author: "owner",
          authorType: "human",
          text: `legacy @muse ${i}`,
          mentions: [],
          via: "app",
          hop: 0,
          createdAt: 1,
        });
        await ctx.db.insert("artifactVersions", {
          artifactId: artId,
          n: i + 1,
          kind: "markdown",
          title: "Legacy",
          content: `# legacy ${i}`,
          sha256: "0".repeat(64),
          madeBy: "instinct",
          createdAt: 1,
        });
      }
    });

    let versionsCursor: number | undefined;
    let messagesCursor: number | undefined;
    let migratedMessages = 0;
    let migratedVersions = 0;
    let rounds = 0;
    for (;;) {
      const res: {
        migratedMessages: number;
        migratedVersions: number;
        versionsCursor: number;
        messagesCursor: number;
        hasMore: boolean;
      } = await t.mutation(internal.migrations.migrateSpike, {
        batchSize: 50,
        ...(versionsCursor !== undefined ? { versionsCursor } : {}),
        ...(messagesCursor !== undefined ? { messagesCursor } : {}),
      });
      migratedMessages += res.migratedMessages;
      migratedVersions += res.migratedVersions;
      versionsCursor = res.versionsCursor;
      messagesCursor = res.messagesCursor;
      rounds += 1;
      if (!res.hasMore) break;
      expect(rounds).toBeLessThan(50);
    }
    expect(rounds).toBeGreaterThan(4);
    expect(migratedMessages).toBe(total);
    expect(migratedVersions).toBe(total);

    const leftover = await t.run(async (ctx) => {
      const msgs = await ctx.db.query("messages").collect();
      const vers = await ctx.db.query("artifactVersions").collect();
      return {
        msgNoStatus: msgs.filter((m) => m.status === undefined).length,
        verInline: vers.filter((v) => v.content !== undefined).length,
        verNoStorage: vers.filter((v) => v.storageId === undefined).length,
        mentioned: msgs.filter((m) => m.mentions.includes("muse")).length,
      };
    });
    expect(leftover).toEqual({
      msgNoStatus: 0,
      verInline: 0,
      verNoStorage: 0,
      mentioned: total,
    });
  });
});

describe("fix 7 & auth separation: /files, owner functions, agent routes", () => {
  it("returns 400 for a malformed percent-encoded /files path (not 500)", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);
    for (const bad of ["%E0", "%E0%A4%A", "%"]) {
      const res = await t.fetch(`/files/${bad}`, { headers: bearer(s) });
      expect(res.status).toBe(400);
    }
    expect((await t.fetch("/files/a%2Fb", { headers: bearer(s) })).status).toBe(400);
  });

  it("refuses a revoked device and an agent token on /files", async () => {
    const t = convexTest(schema, modules);
    const first = await pair(t, SETUP_CODE, "Primary");
    if (!first.ok) throw new Error("pair");
    await t.mutation(api.auth.createSetupCode, {
      sessionToken: first.sessionToken,
      codeHash: await hash("parley_setup_second_device_0123456789"),
    });
    const second = await pair(t, "parley_setup_second_device_0123456789", "Second");
    if (!second.ok) throw new Error("pair2");
    const muse = await agentToken(t, first.sessionToken, "muse");

    expect(
      (await t.fetch("/files/abc", { headers: bearer(second.sessionToken) })).status,
    ).toBe(404);
    await t.mutation(api.auth.revokeDevice, {
      sessionToken: first.sessionToken,
      deviceId: second.deviceId,
    });
    expect(
      (await t.fetch("/files/abc", { headers: bearer(second.sessionToken) })).status,
    ).toBe(401);
    expect((await t.fetch("/files/abc", { headers: bearer(muse) })).status).toBe(401);
  });

  it("refuses agent tokens on every owner function and device sessions on /mcp and /v1/*", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);
    const muse = await agentToken(t, s, "muse");

    await expect(t.query(api.messages.feed, { sessionToken: muse })).rejects.toThrow();
    await expect(t.query(api.admin.getSettings, { sessionToken: muse })).rejects.toThrow();
    await expect(t.query(api.admin.listAgents, { sessionToken: muse })).rejects.toThrow();
    await expect(
      t.mutation(api.messages.send, { sessionToken: muse, text: "x", clientId: "c" }),
    ).rejects.toThrow();
    await expect(
      t.mutation(api.admin.createAgentToken, { sessionToken: muse, participant: "dots" }),
    ).rejects.toThrow();
    await expect(
      t.mutation(api.auth.createSetupCode, {
        sessionToken: muse,
        codeHash: await hash("y".repeat(40)),
      }),
    ).rejects.toThrow();

    for (const [path, method, body] of [
      ["/mcp", "POST", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })],
      ["/v1/whoami", "GET", undefined],
      ["/v1/messages", "GET", undefined],
      ["/v1/mentions", "GET", undefined],
      ["/v1/messages", "POST", JSON.stringify({ text: "x", idempotency_key: "k" })],
      [
        "/v1/artifacts",
        "POST",
        JSON.stringify({ title: "t", kind: "markdown", content: "c", idempotency_key: "k" }),
      ],
    ] as const) {
      const res = await t.fetch(path, {
        method,
        headers: bearer(s),
        ...(body !== undefined ? { body } : {}),
      });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("one agent updating another agent's artifact gets 403", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);
    const muse = await agentToken(t, s, "muse");
    const duet = await agentToken(t, s, "duet");
    await t.mutation(api.messages.send, { sessionToken: s, text: "@muse @duet go", clientId: "a-1" });

    const created = await t.fetch("/v1/artifacts", {
      method: "POST",
      headers: bearer(muse),
      body: JSON.stringify({ title: "Mine", kind: "markdown", content: "# mine", idempotency_key: "m-1" }),
    });
    expect(created.status).toBe(201);
    const { artifact_id } = await created.json();

    const hijack = await t.fetch("/v1/artifacts", {
      method: "POST",
      headers: bearer(duet),
      body: JSON.stringify({
        title: "Stolen",
        kind: "markdown",
        content: "# stolen",
        artifact_id,
        idempotency_key: "d-1",
      }),
    });
    expect(hijack.status).toBe(403);
    expect(await readEvents(t, "duet")).toBe(1);
  });

  it("stops reading a chunked body without Content-Length once it passes the cap", async () => {
    const t = convexTest(schema, modules);
    const s = await session(t);
    const muse = await agentToken(t, s, "muse");
    let pulled = 0;
    const chunk = new TextEncoder().encode("a".repeat(64 * 1024));
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 200) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
    });
    const res = await t.fetch("/v1/messages", {
      method: "POST",
      headers: bearer(muse),
      body: stream,
      // @ts-expect-error -- Node fetch requires duplex for streaming request bodies
      duplex: "half",
    });
    expect(res.status).toBe(413);
    // 256 KB cap / 64 KB chunks: reading must stop shortly after the cap, far below 200 pulls
    expect(pulled).toBeLessThan(MAX_REQUEST_BYTES / (64 * 1024) + 10);
    expect(await readEvents(t, "muse")).toBe(1);
  });
});
