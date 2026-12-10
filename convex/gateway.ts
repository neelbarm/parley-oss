/**
 * Ownership: Hardened internal agent gateway functions (`convex/gateway.ts`).
 * Accepts ONLY pre-hashed `tokenHash` (never plaintext tokens), authenticates via
 * read-only queries (0 writes on bad tokens/reads), updates `lastUsedAt` ONLY on
 * successful posts, separates message vs artifact idempotency with 409 payload-conflict checks,
 * stores artifact content in Convex file storage, and keeps the last 10 versions.
 */

import { v } from "convex/values";
import {
  agentMaySeeArtifact,
  agentVisibleArtifact,
  hiddenArtifactLookup,
  hideArtifactLinks,
  versionCardHidden,
} from "./agentVisibility";
import {
  AGENT_CONTENT_MAX_BYTES,
  AGENT_TEXT_KINDS,
  agentExcerptOf,
  cutUtf8,
  deleteAgentExcerpt,
  writeAgentExcerpt,
} from "./agentExcerpts";
import {
  ALL_ARTIFACT_KINDS,
  DESK_KEYS,
  DESK_LIMITS,
  DUE_LIMITS,
  LIVE_ARTIFACT_KINDS,
  LIVE_LIMITS,
  isDeskKey,
  liveAgentOpsSchema,
  liveAgentView,
  normalizeFileItem,
  nyDayKeyOf,
  parseDeskPost,
  type InlineArtifactKind,
  type ParticipantHandle,
} from "@parley/core";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { ledgerDigestValidator, loadAgentLedgerDigest, loadAgentLedgerVersion } from "./ledger";
import { ensureFileSigningSecret } from "./signedTokens";
import { effectiveArtifactPolicy, getLiveRow, isLiveKind, isSwitchedOffLedger, liveRowToDoc, runLiveBatch, commitLiveChange } from "./liveModel";
import {
  PROPOSAL_LIMITS,
  PROPOSAL_TTL_MS,
  bumpOpenProposalCount,
  proposalContentHash,
  proposalOpsHash,
} from "./proposals";
import {
  checkObjectTurn,
  checkRateLimit,
  evaluateLoopRules,
  getMemberReplyMode,
  mutedPostRefusal,
  recordRateEvent,
} from "./loopRules";
import {
  fileDueItems,
  fileForExtractDueRequest,
  fileRundownLines,
  getTodayKeeper,
  isRequestRundown,
} from "./dueItems";
import {
  countDeskPostsToday,
  getDeskRoom,
  getDeskRow,
  planJobListings,
  recordDeskPost,
} from "./desks";
import { openQuestionsForAgent } from "./questions";
import {
  agentVisibleMessages,
  agentMayReadMessage,
  agentQuoteInsets,
  answerSealedFor,
  askArrivals,
  countUnreadMessagesCapped,
  ensureRoomAndParticipants,
  getGlobalSettings,
  getMainRoom,
  getParticipantByHandle,
  insertRoomMessage,
  isRoomEffectivelyPaused,
  isRoomMember,
  listActiveRoomsOrdered,
  isRoomRow,
  pickAskForAnswer,
  recordAskAnswer,
  resolveReplyToMessage,
  roomMessages,
  serializeMessage,
  type SerializedMessage,
} from "./room";
import { planMessagePush, planRetaggedRundownPush } from "./pushPlan";
import { noteAgentActivity, setParticipantPresence } from "./presence";
import { TASK_COPY, taskCouncilMissingSections, taskFallbackTurn, taskParseFallback } from "@parley/core";
import {
  TASKS_OFF_FAILURE,
  agentArtifactReadsOn,
  checkInTasks,
  loadTaskBrief,
  readTaskTurn,
  taskTurnFailure,
  type TaskGatewayFailure,
} from "./taskGateway";
import { cancelAnsweredReplies } from "./runnerQueue";
import { applyTaskTurn, markTaskSeen, tasksEnabled } from "./taskTurns";
import { documentVersionPatch, ledeField } from "./playgroundModel";
import {
  checkAccountStorageHeadroom,
  deleteStorageIfUnreferenced,
  recordRoomStorageDelta,
} from "./storageAccounting";
import {
  artifactKindValidator,
  participantHandleValidator,
} from "./schema";
import {
  ARTIFACT_MIME_BY_KIND,
  MAX_ACTIVE_ROOMS,
  MAX_ARTIFACT_VERSIONS_KEPT,
  MAX_IDEMPOTENCY_KEY_CHARS,
  DEFAULT_REPLY_MODE,
  getNewYorkDayBoundsMs,
  MAX_READ_LIMIT,
  PARTICIPANT_DEFAULTS,
  RATE_LIMITS,
  UNREAD_CAP,
  PRESENCE_THINKING_TTL_MS,
  QUESTION_LIMITS,
  REACTION_LIMITS,
  UNTRUSTED_DATA_NOTICE,
  askOwnerInputSchema,
  checkAgentReaction,
  checkQuestionContent,
  constantTimeEqual,
  formatQuestionCardText,
  formatZodIssues,
  hasControlOrBidiChars,
  postArtifactInputSchema,
  postMessageInputSchema,
  roomSlugSchema,
  sha256Hex,
  validateArtifactContent,
  type AgentHandle,
  type TokenScope,
} from "./validation";

type TokenRecord = {
  table: "tokens" | "agentTokens";
  id: Id<"tokens"> | Id<"agentTokens">;
  participant: AgentHandle;
  tokenHash: string;
  scopes: TokenScope[];
  revokedAt?: number;
};

type AuthSuccess = {
  ok: true;
  token: TokenRecord;
  participant: AgentHandle;
};

type AuthFailure = {
  ok: false;
  status: 401 | 403;
  error: string;
  code: string;
  /** Present only for 403 (valid token, missing scope) so the refusal can be metered. */
  participant?: AgentHandle;
};

async function findTokenByHash(
  ctx: QueryCtx,
  tokenHash: string,
): Promise<TokenRecord | null> {
  if (!/^[a-f0-9]{64}$/.test(tokenHash)) {
    return null;
  }

  const modern = await ctx.db
    .query("tokens")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .unique();
  if (modern) {
    return {
      table: "tokens",
      id: modern._id,
      participant: modern.participant,
      tokenHash: modern.tokenHash,
      scopes: modern.scopes,
      ...(modern.revokedAt !== undefined
        ? { revokedAt: modern.revokedAt }
        : {}),
    };
  }

  const legacy = await ctx.db
    .query("agentTokens")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .unique();
  if (legacy) {
    return {
      table: "agentTokens",
      id: legacy._id,
      participant: legacy.participant,
      tokenHash: legacy.tokenHash,
      scopes: legacy.scopes,
      ...(legacy.revokedAt !== undefined
        ? { revokedAt: legacy.revokedAt }
        : {}),
    };
  }

  return null;
}

/**
 * Pure read-only authentication: performs ZERO database writes.
 */
export async function authenticateAgentReadOnly(
  ctx: QueryCtx,
  tokenHash: string,
  requiredScope: TokenScope,
): Promise<AuthSuccess | AuthFailure> {
  const tokenDoc = await findTokenByHash(ctx, tokenHash);
  if (!tokenDoc || !constantTimeEqual(tokenHash, tokenDoc.tokenHash)) {
    return {
      ok: false,
      status: 401,
      error: "Invalid bearer token",
      code: "UNAUTHORIZED",
    };
  }

  if (tokenDoc.revokedAt !== undefined) {
    return {
      ok: false,
      status: 401,
      error: "Token has been revoked",
      code: "TOKEN_REVOKED",
    };
  }

  if (!tokenDoc.scopes.includes(requiredScope)) {
    return {
      ok: false,
      status: 403,
      error: `Missing required scope: ${requiredScope}`,
      code: "FORBIDDEN",
      participant: tokenDoc.participant,
    };
  }

  return {
    ok: true,
    token: tokenDoc,
    participant: tokenDoc.participant,
  };
}

async function touchTokenLastUsed(
  ctx: MutationCtx,
  token: TokenRecord,
  now: number,
): Promise<void> {
  if (token.table === "tokens") {
    await ctx.db.patch("tokens", token.id as Id<"tokens">, { lastUsedAt: now });
  } else {
    await ctx.db.patch("agentTokens", token.id as Id<"agentTokens">, {
      lastUsedAt: now,
    });
  }
}

async function updateAgentReadCursorIfAdvanced(
  ctx: MutationCtx,
  roomId: Id<"rooms">,
  participant: AgentHandle,
  lastSeq: number,
  now: number,
): Promise<void> {
  if (lastSeq <= 0) return;
  const existing = await ctx.db
    .query("cursors")
    .withIndex("by_roomId_and_participant", (q) =>
      q.eq("roomId", roomId).eq("participant", participant),
    )
    .unique();

  if (existing) {
    if (lastSeq > existing.lastSeq) {
      await ctx.db.patch("cursors", existing._id, {
        lastSeq,
        updatedAt: now,
      });
    }
    return;
  }

  await ctx.db.insert("cursors", {
    roomId,
    participant,
    lastSeq,
    updatedAt: now,
  });
}

async function maybeMarkThinkingOnFetch(
  ctx: MutationCtx,
  roomId: Id<"rooms">,
  agent: AgentHandle,
  now: number,
): Promise<void> {
  // "Has the floor" must mean the agent can actually post: a muted or paused member that reads
  // after an @mention would get a 409 on its post, so it never shows as thinking.
  if ((await getMemberReplyMode(ctx, roomId, agent)) === "muted") return;
  const room = await ctx.db.get("rooms", roomId);
  if (!room || (await isRoomEffectivelyPaused(ctx, room))) return;
  const self = await getParticipantByHandle(ctx, agent);
  if (!self || self.paused) return;

  const lastOwnRows = await roomMessages(ctx, roomId, { author: agent })
    .order("desc")
    .take(1);
  const lastOwnSeq = lastOwnRows[0]?.seq ?? 0;

  const pendingMentions = await ctx.db
    .query("messageMentions")
    .withIndex("by_roomId_and_target_and_hiddenAt_and_seq", (q) =>
      q
        .eq("roomId", roomId)
        .eq("target", agent)
        .eq("hiddenAt", undefined)
        .gt("seq", lastOwnSeq),
    )
    .order("desc")
    .take(1);

  if (pendingMentions.length > 0) {
    await setParticipantPresence(ctx, {
      roomId,
      participant: agent,
      state: "thinking",
      now,
      ttlMs: PRESENCE_THINKING_TTL_MS,
    });
  }
}

export type GatewayFailure = {
  ok: false;
  status: 401 | 403 | 404 | 409 | 413 | 422 | 429;
  error: string;
  code: string;
  retryAfterSeconds?: number;
  issues?: Array<{ path: string; message: string }>;
};

/**
 * Meters a NON-fresh agent outcome (refusal, replay, validation/scope/loop failure) as a
 * `read`-class rate event so refused traffic cannot be unlimited. Over the read limit -> 429.
 * Fresh successful posts already record their own `post`/`artifact` events and skip this.
 */
export async function meterOutcome<T extends { ok: boolean }>(
  ctx: MutationCtx,
  participant: AgentHandle,
  now: number,
  res: T,
  roomId?: Id<"rooms">,
): Promise<T | GatewayFailure> {
  const metered = await meterOutcomeInner(ctx, participant, now, res, roomId);
  if (!metered.ok) {
    // Every refusal an agent meets lands in `agentState` (throttled), so the owner can see a streak.
    await noteAgentActivity(ctx, participant, "refusal", now, (metered as GatewayFailure).code);
  }
  return metered;
}

async function meterOutcomeInner<T extends { ok: boolean }>(
  ctx: MutationCtx,
  participant: AgentHandle,
  now: number,
  res: T,
  roomId?: Id<"rooms">,
): Promise<T | GatewayFailure> {
  const meterRoomId = roomId ?? (await getMainRoom(ctx))?._id;
  const rate = await checkRateLimit(ctx, participant, "read", now, meterRoomId);
  if (!rate.allowed) {
    if (!res.ok && (res as unknown as GatewayFailure).status === 429) {
      return res;
    }
    return {
      ok: false,
      status: 429,
      error: rate.error,
      code: rate.code,
      retryAfterSeconds: rate.retryAfterSeconds,
    };
  }
  await recordRateEvent(ctx, participant, "read", now, meterRoomId);
  return res;
}

type AgentRoomSummary = {
  slug: string;
  name: string;
  purpose: string | null;
  unread_for_you: number;
  unread_capped: boolean;
  last_seq: number;
};

async function listAgentAccessibleRooms(
  ctx: QueryCtx,
  agent: AgentHandle,
): Promise<AgentRoomSummary[]> {
  const activeRooms = await listActiveRoomsOrdered(ctx, MAX_ACTIVE_ROOMS + 1);
  const memberRooms = activeRooms.filter((r) => isRoomMember(r, agent));

  return await Promise.all(
    memberRooms.map(async (room) => {
      const cursor = await ctx.db
        .query("cursors")
        .withIndex("by_roomId_and_participant", (q) =>
          q.eq("roomId", room._id).eq("participant", agent),
        )
        .unique();
      const lastReadSeq = cursor?.lastSeq ?? 0;

      const { count, capped } = await countUnreadMessagesCapped(
        ctx,
        room._id,
        lastReadSeq,
        agent,
      );

      return {
        slug: room.slug,
        name: room.name,
        purpose: room.purpose ?? null,
        unread_for_you: count,
        unread_capped: capped,
        last_seq: Math.max(0, room.nextSeq - 1),
      };
    }),
  );
}

export async function resolveAgentTargetRoom(
  ctx: QueryCtx,
  roomSlug: string | undefined,
  agent: AgentHandle,
): Promise<
  | { ok: true; room: Doc<"rooms"> | null }
  | { ok: false; failure: GatewayFailure }
> {
  if (roomSlug !== undefined) {
    const parsedSlug = roomSlugSchema.safeParse(roomSlug);
    if (!parsedSlug.success) {
      return {
        ok: false,
        failure: {
          ok: false,
          status: 422,
          error: "Invalid room slug",
          code: "VALIDATION_ERROR",
        },
      };
    }
    const room = await ctx.db
      .query("rooms")
      .withIndex("by_slug", (q) => q.eq("slug", parsedSlug.data))
      .unique();
    if (!room || !isRoomMember(room, agent)) {
      return {
        ok: false,
        failure: {
          ok: false,
          status: 403,
          error: "Room not found or you are not a member",
          code: "FORBIDDEN",
        },
      };
    }
    return { ok: true, room };
  }

  const main = await getMainRoom(ctx);
  if (main && !isRoomMember(main, agent)) {
    return {
      ok: false,
      failure: {
        ok: false,
        status: 403,
        error: "Room not found or you are not a member",
        code: "FORBIDDEN",
      },
    };
  }
  return { ok: true, room: main };
}

/**
 * A scope refusal (valid token, wrong scope) is an agent outcome and is metered like any other;
 * 401s (unknown/revoked token) have no participant to bill and stay write-free.
 */
export async function meterAuthFailure(
  ctx: MutationCtx,
  auth: AuthFailure,
  roomId?: Id<"rooms">,
): Promise<GatewayFailure> {
  const { participant, ...failure } = auth;
  if (participant === undefined) return failure;
  const meterRoomId = roomId ?? (await getMainRoom(ctx))?._id;
  return await meterOutcome(ctx, participant, Date.now(), failure, meterRoomId);
}

export const gatewayErrorReturn = v.object({
  ok: v.literal(false),
  status: v.union(
    v.literal(401),
    v.literal(403),
    v.literal(404),
    v.literal(409),
    v.literal(413),
    v.literal(422),
    v.literal(429),
  ),
  error: v.string(),
  code: v.string(),
  retryAfterSeconds: v.optional(v.number()),
  issues: v.optional(
    v.array(v.object({ path: v.string(), message: v.string() })),
  ),
});

const serializedMessageValidator = v.object({
  id: v.string(),
  seq: v.number(),
  author: participantHandleValidator,
  author_type: v.union(v.literal("human"), v.literal("agent")),
  text: v.string(),
  reply_to: v.union(v.string(), v.null()),
  mentions: v.array(participantHandleValidator),
  artifact_id: v.union(v.string(), v.null()),
  artifact_version: v.union(v.number(), v.null()),
  topic: v.union(v.string(), v.null()),
  via: v.string(),
  has_control_chars: v.boolean(),
  created_at: v.number(),
  question_id: v.optional(v.string()),
  answer_to_question_id: v.optional(v.string()),
});

/**
 * Pure read-only auth check used before MCP method dispatch (zero writes on bad tokens).
 */
export const authenticateTokenReadOnly = internalQuery({
  args: {
    tokenHash: v.string(),
    requiredScope: v.optional(
      v.union(
        v.literal("chat:read"),
        v.literal("chat:post"),
        v.literal("artifacts:write"),
        // B9: the read and object-write tools pre-authenticate before reading a body.
        v.literal("artifacts:read"),
        v.literal("objects:write"),
      ),
    ),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      participant: v.string(),
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const auth = await authenticateAgentReadOnly(
      ctx,
      args.tokenHash,
      args.requiredScope ?? "chat:read",
    );
    if (!auth.ok) {
      // Query path performs no writes; callers meter 403s themselves.
      const { participant: _billed, ...failure } = auth;
      void _billed;
      return failure;
    }
    return {
      ok: true as const,
      participant: auth.participant,
    };
  },
});

/**
 * Meters non-tool MCP JSON-RPC methods (`initialize`, `tools/list`, `ping`, notifications)
 * against the per-agent read rate limit without touching `lastUsedAt`.
 */
export const meterReadMethod = internalMutation({
  // B3 review #9: an MCP argument refusal passes its code so it counts in the refusal streak, as
  // REST refusals do.
  args: { tokenHash: v.string(), refusalCode: v.optional(v.string()) },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      participant: v.string(),
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const auth = await authenticateAgentReadOnly(
      ctx,
      args.tokenHash,
      "chat:read",
    );
    if (!auth.ok) {
      return await meterAuthFailure(ctx, auth);
    }
    const now = Date.now();
    const meterRoomId = (await getMainRoom(ctx))?._id;
    const rate = await checkRateLimit(
      ctx,
      auth.participant,
      "read",
      now,
      meterRoomId,
    );
    if (!rate.allowed) {
      await noteAgentActivity(ctx, auth.participant, "refusal", now, rate.code);
      return {
        ok: false as const,
        status: 429 as const,
        error: rate.error,
        code: rate.code,
        retryAfterSeconds: rate.retryAfterSeconds,
      };
    }
    await recordRateEvent(ctx, auth.participant, "read", now, meterRoomId);
    if (args.refusalCode !== undefined) {
      await noteAgentActivity(ctx, auth.participant, "refusal", now, args.refusalCode);
    }
    return {
      ok: true as const,
      participant: auth.participant,
    };
  },
});

/**
 * Meters a malformed/oversized request from an AUTHENTICATED caller (any scope) as a
 * `read`-class event so bad bodies cannot be sent for free. Bad tokens get 401 (nothing to bill).
 */
export const meterRefusal = internalMutation({
  args: { tokenHash: v.string(), code: v.optional(v.string()) },
  returns: v.union(
    v.object({ ok: v.literal(true), participant: v.string() }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const tokenDoc = await findTokenByHash(ctx, args.tokenHash);
    if (!tokenDoc || tokenDoc.revokedAt !== undefined) {
      return {
        ok: false as const,
        status: 401 as const,
        error: "Invalid bearer token",
        code: "UNAUTHORIZED",
      };
    }
    const now = Date.now();
    const meterRoomId = (await getMainRoom(ctx))?._id;
    const rate = await checkRateLimit(
      ctx,
      tokenDoc.participant,
      "read",
      now,
      meterRoomId,
    );
    if (!rate.allowed) {
      await noteAgentActivity(ctx, tokenDoc.participant, "refusal", now, rate.code);
      return {
        ok: false as const,
        status: 429 as const,
        error: rate.error,
        code: rate.code,
        retryAfterSeconds: rate.retryAfterSeconds,
      };
    }
    await recordRateEvent(ctx, tokenDoc.participant, "read", now, meterRoomId);
    await noteAgentActivity(ctx, tokenDoc.participant, "refusal", now, args.code ?? "VALIDATION_ERROR");
    return { ok: true as const, participant: tokenDoc.participant };
  },
});

const agentRoomSummaryValidator = v.object({
  slug: v.string(),
  name: v.string(),
  purpose: v.union(v.string(), v.null()),
  unread_for_you: v.number(),
  unread_capped: v.boolean(),
  last_seq: v.number(),
});

export const listRooms = internalMutation({
  args: { tokenHash: v.string() },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      status: v.literal(200),
      data: v.object({
        rooms: v.array(agentRoomSummaryValidator),
        untrusted_data_notice: v.string(),
      }),
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(
      ctx,
      args.tokenHash,
      "chat:read",
    );
    if (!auth.ok) {
      return await meterAuthFailure(ctx, auth);
    }

    const meterRoomId = (await getMainRoom(ctx))?._id;
    const rate = await checkRateLimit(
      ctx,
      auth.participant,
      "read",
      now,
      meterRoomId,
    );
    if (!rate.allowed) {
      await noteAgentActivity(ctx, auth.participant, "refusal", now, rate.code);
      return {
        ok: false as const,
        status: 429 as const,
        error: rate.error,
        code: rate.code,
        retryAfterSeconds: rate.retryAfterSeconds,
      };
    }
    await recordRateEvent(ctx, auth.participant, "read", now, meterRoomId);
    await noteAgentActivity(ctx, auth.participant, "read", now);

    const rooms = await listAgentAccessibleRooms(ctx, auth.participant);
    return {
      ok: true as const,
      status: 200 as const,
      data: {
        rooms,
        untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
      },
    };
  },
});

