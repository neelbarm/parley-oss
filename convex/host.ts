/**
 * Ownership: Host engine state, spend reservation/settlement, streaming message mutations,
 * and server-side strict tool handlers (`convex/host.ts`).
 */

import { ConvexError, v } from "convex/values";
import { agentMaySeeArtifact, hiddenArtifactLookup } from "./agentVisibility";
import { agentExcerptOf, deleteAgentExcerpt, writeAgentExcerpt } from "./agentExcerpts";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  env,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { ownerQuery } from "./ownerGuard";
import { setParticipantPresence } from "./presence";
import { documentVersionPatch, ledeField } from "./playgroundModel";
import { formatNewYorkLocal, nyWallToMs, stripHiddenCharsForModel } from "@parley/core";
import {
  agentMayReadMessage,
  agentVisibleMessages,
  allocateNextSeq,
  getActionMembershipDenial,
  getGlobalSettings,
  getMainRoom,
  getParticipantByHandle,
  insertPendingAction,
  isRoomMember,
  MAIN_ROOM_SLUG,
  resolveOwnerRoomMutation,
  resolveOwnerRoomQuery,
} from "./room";
import {
  allArtifactKindValidator,
  hostModelValidator,
  makerOptionValidator,
  makeKindValidator,
  participantHandleValidator,
} from "./schema";
import {
  checkRoomStorageHeadroom,
  deleteStorageIfUnreferenced,
  recordRoomStorageDelta,
} from "./storageAccounting";
import {
  ARTIFACT_MIME_BY_KIND,
  DEFAULT_HOST_DAILY_CAP_CENTS,
  hostHasEnded,
  readHostEndsAt,
  HOST_MAX_OUTPUT_TOKENS,
  HOST_REAPER_DELAY_MS,
  MAX_ARTIFACT_TITLE_CHARS,
  MAX_ARTIFACT_VERSIONS_KEPT,
  MAX_MESSAGE_CHARS,
  UNTRUSTED_DATA_NOTICE,
  calculateHostCostCents,
  clampInteger,
  estimateHostTurnReserveCents,
  getNewYorkDayBoundsMs,
  hasControlOrBidiChars,
  hostProposeActionInputSchema,
  resolveHostModel,
  sha256Hex,
  validateArtifactContent,
  type HostModel,
} from "./validation";

function roundCents(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function hasConfiguredAnthropicKey(): boolean {
  const raw = (env as { ANTHROPIC_API_KEY?: string }).ANTHROPIC_API_KEY;
  return typeof raw === "string" && raw.trim().length > 0;
}

async function sumTodayUsageFromRows(
  ctx: QueryCtx,
  bounds: { startMs: number; endMs: number },
): Promise<{ spentTodayCents: number; reservedTodayCents: number }> {
  let spentTodayCents = 0;
  let reservedTodayCents = 0;
  const rows = ctx.db
    .query("usage")
    .withIndex("by_ts", (q) =>
      q.gte("ts", bounds.startMs).lt("ts", bounds.endMs),
    );
  for await (const row of rows) {
    if (row.status === "reserved") {
      // Stale reservations always count at their reserved amount (no expiry).
      reservedTodayCents += row.reservedCents ?? 0;
    } else if (row.status === "settled" || row.status === undefined) {
      spentTodayCents += row.costCents;
    }
  }
  return {
    spentTodayCents: roundCents(spentTodayCents),
    reservedTodayCents: roundCents(reservedTodayCents),
  };
}

async function computeTodaySpend(
  ctx: QueryCtx,
  now: number,
): Promise<{ spentTodayCents: number; reservedTodayCents: number }> {
  const bounds = getNewYorkDayBoundsMs(now);
  const totalRows = await ctx.db
    .query("usageDailyTotals")
    .withIndex("by_dayKey", (q) => q.eq("dayKey", bounds.dayKey))
    .take(50);

  if (totalRows.length > 0) {
    let spent = 0;
    let reserved = 0;
    for (const row of totalRows) {
      spent += row.spentCents;
      reserved += row.reservedCents;
    }
    return {
      spentTodayCents: roundCents(spent),
      reservedTodayCents: roundCents(reserved),
    };
  }
  return await sumTodayUsageFromRows(ctx, bounds);
}

async function getGlobalDailyTotalIfExists(
  ctx: MutationCtx,
  dayKey: string,
): Promise<Doc<"usageDailyTotals"> | null> {
  const rows = await ctx.db
    .query("usageDailyTotals")
    .withIndex("by_dayKey", (q) => q.eq("dayKey", dayKey))
    .take(50);
  if (rows.length === 0) return null;

  const globalRow = rows.find((r) => r.roomId === undefined) ?? null;
  const legacyRows = rows.filter((r) => r.roomId !== undefined);
  if (globalRow && legacyRows.length === 0) {
    return globalRow;
  }

  let extraSpent = 0;
  let extraReserved = 0;
  for (const legacy of legacyRows) {
    extraSpent += legacy.spentCents;
    extraReserved += legacy.reservedCents;
    await ctx.db.delete("usageDailyTotals", legacy._id);
  }

  if (globalRow) {
    await ctx.db.patch("usageDailyTotals", globalRow._id, {
      spentCents: roundCents(globalRow.spentCents + extraSpent),
      reservedCents: roundCents(globalRow.reservedCents + extraReserved),
    });
    return (await ctx.db.get("usageDailyTotals", globalRow._id)) ?? globalRow;
  }

  const now = Date.now();
  const id = await ctx.db.insert("usageDailyTotals", {
    dayKey,
    spentCents: roundCents(extraSpent),
    reservedCents: roundCents(extraReserved),
    updatedAt: now,
  });
  const doc = await ctx.db.get("usageDailyTotals", id);
  if (!doc) {
    throw new Error("Failed to create global usageDailyTotals row");
  }
  return doc;
}

async function getOrCreateGlobalDailyTotal(
  ctx: MutationCtx,
  dayKey: string,
  bounds: { startMs: number; endMs: number },
  now: number,
): Promise<Doc<"usageDailyTotals">> {
  const existing = await getGlobalDailyTotalIfExists(ctx, dayKey);
  if (existing) {
    return existing;
  }
  const initial = await sumTodayUsageFromRows(ctx, bounds);
  const id = await ctx.db.insert("usageDailyTotals", {
    dayKey,
    spentCents: initial.spentTodayCents,
    reservedCents: initial.reservedTodayCents,
    updatedAt: now,
  });
  const doc = await ctx.db.get("usageDailyTotals", id);
  if (!doc) {
    throw new Error("Failed to create usageDailyTotals row");
  }
  return doc;
}

/** Public owner query returning Host availability, resting reason, model, and global daily spend. */
export const status = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
  },
  returns: v.object({
    status: v.union(v.literal("active"), v.literal("resting")),
    reason: v.union(
      v.literal("ok"),
      v.literal("missing_key"),
      v.literal("cap_reached"),
      v.literal("ended"),
      v.literal("disabled"),
      v.literal("room_paused"),
    ),
    statusMessage: v.string(),
    model: hostModelValidator,
    maker: makerOptionValidator,
    hasApiKey: v.boolean(),
    spentTodayCents: v.number(),
    reservedTodayCents: v.number(),
    dailyCapCents: v.number(),
    hostEndsAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const hasApiKey = hasConfiguredAnthropicKey();
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    const settings = await getGlobalSettings(ctx);
    const hostParticipant = await getParticipantByHandle(ctx, "host");

    const model = resolveHostModel(settings?.hostModel);
    const maker = settings?.maker ?? ("host" as const);
    const dailyCapCents = Math.max(
      0,
      Math.min(
        settings?.hostDailyCapCents ?? DEFAULT_HOST_DAILY_CAP_CENTS,
        DEFAULT_HOST_DAILY_CAP_CENTS,
      ),
    );
    const hostEndsAt = readHostEndsAt();
    const hostEnabled = settings?.hostEnabled ?? !hostHasEnded(hostEndsAt, now);
    const roomPaused = Boolean(settings?.roomPaused || room?.paused);
    const hostInRoom = room ? isRoomMember(room, "host") : true;

    const spend = await computeTodaySpend(ctx, now);

    if (hostHasEnded(hostEndsAt, now)) {
      return {
        status: "resting" as const,
        reason: "ended" as const,
        statusMessage: "Host is off",
        model,
        maker: maker === "host" ? ("duet" as const) : maker,
        hasApiKey,
        ...spend,
        dailyCapCents,
        hostEndsAt,
      };
    }

    if (!hostEnabled || hostParticipant?.paused || !hostInRoom) {
      return {
        status: "resting" as const,
        reason: "disabled" as const,
        statusMessage: !hostInRoom
          ? "Host is not a member of this room."
          : "Host is off",
        model,
        maker,
        hasApiKey,
        ...spend,
        dailyCapCents,
        hostEndsAt,
      };
    }

    if (roomPaused) {
      return {
        status: "resting" as const,
        reason: "room_paused" as const,
        statusMessage: "Room is paused by the owner.",
        model,
        maker,
        hasApiKey,
        ...spend,
        dailyCapCents,
        hostEndsAt,
      };
    }

    if (!hasApiKey) {
      return {
        status: "resting" as const,
        reason: "missing_key" as const,
        statusMessage: "Add your Anthropic key in Convex to wake Host",
        model,
        maker,
        hasApiKey,
        ...spend,
        dailyCapCents,
        hostEndsAt,
      };
    }

    if (spend.spentTodayCents + spend.reservedTodayCents >= dailyCapCents) {
      return {
        status: "resting" as const,
        reason: "cap_reached" as const,
        statusMessage:
          "Host reached today's $2.00 limit. Switch Maker to Duet to continue.",
        model,
        maker,
        hasApiKey,
        ...spend,
        dailyCapCents,
        hostEndsAt,
      };
    }

    return {
      status: "active" as const,
      reason: "ok" as const,
      statusMessage: "Host is active",
      model,
      maker,
      hasApiKey,
      ...spend,
      dailyCapCents,
      hostEndsAt,
    };
  },
});

