/**
 * Ownership: Owner Asks + Compare API (`convex/asks.ts`).
 * `asks:create` posts one question message, tracks per-agent roll-call answers,
 * creates pending Ping actions (never auto-sent), and `asks:compare` builds a
 * Compare blocks artifact via Host (or returns an agent Maker draft when Host is off).
 */

import { TASK_COPY } from "@parley/core";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { checkHostAvailability, insertHostThinkingMessage } from "./host";
import { getMemberReplyMode } from "./loopRules";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import {
  agentMayReadMessage,
  answerSealedFor,
  askArrivals,
  closeAsk,
  getGlobalSettings,
  getParticipantByHandle,
  insertPendingAction,
  insertRoomMessage,
  isRoomMember,
  resolveOwnerRoomMutation,
  resolveOwnerRoomQuery,
} from "./room";
import { agentHandleValidator } from "./schema";
import {
  AGENT_HANDLES,
  hostHasEnded,
  readHostEndsAt,
  PARTICIPANT_DEFAULTS,
  buildAgentCompareDraft,
  clampInteger,
  ownerAskCreateInputSchema,
  type AgentHandle,
} from "./validation";

const rollCallCellValidator = v.object({
  handle: agentHandleValidator,
  displayName: v.string(),
  status: v.union(
    v.literal("pending_ping"),
    v.literal("thinking"),
    v.literal("answered"),
  ),
  answerMessageId: v.union(v.id("messages"), v.null()),
  answerSeq: v.union(v.number(), v.null()),
  // B12 (additive): the answer's number in arrival order (1 = first in) and when it came in. Fixed:
  // hiding an answer or marking the basis never renumbers.
  arrivalIndex: v.union(v.number(), v.null()),
  answeredAt: v.union(v.number(), v.null()),
});

const askSummaryValidator = v.object({
  id: v.id("asks"),
  messageId: v.id("messages"),
  question: v.string(),
  targets: v.array(agentHandleValidator),
  answers: v.record(v.string(), v.id("messages")),
  compareArtifactId: v.union(v.id("artifacts"), v.null()),
  answeredCount: v.number(),
  canCompare: v.boolean(),
  rollCall: v.array(rollCallCellValidator),
  createdAt: v.number(),
  updatedAt: v.number(),
  // B12 (additive): blind asks, closing, the basis and the verdict.
  blind: v.boolean(),
  closedAt: v.union(v.number(), v.null()),
  /** Asked agents with no answer when the ask closed; empty while it is open. */
  absent: v.array(agentHandleValidator),
  /** "The basis": the answer the owner marked as the one the room continues from. */
  primaryAnswerId: v.union(v.id("messages"), v.null()),
  verdictArtifactId: v.union(v.id("artifacts"), v.null()),
  /** The agent asked for the verdict (the room's Maker agent), once the owner asked. */
  chair: v.union(agentHandleValidator, v.null()),
});

async function buildRollCall(
  ctx: QueryCtx,
  roomId: Id<"rooms">,
  ask: Doc<"asks">,
  thinkingSet: Set<string>,
) {
  const rollCall: Array<{
    handle: AgentHandle;
    displayName: string;
    status: "pending_ping" | "thinking" | "answered";
    answerMessageId: Id<"messages"> | null;
    answerSeq: number | null;
    arrivalIndex: number | null;
    answeredAt: number | null;
  }> = [];
  let answeredCount = 0;
  const arrivals = await askArrivals(ctx, ask);
  const arrivalOf = new Map(arrivals.map((a, i) => [a.participant as string, { index: i + 1, at: a.answeredAt }]));

  for (const target of ask.targets) {
    const answerMsgId = ask.answers[target] ?? null;
    const displayName = PARTICIPANT_DEFAULTS[target].displayName;
    if (answerMsgId) {
      answeredCount += 1;
      const msg = await ctx.db.get("messages", answerMsgId);
      rollCall.push({
        handle: target,
        displayName,
        status: "answered",
        answerMessageId: answerMsgId,
        answerSeq:
          msg && msg.roomId === roomId && msg.hiddenAt === undefined ? msg.seq : null,
        arrivalIndex: arrivalOf.get(target)?.index ?? null,
        answeredAt: arrivalOf.get(target)?.at ?? null,
      });
    } else if (thinkingSet.has(target)) {
      rollCall.push({
        handle: target,
        displayName,
        status: "thinking",
        answerMessageId: null,
        answerSeq: null,
        arrivalIndex: null,
        answeredAt: null,
      });
    } else {
      rollCall.push({
        handle: target,
        displayName,
        status: "pending_ping",
        answerMessageId: null,
        answerSeq: null,
        arrivalIndex: null,
        answeredAt: null,
      });
    }
  }

  return {
    rollCall,
    answeredCount,
    // B12: a blind ask's answers are compared only once it is closed (compare would republish them).
    canCompare: answeredCount >= 2 && ask.compareArtifactId === undefined && !answerSealedFor(ask),
  };
}

