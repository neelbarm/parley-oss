/**
 * Ownership: Session-checked Owner API for multiple group chats / rooms (`convex/rooms.ts`).
 * Supports listing active and archived rooms, creating rooms (max 20 active, unique slugs,
 * validated handles/names/purposes), updating rooms (incl. schema v2 guidance), and
 * archiving/unarchiving (main protected).
 */

import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { settlePendingToolCallRow } from "./connectionsModel";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import { withdrawOpenQuestions } from "./questions";
import {
  closeSettledBlindAsks,
  countUnreadMessagesCapped,
  ensureRoomAndParticipants,
  generateUniqueRoomSlug,
  getActionPayloadTargets,
  getGlobalSettings,
  getRoomMembers,
  getRoomOrder,
  listActiveRoomsOrdered,
  roomMessages,
} from "./room";
import { deleteRoomMemberSettings } from "./roomMembers";
import { releaseHeldJobs } from "./runnerQueue";
import { participantHandleValidator } from "./schema";
import {
  AGENT_HANDLES,
  MAX_ACTIVE_ROOMS,
  SCHEMA_V2_LIMITS,
  ownerRoomCreateInputSchema,
  ownerRoomUpdateInputSchema,
  type AgentHandle,
  type RoomMemberHandle,
} from "./validation";

const lastMessageValidator = v.union(
  v.null(),
  v.object({
    author: participantHandleValidator,
    preview: v.string(),
    createdAt: v.number(),
    hasArtifact: v.boolean(),
    // B12: the latest row is the owner's aside (drawn with the lock).
    aside: v.boolean(),
    // Why it would alert (MAC11 review), from the row already read: no extra read. A reply to the owner needs
    // the replied-to row, so it is not here; the Mac alerts that one as a plain message.
    mentionsOwner: v.boolean(),
    isQuestion: v.boolean(),
    isRundown: v.boolean(),
    /** The owner's own paste of an agent's words: never alerts. */
    pasted: v.boolean(),
    // MAC13: the card of an approval (stamped by `insertPendingAction`). The approval alerts once, as Needs you, from
    // `today.get`; the card must not alert again as a message. Optional so the shape only grows.
    approvalCard: v.optional(v.boolean()),
    // MAC13: Host is still writing it (thinking or streaming). A client waits for the words, as the open room does, so a run
    // that proposes an action is known as its card before anything alerts.
    inProgress: v.optional(v.boolean()),
  }),
);

// Schema v2, additive on every room shape: owner guidance served to agents as owner text.
const guidanceFields = {
  guidance: v.union(v.string(), v.null()),
  guidanceUpdatedAt: v.union(v.number(), v.null()),
};

function guidanceOf(room: Doc<"rooms">) {
  return {
    guidance: room.guidance ?? null,
    guidanceUpdatedAt: room.guidanceUpdatedAt ?? null,
  };
}

const roomSummaryValidator = v.object({
  id: v.id("rooms"),
  slug: v.string(),
  name: v.string(),
  purpose: v.union(v.string(), v.null()),
  members: v.array(v.string()),
  // Audit #16: the effective pause (this room's flag or the global pause) ...
  paused: v.boolean(),
  // ... and whether the global pause is the reason (additive).
  globalPaused: v.optional(v.boolean()),
  order: v.number(),
  ...guidanceFields,
  ledgerArtifactId: v.union(v.id("artifacts"), v.null()),
  unreadCount: v.number(),
  unreadCapped: v.boolean(),
  lastMessage: lastMessageValidator,
});

const archivedRoomSummaryValidator = v.object({
  id: v.id("rooms"),
  slug: v.string(),
  name: v.string(),
  purpose: v.union(v.string(), v.null()),
  members: v.array(v.string()),
  paused: v.boolean(),
  order: v.number(),
  ...guidanceFields,
  ledgerArtifactId: v.union(v.id("artifacts"), v.null()),
  archivedAt: v.number(),
  lastMessage: lastMessageValidator,
});

const roomMutationReturnValidator = v.object({
  id: v.id("rooms"),
  slug: v.string(),
  name: v.string(),
  purpose: v.union(v.string(), v.null()),
  members: v.array(v.string()),
  paused: v.boolean(),
  order: v.number(),
  ...guidanceFields,
  ledgerArtifactId: v.union(v.id("artifacts"), v.null()),
  archivedAt: v.union(v.number(), v.null()),
});

