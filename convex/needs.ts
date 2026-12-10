/**
 * Ownership: Needs you (`convex/needs.ts`).
 * One loader (`loadNeeds`) fans in over indexed reads and returns the rows; `needs.list` returns
 * them and `needs.count` is exactly their number, so a badge can never drift from the list. The
 * Today page (`today.get`, `today.summary`) uses the same loader. No table holds a copy.
 *
 * Sources, each read through a global status index and bounded to 50: pending `actions`, open
 * `questions`, open `proposals`, `dueItems` suggested, `liveDocs` with loose nodes, and agent flags
 * from `agentState`. Order: connection approvals, other approvals, then questions, suggestions,
 * proposals and loose nodes oldest first, then flags (core `compareNeeds`).
 *
 * Never read here: `jobListings` or any desk post (Jobs never counts, never waits on the owner), unread
 * messages, and `requests` (the owner's own asks of an agent are not waiting on the owner). A row whose room is
 * archived or gone is left out of the rows and the count alike (nothing in it can be answered).
 * Time-based rows (an action or question past its expiry, a stale agent) move when the query
 * re-runs, like every other reactive read here.
 */

import { v } from "convex/values";
import {
  NEEDS_LIMITS,
  PRESENCE_WINDOWS,
  actionSentence,
  compareNeeds,
  connectionCallSentence,
  effectiveQuestionStatus,
  flagSentence,
  looseSentence,
  needsName,
  needsPlain,
  proposalSentence,
  questionSentence,
  sha256Hex,
  staleAfterMs,
  suggestionSentence,
  type NeedsKind,
  type NeedsTarget,
} from "@parley/core";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { ownerQuery } from "./ownerGuard";
import { getActionPayloadTargets } from "./room";
import { participantHandleValidator } from "./schema";
import { AGENT_HANDLES, PENDING_ACTION_TTL_MS, type ParticipantHandle } from "./validation";

export type NeedsRow = {
  kind: NeedsKind;
  roomId: Id<"rooms"> | null;
  agent: ParticipantHandle;
  sentence: string;
  createdAt: number;
  target: NeedsTarget;
};

const needsKindValidator = v.union(
  v.literal("connection_call"),
  v.literal("action"),
  v.literal("question"),
  v.literal("suggestion"),
  v.literal("proposal"),
  v.literal("loose"),
  v.literal("flag"),
);

const needsTargetValidator = v.union(
  v.object({
    type: v.literal("action"),
    actionId: v.string(),
    payloadHash: v.string(),
    expiresAt: v.number(),
    argsDisplay: v.union(v.string(), v.null()),
  }),
  v.object({
    type: v.literal("question"),
    questionId: v.string(),
    messageId: v.string(),
    options: v.array(v.string()),
    allowText: v.boolean(),
    expiresAt: v.number(),
  }),
  v.object({ type: v.literal("suggestion"), itemId: v.string(), updatedAt: v.number() }),
  v.object({ type: v.literal("proposal"), proposalId: v.string(), artifactId: v.string() }),
  v.object({ type: v.literal("loose"), artifactId: v.string(), count: v.number() }),
  v.object({
    type: v.literal("flag"),
    flag: v.union(v.literal("stale"), v.literal("refusals")),
    at: v.union(v.number(), v.null()),
    count: v.union(v.number(), v.null()),
  }),
);

export const needsRowValidator = v.object({
  kind: needsKindValidator,
  roomId: v.union(v.id("rooms"), v.null()),
  agent: participantHandleValidator,
  sentence: v.string(),
  createdAt: v.number(),
  target: needsTargetValidator,
});

/** Pretty JSON of exactly the stored payload text (the same rendering `admin.listPendingActions` serves). */
function renderPayload(payload: string): string {
  try {
    return JSON.stringify(JSON.parse(payload), null, 2);
  } catch {
    return payload;
  }
}

function connectionNames(payload: string): { tool: string; connector: string } | null {
  try {
    const p = JSON.parse(payload) as { tool?: unknown; connectorName?: unknown };
    if (typeof p.tool === "string" && typeof p.connectorName === "string") {
      return { tool: p.tool, connector: p.connectorName };
    }
  } catch {
    // fall through
  }
  return null;
}

