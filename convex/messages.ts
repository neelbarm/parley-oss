/**
 * Ownership: Session-checked Owner API for room feed, sending messages, reactions, and read cursors (`convex/messages.ts`).
 */

import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { agentExcerptOf, writeAgentExcerpt } from "./agentExcerpts";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { hasConfiguredAnthropicKey, insertHostThinkingMessage } from "./host";
import { getMemberReplyMode } from "./loopRules";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import { setParticipantPresence } from "./presence";
import {
  answerQuestionByReply,
  questionViewValidator,
  toQuestionView,
  withdrawOpenQuestions,
} from "./questions";
import { recordRoomStorageDelta } from "./storageAccounting";
import {
  answerSealedFor,
  getGlobalSettings,
  getParticipantByHandle,
  insertRoomMessage,
  isRoomMember,
  isRoomRow,
  pickAskForAnswer,
  recordAskAnswer,
  resolveOwnerRoomMutation,
  resolveOwnerRoomQuery,
  resolveReplyToMessage,
  roomMessages,
} from "./room";
import {
  agentHandleValidator,
  messageStatusValidator,
  participantHandleValidator,
  reactionGlyphValidator,
  viaValidator,
} from "./schema";
import {
  ARTIFACT_MIME_BY_KIND,
  hostHasEnded,
  readHostEndsAt,
  MAKE_KINDS,
  MAX_EMOJI_CHARS,
  MAX_READ_LIMIT,
  PARTICIPANT_DEFAULTS,
  REACTION_GLYPHS,
  clampInteger,
  glyphForLegacyEmoji,
  hasControlOrBidiChars,
  isFiniteNumber,
  ownerPostAsAgentInputSchema,
  ownerSendMessageInputSchema,
  isEchoableOwnerEmoji,
  resolveOwnerReactionGlyph,
  sha256Hex,
  type MakeKind,
  type ParticipantHandle,
  type ReactionGlyph,
} from "./validation";

const reactionGroupValidator = v.object({
  emoji: v.string(),
  count: v.number(),
  participants: v.array(participantHandleValidator),
});

/** B4: reactions by glyph (closed set), with agents' notes. Old emoji-only rows read as their nearest glyph. */
const glyphGroupValidator = v.object({
  glyph: reactionGlyphValidator,
  participants: v.array(participantHandleValidator),
  notes: v.array(v.object({ participant: participantHandleValidator, note: v.string() })),
});

const ownerFeedMessageValidator = v.object({
  id: v.id("messages"),
  seq: v.number(),
  author: participantHandleValidator,
  authorType: v.union(v.literal("human"), v.literal("agent")),
  text: v.string(),
  replyTo: v.union(v.id("messages"), v.null()),
  mentions: v.array(participantHandleValidator),
  artifactId: v.union(v.id("artifacts"), v.null()),
  artifactVersion: v.union(v.number(), v.null()),
  askId: v.union(v.id("asks"), v.null()),
  topic: v.union(v.string(), v.null()),
  via: viaValidator,
  clientId: v.union(v.string(), v.null()),
  status: messageStatusValidator,
  hop: v.number(),
  hasControlChars: v.boolean(),
  createdAt: v.number(),
  reactions: v.array(reactionGroupValidator),
  // B4 (additive): glyph view of the reactions, question card and answer links.
  glyphs: v.array(glyphGroupValidator),
  questionId: v.union(v.id("questions"), v.null()),
  answerToQuestionId: v.union(v.id("questions"), v.null()),
  question: v.union(questionViewValidator, v.null()),
  // B12: the owner's aside. Owner reads only; no agent path ever returns the row.
  aside: v.boolean(),
  // B12: an agent's answer to a blind ask that is still open: the owner reads it, the other agents cannot.
  sealed: v.boolean(),
});

function reactionGlyph(row: Doc<"reactions">): ReactionGlyph {
  return row.glyph ?? glyphForLegacyEmoji(row.emoji);
}

