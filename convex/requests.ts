/**
 * Ownership: Owner requests to one agent (`convex/requests.ts`).
 * Rows here are written only by owner mutations (an agent can never create one: 5 rule 9). H1 adds
 * the `extract_due` kind: "Pull to-dos from this" when Host cannot run. The agent finds the row in
 * `check_in.waiting`. B9 adds the owner's `expand` and `critique` requests on one artifact ("Ask Duet
 * to expand this", "Ask Muse for edits"): a batch from the target on that artifact fulfils every
 * open one (the turn gate, `loopRules.checkObjectTurn`), and creating one is never an owner touch.
 */

import { buildExtractDueRequestNote, medianGapMs } from "@parley/core";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { isLiveKind } from "./liveModel";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import { getParticipantByHandle, isRoomMember } from "./room";
import { agentHandleValidator, requestStatusValidator } from "./schema";
import { hasControlOrBidiChars } from "./validation";

/** Requests wait 48 hours (7.5). */
export const REQUEST_TTL_MS = 48 * 60 * 60 * 1000;

/**
 * Writes (or reuses) the open `extract_due` request asking `target` to pull the to-dos from the
 * rundown `message`. One open request per message and target: a second tap returns the first.
 * Call only from an owner mutation, after it checked the room, the message and the target's
 * membership.
 */
export async function writeExtractDueRequest(
  ctx: MutationCtx,
  args: {
    room: Doc<"rooms">;
    message: Doc<"messages">;
    target: Doc<"requests">["target"];
    now: number;
  },
): Promise<{ requestId: Id<"requests">; created: boolean }> {
  const open = await ctx.db
    .query("requests")
    .withIndex("by_messageId_and_status", (q) => q.eq("messageId", args.message._id).eq("status", "open"))
    .take(20);
  const existing = open.find(
    (r) => r.kind === "extract_due" && r.target === args.target && r.roomId === args.room._id && r.expiresAt > args.now,
  );
  if (existing) return { requestId: existing._id, created: false };

  const requestId = await ctx.db.insert("requests", {
    roomId: args.room._id,
    target: args.target,
    kind: "extract_due",
    messageId: args.message._id,
    note: buildExtractDueRequestNote(args.message.seq),
    status: "open",
    createdAt: args.now,
    expiresAt: args.now + REQUEST_TTL_MS,
  });
  return { requestId, created: true };
}

const EXPIRE_BATCH = 100;

/**
 * Audit #7 (hourly cron): marks open requests past `expiresAt` as `expired`, so old rows stop
 * crowding `check_in.waiting` and nothing can fulfil them. Continues while a batch came back full.
 */
export const expireOpenRequests = internalMutation({
  args: {},
  returns: v.object({ expired: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("requests")
      .withIndex("by_status_and_expiresAt", (q) => q.eq("status", "open").lte("expiresAt", now))
      .take(EXPIRE_BATCH);
    for (const r of rows) await ctx.db.patch("requests", r._id, { status: "expired" });
    if (rows.length === EXPIRE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.requests.expireOpenRequests, {});
    }
    return { expired: rows.length };
  },
});

// ---------------------------------------------------------------------------------------------
// B9: owner requests on an artifact.
// ---------------------------------------------------------------------------------------------

const NOTE_CHARS = 280;
/** Open requests per target agent (check_in.waiting reads the newest 20). */
const OPEN_PER_TARGET = 10;
const TEXT_KINDS = new Set<Doc<"artifacts">["kind"]>(["markdown", "blocks", "code", "json", "csv"]);

const requestRowValidator = v.object({
  requestId: v.id("requests"),
  target: agentHandleValidator,
  kind: v.union(v.literal("expand"), v.literal("critique")),
  nodeId: v.union(v.string(), v.null()),
  note: v.union(v.string(), v.null()),
  status: requestStatusValidator,
  createdAt: v.number(),
  expiresAt: v.number(),
  fulfilledAt: v.union(v.number(), v.null()),
  /** The target's usual gap between visits (median of its recent read gaps, from presence facts), or null when it has none yet. */
  usualGapMs: v.union(v.number(), v.null()),
});