/** Shared mutation helper creating a `thinking` Host message row and setting `presence`. */
export async function insertHostThinkingMessage(
  ctx: MutationCtx,
  params: {
    room: Doc<"rooms">;
    now: number;
    replyTo?: Id<"messages">;
    askId?: Id<"asks">;
    topic?: string;
    /** Audit #9: schedules the dead-run reaper for this run. */
    runId?: string;
  },
): Promise<{ messageId: Id<"messages">; seq: number }> {
  const hostParticipant = await getParticipantByHandle(ctx, "host");
  const seq = await allocateNextSeq(ctx, params.room);
  const messageId = await ctx.db.insert("messages", {
    roomId: params.room._id,
    seq,
    author: "host",
    ...(hostParticipant ? { authorId: hostParticipant._id } : {}),
    authorType: "agent",
    text: "",
    ...(params.replyTo !== undefined ? { replyTo: params.replyTo } : {}),
    mentions: [],
    ...(params.askId !== undefined ? { askId: params.askId } : {}),
    ...(params.topic !== undefined ? { topic: params.topic } : {}),
    via: "host",
    status: "thinking",
    hasControlChars: false,
    hop: 0,
    createdAt: params.now,
  });

  await setParticipantPresence(ctx, {
    roomId: params.room._id,
    participant: "host",
    state: "thinking",
    messageId,
    now: params.now,
  });

  if (params.runId !== undefined) {
    // Scheduled before the run itself, so a run that never starts is reaped too.
    await ctx.scheduler.runAfter(HOST_REAPER_DELAY_MS, internal.host.reapHostRun, {
      roomId: params.room._id,
      messageId,
      runId: params.runId,
    });
  }

  return { messageId, seq };
}

/** Internal mutation for starting a scheduled Today brief run (or dry smoke run). */
export const prepareScheduledHostRun = internalMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    feature: v.union(
      v.literal("reply"),
      v.literal("make"),
      v.literal("today"),
      v.literal("compare"),
    ),
    triggerMessageId: v.optional(v.id("messages")),
    makeKind: v.optional(makeKindValidator),
    sourceMessageIds: v.optional(v.array(v.id("messages"))),
    instructions: v.optional(v.string()),
    askId: v.optional(v.id("asks")),
    // Audit #9: the run's id, so its reaper can settle its usage rows.
    runId: v.optional(v.string()),
  },
  returns: v.object({
    roomId: v.id("rooms"),
    messageId: v.id("messages"),
    seq: v.number(),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    if (!isRoomMember(room, "host")) {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: "Host is not a member of this room",
      });
    }
    const { messageId, seq } = await insertHostThinkingMessage(ctx, {
      room,
      now,
      replyTo: args.triggerMessageId,
      askId: args.askId,
      topic: args.feature === "today" ? "today" : undefined,
      ...(args.runId !== undefined ? { runId: args.runId } : {}),
    });
    return { roomId: room._id, messageId, seq };
  },
});

/** Why Host cannot run right now (H1 falls back to a request for the Maker agent on any of these). */
export type HostUnavailableReason =
  | "ended"
  | "disabled"
  | "maker_is_agent"
  | "host_not_in_room"
  | "host_paused"
  | "room_paused"
  | "missing_key"
  | "cap_reached";

/**
 * H1: whether an owner tap may start a Host run in `room` now. Mirrors the `maker.make` predicate,
 * plus the key and the global $2/day ledger (spent + reserved), so a tap that cannot run Host makes
 * no API call and the caller can ask the Maker agent instead. The engine re-checks all of this (the
 * ledger atomically) before every call.
 */
export async function checkHostAvailability(
  ctx: QueryCtx,
  room: Doc<"rooms">,
  now: number,
): Promise<{ ok: true } | { ok: false; reason: HostUnavailableReason }> {
  const settings = await getGlobalSettings(ctx);
  if (hostHasEnded(readHostEndsAt(), now)) return { ok: false, reason: "ended" };
  if (!(settings?.hostEnabled ?? true)) return { ok: false, reason: "disabled" };
  if ((settings?.maker ?? "host") !== "host") return { ok: false, reason: "maker_is_agent" };
  if (!isRoomMember(room, "host")) return { ok: false, reason: "host_not_in_room" };
  const hostParticipant = await getParticipantByHandle(ctx, "host");
  if (hostParticipant?.paused) return { ok: false, reason: "host_paused" };
  if (room.paused || settings?.roomPaused) return { ok: false, reason: "room_paused" };
  if (!hasConfiguredAnthropicKey()) return { ok: false, reason: "missing_key" };
  const dailyCapCents = Math.max(
    0,
    Math.min(settings?.hostDailyCapCents ?? DEFAULT_HOST_DAILY_CAP_CENTS, DEFAULT_HOST_DAILY_CAP_CENTS),
  );
  const spend = await computeTodaySpend(ctx, now);
  if (spend.spentTodayCents + spend.reservedTodayCents >= dailyCapCents) {
    return { ok: false, reason: "cap_reached" };
  }
  return { ok: true };
}