/** Legacy `{emoji, count, participants}` groups for installed clients. Pass draws no capsule, so it is left out. */
function summarizeReactions(rows: readonly Doc<"reactions">[]) {
  const byEmoji = new Map<string, Set<ParticipantHandle>>();
  for (const row of rows) {
    if (row.glyph === "pass") continue;
    let set = byEmoji.get(row.emoji);
    if (!set) {
      set = new Set<ParticipantHandle>();
      byEmoji.set(row.emoji, set);
    }
    set.add(row.participant);
  }
  return Array.from(byEmoji.entries()).map(([emoji, set]) => ({
    emoji,
    count: set.size,
    participants: Array.from(set),
  }));
}

function summarizeGlyphs(rows: readonly Doc<"reactions">[]) {
  const groups = new Map<
    ReactionGlyph,
    { participants: ParticipantHandle[]; notes: Array<{ participant: ParticipantHandle; note: string }> }
  >();
  for (const row of rows) {
    const glyph = reactionGlyph(row);
    let group = groups.get(glyph);
    if (!group) {
      group = { participants: [], notes: [] };
      groups.set(glyph, group);
    }
    if (!group.participants.includes(row.participant)) group.participants.push(row.participant);
    if (row.note) group.notes.push({ participant: row.participant, note: row.note });
  }
  return REACTION_GLYPHS.filter((g) => groups.has(g)).map((glyph) => ({ glyph, ...groups.get(glyph)! }));
}

export const feed = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
    beforeSeq: v.optional(v.number()),
    afterSeq: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    roomName: v.string(),
    roomPaused: v.boolean(),
    nextSeq: v.number(),
    hasMore: v.boolean(),
    messages: v.array(ownerFeedMessageValidator),
  }),
  handler: async (ctx, args) => {

    for (const [name, value] of [
      ["beforeSeq", args.beforeSeq],
      ["afterSeq", args.afterSeq],
    ] as const) {
      if (value !== undefined && !isFiniteNumber(value)) {
        throw new ConvexError({
          code: "VALIDATION_ERROR",
          message: `${name} must be a finite number`,
        });
      }
    }

    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    const globalSettings = await getGlobalSettings(ctx);
    if (!room) {
      return {
        roomName: "Parley",
        roomPaused: globalSettings?.roomPaused ?? false,
        nextSeq: 1,
        hasMore: false,
        messages: [],
      };
    }

    const limit = clampInteger(args.limit, {
      min: 1,
      max: 100,
      fallback: MAX_READ_LIMIT,
    });

    let rows: Doc<"messages">[];
    let hasMore: boolean;

    if (args.afterSeq !== undefined) {
      const after = args.afterSeq;
      const fetched = await roomMessages(ctx, room._id, { visibleOnly: true, afterSeq: after })
        .order("asc")
        .take(limit + 1);
      hasMore = fetched.length > limit;
      rows = hasMore ? fetched.slice(0, limit) : fetched;
    } else if (args.beforeSeq !== undefined) {
      const before = args.beforeSeq;
      const fetched = await roomMessages(ctx, room._id, { visibleOnly: true, beforeSeq: before })
        .order("desc")
        .take(limit + 1);
      hasMore = fetched.length > limit;
      rows = (hasMore ? fetched.slice(0, limit) : fetched).reverse();
    } else {
      const fetched = await roomMessages(ctx, room._id, { visibleOnly: true })
        .order("desc")
        .take(limit + 1);
      hasMore = fetched.length > limit;
      rows = (hasMore ? fetched.slice(0, limit) : fetched).reverse();
    }

    const now = Date.now();
    const messages = await Promise.all(
      rows.map(async (msg) => {
        const reactionRows = await ctx.db
          .query("reactions")
          .withIndex("by_messageId", (q) => q.eq("messageId", msg._id))
          .take(50);
        const questionDoc =
          msg.questionId !== undefined ? await ctx.db.get("questions", msg.questionId) : null;

        return {
          id: msg._id,
          seq: msg.seq,
          author: msg.author,
          authorType: msg.authorType,
          text: msg.text,
          replyTo: msg.replyTo ?? null,
          mentions: msg.mentions,
          artifactId: msg.artifactId ?? null,
          artifactVersion: msg.artifactVersion ?? null,
          askId: msg.askId ?? null,
          topic: msg.topic ?? null,
          via: msg.via,
          clientId: msg.clientId ?? null,
          status: msg.status ?? ("sent" as const),
          hop: msg.hop,
          hasControlChars:
            msg.hasControlChars ?? hasControlOrBidiChars(msg.text),
          createdAt: msg.createdAt,
          reactions: summarizeReactions(reactionRows),
          glyphs: summarizeGlyphs(reactionRows),
          questionId: msg.questionId ?? null,
          answerToQuestionId: msg.answerToQuestionId ?? null,
          question: questionDoc ? toQuestionView(questionDoc, now) : null,
          aside: msg.aside === true,
          sealed: msg.sealed === true,
        };
      }),
    );

    return {
      roomName: room.name,
      roomPaused: Boolean(globalSettings?.roomPaused || room.paused),
      nextSeq: room.nextSeq,
      hasMore,
      messages,
    };
  },
});

