/**
 * Ownership: The one write a task turn may carry (`convex/taskWrites.ts`).
 * An inline artifact (a text document, at most 50 KB) or one edit batch on
 * a map, board or list already attached to the task. Everything that can fail is checked before
 * core's reducer runs (`precheckTurnWrite`), so a refused turn never leaves half a write behind and
 * no write is counted that makes nothing. `commitTurnWrite` runs only after core landed the turn, in
 * the same mutation. The artifact gets no room card row: task turns never scroll through the room.
 */

import {
  AGENT_HANDLES,
  ARTIFACT_MIME_BY_KIND,
  hasControlOrBidiChars,
  sha256Hex,
  validateArtifactContent,
  type InlineArtifactKind,
  type ParticipantHandle,
  type TaskTurnInput,
} from "@parley/core";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { agentExcerptOf, writeAgentExcerpt } from "./agentExcerpts";
import { agentVisibleArtifact } from "./agentVisibility";
import { commitLiveChange, effectiveArtifactPolicy, getLiveRow, isLiveKind, liveRowToDoc, runLiveBatch } from "./liveModel";
import { checkObjectTurn, checkRateLimit, getMemberReplyMode, recordRateEvent, type ObjectTurn } from "./loopRules";
import { documentVersionPatch, ledeField } from "./playgroundModel";
import { PROPOSAL_LIMITS, PROPOSAL_TTL_MS, bumpOpenProposalCount, proposalOpsHash } from "./proposals";
import { getGlobalSettings, getParticipantByHandle } from "./room";
import { checkAccountStorageHeadroom, recordRoomStorageDelta } from "./storageAccounting";
import type { AgentHandle } from "./validation";

type InlineKind = InlineArtifactKind;

export type TurnWritePlan =
  | {
      kind: "artifact";
      room: Doc<"rooms">;
      title: string;
      artifactKind: InlineKind;
      canonical: string;
      sizeBytes: number;
      sha256: string;
    }
  | {
      kind: "edit";
      art: Doc<"artifacts">;
      row: Doc<"liveDocs">;
      turn: Extract<ObjectTurn, { allowed: true }>;
      batch: ReturnType<typeof runLiveBatch>;
      note?: string;
    };

export type TurnWriteRefusal = { ok: false; status: 403 | 404 | 409 | 413 | 422 | 429; code: string; reason: string; retryAfterMs?: number };

/** Gateway-side refusals of a turn's write (core's own codes, TWO_WRITES and the rest, stay core's). */
export const TURN_WRITE_REASONS: Record<string, string> = {
  WRITE_NOT_SUPPORTED: "Only a connected agent can make or change something in a task. Send the turn without it.",
  ARTIFACT_INVALID: "What the turn makes was not valid for its kind. Fix it and send the turn again with a new idempotency_key.",
  STORAGE_LIMIT_EXCEEDED: "The owner's storage is full. Send the turn without the artifact.",
  ARTIFACT_NOT_FOUND: "That artifact is gone or kept from agents. Send the turn without the edit.",
  ARTIFACT_READS_OFF: "The owner has not switched on artifact access for agents yet, so maps, boards and lists cannot be changed. Send the turn without the edit.",
  EDIT_NOT_SUPPORTED: "Only maps, boards and lists take an edit batch. Make a new document in the turn instead.",
  BASE_VERSION_AHEAD: "base_version is newer than the artifact. Read it again with get_artifact.",
  NOTHING_APPLIES: "No change in the batch can apply, so nothing would be written. Fix the ops and send the turn again with a new idempotency_key.",
  PROPOSAL_OPEN: "You already have a proposal waiting on this artifact. Send the turn without the edit.",
  PROPOSALS_FULL: "You already have 5 proposals waiting for the owner. Send the turn without the edit.",
  REPLY_MODE_MUTED: "The owner has muted you in this room: you can take a turn, but not make or change anything. Send the turn without the write.",
};

function refuse(status: TurnWriteRefusal["status"], code: string, detail?: string, retryAfterMs?: number): TurnWriteRefusal {
  const base = TURN_WRITE_REASONS[code] ?? code;
  const out: TurnWriteRefusal = { ok: false, status, code, reason: detail ? `${base} ${detail}` : base };
  if (retryAfterMs !== undefined) out.retryAfterMs = retryAfterMs;
  return out;
}

function isAgentHandle(actor: string): actor is AgentHandle {
  return (AGENT_HANDLES as readonly string[]).includes(actor);
}

/**
 * Checks the turn's write before core runs. Called only for the caller's own open ticket, so nobody
 * can probe an artifact through it. Returns null when the turn carries no write, or when core must
 * refuse it on its own terms (two writes, an edit on something not attached).
 */