/**
 * "Ask Duet to expand this" (a node, or the whole map, board or list) or "Ask Muse for edits" on
 * one. Documents are refused until B10 (suggested edits). The target must be a connected agent in the artifact's room; Host cannot
 * take requests until H2, Dots (Ping or paste) cannot call tools, and an agent with no live token
 * carrying `objects:write` could never answer, so each is refused with a reason. A second tap for the same
 * target, artifact, kind and node returns the open request. Writes nothing else: no message, no
 * touch (a request never unlocks any other agent).
 */
export const create = ownerMutation({
  args: {
    artifactId: v.id("artifacts"),
    target: agentHandleValidator,
    kind: v.union(v.literal("expand"), v.literal("critique")),
    nodeId: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  returns: v.object({ requestId: v.id("requests"), created: v.boolean(), expiresAt: v.number() }),
  handler: async (ctx, args) => {
    const art = await ctx.db.get("artifacts", args.artifactId);
    if (!art) throw new ConvexError({ code: "NOT_FOUND", message: "Artifact not found" });
    if (art.ownerOnly === true) {
      throw new ConvexError({ code: "KEPT_FROM_AGENTS", message: "This is kept from agents. Turn that off first to ask one for help." });
    }
    // Tasks TB3 review B1: a task's document is for its members; a request would hand its id to an agent.
    if (art.taskId !== undefined) {
      throw new ConvexError({ code: "TASK_ARTIFACT", message: "This document belongs to a task. Ask inside the task." });
    }
    if (art.resultCardOf !== undefined) {
      throw new ConvexError({ code: "RESULT_CARD", message: "That is a task's result card. Parley writes it; agents cannot change it." });
    }
    const room = await ctx.db.get("rooms", art.roomId);
    if (!room || room.archivedAt !== undefined) {
      throw new ConvexError({ code: "ROOM_ARCHIVED", message: "This artifact's room is archived." });
    }
    if (art.slug === "ledger" && room.ledgerArtifactId !== art._id) {
      throw new ConvexError({ code: "LEDGER_OFF", message: "The room ledger is switched off. Turn it back on to ask an agent about it." });
    }
    if (!isLiveKind(art.kind) && !TEXT_KINDS.has(art.kind)) {
      throw new ConvexError({
        code: "NOT_SUPPORTED",
        message: "Agents can only be asked about text documents, maps, boards and lists.",
      });
    }
    if (args.nodeId !== undefined) {
      if (!isLiveKind(art.kind)) {
        throw new ConvexError({ code: "VALIDATION_ERROR", message: "Documents do not have nodes." });
      }
      const row = await ctx.db
        .query("liveDocs")
        .withIndex("by_artifactId", (q) => q.eq("artifactId", art._id))
        .unique();
      if (!row || !row.nodes.some((n) => n.id === args.nodeId)) {
        throw new ConvexError({ code: "NOT_FOUND", message: "That node is no longer there." });
      }
    }
    const note = args.note?.replace(/\s+/gu, " ").trim();
    if (note !== undefined && (note.length > NOTE_CHARS || hasControlOrBidiChars(note))) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: `The note must be plain text, at most ${NOTE_CHARS} characters.` });
    }
    if (!isRoomMember(room, args.target)) {
      throw new ConvexError({ code: "NOT_A_MEMBER", message: `${args.target} is not in this room.` });
    }
    const participant = await getParticipantByHandle(ctx, args.target);
    if (!participant || participant.mode !== "connected") {
      throw new ConvexError({
        code: "NOT_CONNECTED",
        message: "That agent is reached by Ping or paste, so it cannot pick up a request. Paste its reply with Add to map instead.",
      });
    }

    // An agent that cannot edit could never answer: say so now rather than after 48 hours.
    const tokens = await ctx.db
      .query("tokens")
      .withIndex("by_participant", (q) => q.eq("participant", args.target))
      .take(20);
    const legacy = await ctx.db
      .query("agentTokens")
      .withIndex("by_participant", (q) => q.eq("participant", args.target))
      .take(20);
    const canEdit = [...tokens, ...legacy].some((t) => t.revokedAt === undefined && t.scopes.includes("objects:write"));
    if (!canEdit) {
      throw new ConvexError({
        code: "CANNOT_EDIT",
        message: `${args.target} cannot edit maps, boards and lists yet: turn on "objects:write" for its token first.`,
      });
    }

    const now = Date.now();
    const open = await ctx.db
      .query("requests")
      .withIndex("by_artifactId_and_status", (q) => q.eq("artifactId", art._id).eq("status", "open"))
      .take(20);
    const same = open.find(
      (r) => r.target === args.target && r.kind === args.kind && (r.nodeId ?? null) === (args.nodeId ?? null) && r.expiresAt > now,
    );
    if (same) return { requestId: same._id, created: false, expiresAt: same.expiresAt };
    const forTarget = await ctx.db
      .query("requests")
      .withIndex("by_target_and_status", (q) => q.eq("target", args.target).eq("status", "open"))
      .take(OPEN_PER_TARGET + 1);
    if (forTarget.filter((r) => r.expiresAt > now).length >= OPEN_PER_TARGET) {
      throw new ConvexError({
        code: "REQUESTS_FULL",
        message: `${args.target} already has ${OPEN_PER_TARGET} requests waiting. Cancel one or wait for it to check in.`,
      });
    }
    const expiresAt = now + REQUEST_TTL_MS;
    const requestId = await ctx.db.insert("requests", {
      roomId: room._id,
      target: args.target,
      kind: args.kind,
      artifactId: art._id,
      ...(args.nodeId !== undefined ? { nodeId: args.nodeId } : {}),
      ...(note !== undefined && note.length > 0 ? { note } : {}),
      status: "open",
      createdAt: now,
      expiresAt,
    });
    return { requestId, created: true, expiresAt };
  },
});

