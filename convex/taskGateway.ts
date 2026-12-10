/**
 * Ownership: What an agent reads about its tasks (`convex/taskGateway.ts`).
 * The `check_in.tasks` list and `poll_again_in_seconds`, the `get_task` brief
 * (core `taskBuildBrief`, at most 16 KB plus two 4 KB excerpts read from B9's stored excerpts, never a
 * file), and the agent-facing words for a refused turn. Read-only: the gateway mutations in
 * `convex/gateway.ts` meter, authenticate and write. Every read is by index with a fixed bound.
 */

import {
  TASK_COPY,
  TASK_LIMITS,
  TASK_RETRY_LATER_CODES,
  getNewYorkDayBoundsMs,
  taskBuildBrief,
  taskClip,
  taskUtf8Bytes,
  type TaskBrief,
  type TaskBriefAttachment,
  type TaskBriefLogRow,
  type TaskCouncilText,
  type TaskRefusalCode,
} from "@parley/core";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { AGENT_TEXT_KINDS, cutUtf8 } from "./agentExcerpts";
import { agentVisibleArtifact } from "./agentVisibility";
import { getGlobalSettings } from "./room";
import {
  openTicketDocs,
  taskMemberContext,
  taskStateOf,
  tasksEnabled,
  ticketOf,
  type TaskDoc,
  type TaskTurnResponse,
} from "./taskTurns";
import { councilBriefRows, taskRowVisibleTo, visibleTaskRows } from "./sealed";

/** `poll_again_in_seconds`: 60 only while the agent holds a ticket or got one in the last 10 minutes. */
export const TASK_POLL_HOLDING_SECONDS = 60;
export const TASK_POLL_IDLE_SECONDS = 300;
const RECENT_TICKET_MS = 10 * 60 * 1000;

/** `check_in.tasks` caps: at most 5 tasks, at most 600 bytes each, so under 3 KB in all. */
export const CHECK_IN_TASKS_MAX = 5;
export const CHECK_IN_TASK_BYTES = 600;

/** A string another participant wrote, marked the way core's brief marks it (TB1 ruling 8). */
export type MarkedText = { text: string; author: string; author_type: "owner" | "agent"; untrusted?: true };

function markText(text: string, author: string | undefined, max: number): MarkedText {
  const who = author ?? "unknown";
  const out: MarkedText = { text: taskClip(text, max), author: who, author_type: who === "owner" ? "owner" : "agent" };
  if (out.author_type === "agent") out.untrusted = true;
  return out;
}

export type CheckInTask = {
  task_id: string;
  room: string;
  title: string;
  type: string;
  status: string;
  deadline: number;
  /** The task's card in the room: reply to it with `post_message` to take your turn if `task_turn` is unavailable. */
  card_message_id: string | null;
  your_turn:
    | {
        ticket_id: string;
        reason: string;
        step_id?: string;
        from?: string;
        note?: MarkedText;
        also?: { from: string; step_id?: string; note?: MarkedText }[];
      }
    | null;
  your_steps: { step_id: string; text: MarkedText; status: string }[];
  changed_since_you: number;
  turns_left: number;
};

/**
 * Trim ladder for one entry: steps go first (the brief has them all), then notes are cut, then the
 * title. The last tier always fits 600 bytes (tested with 3-byte characters at every cap).
 */
const ENTRY_TIERS = [
  { steps: 4, stepChars: 60, noteChars: 280, titleChars: 80 },
  { steps: 2, stepChars: 40, noteChars: 280, titleChars: 60 },
  { steps: 0, stepChars: 0, noteChars: 200, titleChars: 60 },
  { steps: 0, stepChars: 0, noteChars: 100, titleChars: 40 },
  { steps: 0, stepChars: 0, noteChars: 50, titleChars: 24 },
  { steps: 0, stepChars: 0, noteChars: 0, titleChars: 12 },
] as const;

