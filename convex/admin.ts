/**
 * Ownership: Session-checked Owner Admin API (`convex/admin.ts`).
 * Manages agents (list/mode/pause), agent bearer tokens (create/revoke, plaintext once),
 * room pause, pending actions (approve/dismiss), and room settings.
 */

import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  getMcpActionDenial,
  settlePendingToolCallRow,
  withdrawPendingConnectionCards,
} from "./connectionsModel";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import { releaseHeldJobs } from "./runnerQueue";
import {
  ensureRoomAndParticipants,
  getActionMembershipDenial,
  getGlobalSettings,
  getParticipantByHandle,
  getRoomSettings,
  resolveOwnerRoomMutation,
  resolveOwnerRoomQuery,
} from "./room";
import {
  actionExecutionStatusValidator,
  actionStatusValidator,
  actionTypeValidator,
  agentHandleValidator,
  hostModelValidator,
  makerOptionValidator,
  participantHandleValidator,
  participantModeValidator,
  tokenScopeValidator,
} from "./schema";
import {
  DEFAULT_HOST_DAILY_CAP_CENTS,
  hostHasEnded,
  readHostEndsAt,
  PARTICIPANT_DEFAULTS,
  DEFAULT_TOKEN_SCOPES,
  PENDING_ACTION_TTL_MS,
  isFiniteNumber,
  ownerCreateTokenInputSchema,
  sha256Hex,
  type AgentHandle,
} from "./validation";

function generateAgentBearerToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  const base64url = btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `parley_tok_${base64url}`;
}

export const listAgents = ownerQuery({
  args: {},
  returns: v.array(
    v.object({
      handle: participantHandleValidator,
      kind: v.union(v.literal("owner"), v.literal("agent"), v.literal("host")),
      displayName: v.string(),
      accent: v.string(),
      avatar: v.string(),
      mode: participantModeValidator,
      paused: v.boolean(),
      activeTokens: v.number(),
      lastUsedAt: v.union(v.number(), v.null()),
    }),
  ),
  handler: async (ctx) => {
    const participants = await ctx.db.query("participants").take(20);

    const out = [];
    for (const p of participants) {
      let activeTokens = 0;
      let lastUsedAt: number | null = null;
      if (p.kind === "agent") {
        const handle = p.handle as AgentHandle;
        const [newTokens, legacyTokens] = await Promise.all([
          ctx.db
            .query("tokens")
            .withIndex("by_participant", (q) => q.eq("participant", handle))
            .take(50),
          ctx.db
            .query("agentTokens")
            .withIndex("by_participant", (q) => q.eq("participant", handle))
            .take(50),
        ]);
        for (const t of [...newTokens, ...legacyTokens]) {
          if (t.revokedAt === undefined) {
            activeTokens += 1;
          }
          if (
            t.lastUsedAt !== undefined &&
            (lastUsedAt === null || t.lastUsedAt > lastUsedAt)
          ) {
            lastUsedAt = t.lastUsedAt;
          }
        }
      }

      const defaults = PARTICIPANT_DEFAULTS[p.handle];
      out.push({
        handle: p.handle,
        kind: p.kind,
        displayName: p.displayName,
        accent: p.accent ?? defaults.accent,
        avatar: p.avatar ?? defaults.initial,
        mode: p.mode,
        paused: p.paused,
        activeTokens,
        lastUsedAt,
      });
    }
    return out;
  },
});

export const setAgentMode = ownerMutation({
  args: {
    participant: agentHandleValidator,
    mode: participantModeValidator,
  },
  returns: v.object({
    participant: agentHandleValidator,
    mode: participantModeValidator,
  }),
  handler: async (ctx, args) => {
    await ensureRoomAndParticipants(ctx);
    const doc = await getParticipantByHandle(ctx, args.participant);
    if (!doc) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Agent participant not found",
      });
    }
    await ctx.db.patch("participants", doc._id, { mode: args.mode });
    return { participant: args.participant, mode: args.mode };
  },
});

