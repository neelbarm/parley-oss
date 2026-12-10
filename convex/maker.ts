/**
 * Ownership: Owner Maker API (`convex/maker.ts`): Make (blocks artifacts from selected
 * messages), agent-routed Make drafts when Host is off (`prepareAgentMake`), and Today brief refresh.
 */

import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import { checkHostAvailability, insertHostThinkingMessage } from "./host";
import {
  getGlobalSettings,
  agentMayReadMessage,
  resolveOwnerRoomMutation,
  resolveOwnerRoomQuery,
} from "./room";
import { makeKindValidator } from "./schema";
import {
  hostHasEnded,
  readHostEndsAt,
  PING_FIXED_TEXT,
  buildAgentMakeDraft,
  buildAgentTodayDraft,
  ownerMakeInputSchema,
  type MakerOption,
} from "./validation";

/** Why Host did not run, returned with an agent-routed draft so the client can say so (same set as `asks.compare` and Pull to-dos). */
const hostUnavailableReasonValidator = v.union(
  v.literal("ended"),
  v.literal("disabled"),
  v.literal("maker_is_agent"),
  v.literal("host_not_in_room"),
  v.literal("host_paused"),
  v.literal("room_paused"),
  v.literal("missing_key"),
  v.literal("cap_reached"),
);

function effectiveAgentMaker(maker: MakerOption): "duet" | "muse" {
  return maker === "muse" ? "muse" : "duet";
}

/**
 * Generates a blocks artifact from selected messages via Host (when it is on)
 * or returns an agent-routed draft for the owner's tap (when Host is off or Maker != Host).
 */
export const make = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    kind: makeKindValidator,
    messageIds: v.array(v.id("messages")),
    instructions: v.optional(v.string()),
  },
  returns: v.union(
    v.object({
      mode: v.literal("host"),
      target: v.literal("host"),
      messageId: v.id("messages"),
      runId: v.string(),
    }),
    v.object({
      mode: v.literal("agent_required"),
      target: v.union(v.literal("duet"), v.literal("muse")),
      displayName: v.string(),
      title: v.string(),
      draftText: v.string(),
      topic: v.string(),
      sourceSeqs: v.array(v.number()),
      // Why Host did not run (additive).
      reason: v.optional(hostUnavailableReasonValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const parsed = ownerMakeInputSchema.safeParse({
      kind: args.kind,
      messageIds: args.messageIds,
      instructions: args.instructions,
    });
    if (!parsed.success) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Invalid make request",
      });
    }

    const now = Date.now();
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const settings = await getGlobalSettings(ctx);
    if (!settings) {
      throw new Error("Settings missing");
    }

    const uniqueIds: Id<"messages">[] = [];
    const seen = new Set<string>();
    const sourceSeqs: number[] = [];
    for (const id of args.messageIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const msg = await ctx.db.get("messages", id);
      // B12: the owner's aside and an answer still sealed in a blind ask are never a source (Host or an agent
      // would read them); they answer as a missing message.
      if (!msg || msg.roomId !== room._id || !agentMayReadMessage(msg, "host")) {
        throw new ConvexError({
          code: "NOT_FOUND",
          message: "Selected message not found in room",
        });
      }
      uniqueIds.push(id);
      sourceSeqs.push(msg.seq);
    }
    sourceSeqs.sort((a, b) => a - b);

    const hostExpired = hostHasEnded(readHostEndsAt(), now);
    if (hostExpired && (settings.hostEnabled || settings.maker === "host")) {
      await ctx.db.patch("settings", settings._id, {
        hostEnabled: false,
        maker: settings.maker === "host" ? "duet" : settings.maker,
        updatedAt: now,
      });
    }

    // The same predicate as Pull to-dos and Compare (on, Maker is Host, in the room, not paused, key set,
    // under the $2/day ledger): a tap that cannot run Host starts no run that rests at once, and says why.
    const availability = await checkHostAvailability(ctx, room, now);

    if (availability.ok) {
      const runId = `make-${now}-${Math.random().toString(36).slice(2, 8)}`;
      const { messageId } = await insertHostThinkingMessage(ctx, {
        room,
        now,
        topic: `make:${parsed.data.kind}`,
        runId,
      });
      await ctx.scheduler.runAfter(0, internal.hostActions.runHost, {
        roomId: room._id,
        runId,
        messageId,
        feature: "make",
        makeKind: parsed.data.kind,
        sourceMessageIds: uniqueIds,
        ...(parsed.data.instructions
          ? { instructions: parsed.data.instructions }
          : {}),
      });
      return {
        mode: "host" as const,
        target: "host" as const,
        messageId,
        runId,
      };
    }

    const agentMaker = effectiveAgentMaker(
      hostExpired && settings.maker === "host" ? "duet" : settings.maker,
    );
    const draft = buildAgentMakeDraft({
      maker: agentMaker,
      kind: parsed.data.kind,
      sourceSeqs,
      instructions: parsed.data.instructions,
    });
    return {
      mode: "agent_required" as const,
      target: draft.target,
      displayName: draft.displayName,
      title: draft.title,
      draftText: draft.draftText,
      topic: `make:${parsed.data.kind}`,
      sourceSeqs,
      reason: availability.reason,
    };
  },
});