function askSummary(ask: Doc<"asks">, rc: Awaited<ReturnType<typeof buildRollCall>>) {
  return {
    id: ask._id,
    messageId: ask.messageId,
    question: ask.question,
    targets: ask.targets,
    answers: ask.answers,
    compareArtifactId: ask.compareArtifactId ?? null,
    answeredCount: rc.answeredCount,
    canCompare: rc.canCompare,
    rollCall: rc.rollCall,
    createdAt: ask.createdAt,
    updatedAt: ask.updatedAt,
    blind: ask.blind === true,
    closedAt: ask.closedAt ?? null,
    absent: ask.closedAt !== undefined ? ask.targets.filter((t) => !(t in ask.answers)) : [],
    primaryAnswerId: ask.primaryAnswerId ?? null,
    verdictArtifactId: ask.verdictArtifactId ?? null,
    chair: ask.chair !== undefined && ask.chair !== "owner" && ask.chair !== "host" ? (ask.chair as AgentHandle) : null,
  };
}

/** Creates an Ask-everyone question, one room message, and one pending Ping card per target. */
export const create = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    question: v.string(),
    targets: v.optional(v.array(agentHandleValidator)),
    clientId: v.optional(v.string()),
    /** B12: each agent answers without seeing the others until the ask closes. Off by default. */
    blind: v.optional(v.boolean()),
  },
  returns: v.object({
    askId: v.id("asks"),
    messageId: v.id("messages"),
    seq: v.number(),
    targets: v.array(agentHandleValidator),
    pendingActionIds: v.array(v.id("actions")),
  }),
  handler: async (ctx, args) => {
    const parsed = ownerAskCreateInputSchema.safeParse({
      question: args.question,
      targets: args.targets,
      clientId: args.clientId,
    });
    if (!parsed.success) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Invalid ask payload",
      });
    }

    const now = Date.now();
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);

    const roomAgents = AGENT_HANDLES.filter((h) => isRoomMember(room, h));
    // A muted member reads but never posts, so it could never answer: an explicit muted target is
    // refused, and "ask everyone" leaves muted members out rather than waiting on them forever.
    const mutedHere = new Set<AgentHandle>();
    for (const t of roomAgents) {
      if ((await getMemberReplyMode(ctx, room._id, t)) === "muted") mutedHere.add(t);
    }
    const rawTargets = parsed.data.targets ?? roomAgents.filter((h) => !mutedHere.has(h));
    const targets: AgentHandle[] = [];
    for (const t of rawTargets) {
      if (!isRoomMember(room, t)) {
        throw new ConvexError({
          code: "FORBIDDEN",
          message: `@${t} is not a member of this room`,
        });
      }
      if (mutedHere.has(t)) {
        throw new ConvexError({
          code: "AGENT_MUTED",
          message: `@${t} is muted in this room, so it cannot answer. Unmute it in room settings first.`,
        });
      }
      if (!targets.includes(t)) targets.push(t);
    }
    if (targets.length === 0) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message:
          roomAgents.length > 0
            ? "Every agent in this room is muted, so nobody can answer"
            : "Room has no agent members to ask",
      });
    }

    if (parsed.data.clientId) {
      const existingMsg = await ctx.db
        .query("messages")
        .withIndex("by_roomId_and_clientId", (q) =>
          q.eq("roomId", room._id).eq("clientId", parsed.data.clientId!),
        )
        .unique();
      if (existingMsg && existingMsg.askId) {
        const existingAsk = await ctx.db.get("asks", existingMsg.askId);
        if (existingAsk) {
          return {
            askId: existingAsk._id,
            messageId: existingMsg._id,
            seq: existingMsg.seq,
            targets: existingAsk.targets,
            pendingActionIds: [],
          };
        }
      }
    }

    const mentionPrefix = targets.map((t) => `@${t}`).join(" ");
    const fullText = `${mentionPrefix} ${parsed.data.question}`;

    const insertedMsg = await insertRoomMessage(ctx, {
      room,
      author: "owner",
      authorType: "human",
      text: fullText,
      topic: "ask",
      via: "app",
      ...(parsed.data.clientId !== undefined
        ? { clientId: parsed.data.clientId }
        : {}),
      hop: 0,
      createdAt: now,
    });

    const askId = await ctx.db.insert("asks", {
      roomId: room._id,
      messageId: insertedMsg.messageId,
      question: parsed.data.question,
      targets,
      answers: {},
      ...(args.blind === true ? { blind: true } : {}),
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch("messages", insertedMsg.messageId, { askId });

    const pendingActionIds: Id<"actions">[] = [];
    for (const target of targets) {
      const actionId = await insertPendingAction(ctx, {
        roomId: room._id,
        type: "ping_agent",
        payload: JSON.stringify({
          askId,
          target,
          question: parsed.data.question,
          messageId: insertedMsg.messageId,
          seq: insertedMsg.seq,
        }),
        proposedBy: "owner",
        messageId: insertedMsg.messageId,
        now,
      });
      pendingActionIds.push(actionId);
    }

    return {
      askId,
      messageId: insertedMsg.messageId,
      seq: insertedMsg.seq,
      targets,
      pendingActionIds,
    };
  },
});

