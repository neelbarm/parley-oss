/**
 * Ownership: Question cards (`convex/questions.ts`).
 * Owner `answer` posts the owner's answer as one owner slip (no mentions, `answerToQuestionId`) that unlocks
 * only the asking agent; the hourly sweep marks questions past 72 hours as expired. Every read also
 * treats `expiresAt <= now` as expired, so the sweep is housekeeping, not correctness. The agent side
 * (`ask_owner`) lives in `gateway.ts`.
 */

import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { ownerMutation } from "./ownerGuard";
import { insertRoomMessage, resolveOwnerRoomMutation } from "./room";
import { agentHandleValidator, questionStatusValidator } from "./schema";
import {
  AGENT_HANDLES,
  MAX_CLIENT_ID_CHARS,
  QUESTION_LIMITS,
  effectiveQuestionStatus,
  formatQuestionAnswerText,
  type AgentHandle,
} from "./validation";

/** Owner-facing view of a question, embedded in `messages.feed` on the card message. */
export const questionViewValidator = v.object({
  id: v.id("questions"),
  agent: agentHandleValidator,
  text: v.string(),
  options: v.array(v.string()),
  allowText: v.boolean(),
  status: questionStatusValidator,
  answerIndex: v.union(v.number(), v.null()),
  answerText: v.union(v.string(), v.null()),
  answeredAt: v.union(v.number(), v.null()),
  answerMessageId: v.union(v.id("messages"), v.null()),
  expiresAt: v.number(),
  createdAt: v.number(),
});

export function toQuestionView(q: Doc<"questions">, now: number) {
  return {
    id: q._id,
    agent: q.agent,
    text: q.text,
    options: q.options,
    allowText: q.allowText,
    status: effectiveQuestionStatus(q, now),
    answerIndex: q.answerIndex ?? null,
    answerText: q.answerText ?? null,
    answeredAt: q.answeredAt ?? null,
    answerMessageId: q.answerMessageId ?? null,
    expiresAt: q.expiresAt,
    createdAt: q.createdAt,
  };
}

/**
 * An agent's questions still open at `now`, plus rows whose status says open but whose time has
 * passed (`stale`; callers in a mutation may mark them expired). Read through the agent's own
 * index: every agent is capped at three open questions, so a few rows cover them all.
 */
export async function openQuestionsForAgent(
  ctx: QueryCtx,
  agent: AgentHandle,
  now: number,
): Promise<{ live: Doc<"questions">[]; stale: Doc<"questions">[] }> {
  const mine = await ctx.db
    .query("questions")
    .withIndex("by_agent_and_status", (q) => q.eq("agent", agent).eq("status", "open"))
    .take(50);
  return {
    live: mine.filter((r) => effectiveQuestionStatus(r, now) === "open"),
    stale: mine.filter((r) => effectiveQuestionStatus(r, now) === "expired"),
  };
}

/**
 * Closes open questions nobody can answer any more: the card was hidden, the room archived or the
 * asking agent removed. They become `withdrawn`, which frees the agent's slots, and `answer` then
 * refuses them with QUESTION_CLOSED. Pass `agents` to limit to those askers and `messageId` for one card.
 */
export async function withdrawOpenQuestions(
  ctx: MutationCtx,
  params: { roomId: Id<"rooms">; agents?: readonly AgentHandle[]; messageId?: Id<"messages"> },
): Promise<number> {
  let withdrawn = 0;
  for (const agent of params.agents ?? AGENT_HANDLES) {
    const open = await ctx.db
      .query("questions")
      .withIndex("by_roomId_and_agent_and_status", (q) =>
        q.eq("roomId", params.roomId).eq("agent", agent).eq("status", "open"),
      )
      .take(10);
    for (const row of open) {
      if (params.messageId !== undefined && row.messageId !== params.messageId) continue;
      await ctx.db.patch("questions", row._id, { status: "withdrawn" });
      withdrawn += 1;
    }
  }
  return withdrawn;
}

/**
 * The owner replied to a question card in the owner's own words (a plain `send` with `replyTo` on the card):
 * that is an answer, so the question is answered and frees its slot. Gating is untouched: the reply is
 * an ordinary owner message (it addresses the asker because it replies to its slip).
 */
export async function answerQuestionByReply(
  ctx: MutationCtx,
  card: Doc<"messages">,
  reply: { messageId: Id<"messages">; text: string },
  now: number,
): Promise<boolean> {
  if (card.questionId === undefined) return false;
  const question = await ctx.db.get("questions", card.questionId);
  if (!question || effectiveQuestionStatus(question, now) !== "open") return false;
  await ctx.db.patch("questions", question._id, {
    status: "answered",
    answerText: reply.text.trim().slice(0, QUESTION_LIMITS.answerTextChars),
    answeredAt: now,
    answerMessageId: reply.messageId,
  });
  return true;
}

/**
 * The owner answers a question card. Posts one owner slip replying to the card: the chosen option,
 * the owner's own words (only if the agent allowed text), or both. A second call returns the first slip.
 */