export const send = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    text: v.string(),
    clientId: v.string(),
    replyTo: v.optional(v.string()),
    topic: v.optional(v.string()),
    via: v.optional(v.union(v.literal("app"), v.literal("paste"), v.literal("cli"))),
    askId: v.optional(v.id("asks")),
    /** B9: the artifact (and node) this message is about, in the same room. On a map, board or list it is an owner touch. */
    aboutArtifactId: v.optional(v.id("artifacts")),
    aboutNodeId: v.optional(v.string()),
    /** B12: an aside, a note for the owner only. No agent reads it; it mentions nobody. */
    aside: v.optional(v.boolean()),
  },
  returns: v.object({
    deduped: v.boolean(),
    messageId: v.id("messages"),
    seq: v.number(),
    mentions: v.array(participantHandleValidator),
    hasControlChars: v.boolean(),
  }),
  handler: async (ctx, args) => {

    const parsed = ownerSendMessageInputSchema.safeParse({
      text: args.text,
      clientId: args.clientId,
      replyTo: args.replyTo,
      topic: args.topic,
    });
    if (!parsed.success) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Invalid message payload",
      });
    }

    // B12: an aside is text the owner keeps for personally. It carries no
    // command or Make topic, belongs to no ask, and is no touch on an artifact (a touch grants an agent
    // a batch). Its `@names` are kept as plain text and never parsed into mentions.
    const isAside = args.aside === true;
    if (isAside && (parsed.data.topic !== undefined || args.askId !== undefined || args.aboutArtifactId !== undefined || args.aboutNodeId !== undefined)) {
      throw new ConvexError({
        code: "ASIDE_REFUSED",
        message: "An aside is a note for you only: it cannot carry a command, an ask or an artifact. Turn off Aside to send it to the room.",
      });
    }

    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const payloadHash = await sha256Hex(
      JSON.stringify({
        text: parsed.data.text,
        replyTo: parsed.data.replyTo ?? null,
        topic: parsed.data.topic ?? null,
        // B12: only asides add the key, so the hash of every earlier message is unchanged.
        ...(isAside ? { aside: true } : {}),
      }),
    );

    const existing = await ctx.db
      .query("messages")
      .withIndex("by_roomId_and_clientId", (q) =>
        q.eq("roomId", room._id).eq("clientId", parsed.data.clientId),
      )
      .unique();

    if (existing) {
      if (
        existing.idempotencyPayloadHash !== undefined &&
        existing.idempotencyPayloadHash !== payloadHash
      ) {
        throw new ConvexError({
          code: "IDEMPOTENCY_CONFLICT",
          message: "clientId already used with a different message payload",
        });
      }
      return {
        deduped: true,
        messageId: existing._id,
        seq: existing.seq,
        mentions: existing.mentions,
        hasControlChars:
          existing.hasControlChars ?? hasControlOrBidiChars(existing.text),
      };
    }

    const replyMsg = await resolveReplyToMessage(
      ctx,
      room._id,
      parsed.data.replyTo,
    );
    if (parsed.data.replyTo && !replyMsg) {
      throw new ConvexError({
        code: "INVALID_REPLY_TO",
        message: "replyTo message not found in room",
      });
    }

    let aboutLive = false;
    if (args.aboutArtifactId !== undefined) {
      const about = await ctx.db.get("artifacts", args.aboutArtifactId);
      if (!about || about.roomId !== room._id) {
        throw new ConvexError({ code: "NOT_FOUND", message: "That artifact is not in this room" });
      }
      aboutLive = about.kind === "map" || about.kind === "board" || about.kind === "list";
    }
    if (args.aboutNodeId !== undefined && (args.aboutArtifactId === undefined || args.aboutNodeId.length > 64)) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: "aboutNodeId needs aboutArtifactId and is at most 64 characters" });
    }

    const now = Date.now();
    const inserted = await insertRoomMessage(ctx, {
      room,
      author: "owner",
      authorType: "human",
      text: parsed.data.text,
      replyTo: replyMsg?._id,
      askId: args.askId,
      ...(args.aboutArtifactId !== undefined ? { aboutArtifactId: args.aboutArtifactId } : {}),
      ...(args.aboutNodeId !== undefined ? { aboutNodeId: args.aboutNodeId } : {}),
      topic: parsed.data.topic,
      via: args.via ?? "app",
      clientId: parsed.data.clientId,
      idempotencyPayloadHash: payloadHash,
      hop: 0,
      createdAt: now,
      ...(isAside ? { aside: true as const } : {}),
    });

    // B9 / B10: a message of the owner's about an artifact is a touch for the turn gate (7.3 rule 2).
    if (args.aboutArtifactId !== undefined) {
      if (aboutLive) {
        const row = await ctx.db
          .query("liveDocs")
          .withIndex("by_artifactId", (q) => q.eq("artifactId", args.aboutArtifactId!))
          .unique();
        if (row) await ctx.db.patch("liveDocs", row._id, { lastOwnerTouchAt: now });
      } else {
        await ctx.db.patch("artifacts", args.aboutArtifactId, { lastOwnerTouchAt: now });
      }
    }

    // Replying to an open question card in the owner's own words answers it (the same rule as the answer slip).
    // B12: an aside answers nothing (the answer would reach the asker through check_in.answers).
    if (!isAside && replyMsg && replyMsg.questionId !== undefined) {
      await answerQuestionByReply(ctx, replyMsg, { messageId: inserted.messageId, text: parsed.data.text }, now);
    }

    // If owner sent an agent Make draft (`topic: "make:<kind>"`), create a placeholder artifact card
    // owned by that target agent so the agent's `post_artifact` fills the same card in place.
    if (parsed.data.topic?.startsWith("make:")) {
      const rawKind = parsed.data.topic.slice("make:".length);
      const makeTarget = inserted.mentions.find(
        (m): m is "duet" | "muse" => m === "duet" || m === "muse",
      );
      if (
        makeTarget &&
        (MAKE_KINDS as readonly string[]).includes(rawKind)
      ) {
        const makeKind = rawKind as MakeKind;
        // A muted agent cannot post the artifact, so the placeholder would wait forever: refuse (rolls back the send).
        if ((await getMemberReplyMode(ctx, room._id, makeTarget)) === "muted") {
          throw new ConvexError({
            code: "AGENT_MUTED",
            message: `@${makeTarget} is muted in this room, so it cannot make this. Unmute it in room settings first.`,
          });
        }
        const targetDisplay = PARTICIPANT_DEFAULTS[makeTarget].displayName;
        const placeholderTitle = `Waiting for ${targetDisplay} (${makeKind})`;
        const placeholderJson = JSON.stringify({
          blocks: [
            {
              type: "text",
              text: `Requested @${makeTarget} to build this ${makeKind} artifact.`,
            },
          ],
        });
        const mime = ARTIFACT_MIME_BY_KIND.blocks;
        const placeholderBytes = new TextEncoder().encode(placeholderJson).byteLength;
        const storageId = await ctx.storage.store(
          new Blob([placeholderJson], { type: mime }),
        );
        await recordRoomStorageDelta(ctx, room._id, placeholderBytes);
        const sha = await sha256Hex(placeholderJson);
        const targetDoc = await getParticipantByHandle(ctx, makeTarget);
        const artId = await ctx.db.insert("artifacts", {
          roomId: room._id,
          author: makeTarget,
          ...(targetDoc ? { authorId: targetDoc._id } : {}),
          title: placeholderTitle,
          kind: "blocks",
          currentVersion: 1,
          hasControlChars: false,
          untrusted: false,
          createdAt: now,
          updatedAt: now,
        });
        const placeholderVersionId = await ctx.db.insert("artifactVersions", {
          artifactId: artId,
          n: 1,
          kind: "blocks",
          title: placeholderTitle,
          storageId,
          mime,
          size: placeholderBytes,
          sha256: sha,
          madeBy: makeTarget,
          messageId: inserted.messageId,
          seq: inserted.seq,
          hasControlChars: false,
          untrusted: false,
          createdAt: now,
        });
        await writeAgentExcerpt(ctx, placeholderVersionId, agentExcerptOf("blocks", placeholderJson));
        await ctx.db.patch("messages", inserted.messageId, {
          artifactId: artId,
          artifactVersion: 1,
        });
        await ctx.db.insert("makeRequests", {
          roomId: room._id,
          messageId: inserted.messageId,
          target: makeTarget,
          kind: makeKind,
          artifactId: artId,
          sourceMessageIds: [],
          status: "pending",
          createdAt: now,
        });
      }
    }

    // If owner @mentions Host and Host is not in this room, post a calm one-sentence resting note.
    if (inserted.mentions.includes("host") && !isRoomMember(room, "host")) {
      const hostParticipant = await getParticipantByHandle(ctx, "host");
      const noteMsg = await insertRoomMessage(ctx, {
        room,
        author: "host",
        ...(hostParticipant ? { authorId: hostParticipant._id } : {}),
        authorType: "agent",
        text: "Host isn't in this room.",
        replyTo: inserted.messageId,
        via: "host",
        hop: 0,
        createdAt: now,
      });
      await ctx.db.patch("messages", noteMsg.messageId, {
        status: "resting",
      });
    } else if (inserted.mentions.includes("host") && isRoomMember(room, "host")) {
      const settings = await getGlobalSettings(ctx);
      const hostParticipant = await getParticipantByHandle(ctx, "host");
      const hostExpired = hostHasEnded(readHostEndsAt(), now);
      const roomPaused = Boolean(settings?.roomPaused || room.paused);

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

      if (
        !hostExpired &&
        (settings?.hostEnabled ?? true) &&
        !roomPaused &&
        !(hostParticipant?.paused ?? false)
      ) {
        if (!hasConfiguredAnthropicKey()) {
          const restMsg = await insertRoomMessage(ctx, {
            room,
            author: "host",
            ...(hostParticipant ? { authorId: hostParticipant._id } : {}),
            authorType: "agent",
            text: "Add your Anthropic key in Convex to wake Host",
            replyTo: inserted.messageId,
            via: "host",
            hop: 0,
            createdAt: now,
          });
          await ctx.db.patch("messages", restMsg.messageId, {
            status: "resting",
          });
          await setParticipantPresence(ctx, {
            roomId: room._id,
            participant: "host",
            state: "resting",
            messageId: restMsg.messageId,
            now,
          });
        } else {
          const runId = `reply-${now}-${Math.random().toString(36).slice(2, 8)}`;
          const hostMsg = await insertHostThinkingMessage(ctx, {
            room,
            now,
            replyTo: inserted.messageId,
            runId,
          });
          await ctx.scheduler.runAfter(0, internal.hostActions.runHost, {
            roomId: room._id,
            runId,
            messageId: hostMsg.messageId,
            feature: "reply",
            triggerMessageId: inserted.messageId,
          });
        }
      } else {
        await setParticipantPresence(ctx, {
          roomId: room._id,
          participant: "host",
          state: "resting",
          now,
        });
      }
    }

    return {
      deduped: false,
      messageId: inserted.messageId,
      seq: inserted.seq,
      mentions: inserted.mentions,
      hasControlChars: inserted.hasControlChars,
    };
  },
});