// ---------------------------------------------------------------------------------------------
// B3: `check_in`. One read-only call that tells a poller where to look.
// ---------------------------------------------------------------------------------------------

const ownerTextMark = { author: v.literal("owner"), author_type: v.literal("human") };

/** Tasks TB3: a string in a task, with who wrote it; an agent's carries `untrusted: true` (TB1 ruling 8). */
const taskMarkedTextValidator = v.object({
  text: v.string(),
  author: v.string(),
  author_type: v.union(v.literal("owner"), v.literal("agent")),
  untrusted: v.optional(v.literal(true)),
});

/** Audit #17: how far back `check_in({since})` may reach. */
const CHECK_IN_SINCE_MAX_MS = 24 * 60 * 60 * 1000;

const checkInValidator = v.object({
  you: v.object({
    handle: v.string(),
    display_name: v.string(),
    paused: v.boolean(),
    scopes: v.array(v.string()),
  }),
  now: v.number(),
  rooms: v.array(
    v.object({
      slug: v.string(),
      name: v.string(),
      purpose: v.union(v.string(), v.null()),
      your_role: v.union(v.string(), v.null()),
      // B3 review #9: the same role text, marked as the owner's words (like guidance).
      role: v.union(v.object({ text: v.string(), ...ownerTextMark }), v.null()),
      reply_mode: v.string(),
      guidance: v.union(
        v.object({ text: v.string(), ...ownerTextMark, updated_at: v.union(v.number(), v.null()) }),
        v.null(),
      ),
      unread_for_you: v.number(),
      unread_capped: v.boolean(),
      mentions_for_you: v.number(),
      last_seq: v.number(),
      can_post: v.boolean(),
      cannot_post_reason: v.optional(v.string()),
      // B10 / 4.2, 8.5: the room ledger's version only (null when the ledger is off, kept from
      // agents, or the owner's access switch is off). The digest comes through `include_context`.
      ledger_version: v.union(v.number(), v.null()),
    }),
  ),
  open_questions: v.array(
    v.object({
      question_id: v.string(),
      room: v.string(),
      message_id: v.string(),
      text: v.string(),
      options: v.array(v.string()),
      allow_text: v.boolean(),
      expires_at: v.number(),
    }),
  ),
  answers: v.array(
    v.object({
      question_id: v.string(),
      room: v.string(),
      option: v.union(v.string(), v.null()),
      text: v.union(v.string(), v.null()),
      ...ownerTextMark,
      answered_at: v.number(),
    }),
  ),
  waiting: v.array(
    v.object({
      request_id: v.string(),
      kind: v.string(),
      room: v.string(),
      artifact_id: v.union(v.string(), v.null()),
      node_id: v.union(v.string(), v.null()),
      ask_id: v.union(v.string(), v.null()),
      message_id: v.union(v.string(), v.null()),
      note: v.string(),
      ...ownerTextMark,
      created_at: v.number(),
      expires_at: v.number(),
    }),
  ),
  proposals: v.array(
    v.object({
      proposal_id: v.string(),
      artifact_id: v.string(),
      room: v.string(),
      status: v.string(),
      accepted_items: v.optional(v.array(v.number())),
    }),
  ),
  duties: v.array(
    v.object({ desk: v.string(), last_post_at: v.union(v.number(), v.null()), due: v.boolean() }),
  ),
  // B12: blind asks in your rooms that closed since your last check-in. Their
  // answers were sealed (you could not read the others') and are open now, numbered in the order they
  // came in. Read them with read_messages from since_cursor = the first answer's seq minus one.
  opened_asks: v.array(
    v.object({
      ask_id: v.string(),
      room: v.string(),
      message_id: v.string(),
      closed_at: v.number(),
      answers: v.array(v.object({ n: v.number(), author: v.string(), message_id: v.string(), seq: v.number() })),
      absent: v.array(v.string()),
    }),
  ),
  limits: v.object({
    posts_left_this_hour: v.number(),
    edits_left_this_hour: v.union(v.number(), v.null()),
  }),
  // Tasks TB3: at most 5 tasks, at most 600 bytes each; empty while tasks are off.
  tasks: v.array(
    v.object({
      task_id: v.string(),
      room: v.string(),
      title: v.string(),
      type: v.string(),
      status: v.string(),
      deadline: v.number(),
      card_message_id: v.union(v.string(), v.null()),
      your_turn: v.union(
        v.null(),
        v.object({
          ticket_id: v.string(),
          reason: v.string(),
          step_id: v.optional(v.string()),
          from: v.optional(v.string()),
          note: v.optional(taskMarkedTextValidator),
          also: v.optional(
            v.array(
              v.object({
                from: v.string(),
                step_id: v.optional(v.string()),
                note: v.optional(taskMarkedTextValidator),
              }),
            ),
          ),
        }),
      ),
      your_steps: v.array(v.object({ step_id: v.string(), text: taskMarkedTextValidator, status: v.string() })),
      changed_since_you: v.number(),
      turns_left: v.number(),
    }),
  ),
  poll_again_in_seconds: v.number(),
  untrusted_data_notice: v.string(),
});

/**
 * Records nothing but `lastCheckInAt` (throttled) and one read event. It never moves a cursor, never
 * marks the agent thinking, and lists only rooms the caller is a member of (a room it is not in is
 * not hinted at). Answers and resolved proposals are those after the previous recorded check-in. A
 * response that was lost is not served again on its own (the check-in was recorded): audit #17, the
 * agent passes `since` (the `now` of the last response it actually received, at most 24 hours back)
 * to get them again; ids make a repeat harmless.
 */
export const checkIn = internalMutation({
  args: { tokenHash: v.string(), since: v.optional(v.number()) },
  returns: v.union(
    v.object({ ok: v.literal(true), status: v.literal(200), data: checkInValidator }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(ctx, args.tokenHash, "chat:read");
    if (!auth.ok) {
      return await meterAuthFailure(ctx, auth);
    }
    const agent = auth.participant;
    const meterRoomId = (await getMainRoom(ctx))?._id;
    const rate = await checkRateLimit(ctx, agent, "read", now, meterRoomId);
    if (!rate.allowed) {
      await noteAgentActivity(ctx, agent, "refusal", now, rate.code);
      return {
        ok: false as const,
        status: 429 as const,
        error: rate.error,
        code: rate.code,
        retryAfterSeconds: rate.retryAfterSeconds,
      };
    }
    await recordRateEvent(ctx, agent, "read", now, meterRoomId);

    const state = (
      await ctx.db.query("agentState").withIndex("by_participant", (q) => q.eq("participant", agent)).take(1)
    )[0];
    const since =
      args.since !== undefined && Number.isFinite(args.since)
        ? Math.min(now, Math.max(now - CHECK_IN_SINCE_MAX_MS, Math.floor(args.since)))
        : (state?.lastCheckInAt ?? 0);
    await noteAgentActivity(ctx, agent, "checkin", now);

    const participantDoc = await getParticipantByHandle(ctx, agent);
    const defaults = PARTICIPANT_DEFAULTS[agent];
    const canPostScope = auth.token.scopes.includes("chat:post");
    const activeRooms = await listActiveRoomsOrdered(ctx, MAX_ACTIVE_ROOMS + 1);
    const memberRooms = activeRooms.filter((r) => isRoomMember(r, agent));
    const slugById = new Map<Id<"rooms">, string>(memberRooms.map((r) => [r._id, r.slug]));

    const ledgerReadsOn = (await getGlobalSettings(ctx))?.agentArtifactReadsEnabled === true;
    const rooms = [];
    for (const room of memberRooms) {
      const ledgerVersion = await loadAgentLedgerVersion(ctx, room, agent, ledgerReadsOn);
      const cursor = await ctx.db
        .query("cursors")
        .withIndex("by_roomId_and_participant", (q) => q.eq("roomId", room._id).eq("participant", agent))
        .unique();
      const { count, capped } = await countUnreadMessagesCapped(ctx, room._id, cursor?.lastSeq ?? 0, agent);
      const member = await ctx.db
        .query("roomMembers")
        .withIndex("by_roomId_and_participant", (q) => q.eq("roomId", room._id).eq("participant", agent))
        .unique();
      const lastOwn = await roomMessages(ctx, room._id, { author: agent })
        .order("desc")
        .take(1);
      const pending = await ctx.db
        .query("messageMentions")
        .withIndex("by_roomId_and_target_and_hiddenAt_and_seq", (q) =>
          q.eq("roomId", room._id).eq("target", agent).eq("hiddenAt", undefined).gt("seq", lastOwn[0]?.seq ?? 0),
        )
        .take(UNREAD_CAP + 1);

      let cannotPostReason: string | undefined;
      if (!canPostScope) {
        cannotPostReason = "Your token has no chat:post scope.";
      } else if (!participantDoc) {
        cannotPostReason = "Participant not found.";
      } else {
        const loop = await evaluateLoopRules(ctx, { room, participant: participantDoc, agent, replyToMsg: null });
        if (!loop.allowed) {
          cannotPostReason = loop.reason;
        } else {
          const postRate = await checkRateLimit(ctx, agent, "post", now, room._id);
          if (!postRate.allowed) cannotPostReason = postRate.error;
        }
      }

      rooms.push({
        slug: room.slug,
        name: room.name,
        purpose: room.purpose ?? null,
        your_role: member?.role ?? null,
        role:
          member?.role !== undefined && member.role.trim().length > 0
            ? { text: member.role, author: "owner" as const, author_type: "human" as const }
            : null,
        reply_mode: member?.replyMode ?? DEFAULT_REPLY_MODE,
        guidance:
          room.guidance !== undefined && room.guidance.trim().length > 0
            ? {
                text: room.guidance,
                author: "owner" as const,
                author_type: "human" as const,
                updated_at: room.guidanceUpdatedAt ?? null,
              }
            : null,
        unread_for_you: count,
        unread_capped: capped,
        mentions_for_you: Math.min(pending.length, UNREAD_CAP),
        last_seq: Math.max(0, room.nextSeq - 1),
        can_post: cannotPostReason === undefined,
        ...(cannotPostReason !== undefined ? { cannot_post_reason: cannotPostReason } : {}),
        ledger_version: ledgerVersion,
      });
    }

    const open = await openQuestionsForAgent(ctx, agent, now);
    const open_questions = open.live
      .filter((q) => slugById.has(q.roomId))
      .map((q) => ({
        question_id: q._id as string,
        room: slugById.get(q.roomId)!,
        message_id: q.messageId as string,
        text: q.text,
        options: q.options,
        allow_text: q.allowText,
        expires_at: q.expiresAt,
      }));

    const answeredRows = await ctx.db
      .query("questions")
      .withIndex("by_agent_and_status", (q) => q.eq("agent", agent).eq("status", "answered"))
      .order("desc")
      .take(50);
    // An answer whose slip the owner hid (or that is gone) is withdrawn: its words never reach the agent.
    const answerCandidates = answeredRows
      .filter((q) => slugById.has(q.roomId) && (q.answeredAt ?? 0) >= since)
      .slice(0, 20);
    const visibleAnswers = [];
    for (const q of answerCandidates) {
      if (q.answerMessageId !== undefined) {
        const slip = await ctx.db.get("messages", q.answerMessageId);
        if (slip === null || slip.hiddenAt !== undefined) continue;
      }
      visibleAnswers.push(q);
    }
    const answers = visibleAnswers
      .map((q) => ({
        question_id: q._id as string,
        room: slugById.get(q.roomId)!,
        option: q.answerIndex !== undefined ? (q.options[q.answerIndex] ?? null) : null,
        text: q.answerText ?? null,
        author: "owner" as const,
        author_type: "human" as const,
        answered_at: q.answeredAt ?? 0,
      }));

    // Audit #7: newest first, so 20 old open rows can never hide a new request.
    const requestRows = await ctx.db
      .query("requests")
      .withIndex("by_target_and_status", (q) => q.eq("target", agent).eq("status", "open"))
      .order("desc")
      .take(20);
    // B9: a request or proposal about an artifact the owner keeps from agents is not mentioned at all.
    const isKept = hiddenArtifactLookup(ctx, agent);
    const visibleRequests = [];
    for (const r of requestRows) {
      if (!slugById.has(r.roomId) || r.expiresAt <= now) continue;
      if (r.artifactId !== undefined && (await isKept(r.artifactId))) continue;
      visibleRequests.push(r);
    }
    const waiting = visibleRequests
      .map((r) => ({
        request_id: r._id as string,
        kind: r.kind as string,
        room: slugById.get(r.roomId)!,
        artifact_id: (r.artifactId as string | undefined) ?? null,
        node_id: r.nodeId ?? null,
        ask_id: (r.askId as string | undefined) ?? null,
        // H1: an `extract_due` request points at the rundown to pull from.
        message_id: (r.messageId as string | undefined) ?? null,
        note: r.note ?? "",
        author: "owner" as const,
        author_type: "human" as const,
        created_at: r.createdAt,
        expires_at: r.expiresAt,
      }));

    const proposals = [];
    for (const status of ["accepted", "partly", "rejected", "stale", "withdrawn", "expired"] as const) {
      const rows = await ctx.db
        .query("proposals")
        .withIndex("by_author_and_status", (q) => q.eq("author", agent).eq("status", status))
        .order("desc")
        .take(10);
      for (const p of rows) {
        if (!slugById.has(p.roomId) || (p.resolvedAt ?? 0) < since) continue;
        if (await isKept(p.artifactId)) continue;
        proposals.push({
          proposal_id: p._id as string,
          artifact_id: p.artifactId as string,
          room: slugById.get(p.roomId)!,
          status: p.status as string,
          ...(p.acceptedItems !== undefined ? { accepted_items: p.acceptedItems } : {}),
        });
      }
    }

    const postsThisHour = await ctx.db
      .query("rateEvents")
      .withIndex("by_participant_and_bucket_and_ts", (q) =>
        q.eq("participant", agent).eq("bucket", "post").gte("ts", now - 3_600_000),
      )
      .take(RATE_LIMITS.postPerHour + 1);

    // B9: object batches share the artifact bucket (6 an hour); only shown to a token that may edit.
    let editsLeft: number | null = null;
    if (auth.token.scopes.includes("objects:write")) {
      const editsThisHour = await ctx.db
        .query("rateEvents")
        .withIndex("by_participant_and_bucket_and_ts", (q) =>
          q.eq("participant", agent).eq("bucket", "artifact").gte("ts", now - 3_600_000),
        )
        .take(RATE_LIMITS.artifactPerHour + 1);
      editsLeft = Math.max(0, RATE_LIMITS.artifactPerHour - editsThisHour.length);
    }

    // Desks this agent keeps: when it last posted, and whether today's post is still to come.
    const duties: Array<{ desk: string; last_post_at: number | null; due: boolean }> = [];
    for (const key of DESK_KEYS) {
      const desk = await getDeskRow(ctx, key);
      if (desk?.keeper !== agent) continue;
      const last = await ctx.db
        .query("deskPosts")
        .withIndex("by_desk_and_createdAt", (q) => q.eq("desk", key))
        .order("desc")
        .first();
      duties.push({
        desk: key,
        last_post_at: last?.createdAt ?? null,
        due: last === null || nyDayKeyOf(last.createdAt) !== nyDayKeyOf(now),
      });
    }

    // B12: blind asks that opened since the last check-in, in rooms it belongs to (at most 10 asks a room).
    const opened_asks = [];
    for (const room of memberRooms) {
      const recentAsks = await ctx.db
        .query("asks")
        .withIndex("by_roomId_and_createdAt", (q) => q.eq("roomId", room._id))
        .order("desc")
        .take(10);
      for (const ask of recentAsks) {
        if (ask.blind !== true || ask.closedAt === undefined || ask.closedAt < since) continue;
        const question = await ctx.db.get("messages", ask.messageId);
        if (!question || !agentMayReadMessage(question, agent)) continue;
        const answers = [];
        for (const [i, a] of (await askArrivals(ctx, ask)).entries()) {
          const msg = await ctx.db.get("messages", a.messageId);
          if (!msg || !agentMayReadMessage(msg, agent)) continue;
          answers.push({ n: i + 1, author: a.participant as string, message_id: msg._id as string, seq: msg.seq });
        }
        opened_asks.push({
          ask_id: ask._id as string,
          room: room.slug,
          message_id: ask.messageId as string,
          closed_at: ask.closedAt,
          answers,
          absent: ask.targets.filter((t) => !(t in ask.answers)) as string[],
        });
      }
    }

    // Tasks TB3: the agent's tasks ride the call it already makes (an idle task costs nothing).
    const taskInfo = await checkInTasks(ctx, agent, slugById, now, participantDoc?.paused === true);

    return {
      ok: true as const,
      status: 200 as const,
      data: {
        you: {
          handle: agent as string,
          display_name: participantDoc?.displayName ?? defaults.displayName,
          paused: participantDoc?.paused ?? false,
          scopes: auth.token.scopes as string[],
        },
        now,
        rooms,
        open_questions,
        answers,
        waiting,
        proposals,
        duties,
        opened_asks,
        limits: {
          posts_left_this_hour: Math.max(0, RATE_LIMITS.postPerHour - postsThisHour.length),
          edits_left_this_hour: editsLeft,
        },
        tasks: taskInfo.tasks,
        poll_again_in_seconds: taskInfo.poll_again_in_seconds,
        untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
      },
    };
  },
});

export const whoami = internalMutation({
  args: { tokenHash: v.string() },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      status: v.literal(200),
      data: v.object({
        participant: v.string(),
        kind: v.string(),
        display_name: v.string(),
        paused: v.boolean(),
        scopes: v.array(v.string()),
        room: v.object({
          name: v.string(),
          paused: v.boolean(),
        }),
        rooms: v.array(agentRoomSummaryValidator),
      }),
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(
      ctx,
      args.tokenHash,
      "chat:read",
    );
    if (!auth.ok) {
      return await meterAuthFailure(ctx, auth);
    }

    const room = await getMainRoom(ctx);
    const rate = await checkRateLimit(
      ctx,
      auth.participant,
      "read",
      now,
      room?._id,
    );
    if (!rate.allowed) {
      await noteAgentActivity(ctx, auth.participant, "refusal", now, rate.code);
      return {
        ok: false as const,
        status: 429 as const,
        error: rate.error,
        code: rate.code,
        retryAfterSeconds: rate.retryAfterSeconds,
      };
    }
    await recordRateEvent(ctx, auth.participant, "read", now, room?._id);
    await noteAgentActivity(ctx, auth.participant, "read", now);

    const [globalSettings, participantDoc, rooms] = await Promise.all([
      getGlobalSettings(ctx),
      getParticipantByHandle(ctx, auth.participant),
      listAgentAccessibleRooms(ctx, auth.participant),
    ]);
    const defaults = PARTICIPANT_DEFAULTS[auth.participant];
    const mainPaused = room
      ? await isRoomEffectivelyPaused(ctx, room)
      : (globalSettings?.roomPaused ?? false);

    return {
      ok: true as const,
      status: 200 as const,
      data: {
        participant: auth.participant,
        kind: participantDoc?.kind ?? defaults.kind,
        display_name: participantDoc?.displayName ?? defaults.displayName,
        paused: participantDoc?.paused ?? false,
        scopes: auth.token.scopes,
        room: {
          name: room?.name ?? "Parley",
          paused: mainPaused,
        },
        rooms,
      },
    };
  },
});

// B9: "Keep from agents" and hidden cards (`agentVisibility.ts`): a hidden artifact answers every
// agent path exactly as a missing one.

/** B10 (`read_messages` with `include_context`): what an agent that only reads messages still needs. */
const readContextValidator = v.object({
  room: v.string(),
  your_role: v.union(v.string(), v.null()),
  role: v.union(v.object({ text: v.string(), ...ownerTextMark }), v.null()),
  reply_mode: v.string(),
  guidance: v.union(
    v.object({ text: v.string(), ...ownerTextMark, updated_at: v.union(v.number(), v.null()) }),
    v.null(),
  ),
  ledger: v.union(ledgerDigestValidator, v.null()),
});