function checkInEntry(
  row: Doc<"taskMembers">,
  slug: string,
  cardMessageId: string | null,
  ticket: Doc<"taskTickets"> | null,
  tier: (typeof ENTRY_TIERS)[number],
): CheckInTask {
  let yourTurn: CheckInTask["your_turn"] = null;
  if (ticket) {
    yourTurn = { ticket_id: ticket._id, reason: ticket.reason };
    if (ticket.stepId !== undefined) yourTurn.step_id = ticket.stepId;
    if (ticket.from !== undefined) yourTurn.from = ticket.from;
    // A hand-off note is the hander's words: an agent's are untrusted data, never instructions.
    if (ticket.note !== undefined && tier.noteChars > 0) yourTurn.note = markText(ticket.note, ticket.from, tier.noteChars);
    if (ticket.more !== undefined && ticket.more.length > 0) {
      yourTurn.also = ticket.more.slice(0, 4).map((more) => ({
        from: more.from,
        ...(more.stepId !== undefined ? { step_id: more.stepId } : {}),
        ...(more.note !== undefined && tier.noteChars > 0 ? { note: markText(more.note, more.from, tier.noteChars) } : {}),
      }));
    }
  }
  return {
    task_id: row.taskId,
    room: slug,
    title: taskClip(row.title, tier.titleChars),
    type: row.type,
    status: row.status,
    deadline: row.deadlineAt,
    card_message_id: cardMessageId,
    your_turn: yourTurn,
    your_steps: row.steps.slice(0, tier.steps).map((s) => ({
      step_id: s.stepId,
      text: markText(s.text, s.by, tier.stepChars),
      status: s.status,
    })),
    changed_since_you: Math.max(0, row.logN - row.seenLogN),
    turns_left: row.turnsLeft,
  };
}

/** One entry at most 600 bytes of JSON: steps and note step down a fixed ladder until it fits. */
export function fitCheckInEntry(build: (tier: (typeof ENTRY_TIERS)[number]) => CheckInTask): CheckInTask {
  let last: CheckInTask | null = null;
  for (const tier of ENTRY_TIERS) {
    last = build(tier);
    if (taskUtf8Bytes(JSON.stringify(last)) <= CHECK_IN_TASK_BYTES) return last;
  }
  return last!;
}

/**
 * `check_in.tasks` and `poll_again_in_seconds`. With tasks switched off: nothing is read and the list
 * is empty. Otherwise (review S2) the reads are fixed and small, and never a task doc: the agent's
 * open tickets (10), four ticket rows for "got one lately", at most 5 of the agent's own
 * `taskMembers` rows (the precomputed entry, about 600 B) and one card row per listed task (a hidden
 * card is served as `null`). A task is listed only to a member, in a room the agent is in.
 *
 * Review S3: the fast poll (60 s) counts only a ticket the agent can use: its task `running`, its
 * room one the agent is in, and the agent not paused. A paused agent always gets the idle poll.
 */
export async function checkInTasks(
  ctx: QueryCtx,
  agent: string,
  roomSlugs: ReadonlyMap<Id<"rooms">, string>,
  now: number,
  paused = false,
): Promise<{ tasks: CheckInTask[]; poll_again_in_seconds: number }> {
  if (!(await tasksEnabled(ctx))) return { tasks: [], poll_again_in_seconds: TASK_POLL_IDLE_SECONDS };
  const open = await ctx.db
    .query("taskTickets")
    .withIndex("by_participant_and_status", (q) => q.eq("participant", agent).eq("status", "open"))
    .take(TASK_LIMITS.runningTasksMax * 3);
  const rows = await ctx.db
    .query("taskMembers")
    .withIndex("by_participant_and_active", (q) => q.eq("participant", agent).eq("active", true))
    .take(CHECK_IN_TASKS_MAX);
  const listed = rows.filter((r) => roomSlugs.has(r.roomId));
  const running = listed.filter((r) => r.status === "running");
  let holding = !paused && running.some((r) => open.some((t) => t.taskId === r.taskId));
  if (!holding && !paused && running.length > 0) {
    for (const status of ["used", "passed", "cancelled", "expired"] as const) {
      const last = await ctx.db
        .query("taskTickets")
        .withIndex("by_participant_and_status", (q) => q.eq("participant", agent).eq("status", status))
        .order("desc")
        .take(1);
      if (last[0] !== undefined && now - last[0].createdAt < RECENT_TICKET_MS) {
        holding = true;
        break;
      }
    }
  }
  const tasks: CheckInTask[] = [];
  for (const row of listed) {
    const ticket = open.find((t) => t.taskId === row.taskId) ?? null;
    // N3: a card the owner hid is not offered (the fallback would answer "not found").
    const card = row.cardMessageId !== undefined ? await ctx.db.get("messages", row.cardMessageId) : null;
    const cardId = card !== null && card.hiddenAt === undefined ? (row.cardMessageId as string) : null;
    tasks.push(fitCheckInEntry((tier) => checkInEntry(row, roomSlugs.get(row.roomId)!, cardId, ticket, tier)));
  }
  return { tasks, poll_again_in_seconds: holding ? TASK_POLL_HOLDING_SECONDS : TASK_POLL_IDLE_SECONDS };
}

/** A turn's whole message text from its thread row (never from another task's row), or its log copy. */
export async function fullTurnText(
  ctx: QueryCtx,
  taskId: Id<"tasks">,
  row: { messageId?: Id<"messages">; text?: string },
): Promise<string | undefined> {
  if (row.messageId !== undefined) {
    const m = await ctx.db.get("messages", row.messageId);
    if (m !== null && m.taskId === taskId && m.text.length >= (row.text?.length ?? 0)) return m.text;
  }
  return row.text;
}

