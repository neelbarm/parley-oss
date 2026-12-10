/**
 * Ownership: Tasks in Convex (`convex/tasks.ts`).
 * The owner's acts (`create`, `start`, `editBoard`, `post`, `nudge`, `reassign`, `extend`, `continue`,
 * `stop`, `acceptResult`, `sendBack`, `wrapUp`), each owner-guarded and idempotent by `clientId`;
 * the single writer of agent task state (`applyTurn`, internal; TB3 exposes it to agents); the
 * stall and deadline timers (one scheduled function each, never a cron scan); the room card's live
 * line (`card`); `get`, `list`, `needing`; the 30-day sweep; and the `tasksEnabled` owner pair.
 * Every rule is core's; `convex/taskTurns.ts` loads and writes.
 */

import {
  TASK_LIMITS,
  hasControlOrBidiChars,
  medianGapMs,
  sha256Hex,
  taskCreateInputSchema,
  taskCreateState,
  taskExpire,
  taskLogSentence,
  taskNeedsSentence,
  taskOneLine,
  taskOwnerContinue,
  taskOwnerEditBoard,
  taskOwnerEnd,
  taskOwnerExtend,
  taskOwnerHandTo,
  taskOwnerRevise,
  taskOwnerStop,
  taskOwnerTouch,
  taskPingText,
  taskStart,
  taskCouncilClose,
  taskCouncilExpected,
  taskFinishCount,
  taskSummary,
  taskTextOk,
  taskValidateCreate,
  taskWaitTitle,
  type TaskBoardEdit,
  type TaskLogEntry,
  type TaskOwnerResult,
  type TaskState,
  presentReport,
  presentationNotes,
  type Presentation,
} from "@parley/core";
import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { ownerMutation, ownerQuery, type OwnerMutationCtx } from "./ownerGuard";
import { ensureRoomAndParticipants, getRoomSettings, isRoomMember, resolveOwnerRoomMutation, taskThreadMessages } from "./room";
import {
  allArtifactKindValidator,
  participantHandleValidator,
  taskBudgetValidator,
  taskEndReasonValidator,
  taskStatusValidator,
  taskStepValidator,
  taskTicketReasonValidator,
  taskTypeValidator,
  taskViaValidator,
  taskWaitReasonValidator,
  presentationValidator,
  resultPreviewValidator,
  finishCheckValidator,
} from "./schema";
import {
  TASK_ACTIVE_STATUSES,
  applyOwnerResult,
  applyTaskTurn,
  cancelDeadlineJob,
  cancelTaskJobs,
  closeTaskTickets,
  countActiveTasks,
  insertTaskCard,
  insertTaskTickets,
  insertThreadRow,
  nyDayKey,
  openTicketDocs,
  saveTaskState,
  syncTaskMembers,
  scheduleDeadline,
  scheduleCouncilPhase,
  scheduleStall,
  taskDailyCounts,
  taskLiveLine,
  taskMemberContext,
  taskStateFields,
  taskStateOf,
  tasksEnabled,
  ticketOf,
  writeTaskLog,
  type TaskDoc,
  creditedOf,
  creditedFrom,
} from "./taskTurns";
import { queueTaskJob } from "./runnerQueue";
import { AGENT_HANDLES } from "./validation";
import { loadTaskBrief } from "./taskGateway";
import { logEntryOf, releaseHashOf, releaseListOf, releaseTaskDocuments, writeResultCard } from "./taskResult";

const DAY_MS = 24 * 60 * 60 * 1000;
const SWEEP_AFTER_MS = 30 * DAY_MS;
const SWEEP_ROWS_PER_RUN = 3000;

// ---------------------------------------------------------------------------------------------
// The switch (its own owner pair; the frozen `admin.getSettings` shape is untouched)
// ---------------------------------------------------------------------------------------------

/** Whether tasks can be created and started (default off). */
export const enabled = ownerQuery({
  args: {},
  returns: v.object({ enabled: v.boolean() }),
  handler: async (ctx) => ({ enabled: await tasksEnabled(ctx) }),
});

/** Turns tasks on or off. Off refuses `create` and `start`; tasks already running carry on. */
export const setEnabled = ownerMutation({
  args: { enabled: v.boolean() },
  returns: v.object({ enabled: v.boolean() }),
  handler: async (ctx, args) => {
    const main = await ensureRoomAndParticipants(ctx);
    const settings = await getRoomSettings(ctx, main._id);
    if (!settings) throw new ConvexError({ code: "NOT_FOUND", message: "Settings row missing" });
    await ctx.db.patch("settings", settings._id, { tasksEnabled: args.enabled, updatedAt: Date.now() });
    // Review S2: switching on brings any active task that predates `taskMembers` into it (idempotent).
    if (args.enabled) await backfillMembers(ctx);
    return { enabled: args.enabled };
  },
});

// ---------------------------------------------------------------------------------------------
// The owner's acts
// ---------------------------------------------------------------------------------------------

/** Readable words for every refusal of the owner's acts (core's codes and Convex's own). */
const OWNER_REFUSALS: Record<string, string> = {
  TASKS_OFF: "Tasks are switched off.",
  NOT_FOUND: "There is no such task.",
  ROOM_ARCHIVED: "That room is archived.",
  COUNCIL_LATER: "A council task is not available yet.",
  NOT_ROOM_MEMBER: "Every member must be an agent in this room.",
  MEMBER_PAUSED: "A member is paused or muted in this room. Unpause or unmute it first.",
  HASH_MISMATCH: "The result changed since you read it. Read it again before you accept it.",
  NO_TICKET: "Nobody by that name holds a turn in this task.",
  CLIENT_ID: "clientId must be 1 to 128 plain characters.",
  IDEMPOTENCY_CONFLICT: "That clientId was used for a different act.",
  VALIDATION_ERROR: "The request was not shaped right.",
  MEMBERS: "A task has 2 to 5 different members.",
  LEAD: "The lead must be one of the members.",
  TURNS: "Turns must be between 8 and 60.",
  WRITES: "Writes must be between 4 and 30.",
  CHECKPOINT: "The checkpoint must be between 4 and 24 turns, or off.",
  DEADLINE: "The deadline must be between 1 hour and 7 days.",
  STEP_OWNER: "A step's owner must be a member.",
  STEPS: "A task has at most 12 steps.",
  COUNCIL_STEPS: "A council has no steps.",
  TEXT: "The text was blank or had hidden characters.",
  NOT_DRAFT: "This task has already started.",
  NOT_ACTIVE: "This task is not running or waiting on you.",
  RUNNING_CAP: "Three tasks are already going. Finish or stop one first.",
  CEILING: "That is as far as it can go.",
  NOT_MEMBER: "They are not in this task.",
  MEMBER_UNAVAILABLE: "They cannot take it now: paused, muted, or out of turns in this task.",
  UNKNOWN_STEP: "There is no such step.",
  STEP_CAP: "A task has at most 12 steps.",
  INVALID_TEXT: "The text was blank, too long or had hidden characters.",
  NOT_REVIEW: "There is no result waiting for you.",
  NOTHING_TO_CONTINUE: "The task is not waiting for you to continue.",
  COUNCIL: "A council moves by rounds only.",
  NOT_COUNCIL: "This task is not a council.",
  NO_ROUND: "There is no round to close right now.",
  BAD_BASIS: "Pick one of the round-one answers.",
  TASK_ENDED: "This task has ended.",
  BUDGET_SPENT: "The task has used its turns. Give it more first.",
  PAST_DEADLINE: "The deadline has passed. Give it more time first.",
  STORAGE_LIMIT_EXCEEDED: "Your storage is full. Free some space, then accept the result.",
  NO_CARD: "The result card could not be written.",
  RELEASE_CHANGED: "The documents this would share with the room changed since you looked. Read the task again before you accept it.",
  RELEASE_HASH_REQUIRED: "This version of the app cannot accept a result safely. Update the app, then accept it.",
};

/** A pasted turn refused by core: the owner's words for its code (core's sentences are about the member). */
function pasteRefusal(code: string, reason: string): never {
  throw new ConvexError({ code, message: OWNER_REFUSALS[code] ?? reason });
}

function refuse(code: string): never {
  throw new ConvexError({ code, message: OWNER_REFUSALS[code] ?? code });
}

function okOr(res: TaskOwnerResult): Extract<TaskOwnerResult, { ok: true }> {
  if (!res.ok) refuse(res.code);
  return res;
}

const actResultValidator = v.object({
  taskId: v.id("tasks"),
  status: taskStatusValidator,
  waitReason: v.union(taskWaitReasonValidator, v.null()),
  deduped: v.boolean(),
});
type ActResult = Infer<typeof actResultValidator>;