/** Lists recent asks with live per-agent roll-call status. */
export const list = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
    limit: v.optional(v.number()),
  },
  returns: v.array(askSummaryValidator),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    if (!room) return [];

    const limit = clampInteger(args.limit, { min: 1, max: 50, fallback: 20 });
    const [asks, presenceRows] = await Promise.all([
      ctx.db
        .query("asks")
        .withIndex("by_roomId_and_createdAt", (q) => q.eq("roomId", room._id))
        .order("desc")
        .take(limit),
      ctx.db
        .query("presence")
        .withIndex("by_roomId", (q) => q.eq("roomId", room._id))
        .take(20),
    ]);

    const thinkingSet = new Set(
      presenceRows
        .filter((p) => p.state === "thinking")
        .map((p) => p.participant),
    );

    const out = [];
    for (const ask of asks) {
      const rc = await buildRollCall(ctx, room._id, ask, thinkingSet);
      out.push(askSummary(ask, rc));
    }
    return out;
  },
});

/** Returns one ask with per-agent roll-call state and answer text previews. */
export const get = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
    askId: v.id("asks"),
  },
  returns: v.union(
    v.null(),
    v.object({
      ask: askSummaryValidator,
      answerPreviews: v.array(
        v.object({
          participant: agentHandleValidator,
          messageId: v.id("messages"),
          seq: v.number(),
          text: v.string(),
          createdAt: v.number(),
          // B12 (additive): its number in arrival order, and whether it is still sealed from the other agents.
          index: v.number(),
          sealed: v.boolean(),
        }),
      ),
      // B12: the latest verdict request on this ask (`asks.requestVerdict`), or null.
      verdictRequest: v.union(
        v.null(),
        v.object({
          requestId: v.id("requests"),
          target: agentHandleValidator,
          status: v.union(v.literal("open"), v.literal("fulfilled"), v.literal("expired"), v.literal("cancelled")),
          createdAt: v.number(),
          expiresAt: v.number(),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    if (!room) return null;

    const ask = await ctx.db.get("asks", args.askId);
    if (!ask || ask.roomId !== room._id) return null;

    const presenceRows = await ctx.db
      .query("presence")
      .withIndex("by_roomId", (q) => q.eq("roomId", room._id))
      .take(20);
    const thinkingSet = new Set(
      presenceRows
        .filter((p) => p.state === "thinking")
        .map((p) => p.participant),
    );

    const rc = await buildRollCall(ctx, room._id, ask, thinkingSet);
    const answerPreviews: Array<{
      participant: AgentHandle;
      messageId: Id<"messages">;
      seq: number;
      text: string;
      createdAt: number;
      index: number;
      sealed: boolean;
    }> = [];

    // B12: in arrival order, numbered from 1; the owner reads every answer with its name, sealed or not.
    const arrivals = await askArrivals(ctx, ask);
    for (const [i, arrival] of arrivals.entries()) {
      const msg = await ctx.db.get("messages", arrival.messageId);
      if (msg && msg.roomId === room._id && msg.hiddenAt === undefined) {
        answerPreviews.push({
          participant: arrival.participant,
          messageId: msg._id,
          seq: msg.seq,
          text: msg.text,
          createdAt: msg.createdAt,
          index: i + 1,
          sealed: msg.sealed === true,
        });
      }
    }

    const latestVerdict = await ctx.db
      .query("requests")
      .withIndex("by_askId_and_createdAt", (q) => q.eq("askId", ask._id))
      .order("desc")
      .filter((q) => q.eq(q.field("kind"), "verdict"))
      .first();
    const verdictRequest =
      latestVerdict && latestVerdict.target !== "host"
        ? {
            requestId: latestVerdict._id,
            target: latestVerdict.target as AgentHandle,
            // An open request past its time reads as expired before the sweep reaches it.
            status: latestVerdict.status === "open" && latestVerdict.expiresAt <= Date.now() ? ("expired" as const) : latestVerdict.status,
            createdAt: latestVerdict.createdAt,
            expiresAt: latestVerdict.expiresAt,
          }
        : null;

    return {
      ask: askSummary(ask, rc),
      answerPreviews,
      verdictRequest,
    };
  },
});

/**
 * Triggers a Compare blocks artifact once >= 2 answers exist on an Ask.
 * Uses Host while it is on, or returns an agent Maker draft when it is off.
 */
export const compare = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    askId: v.id("asks"),
  },
  returns: v.union(
    v.object({
      mode: v.literal("host"),
      target: v.literal("host"),
      askId: v.id("asks"),
      messageId: v.id("messages"),
      runId: v.string(),
    }),
    v.object({
      mode: v.literal("agent_required"),
      target: v.union(v.literal("duet"), v.literal("muse")),
      displayName: v.string(),
      askId: v.id("asks"),
      draftText: v.string(),
      topic: v.string(),
      // Bug A: why Host did not run (additive).
      reason: v.optional(
        v.union(
          v.literal("ended"),
          v.literal("disabled"),
          v.literal("maker_is_agent"),
          v.literal("host_not_in_room"),
          v.literal("host_paused"),
          v.literal("room_paused"),
          v.literal("missing_key"),
          v.literal("cap_reached"),
        ),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const ask = await ctx.db.get("asks", args.askId);
    if (!ask || ask.roomId !== room._id) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Ask not found in room",
      });
    }

    // B12: a blind ask's answers are sealed from every agent (Host and the Maker agent included) until it closes.
    if (answerSealedFor(ask)) {
      throw new ConvexError({
        code: "ASK_SEALED",
        message: "This ask is blind and still open. Close it first; then its answers can be compared.",
      });
    }
    const answerIds = Object.values(ask.answers);
    if (answerIds.length < 2) {
      throw new ConvexError({
        code: "NOT_ENOUGH_ANSWERS",
        message: "At least 2 answers are required before comparing",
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

    // Bug A: the same predicate as Pull to-dos (on, Maker is Host, in the room, not paused, key set,
    // under the $2/day ledger), so a tap that cannot run Host never starts a run that rests at once.
    const availability = await checkHostAvailability(ctx, room, now);

    if (availability.ok) {
      const runId = `compare-${now}-${Math.random().toString(36).slice(2, 8)}`;
      const { messageId } = await insertHostThinkingMessage(ctx, {
        room,
        now,
        askId: ask._id,
        topic: `compare:${ask._id}`,
        runId,
      });
      await ctx.scheduler.runAfter(0, internal.hostActions.runHost, {
        roomId: room._id,
        runId,
        messageId,
        feature: "compare",
        askId: ask._id,
      });
      return {
        mode: "host" as const,
        target: "host" as const,
        askId: ask._id,
        messageId,
        runId,
      };
    }

    const answerSeqs: number[] = [];
    for (const msgId of answerIds) {
      const msg = await ctx.db.get("messages", msgId);
      if (msg && msg.roomId === room._id && agentMayReadMessage(msg, "host")) {
        answerSeqs.push(msg.seq);
      }
    }

    const maker =
      hostExpired && settings?.maker === "host"
        ? "duet"
        : (settings?.maker ?? "duet");
    const draft = buildAgentCompareDraft({
      maker,
      question: ask.question,
      answerSeqs,
    });

    return {
      mode: "agent_required" as const,
      target: draft.target,
      displayName: draft.displayName,
      askId: ask._id,
      draftText: draft.draftText,
      topic: `compare:${ask._id}`,
      reason: availability.reason,
    };
  },
});

/**
 * B12: "Close the ask now". Idempotent; it cannot be undone.
 * Asked agents with no answer are named absent; every sealed answer opens to every agent in the room
 * at once, in the order they came in. A closed ask takes no more answers. Works on a plain ask too
 * (it only stops taking answers).
 */
export const close = ownerMutation({
  args: { roomId: v.optional(v.id("rooms")), askId: v.id("asks") },
  returns: v.object({
    askId: v.id("asks"),
    closedAt: v.number(),
    absent: v.array(agentHandleValidator),
    deduped: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const ask = await ctx.db.get("asks", args.askId);
    if (!ask || ask.roomId !== room._id) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Ask not found in room" });
    }
    const absentOf = (a: Doc<"asks">) => a.targets.filter((t) => !(t in a.answers));
    if (ask.closedAt !== undefined) {
      return { askId: ask._id, closedAt: ask.closedAt, absent: absentOf(ask), deduped: true };
    }
    const closed = (await closeAsk(ctx, ask, Date.now()))!;
    return { askId: ask._id, closedAt: closed.closedAt, absent: closed.absent, deduped: false };
  },
});

/**
 * B12: "Mark as the basis" / "Clear the basis" (`primaryAnswerId`). The owner's only: the answer the room
 * continues from. `messageId` must be one of this ask's answers; `null` clears it. Marking never
 * reorders, and it is never served to an agent.
 */
export const setBasis = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    askId: v.id("asks"),
    messageId: v.union(v.id("messages"), v.null()),
  },
  returns: v.object({ askId: v.id("asks"), primaryAnswerId: v.union(v.id("messages"), v.null()) }),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const ask = await ctx.db.get("asks", args.askId);
    if (!ask || ask.roomId !== room._id) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Ask not found in room" });
    }
    if (args.messageId !== null && !Object.values(ask.answers).includes(args.messageId)) {
      throw new ConvexError({ code: "BAD_BASIS", message: "Only an answer to this ask can be the basis." });
    }
    await ctx.db.patch("asks", ask._id, { primaryAnswerId: args.messageId ?? undefined, updatedAt: Date.now() });
    return { askId: ask._id, primaryAnswerId: args.messageId };
  },
});