export const setAgentPaused = ownerMutation({
  args: {
    participant: agentHandleValidator,
    paused: v.boolean(),
  },
  returns: v.object({
    participant: agentHandleValidator,
    paused: v.boolean(),
  }),
  handler: async (ctx, args) => {
    await ensureRoomAndParticipants(ctx);
    const doc = await getParticipantByHandle(ctx, args.participant);
    if (!doc) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Agent participant not found",
      });
    }
    await ctx.db.patch("participants", doc._id, { paused: args.paused });
    // Runner jobs held for a paused seat are freed the moment it is resumed (TB6 review S2).
    if (!args.paused) await releaseHeldJobs(ctx);
    return { participant: args.participant, paused: args.paused };
  },
});

export const setRoomPaused = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    paused: v.boolean(),
  },
  returns: v.object({
    roomPaused: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    if (args.roomId !== undefined) {
      await ctx.db.patch("rooms", room._id, {
        paused: args.paused,
        updatedAt: now,
      });
      if (!args.paused) await releaseHeldJobs(ctx);
      return { roomPaused: args.paused };
    }
    // Audit #16: no room means the global pause (every room), kept apart from Main's own flag so
    // unpausing Main can't leave agents refused while every room looks unpaused. Unpausing clears
    // Main's flag too (older deployments set both).
    if (!args.paused && room.paused) {
      await ctx.db.patch("rooms", room._id, { paused: false, updatedAt: now });
    }
    const mainSettings = await getRoomSettings(ctx, room._id);
    if (mainSettings) {
      await ctx.db.patch("settings", mainSettings._id, {
        roomPaused: args.paused,
        updatedAt: now,
      });
    }
    if (!args.paused) await releaseHeldJobs(ctx);
    return { roomPaused: args.paused };
  },
});

export const listAgentTokens = ownerQuery({
  args: {
    participant: v.optional(agentHandleValidator),
  },
  returns: v.array(
    v.object({
      id: v.string(),
      participant: agentHandleValidator,
      label: v.union(v.string(), v.null()),
      scopes: v.array(tokenScopeValidator),
      createdAt: v.number(),
      revokedAt: v.union(v.number(), v.null()),
      lastUsedAt: v.union(v.number(), v.null()),
      legacy: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {

    const newRows =
      args.participant !== undefined
        ? await ctx.db
            .query("tokens")
            .withIndex("by_participant", (q) =>
              q.eq("participant", args.participant!),
            )
            .take(50)
        : await ctx.db.query("tokens").take(100);

    const legacyRows =
      args.participant !== undefined
        ? await ctx.db
            .query("agentTokens")
            .withIndex("by_participant", (q) =>
              q.eq("participant", args.participant!),
            )
            .take(50)
        : await ctx.db.query("agentTokens").take(100);

    return [
      ...newRows.map((t) => ({
        id: t._id,
        participant: t.participant,
        label: t.label ?? null,
        scopes: t.scopes,
        createdAt: t.createdAt,
        revokedAt: t.revokedAt ?? null,
        lastUsedAt: t.lastUsedAt ?? null,
        legacy: false,
      })),
      ...legacyRows.map((t) => ({
        id: t._id,
        participant: t.participant,
        label: null,
        scopes: t.scopes,
        createdAt: t.createdAt,
        revokedAt: t.revokedAt ?? null,
        lastUsedAt: t.lastUsedAt ?? null,
        legacy: true,
      })),
    ];
  },
});

export const createAgentToken = ownerMutation({
  args: {
    participant: agentHandleValidator,
    scopes: v.optional(v.array(tokenScopeValidator)),
    label: v.optional(v.string()),
    revokeExisting: v.optional(v.boolean()),
  },
  returns: v.object({
    tokenId: v.id("tokens"),
    participant: agentHandleValidator,
    token: v.string(),
    scopes: v.array(tokenScopeValidator),
    revokedCount: v.number(),
  }),
  handler: async (ctx, args) => {
    const parsed = ownerCreateTokenInputSchema.safeParse({
      participant: args.participant,
      scopes: args.scopes,
      label: args.label,
      revokeExisting: args.revokeExisting,
    });
    if (!parsed.success) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Invalid token creation payload",
      });
    }

    await ensureRoomAndParticipants(ctx);
    const now = Date.now();
    let revokedCount = 0;

    if (parsed.data.revokeExisting) {
      const [existingNew, existingLegacy] = await Promise.all([
        ctx.db
          .query("tokens")
          .withIndex("by_participant", (q) =>
            q.eq("participant", parsed.data.participant),
          )
          .take(50),
        ctx.db
          .query("agentTokens")
          .withIndex("by_participant", (q) =>
            q.eq("participant", parsed.data.participant),
          )
          .take(50),
      ]);
      for (const row of existingNew) {
        if (row.revokedAt === undefined) {
          await ctx.db.patch("tokens", row._id, { revokedAt: now });
          revokedCount += 1;
        }
      }
      for (const row of existingLegacy) {
        if (row.revokedAt === undefined) {
          await ctx.db.patch("agentTokens", row._id, { revokedAt: now });
          revokedCount += 1;
        }
      }
    }

    const plaintext = generateAgentBearerToken();
    const tokenHash = await sha256Hex(plaintext);
    const scopes = parsed.data.scopes ?? [...DEFAULT_TOKEN_SCOPES];

    const tokenId = await ctx.db.insert("tokens", {
      participant: parsed.data.participant,
      ...(parsed.data.label !== undefined ? { label: parsed.data.label } : {}),
      tokenHash,
      scopes,
      createdAt: now,
    });

    return {
      tokenId,
      participant: parsed.data.participant,
      token: plaintext,
      scopes,
      revokedCount,
    };
  },
});