/**
 * Owner-only endpoint to paste a message on behalf of a paste-mode agent (e.g., Dots).
 * Stored with `via: "paste"` so UI labels it "pasted by you".
 */
export const postAsAgent = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    participant: agentHandleValidator,
    text: v.string(),
    clientId: v.optional(v.string()),
    replyTo: v.optional(v.string()),
    askId: v.optional(v.id("asks")),
  },
  returns: v.object({
    deduped: v.boolean(),
    messageId: v.id("messages"),
    seq: v.number(),
    participant: agentHandleValidator,
    via: v.literal("paste"),
    askId: v.union(v.id("asks"), v.null()),
  }),
  handler: async (ctx, args) => {
    const parsed = ownerPostAsAgentInputSchema.safeParse({
      participant: args.participant,
      text: args.text,
      clientId: args.clientId,
      replyTo: args.replyTo,
      askId: args.askId,
    });
    if (!parsed.success) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Invalid paste-as-agent message payload",
      });
    }

    const now = Date.now();
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    if (!isRoomMember(room, parsed.data.participant)) {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: `@${parsed.data.participant} is not a member of this room`,
      });
    }

    let payloadHash: string | undefined;
    if (parsed.data.clientId) {
      payloadHash = await sha256Hex(
        JSON.stringify({
          participant: parsed.data.participant,
          text: parsed.data.text,
          replyTo: parsed.data.replyTo ?? null,
        }),
      );
      const existing = await ctx.db
        .query("messages")
        .withIndex("by_roomId_and_clientId", (q) =>
          q.eq("roomId", room._id).eq("clientId", parsed.data.clientId!),
        )
        .unique();
      if (existing) {
        if (
          existing.idempotencyPayloadHash !== undefined &&
          existing.idempotencyPayloadHash !== payloadHash
        ) {
          throw new ConvexError({
            code: "IDEMPOTENCY_CONFLICT",
            message: "clientId already used with a different message payload",
          });
        }
        return {
          deduped: true,
          messageId: existing._id,
          seq: existing.seq,
          participant: parsed.data.participant,
          via: "paste" as const,
          askId: existing.askId ?? null,
        };
      }
    }

    const replyMsg = await resolveReplyToMessage(
      ctx,
      room._id,
      parsed.data.replyTo,
      // B12: an agent's message never quotes a row that agent may not read.
      parsed.data.participant,
    );
    if (parsed.data.replyTo && !replyMsg) {
      throw new ConvexError({
        code: "INVALID_REPLY_TO",
        message: "replyTo message not found in room",
      });
    }

    const participantDoc = await getParticipantByHandle(
      ctx,
      parsed.data.participant,
    );
    const hop = replyMsg ? Math.min(replyMsg.hop + 1, 3) : 1;

    // B12: the ask this paste answers is chosen first: an answer to an open blind ask is written
    // sealed and with no mentions.
    const answering = await pickAskForAnswer(ctx, {
      roomId: room._id,
      agent: parsed.data.participant,
      explicitAskId: args.askId,
      replyToMsg: replyMsg,
    });
    const inserted = await insertRoomMessage(ctx, {
      room,
      author: parsed.data.participant,
      ...(participantDoc ? { authorId: participantDoc._id } : {}),
      authorType: "agent",
      text: parsed.data.text,
      replyTo: replyMsg?._id,
      via: "paste",
      clientId: parsed.data.clientId,
      idempotencyPayloadHash: payloadHash,
      hop,
      createdAt: now,
      ...(answerSealedFor(answering) ? { sealed: true as const } : {}),
    });

    const attachedAskId = answering
      ? await recordAskAnswer(ctx, answering, { agent: parsed.data.participant, messageId: inserted.messageId, now })
      : null;

    await setParticipantPresence(ctx, {
      roomId: room._id,
      participant: parsed.data.participant,
      state: "idle",
      now,
    });

    return {
      deduped: false,
      messageId: inserted.messageId,
      seq: inserted.seq,
      participant: parsed.data.participant,
      via: "paste" as const,
      askId: attachedAskId,
    };
  },
});