/**
 * The owner's act, once per `clientId`: a retry with the same payload returns the first result
 * (`deduped: true`) and changes nothing; the same `clientId` with another payload is refused.
 */
async function ownerAct(
  ctx: OwnerMutationCtx,
  clientId: string,
  op: string,
  taskId: Id<"tasks"> | null,
  payload: unknown,
  run: (now: number) => Promise<Omit<ActResult, "deduped">>,
): Promise<ActResult> {
  if (clientId.length < 1 || clientId.length > 128 || hasControlOrBidiChars(clientId)) refuse("CLIENT_ID");
  const payloadHash = await sha256Hex(JSON.stringify({ op, taskId, payload }));
  const prior = await ctx.db
    .query("taskOwnerActs")
    .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
    .unique();
  if (prior) {
    if (prior.payloadHash !== payloadHash) refuse("IDEMPOTENCY_CONFLICT");
    return { ...(JSON.parse(prior.result) as Omit<ActResult, "deduped">), deduped: true };
  }
  const now = Date.now();
  const result = await run(now);
  await ctx.db.insert("taskOwnerActs", {
    clientId,
    op,
    taskId: result.taskId,
    payloadHash,
    result: JSON.stringify(result),
    createdAt: now,
  });
  return { ...result, deduped: false };
}

async function loadTask(ctx: MutationCtx, taskId: Id<"tasks">): Promise<TaskDoc> {
  const task = await ctx.db.get("tasks", taskId);
  if (!task) refuse("NOT_FOUND");
  return task;
}

function actOf(taskId: Id<"tasks">, state: Pick<TaskState, "status" | "waitReason">): Omit<ActResult, "deduped"> {
  return { taskId, status: state.status, waitReason: state.waitReason };
}

/** Owner-ticket acts reset the run and every pair count; this applies the owner's act and saves. */
async function ownerStep(
  ctx: MutationCtx,
  task: TaskDoc,
  now: number,
  reduce: (state: TaskState, open: ReturnType<typeof ticketOf>[], m: Awaited<ReturnType<typeof taskMemberContext>>) => Promise<TaskOwnerResult> | TaskOwnerResult,
  extra: Parameters<typeof saveTaskState>[5] = {},
  presentation?: Presentation,
): Promise<Omit<ActResult, "deduped">> {
  const open = (await openTicketDocs(ctx, task._id)).map(ticketOf);
  const members = await taskMemberContext(ctx, task, await ctx.db.get("rooms", task.roomId));
  const res = okOr(await reduce(taskStateOf(task), open, members));
  // A round with a new clock (the next round, or round three given back to the chair) gets exactly one timer.
  const councilPhaseJobId =
    res.state.council !== null && (task.council === null || res.state.council.phaseEndsAt !== task.council.phaseEndsAt) && res.state.status === "running"
      ? await scheduleCouncilPhase(ctx, task, res.state.council.phase, res.state.council.phaseEndsAt)
      : undefined;
  await applyOwnerResult(ctx, task, res, now, members.names, { ...extra, ...(councilPhaseJobId !== undefined ? { councilPhaseJobId } : {}) }, presentation);
  return actOf(task._id, res.state);
}

const memberInputValidator = v.object({ participant: v.string(), role: v.optional(v.string()) });
const stepInputValidator = v.object({ text: v.string(), owner: v.optional(v.string()) });

/** A draft task, including a three-phase council. */
export const create = ownerMutation({
  args: {
    clientId: v.string(),
    roomId: v.optional(v.id("rooms")),
    title: v.string(),
    goal: v.string(),
    type: v.optional(taskTypeValidator),
    members: v.array(memberInputValidator),
    lead: v.optional(v.string()),
    turnsMax: v.optional(v.number()),
    writesMax: v.optional(v.number()),
    checkpointEvery: v.optional(v.union(v.number(), v.null())),
    deadlineMs: v.optional(v.number()),
    askEachRound: v.optional(v.boolean()),
    steps: v.optional(v.array(stepInputValidator)),
    // FINISH: the owner's finish line, 0 to 5 lines (core's schema trims and checks them).
    doneWhen: v.optional(v.array(v.string())),
  },
  returns: actResultValidator,
  handler: async (ctx, args) => {
    const { clientId, roomId, ...sheet } = args;
    return await ownerAct(ctx, clientId, "create", null, { roomId: roomId ?? null, ...sheet }, async (now) => {
      if (!(await tasksEnabled(ctx))) refuse("TASKS_OFF");
      const room = await resolveOwnerRoomMutation(ctx, roomId);
      const parsed = taskCreateInputSchema.safeParse({ ...sheet, type: sheet.type ?? "work" });
      if (!parsed.success) refuse("VALIDATION_ERROR");
      const input = parsed.data;
      for (const m of input.members) {
        if (!(AGENT_HANDLES as readonly string[]).includes(m.participant) || !isRoomMember(room, m.participant as (typeof AGENT_HANDLES)[number])) {
          refuse("NOT_ROOM_MEMBER");
        }
      }
      const check = taskValidateCreate(input);
      if (!check.ok) refuse(check.code);
      const state = taskCreateState(input, check.settings, check.lead, now);
      const { names } = await taskMemberContext(ctx, { roomId: room._id, members: state.members });
      const taskId = await ctx.db.insert("tasks", {
        roomId: room._id,
        ...taskStateFields(state),
        // Written once, here; it is not core state, so no turn or act ever rewrites it.
        ...(input.doneWhen !== undefined && input.doneWhen.length > 0 ? { doneWhen: input.doneWhen } : {}),
        engineAllowed: [],
        summary: taskSummary(state, names),
        threadSeq: 0,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
      return actOf(taskId, state);
    });
  },
});

/** Start: `start` tickets, the deadline timer, the card in the room. At most 3 tasks at once. */
export const start = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks") },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "start", args.taskId, {}, async (now) => {
      if (!(await tasksEnabled(ctx))) refuse("TASKS_OFF");
      const task = await loadTask(ctx, args.taskId);
      const room = await ctx.db.get("rooms", task.roomId);
      if (!room || room.archivedAt !== undefined) refuse("ROOM_ARCHIVED");
      const members = await taskMemberContext(ctx, task, room);
      if (members.absent.length > 0) refuse("NOT_ROOM_MEMBER");
      if (Object.values(members.flags).some((f) => f.paused === true || f.muted === true)) refuse("MEMBER_PAUSED");
      const res = okOr(taskStart(taskStateOf(task), now, await countActiveTasks(ctx)));
      const cardMessageId = await insertTaskCard(ctx, task, res.state, members.names, now);
      const deadlineJobId = await scheduleDeadline(ctx, task, res.state.deadlineAt);
      const councilPhaseJobId = res.state.council
        ? await scheduleCouncilPhase(ctx, task, res.state.council.phase, res.state.council.phaseEndsAt)
        : undefined;
      await applyOwnerResult(ctx, task, res, now, members.names, { cardMessageId, deadlineJobId, councilPhaseJobId });
      return actOf(task._id, res.state);
    }),
});

const boardEditValidator = v.union(
  v.object({ op: v.literal("add"), text: v.string(), owner: v.optional(v.string()) }),
  v.object({ op: v.literal("reword"), stepId: v.string(), text: v.string() }),
  v.object({ op: v.literal("assign"), stepId: v.string(), owner: v.union(v.string(), v.null()) }),
  v.object({ op: v.literal("tick"), stepId: v.string() }),
  v.object({ op: v.literal("skip"), stepId: v.string() }),
  v.object({ op: v.literal("note"), stepId: v.string(), note: v.string() }),
);

/** The owner's board edits: add, reword, reassign, tick, skip, note. */
export const editBoard = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks"), edits: v.array(boardEditValidator) },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "editBoard", args.taskId, args.edits, async (now) => {
      if (args.edits.length === 0 || args.edits.length > 2 * TASK_LIMITS.stepsMax) refuse("VALIDATION_ERROR");
      const task = await loadTask(ctx, args.taskId);
      return await ownerStep(ctx, task, now, (state) => taskOwnerEditBoard(state, args.edits as TaskBoardEdit[], now));
    }),
});

/**
 * The owner's post in the task thread. A thread row (never a room row), the owner's words to the members; it resets
 * the run and pair counts (`taskOwnerTouch`) and writes no ticket: Hand to… (`reassign`) gives a
 * member the next move.
 */