export async function precheckTurnWrite(
  ctx: MutationCtx,
  args: { task: Doc<"tasks">; actor: string; input: TaskTurnInput; now: number },
): Promise<{ ok: true; plan: TurnWritePlan | null } | TurnWriteRefusal> {
  const { task, actor, input, now } = args;
  if (input.artifact === undefined && input.edit_artifact === undefined) return { ok: true, plan: null };
  if (input.artifact !== undefined && input.edit_artifact !== undefined) return { ok: true, plan: null };
  const room = await ctx.db.get("rooms", task.roomId);
  if (!room) return { ok: true, plan: null };
  // An artifact's author is a room handle; runners (TB6) take a turn without a write until they have one.
  if (!isAgentHandle(actor)) return refuse(422, "WRITE_NOT_SUPPORTED");
  // A member the owner muted in the room after it got its ticket reads but does not write (B9: muted members never edit).
  if ((await getMemberReplyMode(ctx, room._id, actor)) === "muted") return refuse(409, "REPLY_MODE_MUTED");

  if (input.artifact !== undefined) {
    const kind = input.artifact.kind as InlineKind;
    const check = validateArtifactContent(kind, input.artifact.content);
    if (!check.ok) return refuse(422, "ARTIFACT_INVALID", check.error);
    if (!(await checkAccountStorageHeadroom(ctx, check.sizeBytes)).ok) return refuse(413, "STORAGE_LIMIT_EXCEEDED");
    // The hourly artifact bucket still applies inside a task.
    const rate = await checkRateLimit(ctx, actor, "artifact", now, room._id);
    if (!rate.allowed) return { ok: false, status: 429, code: rate.code, reason: rate.error, retryAfterMs: rate.retryAfterSeconds * 1000 };
    return {
      ok: true,
      plan: {
        kind: "artifact",
        room,
        title: input.artifact.title,
        artifactKind: kind,
        canonical: check.canonicalContent,
        sizeBytes: check.sizeBytes,
        sha256: await sha256Hex(check.canonicalContent),
      },
    };
  }

  const edit = input.edit_artifact!;
  const id = edit.artifact_id.length <= 64 ? ctx.db.normalizeId("artifacts", edit.artifact_id) : null;
  // Not attached: core refuses NOT_ATTACHED (a counted refusal), and nothing outside the task is read.
  if (id === null || !task.attachedArtifactIds.includes(id)) return { ok: true, plan: null };
  const art = await agentVisibleArtifact(ctx, await ctx.db.get("artifacts", id), actor);
  if (!art || art.roomId !== task.roomId) return refuse(404, "ARTIFACT_NOT_FOUND");
  if (!isLiveKind(art.kind)) return refuse(422, "EDIT_NOT_SUPPORTED");
  // TB4 review C5 (ruling): an edit batch inside a task turn on a map, board or list is behind the same
  // owner switch as every other agent read or edit of artifacts. No path attaches a live kind to a task
  // today (an attached document is one the turn created, and a turn creates inline kinds only), so
  // this is unreachable; the guard keeps it shut if one is ever added. A live kind is refused until
  // the reads switch is on; a future change that attaches one must also check `objects:write` here.
  if ((await getGlobalSettings(ctx))?.agentArtifactReadsEnabled !== true) return refuse(403, "ARTIFACT_READS_OFF");
  const row = await getLiveRow(ctx, art._id);
  if (!row) return refuse(404, "ARTIFACT_NOT_FOUND");
  if (edit.base_version > row.version) return refuse(422, "BASE_VERSION_AHEAD");
  // R3: the open ticket is the grant for exactly one batch on an attached artifact. It is passed
  // only from here; the standalone `edit_artifact` tool never receives it.
  const turn = await checkObjectTurn(ctx, { artifactId: art._id, row, agent: actor, now, grant: "ticket" });
  if (!turn.allowed) return refuse(409, turn.code);
  const rate = await checkRateLimit(ctx, actor, "artifact", now, room._id);
  if (!rate.allowed) return { ok: false, status: 429, code: rate.code, reason: rate.error, retryAfterMs: rate.retryAfterSeconds * 1000 };
  if (art.slug === "ledger") {
    return refuse(409, room.ledgerArtifactId !== art._id ? "LEDGER_OFF" : "PROPOSE_ONLY");
  }
  const batch = runLiveBatch({
    doc: liveRowToDoc(row),
    actor,
    ops: edit.ops,
    baseVersion: edit.base_version,
    policy: effectiveArtifactPolicy(art),
    removedIds: row.removedIds ?? [],
  });
  if (!batch.change && !batch.proposal) {
    const first = batch.results.find((r) => r.route === "refused");
    return refuse(422, "NOTHING_APPLIES", first ? `First refusal: ${first.code ?? "REFUSED"}.` : undefined);
  }
  if (batch.proposal) {
    const openMine = (
      await ctx.db
        .query("proposals")
        .withIndex("by_author_and_status", (q) => q.eq("author", actor).eq("status", "open"))
        .take(PROPOSAL_LIMITS.openPerAgent + 1)
    ).filter((p) => p.expiresAt > now);
    if (openMine.filter((p) => p.artifactId === art._id).length >= PROPOSAL_LIMITS.openPerArtifact) return refuse(409, "PROPOSAL_OPEN");
    if (openMine.length >= PROPOSAL_LIMITS.openPerAgent) return refuse(409, "PROPOSALS_FULL");
  }
  return { ok: true, plan: { kind: "edit", art, row, turn, batch } };
}

