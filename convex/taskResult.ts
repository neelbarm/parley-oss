/**
 * Ownership: The task result card writer and the sweep's row deletes (`convex/taskResult.ts`),
 * One function folds a finished task into one
 * `blocks` artifact (the lead's text escaped by core's composer, then Parley's own facts sections
 * and the compact log), puts a neutral card for it in the room, and records it on the task. It is
 * called by Accept, Take it from here, Stop, the deadline and the 30-day sweep, and does nothing
 * when the task already has its card.
 */

import {
  ARTIFACT_MIME_BY_KIND,
  hasControlOrBidiChars,
  sha256Hex,
  taskComposeResult,
  taskClip,
  validateArtifactContent,
  type TaskEndReason,
  type TaskLogEntry,
} from "@parley/core";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { agentExcerptOf, writeAgentExcerpt } from "./agentExcerpts";
import { documentVersionPatch, ledeField } from "./playgroundModel";
import { insertRoomMessage } from "./room";
import { checkAccountStorageHeadroom, recordRoomStorageDelta } from "./storageAccounting";
import { creditedFrom, taskMemberContext, taskStateOf, type TaskDoc } from "./taskTurns";
import type { ParticipantHandle } from "./validation";

/**
 * `report` blocks on the result card are written only when this deployment's
 * `PARLEY_RESULT_REPORT_BLOCKS` is `on`. A client built before `report` existed refuses the whole blocks
 * document, Parley's facts included, so switch it on only once every deployed client draws `report`.
 * Off, the card is the pre-presentation card (the lead's text escaped in `text` blocks).
 */
export function resultReportBlocksOn(): boolean {
  return process.env.PARLEY_RESULT_REPORT_BLOCKS === "on";
}

/** Most numbered log rows the card reads (a task has at most 60 turns plus the owner's acts; this is a ceiling). */
export const FOLD_LOG_ROWS = 1000;

export function logEntryOf(row: Doc<"taskTurns">): TaskLogEntry {
  const e: TaskLogEntry = { n: row.n, actor: row.actor, kind: row.kind };
  if (row.via !== undefined) e.via = row.via;
  if (row.stepId !== undefined) e.stepId = row.stepId;
  if (row.to !== undefined) e.to = row.to;
  if (row.text !== undefined) e.text = row.text;
  if (row.code !== undefined) e.code = row.code;
  if (row.sealed !== undefined) e.sealed = row.sealed;
  if (row.detail !== undefined) e.detail = row.detail;
  return e;
}

/** Why a card could not be written (Accept turns it into a refusal; the other callers ignore headroom). */
export type CardOutcome =
  | { ok: true; artifactId: Id<"artifacts">; messageId: Id<"messages">; created: boolean }
  | { ok: false; code: "NO_CARD" | "STORAGE_LIMIT_EXCEEDED" };

const END_SUMMARY: Record<TaskEndReason, string> = {
  accepted: "Accepted by you",
  taken_over: "You took it from here",
  stopped: "You stopped the task",
  expired: "Ended at the deadline",
};

const ROOM_CARD_TEXT: Record<TaskEndReason, string> = {
  accepted: "Result",
  taken_over: "Result, taken from here",
  stopped: "Stopped",
  expired: "Ended at the deadline",
};

function clipCut(text: string, chars: number): string {
  let cut = Math.max(0, Math.min(text.length, chars));
  const c = text.charCodeAt(cut - 1);
  if (cut > 0 && cut < text.length && c >= 0xd800 && c <= 0xdbff) cut -= 1;
  return text.slice(0, cut);
}

/**
 * Deletes a task's log and result rows (the sweep, and a card written after the sweep marked the
 * task swept). Bounded: returns true when both ran dry.
 */
export async function dropTaskLogRows(ctx: MutationCtx, taskId: Id<"tasks">, budget: { rows: number }): Promise<boolean> {
  let dry = true;
  for (const r of await ctx.db.query("taskResults").withIndex("by_taskId", (q) => q.eq("taskId", taskId)).take(20)) {
    await ctx.db.delete("taskResults", r._id);
    budget.rows += 1;
  }
  const turns = await ctx.db.query("taskTurns").withIndex("by_taskId_and_n", (q) => q.eq("taskId", taskId)).take(500);
  for (const r of turns) {
    await ctx.db.delete("taskTurns", r._id);
    budget.rows += 1;
  }
  if (turns.length >= 500) dry = false;
  return dry;
}