export const answer = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    questionId: v.id("questions"),
    option: v.optional(v.number()),
    text: v.optional(v.string()),
    clientId: v.optional(v.string()),
  },
  returns: v.object({
    deduped: v.boolean(),
    messageId: v.id("messages"),
    seq: v.number(),
    // The stored answer, so a client whose tap was dropped (a different second answer returns the first slip) can reconcile.
    answerIndex: v.optional(v.union(v.number(), v.null())),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const question = await ctx.db.get("questions", args.questionId);
    if (!question || (args.roomId !== undefined && question.roomId !== args.roomId)) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Question not found in this room" });
    }

    if (question.status === "answered" && question.answerMessageId !== undefined) {
      const slip = await ctx.db.get("messages", question.answerMessageId);
      if (slip) {
        return { deduped: true, messageId: slip._id, seq: slip.seq, answerIndex: question.answerIndex ?? null };
      }
    }

    const room = await resolveOwnerRoomMutation(ctx, question.roomId);
    const status = effectiveQuestionStatus(question, now);
    if (status === "expired") {
      throw new ConvexError({
        code: "QUESTION_EXPIRED",
        message: "This question expired after 72 hours. Reply in the room instead.",
      });
    }
    if (status !== "open") {
      throw new ConvexError({ code: "QUESTION_CLOSED", message: "This question is no longer open." });
    }

    let optionText: string | null = null;
    if (args.option !== undefined) {
      if (!Number.isInteger(args.option) || args.option < 0 || args.option >= question.options.length) {
        throw new ConvexError({
          code: "VALIDATION_ERROR",
          message: `option must be 0 to ${question.options.length - 1}`,
        });
      }
      optionText = question.options[args.option]!;
    }
    let ownText: string | null = null;
    if (args.text !== undefined && args.text.trim().length > 0) {
      if (!question.allowText) {
        throw new ConvexError({
          code: "VALIDATION_ERROR",
          message: "This question takes one of its options, not your own words.",
        });
      }
      ownText = args.text.trim();
      if (ownText.length > QUESTION_LIMITS.answerTextChars) {
        throw new ConvexError({
          code: "VALIDATION_ERROR",
          message: `Your answer must be at most ${QUESTION_LIMITS.answerTextChars} characters.`,
        });
      }
    }
    if (optionText === null && ownText === null) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: question.allowText ? "Pick an option or write an answer." : "Pick an option.",
      });
    }

    let clientId: string | undefined;
    if (args.clientId !== undefined) {
      clientId = args.clientId.trim();
      if (clientId.length === 0 || clientId.length > MAX_CLIENT_ID_CHARS) {
        throw new ConvexError({ code: "VALIDATION_ERROR", message: "Invalid clientId" });
      }
      const taken = await ctx.db
        .query("messages")
        .withIndex("by_roomId_and_clientId", (q) => q.eq("roomId", room._id).eq("clientId", clientId))
        .first();
      if (taken) {
        throw new ConvexError({
          code: "IDEMPOTENCY_CONFLICT",
          message: "clientId already used with a different message",
        });
      }
    }

    const card = await ctx.db.get("messages", question.messageId);
    if (card?.hiddenAt !== undefined) {
      // Hiding withdraws the question (messages.hide); a card hidden before that existed is refused the same way.
      throw new ConvexError({ code: "QUESTION_CLOSED", message: "This question is no longer open." });
    }
    const inserted = await insertRoomMessage(ctx, {
      room,
      author: "owner",
      authorType: "human",
      text: formatQuestionAnswerText(optionText, ownText),
      ...(card && card.roomId === room._id ? { replyTo: card._id } : {}),
      via: "app",
      ...(clientId !== undefined ? { clientId } : {}),
      hop: 0,
      createdAt: now,
      noMentions: true,
      answerToQuestionId: question._id,
    });

    await ctx.db.patch("questions", question._id, {
      status: "answered",
      ...(args.option !== undefined ? { answerIndex: args.option } : {}),
      ...(ownText !== null ? { answerText: ownText } : {}),
      answeredAt: now,
      answerMessageId: inserted.messageId,
    });

    return {
      deduped: false,
      messageId: inserted.messageId,
      seq: inserted.seq,
      answerIndex: args.option ?? null,
    };
  },
});

/** Flips one question to expired at its `expiresAt` (scheduled when it is asked; the hourly sweep is the backstop). */
export const expireOne = internalMutation({
  args: { questionId: v.id("questions") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("questions", args.questionId);
    if (row && row.status === "open" && row.expiresAt <= Date.now()) {
      await ctx.db.patch("questions", row._id, { status: "expired" });
    }
    return null;
  },
});

/** Hourly sweep: marks open questions past their 72 hours as expired (reads already treat them so). */
export const expireOpenQuestions = internalMutation({
  args: {},
  returns: v.object({ expired: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("questions")
      .withIndex("by_status_and_createdAt", (q) =>
        q.eq("status", "open").lte("createdAt", now - QUESTION_LIMITS.ttlMs),
      )
      .take(200);
    let expired = 0;
    for (const row of rows) {
      if (row.expiresAt <= now) {
        await ctx.db.patch("questions", row._id, { status: "expired" });
        expired += 1;
      }
    }
    return { expired };
  },
});