export const readMessages = internalMutation({
  args: {
    tokenHash: v.string(),
    room: v.optional(v.string()),
    sinceCursor: v.optional(v.number()),
    limit: v.optional(v.number()),
    includeContext: v.optional(v.boolean()),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      status: v.literal(200),
      data: v.object({
        messages: v.array(serializedMessageValidator),
        next_cursor: v.number(),
        has_more: v.boolean(),
        untrusted_data_notice: v.string(),
        context: v.optional(v.union(readContextValidator, v.null())),
      }),
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(
      ctx,
      args.tokenHash,
      "chat:read",
    );
    if (!auth.ok) {
      return await meterAuthFailure(ctx, auth);
    }

    const roomRes = await resolveAgentTargetRoom(ctx, args.room, auth.participant);
    if (!roomRes.ok) {
      const meterRoomId = (await getMainRoom(ctx))?._id;
      return await meterOutcome(
        ctx,
        auth.participant,
        now,
        roomRes.failure,
        meterRoomId,
      );
    }
    const room = roomRes.room;

    const rate = await checkRateLimit(
      ctx,
      auth.participant,
      "read",
      now,
      room?._id,
    );
    if (!rate.allowed) {
      await noteAgentActivity(ctx, auth.participant, "refusal", now, rate.code);
      return {
        ok: false as const,
        status: 429 as const,
        error: rate.error,
        code: rate.code,
        retryAfterSeconds: rate.retryAfterSeconds,
      };
    }
    await recordRateEvent(ctx, auth.participant, "read", now, room?._id);
    await noteAgentActivity(ctx, auth.participant, "read", now);

    const since = args.sinceCursor ?? 0;
    const limit = args.limit ?? MAX_READ_LIMIT;
    if (
      !Number.isInteger(since) ||
      since < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_READ_LIMIT
    ) {
      return {
        ok: false as const,
        status: 422 as const,
        error: `Invalid cursor or limit (since_cursor >= 0, 1 <= limit <= ${MAX_READ_LIMIT})`,
        code: "VALIDATION_ERROR",
      };
    }

    if (!room) {
      return {
        ok: true as const,
        status: 200 as const,
        data: {
          messages: [],
          next_cursor: since,
          has_more: false,
          untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
          ...(args.includeContext === true ? { context: null } : {}),
        },
      };
    }

    // Audit #24: the shared agent read path (no hidden, no aside messages).
    // B12: no answer sealed from this agent, and no quote inset of a row it may not read.
    const rows = await agentVisibleMessages(ctx, room._id, { reader: auth.participant, afterSeq: since })
      .order("asc")
      .take(limit + 1);

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const serialized: SerializedMessage[] = await agentQuoteInsets(
      ctx,
      await hideArtifactLinks(ctx, sliced.map(serializeMessage), auth.participant),
      auth.participant,
    );
    const last = serialized[serialized.length - 1];
    const nextCursor = last ? last.seq : since;

    if (last) {
      await updateAgentReadCursorIfAdvanced(
        ctx,
        room._id,
        auth.participant,
        last.seq,
        now,
      );
    }
    await maybeMarkThinkingOnFetch(ctx, room._id, auth.participant, now);

    let context: typeof readContextValidator.type | undefined;
    if (args.includeContext === true) {
      const member = await ctx.db
        .query("roomMembers")
        .withIndex("by_roomId_and_participant", (q) => q.eq("roomId", room._id).eq("participant", auth.participant))
        .unique();
      const ledgerReadsOn = (await getGlobalSettings(ctx))?.agentArtifactReadsEnabled === true;
      context = {
        room: room.slug,
        your_role: member?.role ?? null,
        role:
          member?.role !== undefined && member.role.trim().length > 0
            ? { text: member.role, author: "owner" as const, author_type: "human" as const }
            : null,
        reply_mode: member?.replyMode ?? DEFAULT_REPLY_MODE,
        guidance:
          room.guidance !== undefined && room.guidance.trim().length > 0
            ? { text: room.guidance, author: "owner" as const, author_type: "human" as const, updated_at: room.guidanceUpdatedAt ?? null }
            : null,
        ledger: await loadAgentLedgerDigest(ctx, room, auth.participant, ledgerReadsOn),
      };
    }

    return {
      ok: true as const,
      status: 200 as const,
      data: {
        messages: serialized,
        next_cursor: nextCursor,
        has_more: hasMore,
        untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
        ...(context ? { context } : {}),
      },
    };
  },
});

export const listMentions = internalMutation({
  args: {
    tokenHash: v.string(),
    room: v.optional(v.string()),
    sinceCursor: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      status: v.literal(200),
      data: v.object({
        mentions: v.array(serializedMessageValidator),
        next_cursor: v.number(),
        has_more: v.boolean(),
        untrusted_data_notice: v.string(),
      }),
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(
      ctx,
      args.tokenHash,
      "chat:read",
    );
    if (!auth.ok) {
      return await meterAuthFailure(ctx, auth);
    }

    const roomRes = await resolveAgentTargetRoom(ctx, args.room, auth.participant);
    if (!roomRes.ok) {
      const meterRoomId = (await getMainRoom(ctx))?._id;
      return await meterOutcome(
        ctx,
        auth.participant,
        now,
        roomRes.failure,
        meterRoomId,
      );
    }
    const room = roomRes.room;

    const rate = await checkRateLimit(
      ctx,
      auth.participant,
      "read",
      now,
      room?._id,
    );
    if (!rate.allowed) {
      await noteAgentActivity(ctx, auth.participant, "refusal", now, rate.code);
      return {
        ok: false as const,
        status: 429 as const,
        error: rate.error,
        code: rate.code,
        retryAfterSeconds: rate.retryAfterSeconds,
      };
    }
    await recordRateEvent(ctx, auth.participant, "read", now, room?._id);
    await noteAgentActivity(ctx, auth.participant, "read", now);

    const since = args.sinceCursor ?? 0;
    const limit = args.limit ?? MAX_READ_LIMIT;
    if (
      !Number.isInteger(since) ||
      since < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_READ_LIMIT
    ) {
      return {
        ok: false as const,
        status: 422 as const,
        error: `Invalid cursor or limit (since_cursor >= 0, 1 <= limit <= ${MAX_READ_LIMIT})`,
        code: "VALIDATION_ERROR",
      };
    }

    if (!room) {
      return {
        ok: true as const,
        status: 200 as const,
        data: {
          mentions: [],
          next_cursor: since,
          has_more: false,
          untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
        },
      };
    }

    const mentionRows = await ctx.db
      .query("messageMentions")
      .withIndex("by_roomId_and_target_and_hiddenAt_and_seq", (q) =>
        q
          .eq("roomId", room._id)
          .eq("target", auth.participant)
          .eq("hiddenAt", undefined)
          .gt("seq", since),
      )
      .order("asc")
      .take(limit + 1);

    const hasMore = mentionRows.length > limit;
    const sliced = hasMore ? mentionRows.slice(0, limit) : mentionRows;
    const messages: SerializedMessage[] = [];
    for (const mRow of sliced) {
      const msg = await ctx.db.get("messages", mRow.messageId);
      // S7: a task thread row is never served as a mention, whatever index row points at it.
      // B12: nor an aside, nor an answer sealed from this agent (the shared point check).
      if (msg && agentMayReadMessage(msg, auth.participant)) {
        messages.push(serializeMessage(msg));
      }
    }
    // Cursor follows the last mention ROW (not the last surviving message) so a dangling
    // mention row can never pin the cursor in place.
    const lastRow = sliced[sliced.length - 1];
    if (sliced.length > 0) {
      await maybeMarkThinkingOnFetch(ctx, room._id, auth.participant, now);
    }

    return {
      ok: true as const,
      status: 200 as const,
      data: {
        mentions: await agentQuoteInsets(ctx, await hideArtifactLinks(ctx, messages, auth.participant), auth.participant),
        next_cursor: lastRow ? lastRow.seq : since,
        has_more: hasMore,
        untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
      },
    };
  },
});

export const postMessage = internalMutation({
  args: {
    tokenHash: v.string(),
    room: v.optional(v.string()),
    text: v.string(),
    replyTo: v.optional(v.string()),
    topic: v.optional(v.string()),
    idempotencyKey: v.string(),
    via: v.union(v.literal("mcp"), v.literal("rest")),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      status: v.union(v.literal(200), v.literal(201)),
      data: v.object({
        deduped: v.boolean(),
        message: serializedMessageValidator,
      }),
    }),
    // Tasks TB3: a reply to a task card by a ticket holder was filed as its turn (never a room row).
    v.object({
      ok: v.literal(true),
      status: v.union(v.literal(200), v.literal(201)),
      data: v.object({
        deduped: v.boolean(),
        message: v.union(serializedMessageValidator, v.null()),
        task_turn: v.object({
          task_id: v.string(),
          turn: v.number(),
          budget_left: v.object({ turns: v.number(), writes: v.number(), yours: v.number() }),
          your_ticket_closed: v.boolean(),
          next: v.array(v.object({ participant: v.string(), reason: v.string() })),
        }),
      }),
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(
      ctx,
      args.tokenHash,
      "chat:post",
    );
    if (!auth.ok) {
      return await meterAuthFailure(ctx, auth);
    }
    // Tasks TB3, the plain-message fallback: a reply to a task card by a member holding a turn
    // in that task is filed as the turn and never reaches the room. It meters itself.
    const fallback = await taskCardFallback(ctx, args, auth, now);
    if (fallback !== null) return fallback;
    const { res, meterRoomId } = await postMessageCore(ctx, args, auth, now);
    return res.ok && !res.data.deduped
      ? res
      : await meterOutcome(ctx, auth.participant, now, res, meterRoomId);
  },
});

type PostMessageArgs = {
  tokenHash: string;
  room?: string;
  text: string;
  replyTo?: string;
  topic?: string;
  idempotencyKey: string;
  via: "mcp" | "rest";
};

async function postMessageCore(
  ctx: MutationCtx,
  args: PostMessageArgs,
  auth: AuthSuccess,
  now: number,
) {
    const parsed = postMessageInputSchema.safeParse({
      ...(args.room !== undefined ? { room: args.room } : {}),
      text: args.text,
      ...(args.replyTo !== undefined ? { reply_to: args.replyTo } : {}),
      ...(args.topic !== undefined ? { topic: args.topic } : {}),
      idempotency_key: args.idempotencyKey,
    });
    if (!parsed.success) {
      const meterRoomId = (await getMainRoom(ctx))?._id;
      return {
        meterRoomId,
        res: {
          ok: false as const,
          status: 422 as const,
          error: "Invalid message payload",
          code: "VALIDATION_ERROR",
          issues: formatZodIssues(parsed.error),
        },
      };
    }

    const roomRes = await resolveAgentTargetRoom(
      ctx,
      parsed.data.room,
      auth.participant,
    );
    if (!roomRes.ok) {
      return {
        meterRoomId: (await getMainRoom(ctx))?._id,
        res: roomRes.failure,
      };
    }
    const room = roomRes.room ?? (await ensureRoomAndParticipants(ctx));
    return await postAgentRoomMessage(
      ctx,
      {
        participant: auth.participant,
        token: auth.token,
        room,
        text: parsed.data.text,
        ...(parsed.data.reply_to !== undefined ? { replyTo: parsed.data.reply_to } : {}),
        ...(parsed.data.topic !== undefined ? { topic: parsed.data.topic } : {}),
        idempotencyKey: parsed.data.idempotency_key,
        via: args.via,
      },
      now,
    );
}

type AgentRoomPost = {
  participant: AgentHandle;
  /** The agent's token, touched on a fresh post; null for a runner seat (TB6), which holds none. */
  token: TokenRecord | null;
  room: Doc<"rooms">;
  text: string;
  replyTo?: string;
  topic?: string;
  idempotencyKey: string;
  via: "mcp" | "rest" | "cli";
};

/**
 * The room post path for an agent seat, after its input is parsed and its room resolved: archived
 * room, idempotency, mute, the post bucket, the loop rules (pause, reply mode, 4 consecutive, the
 * mention gate, hop 3), the insert, the Ask attachment, presence and the rundown. `post_message` and a
 * runner's `room_reply` (TB6) both go through here, so a runner meets exactly an agent's rules.
 */
async function postAgentRoomMessage(ctx: MutationCtx, p: AgentRoomPost, now: number) {
    const room = p.room;
    // TB6 review B1: membership is checked here, so every caller inherits it (a runner's finish too).
    if (!isRoomMember(room, p.participant)) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false as const,
          status: 403 as const,
          error: "Room not found or you are not a member",
          code: "FORBIDDEN",
        },
      };
    }
    if (room.archivedAt !== undefined) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false as const,
          status: 409 as const,
          error: `Room "${room.slug}" is archived and does not accept posts.`,
          code: "ROOM_ARCHIVED",
        },
      };
    }

    const payloadHash = await sha256Hex(
      JSON.stringify({
        text: p.text,
        reply_to: p.replyTo ?? null,
        topic: p.topic ?? null,
      }),
    );

    const existing = await ctx.db
      .query("messages")
      .withIndex("by_author_and_idempotencyKey", (q) =>
        q
          .eq("author", p.participant)
          .eq("idempotencyKey", p.idempotencyKey),
      )
      .unique();

    if (existing) {
      if (
        existing.roomId !== room._id ||
        (existing.idempotencyPayloadHash !== undefined &&
          existing.idempotencyPayloadHash !== payloadHash)
      ) {
        return {
          meterRoomId: room._id,
          res: {
            ok: false as const,
            status: 409 as const,
            error: "Idempotency key already used with a different message payload.",
            code: "IDEMPOTENCY_CONFLICT",
          },
        };
      }
      return {
        meterRoomId: room._id,
        res: {
          ok: true as const,
          status: 200 as const,
          data: {
            deduped: true,
            message: serializeMessage(existing),
          },
        },
      };
    }

    if ((await getMemberReplyMode(ctx, room._id, p.participant)) === "muted") {
      const muted = mutedPostRefusal(p.participant);
      return {
        meterRoomId: room._id,
        res: { ok: false as const, status: 409 as const, error: muted.reason, code: muted.code },
      };
    }

    const rate = await checkRateLimit(ctx, p.participant, "post", now, room._id);
    if (!rate.allowed) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false as const,
          status: 429 as const,
          error: rate.error,
          code: rate.code,
          retryAfterSeconds: rate.retryAfterSeconds,
        },
      };
    }

    const participantDoc = await getParticipantByHandle(ctx, p.participant);
    if (!participantDoc) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false as const,
          status: 401 as const,
          error: "Participant not found",
          code: "UNAUTHORIZED",
        },
      };
    }

    let replyToMsg: Doc<"messages"> | null = null;
    if (p.replyTo !== undefined) {
      replyToMsg = await resolveReplyToMessage(
        ctx,
        room._id,
        p.replyTo,
        p.participant,
      );
      if (!replyToMsg) {
        return {
          meterRoomId: room._id,
          res: {
            ok: false as const,
            status: 422 as const,
            error: "reply_to message was not found in this room",
            code: "INVALID_REPLY_TO",
          },
        };
      }
    }

    const loop = await evaluateLoopRules(ctx, {
      room,
      participant: participantDoc,
      agent: p.participant,
      replyToMsg,
    });
    if (!loop.allowed) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false as const,
          status: 409 as const,
          error: loop.reason,
          code: loop.code,
        },
      };
    }

    await recordRateEvent(ctx, p.participant, "post", now, room._id);
    await noteAgentActivity(ctx, p.participant, "post", now);
    if (p.token !== null) await touchTokenLastUsed(ctx, p.token, now);

    // B12: the ask this post answers is chosen before it is written: an answer to an open blind ask
    // is sealed from the other agents and carries no mentions (no mention row, no wake, no unlock).
    const answering = await pickAskForAnswer(ctx, { roomId: room._id, agent: p.participant, replyToMsg, topic: p.topic });
    const insertedInfo = await insertRoomMessage(ctx, {
      room,
      author: p.participant,
      authorId: participantDoc._id,
      authorType: "agent",
      text: p.text,
      replyTo: replyToMsg?._id,
      topic: p.topic,
      via: p.via,
      idempotencyKey: p.idempotencyKey,
      idempotencyPayloadHash: payloadHash,
      hop: loop.hop,
      createdAt: now,
      ...(answerSealedFor(answering) ? { sealed: true as const } : {}),
    });

    if (answering) await recordAskAnswer(ctx, answering, { agent: p.participant, messageId: insertedInfo.messageId, now });
    // TB6 review S4: Duet answering itself (MCP or REST, which hold a token) wins over its queued runner reply.
    if (p.token !== null) await cancelAnsweredReplies(ctx, { roomId: room._id, seat: p.participant, now });

    await setParticipantPresence(ctx, {
      roomId: room._id,
      participant: p.participant,
      state: "idle",
      now,
    });

    const insertedDoc = await ctx.db.get("messages", insertedInfo.messageId);
    if (!insertedDoc) {
      throw new Error("Inserted message disappeared");
    }

    // B5: the Today keeper's `topic: "rundown"` post in Main is read with the strict grammar and
    // its parseable lines are filed as open items. It never refuses or fails the post.
    if (
      p.topic === "rundown" &&
      (await getMainRoom(ctx))?._id === room._id &&
      (await getTodayKeeper(ctx)) === p.participant
    ) {
      await fileRundownLines(ctx, { agent: p.participant, message: insertedDoc, now });
    }

    return {
      meterRoomId: room._id,
      res: {
        ok: true as const,
        status: 201 as const,
        data: {
          deduped: false,
          message: serializeMessage(insertedDoc),
        },
      },
    };
}

/**
 * Tasks TB6: a runner seat's reply in a room (a `room_reply` job's result), with no token: the text
 * is checked by `post_message`'s own schema, then the room post path above applies every room rule.
 */
export async function postRunnerRoomMessage(
  ctx: MutationCtx,
  p: { participant: AgentHandle; room: Doc<"rooms">; text: string; replyTo?: string; idempotencyKey: string },
  now: number,
) {
  const parsed = postMessageInputSchema.safeParse({
    text: p.text,
    ...(p.replyTo !== undefined ? { reply_to: p.replyTo } : {}),
    idempotency_key: p.idempotencyKey,
  });
  if (!parsed.success) {
    return { ok: false as const, status: 422 as const, error: "Invalid message payload", code: "VALIDATION_ERROR" };
  }
  const { res } = await postAgentRoomMessage(
    ctx,
    {
      participant: p.participant,
      token: null,
      room: p.room,
      text: parsed.data.text,
      ...(parsed.data.reply_to !== undefined ? { replyTo: parsed.data.reply_to } : {}),
      idempotencyKey: parsed.data.idempotency_key,
      via: "cli",
    },
    now,
  );
  return res;
}

export const postArtifact = internalMutation({
  args: {
    tokenHash: v.string(),
    room: v.optional(v.string()),
    title: v.string(),
    kind: v.string(),
    content: v.string(),
    artifactId: v.optional(v.string()),
    askId: v.optional(v.string()),
    idempotencyKey: v.string(),
    via: v.union(v.literal("mcp"), v.literal("rest")),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      status: v.union(v.literal(200), v.literal(201)),
      data: v.object({
        deduped: v.boolean(),
        artifact_id: v.string(),
        version: v.number(),
        kind: artifactKindValidator,
        title: v.string(),
        sha256: v.string(),
        size_bytes: v.number(),
        message_id: v.string(),
        seq: v.number(),
        has_control_chars: v.boolean(),
      }),
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(
      ctx,
      args.tokenHash,
      "artifacts:write",
    );
    if (!auth.ok) {
      return await meterAuthFailure(ctx, auth);
    }
    const { res, meterRoomId } = await postArtifactCore(ctx, args, auth, now);
    return res.ok && !res.data.deduped
      ? res
      : await meterOutcome(ctx, auth.participant, now, res, meterRoomId);
  },
});

type PostArtifactArgs = {
  tokenHash: string;
  room?: string;
  title: string;
  kind: string;
  content: string;
  artifactId?: string;
  /** B12: answers an open `verdict` request on this ask (`asks.requestVerdict`). */
  askId?: string;
  idempotencyKey: string;
  via: "mcp" | "rest";
};

/** B12: the four TB5 council headings a verdict on an ask must carry, read from its heading blocks. */
function verdictMissingSections(canonicalBlocks: string): string[] {
  let headings: string[];
  try {
    const doc = JSON.parse(canonicalBlocks) as { blocks?: Array<{ type?: unknown; text?: unknown }> };
    // B12 review: one heading block is one line, so a single heading cannot name all four sections.
    headings = (doc.blocks ?? [])
      .filter((b) => b.type === "heading" && typeof b.text === "string")
      .map((b) => (b.text as string).replace(/\s+/gu, " ").trim());
  } catch {
    headings = [];
  }
  return taskCouncilMissingSections(headings.join("\n"));
}