/**
 * Folds the finished task into its result card. Idempotent: a task that has a card is returned as it
 * is. A task that never started (a stopped draft) has nothing to fold. `accepted` reads the lead's
 * text from the hash-bound `taskResults` row; an unaccepted result is never on the card.
 */
export async function writeResultCard(
  ctx: MutationCtx,
  taskId: Id<"tasks">,
  opts: { checkHeadroom?: boolean; now: number },
): Promise<CardOutcome> {
  const task = await ctx.db.get("tasks", taskId);
  if (!task || task.endReason === undefined || task.startedAt === null) return { ok: false, code: "NO_CARD" };
  if (task.resultArtifactId !== undefined && task.resultMessageId !== undefined) {
    return { ok: true, artifactId: task.resultArtifactId, messageId: task.resultMessageId, created: false };
  }
  const room = await ctx.db.get("rooms", task.roomId);
  if (!room) return { ok: false, code: "NO_CARD" };
  const { now } = opts;
  const endReason = task.endReason;
  const state = taskStateOf(task);
  const { names } = await taskMemberContext(ctx, task);
  const credited = creditedFrom(task, names);
  const reportBlocks = resultReportBlocksOn();

  // The log: every numbered row, oldest first. Unnumbered refusals (n 0) are not part of it.
  const logRows = await ctx.db
    .query("taskTurns")
    .withIndex("by_taskId_and_n", (q) => q.eq("taskId", task._id).gt("n", 0))
    .take(FOLD_LOG_ROWS);
  const log = logRows.map(logEntryOf);
  let runnerRuns = 0;
  for (const status of ["done", "failed"] as const) {
    runnerRuns += (await ctx.db.query("runnerJobs").withIndex("by_taskId_and_status", (q) => q.eq("taskId", task._id).eq("status", status)).take(50)).length;
  }

  let resultText: string | undefined;
  if (endReason === "accepted" && task.resultProposal) {
    const row = await ctx.db.get("taskResults", task.resultProposal.resultId);
    if (row && (await sha256Hex(row.content)) === task.resultProposal.contentHash) resultText = row.content;
  }

  // Fit the 200 KB artifact cap: escaping can double a text of brackets or backslashes, so the lead's
  // text is cut (and the card says so) rather than refusing the card.
  let text = resultText;
  let cut = false;
  let content = "";
  let sizeBytes = 0;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const card = taskComposeResult({
      state,
      log,
      endedAt: task.endedAt ?? now,
      names,
      ...(runnerRuns > 0 ? { runnerRuns } : {}),
      ...(task.councilBasisTurn !== undefined ? { basisTurn: task.councilBasisTurn } : {}),
      ...(text !== undefined ? { resultText: text } : {}),
      endReason,
      ...(cut ? { resultCut: true } : {}),
      credited,
      reportBlocks,
    });
    // Parley is the one writer of a `report` block, so this call alone opts in.
    const check = validateArtifactContent("blocks", JSON.stringify(card), { allowReport: reportBlocks });
    if (check.ok) {
      content = check.canonicalContent;
      sizeBytes = check.sizeBytes;
      break;
    }
    if (text === undefined) throw new Error(`result card invalid: ${check.error}`);
    cut = true;
    text = text.length < 400 ? undefined : clipCut(text, Math.floor(text.length * 0.6));
  }
  if (content === "") throw new Error("result card did not fit");
  if (opts.checkHeadroom === true && !(await checkAccountStorageHeadroom(ctx, sizeBytes)).ok) {
    return { ok: false, code: "STORAGE_LIMIT_EXCEEDED" };
  }

  // TB4 review S3 (ruling): every card is written by Parley at the owner's act or the owner's deadline, so every card
  // (accepted or not) is stored with the owner as its author, never the lead. The lead's name is
  // inside the card ("Written by Muse."), and agents are served the author as "parley"
  // (`resultCardOf` marks it). That also closes B1 by construction: no agent is the card's author.
  const author: ParticipantHandle = "owner";
  const accepted = endReason === "accepted";
  const title = taskClip(task.title, 200);
  const titleHasControl = hasControlOrBidiChars(title);
  const authorDoc = await ctx.db.query("participants").withIndex("by_handle", (q) => q.eq("handle", author)).unique();

  const artifactId = await ctx.db.insert("artifacts", {
    roomId: task.roomId,
    author,
    ...(authorDoc ? { authorId: authorDoc._id } : {}),
    title,
    kind: "blocks",
    currentVersion: 1,
    hasControlChars: titleHasControl,
    // B1: the marker no agent path may write over. S1: a task the owner did not accept keeps its card
    // task-only (the card carries agent-added step text and notes), like the task's documents.
    resultCardOf: task._id,
    ...(accepted ? {} : { taskId: task._id }),
    createdAt: now,
    updatedAt: now,
  });
  const mime = ARTIFACT_MIME_BY_KIND.blocks;
  const storageId = await ctx.storage.store(new Blob([content], { type: mime }));
  await recordRoomStorageDelta(ctx, task.roomId, sizeBytes);

  // The room row: the owner's voice, no mentions, neutral for the loop rules and unread by agents, like the task card.
  const inserted = await insertRoomMessage(ctx, {
    room,
    author: "owner",
    authorType: "human",
    text: `${ROOM_CARD_TEXT[endReason]}: ${taskClip(task.title, 80)}`,
    artifactId,
    artifactVersion: 1,
    via: "app",
    hop: 0,
    createdAt: now,
    noMentions: true,
  });
  await ctx.db.patch("messages", inserted.messageId, { taskCardId: task._id });

  const versionId = await ctx.db.insert("artifactVersions", {
    artifactId,
    n: 1,
    kind: "blocks",
    title,
    storageId,
    mime,
    size: sizeBytes,
    sha256: await sha256Hex(content),
    madeBy: author,
    messageId: inserted.messageId,
    seq: inserted.seq,
    hasControlChars: titleHasControl || hasControlOrBidiChars(content),
    ...ledeField("blocks", content),
    createdAt: now,
  });
  await writeAgentExcerpt(ctx, versionId, agentExcerptOf("blocks", content));
  await ctx.db.patch(
    "artifacts",
    artifactId,
    documentVersionPatch({ author } as Pick<Doc<"artifacts">, "author" | "contributors" | "sinceSeen">, author, 1, now, END_SUMMARY[endReason]),
  );
  await ctx.db.patch("tasks", task._id, { resultArtifactId: artifactId, resultMessageId: inserted.messageId });

  // A card written after the sweep marked the task swept: nothing will visit it again, so its log
  // and result rows go now (the card holds the folded copy).
  if (task.sweptAt !== undefined) {
    const budget = { rows: 0 };
    for (let i = 0; i < 6; i += 1) if (await dropTaskLogRows(ctx, task._id, budget)) break;
  }
  return { ok: true, artifactId, messageId: inserted.messageId, created: true };
}

