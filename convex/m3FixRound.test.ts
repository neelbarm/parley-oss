/**
 * Ownership: Test-first regression suite for the M3 Host engine money & security fix round (`convex/m3FixRound.test.ts`).
 */

import { convexTest } from "convex-test";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { ANTHROPIC_CLIENT_DEFAULTS, mapAnthropicMessageToHostResponse } from "./hostActions";
import { runHostTurn } from "./hostEngine";
import schema from "./schema";
import { reconcileAccountStorageBytes } from "./storageAccounting";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const TEST_CODE = "parley_m3_fix_round_setup_12345";

function makeTestActionCtx(t: ReturnType<typeof convexTest>): ActionCtx {
  const runQ = t.query as unknown as (ref: unknown, args: unknown) => Promise<unknown>;
  const runM = t.mutation as unknown as (ref: unknown, args: unknown) => Promise<unknown>;
  const runA = t.action as unknown as (ref: unknown, args: unknown) => Promise<unknown>;
  return {
    runQuery: (ref: unknown, args: unknown) => runQ(ref, args),
    runMutation: (ref: unknown, args: unknown) => runM(ref, args),
    runAction: (ref: unknown, args: unknown) => runA(ref, args),
    storage: {
      get: async (storageId: Id<"_storage">) => {
        const data = await t.run(async (ctx) => {
          const b = await ctx.storage.get(storageId);
          if (!b) return null;
          return {
            bytes: Array.from(new Uint8Array(await b.arrayBuffer())),
            type: b.type,
          };
        });
        return data
          ? new Blob([new Uint8Array(data.bytes)], { type: data.type })
          : null;
      },
      store: (blob: Blob) => t.run(async (ctx) => await ctx.storage.store(blob)),
      delete: (storageId: Id<"_storage">) => t.run(async (ctx) => await ctx.storage.delete(storageId)),
      getUrl: (storageId: Id<"_storage">) => t.run(async (ctx) => await ctx.storage.getUrl(storageId)),
      generateUploadUrl: () => t.run(async (ctx) => await ctx.storage.generateUploadUrl()),
    },
  } as unknown as ActionCtx;
}

async function setupRoomAndSession(t: ReturnType<typeof convexTest>) {
  const paired = await t.mutation(api.auth.pairDevice, {
    setupCode: TEST_CODE,
    deviceName: "FixRound Mac",
    platform: "mac",
  });
  if (!paired.ok) throw new Error("Pairing failed");
  return paired.sessionToken;
}

async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