/** Cancel an open request ("Cancel" beside the waiting sentence). Closed ones stay as they are. */
export const cancel = ownerMutation({
  args: { requestId: v.id("requests") },
  returns: v.object({ status: requestStatusValidator }),
  handler: async (ctx, args) => {
    const r = await ctx.db.get("requests", args.requestId);
    if (!r) throw new ConvexError({ code: "NOT_FOUND", message: "Request not found" });
    if (r.status !== "open") return { status: r.status };
    await ctx.db.patch("requests", r._id, { status: "cancelled" });
    return { status: "cancelled" as const };
  },
});

/**
 * The waiting sentences for one artifact: its open `expand` and `critique`
 * requests, then the newest closed ones (so "did not pick this up. Ask again" can be drawn after
 * 48 hours). An open row past `expiresAt` is reported as expired before the hourly sweep runs.
 */
export const listForArtifact = ownerQuery({
  args: { artifactId: v.id("artifacts") },
  returns: v.array(requestRowValidator),
  handler: async (ctx, args) => {
    const now = Date.now();
    const out = [];
    // One `agentState` read per distinct target (at most four agents), never one per row.
    const gaps = new Map<string, number | null>();
    const gapOf = async (target: Doc<"requests">["target"]): Promise<number | null> => {
      if (!gaps.has(target)) {
        const st = await ctx.db.query("agentState").withIndex("by_participant", (q) => q.eq("participant", target as Doc<"agentState">["participant"])).first();
        gaps.set(target, medianGapMs(st?.readGapsMs ?? []));
      }
      return gaps.get(target) ?? null;
    };
    for (const status of ["open", "fulfilled", "expired"] as const) {
      const rows = await ctx.db
        .query("requests")
        .withIndex("by_artifactId_and_status", (q) => q.eq("artifactId", args.artifactId).eq("status", status))
        .order("desc")
        .take(status === "open" ? 20 : 5);
      for (const r of rows) {
        if (r.kind !== "expand" && r.kind !== "critique") continue;
        if (r.target === "host") continue;
        out.push({
          requestId: r._id,
          target: r.target,
          kind: r.kind,
          nodeId: r.nodeId ?? null,
          note: r.note ?? null,
          status: r.status === "open" && r.expiresAt <= now ? ("expired" as const) : r.status,
          createdAt: r.createdAt,
          expiresAt: r.expiresAt,
          fulfilledAt: r.fulfilledAt ?? null,
          usualGapMs: await gapOf(r.target),
        });
      }
    }
    return out;
  },
});