/** One document Accept will release (TB4 review S2): what the client shows the owner in review. */
export type ReleaseItem = { artifactId: Id<"artifacts">; title: string; kind: Doc<"artifacts">["kind"]; author: Doc<"artifacts">["author"]; version: number };

/**
 * The documents Accept will release, exactly: the attached ones that were made in this task (the
 * same test `releaseTaskDocuments` applies), in attachment order.
 */
export async function releaseListOf(ctx: QueryCtx, task: Pick<TaskDoc, "_id" | "attachedArtifactIds">): Promise<ReleaseItem[]> {
  const out: ReleaseItem[] = [];
  for (const id of task.attachedArtifactIds) {
    const art = await ctx.db.get("artifacts", id);
    if (art && art.taskId === task._id) {
      out.push({ artifactId: art._id, title: art.title, kind: art.kind, author: art.author, version: art.currentVersion });
    }
  }
  return out;
}

/** A hash of the release list (ids and versions): Accept refuses a `releaseHash` that no longer matches. */
export async function releaseHashOf(items: readonly ReleaseItem[]): Promise<string> {
  return await sha256Hex(JSON.stringify(items.map((i) => `${i.artifactId}:${i.version}`)));
}

/**
 * Accept releases the task's documents to the room (the owner's ruling): `taskId` is cleared on each
 * attached document made in this task, so `agentMaySeeArtifact` treats it as any room artifact.
 * Returns the documents released.
 */
export async function releaseTaskDocuments(ctx: MutationCtx, task: TaskDoc): Promise<number> {
  let n = 0;
  for (const id of task.attachedArtifactIds) {
    const art = await ctx.db.get("artifacts", id);
    if (art && art.taskId === task._id) {
      await ctx.db.patch("artifacts", art._id, { taskId: undefined });
      n += 1;
    }
  }
  return n;
}