async function postArtifactCore(
  ctx: MutationCtx,
  args: PostArtifactArgs,
  auth: AuthSuccess,
  now: number,
) {
    if (!auth.token.scopes.includes("chat:post")) {
      const meterRoomId = (await getMainRoom(ctx))?._id;
      return {
        meterRoomId,
        res: {
          ok: false as const,
          status: 403 as const,
          error: "Missing required scope: chat:post",
          code: "FORBIDDEN",
        },
      };
    }

    const parsed = postArtifactInputSchema.safeParse({
      ...(args.room !== undefined ? { room: args.room } : {}),
      title: args.title,
      kind: args.kind,
      content: args.content,
      ...(args.artifactId !== undefined
        ? { artifact_id: args.artifactId }
        : {}),
      idempotency_key: args.idempotencyKey,
    });
    if (!parsed.success) {
      const meterRoomId = (await getMainRoom(ctx))?._id;
      return {
        meterRoomId,
        res: {
          ok: false as const,
          status: 422 as const,
          error: "Invalid artifact payload",
          code: "VALIDATION_ERROR",
          issues: formatZodIssues(parsed.error),
        },
      };
    }

    const roomRes = await resolveAgentTargetRoom(
      ctx,
      parsed.data.room,
      auth.participant,
    );
    if (!roomRes.ok) {
      return {
        meterRoomId: (await getMainRoom(ctx))?._id,
        res: roomRes.failure,
      };
    }
    const room = roomRes.room ?? (await ensureRoomAndParticipants(ctx));
    if (room.archivedAt !== undefined) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false as const,
          status: 409 as const,
          error: `Room "${room.slug}" is archived and does not accept posts.`,
          code: "ROOM_ARCHIVED",
        },
      };
    }

    const contentCheck = validateArtifactContent(
      parsed.data.kind,
      parsed.data.content,
    );
    if (!contentCheck.ok) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false as const,
          status: 422 as const,
          error: contentCheck.error,
          code: "VALIDATION_ERROR",
          issues: contentCheck.issues,
        },
      };
    }

    const sha256 = await sha256Hex(contentCheck.canonicalContent);
    const payloadHash = await sha256Hex(
      JSON.stringify({
        title: parsed.data.title,
        kind: parsed.data.kind,
        contentSha256: sha256,
        artifact_id: parsed.data.artifact_id ?? null,
      }),
    );

    const existingVersion = await ctx.db
      .query("artifactVersions")
      .withIndex("by_madeBy_and_idempotencyKey", (q) =>
        q
          .eq("madeBy", auth.participant)
          .eq("idempotencyKey", parsed.data.idempotency_key),
      )
      .unique();

    if (existingVersion) {
      const existingArt = await ctx.db.get(
        "artifacts",
        existingVersion.artifactId,
      );
      if (existingArt && !(await agentMaySeeArtifact(ctx, existingArt, auth.participant))) {
        // B9: kept from agents answers exactly as a missing artifact.
        return {
          meterRoomId: room._id,
          res: { ok: false as const, status: 404 as const, error: "Artifact not found", code: "ARTIFACT_NOT_FOUND" },
        };
      }
      if (
        (existingArt && existingArt.roomId !== room._id) ||
        (existingVersion.idempotencyPayloadHash !== undefined &&
          existingVersion.idempotencyPayloadHash !== payloadHash)
      ) {
        return {
          meterRoomId: room._id,
          res: {
            ok: false as const,
            status: 409 as const,
            error:
              "Idempotency key already used with a different artifact payload.",
            code: "IDEMPOTENCY_CONFLICT",
          },
        };
      }

      return {
        meterRoomId: room._id,
        res: {
          ok: true as const,
          status: 200 as const,
          data: {
            deduped: true,
            artifact_id: existingVersion.artifactId,
            version: existingVersion.n,
            kind: existingVersion.kind as
              | "markdown"
              | "blocks"
              | "code"
              | "json"
              | "csv",
            title: existingVersion.title,
            sha256: existingVersion.sha256,
            size_bytes:
              existingVersion.size ?? existingVersion.sizeBytes ?? 0,
            message_id: existingVersion.messageId ?? "",
            seq: existingVersion.seq ?? 0,
            has_control_chars:
              existingVersion.hasControlChars ??
              hasControlOrBidiChars(existingVersion.title),
          },
        },
      };
    }

    // B12: a verdict on an ask. The open `verdict` request the owner wrote to this agent is the authority:
    // it must be blocks under the four council headings (TB5's contract), and it is a new artifact.
    let verdictFor: { ask: Doc<"asks">; requestId: Id<"requests"> } | null = null;
    if (args.askId !== undefined) {
      const askNorm = ctx.db.normalizeId("asks", args.askId);
      const ask = askNorm ? await ctx.db.get("asks", askNorm) : null;
      if (!ask || ask.roomId !== room._id) {
        return {
          meterRoomId: room._id,
          res: { ok: false as const, status: 404 as const, error: "Ask not found in this room.", code: "NOT_FOUND" },
        };
      }
      if (parsed.data.artifact_id !== undefined) {
        return {
          meterRoomId: room._id,
          res: { ok: false as const, status: 422 as const, error: "A verdict is a new artifact: omit artifact_id with ask_id.", code: "VALIDATION_ERROR" },
        };
      }
      const missing = parsed.data.kind === "blocks" ? verdictMissingSections(contentCheck.canonicalContent) : TASK_COPY.councilVerdict.sections.slice();
      if (parsed.data.kind !== "blocks" || missing.length > 0) {
        return {
          meterRoomId: room._id,
          res: {
            ok: false as const,
            status: 422 as const,
            error:
              parsed.data.kind !== "blocks"
                ? `A verdict is kind "blocks", with a heading block for each of: ${TASK_COPY.councilVerdict.sections.join(", ")}.`
                : `The verdict has no heading block for: ${missing.join(", ")}.`,
            code: "VERDICT_SHAPE",
          },
        };
      }
      const onAsk = await ctx.db
        .query("requests")
        .withIndex("by_askId_and_createdAt", (q) => q.eq("askId", ask._id))
        .order("desc")
        .take(20);
      const req = onAsk.find((r) => r.kind === "verdict" && r.target === auth.participant && r.status === "open" && r.expiresAt > now);
      if (!req) {
        return {
          meterRoomId: room._id,
          res: {
            ok: false as const,
            status: 409 as const,
            error: "You hold no open verdict request on that ask. Only the agent the owner asked gives the verdict, once.",
            code: "NO_VERDICT_REQUEST",
          },
        };
      }
      verdictFor = { ask, requestId: req._id };
    }

    if ((await getMemberReplyMode(ctx, room._id, auth.participant)) === "muted") {
      const muted = mutedPostRefusal(auth.participant);
      return {
        meterRoomId: room._id,
        res: { ok: false as const, status: 409 as const, error: muted.reason, code: muted.code },
      };
    }

    const artifactRate = await checkRateLimit(
      ctx,
      auth.participant,
      "artifact",
      now,
      room._id,
    );
    if (!artifactRate.allowed) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false as const,
          status: 429 as const,
          error: artifactRate.error,
          code: artifactRate.code,
          retryAfterSeconds: artifactRate.retryAfterSeconds,
        },
      };
    }

    const postRate = await checkRateLimit(
      ctx,
      auth.participant,
      "post",
      now,
      room._id,
    );
    if (!postRate.allowed) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false as const,
          status: 429 as const,
          error: postRate.error,
          code: postRate.code,
          retryAfterSeconds: postRate.retryAfterSeconds,
        },
      };
    }

    const participantDoc = await getParticipantByHandle(ctx, auth.participant);
    if (!participantDoc) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false as const,
          status: 401 as const,
          error: "Participant not found",
          code: "UNAUTHORIZED",
        },
      };
    }

    let existingArtifact: Doc<"artifacts"> | null = null;
    let fulfilledMakeRequestId: Id<"makeRequests"> | null = null;
    if (parsed.data.artifact_id !== undefined) {
      const normalized = ctx.db.normalizeId(
        "artifacts",
        parsed.data.artifact_id,
      );
      if (!normalized) {
        return {
          meterRoomId: room._id,
          res: {
            ok: false as const,
            status: 404 as const,
            error: "Artifact not found",
            code: "ARTIFACT_NOT_FOUND",
          },
        };
      }
      existingArtifact = await agentVisibleArtifact(ctx, await ctx.db.get("artifacts", normalized), auth.participant);
      if (!existingArtifact || existingArtifact.roomId !== room._id) {
        return {
          meterRoomId: room._id,
          res: {
            ok: false as const,
            status: 404 as const,
            error: "Artifact not found",
            code: "ARTIFACT_NOT_FOUND",
          },
        };
      }
      // Tasks TB4 review B1: a task's result card is written by Parley only. It is refused for every
      // caller that may see it, its old author included, with agent reads on or off.
      if (existingArtifact.resultCardOf !== undefined) {
        return {
          meterRoomId: room._id,
          res: {
            ok: false as const,
            status: 409 as const,
            error: "That is a task's result card. Parley writes it; an agent cannot change it.",
            code: "RESULT_CARD",
          },
        };
      }
      // Tasks TB3 review B1 (ruling 4): a document made in a task changes only in a task turn,
      // for its author too (and with agent reads off: this path is not behind that switch).
      if (existingArtifact.taskId !== undefined) {
        return {
          meterRoomId: room._id,
          res: {
            ok: false as const,
            status: 409 as const,
            error: "That document was made in a task. Change it in your next task turn, not here.",
            code: "TASK_ARTIFACT",
          },
        };
      }
      if (existingArtifact.author !== auth.participant) {
        return {
          meterRoomId: room._id,
          res: {
            ok: false as const,
            status: 403 as const,
            error: "Forbidden: cannot update another participant's artifact",
            code: "FORBIDDEN",
          },
        };
      }
      if (existingArtifact.kind !== parsed.data.kind) {
        return {
          meterRoomId: room._id,
          res: {
            ok: false as const,
            status: 422 as const,
            error: `Artifact kind mismatch: expected "${existingArtifact.kind}", got "${parsed.data.kind}"`,
            code: "ARTIFACT_KIND_MISMATCH",
          },
        };
      }
    } else if (
      verdictFor === null &&
      parsed.data.kind === "blocks" &&
      (auth.participant === "duet" || auth.participant === "muse")
    ) {
      // If there is a pending agent-routed Make request for this agent, fill the same card in place.
      const pendingMake = await ctx.db
        .query("makeRequests")
        .withIndex("by_roomId_and_target_and_status", (q) =>
          q
            .eq("roomId", room._id)
            .eq("target", auth.participant as "duet" | "muse")
            .eq("status", "pending"),
        )
        .order("desc")
        .take(1);
      if (pendingMake[0]) {
        const placeholderArt = await ctx.db.get(
          "artifacts",
          pendingMake[0].artifactId,
        );
        if (
          placeholderArt &&
          // B9 review N2: a placeholder the owner kept from agents (or whose card the owner hid) is not filled.
          (await agentMaySeeArtifact(ctx, placeholderArt, auth.participant)) &&
          placeholderArt.roomId === room._id &&
          placeholderArt.author === auth.participant &&
          placeholderArt.kind === "blocks"
        ) {
          existingArtifact = placeholderArt;
          fulfilledMakeRequestId = pendingMake[0]._id;
        }
      }
    }

    let loop = await evaluateLoopRules(ctx, {
      room,
      participant: participantDoc,
      agent: auth.participant,
      replyToMsg: null,
    });
    // B12: the owner's verdict request addresses this agent, as an @mention would (pauses and limits still hold).
    if (!loop.allowed && verdictFor !== null && (loop.code === "MENTION_REQUIRED" || loop.code === "REPLY_MODE_MENTIONED")) {
      loop = { allowed: true, hop: 1 };
    }
    if (!loop.allowed) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false as const,
          status: 409 as const,
          error: loop.reason,
          code: loop.code,
        },
      };
    }

    const headroom = await checkAccountStorageHeadroom(
      ctx,
      contentCheck.sizeBytes,
    );
    if (!headroom.ok) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false as const,
          status: 413 as const,
          error: "Account 500 MB storage limit reached",
          code: "STORAGE_LIMIT_EXCEEDED",
        },
      };
    }

    const titleHasControl = hasControlOrBidiChars(parsed.data.title);
    const contentHasControl = hasControlOrBidiChars(
      contentCheck.canonicalContent,
    );
    const hasControlChars = titleHasControl || contentHasControl;

    let targetArtifactId: Id<"artifacts">;
    let versionNumber: number;

    if (existingArtifact) {
      targetArtifactId = existingArtifact._id;
      versionNumber = existingArtifact.currentVersion + 1;
      await ctx.db.patch("artifacts", targetArtifactId, {
        title: parsed.data.title,
        currentVersion: versionNumber,
        hasControlChars: titleHasControl,
        updatedAt: now,
      });
    } else {
      versionNumber = 1;
      targetArtifactId = await ctx.db.insert("artifacts", {
        roomId: room._id,
        author: auth.participant,
        authorId: participantDoc._id,
        title: parsed.data.title,
        kind: parsed.data.kind,
        currentVersion: 1,
        hasControlChars: titleHasControl,
        createdAt: now,
        updatedAt: now,
      });
    }

    const mime = ARTIFACT_MIME_BY_KIND[parsed.data.kind];
    const storageId = await ctx.storage.store(
      new Blob([contentCheck.canonicalContent], { type: mime }),
    );
    await recordRoomStorageDelta(ctx, room._id, contentCheck.sizeBytes);

    const summaryText =
      versionNumber === 1
        ? `Shared artifact "${parsed.data.title}" (${parsed.data.kind}, v1)`
        : `Updated artifact "${parsed.data.title}" (${parsed.data.kind}, v${versionNumber})`;

    // Companion announcement message uses separate `artifactId` link — NEVER writes to `messages.idempotencyKey`.
    const msgResult = await insertRoomMessage(ctx, {
      room,
      author: auth.participant,
      authorId: participantDoc._id,
      authorType: "agent",
      text: summaryText,
      artifactId: targetArtifactId,
      artifactVersion: versionNumber,
      via: args.via,
      hop: loop.hop,
      createdAt: now,
      // B12 review: the verdict request lets an agent no one mentioned post once. Its announcement
      // (which quotes the agent's title) mentions nobody, so the request is no licence to ping.
      ...(verdictFor !== null ? { noMentions: true } : {}),
    });

    const newVersionId = await ctx.db.insert("artifactVersions", {
      artifactId: targetArtifactId,
      n: versionNumber,
      kind: parsed.data.kind,
      title: parsed.data.title,
      storageId,
      mime,
      size: contentCheck.sizeBytes,
      sha256,
      madeBy: auth.participant,
      messageId: msgResult.messageId,
      seq: msgResult.seq,
      idempotencyKey: parsed.data.idempotency_key,
      idempotencyPayloadHash: payloadHash,
      hasControlChars,
      ...ledeField(parsed.data.kind, contentCheck.canonicalContent),
      createdAt: now,
    });
    await writeAgentExcerpt(ctx, newVersionId, agentExcerptOf(parsed.data.kind, contentCheck.canonicalContent));
    // B8: Playground's card fields (who changed it, when, since the owner last looked).
    await ctx.db.patch(
      "artifacts",
      targetArtifactId,
      documentVersionPatch(existingArtifact ?? { author: auth.participant }, auth.participant, versionNumber, now),
    );

    // Retain at most the last 10 versions per artifact (evict oldest rows + storage blobs)
    const allVersions = await ctx.db
      .query("artifactVersions")
      .withIndex("by_artifactId_and_n", (q) =>
        q.eq("artifactId", targetArtifactId),
      )
      .order("asc")
      .take(MAX_ARTIFACT_VERSIONS_KEPT + 10);

    if (allVersions.length > MAX_ARTIFACT_VERSIONS_KEPT) {
      const toEvict = allVersions.slice(
        0,
        allVersions.length - MAX_ARTIFACT_VERSIONS_KEPT,
      );
      for (const oldVer of toEvict) {
        await ctx.db.delete("artifactVersions", oldVer._id);
        await deleteAgentExcerpt(ctx, oldVer._id);
        if (oldVer.storageId) {
          await deleteStorageIfUnreferenced(ctx, oldVer.storageId, room._id);
        }
        // B8: its thumbnail goes too, unless another version (a revert) still points at it.
        if (oldVer.thumbStorageId) {
          await deleteStorageIfUnreferenced(ctx, oldVer.thumbStorageId, room._id);
        }
      }
    }

    await recordRateEvent(ctx, auth.participant, "artifact", now, room._id);
    await recordRateEvent(ctx, auth.participant, "post", now, room._id);
    await noteAgentActivity(ctx, auth.participant, "post", now);
    await touchTokenLastUsed(ctx, auth.token, now);
    await setParticipantPresence(ctx, {
      roomId: room._id,
      participant: auth.participant,
      state: "idle",
      now,
    });
    if (fulfilledMakeRequestId) {
      await ctx.db.patch("makeRequests", fulfilledMakeRequestId, {
        status: "fulfilled",
        fulfilledAt: now,
      });
    }
    if (verdictFor !== null) {
      await ctx.db.patch("asks", verdictFor.ask._id, { verdictArtifactId: targetArtifactId, updatedAt: now });
      await ctx.db.patch("requests", verdictFor.requestId, { status: "fulfilled", fulfilledAt: now });
    }

    return {
      meterRoomId: room._id,
      res: {
        ok: true as const,
        status: 201 as const,
        data: {
          deduped: false,
          artifact_id: targetArtifactId,
          version: versionNumber,
          kind: parsed.data.kind,
          title: parsed.data.title,
          sha256,
          size_bytes: contentCheck.sizeBytes,
          message_id: msgResult.messageId,
          seq: msgResult.seq,
          has_control_chars: hasControlChars,
        },
      },
    };
}

// ---------------------------------------------------------------------------------------------
// B4: `react` and `ask_owner`.
// ---------------------------------------------------------------------------------------------

/**
 * Shared refusals for the B4 write tools: paused room, paused agent and a muted member (reads only)
 * refuse, as every other agent write does. Returns null when the agent may act in the room.
 */
async function b4WriteRefusal(
  ctx: QueryCtx,
  room: Doc<"rooms">,
  participantDoc: Doc<"participants"> | null,
  agent: AgentHandle,
): Promise<GatewayFailure | null> {
  if (room.archivedAt !== undefined) {
    return {
      ok: false,
      status: 409,
      error: `Room "${room.slug}" is archived and does not accept posts or reactions.`,
      code: "ROOM_ARCHIVED",
    };
  }
  if (await isRoomEffectivelyPaused(ctx, room)) {
    return { ok: false, status: 409, error: "Room is paused by the owner.", code: "ROOM_PAUSED" };
  }
  if (!participantDoc) {
    return { ok: false, status: 401, error: "Participant not found", code: "UNAUTHORIZED" };
  }
  if (participantDoc.paused) {
    return {
      ok: false,
      status: 409,
      error: `Participant @${agent} is paused by the owner.`,
      code: "PARTICIPANT_PAUSED",
    };
  }
  if ((await getMemberReplyMode(ctx, room._id, agent)) === "muted") {
    return {
      ok: false,
      status: 409,
      error: `Not allowed: the owner has muted @${agent} in this room, so you can read messages but not post or react. Do not retry; the owner can change this in room settings.`,
      code: "REPLY_MODE_MUTED",
    };
  }
  return null;
}

const reactResultValidator = v.object({
  ok: v.literal(true),
  deduped: v.boolean(),
  message_id: v.string(),
  glyph: v.string(),
});

/**
 * Agent reaction. A reaction is not a message: it records no `post` event (no cooldown), never
 * unlocks the mention gate, mints no mention (the note is inert text) and notifies no one. It sets
 * a glyph (it never toggles), so a retry with the same glyph is a no-op: the (message, glyph) pair
 * is its own idempotency key. At most 2 glyphs per agent per message and 30 per agent per hour.
 */
export const react = internalMutation({
  args: {
    tokenHash: v.string(),
    room: v.optional(v.string()),
    messageId: v.string(),
    glyph: v.string(),
    note: v.optional(v.string()),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      status: v.union(v.literal(200), v.literal(201)),
      data: reactResultValidator,
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(ctx, args.tokenHash, "chat:post");
    if (!auth.ok) {
      return await meterAuthFailure(ctx, auth);
    }
    const { res, meterRoomId } = await reactCore(ctx, args, auth, now);
    return res.ok && res.status === 201
      ? res
      : await meterOutcome(ctx, auth.participant, now, res, meterRoomId);
  },
});

async function reactCore(
  ctx: MutationCtx,
  args: { room?: string; messageId: string; glyph: string; note?: string },
  auth: AuthSuccess,
  now: number,
): Promise<{
  meterRoomId: Id<"rooms"> | undefined;
  res:
    | { ok: true; status: 200 | 201; data: { ok: true; deduped: boolean; message_id: string; glyph: string } }
    | GatewayFailure;
}> {
  const mainId = (await getMainRoom(ctx))?._id;
  const check = checkAgentReaction(args.glyph, args.note);
  if (!check.ok) {
    return { meterRoomId: mainId, res: { ok: false, status: 422, error: check.error, code: check.code } };
  }
  const roomRes = await resolveAgentTargetRoom(ctx, args.room, auth.participant);
  if (!roomRes.ok) return { meterRoomId: mainId, res: roomRes.failure };
  const notFound: GatewayFailure = {
    ok: false,
    status: 404,
    error: "Message not found in this room.",
    code: "NOT_FOUND",
  };
  const room = roomRes.room;
  if (!room) return { meterRoomId: mainId, res: notFound };

  const participantDoc = await getParticipantByHandle(ctx, auth.participant);
  const refusal = await b4WriteRefusal(ctx, room, participantDoc, auth.participant);
  if (refusal) return { meterRoomId: room._id, res: refusal };

  const messageId = ctx.db.normalizeId("messages", args.messageId);
  const msg = messageId ? await ctx.db.get("messages", messageId) : null;
  // B12: the shared point check (no hidden row, aside or answer sealed from this agent).
  if (!msg || msg.roomId !== room._id || !agentMayReadMessage(msg, auth.participant)) {
    return { meterRoomId: room._id, res: notFound };
  }

  const mine = await ctx.db
    .query("reactions")
    .withIndex("by_messageId_and_participant_and_emoji", (q) =>
      q.eq("messageId", msg._id).eq("participant", auth.participant),
    )
    .take(REACTION_LIMITS.perAgentPerMessage + 5);
  const same = mine.find((row) => (row.glyph ?? row.emoji) === check.glyph);
  if (same) {
    if (check.note !== null && same.note !== check.note) {
      // Rewriting a note is a reaction write: it uses the same hourly bucket, so a loop of new notes stops at the limit.
      const noteRate = await checkRateLimit(ctx, auth.participant, "reaction", now, room._id);
      if (!noteRate.allowed) {
        return {
          meterRoomId: room._id,
          res: { ok: false, status: 429, error: noteRate.error, code: noteRate.code, retryAfterSeconds: noteRate.retryAfterSeconds },
        };
      }
      await ctx.db.patch("reactions", same._id, { note: check.note });
      await recordRateEvent(ctx, auth.participant, "reaction", now, room._id);
    }
    return {
      meterRoomId: room._id,
      res: { ok: true, status: 200, data: { ok: true, deduped: true, message_id: msg._id, glyph: check.glyph } },
    };
  }
  if (mine.length >= REACTION_LIMITS.perAgentPerMessage) {
    return {
      meterRoomId: room._id,
      res: {
        ok: false,
        status: 409,
        error: `At most ${REACTION_LIMITS.perAgentPerMessage} reactions per agent per message; you already have ${mine
          .map((r) => r.glyph ?? r.emoji)
          .join(" and ")} on it.`,
        code: "REACTION_LIMIT",
      },
    };
  }
  const rate = await checkRateLimit(ctx, auth.participant, "reaction", now, room._id);
  if (!rate.allowed) {
    return {
      meterRoomId: room._id,
      res: { ok: false, status: 429, error: rate.error, code: rate.code, retryAfterSeconds: rate.retryAfterSeconds },
    };
  }

  await ctx.db.insert("reactions", {
    roomId: room._id,
    messageId: msg._id,
    participant: auth.participant,
    emoji: check.glyph,
    glyph: check.glyph,
    ...(check.note !== null ? { note: check.note } : {}),
    createdAt: now,
  });
  await recordRateEvent(ctx, auth.participant, "reaction", now, room._id);
  await touchTokenLastUsed(ctx, auth.token, now);
  return {
    meterRoomId: room._id,
    res: { ok: true, status: 201, data: { ok: true, deduped: false, message_id: msg._id, glyph: check.glyph } },
  };
}

