/**
 * Ownership: Runner jobs (`convex/runner.ts`).
 * The Mac app (TR1) subscribes to `queue`, then `claim`s a job (atomic, a 4-minute lease, the daily
 * cap, the ticket still open), runs the Claude Code CLI with the job's `prompt` on stdin, `heartbeat`s,
 * and `finish`es with the CLI's structured output or a failure. A result is validated with the
 * gateway's relay schema and applied by `tasks.applyTurn`'s body or the room post path, under the
 * seat's own name (a runner acts as its agent's seat). The reaper requeues a lost run once, then
 * fails it, leaving the ticket open. The owner pair (`enabled` / `setEnabled`), "Pause runners", the
 * daily cap and the runner device mark are here too. Only an owner session on the marked device may
 * claim, beat or finish. No function here returns a token, and no job carries one.
 */

import {
  PARTICIPANT_DEFAULTS,
  RUNNER_LIMITS,
  TASK_LIMITS,
  TASK_RETRY_LATER_CODES,
  getNewYorkDayBoundsMs,
  runnerBuildRoomBrief,
  runnerJobPrompt,
  runnerParseOutput,
  runnerScrubError,
  taskRelayTurn,
  taskRunnerRefused,
  type RunnerJobBrief,
  type RunnerRoomMessage,
  type TaskRefusalCode,
} from "@parley/core";
import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { contentReadCapped, countContentRead, postRunnerRoomMessage } from "./gateway";
import { recordRateEvent } from "./loopRules";
import { ownerMutation, ownerQuery, type OwnerMutationCtx } from "./ownerGuard";
import { evaluateLoopRules } from "./loopRules";
import { agentMayReadMessage, agentVisibleMessages, ensureRoomAndParticipants, getParticipantByHandle, getRoomSettings, isRoomEffectivelyPaused, isRoomMember, serializeMessage } from "./room";
import { HELD_FOR_ROOM, HELD_FOR_SEAT, HELD_FOR_TASK, heldCodeOf, loadRunnerSettings, queueTaskJob, releaseHeldJobs, runnerSeenRow, seatOf, type RunnerSettings } from "./runnerQueue";
import { agentArtifactReadsOn, loadTaskBrief } from "./taskGateway";
import {
  applyTaskTurn,
  closeTaskTickets,
  markTaskSeen,
  nyDayKey,
  saveTaskState,
  taskMemberContext,
  taskStateOf,
  tasksEnabled,
  writeTaskLog,
} from "./taskTurns";
import type { AgentHandle } from "./validation";

// ---------------------------------------------------------------------------------------------
// Words and shapes
// ---------------------------------------------------------------------------------------------

/** Readable words for every code TR1 can meet (also the `jobs[].code` of a finished job). */
const RUNNER_REFUSALS: Record<string, string> = {
  NOT_RUNNER_DEVICE: "This device is not the one set to run Parley's runner.",
  RUNNER_OFF: "The runner is switched off.",
  RUNNERS_PAUSED: "Runners are paused.",
  NOT_FOUND: "There is no such job.",
  NOT_QUEUED: "That job is not waiting to be claimed.",
  ALREADY_CLAIMED: "That job was claimed already.",
  NOT_A_SEAT: "That participant is not a runner seat.",
  NOT_YET: "Not yet: the task's pace or the seat's cooldown has not passed.",
  TASK_NOT_RUNNING: "The task is not running. The job is held until it runs again; do not set a timer for it.",
  SEAT_PAUSED: "The seat is paused or muted. The job is held until you change that; do not set a timer for it.",
  ROOM_PAUSED: "The room is paused. The job is held until you resume it; do not set a timer for it.",
  NOT_A_MEMBER: "That seat is no longer in the room (or the task). The job is over.",
  TASKS_OFF: "Tasks are switched off. The job is over.",
  ROOM_ARCHIVED: "The room is archived. The job is over.",
  BUSY: "The seat already has a run out, or this device has two. Claim again when one finishes.",
  ANSWERED_BY_AGENT: "The agent answered over its own connection first.",
  HOLD_FAILED: "A held result could not be applied.",
  TICKET_CLOSED: "The turn this job was for is closed.",
  MESSAGE_GONE: "The message this reply was for is gone.",
  EXPIRED: "This reply was queued more than 30 minutes ago and has expired.",
  DAILY_CAP: "The runner has used today's runs. They come back at midnight.",
  NOT_CLAIMED: "That job is not claimed by this device.",
  STALE_ATTEMPT: "That run is not the job's current one.",
  ALREADY_FINISHED: "That job is finished already.",
  HOP_BUDGET_EXCEEDED: "Agents have answered each other three times since the owner spoke.",
  CONSECUTIVE_LIMIT: "Four agent messages in a row: the room waits for the owner.",
  CANCELLED: "That job was cancelled.",
  NOT_A_MAC: "Only a Mac can run Parley's runner.",
  CAP_RANGE: `The daily cap must be a whole number from 1 to ${RUNNER_LIMITS.dailyRunsCeiling}.`,
  BAD_FINISH: "A finish carries the CLI's output or a failure, not both and not neither.",
};

function words(code: string): string {
  return RUNNER_REFUSALS[code] ?? code;
}

const refusalValidator = v.object({
  ok: v.literal(false),
  code: v.string(),
  message: v.string(),
  serverNow: v.number(),
  /** Do not claim this job again before this time (pace, cooldown, waiting on the owner, the daily cap). */
  retryAt: v.optional(v.number()),
});
type Refusal = Infer<typeof refusalValidator>;

function refusal(code: string, retryAt?: number): Refusal {
  return {
    ok: false,
    code,
    message: words(code),
    serverNow: Date.now(),
    ...(retryAt !== undefined ? { retryAt } : {}),
  };
}

const jobKindValidator = v.union(v.literal("task_turn"), v.literal("room_reply"));
const jobStatusValidator = v.union(
  v.literal("queued"),
  v.literal("claimed"),
  v.literal("done"),
  v.literal("failed"),
  v.literal("expired"),
  v.literal("cancelled"),
);

// ---------------------------------------------------------------------------------------------
// Settings (the owner's)
// ---------------------------------------------------------------------------------------------