function dedupeMembers(members: readonly RoomMemberHandle[]): RoomMemberHandle[] {
  const seen = new Set<RoomMemberHandle>();
  const out: RoomMemberHandle[] = [];
  for (const m of members) {
    if (!seen.has(m)) {
      seen.add(m);
      out.push(m);
    }
  }
  return out;
}

function buildPreview(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 120);
}

async function getRoomLastMessage(ctx: QueryCtx, room: Doc<"rooms">) {
  const latestRows = await roomMessages(ctx, room._id, { visibleOnly: true })
    .order("desc")
    .take(1);
  const latest = latestRows[0];
  if (!latest) return null;
  return {
    author: latest.author,
    preview: buildPreview(latest.text),
    createdAt: latest.createdAt,
    hasArtifact: latest.artifactId !== undefined,
    aside: latest.aside === true,
    mentionsOwner: latest.mentions.includes("owner"),
    isQuestion: latest.questionId !== undefined,
    isRundown: latest.topic === "rundown",
    pasted: latest.via === "paste",
    approvalCard: latest.approvalCard === true,
    inProgress: latest.status === "thinking" || latest.status === "streaming",
  };
}

async function getOwnerUnreadCount(
  ctx: QueryCtx,
  room: Doc<"rooms">,
): Promise<{ unreadCount: number; unreadCapped: boolean }> {
  const cursor = await ctx.db
    .query("cursors")
    .withIndex("by_roomId_and_participant", (q) =>
      q.eq("roomId", room._id).eq("participant", "owner"),
    )
    .unique();
  const lastReadSeq = cursor?.lastSeq ?? 0;

  const { count, capped } = await countUnreadMessagesCapped(
    ctx,
    room._id,
    lastReadSeq,
    "owner",
  );
  return { unreadCount: count, unreadCapped: capped };
}

export const list = ownerQuery({
  args: {},
  returns: v.array(roomSummaryValidator),
  handler: async (ctx) => {
    const active = await listActiveRoomsOrdered(ctx, MAX_ACTIVE_ROOMS + 1);
    const globalPaused = (await getGlobalSettings(ctx))?.roomPaused ?? false;

    return await Promise.all(
      active.map(async (room) => {
        const [{ unreadCount, unreadCapped }, lastMessage] = await Promise.all([
          getOwnerUnreadCount(ctx, room),
          getRoomLastMessage(ctx, room),
        ]);
        return {
          id: room._id,
          slug: room.slug,
          name: room.name,
          purpose: room.purpose ?? null,
          members: getRoomMembers(room),
          paused: room.paused || globalPaused,
          globalPaused,
          order: getRoomOrder(room),
          ...guidanceOf(room),
          ledgerArtifactId: room.ledgerArtifactId ?? null,
          unreadCount,
          unreadCapped,
          lastMessage,
        };
      }),
    );
  },
});

export const listArchived = ownerQuery({
  // `before` pages older rows: pass the oldest `archivedAt` of the previous page (inclusive, so
  // rows sharing a millisecond are never skipped; callers de-duplicate by id).
  args: { before: v.optional(v.number()) },
  returns: v.array(archivedRoomSummaryValidator),
  handler: async (ctx, args) => {
    const before = args.before;
    const archived = await ctx.db
      .query("rooms")
      .withIndex("by_archivedAt", (q) =>
        before === undefined
          ? q.gte("archivedAt", 0)
          : q.gte("archivedAt", 0).lte("archivedAt", before),
      )
      .order("desc")
      .take(100);

    return await Promise.all(
      archived.map(async (room) => ({
        id: room._id,
        slug: room.slug,
        name: room.name,
        purpose: room.purpose ?? null,
        members: getRoomMembers(room),
        paused: room.paused,
        order: getRoomOrder(room),
        ...guidanceOf(room),
        ledgerArtifactId: room.ledgerArtifactId ?? null,
        archivedAt: room.archivedAt!,
        lastMessage: await getRoomLastMessage(ctx, room),
      })),
    );
  },
});

