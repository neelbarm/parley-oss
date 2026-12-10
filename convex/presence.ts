/**
 * Ownership: Live per-participant thinking/streaming presence state (`convex/presence.ts`).
 * Host writes thinking -> streaming -> done (or resting); agents get thinking when they fetch
 * after a mention and clear on post or after 2 minutes.
 */

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { isAddressedForUse } from "./loopRules";
import { ownerQuery } from "./ownerGuard";
import {
  agentVisibleMessages,
  getGlobalSettings,
  getParticipantByHandle,
  getRoomMembers,
  resolveOwnerRoomQuery,
  roomMessages,
} from "./room";
import {
  agentHandleValidator,
  participantHandleValidator,
  presenceStateValidator,
  replyModeValidator,
} from "./schema";
import { PRESENCE_WINDOWS } from "@parley/core";
import {
  AGENT_HANDLES,
  DEFAULT_REPLY_MODE,
  PRESENCE_THINKING_TTL_MS,
  RATE_LIMITS,
  SCHEMA_V2_LIMITS,
  type AgentHandle,
  type ParticipantHandle,
  type PresenceState,
} from "./validation";

export async function setParticipantPresence(
  ctx: MutationCtx,
  params: {
    roomId: Id<"rooms">;
    participant: ParticipantHandle;
    state: PresenceState;
    messageId?: Id<"messages">;
    now?: number;
    ttlMs?: number;
  },
): Promise<void> {
  const now = params.now ?? Date.now();
  const expiresAt = params.ttlMs !== undefined ? now + params.ttlMs : undefined;
  const existing = await ctx.db
    .query("presence")
    .withIndex("by_roomId_and_participant", (q) =>
      q.eq("roomId", params.roomId).eq("participant", params.participant),
    )
    .unique();

  if (existing) {
    await ctx.db.patch("presence", existing._id, {
      state: params.state,
      messageId: params.messageId,
      updatedAt: now,
      expiresAt,
    });
  } else {
    await ctx.db.insert("presence", {
      roomId: params.roomId,
      participant: params.participant,
      state: params.state,
      ...(params.messageId !== undefined ? { messageId: params.messageId } : {}),
      updatedAt: now,
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    });
  }

  if (params.ttlMs !== undefined && params.ttlMs > 0) {
    await ctx.scheduler.runAfter(
      params.ttlMs,
      internal.presence.clearIfExpired,
      {
        roomId: params.roomId,
        participant: params.participant,
        expectedUpdatedAt: now,
      },
    );
  }
}

/** Clears a timed agent `thinking` state after 2 minutes unless superseded by a newer update. */
export const clearIfExpired = internalMutation({
  args: {
    roomId: v.id("rooms"),
    participant: participantHandleValidator,
    expectedUpdatedAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("presence")
      .withIndex("by_roomId_and_participant", (q) =>
        q.eq("roomId", args.roomId).eq("participant", args.participant),
      )
      .unique();
    if (
      row &&
      row.state === "thinking" &&
      row.updatedAt === args.expectedUpdatedAt
    ) {
      await ctx.db.patch("presence", row._id, {
        state: "idle",
        messageId: undefined,
        expiresAt: undefined,
        updatedAt: Date.now(),
      });
    }
    return null;
  },
});