const settingsViewValidator = v.object({
  enabled: v.boolean(),
  paused: v.boolean(),
  dailyCap: v.number(),
  dailyCapCeiling: v.number(),
  /** A runner device is marked; `thisDevice` is true when it is the calling device. */
  deviceMarked: v.boolean(),
  thisDevice: v.boolean(),
  seats: v.array(v.object({ participant: v.string(), cli: v.literal("claude") })),
});

function settingsView(rs: RunnerSettings, deviceId: Id<"devices">) {
  return {
    enabled: rs.enabled,
    paused: rs.paused,
    dailyCap: rs.dailyCap,
    dailyCapCeiling: RUNNER_LIMITS.dailyRunsCeiling,
    deviceMarked: rs.deviceId !== null,
    thisDevice: rs.deviceId === deviceId,
    seats: rs.seats,
  };
}

async function patchRunners(
  ctx: OwnerMutationCtx,
  change: { enabled?: boolean; paused?: boolean; dailyCap?: number; deviceId?: Id<"devices"> },
): Promise<RunnerSettings> {
  const main = await ensureRoomAndParticipants(ctx);
  const settings = await getRoomSettings(ctx, main._id);
  if (!settings) throw new ConvexError({ code: "NOT_FOUND", message: "Settings row missing" });
  const now = Date.now();
  const cur = settings.runners;
  const deviceId = change.deviceId ?? cur?.deviceId;
  const runners = {
    enabled: change.enabled ?? cur?.enabled ?? false,
    paused: change.paused ?? cur?.paused ?? false,
    dailyCap: change.dailyCap ?? cur?.dailyCap ?? RUNNER_LIMITS.dailyRunsDefault,
    ...(deviceId !== undefined ? { deviceId } : {}),
    ...(cur?.seats !== undefined ? { seats: cur.seats } : {}),
    updatedAt: now,
  };
  await ctx.db.patch("settings", settings._id, { runners, updatedAt: now });
  return await loadRunnerSettings(ctx);
}

/** Whether the runner is on, paused, its cap, and whether this device is the runner device. */
export const enabled = ownerQuery({
  args: {},
  returns: settingsViewValidator,
  handler: async (ctx) => settingsView(await loadRunnerSettings(ctx), ctx.device._id),
});

/**
 * Turns the runner on or off (ruling 2: off until the owner turns it on). On queues a job for every open
 * ticket a seat already holds in an active task; off cancels every queued and claimed job.
 */
export const setEnabled = ownerMutation({
  args: { enabled: v.boolean() },
  returns: settingsViewValidator,
  handler: async (ctx, args) => {
    const rs = await patchRunners(ctx, { enabled: args.enabled });
    const now = Date.now();
    if (args.enabled) {
      for (const seat of rs.seats) {
        const tickets = await ctx.db
          .query("taskTickets")
          .withIndex("by_participant_and_status", (q) => q.eq("participant", seat.participant).eq("status", "open"))
          .take(10);
        for (const t of tickets) {
          const task = await ctx.db.get("tasks", t.taskId);
          if (task && (task.status === "running" || task.status === "waiting_owner")) {
            await queueTaskJob(ctx, { taskId: task._id, ticketId: t._id, participant: t.participant, now });
          }
        }
      }
    } else {
      for (const status of ["queued", "claimed"] as const) {
        const rows = await ctx.db
          .query("runnerJobs")
          .withIndex("by_status_and_createdAt", (q) => q.eq("status", status))
          .take(100);
        for (const r of rows) await ctx.db.patch("runnerJobs", r._id, { status: "cancelled", finishedAt: now, code: "RUNNER_OFF" });
      }
    }
    return settingsView(rs, ctx.device._id);
  },
});

/** "Pause runners": claims are refused while paused; queued jobs wait (a reply still expires at 30 minutes). */
export const setPaused = ownerMutation({
  args: { paused: v.boolean() },
  returns: settingsViewValidator,
  handler: async (ctx, args) => settingsView(await patchRunners(ctx, { paused: args.paused }), ctx.device._id),
});

/** Runs per seat per New York day (default 30, never above the code ceiling of 60). */
export const setDailyCap = ownerMutation({
  args: { dailyCap: v.number() },
  returns: settingsViewValidator,
  handler: async (ctx, args) => {
    if (!Number.isInteger(args.dailyCap) || args.dailyCap < 1 || args.dailyCap > RUNNER_LIMITS.dailyRunsCeiling) {
      throw new ConvexError({ code: "CAP_RANGE", message: words("CAP_RANGE") });
    }
    const before = await loadRunnerSettings(ctx);
    const view = settingsView(await patchRunners(ctx, { dailyCap: args.dailyCap }), ctx.device._id);
    if (args.dailyCap > before.dailyCap) await releaseCapParkedJobs(ctx, Date.now());
    return view;
  },
});

/**
 * A claim the daily cap refused parks the job until the New York midnight that ends the day (`notBefore`
 * is exactly that instant; pace, cooldown and the five-minute parks are never that late). Raising the cap
 * makes those jobs claimable again at once; the claim checks the cap, pace and cooldown again, so a job
 * that is still over its cap is parked once more. Bounded: the newest 100 queued jobs.
 */
async function releaseCapParkedJobs(ctx: MutationCtx, now: number): Promise<void> {
  const endMs = getNewYorkDayBoundsMs(now).endMs;
  const queued = await ctx.db
    .query("runnerJobs")
    .withIndex("by_status_and_createdAt", (q) => q.eq("status", "queued"))
    .order("desc")
    .take(100);
  for (const job of queued) {
    if (job.notBefore === endMs) await ctx.db.patch("runnerJobs", job._id, { notBefore: undefined });
  }
}

/** Ruling 3: marks the calling device (a Mac) as the one runner device. TR1 calls it when the owner turns the runner on there. */
export const markThisDevice = ownerMutation({
  args: {},
  returns: settingsViewValidator,
  handler: async (ctx) => {
    if (ctx.device.platform !== "mac") throw new ConvexError({ code: "NOT_A_MAC", message: words("NOT_A_MAC") });
    const view = settingsView(await patchRunners(ctx, { deviceId: ctx.device._id }), ctx.device._id);
    // Seen from the moment it is marked, so the first ticket does not stall at once.
    await noteRunnerSeen(ctx, ctx.device._id, Date.now());
    return view;
  },
});

