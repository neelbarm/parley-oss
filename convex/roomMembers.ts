/**
 * Ownership: Owner API for per-member room settings (`convex/roomMembers.ts`, schema v2).
 * Each agent in a room has a role word and a reply mode.
 * `rooms.members` stays the membership list; a missing row means no role and `after_owner`.
 */

import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import { getRoomMembers, resolveOwnerRoomMutation, resolveOwnerRoomQuery } from "./room";
import { agentHandleValidator, replyModeValidator } from "./schema";
import {
  AGENT_HANDLES,
  DEFAULT_REPLY_MODE,
  SCHEMA_V2_LIMITS,
  ownerRoomMemberSetInputSchema,
  type AgentHandle,
} from "./validation";

const memberSettingsValidator = v.object({
  participant: agentHandleValidator,
  role: v.union(v.string(), v.null()),
  replyMode: replyModeValidator,
  updatedAt: v.union(v.number(), v.null()),
});

function agentMembers(room: Doc<"rooms">): AgentHandle[] {
  const members = new Set<string>(getRoomMembers(room));
  return AGENT_HANDLES.filter((h) => members.has(h));
}

function toSettings(participant: AgentHandle, row: Doc<"roomMembers"> | null) {
  return {
    participant,
    role: row?.role ?? null,
    replyMode: row?.replyMode ?? DEFAULT_REPLY_MODE,
    updatedAt: row?.updatedAt ?? null,
  };
}

/** Deletes the settings rows of members who left a room (called by `rooms.update`). */
export async function deleteRoomMemberSettings(
  ctx: MutationCtx,
  roomId: Id<"rooms">,
  handles: readonly string[],
): Promise<void> {
  for (const handle of handles) {
    if (!(AGENT_HANDLES as readonly string[]).includes(handle)) continue;
    const row = await ctx.db
      .query("roomMembers")
      .withIndex("by_roomId_and_participant", (q) =>
        q.eq("roomId", roomId).eq("participant", handle as AgentHandle),
      )
      .unique();
    if (row) await ctx.db.delete("roomMembers", row._id);
  }
}

/** Role and reply mode of every agent in the room (omitted `roomId` = main), defaults filled in. */
export const list = ownerQuery({
  args: { roomId: v.optional(v.id("rooms")) },
  returns: v.array(memberSettingsValidator),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    if (!room) return [];
    const rows = await ctx.db
      .query("roomMembers")
      .withIndex("by_roomId_and_participant", (q) => q.eq("roomId", room._id))
      .take(AGENT_HANDLES.length * 2);
    const byHandle = new Map(rows.map((r) => [r.participant, r]));
    return agentMembers(room).map((h) => toSettings(h, byHandle.get(h) ?? null));
  },
});

/**
 * Sets an agent's role and/or reply mode in one room. Only the owner calls this. The agent must
 * be a member; archived rooms refuse. Null or "" clears the role.
 */
export const set = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    participant: v.string(),
    role: v.optional(v.union(v.string(), v.null())),
    replyMode: v.optional(v.string()),
  },
  returns: memberSettingsValidator,
  handler: async (ctx, args) => {
    const parsed = ownerRoomMemberSetInputSchema.safeParse({
      participant: args.participant,
      ...(args.role !== undefined ? { role: args.role } : {}),
      ...(args.replyMode !== undefined ? { replyMode: args.replyMode } : {}),
    });
    if (!parsed.success) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: `Pass an agent handle with a role (one line, at most ${SCHEMA_V2_LIMITS.memberRoleChars} characters), a reply mode (mentioned, after_owner or muted), or both`,
      });
    }
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const participant = parsed.data.participant;
    if (!agentMembers(room).includes(participant)) {
      throw new ConvexError({
        code: "NOT_A_MEMBER",
        message: `@${participant} is not a member of this room`,
      });
    }

    const existing = await ctx.db
      .query("roomMembers")
      .withIndex("by_roomId_and_participant", (q) =>
        q.eq("roomId", room._id).eq("participant", participant),
      )
      .unique();
    let role = existing?.role;
    if (parsed.data.role !== undefined) {
      role = parsed.data.role === null || parsed.data.role.length === 0 ? undefined : parsed.data.role;
    }
    const replyMode = parsed.data.replyMode ?? existing?.replyMode ?? DEFAULT_REPLY_MODE;
    const now = Date.now();

    if (existing) {
      await ctx.db.patch("roomMembers", existing._id, { role, replyMode, updatedAt: now });
    } else {
      await ctx.db.insert("roomMembers", {
        roomId: room._id,
        participant,
        ...(role !== undefined ? { role } : {}),
        replyMode,
        updatedAt: now,
      });
    }
    return { participant, role: role ?? null, replyMode, updatedAt: now };
  },
});