/**
 * Audit #23: once an agent has no live token left, its pending connection cards are dismissed
 * (they would otherwise stay approvable and hold card slots).
 */
async function withdrawCardsIfNoLiveToken(
  ctx: MutationCtx,
  participant: Doc<"tokens">["participant"],
  now: number,
): Promise<void> {
  const tokens = await ctx.db
    .query("tokens")
    .withIndex("by_participant", (q) => q.eq("participant", participant))
    .take(100);
  const legacy = await ctx.db
    .query("agentTokens")
    .withIndex("by_participant", (q) => q.eq("participant", participant))
    .take(100);
  if ([...tokens, ...legacy].some((t) => t.revokedAt === undefined)) return;
  await withdrawPendingConnectionCards(ctx, (a) => a.proposedBy === participant, now);
}

export const revokeAgentToken = ownerMutation({
  args: {
    tokenId: v.string(),
  },
  returns: v.object({
    revoked: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();

    const newId = ctx.db.normalizeId("tokens", args.tokenId);
    if (newId) {
      const doc = await ctx.db.get("tokens", newId);
      if (!doc) {
        throw new ConvexError({ code: "NOT_FOUND", message: "Token not found" });
      }
      if (doc.revokedAt !== undefined) return { revoked: false };
      await ctx.db.patch("tokens", doc._id, { revokedAt: now });
      await withdrawCardsIfNoLiveToken(ctx, doc.participant, now);
      return { revoked: true };
    }

    const legacyId = ctx.db.normalizeId("agentTokens", args.tokenId);
    if (legacyId) {
      const doc = await ctx.db.get("agentTokens", legacyId);
      if (!doc) {
        throw new ConvexError({ code: "NOT_FOUND", message: "Token not found" });
      }
      if (doc.revokedAt !== undefined) return { revoked: false };
      await ctx.db.patch("agentTokens", doc._id, { revokedAt: now });
      await withdrawCardsIfNoLiveToken(ctx, doc.participant, now);
      return { revoked: true };
    }

    throw new ConvexError({ code: "NOT_FOUND", message: "Token not found" });
  },
});

/**
 * B9: turns one schema v2 scope on or off for a live agent token, so the owner can let an agent read
 * documents (`artifacts:read`) or edit maps, boards and lists (`objects:write`) without a new
 * invite. The v1 scopes are not changed here. Idempotent. Granted per agent, by the owner.
 */
export const setAgentTokenScope = ownerMutation({
  args: {
    tokenId: v.string(),
    scope: v.union(v.literal("artifacts:read"), v.literal("objects:write"), v.literal("today:write")),
    on: v.boolean(),
  },
  returns: v.object({ scopes: v.array(tokenScopeValidator) }),
  handler: async (ctx, args) => {
    const apply = (scopes: Doc<"tokens">["scopes"]) =>
      args.on
        ? scopes.includes(args.scope)
          ? scopes
          : [...scopes, args.scope]
        : scopes.filter((s) => s !== args.scope);
    const newId = ctx.db.normalizeId("tokens", args.tokenId);
    const doc = newId ? await ctx.db.get("tokens", newId) : null;
    if (doc) {
      if (doc.revokedAt !== undefined) throw new ConvexError({ code: "TOKEN_REVOKED", message: "This token is revoked." });
      const scopes = apply(doc.scopes);
      if (scopes.length !== doc.scopes.length) await ctx.db.patch("tokens", doc._id, { scopes });
      return { scopes };
    }
    const legacyId = ctx.db.normalizeId("agentTokens", args.tokenId);
    const legacy = legacyId ? await ctx.db.get("agentTokens", legacyId) : null;
    if (legacy) {
      if (legacy.revokedAt !== undefined) throw new ConvexError({ code: "TOKEN_REVOKED", message: "This token is revoked." });
      const scopes = apply(legacy.scopes);
      if (scopes.length !== legacy.scopes.length) await ctx.db.patch("agentTokens", legacy._id, { scopes });
      return { scopes };
    }
    throw new ConvexError({ code: "NOT_FOUND", message: "Token not found" });
  },
});

/** Pretty JSON of exactly the stored payload text (rendered at read time, never stored). */
function renderActionPayload(payload: string): string {
  try {
    return JSON.stringify(JSON.parse(payload), null, 2);
  } catch {
    return payload;
  }
}

export const listPendingActions = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
    status: v.optional(actionStatusValidator),
  },
  returns: v.array(
    v.object({
      id: v.id("actions"),
      type: actionTypeValidator,
      payload: v.string(),
      payloadHash: v.string(),
      expiresAt: v.number(),
      proposedBy: participantHandleValidator,
      status: actionStatusValidator,
      messageId: v.union(v.id("messages"), v.null()),
      resolvedAt: v.union(v.number(), v.null()),
      createdAt: v.number(),
      executionStatus: v.optional(actionExecutionStatusValidator),
      resultPreview: v.optional(v.string()),
      /**
       * `mcp_tool_call` only: server-rendered pretty JSON of exactly the hashed `payload`, for
       * the card to show in full (review #7).
       */
      argsDisplay: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    if (!room) return [];

    const rows =
      args.status !== undefined
        ? await ctx.db
            .query("actions")
            .withIndex("by_roomId_and_status", (q) =>
              q.eq("roomId", room._id).eq("status", args.status!),
            )
            .order("desc")
            .take(50)
        : await ctx.db
            .query("actions")
            .withIndex("by_roomId_and_createdAt", (q) =>
              q.eq("roomId", room._id),
            )
            .order("desc")
            .take(50);

    const now = Date.now();
    const out = [];
    for (const row of rows) {
      const expiresAt = row.expiresAt ?? row.createdAt + PENDING_ACTION_TTL_MS;
      // Display-only: a pending action past its expiry is shown (and refused) as expired.
      const status =
        row.status === "pending" && now >= expiresAt ? ("expired" as const) : row.status;
      if (args.status !== undefined && status !== args.status) continue;
      out.push({
        id: row._id,
        type: row.type,
        payload: row.payload,
        payloadHash: row.payloadHash ?? (await sha256Hex(row.payload)),
        expiresAt,
        proposedBy: row.proposedBy,
        status,
        messageId: row.messageId ?? null,
        resolvedAt: row.resolvedAt ?? null,
        createdAt: row.createdAt,
        ...(row.executionStatus !== undefined ? { executionStatus: row.executionStatus } : {}),
        ...(row.resultPreview !== undefined ? { resultPreview: row.resultPreview } : {}),
        ...(row.type === "mcp_tool_call" ? { argsDisplay: renderActionPayload(row.payload) } : {}),
      });
    }
    return out;
  },
});