describe("M3 fix round (money + security)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.PARLEY_PROD;
    delete process.env.HOST_ENDS_AT;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.PARLEY_PROD;
    delete process.env.HOST_ENDS_AT;
  });

  it("[1 + Nit] settles at reservedCents (never $0) on stream death / chunk failure / settle throw, and marks Host resting with calm line", async () => {
    const t = convexTest(schema, modules);
    const session = await setupRoomAndSession(t);

    const prep1 = await t.mutation(internal.host.prepareScheduledHostRun, {
      feature: "reply",
    });

    // Stream throws after request was sent
    const outcome1 = await runHostTurn(
      makeTestActionCtx(t),
      {
        roomId: prep1.roomId,
        runId: "stream-death-1",
        messageId: prep1.messageId,
        feature: "reply",
      },
      {
        async streamMessage() {
          throw new Error("Socket reset during stream");
        },
      },
    );
    expect(outcome1.status).toBe("resting");

    const status1 = await t.query(api.host.status, { sessionToken: session });
    expect(status1.spentTodayCents).toBeGreaterThan(0);
    expect(status1.reservedTodayCents).toBe(0);

    const feed1 = await t.query(api.messages.feed, { sessionToken: session });
    const msg1 = feed1.messages.find((m) => m.id === prep1.messageId);
    expect(msg1?.status).toBe("resting");
    expect(msg1?.text.length).toBeGreaterThan(0);

    // Settle failure (e.g. chunk-write or settle mutation fails) still settles at reservedCents
    const prep2 = await t.mutation(internal.host.prepareScheduledHostRun, {
      feature: "reply",
    });
    const baseCtx = makeTestActionCtx(t);
    const flakyCtx: ActionCtx = {
      ...baseCtx,
      runMutation: async (ref, args) => {
        if (getFunctionName(ref as never) === "host:settleHostBudget") {
          throw new Error("Transient OCC failure on settle");
        }
        return await baseCtx.runMutation(ref, args);
      },
    } as ActionCtx;

    const outcome2 = await runHostTurn(
      flakyCtx,
      {
        roomId: prep2.roomId,
        runId: "settle-throw-2",
        messageId: prep2.messageId,
        feature: "reply",
      },
      {
        async streamMessage({ onTextDelta }) {
          await onTextDelta("Partial reply");
          return {
            content: [{ type: "text", text: "Partial reply" }],
            stopReason: "end_turn",
            usage: { inputTokens: 100, outputTokens: 20 },
          };
        },
      },
    );
    expect(outcome2.status).toBe("resting");

    const status2 = await t.query(api.host.status, { sessionToken: session });
    expect(status2.spentTodayCents).toBeGreaterThan(status1.spentTodayCents);
    expect(status2.reservedTodayCents).toBe(0);

    const feed2 = await t.query(api.messages.feed, { sessionToken: session });
    const msg2 = feed2.messages.find((m) => m.id === prep2.messageId);
    expect(msg2?.status).toBe("resting");
    expect(msg2?.text).toContain("Partial reply");
  });

  it("[2] clamps Host daily cap to max 200 cents ($2/day)", async () => {
    const t = convexTest(schema, modules);
    const session = await setupRoomAndSession(t);

    const updated = await t.mutation(api.admin.updateSettings, {
      sessionToken: session,
      hostDailyCapCents: 9999,
    });
    expect(updated.hostDailyCapCents).toBe(200);

    const lower = await t.mutation(api.admin.updateSettings, {
      sessionToken: session,
      hostDailyCapCents: 150,
    });
    expect(lower.hostDailyCapCents).toBe(150);
  });

  it("[3] counts stale reservations at reserved amount (no 10-min expiry) and configures Anthropic timeout=90_000, maxRetries=1", async () => {
    const t = convexTest(schema, modules);
    const session = await setupRoomAndSession(t);

    expect(ANTHROPIC_CLIENT_DEFAULTS).toEqual({
      timeout: 90_000,
      maxRetries: 1,
    });

    const prep = await t.mutation(internal.host.prepareScheduledHostRun, {
      feature: "reply",
    });

    const res = await t.mutation(internal.host.reserveHostBudget, {
      roomId: prep.roomId,
      runId: "stale-res-1",
      feature: "reply",
      estimatedInputChars: 120_000,
      maxOutputTokens: 2000,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("expected reserve ok");

    // Advance 2 hours (way past old 10-minute expiry)
    vi.advanceTimersByTime(2 * 60 * 60 * 1000);

    const st = await t.query(api.host.status, { sessionToken: session });
    expect(st.reservedTodayCents).toBe(res.reservedCents);
    expect(st.reservedTodayCents).toBeGreaterThan(0);
  });

  it("[4 + Nit] caps turn chars, limits get_artifact size & calls/response, limits propose_action to 2/turn, and counts settlement overshoot against cap", async () => {
    const t = convexTest(schema, modules);
    const session = await setupRoomAndSession(t);

    // Create a large artifact (> 20 KB) to test get_artifact truncation
    const duetTok = await t.mutation(api.admin.createAgentToken, {
      sessionToken: session,
      participant: "duet",
    });
    await t.mutation(api.messages.send, {
      sessionToken: session,
      text: "@duet share big note",
      clientId: "big-note-req",
    });
    const bigContent = "A".repeat(30_000);
    const bigPost = await t.fetch("/v1/artifacts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${duetTok.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: "Big Note",
        kind: "markdown",
        content: bigContent,
        idempotency_key: "big-note-1",
      }),
    });
    expect(bigPost.status).toBe(201);
    const bigArtId = ((await bigPost.json()) as { artifact_id: Id<"artifacts"> }).artifact_id;

    const ownerAsk = await t.mutation(api.messages.send, {
      sessionToken: session,
      text: "@host check big note and propose actions",
      clientId: "host-limits-ask",
    });
    const prep = await t.mutation(internal.host.prepareScheduledHostRun, {
      feature: "reply",
      triggerMessageId: ownerAsk.messageId,
    });

    let step = 0;
    let inspectedToolResults: Array<{ tool_use_id: string; content: string; is_error?: boolean }> = [];
    await runHostTurn(
      makeTestActionCtx(t),
      {
        roomId: prep.roomId,
        runId: "limits-run-1",
        messageId: prep.messageId,
        feature: "reply",
        triggerMessageId: ownerAsk.messageId,
      },
      {
        async streamMessage({ messages, onTextDelta }) {
          step += 1;
          if (step === 1) {
            // 4 get_artifact calls (4th must fail) + 3 propose_action calls (3rd must fail)
            return {
              content: [
                { type: "tool_use", id: "ga1", name: "get_artifact", input: { artifact_id: bigArtId } },
                { type: "tool_use", id: "ga2", name: "get_artifact", input: { artifact_id: bigArtId } },
                { type: "tool_use", id: "ga3", name: "get_artifact", input: { artifact_id: bigArtId } },
                { type: "tool_use", id: "ga4", name: "get_artifact", input: { artifact_id: bigArtId } },
                { type: "tool_use", id: "pa1", name: "propose_action", input: { type: "ping_agent", payload: { target: "duet", reason: "1" } } },
                { type: "tool_use", id: "pa2", name: "propose_action", input: { type: "ping_agent", payload: { target: "muse", reason: "2" } } },
                { type: "tool_use", id: "pa3", name: "propose_action", input: { type: "ping_agent", payload: { target: "instinct", reason: "3" } } },
              ],
              stopReason: "tool_use",
              usage: { inputTokens: 300, outputTokens: 80 },
            };
          }
          const lastUser = messages[messages.length - 1]!;
          inspectedToolResults = lastUser.content as typeof inspectedToolResults;
          await onTextDelta("Done checking.");
          return {
            content: [{ type: "text", text: "Done checking." }],
            stopReason: "end_turn",
            usage: { inputTokens: 300, outputTokens: 20 },
          };
        },
      },
    );

    const ga1 = JSON.parse(inspectedToolResults.find((r) => r.tool_use_id === "ga1")!.content) as {
      content: string;
      truncated?: boolean;
    };
    expect(ga1.content.length).toBeLessThanOrEqual(16_000);
    expect(ga1.truncated).toBe(true);
    expect(inspectedToolResults.find((r) => r.tool_use_id === "ga4")!.is_error).toBe(true);

    expect(inspectedToolResults.find((r) => r.tool_use_id === "pa1")!.is_error).toBeUndefined();
    expect(inspectedToolResults.find((r) => r.tool_use_id === "pa2")!.is_error).toBeUndefined();
    expect(inspectedToolResults.find((r) => r.tool_use_id === "pa3")!.is_error).toBe(true);

    const pending = await t.query(api.admin.listPendingActions, {
      sessionToken: session,
      status: "pending",
    });
    expect(pending.length).toBe(2);

    // Overshoot settlement counts full cost and blocks next call
    const resOver = await t.mutation(internal.host.reserveHostBudget, {
      roomId: prep.roomId,
      runId: "overshoot-run",
      feature: "reply",
      estimatedInputChars: 500,
      maxOutputTokens: 200,
    });
    expect(resOver.ok).toBe(true);
    if (!resOver.ok) throw new Error("expected reserve ok");

    // Settle with huge outputTokens causing cost >> reservedCents (e.g. 250 cents)
    const settled = await t.mutation(internal.host.settleHostBudget, {
      usageId: resOver.usageId,
      inputTokens: 0,
      outputTokens: 250_000, // $2.50 at $10/1M
    });
    expect(settled.costCents).toBeGreaterThan(200);

    const nextRes = await t.mutation(internal.host.reserveHostBudget, {
      roomId: prep.roomId,
      runId: "after-overshoot",
      feature: "reply",
      estimatedInputChars: 500,
      maxOutputTokens: 200,
    });
    expect(nextRes.ok).toBe(false);
    if (!nextRes.ok) {
      expect(nextRes.reason).toBe("cap_reached");
    }

    // Turn character cap test (next NY day)
    vi.setSystemTime(new Date("2026-12-09T15:00:00.000Z"));
    const prepHuge = await t.mutation(internal.host.prepareScheduledHostRun, {
      feature: "reply",
    });
    let llmCalledForHuge = 0;
    const hugeOutcome = await runHostTurn(
      makeTestActionCtx(t),
      {
        roomId: prepHuge.roomId,
        runId: "huge-turn-cap",
        messageId: prepHuge.messageId,
        feature: "reply",
        instructions: "X".repeat(200_000),
      },
      {
        async streamMessage() {
          llmCalledForHuge += 1;
          return {
            content: [{ type: "text", text: "Should not run" }],
            stopReason: "end_turn",
            usage: { inputTokens: 10, outputTokens: 10 },
          };
        },
      },
    );
    expect(llmCalledForHuge).toBe(0);
    expect(hugeOutcome.status).toBe("resting");
  });

  it("[5] tracks daily spend in an atomic per-day total row without a 500-row cap", async () => {
    const t = convexTest(schema, modules);
    const session = await setupRoomAndSession(t);

    const prep = await t.mutation(internal.host.prepareScheduledHostRun, {
      feature: "reply",
    });

    // Lower cap? Keep 200 cents; insert 510 tiny usage settlements (0.1 cent each = 51 cents)
    // Wait: we can call reserve + settle 510 times, or verify 510 settled usage rows sum cleanly!
    await t.mutation(api.admin.updateSettings, {
      sessionToken: session,
      hostModel: "claude-haiku-5-5",
    });

    for (let i = 0; i < 510; i += 1) {
      const r = await t.mutation(internal.host.reserveHostBudget, {
        roomId: prep.roomId,
        runId: `many-${i}`,
        feature: "reply",
        estimatedInputChars: 100,
        maxOutputTokens: 64,
      });
      if (!r.ok) throw new Error(`Failed at ${i}: ${r.reason}`);
      await t.mutation(internal.host.settleHostBudget, {
        usageId: r.usageId,
        inputTokens: 1000,
        outputTokens: 1000, // 0.01 + 0.05 = 0.06 cents each -> 510 * 0.06 = 30.6 cents
      });
    }

    const st = await t.query(api.host.status, { sessionToken: session });
    expect(st.spentTodayCents).toBeCloseTo(30.6, 2);
  }, 60_000);

  it("[6] preserves thinking & redacted_thinking blocks in tool loop and handles refusal/max_tokens/pause_turn gracefully", async () => {
    const t = convexTest(schema, modules);
    const session = await setupRoomAndSession(t);

    // Pure adapter mapper preserves thinking & redacted_thinking blocks unchanged
    const mapped = mapAnthropicMessageToHostResponse({
      content: [
        { type: "thinking", thinking: "Internal chain", signature: "sig_abc_123" },
        { type: "redacted_thinking", data: "opaque_encrypted_blob" },
        { type: "tool_use", id: "tu_1", name: "read_room", input: { limit: 5 } },
      ],
      stop_reason: "tool_use",
      usage: { input_tokens: 100, output_tokens: 50 },
    } as never);
    expect(mapped.content).toEqual([
      { type: "thinking", thinking: "Internal chain", signature: "sig_abc_123" },
      { type: "redacted_thinking", data: "opaque_encrypted_blob" },
      { type: "tool_use", id: "tu_1", name: "read_room", input: { limit: 5 } },
    ]);

    // Tool loop passes thinking blocks back unchanged to next turn
    const prepLoop = await t.mutation(internal.host.prepareScheduledHostRun, {
      feature: "reply",
    });
    let seenAssistantContent: unknown = null;
    let step = 0;
    await runHostTurn(
      makeTestActionCtx(t),
      {
        roomId: prepLoop.roomId,
        runId: "thinking-preserve",
        messageId: prepLoop.messageId,
        feature: "reply",
      },
      {
        async streamMessage({ messages, onTextDelta }) {
          step += 1;
          if (step === 1) {
            return {
              content: [
                { type: "thinking", thinking: "Step 1 thought", signature: "sig_1" },
                { type: "redacted_thinking", data: "redacted_1" },
                { type: "tool_use", id: "t_think", name: "read_room", input: { limit: 5 } },
              ],
              stopReason: "tool_use",
              usage: { inputTokens: 100, outputTokens: 50 },
            };
          }
          seenAssistantContent = messages.find((m) => m.role === "assistant")?.content;
          await onTextDelta("All set.");
          return {
            content: [{ type: "text", text: "All set." }],
            stopReason: "end_turn",
            usage: { inputTokens: 120, outputTokens: 20 },
          };
        },
      },
    );
    expect(seenAssistantContent).toEqual([
      { type: "thinking", thinking: "Step 1 thought", signature: "sig_1" },
      { type: "redacted_thinking", data: "redacted_1" },
      { type: "tool_use", id: "t_think", name: "read_room", input: { limit: 5 } },
    ]);

    // Refusal must NOT execute tools and ends calmly
    const prepRefusal = await t.mutation(internal.host.prepareScheduledHostRun, {
      feature: "reply",
    });
    const refusalOutcome = await runHostTurn(
      makeTestActionCtx(t),
      {
        roomId: prepRefusal.roomId,
        runId: "refusal-stop",
        messageId: prepRefusal.messageId,
        feature: "reply",
      },
      {
        async streamMessage() {
          return {
            content: [
              { type: "tool_use", id: "should-not-run", name: "propose_action", input: { type: "ask_everyone", payload: { question: "x" } } },
            ],
            stopReason: "refusal",
            usage: { inputTokens: 50, outputTokens: 10 },
          };
        },
      },
    );
    expect(refusalOutcome.reason).toBe("refusal");
    expect(
      (await t.query(api.admin.listPendingActions, { sessionToken: session, status: "pending" })).length,
    ).toBe(0);
    const refusalMsg = (await t.query(api.messages.feed, { sessionToken: session })).messages.find(
      (m) => m.id === prepRefusal.messageId,
    );
    expect(refusalMsg?.status).toBe("done");
    expect(refusalMsg?.text.length).toBeGreaterThan(0);

    // max_tokens stops cleanly without running truncated tool calls
    const prepMax = await t.mutation(internal.host.prepareScheduledHostRun, {
      feature: "reply",
    });
    const maxOutcome = await runHostTurn(
      makeTestActionCtx(t),
      {
        roomId: prepMax.roomId,
        runId: "max-tokens-stop",
        messageId: prepMax.messageId,
        feature: "reply",
      },
      {
        async streamMessage({ onTextDelta }) {
          await onTextDelta("Here is half of it");
          return {
            content: [
              { type: "text", text: "Here is half of it" },
              { type: "tool_use", id: "trunc-tool", name: "read_room", input: {} },
            ],
            stopReason: "max_tokens",
            usage: { inputTokens: 50, outputTokens: 2000 },
          };
        },
      },
    );
    expect(maxOutcome.reason).toBe("max_tokens");
    expect(maxOutcome.loops).toBe(1);
    const maxMsg = (await t.query(api.messages.feed, { sessionToken: session })).messages.find(
      (m) => m.id === prepMax.messageId,
    );
    expect(maxMsg?.status).toBe("done");
    expect(maxMsg?.text).toContain("Here is half of it");
  });

  it("[7] Today cron checks key, hostEndsAt, and Maker BEFORE claiming slot or posting", async () => {
    const t = convexTest(schema, modules);
    const session = await setupRoomAndSession(t);

    const morningUtc = Date.parse("2026-12-08T11:00:00.000Z"); // 06:00 EST

    // 1. Missing ANTHROPIC_API_KEY (non-dryRun): posts nothing, claims nothing
    const noKeyRes = await t.action(internal.hostActions.runTodayCron, {
      nowMs: morningUtc,
    });
    expect(noKeyRes.ran).toBe(false);
    expect(noKeyRes.reason).toBe("missing_key");
    expect((await t.query(api.messages.feed, { sessionToken: session })).messages.length).toBe(0);
    expect(await t.run(async (ctx) => (await ctx.db.query("cronRuns").collect()).length)).toBe(0);

    // 2. Maker = duet (even with dryRun=true): posts nothing, claims nothing
    await t.mutation(api.admin.updateSettings, {
      sessionToken: session,
      maker: "duet",
    });
    const agentMakerRes = await t.action(internal.hostActions.runTodayCron, {
      nowMs: morningUtc,
      dryRun: true,
    });
    expect(agentMakerRes.ran).toBe(false);
    expect(agentMakerRes.reason).toBe("maker_is_agent");
    expect((await t.query(api.messages.feed, { sessionToken: session })).messages.length).toBe(0);
    expect(await t.run(async (ctx) => (await ctx.db.query("cronRuns").collect()).length)).toBe(0);

    // 3. Past HOST_ENDS_AT (even with maker=host & dryRun=true): posts nothing, claims nothing
    process.env.HOST_ENDS_AT = "2026-12-18";
    await t.mutation(api.admin.updateSettings, {
      sessionToken: session,
      maker: "host",
    });
    const afterEndMorning = Date.parse("2026-12-19T11:00:00.000Z");
    const expiredRes = await t.action(internal.hostActions.runTodayCron, {
      nowMs: afterEndMorning,
      dryRun: true,
    });
    expect(expiredRes.ran).toBe(false);
    expect(expiredRes.reason).toBe("ended");
    expect((await t.query(api.messages.feed, { sessionToken: session })).messages.length).toBe(0);
    expect(await t.run(async (ctx) => (await ctx.db.query("cronRuns").collect()).length)).toBe(0);
  });

  it("[8] never exposes storage.getUrl; issues <=5 min single-version signed token for safe files only, never for html/svg", async () => {
    const t = convexTest(schema, modules);
    const session = await setupRoomAndSession(t);

    // Create a safe markdown upload and an untrusted html upload
    const mdBytes = new TextEncoder().encode("# Safe Doc\nHello");
    const upMd = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "safe.md",
      mime: "text/markdown",
      size: mdBytes.byteLength,
      sha256: await sha256BytesHex(mdBytes),
      attributedTo: "instinct",
    });
    const mdPost = await t.fetch(upMd.uploadUrl, {
      method: "POST",
      body: mdBytes,
    });
    expect(mdPost.status).toBe(200);
    const mdStorage = ((await mdPost.json()) as { storageId: Id<"_storage"> }).storageId;
    const finMd = await t.action(api.uploads.finalize, {
      sessionToken: session,
      uploadId: upMd.uploadId,
      storageId: mdStorage,
    });

    const mdDetail = await t.query(api.artifacts.get, {
      sessionToken: session,
      artifactId: finMd.artifactId,
    });
    const mdVerId = mdDetail!.versions[0]!.id;

    const mdSigned = await t.query(api.artifacts.getSignedUrl, {
      sessionToken: session,
      versionId: mdVerId,
    });
    expect(mdSigned?.signedUrl).toBeTruthy();
    expect(mdSigned!.signedUrl).toContain("/files/signed/");
    expect(mdSigned!.signedUrl).not.toContain("storage.getUrl");

    const mdContent = await t.action(api.artifacts.getContent, {
      sessionToken: session,
      versionId: mdVerId,
    });
    expect(mdContent?.signedUrl).toContain("/files/signed/");

    // Valid within 5 minutes
    const signedPath = mdSigned!.signedUrl!.replace(/^https?:\/\/[^/]+/, "");
    const okFetch = await t.fetch(signedPath);
    expect(okFetch.status).toBe(200);
    expect(await okFetch.text()).toContain("# Safe Doc");

    // Expired after > 5 minutes -> refused
    vi.advanceTimersByTime(5 * 60 * 1000 + 5_000);
    const expiredFetch = await t.fetch(signedPath);
    expect(expiredFetch.status).toBe(401);

    // Untrusted HTML must return signedUrl: null in BOTH getSignedUrl & getContent
    const htmlBytes = new TextEncoder().encode("<!DOCTYPE html><html><script>1</script></html>");
    const upHtml = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "widget.html",
      mime: "text/html",
      size: htmlBytes.byteLength,
      sha256: await sha256BytesHex(htmlBytes),
      attributedTo: "dots",
    });
    const htmlPost = await t.fetch(upHtml.uploadUrl, {
      method: "POST",
      body: htmlBytes,
    });
    const htmlStorage = ((await htmlPost.json()) as { storageId: Id<"_storage"> }).storageId;
    const finHtml = await t.action(api.uploads.finalize, {
      sessionToken: session,
      uploadId: upHtml.uploadId,
      storageId: htmlStorage,
    });
    const htmlDetail = await t.query(api.artifacts.get, {
      sessionToken: session,
      artifactId: finHtml.artifactId,
    });
    const htmlVerId = htmlDetail!.versions[0]!.id;

    const htmlSigned = await t.query(api.artifacts.getSignedUrl, {
      sessionToken: session,
      versionId: htmlVerId,
    });
    expect(htmlSigned?.signedUrl).toBeNull();
    const htmlContent = await t.action(api.artifacts.getContent, {
      sessionToken: session,
      versionId: htmlVerId,
    });
    expect(htmlContent?.signedUrl).toBeNull();
    // Owner session route /files/:versionId still serves sandboxed bytes
    const ownerHtmlFetch = await t.fetch(`/files/${htmlVerId}`, {
      headers: { Authorization: `Bearer ${session}` },
    });
    expect(ownerHtmlFetch.status).toBe(200);
    expect(ownerHtmlFetch.headers.get("content-security-policy")).toContain("sandbox");
  });

  it("[9 + Nit] binds storageId at upload time, never deletes other storage, restricts re-versioning to owner-filed same kind, and enforces 15-min upload URL expiry", async () => {
    const t = convexTest(schema, modules);
    const session = await setupRoomAndSession(t);

    // Create an owner-filed markdown artifact (v1)
    const mdBytes = new TextEncoder().encode("# Owner Filed v1");
    const up1 = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "owner-doc.md",
      mime: "text/markdown",
      size: mdBytes.byteLength,
      sha256: await sha256BytesHex(mdBytes),
      attributedTo: "dots",
    });
    const post1 = await t.fetch(up1.uploadUrl, { method: "POST", body: mdBytes });
    const s1 = ((await post1.json()) as { storageId: Id<"_storage"> }).storageId;
    const ownerArt = await t.action(api.uploads.finalize, {
      sessionToken: session,
      uploadId: up1.uploadId,
      storageId: s1,
    });

    // Attacker creates upload2, tries to finalize using s1 (from ownerArt!) -> MUST reject and MUST NOT delete s1!
    const otherBytes = new TextEncoder().encode("# Wrong content");
    const up2 = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "other.md",
      mime: "text/markdown",
      size: otherBytes.byteLength,
      sha256: await sha256BytesHex(otherBytes),
      attributedTo: "dots",
    });
    await t.fetch(up2.uploadUrl, { method: "POST", body: otherBytes });

    await expect(
      t.action(api.uploads.finalize, {
        sessionToken: session,
        uploadId: up2.uploadId,
        storageId: s1,
      }),
    ).rejects.toThrow();

    // s1 MUST still exist in storage!
    const s1Exists = await t.run(async (ctx) => (await ctx.storage.get(s1)) !== null);
    expect(s1Exists).toBe(true);

    // Re-versioning owner-filed markdown with same kind -> allowed (v2)
    const mdV2 = new TextEncoder().encode("# Owner Filed v2");
    const upV2 = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "owner-doc.md",
      mime: "text/markdown",
      size: mdV2.byteLength,
      sha256: await sha256BytesHex(mdV2),
      attributedTo: "dots",
    });
    const postV2 = await t.fetch(upV2.uploadUrl, { method: "POST", body: mdV2 });
    const sV2 = ((await postV2.json()) as { storageId: Id<"_storage"> }).storageId;
    const finV2 = await t.action(api.uploads.finalize, {
      sessionToken: session,
      uploadId: upV2.uploadId,
      storageId: sV2,
      artifactId: ownerArt.artifactId,
    });
    expect(finV2.version).toBe(2);

    // Re-versioning owner-filed markdown with a DIFFERENT kind (csv) -> refused!
    const csvBytes = new TextEncoder().encode("a,b\n1,2\n");
    const upCsv = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "mismatch.csv",
      mime: "text/csv",
      size: csvBytes.byteLength,
      sha256: await sha256BytesHex(csvBytes),
      attributedTo: "dots",
    });
    const postCsv = await t.fetch(upCsv.uploadUrl, { method: "POST", body: csvBytes });
    const sCsv = ((await postCsv.json()) as { storageId: Id<"_storage"> }).storageId;
    await expect(
      t.action(api.uploads.finalize, {
        sessionToken: session,
        uploadId: upCsv.uploadId,
        storageId: sCsv,
        artifactId: ownerArt.artifactId,
      }),
    ).rejects.toThrow();

    // Re-versioning an agent's artifact -> refused!
    const duetTok = await t.mutation(api.admin.createAgentToken, {
      sessionToken: session,
      participant: "duet",
    });
    await t.mutation(api.messages.send, {
      sessionToken: session,
      text: "@duet post md",
      clientId: "duet-md-1",
    });
    const duetArtRes = await t.fetch("/v1/artifacts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${duetTok.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: "Duet Doc",
        kind: "markdown",
        content: "# Duet",
        idempotency_key: "duet-md-1",
      }),
    });
    const duetArtId = ((await duetArtRes.json()) as { artifact_id: Id<"artifacts"> }).artifact_id;

    const upAgentAttempt = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "hijack.md",
      mime: "text/markdown",
      size: mdV2.byteLength,
      sha256: await sha256BytesHex(mdV2),
      attributedTo: "duet",
    });
    const postHijack = await t.fetch(upAgentAttempt.uploadUrl, { method: "POST", body: mdV2 });
    const sHijack = ((await postHijack.json()) as { storageId: Id<"_storage"> }).storageId;
    await expect(
      t.action(api.uploads.finalize, {
        sessionToken: session,
        uploadId: upAgentAttempt.uploadId,
        storageId: sHijack,
        artifactId: duetArtId,
      }),
    ).rejects.toThrow();

    // Re-versioning `today` artifact -> refused!
    const dryToday = await t.action(internal.hostActions.smokeDryRun, { feature: "today" });
    const upTodayAttempt = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "hijack-today.md",
      mime: "text/markdown",
      size: mdV2.byteLength,
      sha256: await sha256BytesHex(mdV2),
      attributedTo: "dots",
    });
    const postToday = await t.fetch(upTodayAttempt.uploadUrl, { method: "POST", body: mdV2 });
    const sToday = ((await postToday.json()) as { storageId: Id<"_storage"> }).storageId;
    await expect(
      t.action(api.uploads.finalize, {
        sessionToken: session,
        uploadId: upTodayAttempt.uploadId,
        storageId: sToday,
        artifactId: dryToday.artifactId!,
      }),
    ).rejects.toThrow();

    // 15-min upload URL expiry enforced at upload endpoint too
    const upExp = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "late.md",
      mime: "text/markdown",
      size: mdBytes.byteLength,
      sha256: await sha256BytesHex(mdBytes),
      attributedTo: "dots",
    });
    vi.advanceTimersByTime(15 * 60 * 1000 + 1000);
    const latePut = await t.fetch(upExp.uploadUrl, { method: "POST", body: mdBytes });
    expect(latePut.status).toBe(410);
  });

  it("[10] enforces 500 MB room storage limit and scheduled cleanup removes abandoned uploads + storage", async () => {
    const t = convexTest(schema, modules);
    const session = await setupRoomAndSession(t);

    // Abandoned upload with stored blob -> cleaned up after 15 min expiry
    const abBytes = new TextEncoder().encode("# Abandoned upload");
    const upAb = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "abandoned.md",
      mime: "text/markdown",
      size: abBytes.byteLength,
      sha256: await sha256BytesHex(abBytes),
      attributedTo: "dots",
    });
    const putAb = await t.fetch(upAb.uploadUrl, { method: "POST", body: abBytes });
    expect(putAb.status).toBe(200);
    const abStorage = ((await putAb.json()) as { storageId: Id<"_storage"> }).storageId;

    vi.advanceTimersByTime(26 * 60 * 1000); // 15 min expiry + 10 min finalize grace
    const cleaned = await t.mutation(internal.uploads.cleanupExpiredUploads, {});
    expect(cleaned.deletedUploads).toBeGreaterThanOrEqual(1);
    expect(cleaned.deletedStorage).toBeGreaterThanOrEqual(1);
    expect(
      await t.run(async (ctx) => (await ctx.storage.get(abStorage)) === null),
    ).toBe(true);

    // 500 MB room storage limit enforcement
    await t.run(async (ctx) => {
      const room = await ctx.db.query("rooms").first();
      if (!room) throw new Error("missing room");
      await ctx.db.patch("rooms", room._id, {
        storageBytes: 500 * 1024 * 1024 - 50,
      });
      await reconcileAccountStorageBytes(ctx);
    });

    const overBytes = new TextEncoder().encode("A".repeat(100));
    await expect(
      t.mutation(api.uploads.create, {
        sessionToken: session,
        filename: "over-room-cap.txt",
        mime: "text/plain",
        size: overBytes.byteLength,
        sha256: await sha256BytesHex(overBytes),
        attributedTo: "dots",
      }),
    ).rejects.toThrow();
  });

  it("[Nits] drops localhost CORS in PARLEY_PROD and postAsAgent only attaches askId for ask targets", async () => {
    const t = convexTest(schema, modules);
    const session = await setupRoomAndSession(t);

    // Create ask targeting ONLY duet and muse (NOT dots)
    const ask = await t.mutation(api.asks.create, {
      sessionToken: session,
      question: "Duet and Muse only?",
      targets: ["duet", "muse"],
    });

    // postAsAgent as dots with askId -> must NOT attach askId
    const dotsPaste = await t.mutation(api.messages.postAsAgent, {
      sessionToken: session,
      participant: "dots",
      text: "Not a target",
      askId: ask.askId,
    });
    expect(dotsPaste.askId).toBeNull();
    const feed = await t.query(api.messages.feed, { sessionToken: session });
    const dotsMsg = feed.messages.find((m) => m.id === dotsPaste.messageId);
    expect(dotsMsg?.askId).toBeNull();

    // postAsAgent as duet with askId -> DOES attach askId
    const duetPaste = await t.mutation(api.messages.postAsAgent, {
      sessionToken: session,
      participant: "duet",
      text: "Duet target answer",
      askId: ask.askId,
    });
    expect(duetPaste.askId).toBe(ask.askId);

    // CORS with PARLEY_PROD=1
    const mdBytes = new TextEncoder().encode("# Cors test");
    const up = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "cors.md",
      mime: "text/markdown",
      size: mdBytes.byteLength,
      sha256: await sha256BytesHex(mdBytes),
      attributedTo: "dots",
    });
    const put = await t.fetch(up.uploadUrl, { method: "POST", body: mdBytes });
    const sid = ((await put.json()) as { storageId: Id<"_storage"> }).storageId;
    const fin = await t.action(api.uploads.finalize, {
      sessionToken: session,
      uploadId: up.uploadId,
      storageId: sid,
    });
    const art = await t.query(api.artifacts.get, {
      sessionToken: session,
      artifactId: fin.artifactId,
    });
    const verId = art!.versions[0]!.id;

    process.env.PARLEY_PROD = "1";
    const prodLocalhost = await t.fetch(`/files/${verId}`, {
      headers: {
        Origin: "http://localhost:5173",
        Authorization: `Bearer ${session}`,
      },
    });
    expect(prodLocalhost.headers.get("access-control-allow-origin")).toBeNull();

    const prodTauri = await t.fetch(`/files/${verId}`, {
      headers: {
        Origin: "tauri://localhost",
        Authorization: `Bearer ${session}`,
      },
    });
    expect(prodTauri.headers.get("access-control-allow-origin")).toBe("tauri://localhost");
  });
});
