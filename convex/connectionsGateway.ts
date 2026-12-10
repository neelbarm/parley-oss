/**
 * Ownership: Agent-gateway side of Connections (`convex/connectionsGateway.ts`).
 * `POST /mcp` `list_connections` / `call_connection` / `propose_connection_action` are
 * authenticated, room-scoped, membership-checked, metered like every other agent call, and
 * available only while the owner's "Agents can use connections" setting is on. This path never
 * reads `hostEnabled` / `HOST_ENDS_AT`, so it keeps working after Host is off.
 */

import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import { connectionsKeyConfigured } from "./connectionsCrypto";
import { agentsCanUseConnections } from "./connectionsModel";
import {
  authenticateAgentReadOnly,
  gatewayErrorReturn,
  meterAuthFailure,
  meterOutcome,
  resolveAgentTargetRoom,
} from "./gateway";
import { getMainRoom, getParticipantByHandle, isRoomEffectivelyPaused } from "./room";
import { getMemberReplyMode, isAddressedForUse } from "./loopRules";

/** Whether `tools/list` should advertise the connection tools. */
export const agentConnectionsAdvertised = internalQuery({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => connectionsKeyConfigured() && (await agentsCanUseConnections(ctx)),
});

export const authorizeAgentConnectionUse = internalMutation({
  args: {
    tokenHash: v.string(),
    room: v.optional(v.string()),
    scope: v.union(v.literal("chat:read"), v.literal("chat:post")),
    /** True for call_connection and propose_connection_action: a `mentioned` member needs an unlock, as for a post. */
    useGate: v.optional(v.boolean()),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      participant: v.union(
        v.literal("muse"),
        v.literal("instinct"),
        v.literal("dots"),
        v.literal("duet"),
      ),
      roomId: v.id("rooms"),
    }),
    gatewayErrorReturn,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const auth = await authenticateAgentReadOnly(ctx, args.tokenHash, args.scope);
    if (!auth.ok) return await meterAuthFailure(ctx, auth);

    const roomRes = await resolveAgentTargetRoom(ctx, args.room, auth.participant);
    const mainId = (await getMainRoom(ctx))?._id;
    if (!roomRes.ok) {
      return await meterOutcome(ctx, auth.participant, now, roomRes.failure, mainId);
    }
    const room = roomRes.room;
    const meterRoomId: Id<"rooms"> | undefined = room?._id ?? mainId;

    const refusal = (status: 403 | 404 | 409, code: string, error: string) =>
      meterOutcome(ctx, auth.participant, now, { ok: false as const, status, code, error }, meterRoomId);

    if (!room) return await refusal(404, "NOT_FOUND", "Room not found or you are not a member");
    // Review #18: archived rooms are read-only history; no connection use there.
    if (room.archivedAt !== undefined) return await refusal(409, "ROOM_ARCHIVED", "Room is archived.");
    if (!connectionsKeyConfigured() || !(await agentsCanUseConnections(ctx))) {
      return await refusal(403, "CONNECTIONS_OFF", "The owner hasn't let agents use connections.");
    }
    // Same pause rules as posting: a paused room or agent can't use connections either.
    if (await isRoomEffectivelyPaused(ctx, room)) {
      return await refusal(409, "ROOM_PAUSED", "Room is paused by the owner.");
    }
    const participantDoc = await getParticipantByHandle(ctx, auth.participant);
    if (participantDoc?.paused) {
      return await refusal(409, "PARTICIPANT_PAUSED", `Participant @${auth.participant} is paused by the owner.`);
    }
    // Schema v2: a muted member reads the room only, so it cannot use connections there either.
    if ((await getMemberReplyMode(ctx, room._id, auth.participant)) === "muted") {
      return await refusal(409, "REPLY_MODE_MUTED", `The owner has muted @${auth.participant} in this room, so it cannot use connections here.`);
    }
    // A `mentioned` member acts only when addressed since its last post (an @mention, a Reply to its slip,
    // an answer to its question), the same unlock a post needs; a connection call is a post-grade action.
    if (args.useGate === true) {
      const replyMode = await getMemberReplyMode(ctx, room._id, auth.participant);
      if (!(await isAddressedForUse(ctx, { room, agent: auth.participant, replyMode }))) {
        return await refusal(
          409,
          "REPLY_MODE_MENTIONED",
          `In this room the owner set @${auth.participant} to act only when @mentioned, and nobody has @mentioned @${auth.participant} since its last post, so it cannot use connections here yet. Wait for an @mention.`,
        );
      }
    }
    const ok = {
      ok: true as const,
      participant: auth.participant,
      roomId: room._id,
    };
    // Successful uses are metered on the same per-room read bucket as other agent reads.
    const metered = await meterOutcome(ctx, auth.participant, now, ok, room._id);
    return metered;
  },
});