export const post = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks"), text: v.string(), to: v.optional(v.string()) },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "post", args.taskId, { text: args.text, to: args.to ?? null }, async (now) => {
      const task = await loadTask(ctx, args.taskId);
      if (!(TASK_ACTIVE_STATUSES as readonly string[]).includes(task.status)) refuse("NOT_ACTIVE");
      if (args.text.length > TASK_LIMITS.messageChars || !taskTextOk(args.text)) refuse("INVALID_TEXT");
      if (args.to !== undefined && !task.members.some((m) => m.participant === args.to)) refuse("NOT_MEMBER");
      const { names } = await taskMemberContext(ctx, task);
      const row = await insertThreadRow(
        ctx,
        task,
        { author: "owner", authorType: "human", text: args.text, ...(args.to !== undefined ? { to: args.to } : {}), via: "app" },
        now,
      );
      const touched = taskOwnerTouch(taskStateOf(task));
      const n = touched.logN + 1;
      const entry: TaskLogEntry = { n, actor: "owner", via: "app", kind: "message", text: taskOneLine(args.text, TASK_LIMITS.logTextChars) };
      if (args.to !== undefined) entry.to = args.to;
      await writeTaskLog(ctx, task._id, [entry], now, new Map([[n, row.messageId]]));
      const state = { ...touched, logN: n };
      await saveTaskState(ctx, task, state, now, names, { threadSeq: row.seq });
      return actOf(task._id, state);
    }),
});

/**
 * Nudge: re-stamps the member's open ticket (its stall timer starts again) and logs it. For a
 * poller nothing is sent: the client shows the Ping chip. A runner seat (TB6) gets a job queued here.
 */
export const nudge = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks"), participant: v.string() },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "nudge", args.taskId, { participant: args.participant }, async (now) => {
      const task = await loadTask(ctx, args.taskId);
      if (task.status !== "running" && task.status !== "waiting_owner") refuse("NOT_ACTIVE");
      const ticket = (await openTicketDocs(ctx, task._id)).find((t) => t.participant === args.participant);
      if (!ticket) refuse("NO_TICKET");
      await ctx.db.patch("taskTickets", ticket._id, { nudgedAt: now, stallStage: 0, stallStamp: now });
      await scheduleStall(ctx, ticket._id, ticket.participant, 1, now);
      // TB6: for a runner seat while the runner is on, Nudge queues a job now (none if one is live).
      await queueTaskJob(ctx, { taskId: task._id, ticketId: ticket._id, participant: ticket.participant, now });
      const { names } = await taskMemberContext(ctx, task);
      const touched = taskOwnerTouch(taskStateOf(task));
      const n = touched.logN + 1;
      await writeTaskLog(
        ctx,
        task._id,
        [{ n, actor: "owner", via: "app", kind: "nudge", to: ticket.participant, ...(ticket.stepId !== undefined ? { stepId: ticket.stepId } : {}) }],
        now,
      );
      const state = { ...touched, logN: n };
      await saveTaskState(ctx, task, state, now, names);
      return actOf(task._id, state);
    }),
});

/** Hand to…: an `owner` ticket for the owner's pick; the ticket that waited on that step is cancelled. */
export const reassign = ownerMutation({
  args: {
    clientId: v.string(),
    taskId: v.id("tasks"),
    participant: v.string(),
    stepId: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  returns: actResultValidator,
  handler: async (ctx, args) => {
    const { clientId, taskId, ...rest } = args;
    return await ownerAct(ctx, clientId, "reassign", taskId, rest, async (now) => {
      const task = await loadTask(ctx, taskId);
      return await ownerStep(ctx, task, now, (state, open, m) =>
        taskOwnerHandTo(state, args.participant, open, m.flags, now, args.stepId, args.note),
      );
    });
  },
});

/** Give more: turns +12, writes +6 or the deadline +24 h, each capped at the ceiling. */
export const extend = ownerMutation({
  args: {
    clientId: v.string(),
    taskId: v.id("tasks"),
    kind: v.union(v.literal("turns"), v.literal("writes"), v.literal("deadline")),
  },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "extend", args.taskId, { kind: args.kind }, async (now) => {
      const task = await loadTask(ctx, args.taskId);
      const open = (await openTicketDocs(ctx, task._id)).map(ticketOf);
      const members = await taskMemberContext(ctx, task, await ctx.db.get("rooms", task.roomId));
      const daily = await taskDailyCounts(ctx, now, task.members.map((m) => m.participant));
      const res = okOr(taskOwnerExtend(taskStateOf(task), args.kind, open, daily, members.flags));
      const extra =
        res.state.deadlineAt !== task.deadlineAt ? { deadlineJobId: await scheduleDeadline(ctx, task, res.state.deadlineAt) } : {};
      await applyOwnerResult(ctx, task, res, now, members.names, extra);
      return actOf(task._id, res.state);
    }),
});

/** Continue (the checkpoint, the pair cap, or nobody holding the next step). */
async function continueHandler(ctx: OwnerMutationCtx, args: { clientId: string; taskId: Id<"tasks"> }): Promise<ActResult> {
  return await ownerAct(ctx, args.clientId, "continue", args.taskId, {}, async (now) => {
    const task = await loadTask(ctx, args.taskId);
    const daily = await taskDailyCounts(ctx, now, task.members.map((m) => m.participant));
    return await ownerStep(ctx, task, now, (state, open, m) =>
      taskOwnerContinue(state, open, daily, m.flags, now, state.type === "council" ? Math.floor(Math.random() * 0x1_0000_0000) : null),
    );
  });
}
const continueTask = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks") },
  returns: actResultValidator,
  handler: continueHandler,
});
// `continue` is a reserved word, so it is exported under its name here: `api.tasks.continue`.
export { continueTask as continue };

/** Close the current council round early. Missing members are recorded as absent before moving on. */
export const closeCouncilRound = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks") },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "closeCouncilRound", args.taskId, {}, async (now) => {
      const task = await loadTask(ctx, args.taskId);
      if (task.type !== "council" || task.council === null) refuse("NOT_COUNCIL");
      const before = taskStateOf(task);
      const open = (await openTicketDocs(ctx, task._id)).map(ticketOf);
      const closed = taskCouncilClose(before, task.council.phase, open, now, Math.floor(Math.random() * 0x1_0000_0000), true);
      // A round that is not open (the task is waiting on the owner for something else, or it has ended) is a refusal, not a silent ok.
      if (closed.state === before) refuse("NO_ROUND");
      const { names } = await taskMemberContext(ctx, task);
      await writeTaskLog(ctx, task._id, closed.log, now);
      await closeTaskTickets(ctx, closed.expireTickets, "expired", now);
      await insertTaskTickets(ctx, task._id, closed.newTickets, now);
      await saveTaskState(ctx, task, closed.state, now, names, await councilJobAfter(ctx, task, closed.state));
      return actOf(task._id, closed.state);
    }),
});

/**
 * The phase timer after a council transition: a new round gets exactly one scheduled function (the old
 * one is cancelled); a state that waits on the owner, or is over, leaves none pending.
 */
async function councilJobAfter(ctx: MutationCtx, task: TaskDoc, next: TaskState): Promise<{ councilPhaseJobId: Id<"_scheduled_functions"> | undefined }> {
  if (next.council !== null && next.status === "running") {
    return { councilPhaseJobId: await scheduleCouncilPhase(ctx, task, next.council.phase, next.council.phaseEndsAt) };
  }
  await cancelDeadlineJob(ctx, task.councilPhaseJobId);
  return { councilPhaseJobId: undefined };
}

/**
 * Mark a round-one answer as the basis the room continues from (`turn`: its log number), or clear it
 * (`turn: null`). Allowed while the council is going or waiting for the owner's Accept: the result card is
 * written once, at Accept, and carries whatever basis is set then.
 */
export const setCouncilBasis = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks"), turn: v.union(v.number(), v.null()) },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "setCouncilBasis", args.taskId, { turn: args.turn }, async (now) => {
      const task = await loadTask(ctx, args.taskId);
      if (task.type !== "council") refuse("NOT_COUNCIL");
      if (task.endReason !== undefined || task.startedAt === null) refuse("TASK_ENDED");
      if (args.turn === null) {
        await ctx.db.patch("tasks", task._id, { councilBasisTurn: undefined, updatedAt: now, version: task.version + 1 });
        return actOf(task._id, taskStateOf(task));
      }
      if (!Number.isSafeInteger(args.turn) || args.turn < 1) refuse("BAD_BASIS");
      const row = await ctx.db
        .query("taskTurns")
        .withIndex("by_taskId_and_n", (q) => q.eq("taskId", task._id).eq("n", args.turn!))
        .first();
      if (!row || row.kind === "refused" || row.detail?.phase !== 1 || row.sealed !== true || !task.members.some((m) => m.participant === row.actor)) {
        refuse("BAD_BASIS");
      }
      await ctx.db.patch("tasks", task._id, { councilBasisTurn: row.n, updatedAt: now, version: task.version + 1 });
      return actOf(task._id, taskStateOf(task));
    }),
});

