/**
 * Ownership: Old-client shape tests for schema v2 (`convex/clientShapes.test.ts`).
 * The Zod schemas below are frozen copies of what the clients parsed when schema v2 shipped, taken
 * read-only from `apps/mac/src/data/live/convexApi.ts` and `apps/ios/src/data/LiveRoomsProvider.tsx`
 * (the iPhone web app reads every other response by field name through the generated API, without a
 * runtime schema). Every owner response is produced from rows that carry the new v2 fields, then
 * parsed with those schemas. Do not update these copies to make a test pass: a failure means an old
 * client would break. One deliberate exception: `hostEndsAt` is `number | null` since Host's end date
 * became optional (`HOST_ENDS_AT`, unset by default); clients built before that change need updating.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import {
  actionStatusSchema,
  actionTypeSchema,
  agentHandleSchema,
  devicePlatformSchema,
  httpsUrlSchema,
  makerOptionSchema,
  messageStatusSchema,
  participantHandleSchema,
  participantModeSchema,
  roomMemberHandleSchema,
  roomMemberSettingsSchema,
  viaSchema,
} from "@parley/core";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const TEST_CODE = "parley_client_shapes_setup_code_12";

// ---- Frozen from the Mac client at schema v2 (apps/mac/src/data/live/convexApi.ts). ----
const knownParticipants = z.array(z.string()).transform((arr) =>
  arr.filter((m) => participantHandleSchema.safeParse(m).success),
);
const feedMessageSchema = z
  .object({
    id: z.string(),
    seq: z.number().int(),
    author: participantHandleSchema,
    authorType: z.enum(["human", "agent"]),
    text: z.string(),
    replyTo: z.string().nullable(),
    mentions: knownParticipants,
    artifactId: z.string().nullable(),
    artifactVersion: z.number().nullable(),
    askId: z.string().nullable(),
    topic: z.string().nullable(),
    via: viaSchema.catch("mcp"),
    clientId: z.string().nullable(),
    status: messageStatusSchema.catch("sent"),
    hop: z.number(),
    hasControlChars: z.boolean().catch(false),
    createdAt: z.number(),
  })
  .passthrough();
const feedSchema = z.object({
  roomName: z.string(),
  roomPaused: z.boolean(),
  nextSeq: z.number(),
  hasMore: z.boolean(),
  messages: z.array(feedMessageSchema),
});
const sendResultSchema = z.object({ deduped: z.boolean(), messageId: z.string(), seq: z.number() }).passthrough();
const tolerantArtifactKindSchema = z.string().min(1);
const versionPreviewSchema = z
  .object({
    bytes: z.number().optional(),
    mime: z.string().optional(),
    durationMs: z.number().nullable().optional(),
    width: z.number().nullable().optional(),
    height: z.number().nullable().optional(),
    pageCount: z.number().nullable().optional(),
    waveform: z.array(z.number()).nullable().optional(),
  })
  .passthrough();
const artifactSummarySchema = z
  .object({
    id: z.string(),
    author: participantHandleSchema,
    title: z.string(),
    kind: tolerantArtifactKindSchema,
    currentVersion: z.number(),
    filedBy: participantHandleSchema.nullable().catch(null),
    ticks: z.record(z.string(), z.boolean()).catch({}),
    slug: z.string().nullable(),
    pinOrder: z.number().nullable().optional().transform((v) => v ?? null),
    hasControlChars: z.boolean().catch(false),
    createdAt: z.number(),
    updatedAt: z.number(),
    preview: versionPreviewSchema.nullable().optional(),
  })
  .passthrough();
const artifactDetailSchema = z
  .object({
    artifact: artifactSummarySchema,
    versions: z.array(
      z
        .object({
          id: z.string(),
          n: z.number(),
          kind: tolerantArtifactKindSchema,
          title: z.string(),
          size: z.number(),
          madeBy: participantHandleSchema,
          url: httpsUrlSchema.nullable().catch(null),
          createdAt: z.number(),
          preview: versionPreviewSchema.nullable().optional(),
        })
        .passthrough(),
    ),
  })
  .nullable();
const agentsSchema = z.array(
  z
    .object({
      handle: participantHandleSchema,
      kind: z.enum(["owner", "agent", "host"]),
      displayName: z.string(),
      mode: participantModeSchema,
      paused: z.boolean(),
      activeTokens: z.number(),
      lastUsedAt: z.number().nullable(),
    })
    .passthrough(),
);
const cursorsSchema = z.array(z.object({ participant: participantHandleSchema, lastSeq: z.number(), updatedAt: z.number() }));
const settingsSchema = z
  .object({
    roomName: z.string(),
    roomPaused: z.boolean(),
    maker: makerOptionSchema,
    hostEnabled: z.boolean(),
    hostDailyCapCents: z.number(),
    hostEndsAt: z.number().nullable(),
  })
  .passthrough();
const tokensSchema = z.array(
  z
    .object({
      id: z.string(),
      participant: agentHandleSchema,
      label: z.string().nullable(),
      createdAt: z.number(),
      revokedAt: z.number().nullable(),
      lastUsedAt: z.number().nullable(),
    })
    .passthrough(),
);
const roomLastMessageSchema = z
  .object({ author: participantHandleSchema, preview: z.string(), createdAt: z.number() })
  .nullable();
const knownMembers = z.array(z.string()).transform((arr) =>
  arr.filter((m) => roomMemberHandleSchema.safeParse(m).success),
);
const roomSummarySchema = z
  .object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    purpose: z.string().nullable(),
    members: knownMembers,
    paused: z.boolean(),
    order: z.number(),
    unreadCount: z.number(),
    unreadCapped: z.boolean(),
    lastMessage: roomLastMessageSchema,
  })
  .passthrough();
const archivedRoomSummarySchema = z
  .object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    purpose: z.string().nullable(),
    members: knownMembers,
    paused: z.boolean(),
    order: z.number(),
    archivedAt: z.number(),
    lastMessage: roomLastMessageSchema,
  })
  .passthrough();
const roomMutationReturnSchema = z
  .object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    purpose: z.string().nullable(),
    members: knownMembers,
    paused: z.boolean(),
    order: z.number(),
    archivedAt: z.number().nullable(),
  })
  .passthrough();
const hostStatusSchema = z
  .object({
    status: z.enum(["active", "resting"]),
    reason: z.enum(["ok", "missing_key", "cap_reached", "ended", "disabled", "room_paused"]),
    statusMessage: z.string(),
    maker: makerOptionSchema,
    spentTodayCents: z.number(),
    reservedTodayCents: z.number(),
    dailyCapCents: z.number(),
    hostEndsAt: z.number().nullable(),
  })
  .passthrough();
const pendingActionsSchema = z.array(
  z
    .object({
      id: z.string(),
      type: actionTypeSchema,
      payload: z.string(),
      payloadHash: z.string(),
      expiresAt: z.number(),
      proposedBy: participantHandleSchema,
      status: actionStatusSchema,
      messageId: z.string().nullable(),
      resolvedAt: z.number().nullable(),
      createdAt: z.number(),
      argsDisplay: z.string().optional(),
    })
    .passthrough(),
);
const askSummariesSchema = z.array(
  z
    .object({
      id: z.string(),
      messageId: z.string(),
      question: z.string(),
      targets: z.array(agentHandleSchema),
      answers: z.record(z.string(), z.string()),
      compareArtifactId: z.string().nullable(),
      rollCall: z.array(
        z
          .object({ handle: agentHandleSchema, status: z.enum(["pending_ping", "thinking", "answered"]) })
          .passthrough(),
      ),
      createdAt: z.number(),
      updatedAt: z.number(),
    })
    .passthrough(),
);
const askCreateSchema = z.object({ askId: z.string(), messageId: z.string(), seq: z.number() }).passthrough();

// ---- Frozen from the iPhone app at schema v2 (apps/ios/src/data/LiveRoomsProvider.tsx). ----
const iosCachedRoomSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  purpose: z.string().nullable(),
  members: z.array(z.string()),
  paused: z.boolean(),
  order: z.number(),
  unreadCount: z.number(),
  unreadCapped: z.boolean(),
  lastMessage: z.object({ author: z.string(), preview: z.string(), createdAt: z.number() }).nullable(),
});
const iosRoomsCacheSchema = z.object({ v: z.literal(1), deviceId: z.string(), rooms: z.array(iosCachedRoomSchema).max(40) });

function strictParse<S extends z.ZodType>(schemaToUse: S, value: unknown, label: string) {
  const res = schemaToUse.safeParse(value);
  if (!res.success) throw new Error(`${label}: ${JSON.stringify(res.error.issues)}`);
  return res.data;
}

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

describe("old clients still parse every owner response after schema v2", () => {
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

  it("existing response enums gained no value (the installed Mac build is stricter than mac HEAD)", () => {
    expect(participantHandleSchema.options).toEqual(["owner", "host", "muse", "instinct", "dots", "duet"]);
    expect(agentHandleSchema.options).toEqual(["muse", "instinct", "dots", "duet"]);
    expect(roomMemberHandleSchema.options).toEqual(["muse", "instinct", "dots", "duet", "host"]);
    expect(viaSchema.options).toEqual(["app", "mcp", "rest", "paste", "host", "cli"]);
    expect(messageStatusSchema.options).toEqual(["pending", "sent", "failed", "thinking", "streaming", "done", "resting"]);
    expect(makerOptionSchema.options).toEqual(["host", "duet", "muse"]);
    expect(participantModeSchema.options).toEqual(["connected", "ping", "paste"]);
    expect(actionTypeSchema.options).toEqual(["ping_agent", "ask_everyone", "post_as_owner", "mcp_tool_call"]);
    expect(actionStatusSchema.options).toEqual(["pending", "approved", "dismissed", "expired"]);
    expect(devicePlatformSchema.options).toEqual(["ios", "mac", "cli", "web"]);
  });

  it("parses rooms, members, feed, artifacts, agents, tokens, settings, actions, asks and Host status built from v2-shaped rows", async () => {
    const t = convexTest(schema, modules);
    const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "Shapes Mac", platform: "mac" });
    if (!paired.ok) throw new Error("Pairing failed");
    const s = paired.sessionToken;

    // An old client's calls, with no v2 argument anywhere.
    const created = strictParse(roomMutationReturnSchema, await t.mutation(api.rooms.create, { sessionToken: s, name: "Lisbon", members: ["duet", "muse", "host"] }), "rooms.create");
    const rid = created.id as Id<"rooms">;

    // v2 writes: guidance, roles and modes, migration fields, explicit v2 scope.
    await t.mutation(api.rooms.update, { sessionToken: s, roomId: rid, guidance: "Plan the trip. Be concrete." });
    await t.mutation(api.roomMembers.set, { sessionToken: s, roomId: rid, participant: "duet", role: "planner", replyMode: "mentioned" });
    await t.mutation(api.admin.createAgentToken, { sessionToken: s, participant: "duet" });
    await t.mutation(api.admin.createAgentToken, { sessionToken: s, participant: "muse", scopes: ["chat:read", "chat:post", "artifacts:read", "objects:write", "today:write"] });
    const muse = await t.mutation(api.admin.createAgentToken, { sessionToken: s, participant: "muse", label: "second" });

    strictParse(sendResultSchema, await t.mutation(api.messages.send, { sessionToken: s, roomId: rid, text: "@muse draft a plan", clientId: "shape-1" }), "messages.send");
    const art = await t.fetch("/v1/artifacts", {
      method: "POST",
      headers: bearer(muse.token),
      body: JSON.stringify({ room: "lisbon", title: "Plan", kind: "markdown", content: "# Plan\nDay one.", idempotency_key: "shape-art" }),
    });
    expect(art.status).toBe(201);
    strictParse(askCreateSchema, await t.mutation(api.asks.create, { sessionToken: s, roomId: rid, question: "Thursday or Friday?", targets: ["duet", "muse"] }), "asks.create");
    await t.mutation(internal.migrations.migrateSchemaV2, {});

    // B4 writes through the real paths: owner glyph and legacy-emoji reactions, an agent reaction with a note.
    const sentB4 = strictParse(sendResultSchema, await t.mutation(api.messages.send, { sessionToken: s, roomId: rid, text: "Lisbon in May?", clientId: "shape-b4" }), "messages.send (b4)");
    await t.mutation(api.messages.toggleReaction, { sessionToken: s, roomId: rid, messageId: sentB4.messageId as Id<"messages">, emoji: "\u{1F44D}" });
    await t.mutation(api.messages.toggleReaction, { sessionToken: s, roomId: rid, messageId: sentB4.messageId as Id<"messages">, glyph: "later" });
    const reacted = await t.fetch("/v1/reactions", {
      method: "POST",
      headers: bearer(muse.token),
      body: JSON.stringify({ room: "lisbon", message_id: sentB4.messageId, glyph: "unclear", note: "which week?" }),
    });
    expect(reacted.status).toBe(201);

    await t.run(async (ctx) => {
      const now = Date.now();
      const artifact = (await ctx.db.query("artifacts").withIndex("by_roomId", (q) => q.eq("roomId", rid)).take(1))[0]!;
      const messages = await ctx.db.query("messages").withIndex("by_roomId_and_seq", (q) => q.eq("roomId", rid)).take(10);
      const first = messages[0]!;
      const questionId = await ctx.db.insert("questions", {
        roomId: rid, agent: "muse", messageId: first._id, text: "Which day?", options: ["Thu", "Fri"],
        allowText: true, status: "answered", answerIndex: 0, answeredAt: now, expiresAt: now + 1, createdAt: now,
      });
      await ctx.db.patch("messages", first._id, { aside: true, questionId, answerToQuestionId: questionId, aboutArtifactId: artifact._id, aboutNodeId: "n1" });
      await ctx.db.patch("artifacts", artifact._id, {
        lastChangeBy: "muse", lastChangeSummary: "Muse posted a plan.", contributors: ["muse", "owner"],
        ownerSeenAt: now, originMessageId: first._id, policy: "propose_only", ownerOnly: true,
      });
      const version = (await ctx.db.query("artifactVersions").withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", artifact._id)).take(1))[0]!;
      await ctx.db.patch("artifactVersions", version._id, { lede: "Plan. Day one.", thumbBytes: 1200 });
      await ctx.db.insert("reactions", { roomId: rid, messageId: first._id, participant: "owner", emoji: "x", glyph: "keep", note: "pin this", createdAt: now });
      const ask = (await ctx.db.query("asks").withIndex("by_roomId_and_createdAt", (q) => q.eq("roomId", rid)).take(1))[0]!;
      await ctx.db.patch("asks", ask._id, { blind: true, closedAt: now, chair: "duet", primaryAnswerId: first._id });
      const main = await ctx.db.query("rooms").withIndex("by_slug", (q) => q.eq("slug", "main")).unique();
      const settings = await ctx.db.query("settings").withIndex("by_roomId", (q) => q.eq("roomId", main!._id)).unique();
      await ctx.db.patch("settings", settings!._id, { todayKeeper: "instinct", quietHours: { startMin: 1320, endMin: 420 }, pushPreviews: false, liveKindsEnabled: false });
      await ctx.db.patch("rooms", rid, { ledgerArtifactId: artifact._id });
    });

    const list = await t.query(api.rooms.list, { sessionToken: s });
    const parsedRooms = strictParse(z.array(roomSummarySchema), list, "rooms.list");
    expect(parsedRooms.find((r) => r.slug === "lisbon")).toBeDefined();
    strictParse(iosRoomsCacheSchema, { v: 1, deviceId: "d", rooms: list }, "ios rooms cache");
    const preB2RoomKeys = ["id", "slug", "name", "purpose", "members", "paused", "order", "unreadCount", "unreadCapped", "lastMessage"];
    for (const room of list) expect(Object.keys(room)).toEqual(expect.arrayContaining(preB2RoomKeys));

    strictParse(roomMutationReturnSchema, await t.mutation(api.rooms.update, { sessionToken: s, roomId: rid, name: "Lisbon trip" }), "rooms.update (old args)");
    strictParse(roomMutationReturnSchema, await t.mutation(api.rooms.update, { sessionToken: s, roomId: rid, guidance: "Be brief." }), "rooms.update (guidance)");
    strictParse(z.array(roomMemberSettingsSchema), await t.query(api.roomMembers.list, { sessionToken: s, roomId: rid }), "roomMembers.list");

    strictParse(feedSchema, await t.query(api.messages.feed, { sessionToken: s, roomId: rid, limit: 60 }), "messages.feed");
    strictParse(cursorsSchema, await t.query(api.messages.getCursors, { sessionToken: s, roomId: rid }), "messages.getCursors");
    const artifacts = strictParse(z.array(artifactSummarySchema), await t.query(api.artifacts.list, { sessionToken: s, roomId: rid, limit: 100 }), "artifacts.list");
    const detail = await t.query(api.artifacts.get, { sessionToken: s, roomId: rid, artifactId: artifacts[0]!.id as Id<"artifacts"> });
    strictParse(artifactDetailSchema, detail, "artifacts.get");
    strictParse(agentsSchema, await t.query(api.admin.listAgents, { sessionToken: s }), "admin.listAgents");
    strictParse(tokensSchema, await t.query(api.admin.listAgentTokens, { sessionToken: s }), "admin.listAgentTokens");
    strictParse(settingsSchema, await t.query(api.admin.getSettings, { sessionToken: s }), "admin.getSettings");
    strictParse(settingsSchema, await t.query(api.admin.getSettings, { sessionToken: s, roomId: rid }), "admin.getSettings (room)");
    strictParse(pendingActionsSchema, await t.query(api.admin.listPendingActions, { sessionToken: s, roomId: rid, status: "pending" }), "admin.listPendingActions");
    strictParse(askSummariesSchema, await t.query(api.asks.list, { sessionToken: s, roomId: rid, limit: 20 }), "asks.list");
    strictParse(hostStatusSchema, await t.query(api.host.status, { sessionToken: s, roomId: rid }), "host.status");

    await t.mutation(api.rooms.archive, { sessionToken: s, roomId: rid });
    strictParse(z.array(archivedRoomSummarySchema), await t.query(api.rooms.listArchived, { sessionToken: s }), "rooms.listArchived");
  });
});