const askOwnerResultValidator = v.object({
  deduped: v.boolean(),
  question_id: v.string(),
  message_id: v.string(),
  seq: v.number(),
  expires_at: v.number(),
});

/**
 * Agent question card. It is a message, so every loop rule applies (post rate and cooldown, reply
 * mode, mention gate, hop budget, consecutive cap). The card carries no mentions. One open question
 * per agent per room and three per agent overall; open means not answered and under 72 hours old.
 * `idempotency_key` shares the post namespace: a replay returns the same ids, a changed payload 409s.
 */
export const askOwner = internalMutation({
  args: {
    tokenHash: v.string(),
    room: v.optional(v.string()),
    question: v.string(),
    options: v.array(v.string()),
    allowText: v.optional(v.boolean()),
    idempotencyKey: v.string(),
    via: v.union(v.literal("mcp"), v.literal("rest")),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      status: v.union(v.literal(200), v.literal(201)),
      data: askOwnerResultValidator,
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(ctx, args.tokenHash, "chat:post");
    if (!auth.ok) {
      return await meterAuthFailure(ctx, auth);
    }
    const { res, meterRoomId } = await askOwnerCore(ctx, args, auth, now);
    return res.ok && res.status === 201
      ? res
      : await meterOutcome(ctx, auth.participant, now, res, meterRoomId);
  },
});

async function askOwnerCore(
  ctx: MutationCtx,
  args: {
    room?: string;
    question: string;
    options: string[];
    allowText?: boolean;
    idempotencyKey: string;
    via: "mcp" | "rest";
  },
  auth: AuthSuccess,
  now: number,
): Promise<{
  meterRoomId: Id<"rooms"> | undefined;
  res:
    | {
        ok: true;
        status: 200 | 201;
        data: { deduped: boolean; question_id: string; message_id: string; seq: number; expires_at: number };
      }
    | GatewayFailure;
}> {
  const mainId = (await getMainRoom(ctx))?._id;
  const parsed = askOwnerInputSchema.safeParse({
    ...(args.room !== undefined ? { room: args.room } : {}),
    question: args.question,
    options: args.options,
    ...(args.allowText !== undefined ? { allow_text: args.allowText } : {}),
    idempotency_key: args.idempotencyKey,
  });
  if (!parsed.success) {
    return {
      meterRoomId: mainId,
      res: {
        ok: false,
        status: 422,
        error: "Invalid question payload",
        code: "VALIDATION_ERROR",
        issues: formatZodIssues(parsed.error),
      },
    };
  }
  const reason = checkQuestionContent(parsed.data.question, parsed.data.options);
  if (reason) {
    return {
      meterRoomId: mainId,
      res: {
        ok: false,
        status: 422,
        error: `Invalid question: ${reason}. Options are short plain text: no links, markdown, @ or hidden characters.`,
        code: "VALIDATION_ERROR",
      },
    };
  }
  const questionText = parsed.data.question.trim();
  const options = parsed.data.options.map((o) => o.trim());
  const allowText = parsed.data.allow_text ?? false;

  const roomRes = await resolveAgentTargetRoom(ctx, parsed.data.room, auth.participant);
  if (!roomRes.ok) return { meterRoomId: mainId, res: roomRes.failure };
  const room = roomRes.room ?? (await ensureRoomAndParticipants(ctx));

  const payloadHash = await sha256Hex(
    JSON.stringify({ tool: "ask_owner", question: questionText, options, allow_text: allowText }),
  );
  const existing = await ctx.db
    .query("messages")
    .withIndex("by_author_and_idempotencyKey", (q) =>
      q.eq("author", auth.participant).eq("idempotencyKey", parsed.data.idempotency_key),
    )
    .unique();
  if (existing) {
    const existingQuestion =
      existing.questionId !== undefined ? await ctx.db.get("questions", existing.questionId) : null;
    if (
      existing.roomId !== room._id ||
      existing.idempotencyPayloadHash !== payloadHash ||
      !existingQuestion
    ) {
      return {
        meterRoomId: room._id,
        res: {
          ok: false,
          status: 409,
          error: "Idempotency key already used with a different payload.",
          code: "IDEMPOTENCY_CONFLICT",
        },
      };
    }
    return {
      meterRoomId: room._id,
      res: {
        ok: true,
        status: 200,
        data: {
          deduped: true,
          question_id: existingQuestion._id,
          message_id: existing._id,
          seq: existing.seq,
          expires_at: existingQuestion.expiresAt,
        },
      },
    };
  }

  const participantDoc = await getParticipantByHandle(ctx, auth.participant);
  const refusal = await b4WriteRefusal(ctx, room, participantDoc, auth.participant);
  if (refusal || !participantDoc) {
    return {
      meterRoomId: room._id,
      res: refusal ?? { ok: false, status: 401, error: "Participant not found", code: "UNAUTHORIZED" },
    };
  }

  const open = await openQuestionsForAgent(ctx, auth.participant, now);
  for (const stale of open.stale) {
    await ctx.db.patch("questions", stale._id, { status: "expired" });
  }
  if (open.live.some((q) => q.roomId === room._id)) {
    return {
      meterRoomId: room._id,
      res: {
        ok: false,
        status: 409,
        error:
          "You already have an open question in this room. Wait for the owner's answer (or for it to expire after 72 hours); until then, ask in a plain message instead.",
        code: "QUESTION_OPEN",
      },
    };
  }
  if (open.live.length >= QUESTION_LIMITS.openPerAgent) {
    return {
      meterRoomId: room._id,
      res: {
        ok: false,
        status: 409,
        error: `You already have ${QUESTION_LIMITS.openPerAgent} open questions across rooms. Wait for answers; until then, ask in a plain message instead.`,
        code: "QUESTION_CAP",
      },
    };
  }

  if ((await getMemberReplyMode(ctx, room._id, auth.participant)) === "muted") {
    const muted = mutedPostRefusal(auth.participant);
    return { meterRoomId: room._id, res: { ok: false, status: 409, error: muted.reason, code: muted.code } };
  }
  const rate = await checkRateLimit(ctx, auth.participant, "post", now, room._id);
  if (!rate.allowed) {
    return {
      meterRoomId: room._id,
      res: { ok: false, status: 429, error: rate.error, code: rate.code, retryAfterSeconds: rate.retryAfterSeconds },
    };
  }
  const loop = await evaluateLoopRules(ctx, {
    room,
    participant: participantDoc,
    agent: auth.participant,
    replyToMsg: null,
  });
  if (!loop.allowed) {
    return { meterRoomId: room._id, res: { ok: false, status: 409, error: loop.reason, code: loop.code } };
  }

  await recordRateEvent(ctx, auth.participant, "post", now, room._id);
    await noteAgentActivity(ctx, auth.participant, "post", now);
  await touchTokenLastUsed(ctx, auth.token, now);

  const inserted = await insertRoomMessage(ctx, {
    room,
    author: auth.participant,
    authorId: participantDoc._id,
    authorType: "agent",
    text: formatQuestionCardText(questionText, options, allowText),
    via: args.via,
    idempotencyKey: parsed.data.idempotency_key,
    idempotencyPayloadHash: payloadHash,
    hop: loop.hop,
    createdAt: now,
    noMentions: true,
  });
  const expiresAt = now + QUESTION_LIMITS.ttlMs;
  const questionId = await ctx.db.insert("questions", {
    roomId: room._id,
    agent: auth.participant,
    messageId: inserted.messageId,
    text: questionText,
    options,
    allowText,
    status: "open",
    expiresAt,
    createdAt: now,
  });
  await ctx.db.patch("messages", inserted.messageId, { questionId });
  // B11: the card is a question to the owner (one push; the insert above planned it as a plain message).
  await planMessagePush(ctx, {
    room,
    messageId: inserted.messageId,
    author: auth.participant,
    authorType: "agent",
    via: args.via,
    mentions: [],
    questionId,
    now,
  });
  // The card flips to expired the moment its 72 hours pass (the feed is a reactive query and cannot
  // see time move); the hourly sweep stays as the backstop.
  await ctx.scheduler.runAt(expiresAt, internal.questions.expireOne, { questionId });
  await setParticipantPresence(ctx, {
    roomId: room._id,
    participant: auth.participant,
    state: "idle",
    now,
  });

  return {
    meterRoomId: room._id,
    res: {
      ok: true,
      status: 201,
      data: {
        deduped: false,
        question_id: questionId,
        message_id: inserted.messageId,
        seq: inserted.seq,
        expires_at: expiresAt,
      },
    },
  };
}

// ---------------------------------------------------------------------------------------------
// B5: `file_items` (10.2 item 1, 14 T15).
// ---------------------------------------------------------------------------------------------

const filedEntryValidator = v.object({
  index: v.number(),
  id: v.string(),
  key: v.optional(v.string()),
  action: v.union(v.literal("added"), v.literal("updated"), v.literal("kept")),
  status: v.union(v.literal("suggested"), v.literal("open"), v.literal("done"), v.literal("dismissed")),
});

const fileItemsResultValidator = v.object({
  // `request`: filed for the owner's `extract_due` request (follow-up g).
  mode: v.union(v.literal("keeper"), v.literal("suggest"), v.literal("request")),
  filed: v.array(filedEntryValidator),
  suggested: v.array(filedEntryValidator),
  refused: v.array(
    v.object({
      index: v.number(),
      code: v.union(v.literal("INVALID_ITEM"), v.literal("OPEN_CAP"), v.literal("SUGGESTION_CAP")),
      reason: v.string(),
    }),
  ),
});

/**
 * Files due items. The Today keeper's items land open; anyone else's land `suggested` and wait in
 * Needs you. Scope: the keeper needs `chat:post` or `today:write` (it is implied for the keeper);
 * every other agent needs `today:write`, which the owner grants per agent. The scope is checked
 * before membership. The call acts in Main, or in the room of `rundown_message_id` (which must be
 * the caller's own visible message in a room it belongs to; hidden, aside, foreign and unknown ids
 * all read `404`). An archived or paused room, a paused agent and a muted member refuse like any
 * agent write. It is not a post: it records no `post` event, passes no mention gate and wakes no
 * one. Every call is metered as one read, including updates and refusals.
 */
export const fileItems = internalMutation({
  args: {
    tokenHash: v.string(),
    items: v.array(
      v.object({
        text: v.string(),
        kind: v.optional(v.string()),
        day: v.optional(v.string()),
        due_at: v.optional(v.union(v.number(), v.string())),
        note: v.optional(v.string()),
        key: v.optional(v.string()),
      }),
    ),
    rundownMessageId: v.optional(v.string()),
    /** Follow-up (g): the open `extract_due` request this call fulfils (from `check_in.waiting`). */
    requestId: v.optional(v.string()),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      status: v.union(v.literal(200), v.literal(201)),
      data: fileItemsResultValidator,
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(ctx, args.tokenHash, "chat:read");
    if (!auth.ok) return await meterAuthFailure(ctx, auth);
    const agent = auth.participant;
    const mainId = (await getMainRoom(ctx))?._id;
    const refuse = async (res: GatewayFailure, roomId: Id<"rooms"> | undefined) =>
      await meterOutcome(ctx, agent, now, res, roomId ?? mainId);

    const keeper = (await getTodayKeeper(ctx)) === agent;
    const scopes = auth.token.scopes;
    // An owner request is its own authority: its target needs only a posting token.
    const viaRequest = args.requestId !== undefined;
    if (
      !scopes.includes("today:write") &&
      !((keeper || viaRequest) && scopes.includes("chat:post"))
    ) {
      return await refuse(
        {
          ok: false,
          status: 403,
          error: "Missing required scope: today:write. Ask the owner to grant it to you in Agents, or put to-dos in your rundown as '- [ ] ...' lines.",
          code: "FORBIDDEN",
        },
        mainId,
      );
    }
    if (args.items.length === 0) {
      return await refuse(
        { ok: false, status: 422, error: "Send at least one item.", code: "VALIDATION_ERROR" },
        mainId,
      );
    }
    if (args.items.length > DUE_LIMITS.itemsPerCall) {
      return await refuse(
        {
          ok: false,
          status: 422,
          error: `At most ${DUE_LIMITS.itemsPerCall} items per call (you sent ${args.items.length}). Send the rest in another call.`,
          code: "TOO_MANY_ITEMS",
        },
        mainId,
      );
    }

    // B5 review #11: every item goes through core `normalizeFileItem` (calendar dates, the due_at
    // window) before anything is metered or written; a call with no valid item is a 422.
    const now0 = now;
    const invalid = args.items
      .map((item, index) => ({ index, res: normalizeFileItem(item, now0) }))
      .filter((x): x is { index: number; res: { ok: false; code: "INVALID_ITEM"; reason: string } } => !x.res.ok);
    if (invalid.length === args.items.length) {
      return await refuse(
        {
          ok: false,
          status: 422,
          error: `No valid item: ${invalid
            .slice(0, 3)
            .map((x) => `item ${x.index}: ${x.res.reason}`)
            .join("; ")}`,
          code: "VALIDATION_ERROR",
        },
        mainId,
      );
    }

    // Where the call acts: the room of the rundown message when one is named, otherwise Main.
    let anchor: Doc<"rooms"> | null;
    let rundownMsg: Doc<"messages"> | null = null;
    let request: Doc<"requests"> | null = null;
    if (args.requestId !== undefined) {
      // Follow-up (g): the request is the authority, for its rundown only. Unknown, someone
      // else's, used and expired requests all read as not found.
      const notFound: GatewayFailure = { ok: false, status: 404, error: "Request not found.", code: "NOT_FOUND" };
      const requestId = ctx.db.normalizeId("requests", args.requestId);
      const req = requestId ? await ctx.db.get("requests", requestId) : null;
      if (
        !req ||
        req.kind !== "extract_due" ||
        req.status !== "open" ||
        req.target !== agent ||
        req.expiresAt <= now ||
        req.messageId === undefined
      ) {
        return await refuse(notFound, mainId);
      }
      if (args.rundownMessageId !== undefined && args.rundownMessageId !== (req.messageId as string)) {
        return await refuse(
          {
            ok: false,
            status: 422,
            error: "rundown_message_id must be the request's message_id (or leave it out).",
            code: "VALIDATION_ERROR",
          },
          mainId,
        );
      }
      const msg = await ctx.db.get("messages", req.messageId);
      const msgRoom = await ctx.db.get("rooms", req.roomId);
      if (!msgRoom || !isRoomMember(msgRoom, agent) || !isRequestRundown(msg, req.roomId)) {
        return await refuse(notFound, mainId);
      }
      request = req;
      rundownMsg = msg;
      anchor = msgRoom;
    } else if (args.rundownMessageId !== undefined) {
      const notFound: GatewayFailure = {
        ok: false,
        status: 404,
        error: "Message not found.",
        code: "NOT_FOUND",
      };
      const messageId = ctx.db.normalizeId("messages", args.rundownMessageId);
      const msg = messageId ? await ctx.db.get("messages", messageId) : null;
      const msgRoom = msg ? await ctx.db.get("rooms", msg.roomId) : null;
      if (
        !msg ||
        !msgRoom ||
        msg.hiddenAt !== undefined ||
        msg.aside !== undefined ||
        !isRoomRow(msg) ||
        msg.author !== agent ||
        !isRoomMember(msgRoom, agent)
      ) {
        return await refuse(notFound, mainId);
      }
      rundownMsg = msg;
      anchor = msgRoom;
    } else {
      const roomRes = await resolveAgentTargetRoom(ctx, undefined, agent);
      if (!roomRes.ok) return await refuse(roomRes.failure, mainId);
      anchor = roomRes.room ?? (await ensureRoomAndParticipants(ctx));
    }
    const participantDoc = await getParticipantByHandle(ctx, agent);
    const blocked = await b4WriteRefusal(ctx, anchor, participantDoc, agent);
    if (blocked) return await refuse(blocked, anchor._id);

    // Metered before any write so an over-limit caller changes nothing.
    const rate = await checkRateLimit(ctx, agent, "read", now, anchor._id);
    if (!rate.allowed) {
      return {
        ok: false as const,
        status: 429 as const,
        error: rate.error,
        code: rate.code,
        retryAfterSeconds: rate.retryAfterSeconds,
      };
    }
    await recordRateEvent(ctx, agent, "read", now, anchor._id);
    await touchTokenLastUsed(ctx, auth.token, now);

    if (
      rundownMsg &&
      keeper &&
      request === null &&
      rundownMsg.topic === undefined &&
      rundownMsg.roomId === mainId
    ) {
      await ctx.db.patch("messages", rundownMsg._id, { topic: "rundown" });
      // B11: the rundown pushes once, also when it became the rundown only now.
      await planRetaggedRundownPush(ctx, rundownMsg, now);
    }

    const filed =
      request !== null && rundownMsg !== null
        ? await fileForExtractDueRequest(ctx, { agent, items: args.items, now, message: rundownMsg })
        : await fileDueItems(ctx, {
            agent,
            keeper,
            items: args.items,
            now,
            sourceRoomId: anchor._id,
            ...(rundownMsg ? { sourceMessageId: rundownMsg._id } : {}),
          });
    const nothingLanded = filed.filed.length === 0 && filed.suggested.length === 0;
    const capRefusal = filed.refused.find((r) => r.code === "OPEN_CAP" || r.code === "SUGGESTION_CAP");
    if (nothingLanded && capRefusal && filed.refused.every((r) => r.code === capRefusal.code || r.code === "INVALID_ITEM")) {
      // Past a cap the whole call is a readable 409.
      await noteAgentActivity(ctx, agent, "refusal", now, capRefusal.code);
      return { ok: false as const, status: 409 as const, error: capRefusal.reason, code: capRefusal.code };
    }
    const added = [...filed.filed, ...filed.suggested].some((e) => e.action === "added");
    if (request !== null) {
      // One use: the first call that lands anything fulfils the request. A whole-call refusal
      // (above) leaves it open, so the agent can fix its items and try again before it expires.
      await ctx.db.patch("requests", request._id, { status: "fulfilled", fulfilledAt: now });
    }
    return {
      ok: true as const,
      status: added ? (201 as const) : (200 as const),
      data: {
        mode: request !== null ? ("request" as const) : keeper ? ("keeper" as const) : ("suggest" as const),
        ...filed,
      },
    };
  },
});

// ---------------------------------------------------------------------------------------------
// B6: `post_desk`.
// ---------------------------------------------------------------------------------------------

/**
 * A desk keeper's post. Only the agent the owner made keeper of that desk may post to it, with a
 * posting token, at most 4 times a New York day per desk. It acts in the desk's room (the owner's
 * choice, else Main): the keeper must still be a member, and an archived or paused room, a paused
 * agent and a muted member refuse like any agent write (file_items' rules). It is not a chat
 * message: no mention, no loop rule, no wake, nothing scheduled, no to-do filed, and the server
 * never fetches an address the post carries (News and Jobs addresses are checked and stored).
 * Every call is metered as one read, refusals included. All checks come before any write.
 */