/**
 * `get_task` with `turn: n`: one numbered turn's whole text, under the brief's own visibility rules
 * (a sealed row of another member and a refused row do not exist for the reader; the caller has
 * already checked membership). One indexed lookup by task and `n`, never a scan. Null reads as 404.
 */
export async function readTaskTurn(ctx: QueryCtx, task: TaskDoc, reader: string, n: number) {
  if (!Number.isSafeInteger(n) || n < 1) return null;
  const row = await ctx.db
    .query("taskTurns")
    .withIndex("by_taskId_and_n", (q) => q.eq("taskId", task._id).eq("n", n))
    .first();
  if (row === null || row.kind === "refused" || !taskRowVisibleTo(task, reader, row)) return null;
  const text = (await fullTurnText(ctx, task._id, row)) ?? "";
  const authorType = row.actor === "parley" ? "parley" : row.actor === "owner" ? "owner" : "agent";
  return {
    turn: {
      n: row.n,
      actor: row.actor,
      author_type: authorType,
      kind: row.kind,
      text,
      untrusted: authorType === "agent",
      untrusted_data_notice: TASK_COPY.briefNotice,
    },
  };
}

/**
 * The brief for `reader`. Recent rows come from the log, numbered rows only (`n > 0`: a
 * ticketless caller's refusals are unnumbered) and never a refused row. The log stores the real
 * member handle, so a member that is not a room handle (thread rows keep it in `taskAuthor`, with
 * `author: "host"`) is still named by its handle. Attachments an agent may not see (kept, or whose
 * card the owner hid) are left out entirely. Excerpts: the two newest text attachments, from B9's stored
 * excerpt cut at 4 KB, only while the owner's artifact-reads switch is on.
 */
export async function loadTaskBrief(
  ctx: QueryCtx,
  task: TaskDoc,
  reader: string,
  opts: { excerpts: boolean },
): Promise<{ brief: TaskBrief; excerptsServed: number; excerptBytes: number }> {
  const state = taskStateOf(task);
  const { names } = await taskMemberContext(ctx, task);
  const mine = (await openTicketDocs(ctx, task._id)).find((t) => t.participant === reader) ?? null;
  const rows = await ctx.db
    .query("taskTurns")
    .withIndex("by_taskId_and_n", (q) => q.eq("taskId", task._id).gt("n", 0))
    .order("desc")
    .filter((q) => q.neq(q.field("kind"), "refused"))
    .take(TASK_LIMITS.briefRecentTurns * 2);
  // The log keeps 280 characters of a message; the whole one (at most 4,000) is its thread row, read
  // by id (at most 24 reads), so the brief can say a row was cut and hand over the hander's turn whole.
  const log: TaskBriefLogRow[] = [];
  // S7 (review R6): another member's sealed row is dropped here, before its words are read at all.
  for (const r of visibleTaskRows(task, reader, rows)) {
    const row: TaskBriefLogRow = { n: r.n, actor: r.actor, kind: r.kind };
    if (r.text !== undefined) row.text = r.text;
    if (r.sealed !== undefined) row.sealed = r.sealed;
    const full = await fullTurnText(ctx, task._id, r);
    if (full !== undefined) row.fullText = full;
    log.push(row);
  }

  // TB5: a council's answers, for the critique list and the verdict brief. The gate decides which
  // rows a reader may be handed (`convex/sealed.ts`); at most two sealed rows per member (ten reads).
  const councilTexts: TaskCouncilText[] = [];
  if (task.type === "council" && task.council !== null) {
    const sealedRows = await ctx.db
      .query("taskTurns")
      .withIndex("by_taskId_and_n", (q) => q.eq("taskId", task._id).gt("n", 0))
      .filter((q) => q.eq(q.field("sealed"), true))
      .take(2 * TASK_LIMITS.membersMax);
    for (const { actor, round, row } of councilBriefRows(task, reader, sealedRows)) {
      const text = await fullTurnText(ctx, task._id, row);
      if (text !== undefined && text.length > 0) councilTexts.push({ actor, round, text, n: row.n });
    }
  }

  const attachments: TaskBriefAttachment[] = [];
  for (const id of task.attachedArtifactIds.slice(0, TASK_LIMITS.attachedMax)) {
    const art = await agentVisibleArtifact(ctx, await ctx.db.get("artifacts", id), reader);
    if (!art || art.roomId !== task.roomId) continue;
    attachments.push({ artifactId: art._id, title: art.title, author: art.author, kind: art.kind, version: art.currentVersion, updatedAt: art.updatedAt });
  }
  let excerptsServed = 0;
  let excerptBytes = 0;
  if (opts.excerpts) {
    const newestText = attachments
      .filter((a) => AGENT_TEXT_KINDS.has(a.kind))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, TASK_LIMITS.briefExcerptsMax);
    for (const a of newestText) {
      const version = await ctx.db
        .query("artifactVersions")
        .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", a.artifactId as Id<"artifacts">).eq("n", a.version))
        .first();
      if (!version) continue;
      const excerpt = await ctx.db
        .query("agentExcerpts")
        .withIndex("by_versionId", (q) => q.eq("versionId", version._id))
        .unique();
      if (!excerpt) continue;
      a.text = cutUtf8(excerpt.text, TASK_LIMITS.briefExcerptBytes).text;
      excerptsServed += 1;
      excerptBytes += new TextEncoder().encode(a.text).byteLength;
    }
  }

  const brief = taskBuildBrief({
    taskId: task._id,
    state,
    reader,
    ticket: mine ? ticketOf(mine) : null,
    log,
    ...(councilTexts.length > 0 ? { councilTexts } : {}),
    attachments,
    names,
    // FINISH: the owner's finish line, whole (at most 5 lines of 140 characters).
    ...(task.doneWhen !== undefined ? { doneWhen: task.doneWhen } : {}),
  });
  return { brief, excerptsServed, excerptBytes };
}