export const getHostRunContext = internalQuery({
  args: {
    roomId: v.id("rooms"),
    messageId: v.id("messages"),
    feature: v.union(
      v.literal("reply"),
      v.literal("make"),
      v.literal("today"),
      v.literal("compare"),
      v.literal("pull_due"),
    ),
    triggerMessageId: v.optional(v.id("messages")),
    sourceMessageIds: v.optional(v.array(v.id("messages"))),
    askId: v.optional(v.id("asks")),
    nowMs: v.optional(v.number()),
  },
  returns: v.object({
    allowed: v.boolean(),
    denyReason: v.optional(v.string()),
    roomName: v.string(),
    roomPurpose: v.union(v.string(), v.null()),
    model: hostModelValidator,
    hostEnabled: v.boolean(),
    hostEndsAt: v.union(v.number(), v.null()),
    hostDailyCapCents: v.number(),
    roomPaused: v.boolean(),
    hostPaused: v.boolean(),
    // Audit #20: connection tools are offered to Host only in the main room.
    isMainRoom: v.optional(v.boolean()),
    triggerMessage: v.union(
      v.null(),
      v.object({
        id: v.id("messages"),
        seq: v.number(),
        author: participantHandleValidator,
        authorType: v.union(v.literal("human"), v.literal("agent")),
        text: v.string(),
      }),
    ),
    recentMessages: v.array(
      v.object({
        id: v.id("messages"),
        seq: v.number(),
        author: participantHandleValidator,
        authorType: v.union(v.literal("human"), v.literal("agent")),
        text: v.string(),
        artifactId: v.union(v.id("artifacts"), v.null()),
        createdAt: v.number(),
      }),
    ),
    selectedMessages: v.array(
      v.object({
        id: v.id("messages"),
        seq: v.number(),
        author: participantHandleValidator,
        authorType: v.union(v.literal("human"), v.literal("agent")),
        text: v.string(),
        createdAt: v.number(),
      }),
    ),
    pins: v.array(
      v.object({
        artifactId: v.id("artifacts"),
        title: v.string(),
        kind: allArtifactKindValidator,
        slug: v.union(v.string(), v.null()),
        currentVersion: v.number(),
      }),
    ),
    todayArtifactId: v.union(v.id("artifacts"), v.null()),
    askDetail: v.union(
      v.null(),
      v.object({
        id: v.id("asks"),
        question: v.string(),
        answers: v.array(
          v.object({
            participant: v.string(),
            messageId: v.id("messages"),
            seq: v.number(),
            text: v.string(),
          }),
        ),
      }),
    ),
  }),
  handler: async (ctx, args) => {
    const now = args.nowMs ?? Date.now();
    const room = await ctx.db.get("rooms", args.roomId);
    const settings = await getGlobalSettings(ctx);
    const hostParticipant = await getParticipantByHandle(ctx, "host");

    const roomName = room?.name ?? "Parley";
    const roomPurpose = room?.purpose ?? null;
    const model = resolveHostModel(settings?.hostModel);
    const hostEndsAt = readHostEndsAt();
    const hostEnabled = settings?.hostEnabled ?? !hostHasEnded(hostEndsAt, now);
    const hostDailyCapCents = Math.max(
      0,
      Math.min(
        settings?.hostDailyCapCents ?? DEFAULT_HOST_DAILY_CAP_CENTS,
        DEFAULT_HOST_DAILY_CAP_CENTS,
      ),
    );
    const roomPaused = Boolean(settings?.roomPaused || room?.paused);
    const hostPaused = hostParticipant?.paused ?? false;

    if (!room || room.archivedAt !== undefined || !isRoomMember(room, "host")) {
      const denyReason = !room
        ? "ROOM_NOT_FOUND"
        : room.archivedAt !== undefined
          ? "ROOM_ARCHIVED"
          : "HOST_NOT_IN_ROOM";
      return {
        allowed: false,
        denyReason,
        roomName,
        roomPurpose,
        model,
        hostEnabled,
        hostEndsAt,
        hostDailyCapCents,
        roomPaused,
        hostPaused,
        triggerMessage: null,
        recentMessages: [],
        selectedMessages: [],
        pins: [],
        todayArtifactId: null,
        askDetail: null,
      };
    }

    // H1: pulling to-dos reads exactly one message, the rundown, as untrusted data (it is an agent's
    // message, so it is a source, never a trigger). Re-checked at run time: a rundown hidden, made an
    // aside or moved out of reach after the tap is never read. No recent messages, pins or calendar.
    if (args.feature === "pull_due") {
      const sourceId = args.sourceMessageIds?.length === 1 ? args.sourceMessageIds[0]! : null;
      const src = sourceId ? await ctx.db.get("messages", sourceId) : null;
      const usable =
        src !== null &&
        src.roomId === args.roomId &&
        // B12: the shared point check (not hidden, not an aside, no answer still sealed in a blind ask).
        agentMayReadMessage(src, "host") &&
        src.topic === "rundown";
      return {
        allowed: usable,
        ...(usable ? {} : { denyReason: "SOURCE_UNAVAILABLE" }),
        roomName,
        roomPurpose,
        model,
        hostEnabled,
        hostEndsAt,
        hostDailyCapCents,
        roomPaused,
        hostPaused,
        triggerMessage: null,
        recentMessages: [],
        selectedMessages:
          usable && src
            ? [{ id: src._id, seq: src.seq, author: src.author, authorType: src.authorType, text: stripHiddenCharsForModel(src.text), createdAt: src.createdAt }]
            : [],
        pins: [],
        todayArtifactId: null,
        askDetail: null,
      };
    }

    let triggerMessage: {
      id: Id<"messages">;
      seq: number;
      author: Doc<"messages">["author"];
      authorType: "human" | "agent";
      text: string;
    } | null = null;

    if (args.triggerMessageId) {
      const trig = await ctx.db.get("messages", args.triggerMessageId);
      if (trig && trig.roomId === args.roomId) {
        triggerMessage = {
          id: trig._id,
          seq: trig.seq,
          author: trig.author,
          authorType: trig.authorType,
          text: stripHiddenCharsForModel(trig.text),
        };
        // Security invariant: Host NEVER replies to agent messages. A trigger the owner has
        // hidden is never read either.
        // B12: so is the owner's aside (it was never sent to anyone).
        const hidden = trig.hiddenAt !== undefined || trig.aside !== undefined;
        if (hidden || trig.authorType !== "human" || trig.author !== "owner") {
          if (hidden) triggerMessage = null;
          return {
            allowed: false,
            denyReason: hidden ? "TRIGGER_HIDDEN" : "AGENT_TRIGGER_FORBIDDEN",
            roomName,
            roomPurpose,
            model,
            hostEnabled,
            hostEndsAt,
            hostDailyCapCents,
            roomPaused,
            hostPaused,
            triggerMessage,
            recentMessages: [],
            selectedMessages: [],
            pins: [],
            todayArtifactId: null,
            askDetail: null,
          };
        }
      }
    }

    const recentWindowMs = 24 * 60 * 60 * 1000;
    const cutoff = now - recentWindowMs;
    // Audit #24: hidden and aside messages never reach Host (the shared agent read path).
    const recentRaw = await agentVisibleMessages(ctx, args.roomId, { reader: "host" })
      .order("desc")
      .take(args.feature === "today" ? 120 : 30);

    // B9 review N2/S2: an artifact hidden from agents is not named to Host either.
    const hostHidden = hiddenArtifactLookup(ctx, "host");
    const recentMessages = recentRaw
      .filter((m) => m._id !== args.messageId)
      .filter((m) => (args.feature === "today" ? m.createdAt >= cutoff : true))
      .reverse()
      .map((m) => ({
        id: m._id,
        seq: m.seq,
        author: m.author,
        authorType: m.authorType,
        // Audit #21: every hidden character is removed before text reaches the model.
        text: stripHiddenCharsForModel(m.text),
        artifactId: m.artifactId ?? null,
        createdAt: m.createdAt,
      }));
    for (const m of recentMessages) {
      if (m.artifactId !== null && (await hostHidden(m.artifactId))) m.artifactId = null;
    }

    const selectedMessages: Array<{
      id: Id<"messages">;
      seq: number;
      author: Doc<"messages">["author"];
      authorType: "human" | "agent";
      text: string;
      createdAt: number;
    }> = [];
    if (args.sourceMessageIds) {
      for (const msgId of args.sourceMessageIds) {
        const msg = await ctx.db.get("messages", msgId);
        if (msg && msg.roomId === args.roomId && agentMayReadMessage(msg, "host") && msg.taskCardId === undefined) {
          selectedMessages.push({
            id: msg._id,
            seq: msg.seq,
            author: msg.author,
            authorType: msg.authorType,
            text: stripHiddenCharsForModel(msg.text),
            createdAt: msg.createdAt,
          });
        }
      }
      selectedMessages.sort((a, b) => a.seq - b.seq);
    }

    const pinRows = await ctx.db
      .query("pins")
      .withIndex("by_roomId_and_order", (q) => q.eq("roomId", args.roomId))
      .order("asc")
      .take(4);
    const pins: Array<{
      artifactId: Id<"artifacts">;
      title: string;
      kind: Doc<"artifacts">["kind"];
      slug: string | null;
      currentVersion: number;
    }> = [];
    for (const p of pinRows) {
      const art = await ctx.db.get("artifacts", p.artifactId);
      // B9: an artifact the owner keeps from agents is kept from Host too.
      if (art && art.roomId === args.roomId && (await agentMaySeeArtifact(ctx, art, "host"))) {
        pins.push({
          artifactId: art._id,
          title: art.title,
          kind: art.kind,
          slug: art.slug ?? null,
          currentVersion: art.currentVersion,
        });
      }
    }

    const todayRow = await ctx.db
      .query("artifacts")
      .withIndex("by_roomId_and_slug", (q) =>
        q.eq("roomId", args.roomId).eq("slug", "today"),
      )
      .unique();
    // Tasks TB3 review B1: a task's document is never Host's source, by slug either.
    const todayArt = todayRow && todayRow.taskId === undefined ? todayRow : null;

    let askDetail: {
      id: Id<"asks">;
      question: string;
      answers: Array<{
        participant: string;
        messageId: Id<"messages">;
        seq: number;
        text: string;
      }>;
    } | null = null;

    if (args.askId) {
      const ask = await ctx.db.get("asks", args.askId);
      if (ask && ask.roomId === args.roomId) {
        const answers: Array<{
          participant: string;
          messageId: Id<"messages">;
          seq: number;
          text: string;
        }> = [];
        for (const [participant, msgId] of Object.entries(ask.answers)) {
          const msg = await ctx.db.get("messages", msgId);
          if (msg && msg.roomId === args.roomId && agentMayReadMessage(msg, "host")) {
            answers.push({
              participant,
              messageId: msg._id,
              seq: msg.seq,
              text: stripHiddenCharsForModel(msg.text),
            });
          }
        }
        answers.sort((a, b) => a.seq - b.seq);
        askDetail = { id: ask._id, question: ask.question, answers };
      }
    }

    return {
      allowed: true,
      roomName,
      roomPurpose,
      model,
      hostEnabled,
      hostEndsAt,
      hostDailyCapCents,
      roomPaused,
      hostPaused,
      isMainRoom: room.slug === MAIN_ROOM_SLUG,
      triggerMessage,
      recentMessages,
      selectedMessages,
      pins,
      todayArtifactId: todayArt?._id ?? null,
      askDetail,
    };
  },
});

