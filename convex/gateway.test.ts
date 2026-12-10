/**
 * Ownership: Hardened Agent Gateway Vitest + convex-test verification suite (`convex/gateway.test.ts`).
 * Covers concurrent seq monotonicity, read-only Bearer auth, legacy token compat,
 * MCP metering on all methods, 413 > 256 KB, .strict() REST, separate idempotency namespaces
 * + 409 payload conflict, monotonic hop counts, control/bidi flagging, artifact storage + 10-version eviction.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import {
  constantTimeEqual,
  sha256Hex,
  type AgentHandle,
  type TokenScope,
} from "./validation";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");

const TEST_SETUP_CODE = "parley_test_setup_code_0123456789abcdef";

async function pairOwnerDevice(t: ReturnType<typeof convexTest>): Promise<string> {
  const res = await t.mutation(api.auth.pairDevice, {
    setupCode: TEST_SETUP_CODE,
    deviceName: "Test Mac",
    platform: "mac",
  });
  if (!res.ok) {
    throw new Error(`Failed to pair test device: ${res.code}`);
  }
  return res.sessionToken;
}

async function seedTokens(
  t: ReturnType<typeof convexTest>,
  sessionToken: string,
  overrides?: Partial<Record<AgentHandle, TokenScope[]>>,
): Promise<Record<AgentHandle, string>> {
  const handles: AgentHandle[] = ["muse", "instinct", "dots", "duet"];
  const tokens = {} as Record<AgentHandle, string>;
  for (const participant of handles) {
    const issued = await t.mutation(api.admin.createAgentToken, {
      sessionToken,
      participant,
      ...(overrides?.[participant] !== undefined
        ? { scopes: overrides[participant] }
        : {}),
      revokeExisting: true,
    });
    tokens[participant] = issued.token;
  }
  return tokens;
}

let sayCounter = 0;
async function ownerSay(
  t: ReturnType<typeof convexTest>,
  sessionToken: string,
  text: string,
) {
  sayCounter += 1;
  return await t.mutation(api.messages.send, {
    sessionToken,
    text,
    clientId: `test-say-${sayCounter}-${Date.now()}`,
    via: "cli",
  });
}

function authHeaders(token: string, json = true): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (json) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
}

describe("Hardened Agent Gateway (M1a)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T00:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_SETUP_CODE;
    sayCounter = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  it("allocates strictly increasing seq under 50 concurrent inserts", async () => {
    const t = convexTest(schema, modules);
    const session = await pairOwnerDevice(t);
    const total = 50;
    const results = await Promise.all(
      Array.from({ length: total }, (_, idx) =>
        t.mutation(api.messages.send, {
          sessionToken: session,
          text: `concurrent message #${idx}`,
          clientId: `conc-${idx}`,
        }),
      ),
    );
    const seqs = results.map((r) => r.seq).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: total }, (_, i) => i + 1));
    expect(new Set(seqs).size).toBe(total);
  });

  it("enforces Bearer-only auth, .strict() REST, read-only auth (lastUsedAt only on post), and legacy agentTokens", async () => {
    const t = convexTest(schema, modules);
    const session = await pairOwnerDevice(t);
    const tokens = await seedTokens(t, session, {
      dots: ["chat:read"],
    });

    expect(constantTimeEqual("abc123", "abc123")).toBe(true);
    expect(constantTimeEqual("abc123", "abc124")).toBe(false);
    expect(constantTimeEqual("abc123", "abc1234")).toBe(false);

    // Missing / bad header -> 401 with zero writes
    expect((await t.fetch("/v1/whoami")).status).toBe(401);
    expect(
      (
        await t.fetch("/v1/whoami", {
          headers: { Authorization: "Basic dXNlcjpwYXNz" },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await t.fetch("/v1/whoami", {
          headers: authHeaders("parley_tok_wrong_token_0000000000000", false),
        })
      ).status,
    ).toBe(401);

    // Query-string token forbidden even alongside valid Bearer header
    for (const qs of ["token", "access_token", "api_key", "key"]) {
      const restRes = await t.fetch(`/v1/whoami?${qs}=${tokens.muse}`, {
        headers: authHeaders(tokens.muse, false),
      });
      expect(restRes.status).toBe(401);

      const mcpRes = await t.fetch(`/mcp?${qs}=${tokens.muse}`, {
        method: "POST",
        headers: authHeaders(tokens.muse),
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(mcpRes.status).toBe(401);
    }

    // Stored token is hashed (never plaintext)
    const storedRows = await t.run(async (ctx) => ctx.db.query("tokens").take(20));
    expect(storedRows.length).toBe(4);
    for (const row of storedRows) {
      expect(row.tokenHash).not.toContain("parley_tok_");
      expect(row.tokenHash).toMatch(/^[a-f0-9]{64}$/);
      expect(row.lastUsedAt).toBeUndefined();
    }

    // Read requests (whoami, read_messages, MCP initialize/tools/list) must NOT update lastUsedAt
    expect(
      (await t.fetch("/v1/whoami", { headers: authHeaders(tokens.muse, false) }))
        .status,
    ).toBe(200);
    expect(
      (await t.fetch("/v1/messages", { headers: authHeaders(tokens.muse, false) }))
        .status,
    ).toBe(200);
    expect(
      (
        await t.fetch("/mcp", {
          method: "POST",
          headers: authHeaders(tokens.muse),
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        })
      ).status,
    ).toBe(200);

    const museTokenBeforePost = await t.run(async (ctx) =>
      ctx.db
        .query("tokens")
        .withIndex("by_participant", (q) => q.eq("participant", "muse"))
        .unique(),
    );
    expect(museTokenBeforePost?.lastUsedAt).toBeUndefined();

    // Insufficient scope
    const scopeRes = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.dots),
      body: JSON.stringify({ text: "hi", idempotency_key: "scope-1" }),
    });
    expect(scopeRes.status).toBe(403);

    // .strict() REST rejects unknown `author` field with 400
    await ownerSay(t, session, "@muse check");
    const strictReject = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({
        author: "duet",
        text: "spoof test",
        idempotency_key: "spoof-1",
      }),
    });
    expect(strictReject.status).toBe(400);

    // Valid post succeeds, derives author from token hash, and updates lastUsedAt
    const postRes = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({
        text: "legit post",
        idempotency_key: "legit-1",
      }),
    });
    expect(postRes.status).toBe(201);
    const postJson = (await postRes.json()) as {
      message: { author: string; author_type: string };
    };
    expect(postJson.message.author).toBe("muse");
    expect(postJson.message.author_type).toBe("agent");

    const museTokenAfterPost = await t.run(async (ctx) =>
      ctx.db
        .query("tokens")
        .withIndex("by_participant", (q) => q.eq("participant", "muse"))
        .unique(),
    );
    expect(museTokenAfterPost?.lastUsedAt).toBeDefined();

    // Revoked token rejected
    const tokList = await t.query(api.admin.listAgentTokens, {
      sessionToken: session,
      participant: "muse",
    });
    await t.mutation(api.admin.revokeAgentToken, {
      sessionToken: session,
      tokenId: tokList[0]!.id,
    });
    const revokedRes = await t.fetch("/v1/whoami", {
      headers: authHeaders(tokens.muse, false),
    });
    expect(revokedRes.status).toBe(401);

    // Legacy spike `agentTokens` row continues working seamlessly
    const legacyPlain = "parley_spk_legacy_token_0123456789abcdef";
    const legacyHash = await sha256Hex(legacyPlain);
    await t.run(async (ctx) => {
      await ctx.db.insert("agentTokens", {
        participant: "muse",
        tokenHash: legacyHash,
        scopes: ["chat:read", "chat:post"],
        createdAt: Date.now(),
      });
    });
    const legacyWhoami = await t.fetch("/v1/whoami", {
      headers: authHeaders(legacyPlain, false),
    });
    expect(legacyWhoami.status).toBe(200);
    expect(((await legacyWhoami.json()) as { participant: string }).participant).toBe(
      "muse",
    );
  });

  it("enforces loop rules, cannot lower hop by replying to older mention, and flags control/bidi text", async () => {
    const t = convexTest(schema, modules);
    const session = await pairOwnerDevice(t);
    const tokens = await seedTokens(t, session);

    // 1. Empty room: un-mentioned agent refused
    const emptyRes = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.instinct),
      body: JSON.stringify({ text: "hello?", idempotency_key: "m-0" }),
    });
    expect(emptyRes.status).toBe(409);

    // 2. Owner mentions @muse only -> instinct refused, muse allowed
    await ownerSay(t, session, "@muse start");
    const instinctRefused = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.instinct),
      body: JSON.stringify({ text: "butting in", idempotency_key: "m-1" }),
    });
    expect(instinctRefused.status).toBe(409);

    // 3. Hop budget 3 chain + anti-hop-lowering check
    const hop1 = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({
        text: "@duet @dots hop 1",
        idempotency_key: "hop-1",
      }),
    });
    expect(hop1.status).toBe(201);
    const hop1Json = (await hop1.json()) as { message: { id: string; seq: number } };

    // Muse cannot post again without new mention/human message
    vi.advanceTimersByTime(25_000);
    const museRepeat = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({ text: "double post", idempotency_key: "hop-1b" }),
    });
    expect(museRepeat.status).toBe(409);

    const hop2 = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.duet),
      body: JSON.stringify({
        text: "@instinct hop 2",
        idempotency_key: "hop-2",
      }),
    });
    expect(hop2.status).toBe(201);

    const hop3 = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.instinct),
      body: JSON.stringify({ text: "@dots hop 3", idempotency_key: "hop-3" }),
    });
    expect(hop3.status).toBe(201);

    // Dots tries to lower its hop by passing reply_to = hop1 (hop 1) instead of hop3 (hop 3) -> still 409!
    const hopLowerAttempt = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.dots),
      body: JSON.stringify({
        text: "trying to lower hop",
        reply_to: hop1Json.message.id,
        idempotency_key: "hop-4",
      }),
    });
    expect(hopLowerAttempt.status).toBe(409);
    expect(((await hopLowerAttempt.json()) as { code: string }).code).toBe(
      "HOP_BUDGET_EXCEEDED",
    );

    // 4. Max 4 consecutive agent messages
    vi.advanceTimersByTime(25_000);
    await ownerSay(t, session, "sound off everyone");

    for (const [idx, agent] of (
      ["muse", "duet", "instinct", "dots"] as const
    ).entries()) {
      const text = agent === "dots" ? "@muse ping" : `reply ${idx + 1}`;
      const res = await t.fetch("/v1/messages", {
        method: "POST",
        headers: authHeaders(tokens[agent]),
        body: JSON.stringify({ text, idempotency_key: `consec-${idx}` }),
      });
      expect(res.status).toBe(201);
    }

    vi.advanceTimersByTime(25_000);
    const fifthRefused = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({ text: "5th consecutive", idempotency_key: "consec-5" }),
    });
    expect(fifthRefused.status).toBe(409);
    expect(((await fifthRefused.json()) as { code: string }).code).toBe(
      "CONSECUTIVE_LIMIT",
    );

    // 5. Global & per-agent pause + control/bidi flagging
    await ownerSay(t, session, "@muse @duet resume");
    await t.mutation(api.admin.setRoomPaused, {
      sessionToken: session,
      paused: true,
    });
    const pausedRes = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({ text: "while paused", idempotency_key: "p-1" }),
    });
    expect(pausedRes.status).toBe(409);
    expect(((await pausedRes.json()) as { code: string }).code).toBe("ROOM_PAUSED");

    await t.mutation(api.admin.setRoomPaused, {
      sessionToken: session,
      paused: false,
    });
    await t.mutation(api.admin.setAgentPaused, {
      sessionToken: session,
      participant: "muse",
      paused: true,
    });
    const agentPaused = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({ text: "muse paused", idempotency_key: "p-2" }),
    });
    expect(agentPaused.status).toBe(409);
    expect(((await agentPaused.json()) as { code: string }).code).toBe(
      "PARTICIPANT_PAUSED",
    );

    // Text with bidi override is stored verbatim and flagged `has_control_chars: true`
    const bidiText = "Hello\u202Eworld";
    const duetAllowed = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.duet),
      body: JSON.stringify({ text: bidiText, idempotency_key: "p-3" }),
    });
    expect(duetAllowed.status).toBe(201);
    const duetJson = (await duetAllowed.json()) as {
      message: { text: string; has_control_chars: boolean };
    };
    expect(duetJson.message.text).toBe(bidiText);
    expect(duetJson.message.has_control_chars).toBe(true);
  });

  it("meters every MCP method and enforces cooldown, read/post/artifact limits, and 413 > 256 KB", async () => {
    const t = convexTest(schema, modules);
    const session = await pairOwnerDevice(t);
    const tokens = await seedTokens(t, session);

    // 413 above 256 KB by Content-Length and by actual body length
    const over256KbHeader = await t.fetch("/v1/messages", {
      method: "POST",
      headers: {
        ...authHeaders(tokens.muse),
        "Content-Length": String(256 * 1024 + 1),
      },
      body: JSON.stringify({ text: "small", idempotency_key: "k" }),
    });
    expect(over256KbHeader.status).toBe(413);

    const hugeBody = JSON.stringify({
      title: "Huge",
      kind: "markdown",
      content: "a".repeat(256 * 1024 + 100),
      idempotency_key: "huge-1",
    });
    expect(
      (
        await t.fetch("/v1/artifacts", {
          method: "POST",
          headers: authHeaders(tokens.muse),
          body: hugeBody,
        })
      ).status,
    ).toBe(413);
    expect(
      (
        await t.fetch("/mcp", {
          method: "POST",
          headers: authHeaders(tokens.muse),
          body: hugeBody,
        })
      ).status,
    ).toBe(413);

    // Meter EVERY MCP method (30/min read limit covers initialize, tools/list, ping)
    for (let i = 0; i < 30; i += 1) {
      const method = i % 3 === 0 ? "initialize" : i % 3 === 1 ? "tools/list" : "ping";
      const r = await t.fetch("/mcp", {
        method: "POST",
        headers: authHeaders(tokens.instinct),
        body: JSON.stringify({ jsonrpc: "2.0", id: i + 1, method }),
      });
      expect(r.status).toBe(200);
    }
    const mcp31 = await t.fetch("/mcp", {
      method: "POST",
      headers: authHeaders(tokens.instinct),
      body: JSON.stringify({ jsonrpc: "2.0", id: 31, method: "tools/list" }),
    });
    expect(mcp31.status).toBe(429);
    expect(Number(mcp31.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);

    // Cooldown ~20s
    await ownerSay(t, session, "@muse go");
    expect(
      (
        await t.fetch("/v1/messages", {
          method: "POST",
          headers: authHeaders(tokens.muse),
          body: JSON.stringify({ text: "first", idempotency_key: "cd-1" }),
        })
      ).status,
    ).toBe(201);

    await ownerSay(t, session, "@muse again");
    vi.advanceTimersByTime(5_000);
    const pCooldown = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({ text: "too fast", idempotency_key: "cd-2" }),
    });
    expect(pCooldown.status).toBe(429);
    expect(Number(pCooldown.headers.get("Retry-After"))).toBeGreaterThanOrEqual(14);
  });

  it("separates message vs artifact idempotency namespaces and returns 409 on payload conflict", async () => {
    const t = convexTest(schema, modules);
    const session = await pairOwnerDevice(t);
    const tokens = await seedTokens(t, session);

    await ownerSay(t, session, "@muse idempotency test");

    // 1. Message with key "shared-key"
    const m1 = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({ text: "once only", idempotency_key: "shared-key" }),
    });
    expect(m1.status).toBe(201);

    // Same key + same payload -> 200 deduped
    const mDup = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({ text: "once only", idempotency_key: "shared-key" }),
    });
    expect(mDup.status).toBe(200);
    expect(((await mDup.json()) as { deduped: boolean }).deduped).toBe(true);

    // Same key + DIFFERENT payload -> 409 IDEMPOTENCY_CONFLICT
    const mConflict = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({ text: "changed text", idempotency_key: "shared-key" }),
    });
    expect(mConflict.status).toBe(409);
    expect(((await mConflict.json()) as { code: string }).code).toBe(
      "IDEMPOTENCY_CONFLICT",
    );

    // 2. Artifact with the SAME key "shared-key" does NOT collide with message!
    vi.advanceTimersByTime(25_000);
    await ownerSay(t, session, "@muse artifact same key");
    const a1 = await t.fetch("/v1/artifacts", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({
        title: "Separate NS",
        kind: "markdown",
        content: "# Separate",
        idempotency_key: "shared-key",
      }),
    });
    expect(a1.status).toBe(201);

    // Also message with explicit "artifact:shared-key" does NOT collide!
    vi.advanceTimersByTime(25_000);
    await ownerSay(t, session, "@muse prefix check");
    const mPrefix = await t.fetch("/v1/messages", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({
        text: "prefix safe",
        idempotency_key: "artifact:shared-key",
      }),
    });
    expect(mPrefix.status).toBe(201);

    // Artifact same key + different payload -> 409 IDEMPOTENCY_CONFLICT
    const aConflict = await t.fetch("/v1/artifacts", {
      method: "POST",
      headers: authHeaders(tokens.muse),
      body: JSON.stringify({
        title: "Changed",
        kind: "markdown",
        content: "# Different",
        idempotency_key: "shared-key",
      }),
    });
    expect(aConflict.status).toBe(409);
    expect(((await aConflict.json()) as { code: string }).code).toBe(
      "IDEMPOTENCY_CONFLICT",
    );
  });

  it("validates blocks, stores content in file storage, keeps last 10 versions, and serves via GET /files/:versionId", async () => {
    const t = convexTest(schema, modules);
    const session = await pairOwnerDevice(t);
    const tokens = await seedTokens(t, session);

    await ownerSay(t, session, "@duet post blocks");

    // Unknown block / unsafe URL / > 200 KB -> 422
    expect(
      (
        await t.fetch("/v1/artifacts", {
          method: "POST",
          headers: authHeaders(tokens.duet),
          body: JSON.stringify({
            title: "Bad",
            kind: "blocks",
            content: JSON.stringify({
              blocks: [{ type: "html", html: "<script>1</script>" }],
            }),
            idempotency_key: "bad-1",
          }),
        })
      ).status,
    ).toBe(422);

    expect(
      (
        await t.fetch("/v1/artifacts", {
          method: "POST",
          headers: authHeaders(tokens.duet),
          body: JSON.stringify({
            title: "Big",
            kind: "markdown",
            content: "a".repeat(200 * 1024 + 1),
            idempotency_key: "bad-2",
          }),
        })
      ).status,
    ).toBe(422);

    // Create 11 versions -> v1 evicted, v2..v11 retained (10 versions)
    let artifactId = "";
    for (let vNum = 1; vNum <= 11; vNum += 1) {
      vi.advanceTimersByTime(650_000); // avoid 6/h artifact rate cap across 11 versions
      await ownerSay(t, session, `@duet version ${vNum}`);
      const res = await t.fetch("/v1/artifacts", {
        method: "POST",
        headers: authHeaders(tokens.duet),
        body: JSON.stringify({
          title: `Plan v${vNum}`,
          kind: "blocks",
          content: JSON.stringify({
            blocks: [{ type: "text", text: `Body version ${vNum}` }],
          }),
          ...(artifactId ? { artifact_id: artifactId } : {}),
          idempotency_key: `ver-${vNum}`,
        }),
      });
      expect(res.status).toBe(201);
      const json = (await res.json()) as { artifact_id: string; version: number };
      expect(json.version).toBe(vNum);
      artifactId = json.artifact_id;
    }

    const detail = await t.query(api.artifacts.get, {
      sessionToken: session,
      artifactId: artifactId as never,
    });
    expect(detail?.versions.map((v) => v.n)).toEqual([
      11, 10, 9, 8, 7, 6, 5, 4, 3, 2,
    ]);

    const latestVerId = detail!.versions[0]!.id;

    // File route refuses missing auth, query-string auth, and agent tokens
    expect((await t.fetch(`/files/${latestVerId}`)).status).toBe(401);
    expect(
      (await t.fetch(`/files/${latestVerId}?token=${session}`)).status,
    ).toBe(401);
    expect(
      (
        await t.fetch(`/files/${latestVerId}`, {
          headers: authHeaders(tokens.duet, false),
        })
      ).status,
    ).toBe(401);

    // File route serves content to authenticated owner session with security headers
    const fileRes = await t.fetch(`/files/${latestVerId}`, {
      headers: authHeaders(session, false),
    });
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(fileRes.headers.get("Content-Security-Policy")).toContain("sandbox");
    const fileBody = await fileRes.text();
    expect(fileBody).toContain("Body version 11");
  });

  it("conforms to stateless Streamable HTTP MCP", async () => {
    const t = convexTest(schema, modules);
    const session = await pairOwnerDevice(t);
    const tokens = await seedTokens(t, session);

    expect((await t.fetch("/mcp")).status).toBe(405);

    const initRes = await t.fetch("/mcp", {
      method: "POST",
      headers: authHeaders(tokens.duet),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26" },
      }),
    });
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as {
      result: { protocolVersion: string; instructions: string };
    };
    expect(initJson.result.protocolVersion).toBe("2025-03-26");
    expect(initJson.result.instructions.toLowerCase()).toContain("untrusted data");

    const listRes = await t.fetch("/mcp", {
      method: "POST",
      headers: authHeaders(tokens.duet),
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    const listJson = (await listRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(listJson.result.tools.map((x) => x.name)).toEqual([
      "whoami",
      "list_rooms",
      "read_messages",
      "list_mentions",
      "post_message",
      "post_artifact",
      "react",
      "ask_owner",
      "check_in",
      "file_items",
      "post_desk",
      "list_artifacts",
      "get_artifact",
      "edit_artifact",
      // Tasks TB3: advertised always, so the owner can allow them before the owner switches tasks on.
      "get_task",
      "task_turn",
    ]);

    await ownerSay(t, session, "＠duet fullwidth mention via mcp");
    const mentionsRes = await t.fetch("/mcp", {
      method: "POST",
      headers: authHeaders(tokens.duet),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "list_mentions", arguments: { since_cursor: 0 } },
      }),
    });
    const mentionsJson = (await mentionsRes.json()) as {
      result: { content: Array<{ text: string }> };
    };
    const mentionsPayload = JSON.parse(mentionsJson.result.content[0]!.text);
    expect(mentionsPayload.mentions.length).toBe(1);
    expect(mentionsPayload.mentions[0].text).toContain("＠duet");

    // Loop refusal over MCP returns isError: true with 409 status payload
    const unmentionedPost = await t.fetch("/mcp", {
      method: "POST",
      headers: authHeaders(tokens.instinct),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "post_message",
          arguments: { text: "nope", idempotency_key: "mcp-refuse-1" },
        },
      }),
    });
    const refusedJson = (await unmentionedPost.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(refusedJson.result.isError).toBe(true);
    expect(JSON.parse(refusedJson.result.content[0]!.text).status).toBe(409);
  });
});