/**
 * Approve/dismiss a pending action. Approval is hash-bound (the caller must present the
 * payload hash it displayed) and refused once the action is expired or its payload changed.
 * An expired action is persisted as `expired` and returned (not thrown) so the write commits.
 */
export const resolvePendingAction = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    actionId: v.id("actions"),
    decision: v.union(v.literal("approve"), v.literal("dismiss")),
    payloadHash: v.optional(v.string()),
  },
  returns: v.object({
    actionId: v.id("actions"),
    status: actionStatusValidator,
  }),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomMutation(ctx, args.roomId, {
      allowArchived: args.decision === "dismiss",
    });
    const actionDoc = await ctx.db.get("actions", args.actionId);
    if (!actionDoc || actionDoc.roomId !== room._id) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Pending action not found",
      });
    }
    if (actionDoc.status !== "pending") {
      throw new ConvexError({
        code: "INVALID_STATE",
        message: `Action is already ${actionDoc.status}`,
      });
    }

    const now = Date.now();
    const expiresAt = actionDoc.expiresAt ?? actionDoc.createdAt + PENDING_ACTION_TTL_MS;
    if (now >= expiresAt) {
      await ctx.db.patch("actions", actionDoc._id, {
        status: "expired",
        resolvedAt: now,
      });
      if (actionDoc.type === "mcp_tool_call") await settlePendingToolCallRow(ctx, actionDoc._id, "expired");
      return { actionId: actionDoc._id, status: "expired" as const };
    }

    if (args.decision === "approve") {
      const currentHash = await sha256Hex(actionDoc.payload);
      if (
        args.payloadHash === undefined ||
        args.payloadHash !== currentHash ||
        (actionDoc.payloadHash !== undefined &&
          actionDoc.payloadHash !== currentHash)
      ) {
        throw new ConvexError({
          code: "PAYLOAD_CHANGED",
          message:
            "Approval must present the hash of the exact payload shown; it is missing or no longer matches",
        });
      }
      const membershipDenial = getActionMembershipDenial(room, actionDoc);
      if (membershipDenial) {
        throw new ConvexError({
          code: "FORBIDDEN",
          message: membershipDenial,
        });
      }
      if (actionDoc.type === "mcp_tool_call") {
        // Re-check mode, connector status, tool, and membership at tap time.
        const mcpDenial = await getMcpActionDenial(ctx, room, actionDoc);
        if (mcpDenial) {
          throw new ConvexError({ code: "FORBIDDEN", message: mcpDenial });
        }
      }
    }

    const nextStatus =
      args.decision === "approve"
        ? ("approved" as const)
        : ("dismissed" as const);
    await ctx.db.patch("actions", actionDoc._id, {
      status: nextStatus,
      resolvedAt: now,
    });
    if (actionDoc.type === "mcp_tool_call") await settlePendingToolCallRow(ctx, actionDoc._id, nextStatus);
    if (nextStatus === "approved" && actionDoc.type === "mcp_tool_call") {
      // The remote call runs once, in an action that claims the card before any network use.
      await ctx.scheduler.runAfter(0, internal.connections.executeApprovedCall, {
        actionId: actionDoc._id,
      });
    }
    return {
      actionId: actionDoc._id,
      status: nextStatus,
    };
  },
});