/**
 * Owner reaction toggle over the closed set: yes, no, keep, unclear, later.
 * New clients pass `glyph`. Installed clients still pass an emoji in `emoji`; it maps to its nearest
 * glyph (anything unmapped is Yes) and is stored beside it so those clients keep drawing what they
 * sent. Words, Pass and empty input are refused. Toggling a glyph off removes every owner row on
 * the message that reads as that glyph, emoji-stored ones included; toggling an emoji off removes
 * only the row with that exact emoji (a second emoji never deletes the first). A reaction is never a message:
 * it unlocks no agent and raises no alert.
 */
export const toggleReaction = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    messageId: v.id("messages"),
    emoji: v.optional(v.string()),
    glyph: v.optional(reactionGlyphValidator),
  },
  returns: v.object({
    added: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const raw = (args.glyph ?? args.emoji ?? "").trim();
    const glyph =
      raw.length > 0 && raw.length <= MAX_EMOJI_CHARS ? resolveOwnerReactionGlyph(raw) : null;
    if (glyph === null) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Reactions are one of yes, no, keep, unclear or later.",
      });
    }
    // A glyph name (new clients, or the name sent as `emoji`) toggles by glyph. A real emoji from an
    // installed client toggles by that exact emoji, so tapping a second emoji adds a reaction instead of
    // deleting the first, and is stored verbatim only when it is one an installed client sends.
    const byGlyph = args.glyph !== undefined || raw === glyph;
    const storedEmoji = byGlyph ? glyph : isEchoableOwnerEmoji(raw) ? raw : glyph;

    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const msg = await ctx.db.get("messages", args.messageId);
    if (!msg || msg.roomId !== room._id || !isRoomRow(msg)) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Message not found in room",
      });
    }

    const ownerRows = await ctx.db
      .query("reactions")
      .withIndex("by_messageId_and_participant_and_emoji", (q) =>
        q.eq("messageId", args.messageId).eq("participant", "owner"),
      )
      .take(50);
    const same = byGlyph
      ? ownerRows.filter((row) => reactionGlyph(row) === glyph)
      : ownerRows.filter((row) => row.emoji === storedEmoji);

    if (same.length > 0) {
      for (const row of same) {
        await ctx.db.delete("reactions", row._id);
      }
      return { added: false };
    }

    await ctx.db.insert("reactions", {
      roomId: room._id,
      messageId: args.messageId,
      participant: "owner",
      emoji: storedEmoji,
      glyph,
      createdAt: Date.now(),
    });
    return { added: true };
  },
});

