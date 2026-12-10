// Ownership: typed references to the Convex Owner API (by name) with Zod validation of every result.
import { makeFunctionReference } from "convex/server";
import { z } from "zod";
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
  viaSchema,
} from "@parley/core";
import type { ArtifactKind } from "../types";

type Args = Record<string, unknown>;
export const q = (name: string) => makeFunctionReference<"query", Args, unknown>(name);
export const m = (name: string) => makeFunctionReference<"mutation", Args, unknown>(name);
export const a = (name: string) => makeFunctionReference<"action", Args, unknown>(name);

export const fn = {
  pairDevice: m("auth:pairDevice"),
  sessionInfo: q("auth:sessionInfo"),
  listDevices: q("auth:listDevices"),
  revokeDevice: m("auth:revokeDevice"),
  roomsList: q("rooms:list"),
  roomsListArchived: q("rooms:listArchived"),
  roomsCreate: m("rooms:create"),
  roomsUpdate: m("rooms:update"),
  presenceForRoom: q("presence:forRoom"),
  roomMembersList: q("roomMembers:list"),
  roomMembersSet: m("roomMembers:set"),
  roomsArchive: m("rooms:archive"),
  roomsUnarchive: m("rooms:unarchive"),
  feed: q("messages:feed"),
  send: m("messages:send"),
  getCursors: q("messages:getCursors"),
  markRead: m("messages:markRead"),
  hideMessage: m("messages:hide"),
  toggleReaction: m("messages:toggleReaction"),
  answerQuestion: m("questions:answer"),
  unhideMessage: m("messages:unhide"),
  listHiddenMessages: q("messages:listHidden"),
  listArtifacts: q("artifacts:list"),
  getArtifact: q("artifacts:get"),
  getSignedUrl: q("artifacts:getSignedUrl"),
  saveWaveform: m("artifacts:saveWaveform"),
  listPins: q("artifacts:listPins"),
  pin: m("artifacts:pin"),
  unpin: m("artifacts:unpin"),
  tick: m("artifacts:tickChecklistItem"),
  revert: m("artifacts:revert"),
  listAgents: q("admin:listAgents"),
  setAgentMode: m("admin:setAgentMode"),
  setAgentPaused: m("admin:setAgentPaused"),
  setRoomPaused: m("admin:setRoomPaused"),
  listAgentTokens: q("admin:listAgentTokens"),
  createAgentToken: m("admin:createAgentToken"),
  revokeAgentToken: m("admin:revokeAgentToken"),
  getSettings: q("admin:getSettings"),
  listPendingActions: q("admin:listPendingActions"),
  resolvePendingAction: m("admin:resolvePendingAction"),
  hostStatus: q("host:status"),
  make: m("maker:make"),
  prepareAgentMake: q("maker:prepareAgentMake"),
  refreshToday: m("maker:refreshToday"),
  asksCreate: m("asks:create"),
  asksList: q("asks:list"),
  asksCompare: m("asks:compare"),
  asksGet: q("asks:get"),
  asksClose: m("asks:close"),
  asksSetBasis: m("asks:setBasis"),
  asksRequestVerdict: m("asks:requestVerdict"),
  uploadsCreate: m("uploads:create"),
  postAsAgent: m("messages:postAsAgent"),
  connectionsList: q("connections:list"),
  connectionsToolCalls: q("connections:listToolCalls"),
  connectionsSetMode: m("connections:setMode"),
  connectionsSetToolMode: m("connections:setToolMode"),
  connectionsTrustReadTools: m("connections:trustReadTools"),
  connectionsRemove: m("connections:remove"),
  connectionsSetAgentAccess: m("connections:setAgentAccess"),
} as const;

export const act = {
  uploadsFinalize: a("uploads:finalize"),
  /** Signs a fresh file URL on every call (an action, so it is never served from the query cache). */
  getContent: a("artifacts:getContent"),
  connectionsAdd: a("connections:add"),
  connectionsStartOAuth: a("connections:startOAuth"),
  connectionsRefreshTools: a("connections:refreshTools"),
} as const;

export const pairResultSchema = z.union([
  z.object({ ok: z.literal(true), deviceId: z.string(), sessionToken: z.string().min(16), name: z.string(), platform: devicePlatformSchema }),
  z.object({
    ok: z.literal(false),
    code: z.enum(["VALIDATION_ERROR", "SETUP_CODE_NOT_CONFIGURED", "RATE_LIMITED", "INVALID_SETUP_CODE"]).or(z.string()),
    error: z.string(),
    retryAfterSeconds: z.number().optional(),
  }),
]);