/** Stop: every open ticket and queued runner job is cancelled in this one mutation. */
export const stop = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks") },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "stop", args.taskId, {}, async (now) => {
      const task = await loadTask(ctx, args.taskId);
      await cancelTaskJobs(ctx, task._id, now);
      await cancelDeadlineJob(ctx, task.deadlineJobId);
      await cancelDeadlineJob(ctx, task.councilPhaseJobId);
      const act = await ownerStep(ctx, task, now, (state, open) => taskOwnerStop(state, open), {
        endedAt: now,
        endReason: "stopped",
        deadlineJobId: undefined,
        councilPhaseJobId: undefined,
      });
      // TB4 ruling: a stopped task folds a card too (a task that never started has nothing to fold).
      await writeResultCard(ctx, task._id, { now });
      return act;
    }),
});

/**
 * Accept, bound to the hash of the result the owner was shown: the hash the owner sends must equal the
 * filed proposal's, and the stored text must hash to it too, so what the owner read is what is written.
 * The task ends `done`; one `blocks` card is written (core's composer: the lead's text escaped, then
 * Parley's four facts sections and the folded log), a neutral card goes into the room, and the task's
 * documents are released to the room (`taskId` cleared). A full account refuses Accept and keeps the
 * result in review.
 */
export const acceptResult = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks"), contentHash: v.string(), releaseHash: v.optional(v.string()) },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "acceptResult", args.taskId, { contentHash: args.contentHash, ...(args.releaseHash !== undefined ? { releaseHash: args.releaseHash } : {}) }, async (now) => {
      const task = await loadTask(ctx, args.taskId);
      if (task.status !== "review" || !task.resultProposal) refuse("NOT_REVIEW");
      if (task.resultProposal.contentHash !== args.contentHash) refuse("HASH_MISMATCH");
      const stored = await ctx.db.get("taskResults", task.resultProposal.resultId);
      if (!stored || (await sha256Hex(stored.content)) !== args.contentHash) refuse("HASH_MISMATCH");
      // TB4 review S2: bound to the documents the owner was shown. Both clients send the hash; one that does not is
      // refused calmly (the hash stays optional in the arguments so the refusal is ours, not a validator's).
      if (args.releaseHash === undefined) refuse("RELEASE_HASH_REQUIRED");
      if (args.releaseHash !== (await releaseHashOf(await releaseListOf(ctx, task)))) refuse("RELEASE_CHANGED");
      await cancelTaskJobs(ctx, task._id, now);
      await cancelDeadlineJob(ctx, task.deadlineJobId);
      await cancelDeadlineJob(ctx, task.councilPhaseJobId);
      const act = await ownerStep(ctx, task, now, (state, open) => taskOwnerEnd(state, open, "accept"), {
        endedAt: now,
        endReason: "accepted",
        deadlineJobId: undefined,
        councilPhaseJobId: undefined,
      });
      const card = await writeResultCard(ctx, task._id, { now, checkHeadroom: true });
      // Throwing rolls the whole act back: the task stays in review with its result.
      if (!card.ok) refuse(card.code);
      await releaseTaskDocuments(ctx, task);
      return act;
    }),
});

/**
 * Take it from here: the owner closes the task with the board as it stands and no agent result.
 * Open tickets and runner jobs are cancelled; the card shows the board and the log.
 */
export const takeOver = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks") },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "takeOver", args.taskId, {}, async (now) => {
      const task = await loadTask(ctx, args.taskId);
      await cancelTaskJobs(ctx, task._id, now);
      await cancelDeadlineJob(ctx, task.deadlineJobId);
      await cancelDeadlineJob(ctx, task.councilPhaseJobId);
      const act = await ownerStep(ctx, task, now, (state, open) => taskOwnerEnd(state, open, "take_over"), {
        endedAt: now,
        endReason: "taken_over",
        deadlineJobId: undefined,
        councilPhaseJobId: undefined,
        resultProposal: undefined,
        resultPreview: undefined,
      });
      if (task.resultProposal) await ctx.db.delete("taskResults", task.resultProposal.resultId);
      await writeResultCard(ctx, task._id, { now });
      return act;
    }),
});

/**
 * Send back: one line from the owner; a `revise` ticket to the lead. The filed result is withdrawn.
 * Past the deadline it is refused (`PAST_DEADLINE`) and the result stays: the owner gives the task more time
 * first (Extend deadline works in review), so a sent-back task never runs on past its deadline and
 * the lead's work is never deleted by a task that would expire at once.
 */
export const sendBack = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks"), note: v.optional(v.string()) },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "sendBack", args.taskId, { note: args.note ?? null }, async (now) => {
      const task = await loadTask(ctx, args.taskId);
      if (task.status === "review" && now >= task.deadlineAt) refuse("PAST_DEADLINE");
      // The notes for the lead's revision: how the text the owner sent back was arranged, and what was missing.
      let presentation: Presentation | undefined;
      if (task.resultProposal) {
        const filed = await ctx.db.get("taskResults", task.resultProposal.resultId);
        if (filed) presentation = presentationNotes(presentReport(filed.content, { credited: await creditedOf(ctx, task) }));
      }
      const act = await ownerStep(ctx, task, now, (state, open) => taskOwnerRevise(state, open, "send_back", args.note), { resultProposal: undefined, resultPreview: undefined }, presentation);
      if (task.resultProposal) await ctx.db.delete("taskResults", task.resultProposal.resultId);
      return act;
    }),
});

/** Wrap up (the budget-spent row): a `revise` ticket to the lead asking for the result now. */
export const wrapUp = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks"), note: v.optional(v.string()) },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "wrapUp", args.taskId, { note: args.note ?? null }, async (now) => {
      const task = await loadTask(ctx, args.taskId);
      return await ownerStep(ctx, task, now, (state, open) => taskOwnerRevise(state, open, "wrap_up", args.note));
    }),
});

/**
 * Paste a reply (Dots): the owner's copy of a member's answer, filed as that member's turn on its own
 * open ticket, logged `via: "paste"` ("pasted by you"). The text is the message only: no grammar is
 * read, so the owner ticks the step or picks Hand to… personally. Like the room's paste, any agent member may
 * be pasted for; the member must hold a ticket. While tasks are off it is refused, as agents' turns are.
 */
export const paste = ownerMutation({
  args: { clientId: v.string(), taskId: v.id("tasks"), participant: v.string(), text: v.string() },
  returns: actResultValidator,
  handler: async (ctx, args) =>
    await ownerAct(ctx, args.clientId, "paste", args.taskId, { participant: args.participant, text: args.text }, async (now) => {
      if (!(await tasksEnabled(ctx))) refuse("TASKS_OFF");
      const task = await loadTask(ctx, args.taskId);
      if (!task.members.some((m) => m.participant === args.participant)) refuse("NOT_MEMBER");
      if (args.text.length > TASK_LIMITS.messageChars || !taskTextOk(args.text)) refuse("INVALID_TEXT");
      const ticket = (await openTicketDocs(ctx, task._id)).find((t) => t.participant === args.participant);
      if (!ticket) refuse("NO_TICKET");
      const res = await applyTaskTurn(
        ctx,
        {
          taskId: task._id,
          actor: args.participant,
          via: "paste",
          // Review R3: a council chair reached by Ping files its round-three reply as the verdict.
          input:
            task.type === "council" && task.council?.phase === 3 && task.council.chair === args.participant
              ? { task_id: task._id, ticket_id: ticket._id, result: { content: args.text }, idempotency_key: `paste:${args.clientId}` }
              : { task_id: task._id, ticket_id: ticket._id, message: args.text, idempotency_key: `paste:${args.clientId}` },
        },
        now,
      );
      if (!res.ok) pasteRefusal(res.code, res.reason);
      const after = await loadTask(ctx, task._id);
      return actOf(task._id, after);
    }),
});

/**
 * The Ping text for a member reached by Ping (Dots): the brief in plain words (core `taskPingText`),
 * for the owner to copy into its app. Read-only; no excerpts.
 */
export const pingText = ownerQuery({
  args: { taskId: v.id("tasks"), participant: v.string() },
  returns: v.union(v.null(), v.object({ text: v.string(), hasTurn: v.boolean() })),
  handler: async (ctx, args) => {
    const task = await ctx.db.get("tasks", args.taskId);
    if (!task || !task.members.some((m) => m.participant === args.participant)) return null;
    const { names } = await taskMemberContext(ctx, task);
    const { brief } = await loadTaskBrief(ctx, task, args.participant, { excerpts: false });
    return { text: taskPingText(brief, 6000, names), hasTurn: brief.your_turn !== null };
  },
});