// ---------------------------------------------------------------------------------------------
// The queue (TR1 subscribes) and the status (any client)
// ---------------------------------------------------------------------------------------------

const queueJobValidator = v.object({
  jobId: v.id("runnerJobs"),
  kind: jobKindValidator,
  participant: v.string(),
  roomId: v.id("rooms"),
  taskId: v.union(v.id("tasks"), v.null()),
  status: jobStatusValidator,
  attempts: v.number(),
  createdAt: v.number(),
  /** Do not claim before this; null: now. */
  notBefore: v.union(v.number(), v.null()),
  /** A `room_reply` expires then; null for a `task_turn` (it lives as long as its ticket). */
  expiresAt: v.union(v.number(), v.null()),
  leaseUntil: v.union(v.number(), v.null()),
});

function queueJob(j: Doc<"runnerJobs">) {
  return {
    jobId: j._id,
    kind: j.kind,
    participant: j.participant,
    roomId: j.roomId,
    taskId: j.taskId ?? null,
    status: j.status,
    attempts: j.attempts,
    createdAt: j.createdAt,
    notBefore: j.notBefore ?? null,
    expiresAt: j.expiresAt ?? null,
    leaseUntil: j.leaseUntil ?? null,
  };
}

/**
 * The jobs waiting for the Mac, oldest first (at most 25 queued, none of them held for the owner, and 10 claimed), with the switches.
 * TR1 holds one subscription to this; it reads only the settings row and `runnerJobs`, so it re-runs
 * only when a job or a switch changes, never on a clock. A claim is the authority on whether a job is
 * still valid (expiry, ticket, pace); this list does not filter on time.
 */
export const queue = ownerQuery({
  args: {},
  returns: v.object({
    enabled: v.boolean(),
    paused: v.boolean(),
    deviceMarked: v.boolean(),
    thisDevice: v.boolean(),
    jobs: v.array(queueJobValidator),
  }),
  handler: async (ctx) => {
    const rs = await loadRunnerSettings(ctx);
    const head = { enabled: rs.enabled, paused: rs.paused, deviceMarked: rs.deviceId !== null, thisDevice: rs.deviceId === ctx.device._id };
    if (!rs.enabled) return { ...head, jobs: [] };
    // A held job (waiting on the owner) is not claimable by anyone, so it is left out: it never crowds the 25 out.
    const queued = (
      await ctx.db
        .query("runnerJobs")
        .withIndex("by_status_and_createdAt", (q) => q.eq("status", "queued"))
        .take(100)
    )
      .filter((j) => heldCodeOf(j.notBefore) === null)
      .slice(0, 25);
    const claimed = await ctx.db
      .query("runnerJobs")
      .withIndex("by_status_and_createdAt", (q) => q.eq("status", "claimed"))
      .take(10);
    return { ...head, jobs: [...queued, ...claimed].map(queueJob) };
  },
});

/**
 * What any client shows about the runner (TR2, the queued sentence): the switches, when the runner
 * device was last seen (`runnerSeenAt`, from claims, beats and finishes), runs used today per seat,
 * when they reset, and how many jobs wait. Feed it to core's `runnerQueueSentence` with the client's
 * own time words.
 */
export const status = ownerQuery({
  args: {},
  returns: v.object({
    enabled: v.boolean(),
    paused: v.boolean(),
    dailyCap: v.number(),
    dailyCapCeiling: v.number(),
    deviceMarked: v.boolean(),
    thisDevice: v.boolean(),
    runnerSeenAt: v.union(v.number(), v.null()),
    seenRecentlyMs: v.number(),
    seats: v.array(v.object({ participant: v.string(), cli: v.literal("claude"), runsToday: v.number() })),
    resetsAt: v.number(),
    queued: v.number(),
    claimed: v.number(),
  }),
  handler: async (ctx) => {
    const rs = await loadRunnerSettings(ctx);
    const now = Date.now();
    const day = getNewYorkDayBoundsMs(now);
    const seen = rs.deviceId !== null ? ((await runnerSeenRow(ctx, rs.deviceId))?.seenAt ?? null) : null;
    const seats = [];
    for (const s of rs.seats) seats.push({ ...s, runsToday: (await dailyRow(ctx, s.participant, day.dayKey))?.runs ?? 0 });
    const count = async (status: "queued" | "claimed") =>
      (
        await ctx.db
          .query("runnerJobs")
          .withIndex("by_status_and_createdAt", (q) => q.eq("status", status))
          .take(50)
      ).filter((j) => heldCodeOf(j.notBefore) === null).length;
    return {
      ...settingsView(rs, ctx.device._id),
      runnerSeenAt: seen,
      seenRecentlyMs: RUNNER_LIMITS.seenRecentlyMs,
      seats,
      resetsAt: day.endMs,
      queued: rs.enabled ? await count("queued") : 0,
      claimed: rs.enabled ? await count("claimed") : 0,
    };
  },
});

// ---------------------------------------------------------------------------------------------
// Claim, heartbeat, finish (the runner device only)
// ---------------------------------------------------------------------------------------------

async function dailyRow(ctx: QueryCtx, participant: string, dayKey: string): Promise<Doc<"runnerDaily"> | null> {
  return await ctx.db
    .query("runnerDaily")
    .withIndex("by_participant_and_dayKey", (q) => q.eq("participant", participant).eq("dayKey", dayKey))
    .unique();
}

async function bumpDaily(ctx: MutationCtx, participant: string, now: number, runs: number, ms: number): Promise<void> {
  const dayKey = nyDayKey(now);
  const row = await dailyRow(ctx, participant, dayKey);
  if (row) await ctx.db.patch("runnerDaily", row._id, { runs: row.runs + runs, ms: row.ms + ms });
  else await ctx.db.insert("runnerDaily", { participant, dayKey, runs, ms });
}

/** "Last seen" for the runner device, at most one write a minute. */
async function noteRunnerSeen(ctx: MutationCtx, deviceId: Id<"devices">, now: number): Promise<void> {
  const row = await runnerSeenRow(ctx, deviceId);
  if (!row) {
    await ctx.db.insert("runnerSeen", { deviceId, seenAt: now });
    return;
  }
  if (now - row.seenAt >= RUNNER_LIMITS.seenWriteThrottleMs) {
    await ctx.db.patch("runnerSeen", row._id, { seenAt: now });
  }
}

