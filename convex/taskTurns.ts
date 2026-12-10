/**
 * Ownership: The task store and the single turn writer's body (`convex/taskTurns.ts`): task rows to
 * and from core's `TaskState`, tickets, the log, the thread rows, the room card, the daily counters,
 * the refusal limiter and the stall and deadline timers.
 * Every rule is core's (`packages/core/src/tasks`): this file loads what core reads, in the same
 * transaction, and writes exactly what core returns. Registered functions live in `convex/tasks.ts`.
 */

import {
  PARTICIPANT_DEFAULTS,
  PARTICIPANT_HANDLES,
  TASK_COPY,
  TASK_LIMITS,
  getNewYorkDayBoundsMs,
  hasControlOrBidiChars,
  medianGapMs,
  presentPreview,
  presentReport,
  presentationNotes,
  sha256Hex,
  taskApplyTurn,
  taskAttachArtifact,
  taskBudgetLeft,
  taskClip,
  taskFill,
  taskNeedsSentence,
  taskOneLine,
  taskStallDelays,
  taskSummary,
  taskTurnInputSchema,
  taskFinishCheckIssues,
  taskUtf8Bytes,
  taskWaitTitle,
  type Presentation,
  type Preview,
  type TaskCouncilState,
  type TaskDailyCounts,
  type TaskLogEntry,
  type TaskMemberFlags,
  type TaskNewTicket,
  type TaskOwnerResult,
  type TaskState,
  type TaskTicket,
  type TaskVia,
} from "@parley/core";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { getGlobalSettings, insertRoomMessage, isRoomEffectivelyPaused, isRoomMember } from "./room";
import { cancelTicketJobs, queueTaskJob, runnerReach, unparkTaskJobs } from "./runnerQueue";
import { commitTurnWrite, precheckTurnWrite, type TurnWritePlan } from "./taskWrites";
import type { AgentHandle, ParticipantHandle } from "./validation";

export type TaskDoc = Doc<"tasks">;
export type TaskTicketDoc = Doc<"taskTickets">;

/** Statuses that hold a place among the 3 tasks at once: not ended, not a draft. */
export const TASK_ACTIVE_STATUSES = ["running", "waiting_owner", "review"] as const;

// ---------------------------------------------------------------------------------------------
// Row <-> core state
// ---------------------------------------------------------------------------------------------

function councilOf(c: NonNullable<TaskDoc["council"]>): TaskCouncilState {
  return {
    phase: c.phase,
    chair: c.chair,
    phaseStartedAt: c.phaseStartedAt,
    phaseEndsAt: c.phaseEndsAt,
    askEachRound: c.askEachRound,
    answered: { 1: [...(c.answered["1"] ?? [])], 2: [...(c.answered["2"] ?? [])], 3: [...(c.answered["3"] ?? [])] },
    absent: { 1: [...(c.absent["1"] ?? [])], 2: [...(c.absent["2"] ?? [])] },
    labels: c.labels,
  };
}

function councilDoc(c: TaskCouncilState): NonNullable<TaskDoc["council"]> {
  return {
    phase: c.phase,
    chair: c.chair,
    phaseStartedAt: c.phaseStartedAt,
    phaseEndsAt: c.phaseEndsAt,
    askEachRound: c.askEachRound,
    answered: { "1": c.answered[1], "2": c.answered[2], "3": c.answered[3] },
    absent: { "1": c.absent[1], "2": c.absent[2] },
    labels: c.labels,
  };
}

/** Core's view of a task row. */
export function taskStateOf(doc: TaskDoc): TaskState {
  return {
    type: doc.type,
    status: doc.status,
    waitReason: doc.waitReason,
    title: doc.title,
    goal: doc.goal,
    members: doc.members.map((m) => (m.role !== undefined ? { participant: m.participant, role: m.role } : { participant: m.participant })),
    lead: doc.lead,
    steps: doc.steps.map((s) => ({ ...s })),
    budget: { ...doc.budget },
    checkpointEvery: doc.checkpointEvery,
    agentTurnsSinceOwner: doc.agentTurnsSinceOwner,
    createdAt: doc.createdAt,
    startedAt: doc.startedAt,
    deadlineAt: doc.deadlineAt,
    attachedArtifactIds: [...doc.attachedArtifactIds],
    council: doc.council ? councilOf(doc.council) : null,
    pairCounts: { ...doc.pairCounts },
    agentTurns: { ...doc.agentTurns },
    lastTurnAt: doc.lastTurnAt,
    lastTurnBy: { ...doc.lastTurnBy },
    messageKeys: [...doc.messageKeys],
    held: doc.held ? { ...doc.held } : null,
    leadExtraTurns: doc.leadExtraTurns,
    logN: doc.logN,
  };
}

/** The row fields core's state covers (everything but `createdAt`, which never changes). */
export function taskStateFields(state: TaskState) {
  return {
    type: state.type,
    status: state.status,
    waitReason: state.waitReason,
    title: state.title,
    goal: state.goal,
    members: state.members,
    lead: state.lead,
    steps: state.steps,
    budget: state.budget,
    checkpointEvery: state.checkpointEvery,
    agentTurnsSinceOwner: state.agentTurnsSinceOwner,
    startedAt: state.startedAt,
    deadlineAt: state.deadlineAt,
    attachedArtifactIds: state.attachedArtifactIds as Id<"artifacts">[],
    council: state.council ? councilDoc(state.council) : null,
    pairCounts: state.pairCounts,
    agentTurns: state.agentTurns,
    lastTurnAt: state.lastTurnAt,
    lastTurnBy: state.lastTurnBy,
    messageKeys: state.messageKeys,
    held: state.held,
    leadExtraTurns: state.leadExtraTurns,
    logN: state.logN,
  };
}

/** The members who took at least one turn, by the handle and name the card keeps (Parley's own rows, never the lead's text). */
export function creditedFrom(task: Pick<TaskDoc, "members" | "agentTurns">, names: Readonly<Record<string, string>>): { handle: string; name: string }[] {
  return task.members
    .filter((m) => (task.agentTurns[m.participant] ?? 0) > 0)
    .slice(0, 8)
    .map((m) => ({ handle: m.participant, name: names[m.participant] ?? m.participant }));
}