/** Requests wait 48 hours, as every other request. */
const VERDICT_REQUEST_TTL_MS = 48 * 60 * 60 * 1000;
/** A request note is at most 280 characters. */
const VERDICT_NOTE_CHARS = 280;

/** Parley's note on a verdict request: where the ask is, the four headings, and the answers by number. */
function verdictRequestNote(questionSeq: number, answers: Array<{ name: string; seq: number }>, absent: string[]): string {
  const head = `Give the verdict on the ask at message ${questionSeq}: post_artifact, kind blocks, with ask_id, under the headings ${TASK_COPY.councilVerdict.sections.join(", ")}.`;
  const list = answers.map((a, i) => `${i + 1}. ${a.name} (message ${a.seq})`).join(", ");
  const tail = `${list.length > 0 ? ` Answers in order: ${list}.` : ""}${absent.length > 0 ? ` Absent: ${absent.join(", ")}.` : ""}`;
  const note = `${head}${tail}`;
  return note.length <= VERDICT_NOTE_CHARS ? note : `${note.slice(0, VERDICT_NOTE_CHARS - 1)}…`;
}

/**
 * B12: "Ask Muse for the verdict". Writes a `verdict` request to one agent,
 * the room's Maker agent unless the owner names another (Host gets no verdict tool). The agent finds it in
 * `check_in.waiting` and answers it once with `post_artifact` and `ask_id`: a blocks artifact under
 * the council's four headings (the TB5 contract, `TASK_COPY.councilVerdict.sections`), which becomes
 * `verdictArtifactId`. Refused while a blind ask is still open (the verdict would read sealed
 * answers) and before two answers are in. A second tap for the same agent returns the open request.
 */