export const getCursors = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
  },
  returns: v.array(
    v.object({
      participant: participantHandleValidator,
      lastSeq: v.number(),
      updatedAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    if (!room) return [];

    const rows = await ctx.db
      .query("cursors")
      .withIndex("by_roomId", (q) => q.eq("roomId", room._id))
      .take(20);

    return rows.map((r) => ({
      participant: r.participant,
      lastSeq: r.lastSeq,
      updatedAt: r.updatedAt,
    }));
  },
});

export const markRead = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    seq: v.number(),
  },
  returns: v.object({
    lastSeq: v.number(),
  }),
  handler: async (ctx, args) => {
    if (!Number.isInteger(args.seq) || args.seq < 0) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "seq must be a non-negative integer",
      });
    }

    const room = await resolveOwnerRoomMutation(ctx, args.roomId, {
      allowArchived: true,
    });
    const now = Date.now();
    const existing = await ctx.db
      .query("cursors")
      .withIndex("by_roomId_and_participant", (q) =>
        q.eq("roomId", room._id).eq("participant", "owner"),
      )
      .unique();

    if (existing) {
      const nextSeq = Math.max(existing.lastSeq, args.seq);
      if (nextSeq > existing.lastSeq) {
        await ctx.db.patch("cursors", existing._id, {
          lastSeq: nextSeq,
          updatedAt: now,
        });
      }
      return { lastSeq: nextSeq };
    }

    await ctx.db.insert("cursors", {
      roomId: room._id,
      participant: "owner",
      lastSeq: args.seq,
      updatedAt: now,
    });
    return { lastSeq: args.seq };
  },
});