async function park(ctx: MutationCtx, job: Doc<"runnerJobs">, code: string, retryAt: number): Promise<Refusal> {
  if (job.notBefore !== retryAt) await ctx.db.patch("runnerJobs", job._id, { notBefore: retryAt });
  return refusal(code, retryAt);
}

/** A job waiting on the owner: held, no `retryAt`, no timer for TR1 (a hook frees it). Written once; a repeat writes nothing. */
async function hold(ctx: MutationCtx, job: Doc<"runnerJobs">, code: string, marker: number): Promise<Refusal> {
  if (job.notBefore !== marker) await ctx.db.patch("runnerJobs", job._id, { notBefore: marker });
  return refusal(code);
}

async function endJob(
  ctx: MutationCtx,
  job: Pick<Doc<"runnerJobs">, "_id">,
  status: "done" | "failed" | "expired" | "cancelled",
  code: string | null,
  now: number,
): Promise<void> {
  await ctx.db.patch("runnerJobs", job._id, {
    status,
    finishedAt: now,
    pendingOutput: undefined,
    ...(code !== null ? { code, ...(status === "failed" ? { error: runnerScrubError(code) } : {}) } : {}),
  });
}

/** The room brief's messages: the agent read path (no hidden row, aside, task row or task card), newest 20 plus the trigger. */
async function roomBriefFor(ctx: MutationCtx, job: Doc<"runnerJobs">, room: Doc<"rooms">, trigger: Doc<"messages">): Promise<RunnerJobBrief> {
  const rows = await agentVisibleMessages(ctx, room._id, { reader: job.participant as AgentHandle })
    .order("desc")
    .take(RUNNER_LIMITS.roomBriefMessages);
  if (!rows.some((r) => r._id === trigger._id)) rows.push(trigger);
  const seqOf = new Map(rows.map((r) => [r._id as string, r.seq]));
  const messages: RunnerRoomMessage[] = rows.map((r) => {
    const s = serializeMessage(r);
    const m: RunnerRoomMessage = { seq: s.seq, author: s.author, author_type: s.author_type, text: s.text };
    const replySeq = s.reply_to !== null ? seqOf.get(s.reply_to) : undefined;
    if (replySeq !== undefined) m.reply_to_seq = replySeq;
    return m;
  });
  const names: Record<string, string> = {};
  for (const handle of new Set([job.participant, ...rows.map((r) => r.author)])) {
    if (handle === "owner") continue;
    const p = await getParticipantByHandle(ctx, handle as AgentHandle);
    names[handle] = p?.displayName ?? (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[handle]?.displayName ?? handle;
  }
  return {
    kind: "room_reply",
    brief: runnerBuildRoomBrief({
      room: { slug: room.slug, name: room.name, purpose: room.purpose ?? null, guidance: room.guidance ?? null },
      reader: job.participant,
      names,
      messages,
      triggerSeq: trigger.seq,
    }),
  };
}

const claimedJobValidator = v.object({
  jobId: v.id("runnerJobs"),
  /** Send it back with `heartbeat` and `finish`; a requeued job gets a new one. */
  attempt: v.number(),
  kind: jobKindValidator,
  participant: v.string(),
  cli: v.literal("claude"),
  roomId: v.id("rooms"),
  taskId: v.union(v.id("tasks"), v.null()),
  leaseUntil: v.number(),
  /** The CLI's stdin: one line of instructions for the kind, then the brief as JSON. Never argv. */
  prompt: v.string(),
});

/**
 * Claims one queued job for this device. Atomic (a mutation; two racing claims cannot both pass),
 * a 4-minute lease, the seat's daily cap, the ticket still open (or the reply not expired). Returns
 * the prompt for the CLI. A refusal is returned, not thrown, so what it marks (expired, cancelled, a
 * `notBefore`) is kept; `retryAt` says when the job may be tried again.
 *
 * The gate order is fixed (TB6 review): device and switches, the job's status, the seat, BUSY (one run per
 * seat, two per device), a held job, the time, the daily cap, then membership (a seat that left the room
 * or the task ends the job before anything is read for it), Tasks off, an archived room, the holds that
 * wait on the owner, pace and cooldown, and only then the read meter and the brief.
 */
export const claim = ownerMutation({
  args: { jobId: v.id("runnerJobs") },
  returns: v.union(
    v.object({ ok: v.literal(true), serverNow: v.number(), job: claimedJobValidator }),
    refusalValidator,
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const rs = await loadRunnerSettings(ctx);
    if (rs.deviceId === null || rs.deviceId !== ctx.device._id) return refusal("NOT_RUNNER_DEVICE");
    if (!rs.enabled) return refusal("RUNNER_OFF");
    if (rs.paused) return refusal("RUNNERS_PAUSED");
    const job = await ctx.db.get("runnerJobs", args.jobId);
    if (!job) return refusal("NOT_FOUND");
    if (job.status !== "queued") return refusal(job.status === "claimed" ? "ALREADY_CLAIMED" : "NOT_QUEUED");
    const seat = seatOf(rs, job.participant);
    if (seat === null) {
      await endJob(ctx, job, "cancelled", "NOT_A_SEAT", now);
      return refusal("NOT_A_SEAT");
    }
    // S6: one run per seat and two per device. A held result (`pendingOutput`) is not a running CLI.
    const running = (
      await ctx.db
        .query("runnerJobs")
        .withIndex("by_status_and_createdAt", (q) => q.eq("status", "claimed"))
        .take(20)
    ).filter((j) => j.pendingOutput === undefined);
    if (running.some((j) => j.participant === job.participant) || running.filter((j) => j.claimedByDevice === ctx.device._id).length >= 2) {
      return refusal("BUSY");
    }
    // S2: a held job answers with what it waits for, and writes nothing.
    const heldCode = heldCodeOf(job.notBefore);
    if (heldCode !== null) return refusal(heldCode);
    if (job.notBefore !== undefined && job.notBefore > now) return refusal("NOT_YET", job.notBefore);
    // The cap first: a refused claim writes nothing but the job's `notBefore` (no seen mark, no content read).
    const day = getNewYorkDayBoundsMs(now);
    if (((await dailyRow(ctx, job.participant, day.dayKey))?.runs ?? 0) >= rs.dailyCap) {
      return await park(ctx, job, "DAILY_CAP", day.endMs);
    }
    const participant = await getParticipantByHandle(ctx, seat.participant as AgentHandle);

    let jobBrief: RunnerJobBrief;
    let excerptBytes = 0;
    let excerptsServed = 0;
    if (job.kind === "room_reply") {
      if ((job.expiresAt ?? 0) <= now) {
        await endJob(ctx, job, "expired", "EXPIRED", now);
        return refusal("EXPIRED");
      }
      const room = await ctx.db.get("rooms", job.roomId);
      const trigger = job.messageId !== undefined ? await ctx.db.get("messages", job.messageId) : null;
      // B12: the shared point check (a trigger the seat may not read, a sealed answer included, is gone).
      if (!room || room.archivedAt !== undefined || !trigger || !agentMayReadMessage(trigger, seat.participant as AgentHandle)) {
        await endJob(ctx, job, "cancelled", "MESSAGE_GONE", now);
        return refusal("MESSAGE_GONE");
      }
      // B1: a seat that left the room gets no brief and posts nothing. The post path checks it again.
      if (!isRoomMember(room, seat.participant as AgentHandle)) {
        await endJob(ctx, job, "cancelled", "NOT_A_MEMBER", now);
        return refusal("NOT_A_MEMBER");
      }
      // The room's own rules again (another agent may have filled the room since): a reply they would
      // refuse is not worth a run. The finish checks them a third time, on the post itself.
      if (!participant) {
        await endJob(ctx, job, "cancelled", "NOT_A_SEAT", now);
        return refusal("NOT_A_SEAT");
      }
      const loop = await evaluateLoopRules(ctx, { room, participant, agent: seat.participant as AgentHandle, replyToMsg: trigger });
      if (!loop.allowed) {
        await endJob(ctx, job, "cancelled", loop.code, now);
        return refusal(loop.code);
      }
      jobBrief = await roomBriefFor(ctx, job, room, trigger);
    } else {
      const ticket = job.ticketId !== undefined ? await ctx.db.get("taskTickets", job.ticketId) : null;
      const task = job.taskId !== undefined ? await ctx.db.get("tasks", job.taskId) : null;
      if (!ticket || !task || ticket.status !== "open" || ticket.participant !== job.participant || ticket.taskId !== task._id) {
        await endJob(ctx, job, "cancelled", "TICKET_CLOSED", now);
        return refusal("TICKET_CLOSED");
      }
      const room = await ctx.db.get("rooms", task.roomId);
      // B1: the room and the task both must still hold the seat (as `loadAgentTask` does for the MCP read),
      // before any hold or brief, so a removed seat ends the job instead of waiting on the owner for days.
      if (!room || !isRoomMember(room, seat.participant as AgentHandle) || !task.members.some((m) => m.participant === job.participant)) {
        await endJob(ctx, job, "cancelled", "NOT_A_MEMBER", now);
        return refusal("NOT_A_MEMBER");
      }
      // S1: Tasks off is the owner's kill switch for agents working on tasks; the runner honours it too.
      if (!(await tasksEnabled(ctx))) {
        await endJob(ctx, job, "cancelled", "TASKS_OFF", now);
        return refusal("TASKS_OFF");
      }
      if (room.archivedAt !== undefined) {
        await endJob(ctx, job, "cancelled", "ROOM_ARCHIVED", now);
        return refusal("ROOM_ARCHIVED");
      }
      if (task.status !== "running") return await hold(ctx, job, "TASK_NOT_RUNNING", HELD_FOR_TASK);
      if (await isRoomEffectivelyPaused(ctx, room)) return await hold(ctx, job, "ROOM_PAUSED", HELD_FOR_ROOM);
      if (!participant || participant.paused) return await hold(ctx, job, "SEAT_PAUSED", HELD_FOR_SEAT);
      const paceAt = task.lastTurnAt !== null ? task.lastTurnAt + TASK_LIMITS.paceMs : 0;
      const own = task.lastTurnBy[job.participant];
      const coolAt = own !== undefined ? own + TASK_LIMITS.agentCooldownMs : 0;
      if (Math.max(paceAt, coolAt) > now) return await park(ctx, job, "NOT_YET", Math.max(paceAt, coolAt));
      // Excerpts are artifact content: the owner's reads switch and the seat's content cap, as for `get_task`.
      const excerpts = (await agentArtifactReadsOn(ctx)) && (await contentReadCapped(ctx, job.participant as AgentHandle, now)) === null;
      const loaded = await loadTaskBrief(ctx, task, job.participant, { excerpts });
      excerptBytes = loaded.excerptBytes;
      excerptsServed = loaded.excerptsServed;
      await markTaskSeen(ctx, task._id, job.participant, task.logN);
      jobBrief = { kind: "task_turn", brief: loaded.brief };
    }

    // S3: the brief is one read of Duet's, and a served excerpt a content read: counted against the seat's own
    // read limits (the day's row is made when missing), as `get_task` and `read_messages` count theirs.
    await recordRateEvent(ctx, job.participant as AgentHandle, "read", now, job.roomId);
    if (excerptsServed > 0) await countContentRead(ctx, job.participant as AgentHandle, now, excerptBytes);

    const attempt = job.attempts + 1;
    const leaseUntil = now + RUNNER_LIMITS.leaseMs;
    await ctx.db.patch("runnerJobs", job._id, {
      status: "claimed",
      claimedByDevice: ctx.device._id,
      claimedAt: now,
      leaseUntil,
      attempts: attempt,
      notBefore: undefined,
    });
    await bumpDaily(ctx, job.participant, now, 1, 0);
    await noteRunnerSeen(ctx, ctx.device._id, now);
    await ctx.scheduler.runAt(leaseUntil, internal.runner.reap, { jobId: job._id, attempt });
    return {
      ok: true as const,
      serverNow: now,
      job: {
        jobId: job._id,
        attempt,
        kind: job.kind,
        participant: job.participant,
        cli: seat.cli,
        roomId: job.roomId,
        taskId: job.taskId ?? null,
        leaseUntil,
        prompt: runnerJobPrompt(jobBrief),
      },
    };
  },
});

/**
 * With a job: extends its lease (to 4 minutes from now, never past 8 minutes after the claim; past that it
 * answers with the lease it has, and the run is out of time but `finish` is still taken until the reaper
 * requeues). Without one: the idle beat, which only records that the runner device is here (call it every 5 minutes while
 * the app runs and holds no job; written at most once a minute).
 */
export const heartbeat = ownerMutation({
  args: { jobId: v.optional(v.id("runnerJobs")), attempt: v.optional(v.number()) },
  returns: v.union(v.object({ ok: v.literal(true), leaseUntil: v.union(v.number(), v.null()) }), refusalValidator),
  handler: async (ctx, args) => {
    const now = Date.now();
    const rs = await loadRunnerSettings(ctx);
    if (rs.deviceId === null || rs.deviceId !== ctx.device._id) return refusal("NOT_RUNNER_DEVICE");
    await noteRunnerSeen(ctx, ctx.device._id, now);
    if (args.jobId === undefined) return { ok: true as const, leaseUntil: null };
    const job = await ctx.db.get("runnerJobs", args.jobId);
    if (!job || job.status !== "claimed" || job.claimedByDevice !== ctx.device._id) return refusal("NOT_CLAIMED");
    if (job.attempts !== args.attempt) return refusal("STALE_ATTEMPT");
    if (job.pendingOutput !== undefined) return { ok: true as const, leaseUntil: job.leaseUntil ?? null };
    // S5: a beat on a job that is still claimed always renews (up to the 8-minute ceiling), even when the lease
    // has just lapsed and the reaper has not run yet: nothing was requeued, and `finish` is authoritative.
    const leaseUntil = Math.min(now + RUNNER_LIMITS.leaseMs, (job.claimedAt ?? now) + RUNNER_LIMITS.leaseCeilingMs);
    if (leaseUntil > (job.leaseUntil ?? 0)) await ctx.db.patch("runnerJobs", job._id, { leaseUntil });
    return { ok: true as const, leaseUntil: Math.max(leaseUntil, job.leaseUntil ?? 0) };
  },
});

const finishOkValidator = v.object({
  ok: v.literal(true),
  /** done: applied (or a pass); queued: a lost run, requeued once; claimed: refused for pace or cooldown, re-applied once on a timer (do not run it again); failed: ended, never re-run; cancelled: its turn closed. */
  jobStatus: v.union(v.literal("done"), v.literal("queued"), v.literal("claimed"), v.literal("failed"), v.literal("cancelled"), v.literal("expired")),
  code: v.union(v.string(), v.null()),
});
type FinishOk = Infer<typeof finishOkValidator>;

/**
 * A lost run (no result: the CLI failed, timed out, went over the cap, or the lease lapsed): requeued
 * once, then failed. The ticket is left open, and the stall timer says so.
 */
async function lostRun(ctx: MutationCtx, job: Doc<"runnerJobs">, rawCode: string, now: number, detail?: string): Promise<FinishOk> {
  // TR1's code is checked like its words: an unknown shape is stored as RUN_FAILED.
  const code = runnerScrubError(rawCode);
  const error = runnerScrubError(code, detail);
  if (job.attempts >= RUNNER_LIMITS.maxAttempts) {
    await ctx.db.patch("runnerJobs", job._id, { status: "failed", finishedAt: now, code, error, pendingOutput: undefined });
    return { ok: true, jobStatus: "failed", code };
  }
  if (job.kind === "room_reply" && (job.expiresAt ?? 0) <= now) {
    await endJob(ctx, job, "expired", "EXPIRED", now);
    return { ok: true, jobStatus: "expired", code: "EXPIRED" };
  }
  if (job.kind === "task_turn") {
    const ticket = job.ticketId !== undefined ? await ctx.db.get("taskTickets", job.ticketId) : null;
    if (!ticket || ticket.status !== "open") {
      await endJob(ctx, job, "cancelled", "TICKET_CLOSED", now);
      return { ok: true, jobStatus: "cancelled", code: "TICKET_CLOSED" };
    }
  }
  await ctx.db.patch("runnerJobs", job._id, {
    status: "queued",
    claimedByDevice: undefined,
    claimedAt: undefined,
    leaseUntil: undefined,
    code,
    error,
  });
  return { ok: true, jobStatus: "queued", code };
}

/**
 * A result that failed the schema or was refused: one `refused` row (core's own when the turn
 * wrote it, else this one), the ticket cancelled, the task waiting on the owner with one Needs-you row, the
 * job failed. It is never retried, so a refusal can never burn plan runs in a loop.
 */
async function refusedResult(ctx: MutationCtx, job: Doc<"runnerJobs">, code: string, now: number, logNBefore: number | null): Promise<FinishOk> {
  await endJob(ctx, job, "failed", code, now);
  if (job.kind !== "task_turn" || job.taskId === undefined) return { ok: true, jobStatus: "failed", code };
  const task = await ctx.db.get("tasks", job.taskId);
  if (!task) return { ok: true, jobStatus: "failed", code };
  const ticket = job.ticketId !== undefined ? await ctx.db.get("taskTickets", job.ticketId) : null;
  const res = taskRunnerRefused(taskStateOf(task), {
    actor: job.participant,
    ticket: ticket ? { id: ticket._id, status: ticket.status } : null,
    code,
    logRow: !(logNBefore !== null && task.logN > logNBefore),
  });
  const { names } = await taskMemberContext(ctx, task);
  await writeTaskLog(ctx, task._id, res.log, now);
  await closeTaskTickets(ctx, res.cancelTickets, "cancelled", now);
  await saveTaskState(ctx, task, res.state, now, names);
  return { ok: true, jobStatus: "failed", code };
}

/** Keeps a result refused only for pace or cooldown and re-applies it once on a timer: never a second run. */
async function holdForReapply(ctx: MutationCtx, job: Doc<"runnerJobs">, output: string, code: string, retryAfterSeconds: number | undefined, now: number): Promise<FinishOk> {
  const delay = Math.max(1, retryAfterSeconds ?? 10) * 1000;
  const leaseUntil = now + delay + RUNNER_LIMITS.leaseMs;
  await ctx.db.patch("runnerJobs", job._id, {
    status: "claimed",
    finishedAt: undefined,
    pendingOutput: output,
    reapplies: (job.reapplies ?? 0) + 1,
    leaseUntil,
    code,
  });
  await ctx.scheduler.runAfter(delay, internal.runner.reapply, { jobId: job._id, attempt: job.attempts });
  // N6: the way out if the re-apply never ends the job (it threw, or its timer was lost).
  await ctx.scheduler.runAt(leaseUntil, internal.runner.holdBackstop, { jobId: job._id, attempt: job.attempts });
  return { ok: true, jobStatus: "claimed", code };
}

/** Validates a result with the gateway's relay schema and applies it as the seat's turn or room reply. */
async function applyResult(ctx: MutationCtx, job: Doc<"runnerJobs">, output: string, now: number): Promise<FinishOk> {
  // S1: Tasks off is checked before anything is parsed or applied (a held result re-applied later comes through
  // here too). The job ends, and the ticket and the task are left exactly as switching Tasks off left them.
  if (job.kind === "task_turn" && !(await tasksEnabled(ctx))) {
    await endJob(ctx, job, "failed", "TASKS_OFF", now);
    return { ok: true, jobStatus: "failed", code: "TASKS_OFF" };
  }
  const parsed = runnerParseOutput(job.kind, output);
  if (!parsed.ok) return await refusedResult(ctx, job, parsed.code, now, null);
  const key = `runner:${job._id}:${job.attempts}`;
  const canReapply = (job.reapplies ?? 0) < RUNNER_LIMITS.reapplyMax;

  if (job.kind === "room_reply") {
    if (parsed.result.kind === "pass") {
      await endJob(ctx, job, "done", "PASS", now);
      return { ok: true, jobStatus: "done", code: "PASS" };
    }
    const room = await ctx.db.get("rooms", job.roomId);
    if (!room) {
      await endJob(ctx, job, "cancelled", "MESSAGE_GONE", now);
      return { ok: true, jobStatus: "cancelled", code: "MESSAGE_GONE" };
    }
    const res = await postRunnerRoomMessage(
      ctx,
      { participant: job.participant as AgentHandle, room, text: parsed.result.text, ...(job.messageId !== undefined ? { replyTo: job.messageId } : {}), idempotencyKey: key },
      now,
    );
    if (res.ok) {
      await endJob(ctx, job, "done", null, now);
      return { ok: true, jobStatus: "done", code: null };
    }
    if (res.status === 429 && canReapply) return await holdForReapply(ctx, job, output, res.code, res.retryAfterSeconds, now);
    return await refusedResult(ctx, job, res.code, now, null);
  }

  const ticket = job.ticketId !== undefined ? await ctx.db.get("taskTickets", job.ticketId) : null;
  const task = job.taskId !== undefined ? await ctx.db.get("tasks", job.taskId) : null;
  if (!ticket || !task || ticket.status !== "open") {
    await endJob(ctx, job, "cancelled", "TICKET_CLOSED", now);
    return { ok: true, jobStatus: "cancelled", code: "TICKET_CLOSED" };
  }
  // FINISH: the runner's checks are kept only against this task's finish line, read leniently (a slip reads as not checked).
  const input = taskRelayTurn(
    parsed.result,
    { id: ticket._id, ...(ticket.stepId !== undefined ? { stepId: ticket.stepId } : {}) },
    { taskId: task._id, idempotencyKey: key, finishTotal: task.doneWhen?.length ?? 0 },
  );
  // Done before the turn, so the turn's own ticket hook (which ends jobs waiting on a closed ticket) leaves it alone.
  await endJob(ctx, job, "done", null, now);
  const res = await applyTaskTurn(ctx, { taskId: task._id, actor: job.participant, via: "runner", input }, now);
  if (res.ok) return { ok: true, jobStatus: "done", code: null };
  const retryLater = res.status === 429 || TASK_RETRY_LATER_CODES.has(res.code as TaskRefusalCode);
  if (retryLater) {
    if ((res.code === "PACE" || res.code === "COOLDOWN") && canReapply) {
      return await holdForReapply(ctx, job, output, res.code, res.retry_after_seconds, now);
    }
    // It waits on the owner (paused, spent, not running, the day's cap): the ticket stays open, nothing re-runs.
    await endJob(ctx, job, "failed", res.code, now);
    return { ok: true, jobStatus: "failed", code: res.code };
  }
  return await refusedResult(ctx, job, res.code, now, task.logN);
}

/**
 * Ends a claimed job with the CLI's structured output (`output`, the JSON string as the CLI gave it;
 * parsed here, so a malformed result is a refusal, not a rejected call) or a failure (`failure.code`
 * such as `EXIT`, `TIMEOUT`, `TOO_LARGE`, `NO_RESULT`, `NOT_SIGNED_IN`; `detail` is scrubbed and cut
 * at 200 characters). A second finish is refused (`ALREADY_FINISHED`).
 */
export const finish = ownerMutation({
  args: {
    jobId: v.id("runnerJobs"),
    attempt: v.number(),
    output: v.optional(v.string()),
    failure: v.optional(v.object({ code: v.string(), detail: v.optional(v.string()) })),
    usage: v.optional(v.object({ ms: v.number(), inputTokens: v.optional(v.number()), outputTokens: v.optional(v.number()) })),
  },
  returns: v.union(finishOkValidator, refusalValidator),
  handler: async (ctx, args) => {
    const now = Date.now();
    const rs = await loadRunnerSettings(ctx);
    if (rs.deviceId === null || rs.deviceId !== ctx.device._id) return refusal("NOT_RUNNER_DEVICE");
    if ((args.output === undefined) === (args.failure === undefined)) return refusal("BAD_FINISH");
    const job = await ctx.db.get("runnerJobs", args.jobId);
    if (!job) return refusal("NOT_FOUND");
    if (job.claimedByDevice !== ctx.device._id) return refusal("NOT_CLAIMED");
    if (job.attempts !== args.attempt) return refusal("STALE_ATTEMPT");
    if (job.status === "done" || job.status === "failed") return refusal("ALREADY_FINISHED");
    if (job.status === "expired") return refusal("EXPIRED");
    if (job.status === "cancelled") return refusal("CANCELLED");
    // S5: a requeued job is not this device's any more: its finish is NOT_CLAIMED, never an applied result.
    if (job.status === "queued") return refusal("NOT_CLAIMED");
    if (job.pendingOutput !== undefined) return refusal("ALREADY_FINISHED");
    await noteRunnerSeen(ctx, ctx.device._id, now);
    if (args.usage !== undefined) {
      // N4: a NaN or an infinity passes Math.min/max, so every number is checked finite first.
      const ms = Number.isFinite(args.usage.ms) ? Math.max(0, Math.min(Math.round(args.usage.ms), RUNNER_LIMITS.leaseCeilingMs)) : 0;
      const tokens = (n: number | undefined) => (n !== undefined && Number.isFinite(n) ? Math.max(0, Math.round(n)) : undefined);
      const inputTokens = tokens(args.usage.inputTokens);
      const outputTokens = tokens(args.usage.outputTokens);
      await ctx.db.patch("runnerJobs", job._id, {
        usage: {
          ms,
          ...(inputTokens !== undefined ? { inputTokens } : {}),
          ...(outputTokens !== undefined ? { outputTokens } : {}),
        },
      });
      await bumpDaily(ctx, job.participant, now, 0, ms);
    }
    // A late reply is refused: a late answer to an old message is worse than none.
    if (job.kind === "room_reply" && (job.expiresAt ?? 0) <= now) {
      await endJob(ctx, job, "expired", "EXPIRED", now);
      return refusal("EXPIRED");
    }
    // N4: the detail is cut before it is flattened and scrubbed.
    if (args.failure !== undefined) return await lostRun(ctx, job, args.failure.code.slice(0, 200), now, args.failure.detail?.slice(0, 2000));
    return await applyResult(ctx, job, args.output!, now);
  },
});

// ---------------------------------------------------------------------------------------------
// Timers (one scheduled function each; a stale one does nothing)
// ---------------------------------------------------------------------------------------------

/** The lease reaper, planned at claim: a lost run is requeued once, then failed; the ticket stays open. */
export const reap = internalMutation({
  args: { jobId: v.id("runnerJobs"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const job = await ctx.db.get("runnerJobs", args.jobId);
    if (!job || job.status !== "claimed" || job.attempts !== args.attempt || job.pendingOutput !== undefined) return null;
    const now = Date.now();
    if ((job.leaseUntil ?? 0) > now) {
      // A heartbeat moved the lease: look again then.
      await ctx.scheduler.runAt(job.leaseUntil!, internal.runner.reap, args);
      return null;
    }
    await lostRun(ctx, job, "LOST", now);
    return null;
  },
});

/** A `room_reply` job's 30 minutes (planned when it is queued, or moved to a newer mention). */
export const expireJob = internalMutation({
  args: { jobId: v.id("runnerJobs"), expiresAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const job = await ctx.db.get("runnerJobs", args.jobId);
    if (!job || job.kind !== "room_reply" || job.expiresAt !== args.expiresAt) return null;
    if (job.status === "queued" || job.status === "claimed") await endJob(ctx, job, "expired", "EXPIRED", Date.now());
    return null;
  },
});

/** Re-applies a result held for pace or cooldown, once. A second pace refusal ends the job; it never re-runs. */
export const reapply = internalMutation({
  args: { jobId: v.id("runnerJobs"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const job = await ctx.db.get("runnerJobs", args.jobId);
    if (!job || job.status !== "claimed" || job.attempts !== args.attempt || job.pendingOutput === undefined) return null;
    const now = Date.now();
    if (job.kind === "room_reply" && (job.expiresAt ?? 0) <= now) {
      await endJob(ctx, job, "expired", "EXPIRED", now);
      return null;
    }
    await applyResult(ctx, job, job.pendingOutput, now);
    return null;
  },
});

/**
 * The way out for a held result (N6): at the hold's lease, a job that still holds its output (the re-apply
 * threw, so its writes rolled back, or the timer was lost) ends `failed` with `HOLD_FAILED`: one `refused`
 * row and one Needs-you row for a task turn. It only ever calls the refusal path; it never applies the
 * output, so a stale or early call changes nothing.
 */
export const holdBackstop = internalMutation({
  args: { jobId: v.id("runnerJobs"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const job = await ctx.db.get("runnerJobs", args.jobId);
    if (!job || job.status !== "claimed" || job.attempts !== args.attempt || job.pendingOutput === undefined) return null;
    const now = Date.now();
    if ((job.leaseUntil ?? 0) > now) return null;
    await refusedResult(ctx, job, "HOLD_FAILED", now, null);
    return null;
  },
});

/**
 * Daily: finished `room_reply` jobs older than 2 days (a task's jobs go with its task's 30-day sweep),
 * `runnerDaily` rows from before today, and the held jobs freed once. Bounded per run.
 */
export const sweep = internalMutation({
  args: {},
  returns: v.object({ rows: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const cutoff = now - 2 * 24 * 60 * 60 * 1000;
    let rows = 0;
    // Room replies have no task: read them by `taskId = undefined`, oldest first, so a long-lived task's
    // jobs never crowd the window.
    for (const status of ["done", "failed", "expired", "cancelled"] as const) {
      const old = await ctx.db
        .query("runnerJobs")
        .withIndex("by_taskId_and_status", (q) => q.eq("taskId", undefined).eq("status", status))
        .take(200);
      for (const r of old) {
        if (r.createdAt >= cutoff) break;
        await ctx.db.delete("runnerJobs", r._id);
        rows += 1;
      }
    }
    // The net under the hooks (S2): every held job is freed once a day, and its next claim holds it again if
    // it still waits on the owner: at most one claim a day for a job nobody ever frees.
    await releaseHeldJobs(ctx, "all");
    const today = nyDayKey(now);
    const rs = await loadRunnerSettings(ctx);
    for (const seat of rs.seats) {
      for (const r of await ctx.db
        .query("runnerDaily")
        .withIndex("by_participant_and_dayKey", (q) => q.eq("participant", seat.participant).lt("dayKey", today))
        .take(100)) {
        await ctx.db.delete("runnerDaily", r._id);
        rows += 1;
      }
    }
    return { rows };
  },
});