const knownParticipants = z.array(z.string()).transform((arr) =>
  arr.filter((m): m is z.infer<typeof participantHandleSchema> => participantHandleSchema.safeParse(m).success),
);

/** B4 glyph groups and the question card: both are read tolerantly, so an unknown glyph or status never fails the feed. */
export const glyphGroupSchema = z.object({
  glyph: z.string(),
  participants: knownParticipants.catch([]),
  notes: z.array(z.object({ participant: z.string(), note: z.string() })).catch([]),
});

export const questionViewSchema = z.object({
  id: z.string(),
  agent: z.string(),
  text: z.string(),
  options: z.array(z.string()),
  allowText: z.boolean().catch(false),
  status: z.string().catch("unknown"),
  answerIndex: z.number().nullable().catch(null),
  answerText: z.string().nullable().catch(null),
  answeredAt: z.number().nullable().catch(null),
  answerMessageId: z.string().nullable().catch(null),
  expiresAt: z.number(),
  createdAt: z.number().catch(0),
});

export const feedMessageSchema = z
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
    // Host rows move thinking → streaming → done | resting; an unknown status must never fail the whole feed.
    status: messageStatusSchema.catch("sent"),
    hop: z.number(),
    hasControlChars: z.boolean().catch(false),
    createdAt: z.number(),
    // Older deployments send neither; a card or glyph block that does not parse is left out rather than failing the feed.
    glyphs: z.array(glyphGroupSchema).catch([]).optional(),
    question: questionViewSchema.nullable().catch(null).optional(),
    // B12. An older server sends neither: the message is then neither an aside nor sealed.
    aside: z.boolean().catch(false).optional(),
    sealed: z.boolean().catch(false).optional(),
  })
  .passthrough();

export const feedSchema = z.object({
  roomName: z.string(),
  roomPaused: z.boolean(),
  nextSeq: z.number(),
  hasMore: z.boolean(),
  messages: z.array(feedMessageSchema),
});

export const sendResultSchema = z.object({ deduped: z.boolean(), messageId: z.string(), seq: z.number() }).passthrough();

export const answerQuestionResultSchema = z
  .object({
    deduped: z.boolean(),
    messageId: z.string(),
    seq: z.number(),
    answerIndex: z.number().nullable().optional(),
  })
  .passthrough();

/** Accepts known kinds plus any unknown future kind string so newer server artifacts still render as plain file cards. */
export const tolerantArtifactKindSchema = z
  .string()
  .min(1)
  .transform((s) => s as ArtifactKind);

export const versionPreviewSchema = z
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

export const artifactSummarySchema = z
  .object({
    id: z.string(),
    author: participantHandleSchema,
    title: z.string(),
    kind: tolerantArtifactKindSchema,
    currentVersion: z.number(),
    filedBy: participantHandleSchema.nullable().catch(null),
    ticks: z.record(z.string(), z.boolean()).catch({}),
    slug: z.string().nullable(),
    pinOrder: z
      .number()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    hasControlChars: z.boolean().catch(false),
    createdAt: z.number(),
    updatedAt: z.number(),
    ownerOnly: z.boolean().optional().catch(undefined),
    resultCardOf: z.string().nullable().optional().catch(undefined),
    preview: versionPreviewSchema.nullable().optional(),
  })
  .passthrough();

export const artifactDetailSchema = z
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

export const agentsSchema = z.array(
  z.object({
    handle: participantHandleSchema,
    kind: z.enum(["owner", "agent", "host"]),
    displayName: z.string(),
    mode: participantModeSchema,
    paused: z.boolean(),
    activeTokens: z.number(),
    lastUsedAt: z.number().nullable(),
  }).passthrough(),
);

export const cursorsSchema = z.array(z.object({ participant: participantHandleSchema, lastSeq: z.number(), updatedAt: z.number() }));

export const settingsSchema = z.object({
  roomName: z.string(),
  roomPaused: z.boolean(),
  maker: makerOptionSchema,
  hostEnabled: z.boolean(),
  hostDailyCapCents: z.number(),
  hostEndsAt: z.number().nullable(),
}).passthrough();