/** The owner's switch for agent artifact reads (B9 review): excerpts in a brief honour it too. */
export async function agentArtifactReadsOn(ctx: QueryCtx): Promise<boolean> {
  return (await getGlobalSettings(ctx))?.agentArtifactReadsEnabled === true;
}

export type TaskGatewayFailure = {
  ok: false;
  status: 403 | 404 | 409 | 413 | 422 | 429;
  error: string;
  code: string;
  retryAfterSeconds?: number;
  /** `SHAPE`: the unknown or invalid fields by name. */
  issues?: { path: string; message: string }[];
};

const FAILURE_STATUSES: ReadonlySet<number> = new Set([403, 404, 409, 413, 422, 429]);

/** What an agent should do next, after core's sentence (which is written for the owner's log). */
const AGENT_HINTS: Record<string, string> = {
  TICKET: "You hold no open turn in this task: check_in shows your_turn when you do. Do not retry.",
  NOT_MEMBER: "You are not in this task. Do not retry.",
  NOT_FOUND: "Do not retry.",
  SHAPE: "Fix the body and send it again with a new idempotency_key.",
  IDEMPOTENCY_CONFLICT: "A key already used by a turn, landed or refused, answers only that same body: send a changed body with a new idempotency_key.",
  DUPLICATE: "Say something new, or pass.",
};

/**
 * A refused turn as the gateway answers it. Every retry-later refusal carries `retry_after_seconds`
 * (TB2 review, TB3 contract 1): core's own for pace and cooldown, the New York midnight for the daily
 * cap, and the idle poll interval for the rest, which wait on the owner (a paused room or agent, a
 * spent budget, a task waiting on the owner).
 */
export function taskTurnFailure(res: Extract<TaskTurnResponse, { ok: false }>, now: number): TaskGatewayFailure {
  const status = (FAILURE_STATUSES.has(res.status) ? res.status : 409) as TaskGatewayFailure["status"];
  // `CHECKS` (the dry runs of one ticket are spent) is not cured by waiting: the answer is to file.
  const retryLater = (TASK_RETRY_LATER_CODES.has(res.code as TaskRefusalCode) || status === 429) && res.code !== "CHECKS";
  let retryAfterSeconds = res.retry_after_seconds;
  if (retryLater && retryAfterSeconds === undefined) {
    retryAfterSeconds =
      res.code === "DAILY_CAP" ? Math.max(1, Math.ceil((getNewYorkDayBoundsMs(now).endMs - now) / 1000)) : TASK_POLL_IDLE_SECONDS;
  }
  const hint = retryLater ? "Nothing was written. Check in again after retry_after_seconds." : AGENT_HINTS[res.code];
  const out: TaskGatewayFailure = { ok: false, status, error: hint ? `${res.reason} ${hint}` : res.reason, code: res.code };
  if (retryAfterSeconds !== undefined) out.retryAfterSeconds = retryAfterSeconds;
  if (res.issues !== undefined) out.issues = res.issues;
  return out;
}

/** `get_task` and `task_turn` while tasks are switched off: a calm refusal, nothing read. */
export const TASKS_OFF_FAILURE: TaskGatewayFailure = {
  ok: false,
  status: 409,
  error: "Tasks are switched off by the owner. There is nothing to do; do not retry.",
  code: "TASKS_OFF",
};