export const markHostResting = internalMutation({
  args: {
    roomId: v.id("rooms"),
    messageId: v.id("messages"),
    text: v.string(),
    flipExpiredSettings: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    const msg = await ctx.db.get("messages", args.messageId);
    if (msg && msg.roomId === args.roomId) {
      const nextText = msg.text.trim().length > 0 ? msg.text : args.text;
      await ctx.db.patch("messages", msg._id, {
        status: "resting",
        text: nextText.slice(0, MAX_MESSAGE_CHARS),
      });
    }
    await setParticipantPresence(ctx, {
      roomId: args.roomId,
      participant: "host",
      state: "resting",
      messageId: args.messageId,
      now,
    });
    if (args.flipExpiredSettings) {
      const settings = await getGlobalSettings(ctx);
      if (settings) {
        await ctx.db.patch("settings", settings._id, {
          hostEnabled: false,
          maker: settings.maker === "host" ? "duet" : settings.maker,
          updatedAt: now,
        });
      }
    }
    return null;
  },
});

/**
 * Atomically checks `hostEndsAt`, `hostEnabled`, and global today's NY-day spend cap before
 * reserving estimated cost for a single Anthropic Messages API call.
 */
export const reserveHostBudget = internalMutation({
  args: {
    roomId: v.id("rooms"),
    runId: v.string(),
    feature: v.string(),
    estimatedInputChars: v.number(),
    estimatedToolChars: v.optional(v.number()),
    maxOutputTokens: v.optional(v.number()),
    nowMs: v.optional(v.number()),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      usageId: v.id("usage"),
      model: hostModelValidator,
      reservedCents: v.number(),
      maxOutputTokens: v.number(),
    }),
    v.object({
      ok: v.literal(false),
      reason: v.union(
        v.literal("ended"),
        v.literal("disabled"),
        v.literal("cap_reached"),
      ),
      spentTodayCents: v.number(),
      dailyCapCents: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const now = args.nowMs ?? Date.now();
    const room = await ctx.db.get("rooms", args.roomId);
    const settings = await getGlobalSettings(ctx);
    const hostParticipant = await getParticipantByHandle(ctx, "host");
    const model: HostModel = resolveHostModel(settings?.hostModel);
    const hostEndsAt = readHostEndsAt();
    const dailyCapCents = Math.max(
      0,
      Math.min(
        settings?.hostDailyCapCents ?? DEFAULT_HOST_DAILY_CAP_CENTS,
        DEFAULT_HOST_DAILY_CAP_CENTS,
      ),
    );

    if (hostHasEnded(hostEndsAt, now)) {
      if (settings) {
        await ctx.db.patch("settings", settings._id, {
          hostEnabled: false,
          maker: settings.maker === "host" ? "duet" : settings.maker,
          updatedAt: now,
        });
      }
      return {
        ok: false as const,
        reason: "ended" as const,
        spentTodayCents: 0,
        dailyCapCents,
      };
    }

    if (
      !room ||
      room.archivedAt !== undefined ||
      !isRoomMember(room, "host") ||
      room.paused ||
      settings?.roomPaused ||
      !(settings?.hostEnabled ?? true) ||
      hostParticipant?.paused
    ) {
      return {
        ok: false as const,
        reason: "disabled" as const,
        spentTodayCents: 0,
        dailyCapCents,
      };
    }

    const bounds = getNewYorkDayBoundsMs(now);
    const dailyTotal = await getOrCreateGlobalDailyTotal(
      ctx,
      bounds.dayKey,
      bounds,
      now,
    );
    const usedTotal = roundCents(
      dailyTotal.spentCents + dailyTotal.reservedCents,
    );
    const maxOutputTokens = clampInteger(args.maxOutputTokens, {
      min: 64,
      max: HOST_MAX_OUTPUT_TOKENS,
      fallback: HOST_MAX_OUTPUT_TOKENS,
    });
    const reserveCents = estimateHostTurnReserveCents(
      model,
      args.estimatedInputChars,
      maxOutputTokens,
      args.estimatedToolChars ?? 0,
    );

    if (usedTotal >= dailyCapCents || usedTotal + reserveCents > dailyCapCents) {
      return {
        ok: false as const,
        reason: "cap_reached" as const,
        spentTodayCents: usedTotal,
        dailyCapCents,
      };
    }

    const usageId = await ctx.db.insert("usage", {
      roomId: args.roomId,
      ts: now,
      dayKey: bounds.dayKey,
      runId: args.runId,
      feature: args.feature,
      model,
      inputTokens: 0,
      outputTokens: 0,
      costCents: 0,
      status: "reserved",
      reservedCents: reserveCents,
    });

    await ctx.db.patch("usageDailyTotals", dailyTotal._id, {
      reservedCents: roundCents(dailyTotal.reservedCents + reserveCents),
      updatedAt: now,
    });

    return {
      ok: true as const,
      usageId,
      model,
      reservedCents: reserveCents,
      maxOutputTokens,
    };
  },
});

export const settleHostBudget = internalMutation({
  args: {
    usageId: v.id("usage"),
    inputTokens: v.number(),
    outputTokens: v.number(),
    nowMs: v.optional(v.number()),
  },
  returns: v.object({
    costCents: v.number(),
  }),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("usage", args.usageId);
    if (!row) {
      return { costCents: 0 };
    }
    if (row.status !== "reserved") {
      return { costCents: row.costCents };
    }

    const now = args.nowMs ?? Date.now();
    const model = resolveHostModel(row.model);
    const inputTokens = Math.max(0, Math.floor(args.inputTokens));
    const outputTokens = Math.max(0, Math.floor(args.outputTokens));
    // Never cap actual cost down to reservedCents: any overshoot is fully counted against cap.
    const costCents = calculateHostCostCents(model, inputTokens, outputTokens);
    await ctx.db.patch("usage", row._id, {
      inputTokens,
      outputTokens,
      costCents,
      status: "settled",
      settledAt: now,
    });

    const bounds = getNewYorkDayBoundsMs(row.ts);
    const dayKey = row.dayKey ?? bounds.dayKey;
    const dailyTotal = await getGlobalDailyTotalIfExists(ctx, dayKey);
    if (dailyTotal) {
      const reservedAmt = row.reservedCents ?? 0;
      await ctx.db.patch("usageDailyTotals", dailyTotal._id, {
        reservedCents: roundCents(
          Math.max(0, dailyTotal.reservedCents - reservedAmt),
        ),
        spentCents: roundCents(dailyTotal.spentCents + costCents),
        updatedAt: now,
      });
    } else {
      await getOrCreateGlobalDailyTotal(ctx, dayKey, bounds, now);
    }

    return { costCents };
  },
});

