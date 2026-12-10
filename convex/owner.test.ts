/**
 * Ownership: Owner auth, Owner API, and Spike migration verification tests (`convex/owner.test.ts`).
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { sha256Hex } from "./validation";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");

const TEST_CODE = "parley_owner_setup_secret_0123456789";

describe("Owner Auth, Owner API & Spike Migration", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T12:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  it("pairs devices with setup code, rate-limits failures, and refuses unpaired/revoked sessions", async () => {
    const t = convexTest(schema, modules);

    // Unpaired calls to owner queries & mutations must be refused
    await expect(
      t.query(api.messages.feed, { sessionToken: "parley_dev_unpaired_000000" }),
    ).rejects.toThrow();
    await expect(
      t.mutation(api.messages.send, {
        sessionToken: "parley_dev_unpaired_000000",
        text: "hi",
        clientId: "c1",
      }),
    ).rejects.toThrow();
    await expect(
      t.query(api.admin.getSettings, { sessionToken: "short" }),
    ).rejects.toThrow();

    // The global ceiling is 50 failures/hour: even with correct code the 51st attempt is limited
    for (let i = 0; i < 50; i += 1) {
      const bad = await t.mutation(api.auth.pairDevice, {
        setupCode: "wrong_setup_code_1234",
        deviceName: "Attacker",
        platform: "web",
      });
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.code).toBe("INVALID_SETUP_CODE");
    }

    const lockedOut = await t.mutation(api.auth.pairDevice, {
      setupCode: TEST_CODE,
      deviceName: "Legit iPhone",
      platform: "ios",
    });
    expect(lockedOut.ok).toBe(false);
    if (!lockedOut.ok) {
      expect(lockedOut.code).toBe("RATE_LIMITED");
      expect(lockedOut.retryAfterSeconds).toBeGreaterThan(0);
    }

    // Advance past the 1-hour rate limit window -> pairing succeeds
    vi.advanceTimersByTime(61 * 60 * 1000);
    const paired = await t.mutation(api.auth.pairDevice, {
      setupCode: TEST_CODE,
      deviceName: "MacBook",
      platform: "mac",
    });
    expect(paired.ok).toBe(true);
    if (!paired.ok) throw new Error("Expected pairing success");

    const devices = await t.query(api.auth.listDevices, {
      sessionToken: paired.sessionToken,
    });
    expect(devices.devices.length).toBe(1);
    expect(devices.devices[0]!.isCurrent).toBe(true);
    expect(devices.isDone).toBe(true);

    // Revoking device immediately invalidates its session
    await t.mutation(api.auth.revokeDevice, {
      sessionToken: paired.sessionToken,
      deviceId: paired.deviceId,
    });
    await expect(
      t.query(api.auth.sessionInfo, { sessionToken: paired.sessionToken }),
    ).rejects.toThrow();
  });

  it("supports room feed pagination, clientId idempotency, reactions, read cursors, pins <= 4, ticks across versions, actions, and settings", async () => {
    const t = convexTest(schema, modules);
    const paired = await t.mutation(api.auth.pairDevice, {
      setupCode: TEST_CODE,
      deviceName: "CLI",
      platform: "cli",
    });
    if (!paired.ok) throw new Error("pair failed");
    const session = paired.sessionToken;

    // Send 3 messages + idempotent clientId retry
    const s1 = await t.mutation(api.messages.send, {
      sessionToken: session,
      text: "Hello @Duet",
      clientId: "cli-1",
    });
    const s1Dup = await t.mutation(api.messages.send, {
      sessionToken: session,
      text: "Hello @Duet",
      clientId: "cli-1",
    });
    expect(s1Dup.deduped).toBe(true);
    expect(s1Dup.seq).toBe(s1.seq);

    // Different payload with same clientId throws
    await expect(
      t.mutation(api.messages.send, {
        sessionToken: session,
        text: "Tampered",
        clientId: "cli-1",
      }),
    ).rejects.toThrow();

    await t.mutation(api.messages.send, {
      sessionToken: session,
      text: "Second",
      clientId: "cli-2",
    });
    const s3 = await t.mutation(api.messages.send, {
      sessionToken: session,
      text: "Third",
      clientId: "cli-3",
    });

    // Feed pagination by seq
    const pageLatest = await t.query(api.messages.feed, {
      sessionToken: session,
      limit: 2,
    });
    expect(pageLatest.messages.map((m) => m.seq)).toEqual([2, 3]);
    expect(pageLatest.hasMore).toBe(true);

    const pageOlder = await t.query(api.messages.feed, {
      sessionToken: session,
      beforeSeq: pageLatest.messages[0]!.seq,
      limit: 2,
    });
    expect(pageOlder.messages.map((m) => m.seq)).toEqual([1]);
    expect(pageOlder.hasMore).toBe(false);

    // Reactions toggle
    const added = await t.mutation(api.messages.toggleReaction, {
      sessionToken: session,
      messageId: s3.messageId,
      emoji: "👍",
    });
    expect(added.added).toBe(true);
    const feedWithReaction = await t.query(api.messages.feed, {
      sessionToken: session,
      limit: 1,
    });
    expect(feedWithReaction.messages[0]!.reactions).toEqual([
      { emoji: "👍", count: 1, participants: ["owner"] },
    ]);

    // Read cursor monotonic
    await t.mutation(api.messages.markRead, { sessionToken: session, seq: 3 });
    await t.mutation(api.messages.markRead, { sessionToken: session, seq: 1 });
    const cursors = await t.query(api.messages.getCursors, {
      sessionToken: session,
    });
    expect(cursors.find((c) => c.participant === "owner")?.lastSeq).toBe(3);

    // Create 5 artifacts via duet gateway & verify pins <= 4 + checklist ticks survive v2
    const tok = await t.mutation(api.admin.createAgentToken, {
      sessionToken: session,
      participant: "duet",
    });
    const artifactIds: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(650_000);
      await t.mutation(api.messages.send, {
        sessionToken: session,
        text: `@duet make ${i}`,
        clientId: `make-${i}`,
      });
      const res = await t.fetch("/v1/artifacts", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tok.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: `Artifact ${i}`,
          kind: "blocks",
          content: JSON.stringify({
            blocks: [
              {
                type: "checklist",
                items: [{ id: "chk-1", text: "Step one", done: false }],
              },
            ],
          }),
          idempotency_key: `a-${i}`,
        }),
      });
      expect(res.status).toBe(201);
      artifactIds.push(((await res.json()) as { artifact_id: string }).artifact_id);
    }

    // Pin 4 succeed, 5th refuses
    for (let i = 0; i < 4; i += 1) {
      await t.mutation(api.artifacts.pin, {
        sessionToken: session,
        artifactId: artifactIds[i] as never,
      });
    }
    await expect(
      t.mutation(api.artifacts.pin, {
        sessionToken: session,
        artifactId: artifactIds[4] as never,
      }),
    ).rejects.toThrow();

    await t.mutation(api.artifacts.unpin, {
      sessionToken: session,
      artifactId: artifactIds[1] as never,
    });
    const pins = await t.query(api.artifacts.listPins, { sessionToken: session });
    expect(pins.length).toBe(3);

    // Tick checklist item on artifact 0, then update artifact 0 to v2 -> tick persists!
    await t.mutation(api.artifacts.tickChecklistItem, {
      sessionToken: session,
      artifactId: artifactIds[0] as never,
      itemId: "chk-1",
      done: true,
    });
    vi.advanceTimersByTime(650_000);
    await t.mutation(api.messages.send, {
      sessionToken: session,
      text: "@duet update v2",
      clientId: "upd-v2",
    });
    const v2Res = await t.fetch("/v1/artifacts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tok.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: "Artifact 0 v2",
        kind: "blocks",
        content: JSON.stringify({
          blocks: [
            {
              type: "checklist",
              items: [{ id: "chk-1", text: "Step one updated", done: false }],
            },
          ],
        }),
        artifact_id: artifactIds[0],
        idempotency_key: "a-0-v2",
      }),
    });
    expect(v2Res.status).toBe(201);
    const fetched = await t.query(api.artifacts.get, {
      sessionToken: session,
      artifactId: artifactIds[0] as never,
    });
    expect(fetched?.artifact.currentVersion).toBe(2);
    expect(fetched?.artifact.ticks).toEqual({ "chk-1": true });

    // Agent mode + pending actions + settings
    await t.mutation(api.admin.setAgentMode, {
      sessionToken: session,
      participant: "dots",
      mode: "paste",
    });
    const agents = await t.query(api.admin.listAgents, { sessionToken: session });
    expect(agents.find((a) => a.handle === "dots")?.mode).toBe("paste");

    const actionId = await t.run(async (ctx) => {
      const room = await ctx.db.query("rooms").first();
      return await ctx.db.insert("actions", {
        roomId: room!._id,
        type: "ping_agent",
        payload: JSON.stringify({ target: "dots" }),
        proposedBy: "host",
        status: "pending",
        createdAt: Date.now(),
      });
    });
    const pending = await t.query(api.admin.listPendingActions, {
      sessionToken: session,
      status: "pending",
    });
    expect(pending.length).toBe(1);
    await t.mutation(api.admin.resolvePendingAction, {
      sessionToken: session,
      actionId,
      decision: "approve",
      payloadHash: pending[0]!.payloadHash,
    });

    const updatedSettings = await t.mutation(api.admin.updateSettings, {
      sessionToken: session,
      maker: "duet",
      roomPaused: false,
    });
    expect(updatedSettings.maker).toBe("duet");
  });

  it("migrates legacy spike agentTokens and inline artifactVersions into tokens and file storage", async () => {
    const t = convexTest(schema, modules);
    const paired = await t.mutation(api.auth.pairDevice, {
      setupCode: TEST_CODE,
      deviceName: "CLI",
      platform: "cli",
    });
    if (!paired.ok) throw new Error("pair failed");

    const legacyHash = await sha256Hex("parley_spk_migrate_test_0123456789");
    await t.run(async (ctx) => {
      const room = await ctx.db.query("rooms").first();
      await ctx.db.insert("agentTokens", {
        participant: "instinct",
        tokenHash: legacyHash,
        scopes: ["chat:read", "chat:post", "artifacts:write"],
        createdAt: 1000,
      });
      const artId = await ctx.db.insert("artifacts", {
        roomId: room!._id,
        author: "instinct",
        title: "Legacy Note",
        kind: "markdown",
        currentVersion: 1,
        createdAt: 1000,
        updatedAt: 1000,
      });
      await ctx.db.insert("artifactVersions", {
        artifactId: artId,
        n: 1,
        kind: "markdown",
        title: "Legacy Note",
        content: "# Migrated content",
        sha256: await sha256Hex("# Migrated content"),
        sizeBytes: 18,
        madeBy: "instinct",
        idempotencyKey: "leg-1",
        createdAt: 1000,
      });
    });

    const mig = await t.mutation(internal.migrations.migrateSpike, {});
    expect(mig.migratedTokens).toBe(1);
    expect(mig.migratedVersions).toBe(1);

    const remainingLegacy = await t.run(async (ctx) =>
      ctx.db.query("agentTokens").take(10),
    );
    expect(remainingLegacy.length).toBe(0);

    const ver = await t.run(async (ctx) =>
      ctx.db.query("artifactVersions").first(),
    );
    expect(ver?.storageId).toBeDefined();
    expect(ver?.content).toBeUndefined();

    // Serve migrated file via GET /files/:versionId
    const res = await t.fetch(`/files/${ver!._id}`, {
      headers: { Authorization: `Bearer ${paired.sessionToken}` },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("# Migrated content");
  });
});