// ---------------------------------------------------------------------------------------------
// The single writer of agent task state
// ---------------------------------------------------------------------------------------------

const turnResponseValidator = v.union(
  v.object({
    ok: v.literal(true),
    deduped: v.boolean(),
    turn: v.number(),
    budget_left: v.object({ turns: v.number(), writes: v.number(), yours: v.number() }),
    your_ticket_closed: v.boolean(),
    next: v.array(v.object({ participant: v.string(), reason: v.string() })),
    // Tasks TB3: the turn's one write.
    artifact: v.optional(v.object({ artifact_id: v.string(), version: v.number(), proposal_id: v.union(v.string(), v.null()) })),
    // Filing: how the result was arranged and what is missing.
    presentation: v.optional(presentationValidator),
  }),
  // The dry run: nothing stored, logged or counted.
  v.object({ ok: v.literal(true), deduped: v.literal(false), check: v.literal(true), presentation: presentationValidator }),
  v.object({
    ok: v.literal(false),
    status: v.number(),
    code: v.string(),
    reason: v.string(),
    retry_after_seconds: v.optional(v.number()),
  }),
);

/**
 * One agent turn: the only writer of agent task state. Runners and engines
 * (TB6) and the gateway (TB3) call this; `input` is the `task_turn` body, checked by core's schema.
 */
export const applyTurn = internalMutation({
  args: { taskId: v.id("tasks"), actor: v.string(), via: taskViaValidator, input: v.any() },
  returns: turnResponseValidator,
  handler: async (ctx, args) => await applyTaskTurn(ctx, args, Date.now()),
});

// ---------------------------------------------------------------------------------------------
// Timers (one scheduled function each; a stale one does nothing)
// ---------------------------------------------------------------------------------------------

/**
 * A ticket's stall check. Stage 1 marks it waiting and plans stage 2; stage 2 marks it
 * stalled (a Needs-you row) and logs it. Nothing happens if the ticket closed or was re-stamped.
 */
export const stallFire = internalMutation({
  args: { ticketId: v.id("taskTickets"), stage: v.union(v.literal(1), v.literal(2)), stamp: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const ticket = await ctx.db.get("taskTickets", args.ticketId);
    if (!ticket || ticket.status !== "open" || ticket.stallStamp !== args.stamp || ticket.stallStage >= args.stage) return null;
    const task = await ctx.db.get("tasks", ticket.taskId);
    if (!task || (task.status !== "running" && task.status !== "waiting_owner")) return null;
    await ctx.db.patch("taskTickets", ticket._id, { stallStage: args.stage });
    if (args.stage === 1) {
      await scheduleStall(ctx, ticket._id, ticket.participant, 2, args.stamp);
      return null;
    }
    const now = Date.now();
    const n = task.logN + 1;
    await writeTaskLog(
      ctx,
      task._id,
      [{ n, actor: ticket.participant, kind: "stall", ...(ticket.stepId !== undefined ? { stepId: ticket.stepId } : {}) }],
      now,
    );
    await ctx.db.patch("tasks", task._id, { logN: n, version: task.version + 1, updatedAt: now });
    // Review S2: `changed_since_you` reads the members' rows, so the new log number goes there too.
    await syncTaskMembers(ctx, task, { ...taskStateOf(task), logN: n });
    return null;
  },
});

/**
 * TB5's per-phase timer. There is no cron scan: start and every round transition schedule exactly
 * one callback. The phase/end-time pair makes an old callback harmless after an early close.
 */
export const councilPhaseFire = internalMutation({
  args: { taskId: v.id("tasks"), phase: v.union(v.literal(1), v.literal(2), v.literal(3)), endsAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const task = await ctx.db.get("tasks", args.taskId);
    if (!task?.council || task.council.phase !== args.phase || task.council.phaseEndsAt !== args.endsAt) return null;
    const now = Date.now();
    if (now < args.endsAt) return null;
    // Only a running round has a clock. A task waiting on the owner (the owner's round tap, or anything else) is left as it is.
    const before = taskStateOf(task);
    if (before.status !== "running") return null;
    const open = (await openTicketDocs(ctx, task._id)).map(ticketOf);
    const closed = taskCouncilClose(before, args.phase, open, now, Math.floor(Math.random() * 0x1_0000_0000), false);
    if (closed.state === before && closed.expireTickets.length === 0) return null;
    const { names } = await taskMemberContext(ctx, task);
    await writeTaskLog(ctx, task._id, closed.log, now);
    await closeTaskTickets(ctx, closed.expireTickets, "expired", now);
    await insertTaskTickets(ctx, task._id, closed.newTickets, now);
    await saveTaskState(ctx, task, closed.state, now, names, await councilJobAfter(ctx, task, closed.state));
    return null;
  },
});

/**
 * The deadline: the task expires, open tickets and queued jobs are cancelled, and the card
 * says how many steps were done. A timer for an older deadline (before an extension) does nothing.
 */
export const deadlineFire = internalMutation({
  args: { taskId: v.id("tasks"), deadlineAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const task = await ctx.db.get("tasks", args.taskId);
    if (!task || task.deadlineAt !== args.deadlineAt) return null;
    const now = Date.now();
    const open = (await openTicketDocs(ctx, task._id)).map(ticketOf);
    const res = taskExpire(taskStateOf(task), open, now);
    if (!res.ok) return null;
    const { names } = await taskMemberContext(ctx, task);
    await cancelTaskJobs(ctx, task._id, now);
    await cancelDeadlineJob(ctx, task.councilPhaseJobId);
    await applyOwnerResult(ctx, task, res, now, names, { endedAt: now, endReason: "expired", deadlineJobId: undefined, councilPhaseJobId: undefined });
    await writeResultCard(ctx, task._id, { now });
    return null;
  },
});

/**
 * Review S2: brings every active task into `taskMembers` (idempotent: it inserts only what is
 * missing and patches only what changed). Tasks that predate the table have no rows until their
 * next save; run this once when tasks are switched on. At most 3 tasks are active, so it is small.
 */
export const backfillTaskMembers = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => await backfillMembers(ctx),
});

async function backfillMembers(ctx: MutationCtx): Promise<number> {
  let n = 0;
  for (const status of TASK_ACTIVE_STATUSES) {
    const rows = await ctx.db
      .query("tasks")
      .withIndex("by_status_and_deadlineAt", (q) => q.eq("status", status))
      .take(TASK_LIMITS.runningTasksMax + 1);
    for (const task of rows) {
      await syncTaskMembers(ctx, task, taskStateOf(task));
      n += 1;
    }
  }
  return n;
}

/**
 * Writes the result card of an ended task if it has none (idempotent). The deadline, Stop, Accept
 * and the sweep call the writer directly; this is the entry for a task found without one later.
 */
export const writeCard = internalMutation({
  args: { taskId: v.id("tasks") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await writeResultCard(ctx, args.taskId, { now: Date.now() });
    return null;
  },
});

/**
 * The 30-day sweep: for a task ended 30 days ago, its tickets, runner jobs, act records,
 * refusal rows, log and filed result go. The result card (an artifact, with the folded log in its
 * last section) and the `taskMembers` rows stay. A task that has no card yet (a stopped one, or one
 * that ended before TB4 shipped) gets it written first, from the log about to go. A task is marked
 * swept only when every delete ran dry, so a big log is finished by the next day's run. Also drops
 * `taskDaily` rows from before today.
 */