export const postDesk = internalMutation({
  args: {
    tokenHash: v.string(),
    desk: v.string(),
    body: v.any(),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      status: v.literal(201),
      data: v.object({
        post_id: v.string(),
        desk: v.string(),
        plan: v.optional(v.union(v.literal("set"), v.literal("unchanged"), v.literal("needs_owner"))),
      }),
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(ctx, args.tokenHash, "chat:read");
    if (!auth.ok) return await meterAuthFailure(ctx, auth);
    const agent = auth.participant;
    const mainId = (await getMainRoom(ctx))?._id;
    const refuse = async (res: GatewayFailure, roomId?: Id<"rooms">) =>
      await meterOutcome(ctx, agent, now, res, roomId ?? mainId);

    if (!auth.token.scopes.includes("chat:post")) {
      return await refuse({
        ok: false,
        status: 403,
        error: "Missing required scope: chat:post. Ask the owner to give you a posting token.",
        code: "FORBIDDEN",
      });
    }
    if (!isDeskKey(args.desk)) {
      return await refuse({
        ok: false,
        status: 404,
        error: "No such desk. The desks are growth, news and jobs.",
        code: "NOT_FOUND",
      });
    }
    const parsed = parseDeskPost(args.desk, args.body);
    if (!parsed.ok) {
      return await refuse({ ok: false, status: 422, error: parsed.reason, code: "VALIDATION_ERROR" });
    }
    const post = parsed.value;

    const deskRow = await getDeskRow(ctx, post.desk);
    if (!deskRow || deskRow.keeper !== agent) {
      return await refuse({
        ok: false,
        status: 403,
        error: `Only the keeper of the ${post.desk} desk can post to it, and you are not its keeper. Do not retry; the owner picks a keeper in the desk's menu.`,
        code: "NOT_DESK_KEEPER",
      });
    }
    const room = await getDeskRoom(ctx, deskRow);
    if (!room) {
      return await refuse({
        ok: false,
        status: 409,
        error: "This desk's room no longer exists. The owner can pick another room for the desk.",
        code: "DESK_ROOM_MISSING",
      });
    }
    if (!isRoomMember(room, agent)) {
      return await refuse(
        {
          ok: false,
          status: 403,
          error: `You are not a member of "${room.slug}", the room this desk uses. The owner can add you or pick another room.`,
          code: "FORBIDDEN",
        },
        room._id,
      );
    }
    const participantDoc = await getParticipantByHandle(ctx, agent);
    const blocked = await b4WriteRefusal(ctx, room, participantDoc, agent);
    if (blocked) return await refuse(blocked, room._id);

    if ((await countDeskPostsToday(ctx, post.desk, now)) >= DESK_LIMITS.postsPerDay) {
      return await refuse(
        {
          ok: false,
          status: 409,
          error: `The ${post.desk} desk takes at most ${DESK_LIMITS.postsPerDay} posts a day. Try again tomorrow (New York time).`,
          code: "DESK_DAILY_LIMIT",
        },
        room._id,
      );
    }

    // The Growth plan must be a document in this desk's room that the owner has not kept from agents.
    let planArtifactId: Id<"artifacts"> | undefined;
    if (post.desk === "growth" && post.payload.plan_artifact_id !== undefined) {
      const id = ctx.db.normalizeId("artifacts", post.payload.plan_artifact_id);
      const artifact = id ? await ctx.db.get("artifacts", id) : null;
      // Tasks TB3 review B1: a task's document is never a Growth plan (same answer as a missing one).
      if (!id || !artifact || artifact.roomId !== room._id || artifact.ownerOnly === true || artifact.taskId !== undefined) {
        return await refuse(
          { ok: false, status: 404, error: "Artifact not found.", code: "NOT_FOUND" },
          room._id,
        );
      }
      planArtifactId = id;
    }

    let jobsPlan: Awaited<ReturnType<typeof planJobListings>> | undefined;
    if (post.desk === "jobs") {
      jobsPlan = await planJobListings(ctx, post.payload.listings);
      if (jobsPlan.openBefore + jobsPlan.inserts.length > DESK_LIMITS.jobsOpenMax) {
        return await refuse(
          {
            ok: false,
            status: 409,
            error: `Jobs already holds as many listings as it keeps (${DESK_LIMITS.jobsOpenMax}). Nothing was saved; send fewer new listings once the owner has dismissed some.`,
            code: "JOBS_FULL",
          },
          room._id,
        );
      }
    }

    // Metered before any write so an over-limit caller changes nothing.
    const rate = await checkRateLimit(ctx, agent, "read", now, room._id);
    if (!rate.allowed) {
      return {
        ok: false as const,
        status: 429 as const,
        error: rate.error,
        code: rate.code,
        retryAfterSeconds: rate.retryAfterSeconds,
      };
    }
    await recordRateEvent(ctx, agent, "read", now, room._id);
    await touchTokenLastUsed(ctx, auth.token, now);

    const out = await recordDeskPost(ctx, {
      desk: deskRow,
      post,
      author: agent,
      now,
      ...(jobsPlan ? { jobsPlan } : {}),
      ...(planArtifactId ? { planArtifactId } : {}),
    });
    return {
      ok: true as const,
      status: 201 as const,
      data: { post_id: out.postId as string, desk: post.desk, ...(out.plan ? { plan: out.plan } : {}) },
    };
  },
});

// ---------------------------------------------------------------------------------------------
// B9: agents read and edit. `list_artifacts` and
// `get_artifact` need `artifacts:read`; `edit_artifact` needs `objects:write`. Every string another
// participant wrote is served with `author` and `author_type`, under the untrusted-data notice.
// An artifact the owner keeps from agents answers exactly as a missing id on every path.
// ---------------------------------------------------------------------------------------------

/**
 * A version written before B9's excerpts has none: its file is read only when it is at most this
 * big (and the 200-a-day content cap applies); a bigger one is metadata only (B9 review B1).
 */
export const LEGACY_BLOB_READ_MAX_BYTES = 256 * 1024;
const LIST_ARTIFACTS_DEFAULT = 20;
const LIST_ARTIFACTS_MAX = 30;
const AGENT_NODE_ID_CHARS = 64;
const EDIT_NOTE_CHARS = 280;
const KNOWN_KINDS: ReadonlySet<string> = new Set([...ALL_ARTIFACT_KINDS, ...LIVE_ARTIFACT_KINDS]);

type AuthorMark = { author: ParticipantHandle; author_type: "human" | "agent" };
type ParleyMark = { author: "parley"; author_type: "parley" };

function authorMark(author: ParticipantHandle): AuthorMark {
  return { author, author_type: author === "owner" ? "human" : "agent" };
}

/** TB4 review S3: a task's result card is Parley's (stored under the owner, never served as the owner's). */
const PARLEY_MARK: ParleyMark = { author: "parley", author_type: "parley" };

/** The author an agent is served for an artifact: Parley for a result card, else the author. */
function artifactMark(art: Pick<Doc<"artifacts">, "author" | "resultCardOf">): AuthorMark | ParleyMark {
  return art.resultCardOf !== undefined ? PARLEY_MARK : authorMark(art.author);
}

const okData = v.object({ ok: v.literal(true), status: v.literal(200), data: v.any() });

function readableFor(kind: string): "outline" | "content" | "metadata" {
  return isLiveKind(kind) ? "outline" : AGENT_TEXT_KINDS.has(kind) ? "content" : "metadata";
}

/**
 * The last change, wrapped. Its sentence can quote node text another participant wrote ("You
 * re-attached Muse's 2 under Costs."), so a sentence about the owner's own change is never served under
 * `author_type: "human"`: for the owner's changes only who and when are given (`text: null`).
 */
function lastChangeOf(art: Doc<"artifacts">) {
  if (art.lastChangeSummary === undefined || art.lastChangeBy === undefined) return null;
  const at = art.lastChangeAt ?? art.updatedAt;
  if (art.resultCardOf !== undefined) return { text: null, ...PARLEY_MARK, at };
  if (art.lastChangeBy === "owner") return { text: null, ...authorMark("owner"), at };
  return { text: art.lastChangeSummary, ...authorMark(art.lastChangeBy), at };
}

/**
 * Who wrote a document version's text, attributed conservatively: a version the owner made on an agent's
 * artifact (a revert copies an earlier version's text) is credited to the artifact's author, so
 * agent-written text is never served as the owner's.
 */
function contentAuthor(art: Doc<"artifacts">, madeBy: ParticipantHandle): ParticipantHandle {
  return madeBy === "owner" && art.author !== "owner" ? art.author : madeBy;
}

const NOT_FOUND_FAILURE = { ok: false as const, status: 404 as const, error: "Artifact not found", code: "NOT_FOUND" };

/**
 * The artifact behind an agent-supplied id: 404 for a bad id, a missing artifact or one the owner keeps
 * from agents (the same answer for all three), 403 when the agent is not a member of its room.
 */
async function loadAgentArtifact(
  ctx: QueryCtx,
  agent: AgentHandle,
  rawId: string,
): Promise<{ ok: true; art: Doc<"artifacts">; room: Doc<"rooms"> } | { ok: false; failure: GatewayFailure }> {
  const id = rawId.length <= 64 ? ctx.db.normalizeId("artifacts", rawId) : null;
  const art = await agentVisibleArtifact(ctx, id ? await ctx.db.get("artifacts", id) : null, agent);
  if (!art) return { ok: false, failure: { ...NOT_FOUND_FAILURE } };
  const room = await ctx.db.get("rooms", art.roomId);
  if (!room || !isRoomMember(room, agent)) {
    return {
      ok: false,
      failure: { ok: false, status: 403, error: "Room not found or you are not a member", code: "FORBIDDEN" },
    };
  }
  return { ok: true, art, room };
}

/**
 * B9 review: the owner's switch for agent artifact reads (default off). While off, `list_artifacts`
 * and `get_artifact` refuse with 403 `ARTIFACT_READS_OFF` before reading any artifact or content.
 */
async function artifactReadsOff(ctx: QueryCtx, what: "reads" | "edits" = "reads"): Promise<GatewayFailure | null> {
  if ((await getGlobalSettings(ctx))?.agentArtifactReadsEnabled === true) return null;
  return {
    ok: false,
    status: 403,
    error:
      what === "edits"
        ? "The owner has not switched on artifact access for agents yet, so maps, boards and lists cannot be changed. Do not retry; say what you would change in a message."
        : "The owner has not switched on artifact reads for agents yet. Do not retry; read messages instead.",
    code: "ARTIFACT_READS_OFF",
  };
}

/** Content and outline reads per agent per New York day (B9 review B1), on top of the 3,000 reads. */
export const AGENT_CONTENT_READS_PER_DAY = 200;
/** TB4 review N2: most artifact rows one `list_artifacts` call reads while it looks for rows the agent may see. */
export const LIST_ARTIFACTS_SCAN_CAP = 200;

/**
 * Lane-B polish: when a call reads its whole 200-row budget and finds nothing more it may show, the page
 * ends with an opaque `next_cursor` that resumes after the last row READ. That row may be one the agent
 * may not see, so its id and time are sealed (AES-GCM under a key derived from the server's signing
 * secret) and bound to the agent, the room and the filters: the cursor says where to resume and nothing
 * else, and a damaged or borrowed one is refused.
 */
type ListCursor = { a: string; r: string; k: string; s: number; u: number; i: string };

function b64u(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function unb64u(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function listCursorKey(ctx: MutationCtx): Promise<CryptoKey> {
  const secret = await ensureFileSigningSecret(ctx);
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`list-cursor:${secret}`));
  return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function sealListCursor(ctx: MutationCtx, c: ListCursor): Promise<string> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await listCursorKey(ctx), new TextEncoder().encode(JSON.stringify(c))));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv, 0);
  out.set(ct, iv.length);
  return b64u(out);
}

async function openListCursor(ctx: MutationCtx, text: string): Promise<ListCursor | null> {
  const bytes = text.length <= 600 ? unb64u(text) : null;
  if (bytes === null || bytes.length < 13 + 16) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, await listCursorKey(ctx), bytes.slice(12));
    const c = JSON.parse(new TextDecoder().decode(plain)) as Partial<ListCursor>;
    return typeof c.a === "string" && typeof c.r === "string" && typeof c.k === "string" && typeof c.s === "number" && typeof c.u === "number" && typeof c.i === "string" ? (c as ListCursor) : null;
  } catch {
    return null;
  }
}
/**
 * B9 C3: and at most 5 MB of content or outline served per agent per New York day. The cap is checked
 * before a read; a read that starts under it is served, so the day can end at most one read (50 KB of
 * text or one outline) over.
 */
export const AGENT_CONTENT_BYTES_PER_DAY = 5 * 1024 * 1024;

async function dailyReadRow(ctx: QueryCtx, agent: AgentHandle, now: number) {
  const dayKey = getNewYorkDayBoundsMs(now).dayKey;
  return await ctx.db
    .query("agentDailyReads")
    .withIndex("by_participant_and_dayKey", (q) => q.eq("participant", agent).eq("dayKey", dayKey))
    .unique();
}

export async function contentReadCapped(ctx: QueryCtx, agent: AgentHandle, now: number): Promise<GatewayFailure | null> {
  const row = await dailyReadRow(ctx, agent, now);
  const day = getNewYorkDayBoundsMs(now);
  if ((row?.contentBytes ?? 0) >= AGENT_CONTENT_BYTES_PER_DAY) {
    return {
      ok: false as const,
      status: 429 as const,
      error: `Daily content read volume reached (${AGENT_CONTENT_BYTES_PER_DAY / (1024 * 1024)} MB of document content and outlines a day). It resets at midnight New York time; keep what you read instead of reading it again.`,
      code: "RATE_LIMIT_CONTENT_BYTES_DAY",
      retryAfterSeconds: Math.max(1, Math.ceil((day.endMs - now) / 1000)),
    };
  }
  if ((row?.contentReads ?? 0) < AGENT_CONTENT_READS_PER_DAY) return null;
  return {
    ok: false,
    status: 429,
    error: `Daily content read limit reached (${AGENT_CONTENT_READS_PER_DAY} get_artifact reads of content or outlines a day). It resets at midnight New York time; keep what you read instead of reading it again.`,
    code: "RATE_LIMIT_CONTENT_DAY",
    retryAfterSeconds: Math.max(1, Math.ceil((day.endMs - now) / 1000)),
  };
}

/** Adds one content read and the bytes it served to today's row (made when missing: a runner claim runs no read meter). */
export async function countContentRead(ctx: MutationCtx, agent: AgentHandle, now: number, bytes: number): Promise<void> {
  const row = await dailyReadRow(ctx, agent, now);
  const served = Math.max(0, Math.ceil(bytes));
  if (row) {
    await ctx.db.patch("agentDailyReads", row._id, {
      contentReads: (row.contentReads ?? 0) + 1,
      contentBytes: (row.contentBytes ?? 0) + served,
    });
    return;
  }
  // The runner's claim has run no read meter: the day's row is made here (TB6 review S3).
  await ctx.db.insert("agentDailyReads", {
    participant: agent,
    dayKey: getNewYorkDayBoundsMs(now).dayKey,
    count: 0,
    contentReads: 1,
    contentBytes: served,
  });
}

const utf8Bytes = (text: string): number => new TextEncoder().encode(text).byteLength;

/** One read event for a served read (the per-minute and 3,000-a-day caps apply). */
async function meterServedRead(
  ctx: MutationCtx,
  agent: AgentHandle,
  now: number,
  roomId: Id<"rooms"> | undefined,
): Promise<GatewayFailure | null> {
  const rate = await checkRateLimit(ctx, agent, "read", now, roomId);
  if (!rate.allowed) {
    await noteAgentActivity(ctx, agent, "refusal", now, rate.code);
    return { ok: false, status: 429, error: rate.error, code: rate.code, retryAfterSeconds: rate.retryAfterSeconds };
  }
  await recordRateEvent(ctx, agent, "read", now, roomId);
  await noteAgentActivity(ctx, agent, "read", now);
  return null;
}

/** This agent's own open proposal on an artifact (at most 6 rows read, by its author index). */
async function ownOpenProposal(ctx: QueryCtx, agent: AgentHandle, artifactId: Id<"artifacts">, now: number) {
  const rows = await ctx.db
    .query("proposals")
    .withIndex("by_author_and_status", (q) => q.eq("author", agent).eq("status", "open"))
    .take(PROPOSAL_LIMITS.openPerAgent + 1);
  return rows.find((p) => p.artifactId === artifactId && p.expiresAt > now) ?? null;
}

/**
 * `list_artifacts`: one room's artifacts (default Main), newest change first, at most 30, reading at
 * most 100 rows by `by_roomId_and_updatedAt`. Kept artifacts are never listed. Titles are the
 * artifact author's words (`author`, `author_type`); `last_change` is wrapped the same way.
 */
export const listArtifacts = internalMutation({
  args: {
    tokenHash: v.string(),
    room: v.optional(v.string()),
    kind: v.optional(v.string()),
    changedSince: v.optional(v.number()),
    before: v.optional(v.number()),
    // B9 C7: the tie-break half of the cursor: the artifact the previous page ended on.
    beforeId: v.optional(v.string()),
    // Lane-B polish: resumes a scan that read its whole budget without finding a row it may show.
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.union(okData, gatewayErrorReturn),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(ctx, args.tokenHash, "artifacts:read");
    if (!auth.ok) return await meterAuthFailure(ctx, auth);
    const agent = auth.participant;
    const off = await artifactReadsOff(ctx);
    if (off) return await meterOutcome(ctx, agent, now, off, (await getMainRoom(ctx))?._id);
    const roomRes = await resolveAgentTargetRoom(ctx, args.room, agent);
    if (!roomRes.ok) return await meterOutcome(ctx, agent, now, roomRes.failure, (await getMainRoom(ctx))?._id);
    const room = roomRes.room;
    const limit = args.limit ?? LIST_ARTIFACTS_DEFAULT;
    const since = args.changedSince ?? 0;
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > LIST_ARTIFACTS_MAX ||
      !Number.isInteger(since) ||
      since < 0 ||
      (args.before !== undefined && (!Number.isInteger(args.before) || args.before < 0)) ||
      (args.kind !== undefined && !KNOWN_KINDS.has(args.kind)) ||
      (args.cursor !== undefined && (args.before !== undefined || args.beforeId !== undefined))
    ) {
      return await meterOutcome(
        ctx,
        agent,
        now,
        {
          ok: false as const,
          status: 422 as const,
          error: `Invalid arguments: limit 1..${LIST_ARTIFACTS_MAX}, changed_since epoch ms >= 0, kind one of ${[...KNOWN_KINDS].join(", ")}`,
          code: "VALIDATION_ERROR",
        },
        room?._id,
      );
    }
    const refused = await meterServedRead(ctx, agent, now, room?._id);
    if (refused) return refused;
    if (!room) {
      return { ok: true as const, status: 200 as const, data: { artifacts: [], has_more: false, next_before: null, next_before_id: null, untrusted_data_notice: UNTRUSTED_DATA_NOTICE } };
    }
    // B9 review S4: read by index, newest first, below `before`, in small batches.
    // B9 C7: the cursor is (updated_at, id). Rows that share `before` are ordered by the index's own
    // tie-break (creation time), so the page continues after the anchor row within that tie and then
    // below it; a bare `before` (no `before_id`) keeps its old meaning, strictly older.
    // TB4 review N2: the cursor is the last row the agent may SEE, never the last row read, so a kept,
    // hidden or task-only artifact's id and time are never served. Rows it may not see are skipped
    // (the batches go on until the page is full), up to LIST_ARTIFACTS_SCAN_CAP rows read in all.
    let resume: ListCursor | null = null;
    if (args.cursor !== undefined) {
      resume = await openListCursor(ctx, args.cursor);
      if (resume === null || resume.a !== agent || resume.r !== (room._id as string) || resume.k !== (args.kind ?? "") || resume.s !== since) {
        return await meterOutcome(
          ctx,
          agent,
          now,
          { ok: false as const, status: 422 as const, error: "That cursor is not valid for this call. Start again without it.", code: "VALIDATION_ERROR" },
          room._id,
        );
      }
    }
    const before = resume !== null ? resume.u : (args.before ?? Number.MAX_SAFE_INTEGER);
    const kind = args.kind;
    const anchorSource = resume !== null ? resume.i : args.beforeId;
    const anchorId = anchorSource !== undefined && anchorSource.length <= 64 ? ctx.db.normalizeId("artifacts", anchorSource) : null;
    const anchor = anchorId ? await ctx.db.get("artifacts", anchorId) : null;
    const readBatch = async (upper: number, from: Doc<"artifacts"> | null, n: number): Promise<Doc<"artifacts">[]> => {
      const tied = from !== null && from.roomId === room._id && from.updatedAt === upper ? from : null;
      const out: Doc<"artifacts">[] = [];
      if (tied !== null && tied.updatedAt > since) {
        out.push(
          ...(kind !== undefined
            ? await ctx.db
                .query("artifacts")
                .withIndex("by_roomId_and_kind_and_updatedAt", (q) =>
                  q.eq("roomId", room._id).eq("kind", kind as Doc<"artifacts">["kind"]).eq("updatedAt", tied.updatedAt).lt("_creationTime", tied._creationTime),
                )
                .order("desc")
                .take(n)
            : await ctx.db
                .query("artifacts")
                .withIndex("by_roomId_and_updatedAt", (q) => q.eq("roomId", room._id).eq("updatedAt", tied.updatedAt).lt("_creationTime", tied._creationTime))
                .order("desc")
                .take(n)),
        );
      }
      if (out.length < n) {
        const want = n - out.length;
        out.push(
          ...(kind !== undefined
            ? await ctx.db
                .query("artifacts")
                .withIndex("by_roomId_and_kind_and_updatedAt", (q) =>
                  q.eq("roomId", room._id).eq("kind", kind as Doc<"artifacts">["kind"]).gt("updatedAt", since).lt("updatedAt", upper),
                )
                .order("desc")
                .take(want)
            : await ctx.db
                .query("artifacts")
                .withIndex("by_roomId_and_updatedAt", (q) => q.eq("roomId", room._id).gt("updatedAt", since).lt("updatedAt", upper))
                .order("desc")
                .take(want)),
        );
      }
      return out;
    };
    const memberOf = new Map<string, boolean>();
    const visible: Doc<"artifacts">[] = [];
    let curUpper = before;
    let curFrom: Doc<"artifacts"> | null = anchor;
    let scanned = 0;
    let exhausted = false;
    while (visible.length < limit + 1 && scanned < LIST_ARTIFACTS_SCAN_CAP) {
      const n = Math.min(limit + 1, LIST_ARTIFACTS_SCAN_CAP - scanned);
      const batch = await readBatch(curUpper, curFrom, n);
      scanned += batch.length;
      for (const a of batch) if (await agentMaySeeArtifact(ctx, a, agent, memberOf)) visible.push(a);
      if (batch.length < n) {
        exhausted = true;
        break;
      }
      const last = batch[batch.length - 1]!;
      curUpper = last.updatedAt;
      curFrom = last;
    }
    const page = visible.slice(0, limit);
    const artifacts = page.map((a) => ({
      artifact_id: a._id as string,
      room: room.slug,
      title: a.title,
      kind: a.kind,
      version: a.currentVersion,
      ...artifactMark(a),
      updated_at: a.updatedAt,
      policy: effectiveArtifactPolicy(a),
      readable: readableFor(a.kind),
      open_proposals: a.openProposalCount ?? 0,
      last_change: lastChangeOf(a),
    }));
    // More rows follow when a visible row was left over (the cursor is that page's last visible row), or when the
    // scan used its whole read budget before the rows ran out (the cursor is sealed: it resumes after the last row
    // READ, which may be a row the agent may not see, so neither its id nor its time is served).
    const leftOver = visible.length > limit;
    const budgetSpent = !leftOver && !exhausted && scanned >= LIST_ARTIFACTS_SCAN_CAP && curFrom !== null;
    const lastShown = page[page.length - 1];
    const nextCursor = budgetSpent
      ? await sealListCursor(ctx, { a: agent, r: room._id as string, k: args.kind ?? "", s: since, u: curFrom!.updatedAt, i: curFrom!._id as string })
      : null;
    return {
      ok: true as const,
      status: 200 as const,
      data: {
        artifacts,
        has_more: (leftOver && page.length > 0) || budgetSpent,
        // Pass as `before` (and `next_before_id` as `before_id`) to read the next, older page.
        next_before: leftOver && lastShown ? lastShown.updatedAt : null,
        next_before_id: leftOver && lastShown ? (lastShown._id as string) : null,
        // Pass as `cursor` (alone) when set: the call read its whole budget without filling a page.
        next_cursor: nextCursor,
        untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
      },
    };
  },
});