async function loadOwnerMessage(
  ctx: MutationCtx,
  messageId: Id<"messages">,
  roomId: Id<"rooms"> | undefined,
): Promise<Doc<"messages">> {
  const msg = await ctx.db.get("messages", messageId);
  // A task thread row is not a room message (Tasks TB2): hiding it would list it among the room's
  // hidden rows, so it is treated as missing here.
  if (!msg || (roomId !== undefined && msg.roomId !== roomId) || msg.taskId !== undefined) {
    throw new ConvexError({ code: "NOT_FOUND", message: "Message not found" });
  }
  return msg;
}

/** Copies a message's hidden state onto its mention rows so agent mention reads skip it by index. */
async function syncMentionHiddenAt(
  ctx: MutationCtx,
  messageId: Id<"messages">,
  hiddenAt: number | undefined,
): Promise<void> {
  const rows = ctx.db
    .query("messageMentions")
    .withIndex("by_messageId", (q) => q.eq("messageId", messageId));
  for await (const row of rows) {
    await ctx.db.patch("messageMentions", row._id, { hiddenAt });
  }
}

/**
 * Owner soft-hide (`hiddenAt`). Hidden messages leave the owner feed, every agent read
 * (`read_messages`, `list_mentions`, `/v1/*`, Host context and `read_room`), unread counts and
 * room previews. Works in any room (archived included); idempotent. `roomId`, when given, must match.
 */