export const sweepEnded = internalMutation({
  args: {},
  returns: v.object({ tasks: v.number(), rows: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const cutoff = now - SWEEP_AFTER_MS;
    const ended = await ctx.db
      .query("tasks")
      .withIndex("by_sweptAt_and_endedAt", (q) => q.eq("sweptAt", undefined).gt("endedAt", 0).lt("endedAt", cutoff))
      .take(5);
    let rows = 0;
    let visited = 0;
    for (const task of ended) {
      // One mutation writes at most 8192 documents: a task takes up to ~3000, so stop before the limit.
      if (rows >= SWEEP_ROWS_PER_RUN) break;
      visited += 1;
      let ranDry = true;
      /** Deletes up to `limit` rows from a read; a read that fills its limit is not yet dry. */
      const drop = async <T extends "taskTickets" | "runnerJobs" | "taskOwnerActs" | "taskCallerRefusals" | "taskResultChecks" | "taskResults" | "taskTurns">(
        table: T,
        found: Doc<T>[],
        limit: number,
      ) => {
        for (const r of found) {
          await ctx.db.delete(table, r._id);
          rows += 1;
        }
        if (found.length >= limit) ranDry = false;
      };
      for (const status of ["open", "used", "passed", "expired", "cancelled"] as const) {
        await drop("taskTickets", await ctx.db.query("taskTickets").withIndex("by_taskId_and_status", (q) => q.eq("taskId", task._id).eq("status", status)).take(200), 200);
      }
      for (const status of ["queued", "claimed", "done", "failed", "expired", "cancelled"] as const) {
        await drop("runnerJobs", await ctx.db.query("runnerJobs").withIndex("by_taskId_and_status", (q) => q.eq("taskId", task._id).eq("status", status)).take(200), 200);
      }
      await drop("taskOwnerActs", await ctx.db.query("taskOwnerActs").withIndex("by_taskId", (q) => q.eq("taskId", task._id)).take(200), 200);
      await drop("taskCallerRefusals", await ctx.db.query("taskCallerRefusals").withIndex("by_taskId_and_participant", (q) => q.eq("taskId", task._id)).take(50), 50);
      await drop("taskResultChecks", await ctx.db.query("taskResultChecks").withIndex("by_taskId", (q) => q.eq("taskId", task._id)).take(200), 200);
      // TB4: the card folds the log first (a stopped task and one that ended before TB4 shipped get theirs
      // here), so the rows can go. A card that cannot be written must not hold the sweep back.
      if (task.resultArtifactId === undefined && task.startedAt !== null) {
        try {
          await writeResultCard(ctx, task._id, { now });
        } catch {
          // fall through: the rows are deleted without a card rather than starving the sweep
        }
      }
      await drop("taskResults", await ctx.db.query("taskResults").withIndex("by_taskId", (q) => q.eq("taskId", task._id)).take(20), 20);
      await drop("taskTurns", await ctx.db.query("taskTurns").withIndex("by_taskId_and_n", (q) => q.eq("taskId", task._id)).take(500), 500);
      if (ranDry) await ctx.db.patch("tasks", task._id, { sweptAt: now });
    }
    const today = nyDayKey(now);
    for (const r of await ctx.db
      .query("taskDaily")
      .withIndex("by_dayKey_and_participant", (q) => q.lt("dayKey", today))
      .take(100)) {
      await ctx.db.delete("taskDaily", r._id);
      rows += 1;
    }
    return { tasks: visited, rows };
  },
});

// ---------------------------------------------------------------------------------------------
// Reads (the owner's; bounded, by index)
// ---------------------------------------------------------------------------------------------

/**
 * A council as the owner sees it (TB5). `rounds` is always three entries, phases 1 to 3: who answered and who was
 * named absent (round three has no absentees). `waitingForRound` is true while "Ask me before each round" waits on the owner's
 * tap (`tasks.continue`). `basisTurn` is the log number of the answer the owner marked as the basis, or null.
 */
const councilViewValidator = v.object({
  phase: v.union(v.literal(1), v.literal(2), v.literal(3)),
  chair: v.string(),
  phaseStartedAt: v.number(),
  phaseEndsAt: v.number(),
  askEachRound: v.boolean(),
  waitingForRound: v.boolean(),
  rounds: v.array(v.object({ phase: v.union(v.literal(1), v.literal(2), v.literal(3)), answered: v.array(v.string()), absent: v.array(v.string()) })),
  basisTurn: v.union(v.number(), v.null()),
});

function councilView(task: TaskDoc) {
  const c = task.council;
  if (c === null || task.type !== "council") return null;
  return {
    phase: c.phase,
    chair: c.chair,
    phaseStartedAt: c.phaseStartedAt,
    phaseEndsAt: c.phaseEndsAt,
    askEachRound: c.askEachRound,
    waitingForRound: task.status === "waiting_owner" && task.waitReason === "round",
    rounds: ([1, 2, 3] as const).map((phase) => ({ phase, answered: [...(c.answered[phase] ?? [])], absent: phase === 3 ? [] : [...(c.absent[phase] ?? [])] })),
    basisTurn: task.councilBasisTurn ?? null,
  };
}

const taskViewValidator = v.object({
  id: v.id("tasks"),
  roomId: v.id("rooms"),
  type: taskTypeValidator,
  status: taskStatusValidator,
  waitReason: v.union(taskWaitReasonValidator, v.null()),
  waitTitle: v.union(v.string(), v.null()),
  title: v.string(),
  goal: v.string(),
  // FINISH: the owner's finish line (empty when the owner wrote none).
  doneWhen: v.array(v.string()),
  members: v.array(v.object({ participant: v.string(), role: v.optional(v.string()) })),
  lead: v.string(),
  steps: v.array(taskStepValidator),
  budget: taskBudgetValidator,
  checkpointEvery: v.union(v.number(), v.null()),
  agentTurnsSinceOwner: v.number(),
  summary: v.string(),
  deadlineAt: v.number(),
  startedAt: v.union(v.number(), v.null()),
  createdAt: v.number(),
  updatedAt: v.number(),
  endedAt: v.union(v.number(), v.null()),
  endReason: v.union(taskEndReasonValidator, v.null()),
  cardMessageId: v.union(v.id("messages"), v.null()),
  // TB4: the result card (a `blocks` artifact) and the room row that carries it, once the task has ended.
  resultArtifactId: v.union(v.id("artifacts"), v.null()),
  resultMessageId: v.union(v.id("messages"), v.null()),
  // Changed since the owner looked: `ownerSeenAt` is when the owner last opened it (null: never), `changed` is true when the task moved after that.
  ownerSeenAt: v.union(v.number(), v.null()),
  changed: v.boolean(),
  // TB5: a council's round state for the page and the card; null for a work task. Never the label map.
  council: v.union(v.null(), councilViewValidator),
  // The filed result; `content` is served while it waits for the owner (review), so Accept sends the hash of what the owner read.
  // `credited`: the members who took a turn (`agentTurns`, read from this row), so the reader's credit dots need no other read.
  result: v.union(
    v.null(),
    v.object({
      contentHash: v.string(),
      by: v.string(),
      at: v.number(),
      content: v.union(v.string(), v.null()),
      credited: v.array(v.object({ handle: v.string(), name: v.string() })),
      // FINISH: the filer's checks of `doneWhen` (empty: none sent). Each note is the agent's own words: untrusted.
      checks: v.array(finishCheckValidator),
    }),
  ),
  version: v.number(),
});

function taskView(task: TaskDoc, names: Readonly<Record<string, string>>, resultContent: string | null) {
  const state = taskStateOf(task);
  return {
    id: task._id,
    roomId: task.roomId,
    type: task.type,
    status: task.status,
    waitReason: task.waitReason,
    waitTitle: taskWaitTitle(state, names),
    title: task.title,
    goal: task.goal,
    doneWhen: task.doneWhen ?? [],
    members: task.members,
    lead: task.lead,
    council: councilView(task),
    steps: task.steps,
    budget: task.budget,
    checkpointEvery: task.checkpointEvery,
    agentTurnsSinceOwner: task.agentTurnsSinceOwner,
    summary: task.summary,
    deadlineAt: task.deadlineAt,
    startedAt: task.startedAt,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    endedAt: task.endedAt ?? null,
    endReason: task.endReason ?? null,
    cardMessageId: task.cardMessageId ?? null,
    resultArtifactId: task.resultArtifactId ?? null,
    resultMessageId: task.resultMessageId ?? null,
    ownerSeenAt: task.ownerSeenAt ?? null,
    changed: task.updatedAt > (task.ownerSeenAt ?? 0),
    result: task.resultProposal
      ? {
          contentHash: task.resultProposal.contentHash,
          by: task.resultProposal.by,
          at: task.resultProposal.at,
          content: resultContent,
          credited: creditedFrom(task, names),
          checks: task.resultProposal.checks ?? [],
        }
      : null,
    version: task.version,
  };
}

/** The owner opened the task page: stamps `ownerSeenAt` (once per change, so a quiet task is never rewritten). */
export const markSeen = ownerMutation({
  args: { taskId: v.id("tasks") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const task = await ctx.db.get("tasks", args.taskId);
    if (task && (task.ownerSeenAt ?? 0) < task.updatedAt) await ctx.db.patch("tasks", task._id, { ownerSeenAt: Date.now() });
    return null;
  },
});

const LOG_PAGE = 60;
const THREAD_PAGE = 50;

/**
 * The task page's one query: the task, its open tickets, the newest 60 log rows (Parley's sentence
 * each; an agent's own words only as quoted `text`; `beforeN` pages back; refused rows are left out
 * and only counted) and the newest 50 thread rows (`beforeSeq` pages back).
 */
export const get = ownerQuery({
  args: { taskId: v.id("tasks"), beforeSeq: v.optional(v.number()), beforeN: v.optional(v.number()) },
  returns: v.union(
    v.null(),
    v.object({
      task: taskViewValidator,
      tickets: v.array(
        v.object({
          id: v.id("taskTickets"),
          participant: v.string(),
          reason: taskTicketReasonValidator,
          stepId: v.union(v.string(), v.null()),
          from: v.union(v.string(), v.null()),
          note: v.union(v.string(), v.null()),
          stallStage: v.number(),
          createdAt: v.number(),
          nudgedAt: v.union(v.number(), v.null()),
        }),
      ),
      logHasMore: v.boolean(),
      refusedCount: v.number(),
      log: v.array(
        v.object({
          n: v.number(),
          actor: v.string(),
          kind: v.string(),
          sentence: v.string(),
          text: v.union(v.string(), v.null()),
          to: v.union(v.string(), v.null()),
          stepId: v.union(v.string(), v.null()),
          // The thread row this turn wrote, so a hand-off links to its slip.
          messageId: v.union(v.id("messages"), v.null()),
          // TB5: a council round-one or round-two answer is sealed from the other members; `phase` is its round.
          sealed: v.boolean(),
          phase: v.union(v.literal(1), v.literal(2), v.literal(3), v.null()),
          createdAt: v.number(),
        }),
      ),
      // Each member's display name and how it is reached: "poller" with its usual gap between reads
      // (null while unknown), "ping" or "paste" (Parley sends nothing), or the participant's other mode.
      memberInfo: v.array(
        v.object({
          participant: v.string(),
          displayName: v.string(),
          mode: v.string(),
          usualGapMs: v.union(v.number(), v.null()),
        }),
      ),
      thread: v.array(
        v.object({
          id: v.id("messages"),
          seq: v.number(),
          author: v.string(),
          authorType: v.union(v.literal("human"), v.literal("agent")),
          text: v.string(),
          to: v.union(v.string(), v.null()),
          createdAt: v.number(),
          // Parley's sentence for what this turn did (hand-off, finished a step, filed the result), or null when its log row is not in the page.
          outcome: v.union(v.string(), v.null()),
        }),
      ),
      threadHasMore: v.boolean(),
      // TB4 review S2: exactly the documents Accept will share with the room (made in this task and
      // attached; empty once the task has ended). `releaseHash` is sent back with Accept; Accept is
      // refused (`RELEASE_CHANGED`) if the list changed after the owner looked.
      releaseOnAccept: v.array(
        v.object({ artifactId: v.id("artifacts"), title: v.string(), kind: allArtifactKindValidator, author: participantHandleValidator }),
      ),
      releaseHash: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const task = await ctx.db.get("tasks", args.taskId);
    if (!task) return null;
    const { names } = await taskMemberContext(ctx, task);
    const state = taskStateOf(task);
    const tickets = await openTicketDocs(ctx, task._id);
    const release = task.endReason === undefined ? await releaseListOf(ctx, task) : [];
    // Refused rows are not in the page (a flood cannot bury the real log); an unnumbered row (n 0) is
    // outside the range, and a numbered one is filtered. They are only counted, from the small
    // per-caller counters.
    const logPage = await ctx.db
      .query("taskTurns")
      .withIndex("by_taskId_and_n", (q) => {
        const base = q.eq("taskId", task._id).gt("n", 0);
        return args.beforeN !== undefined ? base.lt("n", args.beforeN) : base;
      })
      .order("desc")
      .filter((q) => q.neq(q.field("kind"), "refused"))
      .take(LOG_PAGE + 1);
    const logHasMore = logPage.length > LOG_PAGE;
    const logRows = logPage.slice(0, LOG_PAGE).reverse();
    const callers = await ctx.db
      .query("taskCallerRefusals")
      .withIndex("by_taskId_and_participant", (q) => q.eq("taskId", task._id))
      .take(TASK_LIMITS.membersMax + 1);
    const refusedCount = callers.reduce((sum, c) => sum + (c.logged ?? 0), 0);
    const threadRows = await taskThreadMessages(ctx, task._id, args.beforeSeq !== undefined ? { beforeSeq: args.beforeSeq } : {})
      .order("desc")
      .take(THREAD_PAGE + 1);
    const threadHasMore = threadRows.length > THREAD_PAGE;
    const memberInfo = [];
    for (const m of task.members) {
      const p = await ctx.db.query("participants").withIndex("by_handle", (q) => q.eq("handle", m.participant as Doc<"participants">["handle"])).unique();
      const st = (await ctx.db.query("agentState").withIndex("by_participant", (q) => q.eq("participant", m.participant as Doc<"agentState">["participant"])).take(1))[0];
      memberInfo.push({
        participant: m.participant,
        displayName: names[m.participant] ?? m.participant,
        mode: p?.mode ?? "unknown",
        usualGapMs: medianGapMs(st?.readGapsMs ?? []) ?? null,
      });
    }
    const outcomeByMessage = new Map<Id<"messages">, string>();
    for (const r of logRows) if (r.messageId !== undefined) outcomeByMessage.set(r.messageId, taskLogSentence(logEntryOf(r), state, names));
    return {
      task: taskView(
        task,
        names,
        task.status === "review" && task.resultProposal ? ((await ctx.db.get("taskResults", task.resultProposal.resultId))?.content ?? null) : null,
      ),
      tickets: tickets.map((t) => ({
        id: t._id,
        participant: t.participant,
        reason: t.reason,
        stepId: t.stepId ?? null,
        from: t.from ?? null,
        note: t.note ?? null,
        stallStage: t.stallStage,
        createdAt: t.createdAt,
        nudgedAt: t.nudgedAt ?? null,
      })),
      logHasMore,
      refusedCount,
      log: logRows.map((r) => ({
        n: r.n,
        actor: r.actor,
        kind: r.kind,
        sentence: taskLogSentence(logEntryOf(r), state, names),
        text: r.text ?? null,
        to: r.to ?? null,
        stepId: r.stepId ?? null,
        messageId: r.messageId ?? null,
        sealed: r.sealed === true,
        phase: r.detail?.phase ?? null,
        createdAt: r.createdAt,
      })),
      memberInfo,
      thread: threadRows
        .slice(0, THREAD_PAGE)
        .reverse()
        .map((m) => ({
          id: m._id,
          seq: m.seq,
          author: m.taskAuthor ?? m.author,
          authorType: m.authorType,
          text: m.text,
          to: m.toParticipant ?? null,
          createdAt: m.createdAt,
          outcome: outcomeByMessage.get(m._id) ?? null,
        })),
      threadHasMore,
      releaseOnAccept: release.map((r) => ({ artifactId: r.artifactId, title: r.title, kind: r.kind, author: r.author })),
      releaseHash: await releaseHashOf(release),
    };
  },
});

const taskListItemValidator = v.object({
  id: v.id("tasks"),
  roomId: v.id("rooms"),
  title: v.string(),
  type: taskTypeValidator,
  status: taskStatusValidator,
  waitReason: v.union(taskWaitReasonValidator, v.null()),
  members: v.array(v.object({ participant: v.string(), role: v.optional(v.string()) })),
  lead: v.string(),
  summary: v.string(),
  budget: taskBudgetValidator,
  deadlineAt: v.number(),
  updatedAt: v.number(),
  endedAt: v.union(v.number(), v.null()),
  resultArtifactId: v.union(v.id("artifacts"), v.null()),
  // The board, compact, for the Playground miniature (at most 12 steps, text clipped at 80).
  steps: v.array(v.object({ id: v.string(), text: v.string(), status: taskStepValidator.fields.status })),
  ownerSeenAt: v.union(v.number(), v.null()),
  changed: v.boolean(),
  // TW3: a council's round for the Playground row (from this row, no other read), or null for a work task.
  council: v.union(v.null(), v.object({ phase: v.union(v.literal(1), v.literal(2), v.literal(3)), waitingForRound: v.boolean() })),
});

/** Tasks, newest change first (Playground's Tasks segment): one room and status, one room, or all. */
export const list = ownerQuery({
  args: { roomId: v.optional(v.id("rooms")), status: v.optional(taskStatusValidator), limit: v.optional(v.number()) },
  returns: v.array(taskListItemValidator),
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(Math.floor(args.limit ?? 20), 1), 50);
    let rows: TaskDoc[];
    if (args.roomId !== undefined) {
      const roomId = args.roomId;
      // A room holds few tasks (swept 30 days after they end): read up to 50 and order by change.
      rows = (
        await ctx.db
          .query("tasks")
          .withIndex("by_roomId_and_status", (q) =>
            args.status !== undefined ? q.eq("roomId", roomId).eq("status", args.status) : q.eq("roomId", roomId),
          )
          .order("desc")
          .take(50)
      )
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, limit);
    } else {
      if (args.status !== undefined) {
        // By status (review N5): the status index reads every task of that status, then newest change first.
        const status = args.status;
        rows = (await ctx.db.query("tasks").withIndex("by_status_and_deadlineAt", (q) => q.eq("status", status)).order("desc").take(50))
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, limit);
      } else {
        rows = await ctx.db.query("tasks").withIndex("by_updatedAt").order("desc").take(limit);
      }
    }
    return rows.map((t) => ({
      id: t._id,
      roomId: t.roomId,
      title: t.title,
      type: t.type,
      status: t.status,
      waitReason: t.waitReason,
      members: t.members,
      lead: t.lead,
      summary: t.summary,
      budget: t.budget,
      deadlineAt: t.deadlineAt,
      updatedAt: t.updatedAt,
      endedAt: t.endedAt ?? null,
      resultArtifactId: t.resultArtifactId ?? null,
      steps: t.steps.map((st) => ({ id: st.id, text: taskOneLine(st.text, 80), status: st.status })),
      ownerSeenAt: t.ownerSeenAt ?? null,
      changed: t.updatedAt > (t.ownerSeenAt ?? 0),
      council:
        t.council !== null && t.type === "council"
          ? { phase: t.council.phase, waitingForRound: t.status === "waiting_owner" && t.waitReason === "round" }
          : null,
    }));
  },
});