/**
 * Pure read-only draft builder for agent-routed Make (used when Host is off or Maker != Host).
 * Never sends a message automatically — the client places `draftText` in the composer for the owner's tap.
 */
export const prepareAgentMake = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
    kind: makeKindValidator,
    messageIds: v.array(v.id("messages")),
    instructions: v.optional(v.string()),
  },
  returns: v.object({
    target: v.union(v.literal("duet"), v.literal("muse")),
    displayName: v.string(),
    kind: makeKindValidator,
    title: v.string(),
    draftText: v.string(),
    topic: v.string(),
    sourceSeqs: v.array(v.number()),
    pingFixedText: v.string(),
  }),
  handler: async (ctx, args) => {
    const parsed = ownerMakeInputSchema.safeParse({
      kind: args.kind,
      messageIds: args.messageIds,
      instructions: args.instructions,
    });
    if (!parsed.success) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Invalid make draft request",
      });
    }
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    const settings = await getGlobalSettings(ctx);
    const sourceSeqs: number[] = [];

    if (room) {
      for (const id of args.messageIds) {
        const msg = await ctx.db.get("messages", id);
        if (msg && msg.roomId === room._id && agentMayReadMessage(msg, "host")) {
          sourceSeqs.push(msg.seq);
        }
      }
      sourceSeqs.sort((a, b) => a - b);
    }

    const agentMaker = effectiveAgentMaker(settings?.maker ?? "duet");
    const draft = buildAgentMakeDraft({
      maker: agentMaker,
      kind: parsed.data.kind,
      sourceSeqs,
      instructions: parsed.data.instructions,
    });

    return {
      target: draft.target,
      displayName: draft.displayName,
      kind: parsed.data.kind,
      title: draft.title,
      draftText: draft.draftText,
      topic: `make:${parsed.data.kind}`,
      sourceSeqs,
      pingFixedText: PING_FIXED_TEXT,
    };
  },
});

/** Triggers an on-demand Today brief refresh via Host (or returns an agent draft when Host is off). */
export const refreshToday = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
  },
  returns: v.union(
    v.object({
      mode: v.literal("host"),
      target: v.literal("host"),
      messageId: v.id("messages"),
      runId: v.string(),
    }),
    v.object({
      mode: v.literal("agent_required"),
      target: v.union(v.literal("duet"), v.literal("muse")),
      displayName: v.string(),
      draftText: v.string(),
      topic: v.string(),
      // Why Host did not run (additive).
      reason: v.optional(hostUnavailableReasonValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    if (room.slug !== "main") {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: "Today brief is available in the main room only.",
      });
    }
    const settings = await getGlobalSettings(ctx);
    const hostExpired = hostHasEnded(readHostEndsAt(), now);

    if (
      settings &&
      hostExpired &&
      (settings.hostEnabled || settings.maker === "host")
    ) {
      await ctx.db.patch("settings", settings._id, {
        hostEnabled: false,
        maker: settings.maker === "host" ? "duet" : settings.maker,
        updatedAt: now,
      });
    }

    const availability = await checkHostAvailability(ctx, room, now);

    if (availability.ok) {
      const runId = `today-${now}-${Math.random().toString(36).slice(2, 8)}`;
      const { messageId } = await insertHostThinkingMessage(ctx, {
        room,
        now,
        topic: "today",
        runId,
      });
      await ctx.scheduler.runAfter(0, internal.hostActions.runHost, {
        roomId: room._id,
        runId,
        messageId,
        feature: "today",
      });
      return {
        mode: "host" as const,
        target: "host" as const,
        messageId,
        runId,
      };
    }

    const agentMaker = effectiveAgentMaker(settings?.maker ?? "duet");
    const draft = buildAgentTodayDraft(agentMaker);
    return {
      mode: "agent_required" as const,
      target: draft.target,
      displayName: draft.displayName,
      draftText: draft.draftText,
      topic: "rundown",
      reason: availability.reason,
    };
  },
});