export const getSettings = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
  },
  returns: v.object({
    roomName: v.string(),
    roomPaused: v.boolean(),
    maker: makerOptionValidator,
    hostEnabled: v.boolean(),
    hostDailyCapCents: v.number(),
    hostEndsAt: v.union(v.number(), v.null()),
    updatedAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    const settings = await getGlobalSettings(ctx);
    if (!room) {
      return {
        roomName: "Parley",
        roomPaused: settings?.roomPaused ?? false,
        maker: settings?.maker ?? ("host" as const),
        hostEnabled: settings?.hostEnabled ?? true,
        hostDailyCapCents: settings?.hostDailyCapCents ?? DEFAULT_HOST_DAILY_CAP_CENTS,
        hostEndsAt: readHostEndsAt(),
        updatedAt: settings?.updatedAt ?? 0,
      };
    }

    if (!settings) {
      return {
        roomName: room.name,
        roomPaused: room.paused,
        maker: "host" as const,
        hostEnabled: true,
        hostDailyCapCents: DEFAULT_HOST_DAILY_CAP_CENTS,
        hostEndsAt: readHostEndsAt(),
        updatedAt: room.updatedAt,
      };
    }

    return {
      roomName: room.name,
      roomPaused: Boolean(settings.roomPaused || room.paused),
      maker: settings.maker,
      hostEnabled: settings.hostEnabled,
      hostDailyCapCents: settings.hostDailyCapCents,
      hostEndsAt: readHostEndsAt(),
      updatedAt: Math.max(settings.updatedAt, room.updatedAt),
    };
  },
});