export const needingRowValidator = v.object({
  taskId: v.id("tasks"),
  roomId: v.id("rooms"),
  title: v.string(),
  kind: v.union(v.literal("result"), v.literal("waiting"), v.literal("stalled")),
  status: taskStatusValidator,
  waitReason: v.union(taskWaitReasonValidator, v.null()),
  sentence: v.string(),
  participant: v.union(v.string(), v.null()),
  stepId: v.union(v.string(), v.null()),
  at: v.number(),
});
export type TaskNeedingRow = Infer<typeof needingRowValidator>;

/**
 * What tasks need from the owner, at most one row per task (S6): a result to accept, a task waiting on
 * the owner (a budget, the checkpoint, the pair cap, nobody holding the next step), or a stalled turn
 * (a ticket at stage 2; a Ping-only member's ticket is stage 2 at once). Reads at most the 3
 * active tasks and their open tickets.
 */
export async function loadTaskNeeding(ctx: Parameters<typeof taskMemberContext>[0]): Promise<TaskNeedingRow[]> {
  const out: TaskNeedingRow[] = [];
  for (const status of TASK_ACTIVE_STATUSES) {
    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_status_and_deadlineAt", (q) => q.eq("status", status))
      .take(TASK_LIMITS.runningTasksMax + 1);
    for (const task of tasks) {
      const { names } = await taskMemberContext(ctx, task);
      const state = taskStateOf(task);
      const base = { taskId: task._id, roomId: task.roomId, title: task.title, status: task.status, waitReason: task.waitReason };
      if (task.status !== "running") {
        const sentence = taskNeedsSentence(state, null, names);
        if (sentence !== null) {
          out.push({ ...base, kind: task.status === "review" ? "result" : "waiting", sentence, participant: null, stepId: null, at: task.updatedAt });
        }
        continue;
      }
      const stalled = (await openTicketDocs(ctx, task._id)).filter((t) => t.stallStage >= 2).sort((a, b) => a.createdAt - b.createdAt)[0];
      if (!stalled) continue;
      const waitingOn = stalled.stepId !== undefined ? { participant: stalled.participant, stepId: stalled.stepId } : { participant: stalled.participant };
      const sentence = taskNeedsSentence(state, waitingOn, names);
      if (sentence !== null) {
        out.push({ ...base, kind: "stalled", sentence, participant: stalled.participant, stepId: stalled.stepId ?? null, at: stalled.createdAt });
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

export const needing = ownerQuery({
  args: {},
  returns: v.array(needingRowValidator),
  handler: async (ctx) => await loadTaskNeeding(ctx),
});

/**
 * The room card's live line: read from the `tasks` doc (and, for a waiting or ended task,
 * its members' names, never the room doc), so a turn re-runs this small query and never the room feed. The card row itself changes only when the task changes state.
 */
export const card = ownerQuery({
  args: { messageId: v.id("messages") },
  returns: v.union(
    v.null(),
    v.object({
      taskId: v.id("tasks"),
      title: v.string(),
      status: taskStatusValidator,
      waitReason: v.union(taskWaitReasonValidator, v.null()),
      line: v.string(),
      done: v.number(),
      total: v.number(),
      budget: taskBudgetValidator,
      deadlineAt: v.number(),
      resultArtifactId: v.union(v.id("artifacts"), v.null()),
      // For the live card: each step's state, the member handles, who holds the move now (the owner
      // of the step in progress, else the holder of the oldest open ticket), when the result was filed,
      // and the oldest stalled ticket (stage 2).
      steps: v.array(v.object({ id: v.string(), status: taskStepValidator.fields.status })),
      members: v.array(v.string()),
      holder: v.union(v.string(), v.null()),
      resultAt: v.union(v.number(), v.null()),
      // Who filed the result (`resultProposal.by`), or null: the lead the card names in review and after Accept
      // (`holder` is only served while the task runs).
      lead: v.union(v.string(), v.null()),
      // The room card's keep of the filed result (core's `presentPreview`), or null.
      resultPreview: v.union(resultPreviewValidator, v.null()),
      stalled: v.union(v.null(), v.object({ participant: v.string(), since: v.number() })),
      // FINISH: the owner's finish line counted against the filed result's checks (counts only, never words), or null with no line.
      // Before a result (and after Send back) every item is unchecked.
      finish: v.union(v.null(), v.object({ total: v.number(), met: v.number(), unchecked: v.number() })),
      // TB5: the open round of a council (counts only, never words), or null.
      council: v.union(
        v.null(),
        v.object({
          phase: v.union(v.literal(1), v.literal(2), v.literal(3)),
          phaseEndsAt: v.number(),
          askEachRound: v.boolean(),
          waitingForRound: v.boolean(),
          answered: v.number(),
          expected: v.number(),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const task = await ctx.db
      .query("tasks")
      .withIndex("by_cardMessageId", (q) => q.eq("cardMessageId", args.messageId))
      .unique();
    if (!task) return null;
    const state = taskStateOf(task);
    // The owner's display names (review N4): a running task's line is its stored summary (written with the
    // names at every state change); a waiting or ended one reads the members, at most 10 reads.
    const names = task.status === "running" ? {} : (await taskMemberContext(ctx, task)).names;
    const counted = task.steps.filter((s) => s.status !== "skipped");
    // At most five open tickets (one per member): bounded, and only while the task is active.
    const open = (TASK_ACTIVE_STATUSES as readonly string[]).includes(task.status) ? await openTicketDocs(ctx, task._id) : [];
    const stalled = open.filter((t) => t.stallStage >= 2).sort((a, b) => a.createdAt - b.createdAt)[0];
    const doing = task.steps.find((st) => st.status === "doing" && typeof st.owner === "string" && st.owner !== "owner");
    const holder = task.status === "running" ? (doing?.owner ?? [...open].sort((a, b) => a.createdAt - b.createdAt)[0]?.participant ?? null) : null;
    return {
      taskId: task._id,
      title: task.title,
      status: task.status,
      waitReason: task.waitReason,
      line: task.status === "running" ? task.summary : taskLiveLine(state, names),
      done: counted.filter((s) => s.status === "done").length,
      total: counted.length,
      budget: task.budget,
      deadlineAt: task.deadlineAt,
      resultArtifactId: task.resultArtifactId ?? null,
      steps: task.steps.map((st) => ({ id: st.id, status: st.status })),
      members: task.members.map((m) => m.participant),
      holder,
      resultAt: task.resultProposal?.at ?? null,
      lead: task.resultProposal?.by ?? null,
      // Only beside a filed result: a path that withdraws the result can never leave its preview showing.
      resultPreview: task.resultProposal !== undefined ? (task.resultPreview ?? null) : null,
      stalled: stalled ? { participant: stalled.participant, since: stalled.createdAt } : null,
      finish: taskFinishCount(task.doneWhen, task.resultProposal?.checks),
      council:
        task.council !== null && task.type === "council"
          ? {
              phase: task.council.phase,
              phaseEndsAt: task.council.phaseEndsAt,
              askEachRound: task.council.askEachRound,
              waitingForRound: task.status === "waiting_owner" && task.waitReason === "round",
              answered: task.council.answered[task.council.phase]?.length ?? 0,
              expected: taskCouncilExpected(state, task.council.phase).length,
            }
          : null,
    };
  },
});