export const tokensSchema = z.array(
  z.object({
    id: z.string(),
    participant: agentHandleSchema,
    label: z.string().nullable(),
    createdAt: z.number(),
    revokedAt: z.number().nullable(),
    lastUsedAt: z.number().nullable(),
  }).passthrough(),
);

export const createTokenSchema = z.object({ token: z.string().min(16) }).passthrough();

export const roomLastMessageSchema = z
  .object({
    author: participantHandleSchema,
    preview: z.string(),
    createdAt: z.number(),
    mentionsOwner: z.boolean().catch(false),
    isQuestion: z.boolean().catch(false),
    isRundown: z.boolean().catch(false),
    pasted: z.boolean().catch(false),
    approvalCard: z.boolean().catch(false),
    inProgress: z.boolean().catch(false),
    aside: z.boolean().catch(false),
  })
  .nullable();

const knownMembers = z.array(z.string()).transform((arr) =>
  arr.filter((m): m is z.infer<typeof roomMemberHandleSchema> => roomMemberHandleSchema.safeParse(m).success),
);

export const roomSummarySchema = z
  .object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    purpose: z.string().nullable(),
    members: knownMembers,
    paused: z.boolean(),
    order: z.number(),
    guidance: z.string().nullable().catch(null),
    guidanceUpdatedAt: z.number().nullable().catch(null),
    /** Non-null: the room's ledger is on (B10). */
    ledgerArtifactId: z.string().nullable().catch(null),
    unreadCount: z.number(),
    unreadCapped: z.boolean(),
    lastMessage: roomLastMessageSchema,
  })
  .passthrough();

export const archivedRoomSummarySchema = z
  .object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    purpose: z.string().nullable(),
    members: knownMembers,
    paused: z.boolean(),
    order: z.number(),
    guidance: z.string().nullable().catch(null),
    guidanceUpdatedAt: z.number().nullable().catch(null),
    archivedAt: z.number(),
    lastMessage: roomLastMessageSchema,
  })
  .passthrough();

export const roomMutationReturnSchema = z
  .object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    purpose: z.string().nullable(),
    members: knownMembers,
    paused: z.boolean(),
    order: z.number(),
    guidance: z.string().nullable().catch(null),
    guidanceUpdatedAt: z.number().nullable().catch(null),
    archivedAt: z.number().nullable(),
  })
  .passthrough();

const agentDraftShape = {
  target: z.enum(["duet", "muse"]),
  displayName: z.string(),
  draftText: z.string(),
  topic: z.string(),
};

/** `maker:make`, `maker:refreshToday` and `asks:compare` share the two outcomes. */
export const makeResultSchema = z.union([
  z.object({ mode: z.literal("host"), target: z.literal("host") }).passthrough(),
  z.object({ mode: z.literal("agent_required"), ...agentDraftShape }).passthrough(),
]);

export const prepareAgentMakeSchema = z.object(agentDraftShape).passthrough();

export const hostStatusSchema = z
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