export const updateSettings = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    maker: v.optional(makerOptionValidator),
    hostEnabled: v.optional(v.boolean()),
    hostModel: v.optional(hostModelValidator),
    hostDailyCapCents: v.optional(v.number()),
    roomPaused: v.optional(v.boolean()),
    /** B5: true switches the old 06:00/22:00 Today brief cron off; false turns it back on. */
    todayBriefCronOff: v.optional(v.boolean()),
  },
  returns: v.object({
    roomPaused: v.boolean(),
    maker: makerOptionValidator,
    hostEnabled: v.boolean(),
    hostDailyCapCents: v.number(),
    hostEndsAt: v.union(v.number(), v.null()),
    updatedAt: v.number(),
  }),
  handler: async (ctx, args) => {
    if (
      args.hostDailyCapCents !== undefined &&
      !isFiniteNumber(args.hostDailyCapCents)
    ) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "hostDailyCapCents must be a finite number",
      });
    }
    const now = Date.now();
    const main = await ensureRoomAndParticipants(ctx);
    const targetRoom =
      args.roomId !== undefined
        ? await resolveOwnerRoomMutation(ctx, args.roomId)
        : null;
    const settings = await getRoomSettings(ctx, main._id);
    if (!settings) {
      throw new Error("Settings row missing after room bootstrap");
    }

    const hostEndsAt = readHostEndsAt();
    const hostExpired = hostHasEnded(hostEndsAt, now);
    if (hostExpired && args.maker === "host") {
      throw new ConvexError({
        code: "HOST_EXPIRED",
        message: "Host's end date has passed; choose Duet or Muse as Maker.",
      });
    }

    const nextHostEnabled = hostExpired
      ? false
      : (args.hostEnabled ?? settings.hostEnabled);
    const nextMaker =
      hostExpired && settings.maker === "host"
        ? "duet"
        : (args.maker ?? settings.maker);
    const nextGlobalPaused =
      targetRoom === null
        ? (args.roomPaused ?? settings.roomPaused)
        : settings.roomPaused;
    const nextCap =
      args.hostDailyCapCents !== undefined
        ? Math.max(
            0,
            Math.min(
              Math.floor(args.hostDailyCapCents),
              DEFAULT_HOST_DAILY_CAP_CENTS,
            ),
          )
        : Math.min(settings.hostDailyCapCents, DEFAULT_HOST_DAILY_CAP_CENTS);

    await ctx.db.patch("settings", settings._id, {
      roomPaused: nextGlobalPaused,
      maker: nextMaker,
      hostEnabled: nextHostEnabled,
      ...(args.hostModel !== undefined ? { hostModel: args.hostModel } : {}),
      ...(args.todayBriefCronOff !== undefined ? { todayBriefCronOff: args.todayBriefCronOff } : {}),
      hostDailyCapCents: nextCap,
      updatedAt: now,
    });
    if (targetRoom === null && args.roomPaused !== undefined) {
      await ctx.db.patch("rooms", main._id, {
        paused: args.roomPaused,
        updatedAt: now,
      });
    } else if (targetRoom !== null && args.roomPaused !== undefined) {
      await ctx.db.patch("rooms", targetRoom._id, {
        paused: args.roomPaused,
        updatedAt: now,
      });
    }

    if (args.roomPaused === false) await releaseHeldJobs(ctx);

    const effectiveRoomPaused = targetRoom
      ? Boolean(
          nextGlobalPaused ||
            (args.roomPaused !== undefined ? args.roomPaused : targetRoom.paused),
        )
      : Boolean(
          nextGlobalPaused ||
            (args.roomPaused !== undefined ? args.roomPaused : main.paused),
        );

    return {
      roomPaused: effectiveRoomPaused,
      maker: nextMaker,
      hostEnabled: nextHostEnabled,
      hostDailyCapCents: nextCap,
      hostEndsAt,
      updatedAt: now,
    };
  },
});