/**
 * Writes the turn's write after core landed the turn (same mutation). Returns what was written:
 * a new artifact to attach, or the new version of the edited one.
 */
export async function commitTurnWrite(
  ctx: MutationCtx,
  plan: TurnWritePlan,
  args: { taskId: Id<"tasks">; actor: AgentHandle; key: string; via: Doc<"liveChanges">["via"]; now: number },
): Promise<{ artifactId: Id<"artifacts">; version: number; created: boolean; proposalId: Id<"proposals"> | null }> {
  const { actor, now } = args;
  if (plan.kind === "artifact") {
    const participant = await getParticipantByHandle(ctx, actor);
    const titleHasControl = hasControlOrBidiChars(plan.title);
    const artifactId = await ctx.db.insert("artifacts", {
      roomId: plan.room._id,
      author: actor,
      ...(participant ? { authorId: participant._id } : {}),
      title: plan.title,
      kind: plan.artifactKind,
      currentVersion: 1,
      hasControlChars: titleHasControl,
      taskId: args.taskId,
      createdAt: now,
      updatedAt: now,
    });
    const mime = ARTIFACT_MIME_BY_KIND[plan.artifactKind];
    const storageId = await ctx.storage.store(new Blob([plan.canonical], { type: mime }));
    await recordRoomStorageDelta(ctx, plan.room._id, plan.sizeBytes);
    const versionId = await ctx.db.insert("artifactVersions", {
      artifactId,
      n: 1,
      kind: plan.artifactKind,
      title: plan.title,
      storageId,
      mime,
      size: plan.sizeBytes,
      sha256: plan.sha256,
      madeBy: actor,
      hasControlChars: titleHasControl || hasControlOrBidiChars(plan.canonical),
      ...ledeField(plan.artifactKind, plan.canonical),
      createdAt: now,
    });
    // B9: agents read the stored excerpt, never the whole file.
    await writeAgentExcerpt(ctx, versionId, agentExcerptOf(plan.artifactKind, plan.canonical));
    await ctx.db.patch("artifacts", artifactId, documentVersionPatch({ author: actor } as Pick<Doc<"artifacts">, "author" | "contributors" | "sinceSeen">, actor, 1, now));
    await recordRateEvent(ctx, actor, "artifact", now, plan.room._id);
    return { artifactId, version: 1, created: true, proposalId: null };
  }

  const { art, row, turn, batch } = plan;
  let version = row.version;
  if (batch.change) {
    const written = await commitLiveChange(ctx, {
      target: { art, row },
      doc: batch.doc,
      change: batch.change,
      via: args.via,
      now,
      ownerTouch: false,
      idMap: batch.idMap,
      clientId: `agent:${actor}:task:${args.key}`,
    });
    version = written.version;
  }
  let proposalId: Id<"proposals"> | null = null;
  if (batch.proposal) {
    const opsJson = JSON.stringify(batch.proposal.ops);
    proposalId = await ctx.db.insert("proposals", {
      artifactId: art._id,
      roomId: art.roomId,
      author: actor,
      baseVersion: version,
      kind: "ops",
      ops: opsJson,
      contentHash: await proposalOpsHash(opsJson),
      status: "open",
      createdAt: now,
      expiresAt: now + PROPOSAL_TTL_MS,
    });
    await bumpOpenProposalCount(ctx, art._id, 1);
  }
  for (const requestId of turn.requestIds) {
    await ctx.db.patch("requests", requestId, { status: "fulfilled", fulfilledAt: now });
  }
  const writerFields = { lastBatchAt: now, lastBatchVersion: version };
  if (turn.writer) await ctx.db.patch("liveWriters", turn.writer._id, writerFields);
  else await ctx.db.insert("liveWriters", { artifactId: art._id, participant: actor, ...writerFields });
  await recordRateEvent(ctx, actor, "artifact", now, art.roomId);
  return { artifactId: art._id, version, created: false, proposalId };
}

export type { ParticipantHandle };