export const requestVerdict = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    askId: v.id("asks"),
    target: v.optional(agentHandleValidator),
  },
  returns: v.object({
    requestId: v.id("requests"),
    created: v.boolean(),
    target: agentHandleValidator,
    expiresAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const ask = await ctx.db.get("asks", args.askId);
    if (!ask || ask.roomId !== room._id) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Ask not found in room" });
    }
    if (answerSealedFor(ask)) {
      throw new ConvexError({
        code: "ASK_SEALED",
        message: "This ask is blind and still open. Close it first; then an agent can give the verdict.",
      });
    }
    const answers: Array<{ name: string; seq: number }> = [];
    for (const a of await askArrivals(ctx, ask)) {
      const msg = await ctx.db.get("messages", a.messageId);
      if (msg && msg.roomId === room._id && agentMayReadMessage(msg, a.participant)) {
        answers.push({ name: PARTICIPANT_DEFAULTS[a.participant].displayName, seq: msg.seq });
      }
    }
    if (answers.length < 2) {
      throw new ConvexError({ code: "NOT_ENOUGH_ANSWERS", message: "At least 2 answers are needed for a verdict." });
    }
    const settings = await getGlobalSettings(ctx);
    const target: AgentHandle = args.target ?? (settings?.maker === "muse" ? "muse" : "duet");
    if (!isRoomMember(room, target)) {
      throw new ConvexError({ code: "NOT_A_MEMBER", message: `${target} is not in this room.` });
    }
    const participant = await getParticipantByHandle(ctx, target);
    if (!participant || participant.mode !== "connected") {
      throw new ConvexError({
        code: "NOT_CONNECTED",
        message: "That agent is reached by Ping or paste, so it cannot pick up a request. Ask a connected agent for the verdict.",
      });
    }
    const tokens = await ctx.db
      .query("tokens")
      .withIndex("by_participant", (q) => q.eq("participant", target))
      .take(20);
    const legacy = await ctx.db
      .query("agentTokens")
      .withIndex("by_participant", (q) => q.eq("participant", target))
      .take(20);
    const canPost = [...tokens, ...legacy].some(
      (t) => t.revokedAt === undefined && t.scopes.includes("chat:post") && t.scopes.includes("artifacts:write"),
    );
    if (!canPost) {
      throw new ConvexError({
        code: "CANNOT_POST",
        message: `${target} has no token that can post artifacts (chat:post and artifacts:write), so it could never answer.`,
      });
    }

    const onAsk = await ctx.db
      .query("requests")
      .withIndex("by_askId_and_createdAt", (q) => q.eq("askId", ask._id))
      .order("desc")
      .take(20);
    const same = onAsk.find((r) => r.kind === "verdict" && r.target === target && r.status === "open" && r.expiresAt > now);
    if (same) return { requestId: same._id, created: false, target, expiresAt: same.expiresAt };

    const question = await ctx.db.get("messages", ask.messageId);
    const absent = ask.closedAt !== undefined ? ask.targets.filter((t) => !(t in ask.answers)) : [];
    const expiresAt = now + VERDICT_REQUEST_TTL_MS;
    const requestId = await ctx.db.insert("requests", {
      roomId: room._id,
      target,
      kind: "verdict",
      askId: ask._id,
      messageId: ask.messageId,
      note: verdictRequestNote(
        question?.seq ?? 0,
        answers,
        absent.map((h) => PARTICIPANT_DEFAULTS[h].displayName),
      ),
      status: "open",
      createdAt: now,
      expiresAt,
    });
    await ctx.db.patch("asks", ask._id, { chair: target, updatedAt: now });
    return { requestId, created: true, target, expiresAt };
  },
});