/** All rows waiting on the owner at `now`, in display order. Bounded: at most 50 read per source. */
export async function loadNeeds(ctx: QueryCtx, now: number): Promise<NeedsRow[]> {
  const rows: NeedsRow[] = [];
  const take = NEEDS_LIMITS.perSource;

  const rooms = new Map<Id<"rooms">, Doc<"rooms"> | null>();
  const roomOpen = async (roomId: Id<"rooms">): Promise<boolean> => {
    if (!rooms.has(roomId)) rooms.set(roomId, await ctx.db.get("rooms", roomId));
    const room = rooms.get(roomId);
    return room !== null && room !== undefined && room.archivedAt === undefined;
  };

  // Pending actions. Newest first, so rows past their expiry that nothing has swept yet cannot
  // fill the read ahead of live ones.
  const actions = await ctx.db
    .query("actions")
    .withIndex("by_status_and_createdAt", (q) => q.eq("status", "pending"))
    .order("desc")
    .take(take);
  for (const a of actions) {
    const expiresAt = a.expiresAt ?? a.createdAt + PENDING_ACTION_TTL_MS;
    if (now >= expiresAt || !(await roomOpen(a.roomId))) continue;
    let sentence: string;
    let kind: NeedsKind;
    if (a.type === "mcp_tool_call") {
      kind = "connection_call";
      const names = connectionNames(a.payload);
      sentence = names
        ? connectionCallSentence(a.proposedBy, names.tool, names.connector)
        : `${needsName(a.proposedBy)} wants to use a connection.`;
    } else {
      kind = "action";
      sentence = actionSentence(a.type, a.proposedBy, getActionPayloadTargets(a.type, a.payload).targets);
    }
    rows.push({
      kind,
      roomId: a.roomId,
      agent: a.proposedBy,
      sentence,
      createdAt: a.createdAt,
      target: {
        type: "action",
        actionId: a._id,
        // Older rows may lack the stored hash: serve the same fallback `admin.listPendingActions` does.
        payloadHash: a.payloadHash ?? (await sha256Hex(a.payload)),
        expiresAt,
        argsDisplay: a.type === "mcp_tool_call" ? renderPayload(a.payload) : null,
      },
    });
  }

  // Open questions.
  const questions = await ctx.db
    .query("questions")
    .withIndex("by_status_and_createdAt", (q) => q.eq("status", "open"))
    .order("desc")
    .take(take);
  for (const q of questions) {
    if (effectiveQuestionStatus(q, now) !== "open" || !(await roomOpen(q.roomId))) continue;
    rows.push({
      kind: "question",
      roomId: q.roomId,
      agent: q.agent,
      sentence: questionSentence(q.agent, q.text),
      createdAt: q.createdAt,
      target: {
        type: "question",
        questionId: q._id,
        messageId: q.messageId,
        options: q.options,
        allowText: q.allowText,
        expiresAt: q.expiresAt,
      },
    });
  }

  // Suggested to-dos. Each agent holds at most 5, so 50 reads them all.
  const suggested = await ctx.db
    .query("dueItems")
    .withIndex("by_status_and_dayKey", (q) => q.eq("status", "suggested"))
    .take(take);
  for (const s of suggested) {
    rows.push({
      kind: "suggestion",
      roomId: s.sourceRoomId ?? null,
      agent: s.filedBy,
      sentence: suggestionSentence(s.filedBy, s.kind, s.text),
      createdAt: s.createdAt,
      target: { type: "suggestion", itemId: s._id, updatedAt: s.updatedAt },
    });
  }

  // Open proposals.
  const proposals = await ctx.db
    .query("proposals")
    .withIndex("by_status_and_createdAt", (q) => q.eq("status", "open"))
    .order("desc")
    .take(take);
  for (const p of proposals) {
    if (now >= p.expiresAt || !(await roomOpen(p.roomId))) continue;
    const artifact = await ctx.db.get("artifacts", p.artifactId);
    if (!artifact) continue;
    rows.push({
      kind: "proposal",
      roomId: p.roomId,
      agent: p.author,
      sentence: proposalSentence(p.author, artifact.title),
      createdAt: p.createdAt,
      target: { type: "proposal", proposalId: p._id, artifactId: p.artifactId },
    });
  }

  // Loose nodes on a live document.
  const loose = await ctx.db
    .query("liveDocs")
    .withIndex("by_hasLoose", (q) => q.eq("hasLoose", true))
    .take(take);
  for (const doc of loose) {
    if (doc.loose.length === 0 || !(await roomOpen(doc.roomId))) continue;
    const artifact = await ctx.db.get("artifacts", doc.artifactId);
    if (!artifact) continue;
    const first = doc.nodes.find((n) => n.id === doc.loose[0]!.nodeId);
    rows.push({
      kind: "loose",
      roomId: doc.roomId,
      agent: first?.author ?? "owner",
      sentence: looseSentence(doc.loose.length, artifact.title),
      createdAt: doc.updatedAt,
      target: { type: "loose", artifactId: doc.artifactId, count: doc.loose.length },
    });
  }

  // Agent flags, from `agentState` alone. An agent that never came, a Ping or paste agent and a
  // paused agent get none (Agents and the doctor already say so). "Posted the same thing twice"
  // would need a read of each room's messages, so it is not raised here.
  for (const agent of AGENT_HANDLES) {
    const state = (
      await ctx.db
        .query("agentState")
        .withIndex("by_participant", (q) => q.eq("participant", agent))
        .take(1)
    )[0];
    if (!state) continue;
    const participant = await ctx.db
      .query("participants")
      .withIndex("by_handle", (q) => q.eq("handle", agent))
      .unique();
    if (!participant || participant.mode !== "connected" || participant.paused) continue;
    const activity = Math.max(state.lastReadAt ?? -Infinity, state.lastCheckInAt ?? -Infinity);
    if (Number.isFinite(activity) && now - activity > staleAfterMs(state.readGapsMs)) {
      rows.push({
        kind: "flag",
        roomId: null,
        agent,
        sentence: flagSentence("stale", agent, null),
        createdAt: activity,
        target: { type: "flag", flag: "stale", at: activity, count: null },
      });
    }
    if (state.refusalStreak >= PRESENCE_WINDOWS.refusalStreakFlag) {
      const at = state.lastRefusalAt ?? state.updatedAt;
      rows.push({
        kind: "flag",
        roomId: null,
        agent,
        sentence: flagSentence("refusals", agent, state.refusalStreak),
        createdAt: at,
        target: { type: "flag", flag: "refusals", at, count: state.refusalStreak },
      });
    }
  }

  for (const row of rows) row.sentence = needsPlain(row.sentence);
  return rows.sort(compareNeeds);
}

/** Everything waiting on the owner, in order. Rows are `{kind, roomId, agent, sentence, createdAt, target}`. */
export const list = ownerQuery({
  args: {},
  returns: v.array(needsRowValidator),
  handler: async (ctx) => await loadNeeds(ctx, Date.now()),
});

/**
 * The number of rows `list` returns, nothing else (Today's count with due-today, the Dock and web
 * badges). It is the loader's row count, so it matches the list by construction.
 */
export const count = ownerQuery({
  args: {},
  returns: v.object({ count: v.number() }),
  handler: async (ctx) => ({ count: (await loadNeeds(ctx, Date.now())).length }),
});