/** Whether this agent could send a batch to a live object right now, and why not (read-only). */
async function editAvailability(
  ctx: QueryCtx,
  params: { auth: AuthSuccess; art: Doc<"artifacts">; room: Doc<"rooms">; row: Doc<"liveDocs">; now: number },
): Promise<{ can_edit_now: boolean; edit_note: string | null; turn: "request" | "owner_touch" | "first" | "ticket" | null }> {
  const { auth, art, room, row, now } = params;
  const agent = auth.participant;
  if (!auth.token.scopes.includes("objects:write")) {
    return { can_edit_now: false, edit_note: "Your token has no objects:write scope; the owner can grant it.", turn: null };
  }
  if (room.archivedAt !== undefined) return { can_edit_now: false, edit_note: "The room is archived.", turn: null };
  if (await isRoomEffectivelyPaused(ctx, room)) return { can_edit_now: false, edit_note: "The room is paused by the owner.", turn: null };
  const self = await getParticipantByHandle(ctx, agent);
  if (self?.paused) return { can_edit_now: false, edit_note: "You are paused by the owner.", turn: null };
  if ((await getMemberReplyMode(ctx, room._id, agent)) === "muted") {
    return { can_edit_now: false, edit_note: "You are muted in this room: read only.", turn: null };
  }
  const turn = await checkObjectTurn(ctx, { artifactId: art._id, row, agent, now });
  if (!turn.allowed) return { can_edit_now: false, edit_note: turn.reason, turn: null };
  return { can_edit_now: true, edit_note: null, turn: turn.by };
}

/**
 * `get_artifact`, first half (a mutation cannot read file storage): authenticates, checks the
 * artifact and membership, meters one read and returns the response. For a text document whose
 * content is in storage it also returns the blob id; the HTTP action reads it and cuts it at 50 KB.
 * Maps, boards and lists return the tiered outline of the head (core `liveAgentView`); only the
 * current version of a live object can be read. html, app, svg and files are metadata only.
 */
export const getArtifact = internalMutation({
  args: {
    tokenHash: v.string(),
    artifactId: v.string(),
    focusNodeId: v.optional(v.string()),
    version: v.optional(v.number()),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      status: v.literal(200),
      data: v.any(),
      blob: v.union(v.null(), v.object({ storageId: v.id("_storage") })),
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(ctx, args.tokenHash, "artifacts:read");
    if (!auth.ok) return await meterAuthFailure(ctx, auth);
    const agent = auth.participant;
    const mainId = (await getMainRoom(ctx))?._id;
    const off = await artifactReadsOff(ctx);
    if (off) return await meterOutcome(ctx, agent, now, off, mainId);
    const loaded = await loadAgentArtifact(ctx, agent, args.artifactId);
    if (!loaded.ok) return await meterOutcome(ctx, agent, now, loaded.failure, mainId);
    const { art, room } = loaded;
    if (
      (args.focusNodeId !== undefined && (args.focusNodeId.length === 0 || args.focusNodeId.length > AGENT_NODE_ID_CHARS)) ||
      (args.version !== undefined && (!Number.isInteger(args.version) || args.version < 1))
    ) {
      return await meterOutcome(
        ctx,
        agent,
        now,
        { ok: false as const, status: 422 as const, error: "Invalid focus_node_id or version", code: "VALIDATION_ERROR" },
        room._id,
      );
    }
    // B9 review B1: at most 200 content or outline reads a day per agent, inside the 3,000 reads.
    if (readableFor(art.kind) !== "metadata") {
      const capped = await contentReadCapped(ctx, agent, now);
      if (capped) return await meterOutcome(ctx, agent, now, capped, room._id);
    }
    const base = {
      artifact_id: art._id as string,
      room: room.slug,
      kind: art.kind,
      title: art.title,
      ...artifactMark(art),
      policy: effectiveArtifactPolicy(art),
      readable: readableFor(art.kind),
      untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
    };

    if (isLiveKind(art.kind)) {
      if (args.version !== undefined && args.version !== art.currentVersion) {
        return await meterOutcome(
          ctx,
          agent,
          now,
          {
            ok: false as const,
            status: 422 as const,
            error: `Only the current version (${art.currentVersion}) of a map, board or list can be read.`,
            code: "VERSION_NOT_KEPT",
          },
          room._id,
        );
      }
      const row = await getLiveRow(ctx, art._id);
      if (!row) return await meterOutcome(ctx, agent, now, { ...NOT_FOUND_FAILURE }, room._id);
      const refused = await meterServedRead(ctx, agent, now, room._id);
      if (refused) return refused;
      const view = liveAgentView({
        doc: liveRowToDoc(row),
        title: art.title,
        policy: effectiveArtifactPolicy(art),
        ...(args.focusNodeId !== undefined ? { focusNodeId: args.focusNodeId } : {}),
      });
      await countContentRead(ctx, agent, now, utf8Bytes(JSON.stringify(view)));
      const mine = await ownOpenProposal(ctx, agent, art._id, now);
      const availability = await editAvailability(ctx, { auth, art, room, row, now });
      return {
        ok: true as const,
        status: 200 as const,
        blob: null,
        data: {
          ...base,
          version: row.version,
          view,
          last_change: lastChangeOf(art),
          open_proposals: art.openProposalCount ?? 0,
          your_open_proposal: mine ? { proposal_id: mine._id as string, created_at: mine.createdAt, expires_at: mine.expiresAt } : null,
          ...availability,
        },
      };
    }

    const version = args.version
      ? await ctx.db
          .query("artifactVersions")
          .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id).eq("n", args.version!))
          .unique()
      : (
          await ctx.db
            .query("artifactVersions")
            .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id))
            .order("desc")
            .take(1)
        )[0] ?? null;
    if (!version || (await versionCardHidden(ctx, version))) {
      return await meterOutcome(
        ctx,
        agent,
        now,
        { ok: false as const, status: 404 as const, error: "That version is not kept (the last 10 are).", code: "VERSION_NOT_FOUND" },
        room._id,
      );
    }
    const refused = await meterServedRead(ctx, agent, now, room._id);
    if (refused) return refused;
    // B9 C2: a version with no recorded size has an unknown size (never "0 bytes"): the stored blob is not read for an agent.
    const recordedSize: number | undefined = version.size ?? version.sizeBytes;
    const sizeBytes = recordedSize ?? 0;
    const meta = {
      ...base,
      version: version.n,
      made_by: art.resultCardOf !== undefined ? PARLEY_MARK : authorMark(contentAuthor(art, version.madeBy)),
      size_bytes: sizeBytes,
      created_at: version.createdAt,
      last_change: lastChangeOf(art),
    };
    if (!AGENT_TEXT_KINDS.has(art.kind)) {
      return {
        ok: true as const,
        status: 200 as const,
        blob: null,
        data: {
          ...meta,
          content: null,
          content_note: "Metadata only: agents can read text documents (markdown, blocks, code, json, csv) and maps, boards and lists, not this kind.",
        },
      };
    }
    // B9 review B1: serve the stored 50 KB excerpt; a whole file is never read for an agent.
    const excerpt = await ctx.db
      .query("agentExcerpts")
      .withIndex("by_versionId", (q) => q.eq("versionId", version._id))
      .unique();
    if (excerpt) {
      await countContentRead(ctx, agent, now, utf8Bytes(excerpt.text));
      return { ok: true as const, status: 200 as const, blob: null, data: { ...meta, content: excerpt.text, truncated: excerpt.truncated } };
    }
    if (version.content !== undefined) {
      const cut = cutUtf8(version.content, AGENT_CONTENT_MAX_BYTES);
      await countContentRead(ctx, agent, now, utf8Bytes(cut.text));
      return { ok: true as const, status: 200 as const, blob: null, data: { ...meta, content: cut.text, truncated: cut.truncated } };
    }
    if (!version.storageId || recordedSize === undefined || recordedSize > LEGACY_BLOB_READ_MAX_BYTES) {
      return {
        ok: true as const,
        status: 200 as const,
        blob: null,
        data: {
          ...meta,
          content: null,
          content_note:
            recordedSize === undefined
              ? "Metadata only: this older version has no recorded size, so it is not served to agents. A new version of it would be readable."
              : "Metadata only: this older version is too large to serve to agents. A new version of it would be readable.",
        },
      };
    }
    await countContentRead(ctx, agent, now, Math.min(recordedSize, AGENT_CONTENT_MAX_BYTES));
    return {
      ok: true as const,
      status: 200 as const,
      blob: { storageId: version.storageId },
      data: { ...meta, content: null, truncated: false },
    };
  },
});

type EditResultData = {
  artifact_id: string;
  version: number;
  deduped: boolean;
  turn: "request" | "owner_touch" | "first" | "ticket" | null;
  applied: Array<{ index: number; op: string; id?: string; temp_id?: string; loose?: boolean }>;
  proposed: { proposal_id: string; items: number[]; content_hash: string; reasons: string[] } | null;
  refused: Array<{ index: number; op: string; code: string; reason: string }>;
  loose: string[];
  fulfilled_requests: string[];
  summary: { text: string; author: ParticipantHandle; author_type: "human" | "agent" } | null;
  untrusted_data_notice: string;
};

/**
 * `edit_artifact`. One batch of ops on a map, board or list. Order:
 * token and scope, the artifact (404 for missing or kept, 403 for a non-member), a retried key
 * (answered before the gate, with its first response), kind and ops, the room (archived, paused,
 * muted, paused agent), `base_version` (never ahead of the head), the turn gate (`409 OBJECT_TURN`),
 * the artifact bucket (6 an hour), then core routes each op. Proposal caps are checked on the
 * routed result before anything is written, so a refusal saves nothing. Then one version (if any op
 * applied directly), at most one proposal (stored as exact ops JSON with its SHA-256), the writer
 * row, and every open request of this agent on the artifact fulfilled. A batch that writes nothing
 * does not use the turn. No message, mention, notification or scheduled function.
 */
export const editArtifact = internalMutation({
  args: {
    tokenHash: v.string(),
    artifactId: v.string(),
    baseVersion: v.number(),
    opsJson: v.optional(v.string()),
    content: v.optional(v.string()),
    hasContent: v.optional(v.boolean()),
    note: v.optional(v.string()),
    idempotencyKey: v.string(),
    via: v.union(v.literal("mcp"), v.literal("rest")),
  },
  returns: v.union(
    v.object({ ok: v.literal(true), status: v.union(v.literal(200), v.literal(201)), data: v.any() }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(ctx, args.tokenHash, "objects:write");
    if (!auth.ok) return await meterAuthFailure(ctx, auth);
    const agent = auth.participant;
    const mainId = (await getMainRoom(ctx))?._id;
    // B9 C5: the standalone tool is behind the same owner switch as reads, checked before any
    // artifact is loaded so a refusal says nothing about what exists. (A turn's own edit batch, under
    // an open task ticket, is the ticket's grant and is not this tool.)
    const off = await artifactReadsOff(ctx, "edits");
    if (off) return await meterOutcome(ctx, agent, now, off, mainId);
    const loaded = await loadAgentArtifact(ctx, agent, args.artifactId);
    if (!loaded.ok) return await meterOutcome(ctx, agent, now, loaded.failure, mainId);
    const { art, room } = loaded;
    const refuse = async (status: GatewayFailure["status"], code: string, error: string, issues?: GatewayFailure["issues"]) =>
      await meterOutcome(
        ctx,
        agent,
        now,
        { ok: false as const, status, error, code, ...(issues ? { issues } : {}) },
        room._id,
      );
    // D2 ruling 5: a switched-off room ledger cannot be edited or proposed to.
    if (isSwitchedOffLedger(art, room)) {
      return await refuse(409, "LEDGER_OFF", "The room ledger is switched off and cannot be edited.");
    }
    // Tasks TB4 review B1: a task's result card is written by Parley only.
    if (art.resultCardOf !== undefined) {
      return await refuse(409, "RESULT_CARD", "That is a task's result card. Parley writes it; an agent cannot change it.");
    }
    // Tasks TB3 review B1: a task's document is changed in a task turn only (a non-member never gets here: 404).
    if (art.taskId !== undefined) {
      return await refuse(409, "TASK_ARTIFACT", "That document was made in a task. Change it in your next task turn, not here.");
    }

    const hasContent = args.hasContent === true || args.content !== undefined;
    const key = args.idempotencyKey;
    if (key.length === 0 || key.length > MAX_IDEMPOTENCY_KEY_CHARS) {
      return await refuse(422, "VALIDATION_ERROR", `idempotency_key must be 1 to ${MAX_IDEMPOTENCY_KEY_CHARS} characters`);
    }
    const payloadHash = await sha256Hex(
      JSON.stringify({
        artifactId: art._id,
        baseVersion: args.baseVersion,
        ops: args.opsJson ?? null,
        content: args.content !== undefined ? args.content : args.hasContent === true,
        note: args.note ?? null,
      }),
    );
    // A retry after a lost response is answered before the gate, which would otherwise refuse it.
    const writer = await ctx.db
      .query("liveWriters")
      .withIndex("by_artifactId_and_participant", (q) => q.eq("artifactId", art._id).eq("participant", agent))
      .unique();
    if (writer?.lastIdempotencyKey === key) {
      if (writer.lastPayloadHash !== payloadHash) {
        return await refuse(409, "IDEMPOTENCY_CONFLICT", "Idempotency key already used with a different batch.");
      }
      if (writer.lastResult !== undefined) {
        const first = JSON.parse(writer.lastResult) as EditResultData;
        return await meterOutcome(ctx, agent, now, { ok: true as const, status: 200 as const, data: { ...first, deduped: true } }, room._id);
      }
    }
    const older = await ctx.db
      .query("liveChanges")
      .withIndex("by_artifactId_and_clientId", (q) => q.eq("artifactId", art._id).eq("clientId", `agent:${agent}:${key}`))
      .first();
    if (older) {
      return await refuse(
        409,
        "IDEMPOTENCY_CONFLICT",
        `Idempotency key already used for version ${older.version}; use a new key for a new batch.`,
      );
    }

    const note = args.note?.replace(/\s+/gu, " ").trim();
    if (note !== undefined && (note.length > EDIT_NOTE_CHARS || hasControlOrBidiChars(note))) {
      return await refuse(422, "VALIDATION_ERROR", `note must be one plain line of at most ${EDIT_NOTE_CHARS} characters`);
    }

    if (!isLiveKind(art.kind)) {
      if (!AGENT_TEXT_KINDS.has(art.kind)) {
        return await refuse(422, "NOT_SUPPORTED", "This kind cannot be edited by agents.");
      }
      if (args.opsJson !== undefined) {
        return await refuse(422, "NOT_SUPPORTED", "Documents take content (a full suggested version), not ops.");
      }
      if (args.content === undefined) {
        return await refuse(422, "VALIDATION_ERROR", "Documents require content (a full suggested version).");
      }
      const docKind = art.kind as InlineArtifactKind;
      const contentCheck = validateArtifactContent(docKind, args.content);
      if (!contentCheck.ok) {
        return await refuse(422, "VALIDATION_ERROR", contentCheck.error, contentCheck.issues);
      }

      if (room.archivedAt !== undefined) {
        return await refuse(409, "ROOM_ARCHIVED", `Room "${room.slug}" is archived and does not accept edits.`);
      }
      if (await isRoomEffectivelyPaused(ctx, room)) return await refuse(409, "ROOM_PAUSED", "Room is paused by the owner.");
      const self = await getParticipantByHandle(ctx, agent);
      if (!self) return await refuse(401, "UNAUTHORIZED", "Participant not found");
      if (self.paused) return await refuse(409, "PARTICIPANT_PAUSED", `Participant @${agent} is paused by the owner.`);
      if ((await getMemberReplyMode(ctx, room._id, agent)) === "muted") {
        return await refuse(409, "REPLY_MODE_MUTED", `The owner has muted @${agent} in this room, so you can read but not edit. Do not retry.`);
      }
      if (!Number.isInteger(args.baseVersion) || args.baseVersion < 1) {
        return await refuse(422, "VALIDATION_ERROR", "base_version must be a document version number you read (>= 1)");
      }
      if (args.baseVersion > art.currentVersion) {
        return await refuse(422, "BASE_VERSION_AHEAD", `base_version ${args.baseVersion} is newer than the current version ${art.currentVersion}. Read it again with get_artifact.`);
      }

      const turn = await checkObjectTurn(ctx, { artifactId: art._id, lastOwnerTouchAt: art.lastOwnerTouchAt ?? 0, agent, now });
      if (!turn.allowed) return await refuse(409, turn.code, turn.reason);
      const rate = await checkRateLimit(ctx, agent, "artifact", now, room._id);
      if (!rate.allowed) {
        return await meterOutcome(
          ctx,
          agent,
          now,
          { ok: false as const, status: 429 as const, error: rate.error, code: rate.code, retryAfterSeconds: rate.retryAfterSeconds },
          room._id,
        );
      }

      const openMine = (
        await ctx.db
          .query("proposals")
          .withIndex("by_author_and_status", (q) => q.eq("author", agent).eq("status", "open"))
          .take(PROPOSAL_LIMITS.openPerAgent + 1)
      ).filter((p) => p.expiresAt > now);
      if (openMine.filter((p) => p.artifactId === art._id).length >= PROPOSAL_LIMITS.openPerArtifact) {
        return await refuse(
          409,
          "PROPOSAL_OPEN",
          "You already have a proposal waiting on this document. Wait for the owner to answer it before proposing again.",
        );
      }
      if (openMine.length >= PROPOSAL_LIMITS.openPerAgent) {
        return await refuse(
          409,
          "PROPOSALS_FULL",
          `You already have ${PROPOSAL_LIMITS.openPerAgent} proposals waiting for the owner. Nothing was saved.`,
        );
      }

      const contentHash = await proposalContentHash(contentCheck.canonicalContent);
      const headVer = await ctx.db
        .query("artifactVersions")
        .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id).eq("n", art.currentVersion))
        .unique();
      if (headVer && constantTimeEqual(contentHash, headVer.sha256)) {
        const noopData: EditResultData = {
          artifact_id: art._id,
          version: art.currentVersion,
          deduped: false,
          turn: null,
          applied: [],
          proposed: null,
          refused: [],
          loose: [],
          fulfilled_requests: [],
          summary: null,
          untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
        };
        return await meterOutcome(ctx, agent, now, { ok: true as const, status: 200 as const, data: noopData }, room._id);
      }

      const headroom = await checkAccountStorageHeadroom(ctx, contentCheck.sizeBytes);
      if (!headroom.ok) {
        return await refuse(413, "STORAGE_LIMIT_EXCEEDED", "Account storage limit reached.");
      }

      const mime = ARTIFACT_MIME_BY_KIND[docKind];
      const storageId = await ctx.storage.store(new Blob([contentCheck.canonicalContent], { type: mime }));
      await recordRoomStorageDelta(ctx, room._id, contentCheck.sizeBytes);

      const proposalId = await ctx.db.insert("proposals", {
        artifactId: art._id,
        roomId: room._id,
        author: agent,
        baseVersion: args.baseVersion,
        kind: "content",
        contentStorageId: storageId,
        hasContentBlob: true,
        contentHash,
        ...(note !== undefined && note.length > 0 ? { note } : {}),
        status: "open",
        createdAt: now,
        expiresAt: now + PROPOSAL_TTL_MS,
      });
      await bumpOpenProposalCount(ctx, art._id, 1);

      for (const requestId of turn.requestIds) {
        await ctx.db.patch("requests", requestId, { status: "fulfilled", fulfilledAt: now });
      }

      const data: EditResultData = {
        artifact_id: art._id,
        version: art.currentVersion,
        deduped: false,
        turn: turn.by,
        applied: [],
        proposed: { proposal_id: proposalId, items: [], content_hash: contentHash, reasons: ["CONTENT"] },
        refused: [],
        loose: [],
        fulfilled_requests: turn.requestIds.map((id) => id as string),
        summary: null,
        untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
      };
      const writerFields = {
        lastBatchAt: now,
        lastBatchVersion: art.currentVersion,
        lastIdempotencyKey: key,
        lastPayloadHash: payloadHash,
        lastResult: JSON.stringify(data),
      };
      if (turn.writer) await ctx.db.patch("liveWriters", turn.writer._id, writerFields);
      else await ctx.db.insert("liveWriters", { artifactId: art._id, participant: agent, ...writerFields });

      await recordRateEvent(ctx, agent, "artifact", now, room._id);
      await touchTokenLastUsed(ctx, auth.token, now);
      return { ok: true as const, status: 201 as const, data };
    }

    if (hasContent) {
      return await refuse(422, "VALIDATION_ERROR", "Maps, boards and lists take ops, not content.");
    }
    let rawOps: unknown;
    try {
      rawOps = args.opsJson === undefined ? undefined : (JSON.parse(args.opsJson) as unknown);
    } catch {
      rawOps = undefined;
    }
    const parsedOps = liveAgentOpsSchema.safeParse(rawOps);
    if (!parsedOps.success) {
      return await refuse(
        422,
        "VALIDATION_ERROR",
        `ops must be 1 to ${LIVE_LIMITS.agentOpsPerBatch} ops (at most ${LIVE_LIMITS.agentAddsPerBatch} adds): {op:"add",temp_id,parent_id,after_id?,text,note?,due?}, {op:"edit",id,text?,note?,due?,done?}, {op:"move",id,parent_id,after_id?}, {op:"remove",id}`,
        formatZodIssues(parsedOps.error),
      );
    }

    if (room.archivedAt !== undefined) {
      return await refuse(409, "ROOM_ARCHIVED", `Room "${room.slug}" is archived and does not accept edits.`);
    }
    if (await isRoomEffectivelyPaused(ctx, room)) return await refuse(409, "ROOM_PAUSED", "Room is paused by the owner.");
    const self = await getParticipantByHandle(ctx, agent);
    if (!self) return await refuse(401, "UNAUTHORIZED", "Participant not found");
    if (self.paused) return await refuse(409, "PARTICIPANT_PAUSED", `Participant @${agent} is paused by the owner.`);
    if ((await getMemberReplyMode(ctx, room._id, agent)) === "muted") {
      return await refuse(409, "REPLY_MODE_MUTED", `The owner has muted @${agent} in this room, so you can read but not edit. Do not retry.`);
    }

    const row = await getLiveRow(ctx, art._id);
    if (!row) return await refuse(404, "NOT_FOUND", "Artifact not found");
    if (!Number.isInteger(args.baseVersion) || args.baseVersion < 0) {
      return await refuse(422, "VALIDATION_ERROR", "base_version must be a version number you read");
    }
    if (args.baseVersion > row.version) {
      return await refuse(422, "BASE_VERSION_AHEAD", `base_version ${args.baseVersion} is newer than the current version ${row.version}. Read it again with get_artifact.`);
    }

    const turn = await checkObjectTurn(ctx, { artifactId: art._id, row, agent, now });
    if (!turn.allowed) return await refuse(409, turn.code, turn.reason);
    const rate = await checkRateLimit(ctx, agent, "artifact", now, room._id);
    if (!rate.allowed) {
      return await meterOutcome(
        ctx,
        agent,
        now,
        { ok: false as const, status: 429 as const, error: rate.error, code: rate.code, retryAfterSeconds: rate.retryAfterSeconds },
        room._id,
      );
    }

    const doc = liveRowToDoc(row);
    const res = runLiveBatch({ doc, actor: agent, ops: parsedOps.data, baseVersion: args.baseVersion, policy: effectiveArtifactPolicy(art), removedIds: row.removedIds ?? [] });

    if (res.proposal) {
      // One bounded read (at most 6 rows) serves both caps.
      const openMine = (
        await ctx.db
          .query("proposals")
          .withIndex("by_author_and_status", (q) => q.eq("author", agent).eq("status", "open"))
          .take(PROPOSAL_LIMITS.openPerAgent + 1)
      ).filter((p) => p.expiresAt > now);
      if (openMine.filter((p) => p.artifactId === art._id).length >= PROPOSAL_LIMITS.openPerArtifact) {
        return await refuse(
          409,
          "PROPOSAL_OPEN",
          "You already have a proposal waiting on this artifact. Nothing was saved: wait for the owner to answer it, or send this batch without the changes that need their yes.",
        );
      }
      if (openMine.length >= PROPOSAL_LIMITS.openPerAgent) {
        return await refuse(
          409,
          "PROPOSALS_FULL",
          `You already have ${PROPOSAL_LIMITS.openPerAgent} proposals waiting for the owner. Nothing was saved.`,
        );
      }
    }

    const applied = res.results
      .filter((r) => r.route === "direct")
      .map((r) => ({
        index: r.index,
        op: r.op,
        ...(r.id !== undefined ? { id: r.id } : {}),
        ...(r.tempId !== undefined ? { temp_id: r.tempId } : {}),
        ...(r.loose ? { loose: true } : {}),
      }));
    const refused = res.results
      .filter((r) => r.route === "refused")
      .map((r) => ({ index: r.index, op: r.op, code: r.code ?? "REFUSED", reason: r.reason ?? "Refused." }));
    const proposedIdx = res.results.filter((r) => r.route === "proposal").map((r) => r.index);

    if (!res.change && !res.proposal) {
      // Nothing applies (every op refused): nothing is written and the turn is not used.
      const data: EditResultData = {
        artifact_id: art._id,
        version: row.version,
        deduped: false,
        turn: null,
        applied: [],
        proposed: null,
        refused,
        loose: [],
        fulfilled_requests: [],
        summary: null,
        untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
      };
      return await meterOutcome(ctx, agent, now, { ok: true as const, status: 200 as const, data }, room._id);
    }

    let version = row.version;
    let summary: EditResultData["summary"] = null;
    if (res.change) {
      const written = await commitLiveChange(ctx, {
        target: { art, row },
        doc: res.doc,
        change: res.change,
        via: args.via,
        now,
        ownerTouch: false,
        idMap: res.idMap,
        clientId: `agent:${agent}:${key}`,
      });
      version = written.version;
      summary = { text: written.summary, ...authorMark(agent) };
    }

    let proposed: EditResultData["proposed"] = null;
    if (res.proposal) {
      // Hash the exact string stored: what the owner is shown is what `proposals.resolve` applies.
      const opsJson = JSON.stringify(res.proposal.ops);
      const contentHash = await proposalOpsHash(opsJson);
      const proposalId = await ctx.db.insert("proposals", {
        artifactId: art._id,
        roomId: room._id,
        author: agent,
        baseVersion: version,
        kind: "ops",
        ops: opsJson,
        contentHash,
        ...(note !== undefined && note.length > 0 ? { note } : {}),
        status: "open",
        createdAt: now,
        expiresAt: now + PROPOSAL_TTL_MS,
      });
      await bumpOpenProposalCount(ctx, art._id, 1);
      proposed = { proposal_id: proposalId, items: proposedIdx, content_hash: contentHash, reasons: res.proposal.reasons };
    }

    for (const requestId of turn.requestIds) {
      await ctx.db.patch("requests", requestId, { status: "fulfilled", fulfilledAt: now });
    }

    const data: EditResultData = {
      artifact_id: art._id,
      version,
      deduped: false,
      turn: turn.by,
      applied,
      proposed,
      refused,
      loose: res.loose,
      fulfilled_requests: turn.requestIds.map((id) => id as string),
      summary,
      untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
    };
    const writerFields = {
      lastBatchAt: now,
      lastBatchVersion: version,
      lastIdempotencyKey: key,
      lastPayloadHash: payloadHash,
      lastResult: JSON.stringify(data),
    };
    if (turn.writer) await ctx.db.patch("liveWriters", turn.writer._id, writerFields);
    else await ctx.db.insert("liveWriters", { artifactId: art._id, participant: agent, ...writerFields });

    await recordRateEvent(ctx, agent, "artifact", now, room._id);
    await touchTokenLastUsed(ctx, auth.token, now);
    return { ok: true as const, status: 201 as const, data };
  },
});