export const hide = ownerMutation({
  args: {
    messageId: v.id("messages"),
    roomId: v.optional(v.id("rooms")),
  },
  returns: v.object({
    messageId: v.id("messages"),
    roomId: v.id("rooms"),
    hiddenAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const msg = await loadOwnerMessage(ctx, args.messageId, args.roomId);
    if (msg.hiddenAt !== undefined) {
      return { messageId: msg._id, roomId: msg.roomId, hiddenAt: msg.hiddenAt };
    }
    const hiddenAt = Date.now();
    await ctx.db.patch("messages", msg._id, { hiddenAt });
    await syncMentionHiddenAt(ctx, msg._id, hiddenAt);
    // A hidden question card can no longer be answered or seen by its agent: free its slots.
    if (msg.questionId !== undefined) {
      await withdrawOpenQuestions(ctx, { roomId: msg.roomId, messageId: msg._id });
    }
    return { messageId: msg._id, roomId: msg.roomId, hiddenAt };
  },
});

/** Restores a hidden message to the room for everyone. Idempotent. */
export const unhide = ownerMutation({
  args: {
    messageId: v.id("messages"),
    roomId: v.optional(v.id("rooms")),
  },
  returns: v.object({
    messageId: v.id("messages"),
    roomId: v.id("rooms"),
    unhidden: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const msg = await loadOwnerMessage(ctx, args.messageId, args.roomId);
    if (msg.hiddenAt === undefined) {
      return { messageId: msg._id, roomId: msg.roomId, unhidden: false };
    }
    await ctx.db.patch("messages", msg._id, { hiddenAt: undefined });
    await syncMentionHiddenAt(ctx, msg._id, undefined);
    return { messageId: msg._id, roomId: msg.roomId, unhidden: true };
  },
});

const hiddenMessageValidator = v.object({
  id: v.id("messages"),
  roomId: v.id("rooms"),
  seq: v.number(),
  author: participantHandleValidator,
  text: v.string(),
  artifactId: v.union(v.id("artifacts"), v.null()),
  hasControlChars: v.boolean(),
  createdAt: v.number(),
  hiddenAt: v.number(),
});

/** Hidden messages, most recently hidden first; one room when `roomId` is given, else every room. */
export const listHidden = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(hiddenMessageValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const numItems = Math.min(Math.max(Math.floor(args.paginationOpts.numItems) || 1, 1), 100);
    const opts = { numItems, cursor: args.paginationOpts.cursor };
    const roomId = args.roomId;
    const result =
      roomId !== undefined
        ? await ctx.db
            .query("messages")
            .withIndex("by_roomId_and_hiddenAt_and_seq", (q) =>
              q.eq("roomId", roomId).gt("hiddenAt", 0),
            )
            .order("desc")
            .paginate(opts)
        : await ctx.db
            .query("messages")
            .withIndex("by_hiddenAt", (q) => q.gt("hiddenAt", 0))
            .order("desc")
            .paginate(opts);
    return {
      page: result.page.map((msg) => ({
        id: msg._id,
        roomId: msg.roomId,
        seq: msg.seq,
        author: msg.author,
        text: msg.text,
        artifactId: msg.artifactId ?? null,
        hasControlChars: msg.hasControlChars ?? hasControlOrBidiChars(msg.text),
        createdAt: msg.createdAt,
        hiddenAt: msg.hiddenAt ?? 0,
      })),
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});