export const pendingActionsSchema = z.array(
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

export const resolveActionSchema = z.object({ actionId: z.string(), status: actionStatusSchema }).passthrough();

const askSummaryRowSchema = z
  .object({
    id: z.string(),
    messageId: z.string(),
    question: z.string(),
    targets: z.array(agentHandleSchema),
    answers: z.record(z.string(), z.string()),
    compareArtifactId: z.string().nullable(),
    rollCall: z.array(
      z
        .object({
          handle: agentHandleSchema,
          status: z.enum(["pending_ping", "thinking", "answered"]),
          answerMessageId: z.string().nullable().catch(null),
          arrivalIndex: z.number().nullable().catch(null),
          answeredAt: z.number().nullable().catch(null),
        })
        .passthrough(),
    ),
    createdAt: z.number(),
    updatedAt: z.number(),
    // B12 (additive). An older server sends none of these: the ask then reads as plain and open.
    blind: z.boolean().catch(false),
    closedAt: z.number().nullable().catch(null),
    absent: z.array(agentHandleSchema).catch([]),
    primaryAnswerId: z.string().nullable().catch(null),
    verdictArtifactId: z.string().nullable().catch(null),
    chair: agentHandleSchema.nullable().catch(null),
  })
  .passthrough();
export const askSummariesSchema = z.array(askSummaryRowSchema);

export const askGetSchema = z
  .object({
    ask: askSummaryRowSchema,
    answerPreviews: z.array(
      z
        .object({
          participant: agentHandleSchema,
          messageId: z.string(),
          seq: z.number(),
          text: z.string(),
          createdAt: z.number(),
          index: z.number().catch(0),
          sealed: z.boolean().catch(false),
        })
        .passthrough(),
    ),
    verdictRequest: z
      .object({
        requestId: z.string(),
        target: agentHandleSchema,
        status: z.enum(["open", "fulfilled", "expired", "cancelled"]).catch("expired"),
        createdAt: z.number(),
        expiresAt: z.number(),
      })
      .passthrough()
      .nullable()
      .catch(null),
  })
  .passthrough()
  .nullable();

export const askCloseSchema = z.object({ askId: z.string(), closedAt: z.number(), absent: z.array(agentHandleSchema).catch([]), deduped: z.boolean() }).passthrough();
export const askVerdictResultSchema = z.object({ requestId: z.string(), created: z.boolean(), target: agentHandleSchema, expiresAt: z.number() }).passthrough();

export const askCreateSchema = z.object({ askId: z.string(), messageId: z.string(), seq: z.number() }).passthrough();

export const uploadCreateSchema = z.object({ uploadId: z.string(), uploadUrl: z.string(), expiresAt: z.number() }).passthrough();

export const uploadFinalizeSchema = z.object({ artifactId: z.string(), messageId: z.string(), seq: z.number() }).passthrough();

export const postAsAgentSchema = z.object({ messageId: z.string(), seq: z.number() }).passthrough();

const connectionModeSchema = z.enum(["read", "ask", "off"]);
const connectionStatusSchema = z.enum(["needs_auth", "active", "error", "removed"]);
const connectionAuthKindSchema = z.enum(["none", "bearer", "oauth"]);
const toolKindSchema = z.enum(["read", "write"]);

export const connectionsListSchema = z
  .object({
    keyConfigured: z.boolean(),
    statusNote: z.string().nullable(),
    agentsCanUseConnections: z.boolean(),
    maxConnectors: z.number(),
    presets: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          url: z.string(),
          authKind: connectionAuthKindSchema,
          scopes: z.array(z.string()),
          authorizeParams: z.array(z.object({ name: z.string(), value: z.string() })),
        })
        .passthrough(),
    ),
    connectors: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          url: z.string(),
          authKind: connectionAuthKindSchema,
          mode: connectionModeSchema,
          status: connectionStatusSchema,
          lastError: z.string().nullable(),
          lastUsedAt: z.number().nullable(),
          createdAt: z.number(),
          tools: z.array(
            z
              .object({
                name: z.string(),
                description: z.string(),
                annotatedKind: toolKindSchema,
                overridden: z.boolean(),
                effectiveKind: toolKindSchema,
                trusted: z.boolean(),
                schemaChanged: z.boolean(),
                contentHash: z.string().optional(),
              })
              .passthrough(),
          ),
        })
        .passthrough(),
    ),
  })
  .passthrough();

/** `argKeys` and run ids are left out on purpose: the app never shows what was sent. */
export const toolCallsSchema = z.array(
  z
    .object({
      id: z.string(),
      ts: z.number(),
      connectorId: z.string(),
      connectorName: z.string(),
      actor: z.string(),
      tool: z.string(),
      status: z.enum(["ok", "pending_tap", "denied", "error"]),
      actionId: z.string().nullable(),
    })
    .passthrough(),
);

export const addConnectionSchema = z
  .object({ connectorId: z.string(), status: connectionStatusSchema, toolCount: z.number(), lastError: z.string().nullable() })
  .passthrough();

export const refreshToolsSchema = z.object({ status: connectionStatusSchema, toolCount: z.number(), lastError: z.string().nullable() }).passthrough();

export const startOAuthSchema = z
  .object({
    authorizeUrl: z.string().nullable(),
    expiresAt: z.number().nullable(),
    signInHost: z.string(),
    crossOrigin: z.boolean(),
    needsConfirmation: z.boolean(),
  })
  .passthrough();

export const devicesSchema = z.object({ devices: z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    platform: devicePlatformSchema,
    createdAt: z.number(),
    lastSeenAt: z.number(),
    revokedAt: z.number().nullable(),
    isCurrent: z.boolean(),
  }).passthrough(),
), isDone: z.boolean(), continueCursor: z.string() }).passthrough();