/**
 * Fallback settlement used when a request was already dispatched to Anthropic and the stream,
 * chunk write, or normal settlement fails — settles at `reservedCents` rather than releasing $0.
 */
export const settleHostAtReserved = internalMutation({
  args: {
    usageId: v.id("usage"),
    nowMs: v.optional(v.number()),
  },
  returns: v.object({
    costCents: v.number(),
  }),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("usage", args.usageId);
    if (!row) {
      return { costCents: 0 };
    }
    if (row.status !== "reserved") {
      return { costCents: row.costCents };
    }
    const now = args.nowMs ?? Date.now();
    return { costCents: await settleUsageRowAtReserved(ctx, row, now) };
  },
});

/** Settles one `reserved` usage row at its reserved amount and moves the daily total to match. */
async function settleUsageRowAtReserved(
  ctx: MutationCtx,
  row: Doc<"usage">,
  now: number,
): Promise<number> {
  const settledCents = roundCents(row.reservedCents ?? 0);
  await ctx.db.patch("usage", row._id, {
    costCents: settledCents,
    status: "settled",
    settledAt: now,
  });

  const bounds = getNewYorkDayBoundsMs(row.ts);
  const dayKey = row.dayKey ?? bounds.dayKey;
  const dailyTotal = await getGlobalDailyTotalIfExists(ctx, dayKey);
  if (dailyTotal) {
    await ctx.db.patch("usageDailyTotals", dailyTotal._id, {
      reservedCents: roundCents(
        Math.max(0, dailyTotal.reservedCents - settledCents),
      ),
      spentCents: roundCents(dailyTotal.spentCents + settledCents),
      updatedAt: now,
    });
  } else {
    await getOrCreateGlobalDailyTotal(ctx, dayKey, bounds, now);
  }
  return settledCents;
}

/** Dry-mode smoke runs used this prefix; before bug B was fixed they wrote real usage rows. */
const DRY_SMOKE_RUN_PREFIX = "dry-smoke-";

/**
 * Bug B cleanup (`npx convex run host:cleanupDryRunUsage '{"apply":true}'`): removes one New York
 * day's `dry-smoke-*` usage rows (default today) and rewrites that day's global total from the
 * remaining rows (settled and legacy rows as spent, `reserved` rows at their reservation), which also
 * clears any drift between the total and its rows. Idempotent. With `apply: false` it only reports.
 */
export const cleanupDryRunUsage = internalMutation({
  args: { dayKey: v.optional(v.string()), apply: v.optional(v.boolean()) },
  returns: v.object({
    dayKey: v.string(),
    dryRows: v.number(),
    dryCents: v.number(),
    rows: v.number(),
    rowsSpentCents: v.number(),
    rowsReservedCents: v.number(),
    totalBefore: v.union(v.null(), v.object({ spentCents: v.number(), reservedCents: v.number() })),
    totalAfter: v.union(v.null(), v.object({ spentCents: v.number(), reservedCents: v.number() })),
    applied: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const today = getNewYorkDayBoundsMs(now);
    const dayKey = args.dayKey ?? today.dayKey;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: "dayKey must be YYYY-MM-DD" });
    }
    const noon = nyWallToMs(dayKey, 12, 0);
    if (noon === null) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: "dayKey is not a calendar day" });
    }
    const bounds = getNewYorkDayBoundsMs(noon);
    const usageRows = await ctx.db
      .query("usage")
      .withIndex("by_ts", (q) => q.gte("ts", bounds.startMs).lt("ts", bounds.endMs))
      .take(2000);
    const dry = usageRows.filter((r) => r.runId.startsWith(DRY_SMOKE_RUN_PREFIX));
    let dryCents = 0;
    let spent = 0;
    let reserved = 0;
    for (const r of usageRows) {
      const isDry = r.runId.startsWith(DRY_SMOKE_RUN_PREFIX);
      const rowSpent = r.status === "settled" || r.status === undefined ? r.costCents : 0;
      const rowReserved = r.status === "reserved" ? (r.reservedCents ?? 0) : 0;
      if (isDry) dryCents += rowSpent + rowReserved;
      else {
        spent += rowSpent;
        reserved += rowReserved;
      }
    }
    const totals = await ctx.db
      .query("usageDailyTotals")
      .withIndex("by_dayKey", (q) => q.eq("dayKey", dayKey))
      .take(50);
    const totalBefore =
      totals.length > 0
        ? {
            spentCents: roundCents(totals.reduce((a, r) => a + r.spentCents, 0)),
            reservedCents: roundCents(totals.reduce((a, r) => a + r.reservedCents, 0)),
          }
        : null;
    const after = { spentCents: roundCents(spent), reservedCents: roundCents(reserved) };
    if (args.apply === true) {
      for (const r of dry) await ctx.db.delete("usage", r._id);
      const globalRow = totals.find((r) => r.roomId === undefined) ?? null;
      for (const r of totals) if (r !== globalRow) await ctx.db.delete("usageDailyTotals", r._id);
      if (globalRow) {
        await ctx.db.patch("usageDailyTotals", globalRow._id, { ...after, updatedAt: now });
      } else if (totals.length > 0 || usageRows.length > dry.length) {
        await ctx.db.insert("usageDailyTotals", { dayKey, ...after, updatedAt: now });
      }
    }
    return {
      dayKey,
      dryRows: dry.length,
      dryCents: roundCents(dryCents),
      rows: usageRows.length,
      rowsSpentCents: roundCents(
        usageRows.reduce((a, r) => a + (r.status === "settled" || r.status === undefined ? r.costCents : 0), 0),
      ),
      rowsReservedCents: roundCents(
        usageRows.reduce((a, r) => a + (r.status === "reserved" ? (r.reservedCents ?? 0) : 0), 0),
      ),
      totalBefore,
      totalAfter: args.apply === true ? after : totalBefore,
      applied: args.apply === true,
    };
  },
});

/** Audit #9: Host text for a run the reaper had to stop. */
export const HOST_REAPED_TEXT = "Host stopped before finishing. Try again.";

/**
 * Audit #9: scheduled `HOST_REAPER_DELAY_MS` after a Host run's thinking message is written. A run
 * that is still `thinking` or `streaming` by then died (Node actions stop at 10 minutes; a deploy
 * or crash skips `finally`): its message and presence rest, and its `reserved` usage rows settle at
 * the reserved amount (the request may have reached Anthropic, so never released at $0). A run that
 * finished is left alone.
 */
export const reapHostRun = internalMutation({
  args: {
    roomId: v.id("rooms"),
    messageId: v.id("messages"),
    runId: v.string(),
  },
  returns: v.object({ settled: v.number(), rested: v.boolean() }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("usage")
      .withIndex("by_runId", (q) => q.eq("runId", args.runId))
      .take(50);
    let settled = 0;
    for (const row of rows) {
      if (row.status !== "reserved") continue;
      await settleUsageRowAtReserved(ctx, row, now);
      settled += 1;
    }
    const msg = await ctx.db.get("messages", args.messageId);
    const live = msg !== null && (msg.status === "thinking" || msg.status === "streaming");
    if (msg && live && msg.roomId === args.roomId) {
      const text = msg.text.trim().length > 0 ? msg.text : HOST_REAPED_TEXT;
      await ctx.db.patch("messages", msg._id, {
        status: "resting",
        text: text.slice(0, MAX_MESSAGE_CHARS),
        hasControlChars: hasControlOrBidiChars(text),
      });
      await setParticipantPresence(ctx, {
        roomId: args.roomId,
        participant: "host",
        state: "resting",
        messageId: msg._id,
        now,
      });
    }
    return { settled, rested: live };
  },
});