export const create = ownerMutation({
  args: {
    name: v.string(),
    purpose: v.optional(v.string()),
    members: v.array(v.string()),
  },
  returns: roomMutationReturnValidator,
  handler: async (ctx, args) => {
    const parsed = ownerRoomCreateInputSchema.safeParse({
      name: args.name,
      ...(args.purpose !== undefined ? { purpose: args.purpose } : {}),
      members: args.members,
    });
    if (!parsed.success) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Invalid room payload (name 1-40 chars, purpose <= 280 chars, valid member handles)",
      });
    }

    await ensureRoomAndParticipants(ctx);

    const activeRooms = await listActiveRoomsOrdered(ctx, MAX_ACTIVE_ROOMS + 1);
    if (activeRooms.length >= MAX_ACTIVE_ROOMS) {
      throw new ConvexError({
        code: "MAX_ROOMS_REACHED",
        message: `At most ${MAX_ACTIVE_ROOMS} active rooms are allowed`,
      });
    }

    const maxOrder = activeRooms.reduce(
      (max, r) => Math.max(max, getRoomOrder(r)),
      0,
    );
    const slug = await generateUniqueRoomSlug(ctx, parsed.data.name);
    const cleanPurpose =
      parsed.data.purpose !== undefined && parsed.data.purpose.length > 0
        ? parsed.data.purpose
        : undefined;
    const members = dedupeMembers(parsed.data.members);
    const now = Date.now();
    const order = maxOrder + 1;

    const id = await ctx.db.insert("rooms", {
      slug,
      name: parsed.data.name,
      members,
      ...(cleanPurpose !== undefined ? { purpose: cleanPurpose } : {}),
      order,
      nextSeq: 1,
      paused: false,
      storageBytes: 0,
      createdAt: now,
      updatedAt: now,
    });

    return {
      id,
      slug,
      name: parsed.data.name,
      purpose: cleanPurpose ?? null,
      members,
      paused: false,
      order,
      guidance: null,
      guidanceUpdatedAt: null,
      ledgerArtifactId: null,
      archivedAt: null,
    };
  },
});

export const update = ownerMutation({
  args: {
    roomId: v.id("rooms"),
    name: v.optional(v.string()),
    purpose: v.optional(v.union(v.string(), v.null())),
    members: v.optional(v.array(v.string())),
    order: v.optional(v.number()),
    paused: v.optional(v.boolean()),
    // Schema v2. Omitted leaves guidance unchanged; null or "" clears it.
    guidance: v.optional(v.union(v.string(), v.null())),
  },
  returns: roomMutationReturnValidator,
  handler: async (ctx, args) => {
    const parsed = ownerRoomUpdateInputSchema.safeParse({
      ...(args.name !== undefined ? { name: args.name } : {}),
      ...(args.purpose !== undefined ? { purpose: args.purpose } : {}),
      ...(args.members !== undefined ? { members: args.members } : {}),
      ...(args.order !== undefined ? { order: args.order } : {}),
      ...(args.paused !== undefined ? { paused: args.paused } : {}),
      ...(args.guidance !== undefined ? { guidance: args.guidance } : {}),
    });
    if (!parsed.success) {
      const guidanceIssue = parsed.error.issues.some((i) => i.path[0] === "guidance");
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: guidanceIssue
          ? `Guidance must be at most ${SCHEMA_V2_LIMITS.roomGuidanceChars} characters of plain text`
          : "Invalid room update payload",
      });
    }

    await ensureRoomAndParticipants(ctx);
    const room = await ctx.db.get("rooms", args.roomId);
    if (!room) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Room not found",
      });
    }
    if (room.archivedAt !== undefined) {
      throw new ConvexError({
        code: "ROOM_ARCHIVED",
        message: "Cannot update an archived room; unarchive it first",
      });
    }

    const now = Date.now();
    const prevMembers = getRoomMembers(room);
    const nextName = parsed.data.name ?? room.name;
    const nextMembers =
      parsed.data.members !== undefined
        ? dedupeMembers(parsed.data.members)
        : prevMembers;
    const nextOrder = parsed.data.order ?? getRoomOrder(room);
    const nextPaused = parsed.data.paused ?? room.paused;
    let nextPurpose = room.purpose;
    if (parsed.data.purpose !== undefined) {
      if (parsed.data.purpose === null || parsed.data.purpose.length === 0) {
        nextPurpose = undefined;
      } else {
        nextPurpose = parsed.data.purpose;
      }
    }
    let nextGuidance = room.guidance;
    let nextGuidanceUpdatedAt = room.guidanceUpdatedAt;
    let guidanceChanged = false;
    if (parsed.data.guidance !== undefined) {
      const cleaned =
        parsed.data.guidance === null || parsed.data.guidance.length === 0
          ? undefined
          : parsed.data.guidance;
      if (cleaned !== room.guidance) {
        nextGuidance = cleaned;
        nextGuidanceUpdatedAt = now;
        guidanceChanged = true;
      }
    }

    await ctx.db.patch("rooms", room._id, {
      name: nextName,
      members: nextMembers,
      purpose: nextPurpose,
      order: nextOrder,
      paused: nextPaused,
      ...(guidanceChanged
        ? { guidance: nextGuidance, guidanceUpdatedAt: nextGuidanceUpdatedAt }
        : {}),
      updatedAt: now,
    });

    // Runner jobs held for a paused room are freed the moment it is resumed (TB6 review S2).
    if (room.paused && !nextPaused) await releaseHeldJobs(ctx);

    const removed = prevMembers.filter((m) => !nextMembers.includes(m));
    if (removed.length > 0) {
      // B12 review: a blind ask that now waits on nobody still in the room reveals at once.
      const updatedRoom = await ctx.db.get("rooms", room._id);
      if (updatedRoom) await closeSettledBlindAsks(ctx, updatedRoom, now);
      // A removed agent's role and reply mode go with it; re-adding starts from the defaults.
      await deleteRoomMemberSettings(ctx, room._id, removed);
      // Its open question cards can no longer be answered by anyone it could hear: free its slots.
      await withdrawOpenQuestions(ctx, {
        roomId: room._id,
        agents: removed.filter((m): m is AgentHandle => (AGENT_HANDLES as readonly string[]).includes(m)),
      });
      const removedSet = new Set<string>(removed);
      const hasAnyAgent = AGENT_HANDLES.some((h) => nextMembers.includes(h));
      const pendingQuery = ctx.db
        .query("actions")
        .withIndex("by_roomId_and_status", (q) =>
          q.eq("roomId", room._id).eq("status", "pending"),
        );
      for await (const action of pendingQuery) {
        const { targets, hasExplicitTargets } = getActionPayloadTargets(
          action.type,
          action.payload,
        );
        const shouldExpire =
          removedSet.has(action.proposedBy) ||
          targets.some((t) => removedSet.has(t)) ||
          (action.type === "ask_everyone" && !hasExplicitTargets && !hasAnyAgent);
        if (shouldExpire) {
          await ctx.db.patch("actions", action._id, {
            status: "expired",
            resolvedAt: now,
          });
          if (action.type === "mcp_tool_call") await settlePendingToolCallRow(ctx, action._id, "expired");
        }
      }
    }

    return {
      id: room._id,
      slug: room.slug,
      name: nextName,
      purpose: nextPurpose ?? null,
      members: nextMembers,
      paused: nextPaused,
      order: nextOrder,
      guidance: nextGuidance ?? null,
      guidanceUpdatedAt: nextGuidanceUpdatedAt ?? null,
      ledgerArtifactId: room.ledgerArtifactId ?? null,
      archivedAt: null,
    };
  },
});