/** `creditedFrom` when the caller has not read the members' names yet. */
export async function creditedOf(ctx: QueryCtx, task: Pick<TaskDoc, "roomId" | "members" | "agentTurns">): Promise<{ handle: string; name: string }[]> {
  return creditedFrom(task, (await taskMemberContext(ctx, task)).names);
}

export function ticketOf(doc: TaskTicketDoc): TaskTicket {
  const t: TaskTicket = {
    id: doc._id,
    participant: doc.participant,
    reason: doc.reason,
    hop: doc.hop,
    status: doc.status,
    refusals: doc.refusals,
    createdAt: doc.createdAt,
  };
  if (doc.stepId !== undefined) t.stepId = doc.stepId;
  if (doc.from !== undefined) t.from = doc.from;
  if (doc.note !== undefined) t.note = doc.note;
  if (doc.more !== undefined) t.more = doc.more;
  if (doc.presentation !== undefined) t.presentation = doc.presentation;
  if (doc.refusalWindowStart !== undefined) t.refusalWindowStart = doc.refusalWindowStart;
  if (doc.refusalWindowCount !== undefined) t.refusalWindowCount = doc.refusalWindowCount;
  return t;
}

// ---------------------------------------------------------------------------------------------
// Reads core needs (all bounded, all by index)
// ---------------------------------------------------------------------------------------------

export async function openTicketDocs(ctx: QueryCtx, taskId: Id<"tasks">): Promise<TaskTicketDoc[]> {
  return await ctx.db
    .query("taskTickets")
    .withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "open"))
    .take(TASK_LIMITS.membersMax * 2);
}

export async function tasksEnabled(ctx: QueryCtx): Promise<boolean> {
  return (await getGlobalSettings(ctx))?.tasksEnabled === true;
}

async function participantOf(ctx: QueryCtx, handle: string): Promise<Doc<"participants"> | null> {
  return await ctx.db
    .query("participants")
    .withIndex("by_handle", (q) => q.eq("handle", handle as ParticipantHandle))
    .unique();
}

export type TaskMemberContext = {
  flags: TaskMemberFlags;
  names: Record<string, string>;
  /** Members no longer in the task's room (removed after the task was made): treated as paused. */
  absent: string[];
};

/**
 * Each member's room state (paused agent, muted in this room) and display name: at most 10 reads.
 * Pass `room` where a rule needs membership (Start, a turn, the owner's acts that hand work out): a member
 * no longer in it counts as paused. Display-only reads (`get`, `card`, `needing`) leave it out, so
 * they never read the room doc, which changes with every room message.
 */