export const releaseHostBudget = internalMutation({
  args: {
    usageId: v.id("usage"),
    nowMs: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("usage", args.usageId);
    if (row && row.status === "reserved") {
      const now = args.nowMs ?? Date.now();
      const reservedAmt = row.reservedCents ?? 0;
      await ctx.db.patch("usage", row._id, {
        status: "released",
        costCents: 0,
        settledAt: now,
      });
      const bounds = getNewYorkDayBoundsMs(row.ts);
      const dayKey = row.dayKey ?? bounds.dayKey;
      const dailyTotal = await getGlobalDailyTotalIfExists(ctx, dayKey);
      if (dailyTotal) {
        await ctx.db.patch("usageDailyTotals", dailyTotal._id, {
          reservedCents: roundCents(
            Math.max(0, dailyTotal.reservedCents - reservedAmt),
          ),
          updatedAt: now,
        });
      }
    }
    return null;
  },
});

export const appendHostChunk = internalMutation({
  args: {
    roomId: v.id("rooms"),
    messageId: v.id("messages"),
    chunk: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!args.chunk) return null;
    const msg = await ctx.db.get("messages", args.messageId);
    if (!msg || msg.roomId !== args.roomId) return null;
    const nextText = `${msg.text}${args.chunk}`.slice(0, MAX_MESSAGE_CHARS);
    await ctx.db.patch("messages", msg._id, {
      text: nextText,
      status: "streaming",
      hasControlChars: hasControlOrBidiChars(nextText),
    });
    await setParticipantPresence(ctx, {
      roomId: args.roomId,
      participant: "host",
      state: "streaming",
      messageId: msg._id,
    });
    return null;
  },
});

export const finishHostRun = internalMutation({
  args: {
    roomId: v.id("rooms"),
    messageId: v.id("messages"),
    fallbackText: v.optional(v.string()),
    artifactId: v.optional(v.id("artifacts")),
    artifactVersion: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    const msg = await ctx.db.get("messages", args.messageId);
    if (msg && msg.roomId === args.roomId) {
      const finalText =
        msg.text.trim().length > 0
          ? msg.text
          : (args.fallbackText ?? "Done.").slice(0, MAX_MESSAGE_CHARS);
      await ctx.db.patch("messages", msg._id, {
        text: finalText,
        status: "done",
        hasControlChars: hasControlOrBidiChars(finalText),
        ...(args.artifactId !== undefined ? { artifactId: args.artifactId } : {}),
        ...(args.artifactVersion !== undefined
          ? { artifactVersion: args.artifactVersion }
          : {}),
      });
    }
    await setParticipantPresence(ctx, {
      roomId: args.roomId,
      participant: "host",
      state: "done",
      messageId: args.messageId,
      now,
    });
    return null;
  },
});

/**
 * B5: true once the owner has switched the old 06:00/22:00 Today brief cron
 * off (`settings.todayBriefCronOff`). Absent or false keeps the existing behaviour.
 */
export const isTodayBriefCronOff = internalQuery({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const settings = await getGlobalSettings(ctx);
    return settings?.todayBriefCronOff === true;
  },
});

/** Checks whether the scheduled Today cron should run BEFORE claiming a slot or posting (main room only). */
export const checkTodayCronEligibility = internalQuery({
  args: {
    slotKey: v.string(),
    nowMs: v.number(),
  },
  returns: v.object({
    eligible: v.boolean(),
    reason: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const room = await getMainRoom(ctx);
    const settings = await getGlobalSettings(ctx);
    const hostParticipant = await getParticipantByHandle(ctx, "host");

    if (hostHasEnded(readHostEndsAt(), args.nowMs)) {
      return { eligible: false, reason: "ended" };
    }

    const maker = settings?.maker ?? "host";
    if (maker !== "host") {
      return { eligible: false, reason: "maker_is_agent" };
    }

    if (
      !(settings?.hostEnabled ?? true) ||
      hostParticipant?.paused ||
      (room !== null && !isRoomMember(room, "host"))
    ) {
      return { eligible: false, reason: "disabled" };
    }

    if (settings?.roomPaused || room?.paused) {
      return { eligible: false, reason: "room_paused" };
    }

    const existingRun = await ctx.db
      .query("cronRuns")
      .withIndex("by_key_and_slotKey", (q) =>
        q.eq("key", "today").eq("slotKey", args.slotKey),
      )
      .unique();
    if (existingRun) {
      return { eligible: false, reason: "already_ran_for_slot" };
    }

    const dailyCapCents = Math.max(
      0,
      Math.min(
        settings?.hostDailyCapCents ?? DEFAULT_HOST_DAILY_CAP_CENTS,
        DEFAULT_HOST_DAILY_CAP_CENTS,
      ),
    );
    const spend = await computeTodaySpend(ctx, args.nowMs);
    if (spend.spentTodayCents + spend.reservedTodayCents >= dailyCapCents) {
      return { eligible: false, reason: "cap_reached" };
    }

    return { eligible: true };
  },
});

/** Deduplicates scheduled Today brief runs per NY calendar slot (`YYYY-MM-DD:06` or `:22`). */
export const claimTodayCronSlot = internalMutation({
  args: {
    slotKey: v.string(),
    nowMs: v.optional(v.number()),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("cronRuns")
      .withIndex("by_key_and_slotKey", (q) =>
        q.eq("key", "today").eq("slotKey", args.slotKey),
      )
      .unique();
    if (existing) return false;
    await ctx.db.insert("cronRuns", {
      key: "today",
      slotKey: args.slotKey,
      ranAt: args.nowMs ?? Date.now(),
    });
    return true;
  },
});

// ---------------------------------------------------------------------------
// Host server-side tool implementations (strictly 6 tools; no outbound tools)
// ---------------------------------------------------------------------------

export const toolReadRoom = internalQuery({
  args: {
    roomId: v.id("rooms"),
    since: v.optional(v.number()),
    limit: v.optional(v.number()),
    agent: v.optional(participantHandleValidator),
  },
  returns: v.object({
    untrusted_data_notice: v.string(),
    next_cursor: v.number(),
    error: v.optional(v.string()),
    messages: v.array(
      v.object({
        id: v.string(),
        seq: v.number(),
        author: participantHandleValidator,
        author_type: v.union(v.literal("human"), v.literal("agent")),
        text: v.string(),
        artifact_id: v.union(v.string(), v.null()),
        created_at: v.number(),
        at: v.optional(v.string()),
      }),
    ),
  }),
  handler: async (ctx, args) => {
    const since =
      args.since !== undefined && Number.isInteger(args.since) && args.since >= 0
        ? args.since
        : 0;
    const room = await ctx.db.get("rooms", args.roomId);
    if (!room || room.archivedAt !== undefined || !isRoomMember(room, "host")) {
      return {
        untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
        next_cursor: since,
        error: "Host is not a member of this room",
        messages: [],
      };
    }
    const limit = clampInteger(args.limit, { min: 1, max: 50, fallback: 30 });

    // Audit #24: the shared agent read path (no hidden, no aside).
    const rows = await agentVisibleMessages(ctx, args.roomId, {
      reader: "host",
      ...(args.agent !== undefined ? { author: args.agent } : {}),
      afterSeq: since,
    })
      .order("asc")
      .take(limit);

    const last = rows[rows.length - 1];
    const isHidden = hiddenArtifactLookup(ctx, "host");
    const hiddenIds = new Set<string>();
    for (const m of rows) if (m.artifactId !== undefined && (await isHidden(m.artifactId))) hiddenIds.add(m.artifactId);
    return {
      untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
      next_cursor: last ? last.seq : since,
      messages: rows.map((m) => ({
        id: m._id,
        seq: m.seq,
        author: m.author,
        author_type: m.authorType,
        text: stripHiddenCharsForModel(m.text),
        artifact_id: m.artifactId !== undefined && !hiddenIds.has(m.artifactId) ? m.artifactId : null,
        created_at: m.createdAt,
        // Audit #11: New York wall-clock time for the model.
        at: formatNewYorkLocal(m.createdAt),
      })),
    };
  },
});

export const toolListArtifacts = internalQuery({
  args: {
    roomId: v.id("rooms"),
    kind: v.optional(allArtifactKindValidator),
    author: v.optional(participantHandleValidator),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    untrusted_data_notice: v.string(),
    error: v.optional(v.string()),
    artifacts: v.array(
      v.object({
        id: v.string(),
        title: v.string(),
        kind: allArtifactKindValidator,
        author: v.union(participantHandleValidator, v.literal("parley")),
        current_version: v.number(),
        slug: v.union(v.string(), v.null()),
        updated_at: v.number(),
      }),
    ),
  }),
  handler: async (ctx, args) => {
    const room = await ctx.db.get("rooms", args.roomId);
    if (!room || room.archivedAt !== undefined || !isRoomMember(room, "host")) {
      return {
        untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
        error: "Host is not a member of this room",
        artifacts: [],
      };
    }
    const limit = clampInteger(args.limit, { min: 1, max: 50, fallback: 20 });
    const rows =
      args.kind !== undefined
        ? await ctx.db
            .query("artifacts")
            .withIndex("by_roomId_and_kind", (q) =>
              q.eq("roomId", args.roomId).eq("kind", args.kind!),
            )
            .order("desc")
            .take(limit)
        : await ctx.db
            .query("artifacts")
            .withIndex("by_roomId_and_updatedAt", (q) =>
              q.eq("roomId", args.roomId),
            )
            .order("desc")
            .take(limit);

    const visible = [];
    for (const r of rows) if (await agentMaySeeArtifact(ctx, r, "host")) visible.push(r);
    const filtered =
      args.author !== undefined
        ? visible.filter((r) => (r.resultCardOf !== undefined ? "parley" : r.author) === args.author)
        : visible;

    return {
      untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
      artifacts: filtered.map((a) => ({
        id: a._id,
        title: a.title,
        kind: a.kind,
        // TB4 review S3: a task's result card is Parley's, never served to the model as the owner's.
        author: a.resultCardOf !== undefined ? ("parley" as const) : a.author,
        current_version: a.currentVersion,
        slug: a.slug ?? null,
        updated_at: a.updatedAt,
      })),
    };
  },
});