export const signedUrlResultSchema = z
  .object({
    versionId: z.string(),
    artifactId: z.string(),
    n: z.number(),
    kind: tolerantArtifactKindSchema,
    title: z.string(),
    mime: z.string(),
    size: z.number(),
    sha256: z.string(),
    signedUrl: z.string().nullable(),
    url: z.string().nullable(),
    inlineContent: z.string().nullable(),
    untrusted: z.boolean(),
  })
  .passthrough()
  .nullable();

/** `artifacts:getContent` (action): same shape as `getSignedUrl`, with `content` in place of `inlineContent`. */
export const contentResultSchema = z
  .object({
    versionId: z.string(),
    artifactId: z.string(),
    kind: tolerantArtifactKindSchema,
    title: z.string(),
    mime: z.string(),
    size: z.number(),
    signedUrl: z.string().nullable(),
    url: z.string().nullable(),
    content: z.string().nullable(),
    untrusted: z.boolean(),
  })
  .passthrough()
  .nullable();

export const saveWaveformResultSchema = z.object({ saved: z.boolean() }).passthrough();

export const hiddenMessagesPageSchema = z
  .object({
    page: z.array(
      z
        .object({
          id: z.string(),
          roomId: z.string(),
          seq: z.number(),
          author: participantHandleSchema,
          text: z.string(),
          artifactId: z.string().nullable(),
          hasControlChars: z.boolean().catch(false),
          createdAt: z.number(),
          hiddenAt: z.number(),
        })
        .passthrough(),
    ),
    isDone: z.boolean(),
    continueCursor: z.string(),
  })
  .passthrough();

/** Maps a Convex error to readable copy. Never surfaces raw stack traces. */
export function readableError(err: unknown): string {
  const data = (err as { data?: unknown } | null)?.data;
  if (data && typeof data === "object" && "message" in data && typeof (data as { message: unknown }).message === "string") {
    return (data as { message: string }).message;
  }
  const message = err instanceof Error ? err.message : String(err);
  if (/unauthori[sz]ed|session/i.test(message)) return "This device's session is no longer valid. Pair again.";
  if (/network|fetch|websocket/i.test(message)) return "Can't reach Parley right now.";
  return "Something went wrong. Try again.";
}

/**
 * True only for the server's structured unauthorized error (`ConvexError({ code: "UNAUTHORIZED" })`).
 * Message text is never matched: any other failure (network, validation, a stray "unauthorized" in prose)
 * must not sign this Mac out.
 */
export function isSessionError(err: unknown): boolean {
  const data = (err as { data?: unknown } | null)?.data;
  if (data === null || typeof data !== "object") return false;
  return (data as { code?: unknown }).code === "UNAUTHORIZED";
}

const replyModeView = z.enum(["after_owner", "mentioned", "muted"]).catch("after_owner");

/** `presence:forRoom`: one row per agent member. Every field is read tolerantly: a missing one reads as "unknown", not as a claim. */
export const presenceFactsSchema = z
  .object({
    // The facts core derives a light and a sentence from are strict: a row that does not parse is dropped, so a garbled one
    // reads as "no facts" (no light, no claim) and never as "has never checked in". Only additive or display fields are tolerant.
    participant: agentHandleSchema,
    mode: z.enum(["connected", "ping", "paste"]),
    agentPaused: z.boolean(),
    roomPaused: z.boolean(),
    replyMode: z.enum(["after_owner", "mentioned", "muted"]),
    addressed: z.boolean(),
    cooldownUntil: z.number().nullable(),
    lastReadAt: z.number().nullable(),
    lastCheckInAt: z.number().nullable(),
    readGapsMs: z.array(z.number()),
    cursorSeq: z.number(),
    ownerLastSeq: z.number(),
    ownerUnread: z.number(),
    hasFloor: z.boolean(),
    refusalStreak: z.number(),
    repeatedPost: z.boolean(),
    displayName: z.string().catch(""),
    role: z.string().nullable().catch(null),
    cooldownPosts: z.number().catch(0),
    lastReadAnywhereAt: z.number().nullable().catch(null),
    lastPostAt: z.number().nullable().catch(null),
    floorUntil: z.number().nullable().catch(null),
    roomName: z.string().catch(""),
    lastRefusalCode: z.string().nullable().catch(null),
    lastRefusalAt: z.number().nullable().catch(null),
  })
  .passthrough();

export const roomMemberSettingsSchema = z
  .object({
    participant: agentHandleSchema,
    role: z.string().nullable().catch(null),
    replyMode: replyModeView,
    updatedAt: z.number().nullable().catch(null),
  })
  .passthrough();