/** Live subscription for per-participant thinking/streaming/done/resting state. */
export const list = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
  },
  returns: v.array(
    v.object({
      participant: participantHandleValidator,
      state: presenceStateValidator,
      messageId: v.union(v.id("messages"), v.null()),
      updatedAt: v.number(),
      expiresAt: v.union(v.number(), v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    if (!room) return [];
    const rows = await ctx.db
      .query("presence")
      .withIndex("by_roomId", (q) => q.eq("roomId", room._id))
      .take(20);
    return rows.map((r) => ({
      participant: r.participant,
      state: r.state,
      messageId: r.messageId ?? null,
      updatedAt: r.updatedAt,
      expiresAt: r.expiresAt ?? null,
    }));
  },
});

// ---------------------------------------------------------------------------------------------
// B3: `agentState` (gateway facts for presence)
// ---------------------------------------------------------------------------------------------

export type AgentActivityKind = "read" | "checkin" | "post" | "refusal";

/**
 * Records what the gateway just saw an agent do, at most once per 30 s per agent per kind. The row
 * is per agent (not per room), so the limit also holds across rooms. Reads, check-ins, posts and
 * refusals each keep their own window: a read can never swallow the refusal that follows it, but a
 * burst of any one kind is one write per 30 s. A post resets the refusal streak; reads do not (an
 * agent that reads fine while every post is refused is exactly the case the streak exists for).
 */
export async function noteAgentActivity(
  ctx: MutationCtx,
  agent: AgentHandle,
  kind: AgentActivityKind,
  now: number,
  refusalCode?: string,
): Promise<void> {
  const rows = await ctx.db
    .query("agentState")
    .withIndex("by_participant", (q) => q.eq("participant", agent))
    .take(1);
  const row = rows[0];
  const interval = SCHEMA_V2_LIMITS.agentStateWriteIntervalMs;
  const last =
    kind === "read"
      ? row?.lastReadAt
      : kind === "checkin"
        ? row?.lastCheckInAt
        : kind === "post"
          ? row?.lastPostAt
          : row?.lastRefusalAt;
  // A post that ends a refusal streak is always written, so a successful post inside the 30 s
  // window cannot leave a false "refused three times in a row" behind (B3 review #5).
  const resetsStreak = kind === "post" && (row?.refusalStreak ?? 0) > 0;
  if (!resetsStreak && last !== undefined && now - last < interval && now >= last) return;

  const prevActivity =
    row === undefined
      ? undefined
      : Math.max(row.lastReadAt ?? -Infinity, row.lastCheckInAt ?? -Infinity);
  const patch: {
    lastReadAt?: number;
    lastCheckInAt?: number;
    lastPostAt?: number;
    lastRefusalAt?: number;
    lastRefusalCode?: string;
    refusalStreak?: number;
    readGapsMs?: number[];
    updatedAt: number;
  } = { updatedAt: now };
  if (kind === "read" || kind === "checkin") {
    if (kind === "read") patch.lastReadAt = now;
    else patch.lastCheckInAt = now;
    // Only a gap between visits counts: check_in then read_messages a second later is one visit,
    // and recording that 1 s would halve the median (B3 review #2).
    if (
      prevActivity !== undefined &&
      Number.isFinite(prevActivity) &&
      now - prevActivity >= PRESENCE_WINDOWS.minGapMs
    ) {
      patch.readGapsMs = [...(row?.readGapsMs ?? []), now - prevActivity].slice(
        -SCHEMA_V2_LIMITS.agentReadGapsKept,
      );
    }
  } else if (kind === "post") {
    patch.lastPostAt = now;
    patch.refusalStreak = 0;
  } else {
    patch.lastRefusalAt = now;
    patch.lastRefusalCode = (refusalCode ?? "REFUSED").slice(0, 64);
    patch.refusalStreak = (row?.refusalStreak ?? 0) + 1;
  }

  if (row) {
    await ctx.db.patch("agentState", row._id, patch);
  } else {
    await ctx.db.insert("agentState", {
      participant: agent,
      refusalStreak: 0,
      readGapsMs: [],
      ...patch,
    });
  }
}

const presenceFactsValidator = v.object({
  participant: agentHandleValidator,
  displayName: v.string(),
  mode: v.union(v.literal("connected"), v.literal("ping"), v.literal("paste")),
  agentPaused: v.boolean(),
  roomPaused: v.boolean(),
  replyMode: replyModeValidator,
  role: v.union(v.string(), v.null()),
  addressed: v.boolean(),
  cooldownUntil: v.union(v.number(), v.null()),
  lastReadAt: v.union(v.number(), v.null()),
  /** Agent-wide latest read (any room); `lastReadAt` is this room's (its cursor's last move). */
  lastReadAnywhereAt: v.union(v.number(), v.null()),
  lastCheckInAt: v.union(v.number(), v.null()),
  lastPostAt: v.union(v.number(), v.null()),
  readGapsMs: v.array(v.number()),
  cursorSeq: v.number(),
  ownerLastSeq: v.number(),
  ownerUnread: v.number(),
  hasFloor: v.boolean(),
  /** When the floor lapses (compare with the client clock), or null. */
  floorUntil: v.union(v.number(), v.null()),
  roomName: v.string(),
  /** Posts in the minute that started `cooldownUntil` (0 when none). */
  cooldownPosts: v.number(),
  refusalStreak: v.number(),
  lastRefusalCode: v.union(v.string(), v.null()),
  lastRefusalAt: v.union(v.number(), v.null()),
  repeatedPost: v.boolean(),
});

/**
 * The facts `derivePresence` (core) needs, one row per agent member of the room. The owner's app
 * calls `derivePresence(facts)` with its own clock. Host is not included: it does not poll.
 */
export const forRoom = ownerQuery({
  args: { roomId: v.optional(v.id("rooms")) },
  returns: v.array(presenceFactsValidator),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    if (!room) return [];
    const settings = await getGlobalSettings(ctx);
    const roomPaused = room.paused === true || (settings?.roomPaused ?? false);
    const members = getRoomMembers(room).filter((h): h is AgentHandle =>
      (AGENT_HANDLES as readonly string[]).includes(h),
    );

    // B12 review: the owner's words to the agents only, through the agent read path. An aside (and a task
    // card) is a row no agent can read, so it must never leave an agent "behind".
    // The owner's rows are never sealed, so the reader does not change which rows count.
    const ownerLast = await agentVisibleMessages(ctx, room._id, { reader: "host", author: "owner" })
      .order("desc")
      .take(1);
    const ownerLastSeq = ownerLast[0]?.seq ?? 0;

    const out = [];
    for (const agent of members) {
      const participant = await getParticipantByHandle(ctx, agent);
      const member = await ctx.db
        .query("roomMembers")
        .withIndex("by_roomId_and_participant", (q) =>
          q.eq("roomId", room._id).eq("participant", agent),
        )
        .unique();
      const replyMode = member?.replyMode ?? DEFAULT_REPLY_MODE;
      const state = (
        await ctx.db
          .query("agentState")
          .withIndex("by_participant", (q) => q.eq("participant", agent))
          .take(1)
      )[0];
      const cursor = await ctx.db
        .query("cursors")
        .withIndex("by_roomId_and_participant", (q) =>
          q.eq("roomId", room._id).eq("participant", agent),
        )
        .unique();
      const cursorSeq = cursor?.lastSeq ?? 0;
      const ownerUnread =
        ownerLastSeq > cursorSeq
          ? (
              await agentVisibleMessages(ctx, room._id, { reader: agent, author: "owner", afterSeq: cursorSeq }).take(50)
            ).length
          : 0;
      // Visible posts only: a duplicate the owner hid does not raise the repeat flag (B3 review #8).
      const lastPosts = await roomMessages(ctx, room._id, { author: agent, visibleOnly: true })
        .order("desc")
        .take(2);
      // Sitting out for the cooldown only after the per-minute limit (4 posts in a minute), as
      // The presence sentence words it. The plain 20 s spacing after one post is not shown (no flicker).
      // Times only: the client compares them with its own clock (B3 review #4).
      const recentPosts = await ctx.db
        .query("rateEvents")
        .withIndex("by_participant_and_roomId_and_bucket_and_ts", (q) =>
          q.eq("participant", agent).eq("roomId", room._id).eq("bucket", "post"),
        )
        .order("desc")
        .take(RATE_LIMITS.postPerMin);
      const newestPost = recentPosts[0];
      const burstStart = recentPosts[RATE_LIMITS.postPerMin - 1];
      const burst =
        newestPost !== undefined &&
        burstStart !== undefined &&
        newestPost.ts - burstStart.ts <= 60_000;
      const cooldownEnd = burst
        ? Math.max(newestPost.ts + RATE_LIMITS.postCooldownMs, burstStart.ts + 60_000)
        : null;
      const floor = await ctx.db
        .query("presence")
        .withIndex("by_roomId_and_participant", (q) =>
          q.eq("roomId", room._id).eq("participant", agent),
        )
        .unique();
      const holdsFloor =
        floor !== null && (floor.state === "thinking" || floor.state === "streaming");
      const floorUntil = holdsFloor
        ? (floor.expiresAt ?? floor.updatedAt + PRESENCE_THINKING_TTL_MS)
        : null;
      // Kept for older readers: the server's view when the query last ran. Use `floorUntil`.
      const hasFloor = floorUntil !== null && floorUntil > Date.now();

      const addressed =
        replyMode === "mentioned"
          ? await isAddressedForUse(ctx, { room, agent, replyMode })
          : true;
      const first = lastPosts[0];
      const second = lastPosts[1];
      out.push({
        participant: agent,
        displayName: participant?.displayName ?? agent,
        mode: participant?.mode ?? "connected",
        agentPaused: participant?.paused ?? false,
        roomPaused,
        replyMode,
        role: member?.role ?? null,
        addressed,
        cooldownUntil: cooldownEnd,
        cooldownPosts: burst ? RATE_LIMITS.postPerMin : 0,
        lastReadAt: cursor?.updatedAt ?? null,
        lastReadAnywhereAt: state?.lastReadAt ?? null,
        lastCheckInAt: state?.lastCheckInAt ?? null,
        lastPostAt: first?.createdAt ?? state?.lastPostAt ?? null,
        readGapsMs: state?.readGapsMs ?? [],
        cursorSeq,
        ownerLastSeq,
        ownerUnread,
        hasFloor,
        floorUntil,
        roomName: room.name,
        refusalStreak: state?.refusalStreak ?? 0,
        lastRefusalCode: state?.lastRefusalCode ?? null,
        lastRefusalAt: state?.lastRefusalAt ?? null,
        repeatedPost:
          first !== undefined &&
          second !== undefined &&
          first.text.trim().length > 0 &&
          first.text.trim() === second.text.trim(),
      });
    }
    return out;
  },
});