export const toolGetArtifactMeta = internalQuery({
  args: {
    roomId: v.id("rooms"),
    artifactId: v.string(),
  },
  returns: v.union(
    v.null(),
    v.object({
      id: v.id("artifacts"),
      title: v.string(),
      kind: allArtifactKindValidator,
      author: v.union(participantHandleValidator, v.literal("parley")),
      currentVersion: v.number(),
      slug: v.union(v.string(), v.null()),
      ticks: v.record(v.string(), v.boolean()),
      storageId: v.union(v.id("_storage"), v.null()),
      inlineContent: v.union(v.string(), v.null()),
      url: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    const room = await ctx.db.get("rooms", args.roomId);
    if (!room || room.archivedAt !== undefined || !isRoomMember(room, "host")) {
      return null;
    }
    const normalized = ctx.db.normalizeId("artifacts", args.artifactId);
    if (!normalized) return null;
    const art = await ctx.db.get("artifacts", normalized);
    if (!art || art.roomId !== args.roomId || !(await agentMaySeeArtifact(ctx, art, "host"))) return null;
    const latest = await ctx.db
      .query("artifactVersions")
      .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id))
      .order("desc")
      .take(1);
    const ver = latest[0];
    return {
      id: art._id,
      title: art.title,
      kind: art.kind,
      author: art.resultCardOf !== undefined ? ("parley" as const) : art.author,
      currentVersion: art.currentVersion,
      slug: art.slug ?? null,
      ticks: art.ticks ?? {},
      storageId: ver?.storageId ?? null,
      inlineContent: ver?.content ?? null,
      url: ver?.url ?? null,
    };
  },
});

async function evictExcessVersions(
  ctx: MutationCtx,
  roomId: Id<"rooms">,
  artifactId: Id<"artifacts">,
): Promise<void> {
  const allVersions = await ctx.db
    .query("artifactVersions")
    .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", artifactId))
    .order("asc")
    .take(MAX_ARTIFACT_VERSIONS_KEPT + 10);

  if (allVersions.length <= MAX_ARTIFACT_VERSIONS_KEPT) return;
  const toEvict = allVersions.slice(
    0,
    allVersions.length - MAX_ARTIFACT_VERSIONS_KEPT,
  );
  for (const oldVer of toEvict) {
    await ctx.db.delete("artifactVersions", oldVer._id);
    await deleteAgentExcerpt(ctx, oldVer._id);
    if (oldVer.storageId) {
      await deleteStorageIfUnreferenced(ctx, oldVer.storageId, roomId);
    }
    // B8: its thumbnail goes too, unless another version (a revert) still points at it.
    if (oldVer.thumbStorageId) {
      await deleteStorageIfUnreferenced(ctx, oldVer.thumbStorageId, roomId);
    }
  }
}

export const toolCreateArtifact = internalMutation({
  args: {
    roomId: v.id("rooms"),
    runMessageId: v.id("messages"),
    title: v.string(),
    content: v.string(),
    slug: v.optional(v.literal("today")),
    askId: v.optional(v.id("asks")),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      artifactId: v.id("artifacts"),
      version: v.number(),
      title: v.string(),
      sha256: v.string(),
      sizeBytes: v.number(),
    }),
    v.object({
      ok: v.literal(false),
      error: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const trimmedTitle = args.title.trim();
    if (!trimmedTitle || trimmedTitle.length > MAX_ARTIFACT_TITLE_CHARS) {
      return {
        ok: false as const,
        error: `Title must be 1..${MAX_ARTIFACT_TITLE_CHARS} chars`,
      };
    }
    const contentCheck = validateArtifactContent("blocks", args.content);
    if (!contentCheck.ok) {
      return {
        ok: false as const,
        error: `${contentCheck.error}: ${contentCheck.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`,
      };
    }

    const now = Date.now();
    const room = await ctx.db.get("rooms", args.roomId);
    if (!room || room.archivedAt !== undefined || !isRoomMember(room, "host")) {
      return { ok: false as const, error: "Host is not a member of this room" };
    }
    const headroom = await checkRoomStorageHeadroom(
      ctx,
      room,
      contentCheck.sizeBytes,
    );
    if (!headroom.ok) {
      return {
        ok: false as const,
        error: "Room 500 MB storage limit reached",
      };
    }

    // Tasks TB3 review B1: the `today` slug never lands on a task's document (checked before anything is stored).
    if (args.slug === "today") {
      const slugRow = await ctx.db
        .query("artifacts")
        .withIndex("by_roomId_and_slug", (q) => q.eq("roomId", args.roomId).eq("slug", "today"))
        .unique();
      if (slugRow && slugRow.taskId !== undefined) {
        return { ok: false as const, error: "Artifact not found in room" };
      }
    }

    const hostParticipant = await getParticipantByHandle(ctx, "host");
    const runMsg = await ctx.db.get("messages", args.runMessageId);
    const sha256 = await sha256Hex(contentCheck.canonicalContent);
    const mime = ARTIFACT_MIME_BY_KIND.blocks;
    const storageId = await ctx.storage.store(
      new Blob([contentCheck.canonicalContent], { type: mime }),
    );
    await recordRoomStorageDelta(ctx, args.roomId, contentCheck.sizeBytes);
    const titleHasControl = hasControlOrBidiChars(trimmedTitle);
    const hasControlChars =
      titleHasControl || hasControlOrBidiChars(contentCheck.canonicalContent);

    // If slug === "today", upsert the single `today` artifact so ticks persist across rebuilds.
    let existingToday: Doc<"artifacts"> | null = null;
    if (args.slug === "today") {
      existingToday = await ctx.db
        .query("artifacts")
        .withIndex("by_roomId_and_slug", (q) =>
          q.eq("roomId", args.roomId).eq("slug", "today"),
        )
        .unique();
    }

    let artifactId: Id<"artifacts">;
    let versionNumber: number;
    if (existingToday) {
      artifactId = existingToday._id;
      versionNumber = existingToday.currentVersion + 1;
      await ctx.db.patch("artifacts", artifactId, {
        title: trimmedTitle,
        currentVersion: versionNumber,
        hasControlChars: titleHasControl,
        updatedAt: now,
      });
    } else {
      versionNumber = 1;
      artifactId = await ctx.db.insert("artifacts", {
        roomId: args.roomId,
        author: "host",
        ...(hostParticipant ? { authorId: hostParticipant._id } : {}),
        title: trimmedTitle,
        kind: "blocks",
        currentVersion: 1,
        ...(args.slug !== undefined ? { slug: args.slug } : {}),
        hasControlChars: titleHasControl,
        untrusted: false,
        createdAt: now,
        updatedAt: now,
      });
    }

    const newVersionId = await ctx.db.insert("artifactVersions", {
      artifactId,
      n: versionNumber,
      kind: "blocks",
      title: trimmedTitle,
      storageId,
      mime,
      size: contentCheck.sizeBytes,
      sha256,
      madeBy: "host",
      messageId: args.runMessageId,
      ...(runMsg ? { seq: runMsg.seq } : {}),
      hasControlChars,
      untrusted: false,
      ...ledeField("blocks", contentCheck.canonicalContent),
      createdAt: now,
    });
    await writeAgentExcerpt(ctx, newVersionId, agentExcerptOf("blocks", contentCheck.canonicalContent));
    await ctx.db.patch(
      "artifacts",
      artifactId,
      documentVersionPatch(existingToday ?? { author: "host" }, "host", versionNumber, now),
    );

    await evictExcessVersions(ctx, args.roomId, artifactId);

    if (runMsg && runMsg.roomId === args.roomId) {
      await ctx.db.patch("messages", runMsg._id, {
        artifactId,
        artifactVersion: versionNumber,
      });
    }

    if (args.askId) {
      const ask = await ctx.db.get("asks", args.askId);
      if (ask && ask.roomId === args.roomId) {
        await ctx.db.patch("asks", ask._id, {
          compareArtifactId: artifactId,
          updatedAt: now,
        });
      }
    }

    return {
      ok: true as const,
      artifactId,
      version: versionNumber,
      title: trimmedTitle,
      sha256,
      sizeBytes: contentCheck.sizeBytes,
    };
  },
});