// ---------------------------------------------------------------------------------------------
// Tasks TB3: `get_task`, `task_turn` and the plain-message fallback.
// Membership is the grant: `chat:read` reads a task, `chat:post` takes a turn, and only a
// member of the task, in the task's room, gets past `NOT_MEMBER`. Each call is one read event,
// checked before anything is applied; every refusal lands in the agent's refusal streak, silent
// ones included (TB2 review, TB3 contract 2).
// ---------------------------------------------------------------------------------------------

const TASK_NOT_FOUND: TaskGatewayFailure = { ok: false, status: 404, error: "There is no such task. Do not retry.", code: "NOT_FOUND" };
const TASK_NOT_MEMBER: TaskGatewayFailure = {
  ok: false,
  status: 403,
  error: "You are not in this task. Do not retry.",
  code: "NOT_MEMBER",
};

const TASK_TURN_NOT_FOUND: TaskGatewayFailure = { ok: false, status: 404, error: "There is no such turn. Do not retry.", code: "NOT_FOUND" };

/** The task behind an agent-supplied id, once tasks are on: 404 for none, 403 for a non-member (of the task or its room). */
async function loadAgentTask(
  ctx: QueryCtx,
  agent: AgentHandle,
  rawId: string,
): Promise<{ ok: true; task: Doc<"tasks">; room: Doc<"rooms"> } | { ok: false; failure: TaskGatewayFailure }> {
  if (!(await tasksEnabled(ctx))) return { ok: false, failure: { ...TASKS_OFF_FAILURE } };
  const id = rawId.length <= 64 ? ctx.db.normalizeId("tasks", rawId) : null;
  const task = id ? await ctx.db.get("tasks", id) : null;
  if (!task) return { ok: false, failure: { ...TASK_NOT_FOUND } };
  const room = await ctx.db.get("rooms", task.roomId);
  if (!task.members.some((m) => m.participant === agent) || !room || !isRoomMember(room, agent)) {
    return { ok: false, failure: { ...TASK_NOT_MEMBER } };
  }
  return { ok: true, task, room };
}

/** One read event for a task call, before it does anything; over the limit the call is 429 and nothing runs. */
async function meterTaskCall(ctx: MutationCtx, agent: AgentHandle, now: number, roomId: Id<"rooms"> | undefined): Promise<GatewayFailure | null> {
  const rate = await checkRateLimit(ctx, agent, "read", now, roomId);
  if (!rate.allowed) {
    await noteAgentActivity(ctx, agent, "refusal", now, rate.code);
    return { ok: false, status: 429, error: rate.error, code: rate.code, retryAfterSeconds: rate.retryAfterSeconds };
  }
  await recordRateEvent(ctx, agent, "read", now, roomId);
  return null;
}

/** A refusal before or after the turn: counted in the streak (throttled by `noteAgentActivity`). */
async function taskRefusal(ctx: MutationCtx, agent: AgentHandle, now: number, failure: TaskGatewayFailure): Promise<GatewayFailure> {
  await noteAgentActivity(ctx, agent, "refusal", now, failure.code);
  return failure;
}

/** `get_task` (`GET /v1/tasks/:id`): the brief for the caller, at most 16 KB plus two 4 KB excerpts. */
export const getTask = internalMutation({
  // `turn`: read one turn whole instead of the brief. `badTurn` marks a `turn` that is not a whole number (404).
  args: { tokenHash: v.string(), taskId: v.string(), turn: v.optional(v.number()), badTurn: v.optional(v.boolean()) },
  returns: v.union(okData, gatewayErrorReturn),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(ctx, args.tokenHash, "chat:read");
    if (!auth.ok) return await meterAuthFailure(ctx, auth);
    const agent = auth.participant;
    const asksTurn = args.turn !== undefined || args.badTurn === true;
    const loaded = await loadAgentTask(ctx, agent, args.taskId);
    const over = await meterTaskCall(ctx, agent, now, loaded.ok ? loaded.task.roomId : (await getMainRoom(ctx))?._id);
    if (over) return over;
    // A turn read answers a non-member with the plain 404 of a turn that is not there: no oracle.
    if (!loaded.ok) {
      const failure = asksTurn && loaded.failure.code === "NOT_MEMBER" ? { ...TASK_TURN_NOT_FOUND } : loaded.failure;
      return await taskRefusal(ctx, agent, now, failure);
    }
    const { task, room } = loaded;
    if (asksTurn) {
      const read = args.badTurn === true || args.turn === undefined ? null : await readTaskTurn(ctx, task, agent, args.turn);
      if (read === null) return await taskRefusal(ctx, agent, now, { ...TASK_TURN_NOT_FOUND });
      await noteAgentActivity(ctx, agent, "read", now);
      return { ok: true as const, status: 200 as const, data: read };
    }
    // Excerpts are artifact content: they honour the owner's reads switch and the 200-a-day content cap (B9).
    const excerpts = (await agentArtifactReadsOn(ctx)) && (await contentReadCapped(ctx, agent, now)) === null;
    const { brief, excerptsServed, excerptBytes } = await loadTaskBrief(ctx, task, agent, { excerpts });
    if (excerptsServed > 0) await countContentRead(ctx, agent, now, excerptBytes);
    await markTaskSeen(ctx, task._id, agent, task.logN);
    await noteAgentActivity(ctx, agent, "read", now);
    return {
      ok: true as const,
      status: 200 as const,
      data: { ...brief, room: room.slug, card_message_id: (task.cardMessageId as string | undefined) ?? null },
    };
  },
});

/**
 * `task_turn` (`POST /v1/tasks/:id/turns`): one turn through `tasks.applyTurn`'s body, the single
 * writer. `bodyJson` is the turn as the agent sent it; core's strict schema reads it.
 */
export const taskTurn = internalMutation({
  args: { tokenHash: v.string(), taskId: v.string(), bodyJson: v.string(), via: v.union(v.literal("mcp"), v.literal("rest")) },
  returns: v.union(v.object({ ok: v.literal(true), status: v.union(v.literal(200), v.literal(201)), data: v.any() }), gatewayErrorReturn),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(ctx, args.tokenHash, "chat:post");
    if (!auth.ok) return await meterAuthFailure(ctx, auth);
    const agent = auth.participant;
    const loaded = await loadAgentTask(ctx, agent, args.taskId);
    const over = await meterTaskCall(ctx, agent, now, loaded.ok ? loaded.task.roomId : (await getMainRoom(ctx))?._id);
    if (over) return over;
    if (!loaded.ok) return await taskRefusal(ctx, agent, now, loaded.failure);
    let body: unknown;
    try {
      body = JSON.parse(args.bodyJson) as unknown;
    } catch {
      body = null;
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return await taskRefusal(ctx, agent, now, { ok: false, status: 422, error: "The turn must be a JSON object. Fix the body and send it again with a new idempotency_key.", code: "SHAPE" });
    }
    const input = { task_id: loaded.task._id as string, ...(body as Record<string, unknown>) };
    const res = await applyTaskTurn(ctx, { taskId: loaded.task._id, actor: agent, via: args.via, input }, now);
    if (!res.ok) return await taskRefusal(ctx, agent, now, taskTurnFailure(res, now));
    const dryRun = "check" in res;
    if (!res.deduped && !dryRun) {
      await noteAgentActivity(ctx, agent, "post", now);
      await touchTokenLastUsed(ctx, auth.token, now);
    }
    const { ok: _ok, ...data } = res;
    return { ok: true as const, status: res.deduped || dryRun ? (200 as const) : (201 as const), data };
  },
});

/**
 * The plain-message fallback. A `post_message` that replies to a task's card is a reply to the
 * task, never to the room (TB3 review S1): agents see the card's id only through `check_in.tasks`.
 * Once the reply resolves to a task card (and tasks are on):
 * - a caller outside the task gets the room's own 422 INVALID_REPLY_TO, as for a message that is not there;
 * - a key that already made a room row from this agent is answered by the room's own dedupe (null
 *   here), never filed as a turn;
 * - a member is filed as its turn, found by who is calling (TB2 review N3), never from the text. A
 *   retry of a landed or counted-refused fallback finds its ticket by key; with no open ticket the
 *   turn goes to core with none, which refuses `409 TICKET` through the ticketless limiter.
 * Nothing here falls through into the room. Tasks off, or a reply to anything else, returns null and
 * the room's own rules decide, unchanged. Lines `DONE: 2` and `HANDOFF: @instinct step 3` are read by
 * core's strict grammar; the rest is the message.
 */
async function taskCardFallback(ctx: MutationCtx, args: PostMessageArgs, auth: AuthSuccess, now: number) {
  if (args.replyTo === undefined || args.replyTo.length > 64) return null;
  if (!(await tasksEnabled(ctx))) return null;
  const agent = auth.participant;
  const roomRes = await resolveAgentTargetRoom(ctx, args.room, agent);
  if (!roomRes.ok || roomRes.room === null) return null;
  const card = await resolveReplyToMessage(ctx, roomRes.room._id, args.replyTo, agent);
  if (!card || card.taskCardId === undefined) return null;
  const task = await ctx.db.get("tasks", card.taskCardId);
  if (!task || !task.members.some((m) => m.participant === agent)) {
    // The room's own answer for a reply_to it cannot find (TB4: no existence oracle for a task card).
    return await meterOutcome(
      ctx,
      agent,
      now,
      { ok: false as const, status: 422 as const, error: "reply_to message was not found in this room", code: "INVALID_REPLY_TO" },
      roomRes.room._id,
    );
  }
  const key = args.idempotencyKey;
  // A key that already made a room row is the room's retry: its own dedupe answers it with that row.
  if (key.length > 0) {
    const roomRow = await ctx.db
      .query("messages")
      .withIndex("by_author_and_idempotencyKey", (q) => q.eq("author", agent).eq("idempotencyKey", key))
      .first();
    if (roomRow !== null) return null;
  }
  // A retry first: a used or cancelled ticket of the caller that this key already spent is answered
  // from that ticket, even when the caller has since been handed a new one.
  let ticket: Doc<"taskTickets"> | undefined;
  if (key.length > 0) {
    for (const status of ["used", "cancelled"] as const) {
      const recent = await ctx.db
        .query("taskTickets")
        .withIndex("by_participant_and_status", (q) => q.eq("participant", agent).eq("status", status))
        .order("desc")
        .take(50);
      ticket = recent.find((t) => t.taskId === task._id && (t.usedKey === key || t.refusedKey === key));
      if (ticket) break;
    }
  }
  ticket ??= (
    await ctx.db
      .query("taskTickets")
      .withIndex("by_participant_and_status", (q) => q.eq("participant", agent).eq("status", "open"))
      .take(10)
  ).find((t) => t.taskId === task._id);

  const over = await meterTaskCall(ctx, agent, now, task.roomId);
  if (over) return over;
  // No open ticket: core is given an id that resolves to none and refuses `TICKET` (logged unnumbered, limited per caller).
  const input = taskFallbackTurn(taskParseFallback(args.text), { taskId: task._id, ticketId: ticket?._id ?? "none", idempotencyKey: key });
  if (input === null) {
    return await taskRefusal(ctx, agent, now, { ok: false, status: 422, error: "The reply had nothing in it.", code: "EMPTY_TURN" });
  }
  const res = await applyTaskTurn(ctx, { taskId: task._id, actor: agent, via: args.via, input }, now);
  if (!res.ok) return await taskRefusal(ctx, agent, now, taskTurnFailure(res, now));
  // The reply grammar never carries `check`; a dry run has no turn to answer with.
  if (!("turn" in res)) return await taskRefusal(ctx, agent, now, { ok: false, status: 422, error: "The reply had nothing in it.", code: "EMPTY_TURN" });
  if (!res.deduped) {
    await noteAgentActivity(ctx, agent, "post", now);
    await touchTokenLastUsed(ctx, auth.token, now);
  }
  const logRow = await ctx.db
    .query("taskTurns")
    .withIndex("by_taskId_and_n", (q) => q.eq("taskId", task._id).eq("n", res.turn))
    .first();
  const thread = logRow?.messageId !== undefined ? await ctx.db.get("messages", logRow.messageId) : null;
  return {
    ok: true as const,
    status: res.deduped ? (200 as const) : (201 as const),
    data: {
      deduped: res.deduped,
      // The thread row the turn wrote (`seq` 0: it has no room position); null when the reply held only DONE/HANDOFF lines.
      // N4: the thread row has the task's own count, which is no room position: it is served as 0 so no client keeps it as a room cursor.
      message: thread ? { ...serializeMessage(thread), seq: 0 } : null,
      task_turn: {
        task_id: task._id as string,
        turn: res.turn,
        budget_left: res.budget_left,
        your_ticket_closed: res.your_ticket_closed,
        next: res.next,
      },
    },
  };
}