export async function taskMemberContext(
  ctx: QueryCtx,
  task: Pick<TaskDoc, "roomId" | "members">,
  room?: Doc<"rooms"> | null,
): Promise<TaskMemberContext> {
  const flags: Record<string, { paused?: boolean; muted?: boolean }> = {};
  const names: Record<string, string> = {};
  const absent: string[] = [];
  for (const m of task.members) {
    const p = await participantOf(ctx, m.participant);
    const member = await ctx.db
      .query("roomMembers")
      .withIndex("by_roomId_and_participant", (q) =>
        q.eq("roomId", task.roomId).eq("participant", m.participant as Doc<"roomMembers">["participant"]),
      )
      .unique();
    const f: { paused?: boolean; muted?: boolean } = {};
    // Membership is the grant: a member the owner removed from the room is as good as paused.
    if (room !== undefined && (room === null || !isRoomMember(room, m.participant as ParticipantHandle))) {
      f.paused = true;
      absent.push(m.participant);
    }
    if (p?.paused === true) f.paused = true;
    if (member?.replyMode === "muted") f.muted = true;
    flags[m.participant] = f;
    names[m.participant] = p?.displayName ?? (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[m.participant]?.displayName ?? m.participant;
  }
  return { flags, names, absent };
}

export function nyDayKey(now: number): string {
  return getNewYorkDayBoundsMs(now).dayKey;
}

async function dailyRow(ctx: QueryCtx, dayKey: string, participant: string): Promise<Doc<"taskDaily"> | null> {
  return await ctx.db
    .query("taskDaily")
    .withIndex("by_dayKey_and_participant", (q) => q.eq("dayKey", dayKey).eq("participant", participant))
    .unique();
}

/** Today's task turns (New York day): the total row and one row per member. */
export async function taskDailyCounts(ctx: QueryCtx, now: number, members: readonly string[]): Promise<TaskDailyCounts> {
  const dayKey = nyDayKey(now);
  const total = (await dailyRow(ctx, dayKey, "*"))?.turns ?? 0;
  const byAgent: Record<string, number> = {};
  for (const m of members) byAgent[m] = (await dailyRow(ctx, dayKey, m))?.turns ?? 0;
  return { total, byAgent };
}

async function bumpTaskDaily(ctx: MutationCtx, now: number, actor: string): Promise<void> {
  const dayKey = nyDayKey(now);
  for (const participant of ["*", actor]) {
    const row = await dailyRow(ctx, dayKey, participant);
    if (row) await ctx.db.patch("taskDaily", row._id, { turns: row.turns + 1 });
    else await ctx.db.insert("taskDaily", { dayKey, participant, turns: 1 });
  }
}

/** Tasks holding a place among the 3 (running, waiting on the owner, in review): at most 3 reads of 4 rows. */
export async function countActiveTasks(ctx: QueryCtx): Promise<number> {
  let n = 0;
  for (const status of TASK_ACTIVE_STATUSES) {
    n += (
      await ctx.db
        .query("tasks")
        .withIndex("by_status_and_deadlineAt", (q) => q.eq("status", status))
        .take(TASK_LIMITS.runningTasksMax + 1)
    ).length;
  }
  return n;
}

// ---------------------------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------------------------

export async function writeTaskLog(
  ctx: MutationCtx,
  taskId: Id<"tasks">,
  entries: readonly TaskLogEntry[],
  now: number,
  messageIds: ReadonlyMap<number, Id<"messages">> = new Map(),
  artifactIds: ReadonlyMap<number, Id<"artifacts">> = new Map(),
): Promise<void> {
  for (const e of entries) {
    const messageId = messageIds.get(e.n);
    const artifactId = artifactIds.get(e.n);
    await ctx.db.insert("taskTurns", {
      taskId,
      n: e.n,
      actor: e.actor,
      ...(e.via !== undefined ? { via: e.via } : {}),
      kind: e.kind,
      ...(e.stepId !== undefined ? { stepId: e.stepId } : {}),
      ...(e.to !== undefined ? { to: e.to } : {}),
      ...(messageId !== undefined ? { messageId } : {}),
      ...(artifactId !== undefined ? { artifactId } : {}),
      ...(e.text !== undefined ? { text: e.text } : {}),
      ...(e.code !== undefined ? { code: e.code } : {}),
      ...(e.sealed !== undefined ? { sealed: e.sealed } : {}),
      ...(e.detail !== undefined ? { detail: e.detail } : {}),
      createdAt: now,
    });
  }
}

/** When the stall check for a ticket fires, from how the member is reached. */
async function stallDelaysFor(ctx: QueryCtx, participant: string): Promise<{ stage1Ms: number; stage2Ms: number }> {
  // TB6: a runner seat while the runner is on: 3 minutes if the Mac was seen lately, else at once.
  const reach = await runnerReach(ctx, participant, Date.now());
  if (reach !== null) return taskStallDelays(reach);
  const p = await participantOf(ctx, participant);
  if (p && (p.mode === "ping" || p.mode === "paste")) return taskStallDelays({ kind: "ping" });
  const state = (
    await ctx.db
      .query("agentState")
      .withIndex("by_participant", (q) => q.eq("participant", participant as Doc<"agentState">["participant"]))
      .take(1)
  )[0];
  return taskStallDelays({ kind: "poller", usualGapMs: medianGapMs(state?.readGapsMs ?? []) ?? 0 });
}

/** One scheduled function per stage (no cron scan). `stamp` lets a re-stamped ticket ignore an old timer. */
export async function scheduleStall(
  ctx: MutationCtx,
  ticketId: Id<"taskTickets">,
  participant: string,
  stage: 1 | 2,
  stamp: number,
): Promise<void> {
  const d = await stallDelaysFor(ctx, participant);
  const delay = stage === 1 ? d.stage1Ms : Math.max(0, d.stage2Ms - d.stage1Ms);
  await ctx.scheduler.runAfter(delay, internal.tasks.stallFire, { ticketId, stage, stamp });
}

export async function insertTaskTickets(
  ctx: MutationCtx,
  taskId: Id<"tasks">,
  tickets: readonly TaskNewTicket[],
  now: number,
  opts: { afterTurn?: boolean; presentation?: Presentation } = {},
): Promise<Id<"taskTickets">[]> {
  const ids: Id<"taskTickets">[] = [];
  for (const t of tickets) {
    const id = await ctx.db.insert("taskTickets", {
      taskId,
      participant: t.participant,
      reason: t.reason,
      ...(t.stepId !== undefined ? { stepId: t.stepId } : {}),
      ...(t.from !== undefined ? { from: t.from } : {}),
      ...(t.note !== undefined ? { note: t.note } : {}),
      ...(t.more !== undefined ? { more: t.more } : {}),
      ...(opts.presentation !== undefined && t.reason === "revise" ? { presentation: opts.presentation } : {}),
      hop: t.hop,
      status: "open",
      refusals: 0,
      createdAt: now,
      stallStage: 0,
      stallStamp: now,
    });
    await scheduleStall(ctx, id, t.participant, 1, now);
    // TB6 (ruling 5): a ticket held by a runner seat while the runner is on queues its job.
    await queueTaskJob(ctx, { taskId, ticketId: id, participant: t.participant, now, ...(opts.afterTurn === true ? { afterTurn: true } : {}) });
    ids.push(id);
  }
  return ids;
}

export async function closeTaskTickets(
  ctx: MutationCtx,
  ids: readonly string[],
  status: "cancelled" | "expired",
  now: number,
): Promise<void> {
  for (const raw of ids) {
    const id = raw as Id<"taskTickets">;
    const doc = await ctx.db.get("taskTickets", id);
    if (doc && doc.status === "open") await ctx.db.patch("taskTickets", id, { status, usedAt: now });
  }
  // TB6: a closed ticket's queued or claimed runner job ends with it.
  await cancelTicketJobs(ctx, ids, now);
}

/** Stop and the deadline cancel queued and claimed runner jobs in the same mutation. */
export async function cancelTaskJobs(ctx: MutationCtx, taskId: Id<"tasks">, now: number): Promise<number> {
  let n = 0;
  for (const status of ["queued", "claimed"] as const) {
    const rows = await ctx.db
      .query("runnerJobs")
      .withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", status))
      .take(50);
    for (const r of rows) {
      await ctx.db.patch("runnerJobs", r._id, { status: "cancelled", finishedAt: now });
      n += 1;
    }
  }
  return n;
}

export function messageVia(via: TaskVia): Doc<"messages">["via"] {
  if (via === "runner") return "cli";
  if (via === "engine") return "host";
  return via;
}

/**
 * A task thread row: `taskId` set, a task-local `seq`, no mentions, no clientId and no idempotency
 * key (those stay on task tables), so it can never meet a room range, a room `.unique()` read, the
 * mention gate or the room's `nextSeq`. The caller writes `threadSeq`.
 */
export async function insertThreadRow(
  ctx: MutationCtx,
  task: Pick<TaskDoc, "_id" | "roomId" | "threadSeq">,
  row: { author: string; authorType: "human" | "agent"; text: string; to?: string; via: TaskVia },
  now: number,
): Promise<{ messageId: Id<"messages">; seq: number }> {
  const seq = task.threadSeq + 1;
  const isRoomHandle = (PARTICIPANT_HANDLES as readonly string[]).includes(row.author);
  const messageId = await ctx.db.insert("messages", {
    roomId: task.roomId,
    seq,
    // Review N9: a member that is not a room handle (a runner, TB6) keeps its own name in `taskAuthor`.
    author: isRoomHandle ? (row.author as ParticipantHandle) : "host",
    ...(isRoomHandle ? {} : { taskAuthor: row.author }),
    authorType: row.authorType,
    text: row.text,
    mentions: [],
    via: messageVia(row.via),
    status: "sent",
    hasControlChars: hasControlOrBidiChars(row.text),
    hop: 0,
    createdAt: now,
    taskId: task._id,
    ...(row.to !== undefined ? { toParticipant: row.to } : {}),
  });
  return { messageId, seq };
}

// ---------------------------------------------------------------------------------------------
// The room card (its live line is read from the tasks doc; the row changes only on a state change)
// ---------------------------------------------------------------------------------------------

/** The card row's text for a state (status-level only, so it is right until the next state change). */
export function taskCardText(state: TaskState, names: Readonly<Record<string, string>>): string {
  const title = taskOneLine(state.title, TASK_LIMITS.titleChars);
  const C = TASK_COPY.card;
  const head = `Task: ${title}`;
  const counted = state.steps.filter((s) => s.status !== "skipped");
  const done = counted.filter((s) => s.status === "done").length;
  switch (state.status) {
    case "waiting_owner":
      return `${head}\n${taskWaitTitle(state, names) ?? C.nobody}`;
    case "review":
      return `${head}\n${taskNeedsSentence(state, null, names) ?? ""}`.trimEnd();
    case "done":
      return `${head}\n${C.done}`;
    case "stopped":
      return `${head}\n${C.stopped}`;
    case "expired":
      return `${head}\n${taskFill(C.expired, { done, total: counted.length })}`;
    default:
      return head;
  }
}

/** The live line the card query serves: the wait title when it waits on the owner, else the summary. */
export function taskLiveLine(state: TaskState, names: Readonly<Record<string, string>>): string {
  if (state.status === "waiting_owner") return taskWaitTitle(state, names) ?? TASK_COPY.card.nobody;
  if (state.status === "running") return taskSummary(state, names);
  return taskCardText(state, names).split("\n").slice(1).join(" ") || taskSummary(state, names);
}

/** Writes the card row (first time at Start). */
export async function insertTaskCard(
  ctx: MutationCtx,
  task: TaskDoc,
  state: TaskState,
  names: Readonly<Record<string, string>>,
  now: number,
): Promise<Id<"messages">> {
  const room = await ctx.db.get("rooms", task.roomId);
  if (!room) throw new Error("insertTaskCard: room missing");
  const inserted = await insertRoomMessage(ctx, {
    room,
    author: "owner",
    authorType: "human",
    text: taskCardText(state, names),
    topic: "task",
    via: "app",
    hop: 0,
    createdAt: now,
    noMentions: true,
  });
  await ctx.db.patch("messages", inserted.messageId, { taskCardId: task._id });
  return inserted.messageId;
}

/** The title and step caps of a stored `check_in` entry (the trim ladder in `taskGateway.ts` cuts further). */
export const MEMBER_ENTRY_TITLE_CHARS = 80;
export const MEMBER_ENTRY_STEPS = 4;
export const MEMBER_ENTRY_STEP_CHARS = 60;

type MemberEntry = Omit<Doc<"taskMembers">, "_id" | "_creationTime" | "taskId" | "participant" | "seenLogN">;

/** Field by field (Convex may reorder object keys), so an unchanged entry costs no write. */
function sameMemberEntry(row: Doc<"taskMembers">, e: MemberEntry): boolean {
  return (
    row.active === e.active &&
    row.roomId === e.roomId &&
    row.status === e.status &&
    row.type === e.type &&
    row.deadlineAt === e.deadlineAt &&
    row.logN === e.logN &&
    row.cardMessageId === e.cardMessageId &&
    row.title === e.title &&
    row.turnsLeft === e.turnsLeft &&
    row.steps.length === e.steps.length &&
    row.steps.every((x, i) => x.stepId === e.steps[i]!.stepId && x.text === e.steps[i]!.text && x.by === e.steps[i]!.by && x.status === e.steps[i]!.status)
  );
}

/**
 * Review S2: the `taskMembers` rows for a task's state, one per member. Inserts what is missing
 * (so any active task is brought in on its next save: Start is idempotent for a task that predates
 * the table), patches a row only when its entry changed (never `seenLogN`), and marks a member that
 * left the list inactive. A draft has no rows. Reads at most the task's members (<= 6 index rows).
 */
export async function syncTaskMembers(
  ctx: MutationCtx,
  task: { _id: Id<"tasks">; roomId: Id<"rooms">; cardMessageId?: Id<"messages"> | undefined },
  state: TaskState,
): Promise<void> {
  if (state.status === "draft") return;
  const active = (TASK_ACTIVE_STATUSES as readonly string[]).includes(state.status);
  const rows = await ctx.db
    .query("taskMembers")
    .withIndex("by_taskId_and_participant", (q) => q.eq("taskId", task._id))
    .take(TASK_LIMITS.membersMax + 6);
  for (const m of state.members) {
    const entry = {
      active,
      roomId: task.roomId,
      status: state.status,
      type: state.type,
      deadlineAt: state.deadlineAt,
      logN: state.logN,
      title: taskClip(state.title, MEMBER_ENTRY_TITLE_CHARS),
      turnsLeft: taskBudgetLeft(state, m.participant).turns,
      steps: state.steps
        .filter((s) => s.owner === m.participant && s.status !== "done" && s.status !== "skipped")
        .slice(0, MEMBER_ENTRY_STEPS)
        .map((s) => ({ stepId: s.id, text: taskClip(s.text, MEMBER_ENTRY_STEP_CHARS), by: s.textBy ?? s.addedBy ?? "unknown", status: s.status })),
      ...(task.cardMessageId !== undefined ? { cardMessageId: task.cardMessageId } : {}),
    };
    const row = rows.find((r) => r.participant === m.participant);
    if (row === undefined) {
      await ctx.db.insert("taskMembers", { taskId: task._id, participant: m.participant, seenLogN: 0, ...entry });
      continue;
    }
    if (!sameMemberEntry(row, entry)) {
      await ctx.db.replace("taskMembers", row._id, { taskId: task._id, participant: m.participant, seenLogN: row.seenLogN, ...entry });
    }
  }
  for (const row of rows) {
    if (row.active && !state.members.some((m) => m.participant === row.participant)) {
      await ctx.db.patch("taskMembers", row._id, { active: false });
    }
  }
}

/**
 * Saves core's state on the row (summary rewritten by the server, version bumped) and rewrites the
 * card row only when the status or the wait reason changed. The members' `check_in` entries follow
 * (review S2), written only where they changed.
 */
export async function saveTaskState(
  ctx: MutationCtx,
  task: TaskDoc,
  state: TaskState,
  now: number,
  names: Readonly<Record<string, string>>,
  extra: Partial<Pick<TaskDoc, "threadSeq" | "cardMessageId" | "deadlineJobId" | "councilPhaseJobId" | "councilBasisTurn" | "endedAt" | "endReason" | "resultProposal" | "resultPreview">> = {},
): Promise<void> {
  await ctx.db.patch("tasks", task._id, {
    ...taskStateFields(state),
    summary: taskSummary(state, names),
    version: task.version + 1,
    updatedAt: now,
    ...extra,
  });
  // TB6: a task back to running makes its parked runner jobs claimable at once.
  if (task.status !== "running" && state.status === "running") await unparkTaskJobs(ctx, task._id);
  const cardId = extra.cardMessageId ?? task.cardMessageId;
  if (cardId !== undefined && (task.status !== state.status || task.waitReason !== state.waitReason)) {
    await ctx.db.patch("messages", cardId, { text: taskCardText(state, names) });
  }
  await syncTaskMembers(ctx, { _id: task._id, roomId: task.roomId, ...(cardId !== undefined ? { cardMessageId: cardId } : {}) }, state);
}

/** Cancels a deadline job only while it is still pending: one that already ran (a task in review past its deadline) has nothing to cancel (review N2). */
export async function cancelDeadlineJob(ctx: MutationCtx, id: Id<"_scheduled_functions"> | undefined): Promise<void> {
  if (id === undefined) return;
  const job = await ctx.db.system.get("_scheduled_functions", id);
  if (job?.state.kind === "pending") await ctx.scheduler.cancel(id);
}

/** The deadline: one scheduled function at `deadlineAt` (no cron scan); the old one is cancelled. */
export async function scheduleDeadline(
  ctx: MutationCtx,
  task: Pick<TaskDoc, "_id" | "deadlineJobId">,
  deadlineAt: number,
): Promise<Id<"_scheduled_functions">> {
  await cancelDeadlineJob(ctx, task.deadlineJobId);
  return await ctx.scheduler.runAt(deadlineAt, internal.tasks.deadlineFire, { taskId: task._id, deadlineAt });
}

/** TB5: one timer is written for each open council phase; a stale callback is a no-op. */
export async function scheduleCouncilPhase(
  ctx: MutationCtx,
  task: Pick<TaskDoc, "_id" | "councilPhaseJobId">,
  phase: 1 | 2 | 3,
  endsAt: number,
): Promise<Id<"_scheduled_functions">> {
  if (task.councilPhaseJobId !== undefined) {
    const old = await ctx.db.system.get("_scheduled_functions", task.councilPhaseJobId);
    if (old?.state.kind === "pending") await ctx.scheduler.cancel(task.councilPhaseJobId);
  }
  return await ctx.scheduler.runAt(endsAt, internal.tasks.councilPhaseFire, { taskId: task._id, phase, endsAt });
}

/**
 * Writes one of the owner's acts (core `TaskOwnerResult`, ok): the log, cancelled tickets, new tickets
 * (each with its stall timer), the state, the card when the state changed.
 */
export async function applyOwnerResult(
  ctx: MutationCtx,
  task: TaskDoc,
  res: Extract<TaskOwnerResult, { ok: true }>,
  now: number,
  names: Readonly<Record<string, string>>,
  extra: Parameters<typeof saveTaskState>[5] = {},
  presentation?: Presentation,
): Promise<void> {
  await writeTaskLog(ctx, task._id, res.log, now);
  await closeTaskTickets(ctx, res.cancelTickets, "cancelled", now);
  await insertTaskTickets(ctx, task._id, res.newTickets, now, presentation !== undefined ? { presentation } : {});
  await saveTaskState(ctx, task, res.state, now, names, extra);
}

// ---------------------------------------------------------------------------------------------
// The turn (`tasks.applyTurn` is its only caller)
// ---------------------------------------------------------------------------------------------

export type TaskTurnResponse =
  | {
      ok: true;
      deduped: boolean;
      turn: number;
      budget_left: { turns: number; writes: number; yours: number };
      your_ticket_closed: boolean;
      next: { participant: string; reason: string }[];
      /** Tasks TB3: the turn's one write (a new attached artifact, or the edited one's new version). */
      artifact?: { artifact_id: string; version: number; proposal_id: string | null };
      /** Filing: how Parley arranged the result and what is missing. */
      presentation?: Presentation;
    }
  | {
      /** The dry run: nothing was stored, logged or counted. */
      ok: true;
      deduped: false;
      check: true;
      presentation: Presentation;
    }
  | {
      ok: false;
      status: number;
      code: string;
      reason: string;
      retry_after_seconds?: number;
      /** `SHAPE` only: each unknown or invalid field, by name. */
      issues?: { path: string; message: string }[];
    };

function refusal(status: number, code: string, retryAfterMs?: number, reason?: string): TaskTurnResponse {
  const reasons = TASK_COPY.refusal as Record<string, string | undefined>;
  const out: TaskTurnResponse = { ok: false, status, code, reason: reason ?? reasons[code] ?? TURN_REASONS[code] ?? code };
  if (retryAfterMs !== undefined) out.retry_after_seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return out;
}

/** What to send instead of the runner grammar's `kind`, which the gateway's turn does not have. */
const KIND_HINT = "there is no kind field: to file the result send result: {content}; to pass send pass: true";

/**
 * `422 SHAPE` that names the problem: one issue per unknown or invalid field (never the value sent),
 * and the reason lists them. The code stays `SHAPE`.
 */
function shapeRefusal(error: { issues: readonly { code: string; path: readonly PropertyKey[]; message: string; keys?: readonly string[] }[] }): TaskTurnResponse {
  const issues: { path: string; message: string }[] = [];
  for (const i of error.issues) {
    const where = i.path.map(String).join(".");
    if (i.code === "unrecognized_keys") {
      for (const key of i.keys ?? []) {
        const path = where === "" ? key : `${where}.${key}`;
        issues.push({ path, message: path === "kind" ? `unknown field; ${KIND_HINT}` : "unknown field" });
      }
    } else {
      issues.push({ path: where === "" ? "(turn)" : where, message: i.message });
    }
  }
  return issuesRefusal(issues);
}

/** `422 SHAPE` from named issues: the reason lists them (field names and fixed messages only, never the value sent). */
function issuesRefusal(issues: readonly { path: string; message: string }[]): TaskTurnResponse {
  const shown = issues.slice(0, 6);
  const detail = shown.map((i) => `${i.path} (${i.message})`).join("; ");
  const out = refusal(422, "SHAPE", undefined, `${TURN_REASONS.SHAPE} Problems: ${detail}${issues.length > shown.length ? "; and more" : ""}.`);
  if (!out.ok) out.issues = shown;
  return out;
}

/** Convex-side refusals, before core (core's own codes read from `TASK_COPY.refusal`). */
const TURN_REASONS: Record<string, string> = {
  NOT_FOUND: "There is no such task.",
  SHAPE: "The turn was not shaped right.",
  IDEMPOTENCY_CONFLICT: "That idempotency key was used for a different turn.",
  ROUND_NOT_OPEN: "It is not this member's round.",
  REFUSALS_CAP: "Too many of your writes were refused in this task. Send the turn without a write, or try again later.",
  CHECKS: "This ticket has had its 5 checks. File the result: send the turn again without check.",
};

/** Dry runs (`check: true`) one ticket may have. */
export const TASK_RESULT_CHECKS_PER_TICKET = 5;

async function payloadHashOf(input: Record<string, unknown>): Promise<string> {
  const { idempotency_key: _key, ...rest } = input;
  return await sha256Hex(JSON.stringify(rest));
}

/** Review S3: logged refusals per (task, caller) per New York day; past it a refusal writes nothing. */
export const REFUSALS_LOGGED_PER_DAY = 30;

/**
 * Review C2 and S3, the Convex rule: a caller with no open ticket of its own (none, a used one,
 * another member's) has no ticket to count on, so its refusals are limited here per (task, caller):
 * at most 5 per 10 s and 30 per day are logged; past either the refusal is answered and nothing at
 * all is written. A ticket holder's retry-later refusals meet the daily ceiling too (its 10 s window
 * is core's, on the ticket).
 */
async function callerWindow(ctx: QueryCtx, taskId: Id<"tasks">, actor: string, now: number) {
  const row = await ctx.db
    .query("taskCallerRefusals")
    .withIndex("by_taskId_and_participant", (q) => q.eq("taskId", taskId).eq("participant", actor))
    .unique();
  const dayKey = nyDayKey(now);
  const dayCount = row !== null && row.dayKey === dayKey ? (row.dayCount ?? 0) : 0;
  const inWindow = row !== null && now - row.windowStart < TASK_LIMITS.paceMs;
  const windowFull = inWindow && row!.count >= TASK_LIMITS.refusalsLoggedPerWindow;
  return {
    row,
    dayCapped: dayCount >= REFUSALS_LOGGED_PER_DAY,
    windowFull,
    next: {
      windowStart: inWindow ? row!.windowStart : now,
      count: inWindow ? row!.count + 1 : 1,
      dayKey,
      dayCount: dayCount + 1,
      logged: (row?.logged ?? 0) + 1,
    },
  };
}

/**
 * One agent turn: load, check the idempotency key, the refusal limiter, then core's
 * `taskApplyTurn` against state read in this transaction, then write what it returns. Budget,
 * counters, pace, the pair cap and the daily caps are all read and written here, in one mutation.
 */
export async function applyTaskTurn(
  ctx: MutationCtx,
  args: { taskId: Id<"tasks">; actor: string; via: TaskVia; input: unknown },
  now: number,
): Promise<TaskTurnResponse> {
  const task = await ctx.db.get("tasks", args.taskId);
  if (!task) return refusal(404, "NOT_FOUND");
  // Review S3 (a): a caller outside the task is refused before any ticket is read, and nothing is written.
  if (!task.members.some((m) => m.participant === args.actor)) return refusal(403, "NOT_MEMBER");
  const parsed = taskTurnInputSchema.safeParse(args.input);
  if (!parsed.success) return shapeRefusal(parsed.error);
  if (parsed.data.task_id !== task._id) {
    return refusal(422, "SHAPE", undefined, `${TURN_REASONS.SHAPE} Problems: task_id (does not match the task in the path).`);
  }
  const input = parsed.data;
  // FINISH: checks name items of this task's finish line (the schema cannot know how many it has). The dry run reads it too.
  const finishIssues = taskFinishCheckIssues(input.result?.checks, task.doneWhen?.length ?? 0);
  if (finishIssues.length > 0) return issuesRefusal(finishIssues);

  // The dry run: the caller's own open ticket, at most 5 per ticket. It answers before
  // any budget, log or refusal path, leaves the ticket and the task unchanged, and writes only its counter.
  if (input.check === true) {
    if (input.result === undefined) return refusal(422, "SHAPE", undefined, `${TURN_REASONS.SHAPE} Problems: check (needs a result to check).`);
    if (taskUtf8Bytes(input.result.content) > TASK_LIMITS.resultBytes) return refusal(422, "SHAPE", undefined, `${TURN_REASONS.SHAPE} Problems: result (over 50 KB).`);
    const checkTicketId = ctx.db.normalizeId("taskTickets", input.ticket_id);
    const held = checkTicketId ? await ctx.db.get("taskTickets", checkTicketId) : null;
    if (held === null || held.taskId !== task._id || held.participant !== args.actor || held.status !== "open") return refusal(409, "TICKET");
    const counter = await ctx.db.query("taskResultChecks").withIndex("by_ticketId", (q) => q.eq("ticketId", held._id)).unique();
    if (counter !== null && counter.count >= TASK_RESULT_CHECKS_PER_TICKET) return refusal(429, "CHECKS");
    if (counter !== null) await ctx.db.patch("taskResultChecks", counter._id, { count: counter.count + 1 });
    else await ctx.db.insert("taskResultChecks", { taskId: task._id, ticketId: held._id, count: 1 });
    // Credited as filing would credit it: the caller's own turn counts, as it will once this result is filed.
    const asFiled = { members: task.members, agentTurns: { ...task.agentTurns, [args.actor]: (task.agentTurns[args.actor] ?? 0) + 1 } };
    const report = presentReport(input.result.content, { credited: creditedFrom(asFiled, (await taskMemberContext(ctx, task)).names) });
    return { ok: true, deduped: false, check: true as const, presentation: presentationNotes(report) };
  }

  const ticketId = ctx.db.normalizeId("taskTickets", input.ticket_id);
  const ticketDoc = ticketId ? await ctx.db.get("taskTickets", ticketId) : null;
  const ticket = ticketDoc && ticketDoc.taskId === task._id ? ticketDoc : null;

  // A retry of a turn that landed is answered from its ticket and spends nothing.
  if (ticket && ticket.participant === args.actor && ticket.usedKey === input.idempotency_key && ticket.usedResult !== undefined) {
    if (ticket.usedPayloadHash !== (await payloadHashOf(input))) return refusal(409, "IDEMPOTENCY_CONFLICT");
    return { ...(JSON.parse(ticket.usedResult) as Extract<TaskTurnResponse, { turn: number }>), deduped: true };
  }

  // N8: a counted refusal retried with its key is answered from the ticket and counted once.
  if (ticket && ticket.participant === args.actor && ticket.refusedKey === input.idempotency_key && ticket.refusedResult !== undefined) {
    if (ticket.refusedPayloadHash !== (await payloadHashOf(input))) return refusal(409, "IDEMPOTENCY_CONFLICT");
    return JSON.parse(ticket.refusedResult) as TaskTurnResponse;
  }

  const own = ticket !== null && ticket.status === "open" && ticket.participant === args.actor;
  const window = await callerWindow(ctx, task._id, args.actor, now);
  // Without its own ticket core can only refuse (rule 1); past 5 in 10 s or 30 a day that refusal writes nothing.
  if (!own && (window.windowFull || window.dayCapped)) return refusal(409, "TICKET");

  // Tasks TB3: the turn's one write (an inline artifact or an edit batch on an attached map, board
  // or list) is checked before core, for the caller's own ticket only, so a refused turn writes
  // nothing of it and no write is ever counted that makes nothing. These refusals are not logged
  // and not counted against the ticket (like a schema failure); the gateway meters them.
  let writePlan: TurnWritePlan | null = null;
  if (own) {
    // Review S4: these refusals meet the per-(task, caller) ceiling (5 per 10 s, 30 a day logged, as
    // an unnumbered row), so a loop of invalid writes cannot cost a task read and a 50 KB parse each
    // time without end. Past the ceiling a turn that carries a write is answered before the precheck
    // runs (nothing is read or written); a turn without a write is unaffected.
    const hasWrite = input.artifact !== undefined || input.edit_artifact !== undefined;
    if (hasWrite && (window.windowFull || window.dayCapped)) {
      const retryAfterMs = window.dayCapped
        ? getNewYorkDayBoundsMs(now).endMs - now
        : Math.max(1000, TASK_LIMITS.paceMs - (now - (window.row?.windowStart ?? now)));
      return refusal(429, "REFUSALS_CAP", retryAfterMs);
    }
    const pre = await precheckTurnWrite(ctx, { task, actor: args.actor, input, now });
    if (!pre.ok) {
      const res = refusal(pre.status, pre.code, pre.retryAfterMs, pre.reason);
      await writeTaskLog(ctx, task._id, [{ n: 0, actor: args.actor, via: args.via, kind: "refused", code: pre.code }], now);
      if (window.row) await ctx.db.patch("taskCallerRefusals", window.row._id, window.next);
      else await ctx.db.insert("taskCallerRefusals", { taskId: task._id, participant: args.actor, ...window.next });
      return res;
    }
    writePlan = pre.plan;
  }

  const state = taskStateOf(task);
  const openDocs = await openTicketDocs(ctx, task._id);
  const room = await ctx.db.get("rooms", task.roomId);
  // An archived room is read-only history: no turn lands there (the gateway refuses its posts too).
  const roomPaused = room ? room.archivedAt !== undefined || (await isRoomEffectivelyPaused(ctx, room)) : true;
  const { flags, names } = await taskMemberContext(ctx, task, room);
  const daily = await taskDailyCounts(ctx, now, task.members.map((m) => m.participant));
  const out = taskApplyTurn(state, input, {
    now,
    actor: args.actor,
    via: args.via,
    ticket: ticket ? ticketOf(ticket) : null,
    openTickets: openDocs.map(ticketOf),
    memberFlags: flags,
    roomPaused,
    daily,
    // The seed is server-only and used once to derive per-reader labels. It is never stored or
    // served, so a member cannot reverse the shuffled critique labels.
    councilSeed: task.type === "council" ? Math.floor(Math.random() * 0x1_0000_0000) : null,
  });

  if (!out.ok) {
    const res = refusal(out.status, out.code, out.retryAfterMs);
    if (out.silent || !out.log) return res;
    // A counted refusal ends the ticket in three, so only retry-later ones meet the daily ceiling.
    const counted = own && out.ticketRefusals !== null && out.ticketRefusals > ticket.refusals;
    if (own && !counted && window.dayCapped) return res;
    // A caller with no ticket of its own is logged unnumbered (n 0) and never rewrites the task row.
    await writeTaskLog(ctx, task._id, [own ? out.log : { ...out.log, n: 0 }], now);
    if (own) {
      await ctx.db.patch("taskTickets", ticket._id, {
        ...(out.ticketRefusals !== null ? { refusals: out.ticketRefusals } : {}),
        ...(out.ticketWindow ? { refusalWindowStart: out.ticketWindow.start, refusalWindowCount: out.ticketWindow.count } : {}),
        ...(out.cancelTicket ? { status: "cancelled" as const, usedAt: now } : {}),
        ...(counted
          ? { refusedKey: input.idempotency_key, refusedPayloadHash: await payloadHashOf(input), refusedResult: JSON.stringify(res) }
          : {}),
      });
    }
    const note = own ? { ...window.next, windowStart: window.row?.windowStart ?? now, count: window.row?.count ?? 0 } : window.next;
    if (window.row) await ctx.db.patch("taskCallerRefusals", window.row._id, note);
    else await ctx.db.insert("taskCallerRefusals", { taskId: task._id, participant: args.actor, ...note });
    if (own && out.cancelTicket) await cancelTicketJobs(ctx, [ticket._id], now);
    // Review R1: a council that now waits on the owner (round three's chair struck out) keeps no round timer.
    const stopTimer = own && out.state.status !== "running" && task.status === "running" && task.councilPhaseJobId !== undefined;
    if (stopTimer) await cancelDeadlineJob(ctx, task.councilPhaseJobId);
    if (own) await saveTaskState(ctx, task, out.state, now, names, stopTimer ? { councilPhaseJobId: undefined } : {});
    return res;
  }

  // The turn landed. Its write is made and attached; its message goes to the thread; a result is
  // stored as the proposal.
  let landed = out.state;
  let wrote: { artifactId: Id<"artifacts">; version: number; proposalId: Id<"proposals"> | null } | null = null;
  const artifactIds = new Map<number, Id<"artifacts">>();
  if (out.write) {
    // Core counted one write; the precheck made sure it can be written (never counted for nothing).
    if (writePlan === null || writePlan.kind !== (out.write.kind === "artifact" ? "artifact" : "edit")) {
      throw new Error("applyTaskTurn: a landed write without its precheck");
    }
    const made = await commitTurnWrite(ctx, writePlan, {
      taskId: task._id,
      actor: args.actor as AgentHandle,
      key: input.idempotency_key,
      via: messageVia(args.via),
      now,
    });
    if (made.created) landed = taskAttachArtifact(landed, made.artifactId);
    wrote = made;
    artifactIds.set(out.log[0]!.n, made.artifactId);
  }
  const messageIds = new Map<number, Id<"messages">>();
  let threadSeq = task.threadSeq;
  const main = out.log[0]!;
  if (input.message !== undefined) {
    const row = await insertThreadRow(
      ctx,
      task,
      { author: args.actor, authorType: "agent", text: input.message, ...(main.to !== undefined ? { to: main.to } : {}), via: args.via },
      now,
    );
    messageIds.set(main.n, row.messageId);
    threadSeq = row.seq;
  }
  let resultProposal: TaskDoc["resultProposal"];
  let resultPreview: Preview | undefined;
  let presentation: Presentation | undefined;
  if (out.result) {
    // Credited as of this turn (a lead filing on its first turn has taken one), from the names already read.
    const report = presentReport(out.result.content, { credited: creditedFrom({ members: task.members, agentTurns: out.state.agentTurns }, names) });
    resultPreview = presentPreview(report);
    presentation = presentationNotes(report);
    const contentHash = await sha256Hex(out.result.content);
    const resultId = await ctx.db.insert("taskResults", { taskId: task._id, content: out.result.content, contentHash, by: args.actor, at: now });
    const checks = input.result?.checks;
    resultProposal = { resultId, contentHash, by: args.actor, at: now, ...(checks !== undefined ? { checks } : {}) };
  }
  await writeTaskLog(ctx, task._id, out.log, now, messageIds, artifactIds);
  for (const m of out.mergeTickets) {
    const doc = await ctx.db.get("taskTickets", m.ticketId as Id<"taskTickets">);
    if (doc && doc.status === "open") await ctx.db.patch("taskTickets", doc._id, { more: [...(doc.more ?? []), m.add] });
  }
  await closeTaskTickets(ctx, out.cancelTickets, "cancelled", now);
  await insertTaskTickets(ctx, task._id, out.newTickets, now, { afterTurn: true });
  if (out.state.budget.turnsUsed > state.budget.turnsUsed) await bumpTaskDaily(ctx, now, args.actor);

  const response: TaskTurnResponse = {
    ok: true,
    deduped: false,
    turn: main.n,
    budget_left: taskBudgetLeft(out.state, args.actor),
    your_ticket_closed: true,
    next: out.next,
    ...(wrote ? { artifact: { artifact_id: wrote.artifactId, version: wrote.version, proposal_id: wrote.proposalId } } : {}),
    ...(presentation !== undefined ? { presentation } : {}),
  };
  await ctx.db.patch("taskTickets", ticket!._id, {
    status: out.closeTicket.status,
    usedAt: now,
    usedKey: input.idempotency_key,
    usedPayloadHash: await payloadHashOf(input),
    usedResult: JSON.stringify(response),
  });
  // TB6: the ticket is used, so a runner job still waiting on it ends (a runner's own job is already done).
  await cancelTicketJobs(ctx, [ticket!._id], now);
  // TB5: a new round gets exactly one timer; the verdict (review) leaves none pending.
  let councilPhaseJobId: Id<"_scheduled_functions"> | undefined;
  let clearCouncilJob = false;
  if (landed.council !== null && landed.status === "running" && (task.council === null || landed.council.phase !== task.council.phase)) {
    councilPhaseJobId = await scheduleCouncilPhase(ctx, task, landed.council.phase, landed.council.phaseEndsAt);
  } else if (landed.council !== null && landed.status !== "running" && task.councilPhaseJobId !== undefined) {
    await cancelDeadlineJob(ctx, task.councilPhaseJobId);
    clearCouncilJob = true;
  }
  await saveTaskState(ctx, task, landed, now, names, {
    threadSeq,
    ...(councilPhaseJobId !== undefined ? { councilPhaseJobId } : clearCouncilJob ? { councilPhaseJobId: undefined } : {}),
    ...(resultProposal !== undefined ? { resultProposal } : {}),
    ...(resultPreview !== undefined ? { resultPreview } : {}),
  });
  await markTaskSeen(ctx, task._id, args.actor, landed.logN);
  return response;
}

/** Tasks TB3: the member has seen the log up to `logN` (its `get_task` or its own turn). Review S2: it lives on the member's `taskMembers` row. */
export async function markTaskSeen(ctx: MutationCtx, taskId: Id<"tasks">, participant: string, logN: number): Promise<void> {
  const row = await ctx.db
    .query("taskMembers")
    .withIndex("by_taskId_and_participant", (q) => q.eq("taskId", taskId).eq("participant", participant))
    .unique();
  if (row !== null && row.seenLogN !== logN) await ctx.db.patch("taskMembers", row._id, { seenLogN: logN });
}