export const toolUpdateArtifact = internalMutation({
  args: {
    roomId: v.id("rooms"),
    runMessageId: v.id("messages"),
    artifactId: v.string(),
    title: v.optional(v.string()),
    content: v.string(),
    // Audit #23: the run's feature; only a "today" run may rewrite the Today brief.
    feature: v.optional(v.string()),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      artifactId: v.id("artifacts"),
      version: v.number(),
      title: v.string(),
      sha256: v.string(),
      sizeBytes: v.number(),
    }),
    v.object({
      ok: v.literal(false),
      error: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const room = await ctx.db.get("rooms", args.roomId);
    if (!room || room.archivedAt !== undefined || !isRoomMember(room, "host")) {
      return { ok: false as const, error: "Host is not a member of this room" };
    }
    const normalized = ctx.db.normalizeId("artifacts", args.artifactId);
    if (!normalized) {
      return { ok: false as const, error: "Artifact not found" };
    }
    const art = await ctx.db.get("artifacts", normalized);
    if (!art || art.roomId !== args.roomId || !(await agentMaySeeArtifact(ctx, art, "host"))) {
      return { ok: false as const, error: "Artifact not found in room" };
    }
    if (art.kind !== "blocks") {
      return {
        ok: false as const,
        error: "Host can only update blocks artifacts",
      };
    }
    // Tasks TB4 review B1: a task's result card is written by Parley only.
    if (art.resultCardOf !== undefined) {
      return { ok: false as const, error: "RESULT_CARD: a task's result card is written by Parley only." };
    }
    if (art.author !== "host" && art.slug !== "today") {
      return {
        ok: false as const,
        error: "Host cannot overwrite another participant's artifact",
      };
    }
    if (art.slug === "today" && args.feature !== undefined && args.feature !== "today") {
      return {
        ok: false as const,
        error: "Only the Today run may change the Today brief.",
      };
    }

    const nextTitle = (args.title ?? art.title).trim();
    if (!nextTitle || nextTitle.length > MAX_ARTIFACT_TITLE_CHARS) {
      return {
        ok: false as const,
        error: `Title must be 1..${MAX_ARTIFACT_TITLE_CHARS} chars`,
      };
    }

    const contentCheck = validateArtifactContent("blocks", args.content);
    if (!contentCheck.ok) {
      return {
        ok: false as const,
        error: `${contentCheck.error}: ${contentCheck.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`,
      };
    }

    const now = Date.now();
    const headroom = await checkRoomStorageHeadroom(
      ctx,
      room,
      contentCheck.sizeBytes,
    );
    if (!headroom.ok) {
      return {
        ok: false as const,
        error: "Room 500 MB storage limit reached",
      };
    }

    const versionNumber = art.currentVersion + 1;
    const runMsg = await ctx.db.get("messages", args.runMessageId);
    const sha256 = await sha256Hex(contentCheck.canonicalContent);
    const mime = ARTIFACT_MIME_BY_KIND.blocks;
    const storageId = await ctx.storage.store(
      new Blob([contentCheck.canonicalContent], { type: mime }),
    );
    await recordRoomStorageDelta(ctx, args.roomId, contentCheck.sizeBytes);
    const titleHasControl = hasControlOrBidiChars(nextTitle);
    const hasControlChars =
      titleHasControl || hasControlOrBidiChars(contentCheck.canonicalContent);

    await ctx.db.patch("artifacts", art._id, {
      title: nextTitle,
      currentVersion: versionNumber,
      hasControlChars: titleHasControl,
      updatedAt: now,
    });

    const nextVersionId = await ctx.db.insert("artifactVersions", {
      artifactId: art._id,
      n: versionNumber,
      kind: "blocks",
      title: nextTitle,
      storageId,
      mime,
      size: contentCheck.sizeBytes,
      sha256,
      madeBy: "host",
      messageId: args.runMessageId,
      ...(runMsg ? { seq: runMsg.seq } : {}),
      hasControlChars,
      untrusted: false,
      ...ledeField("blocks", contentCheck.canonicalContent),
      createdAt: now,
    });
    await writeAgentExcerpt(ctx, nextVersionId, agentExcerptOf("blocks", contentCheck.canonicalContent));
    await ctx.db.patch("artifacts", art._id, documentVersionPatch(art, "host", versionNumber, now));

    await evictExcessVersions(ctx, args.roomId, art._id);

    if (runMsg && runMsg.roomId === args.roomId) {
      await ctx.db.patch("messages", runMsg._id, {
        artifactId: art._id,
        artifactVersion: versionNumber,
      });
    }

    return {
      ok: true as const,
      artifactId: art._id,
      version: versionNumber,
      title: nextTitle,
      sha256,
      sizeBytes: contentCheck.sizeBytes,
    };
  },
});

export const toolProposeAction = internalMutation({
  args: {
    roomId: v.id("rooms"),
    runMessageId: v.id("messages"),
    type: v.union(
      v.literal("ping_agent"),
      v.literal("ask_everyone"),
      v.literal("post_as_owner"),
    ),
    payloadJson: v.string(),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      actionId: v.id("actions"),
      type: v.string(),
    }),
    v.object({
      ok: v.literal(false),
      error: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const room = await ctx.db.get("rooms", args.roomId);
    if (!room || room.archivedAt !== undefined || !isRoomMember(room, "host")) {
      return { ok: false as const, error: "Host is not a member of this room" };
    }

    let rawPayload: unknown;
    try {
      rawPayload = JSON.parse(args.payloadJson);
    } catch {
      return { ok: false as const, error: "Invalid JSON payload" };
    }
    const parsed = hostProposeActionInputSchema.safeParse({
      type: args.type,
      payload: rawPayload,
    });
    if (!parsed.success) {
      return {
        ok: false as const,
        error: `Invalid action payload: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
      };
    }

    const canonicalPayload = JSON.stringify(parsed.data.payload);
    const membershipDenial = getActionMembershipDenial(room, {
      type: parsed.data.type,
      payload: canonicalPayload,
      proposedBy: "host",
    });
    if (membershipDenial) {
      return { ok: false as const, error: membershipDenial };
    }

    const actionId = await insertPendingAction(ctx, {
      roomId: args.roomId,
      type: parsed.data.type,
      payload: canonicalPayload,
      proposedBy: "host",
      messageId: args.runMessageId,
    });

    return {
      ok: true as const,
      actionId,
      type: parsed.data.type,
    };
  },
});