export const archive = ownerMutation({
  args: {
    roomId: v.id("rooms"),
  },
  returns: v.object({
    roomId: v.id("rooms"),
    archivedAt: v.number(),
  }),
  handler: async (ctx, args) => {
    await ensureRoomAndParticipants(ctx);
    const room = await ctx.db.get("rooms", args.roomId);
    if (!room) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Room not found",
      });
    }
    if (room.slug === "main") {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: "The main room cannot be archived",
      });
    }
    if (room.archivedAt !== undefined) {
      return { roomId: room._id, archivedAt: room.archivedAt };
    }
    const now = Date.now();
    await ctx.db.patch("rooms", room._id, {
      archivedAt: now,
      updatedAt: now,
    });
    // An archived room is read-only history: its open question cards would hold slots for 72 hours.
    await withdrawOpenQuestions(ctx, { roomId: room._id });
    return { roomId: room._id, archivedAt: now };
  },
});

export const unarchive = ownerMutation({
  args: {
    roomId: v.id("rooms"),
  },
  returns: v.object({
    roomId: v.id("rooms"),
    unarchived: v.boolean(),
  }),
  handler: async (ctx, args) => {
    await ensureRoomAndParticipants(ctx);
    const room = await ctx.db.get("rooms", args.roomId);
    if (!room) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Room not found",
      });
    }
    if (room.archivedAt === undefined) {
      return { roomId: room._id, unarchived: false };
    }

    const activeRooms = await listActiveRoomsOrdered(ctx, MAX_ACTIVE_ROOMS + 1);
    if (activeRooms.length >= MAX_ACTIVE_ROOMS) {
      throw new ConvexError({
        code: "MAX_ROOMS_REACHED",
        message: `At most ${MAX_ACTIVE_ROOMS} active rooms are allowed`,
      });
    }

    await ctx.db.patch("rooms", room._id, {
      archivedAt: undefined,
      updatedAt: Date.now(),
    });
    return { roomId: room._id, unarchived: true };
  },
});
