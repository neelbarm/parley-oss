/**
 * Ownership: Queueing runner jobs (`convex/runnerQueue.ts`).
 * The runner settings as read, the seat lookup, the two queue hooks (`queueTaskJob` from
 * `insertTaskTickets`; `queueRoomReplies` from `insertRoomMessage`, gated by the room's own loop
 * rules), the cancel hook for closed tickets, and the runner's reach for the stall timer. Registered
 * functions (claim, heartbeat, finish, the reaper) live in `convex/runner.ts`. Every read is by index
 * with a fixed bound, and nothing is read at all while the runner is off.
 */

import { RUNNER_LIMITS, RUNNER_SEATS_DEFAULT, TASK_LIMITS, type RunnerSeat } from "@parley/core";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { evaluateLoopRules } from "./loopRules";
import { getGlobalSettings, getParticipantByHandle, isRoomMember } from "./room";
import { AGENT_HANDLES, type AgentHandle } from "./validation";

export type RunnerSettings = {
  enabled: boolean;
  paused: boolean;
  dailyCap: number;
  deviceId: Id<"devices"> | null;
  seats: RunnerSeat[];
};

/** The runner settings as stored (absent: off, not paused, the default cap and seats, no device). */
export function runnerSettingsOf(settings: Doc<"settings"> | null): RunnerSettings {
  const r = settings?.runners;
  const seats = (r?.seats ?? RUNNER_SEATS_DEFAULT).filter((s) => (AGENT_HANDLES as readonly string[]).includes(s.participant));
  return {
    enabled: r?.enabled === true,
    paused: r?.paused === true,
    dailyCap: r?.dailyCap ?? RUNNER_LIMITS.dailyRunsDefault,
    deviceId: r?.deviceId ?? null,
    seats: seats.map((s) => ({ participant: s.participant, cli: s.cli })),
  };
}

/**
 * The runner settings. There is one settings row (Main's, written by `ensureRoomAndParticipants`), so
 * it is read without reading the Main room doc, which changes with every message there: `runner.queue`
 * (TR1's one subscription) then re-runs only when a switch or a job changes.
 */
export async function loadRunnerSettings(ctx: QueryCtx): Promise<RunnerSettings> {
  const rows = await ctx.db.query("settings").take(2);
  return runnerSettingsOf(rows.length === 1 ? rows[0]! : await getGlobalSettings(ctx));
}

export function seatOf(rs: RunnerSettings, participant: string): RunnerSeat | null {
  return rs.seats.find((s) => s.participant === participant) ?? null;
}

/** A seat handle can only ever be an agent handle, so other mentions never cost a read. */
function couldBeSeat(handle: string): handle is AgentHandle {
  return (AGENT_HANDLES as readonly string[]).includes(handle);
}

const LIVE = ["queued", "claimed"] as const;

/**
 * A job waiting on the owner (TB6 review S2) is held, not parked on a timer: its `notBefore` is one of these far
 * instants (the first of 2100), which no New York day end, pace floor or cooldown can equal. TR1 never
 * claims before `notBefore`, so a held job costs no calls. A hook frees it the moment what it waits on
 * changes: `unparkTaskJobs` (the task runs again) and `releaseHeldJobs` (a room or seat resumed); the daily
 * sweep frees them all once as a net, and a claim then holds them again.
 */
export const HELD_FOR_TASK = 4102444800000;
export const HELD_FOR_ROOM = HELD_FOR_TASK + 1;
export const HELD_FOR_SEAT = HELD_FOR_TASK + 2;
const HELD_CODES: Record<number, "TASK_NOT_RUNNING" | "ROOM_PAUSED" | "SEAT_PAUSED"> = {
  [HELD_FOR_TASK]: "TASK_NOT_RUNNING",
  [HELD_FOR_ROOM]: "ROOM_PAUSED",
  [HELD_FOR_SEAT]: "SEAT_PAUSED",
};

/** The refusal code a held job answers with, or null when `notBefore` is an ordinary time. */
export function heldCodeOf(notBefore: number | undefined): "TASK_NOT_RUNNING" | "ROOM_PAUSED" | "SEAT_PAUSED" | null {
  return notBefore === undefined ? null : (HELD_CODES[notBefore] ?? null);
}

/**
 * A room or a seat was resumed (or the global pause lifted): frees the jobs held for that, at most the
 * newest 100 queued, and only while the runner is on (one settings read otherwise).
 */
export async function releaseHeldJobs(ctx: MutationCtx, which: "pauses" | "all" = "pauses"): Promise<void> {
  const rs = await loadRunnerSettings(ctx);
  if (!rs.enabled) return;
  const queued = await ctx.db
    .query("runnerJobs")
    .withIndex("by_status_and_createdAt", (q) => q.eq("status", "queued"))
    .order("desc")
    .take(100);
  for (const job of queued) {
    const code = heldCodeOf(job.notBefore);
    if (code !== null && (which === "all" || code !== "TASK_NOT_RUNNING")) await ctx.db.patch("runnerJobs", job._id, { notBefore: undefined });
  }
}

/**
 * Duet answered over MCP or REST (TB6 review S4): a reply the runner has queued but not claimed for that seat
 * in that room is cancelled, so the two do not both run. First to act wins; a claimed job is left to be
 * refused calmly at its finish (the room's mention gate), and `claim` re-runs the room's rules anyway.
 */
export async function cancelAnsweredReplies(ctx: MutationCtx, p: { roomId: Id<"rooms">; seat: string; now: number }): Promise<void> {
  if (!couldBeSeat(p.seat)) return;
  const rs = await loadRunnerSettings(ctx);
  if (!rs.enabled || seatOf(rs, p.seat) === null) return;
  const queued = await ctx.db
    .query("runnerJobs")
    .withIndex("by_participant_and_status", (q) => q.eq("participant", p.seat).eq("status", "queued"))
    .take(20);
  for (const job of queued) {
    if (job.kind === "room_reply" && job.roomId === p.roomId) {
      await ctx.db.patch("runnerJobs", job._id, { status: "cancelled", finishedAt: p.now, code: "ANSWERED_BY_AGENT" });
    }
  }
}

async function liveJobsForTicket(ctx: QueryCtx, ticketId: Id<"taskTickets">): Promise<Doc<"runnerJobs">[]> {
  const out: Doc<"runnerJobs">[] = [];
  for (const status of LIVE) {
    out.push(
      ...(await ctx.db
        .query("runnerJobs")
        .withIndex("by_ticketId_and_status", (q) => q.eq("ticketId", ticketId).eq("status", status))
        .take(5)),
    );
  }
  return out;
}

/**
 * A ticket held by a runner seat while the runner is on queues one `task_turn` job (ruling 5), at
 * most one live job per ticket. `notBefore` keeps the claim behind the task's pace floor and the
 * seat's cooldown, so a claim right after a hand-off never runs a turn that would be refused for pace.
 * `afterTurn`: the ticket was written by a turn landing now (the task row still holds the old time).
 */
export async function queueTaskJob(
  ctx: MutationCtx,
  p: { taskId: Id<"tasks">; ticketId: Id<"taskTickets">; participant: string; now: number; afterTurn?: boolean },
): Promise<Id<"runnerJobs"> | null> {
  if (!couldBeSeat(p.participant)) return null;
  const rs = await loadRunnerSettings(ctx);
  if (!rs.enabled || seatOf(rs, p.participant) === null) return null;
  if ((await liveJobsForTicket(ctx, p.ticketId)).length > 0) return null;
  const task = await ctx.db.get("tasks", p.taskId);
  if (!task) return null;
  const lastTurn = Math.max(task.lastTurnAt ?? 0, p.afterTurn === true ? p.now : 0);
  const own = task.lastTurnBy[p.participant];
  const notBefore = Math.max(lastTurn > 0 ? lastTurn + TASK_LIMITS.paceMs : 0, own !== undefined ? own + TASK_LIMITS.agentCooldownMs : 0);
  return await ctx.db.insert("runnerJobs", {
    kind: "task_turn",
    taskId: task._id,
    ticketId: p.ticketId,
    roomId: task.roomId,
    participant: p.participant,
    engine: "local",
    status: "queued",
    attempts: 0,
    createdAt: p.now,
    ...(notBefore > p.now ? { notBefore } : {}),
  });
}

/** A ticket that closed (used, passed, cancelled, expired) ends its queued and claimed jobs. */
export async function cancelTicketJobs(ctx: MutationCtx, ticketIds: readonly string[], now: number): Promise<number> {
  let n = 0;
  for (const raw of ticketIds) {
    const id = ctx.db.normalizeId("taskTickets", raw);
    if (id === null) continue;
    for (const job of await liveJobsForTicket(ctx, id)) {
      await ctx.db.patch("runnerJobs", job._id, { status: "cancelled", finishedAt: now, code: "TICKET_CLOSED" });
      n += 1;
    }
  }
  return n;
}

/**
 * A task back to `running` (the owner's Continue, Give more, a hand-off of the owner's) makes its parked jobs
 * claimable at once; the claim checks pace and cooldown again.
 */
export async function unparkTaskJobs(ctx: MutationCtx, taskId: Id<"tasks">): Promise<void> {
  const rows = await ctx.db
    .query("runnerJobs")
    .withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "queued"))
    .take(10);
  for (const r of rows) if (r.notBefore !== undefined) await ctx.db.patch("runnerJobs", r._id, { notBefore: undefined });
}

/**
 * Ruling 4: an @mention of a seat (the owner's, an agent's, or Ask everyone's, which mentions every target)
 * queues one `room_reply` job, but only if the room's own loop rules would let that seat reply now:
 * paused room or agent, muted, hop 3 and 4 consecutive all apply, so two runners can never converse.
 * The finish posts through the same room post path, which checks the rules again. A seat that already
 * has a queued reply in the room has it moved to the newest mention. The job expires in 30 minutes.
 */
export async function queueRoomReplies(
  ctx: MutationCtx,
  p: { room: Doc<"rooms">; messageId: Id<"messages">; author: string; mentions: readonly string[]; now: number },
): Promise<void> {
  const targets = p.mentions.filter((m): m is AgentHandle => m !== p.author && couldBeSeat(m));
  if (targets.length === 0) return;
  const rs = await loadRunnerSettings(ctx);
  if (!rs.enabled) return;
  const msg = await ctx.db.get("messages", p.messageId);
  if (!msg || msg.taskId !== undefined) return;
  for (const seat of targets) {
    if (seatOf(rs, seat) === null || !isRoomMember(p.room, seat)) continue;
    const participant = await getParticipantByHandle(ctx, seat);
    if (!participant) continue;
    const loop = await evaluateLoopRules(ctx, { room: p.room, participant, agent: seat, replyToMsg: msg });
    if (!loop.allowed) continue;
    const expiresAt = p.now + RUNNER_LIMITS.roomReplyTtlMs;
    const queued = (
      await ctx.db
        .query("runnerJobs")
        .withIndex("by_participant_and_status", (q) => q.eq("participant", seat).eq("status", "queued"))
        .take(20)
    ).find((j) => j.kind === "room_reply" && j.roomId === p.room._id);
    let jobId: Id<"runnerJobs">;
    if (queued) {
      jobId = queued._id;
      await ctx.db.patch("runnerJobs", jobId, { messageId: p.messageId, expiresAt });
    } else {
      jobId = await ctx.db.insert("runnerJobs", {
        kind: "room_reply",
        roomId: p.room._id,
        participant: seat,
        engine: "local",
        status: "queued",
        attempts: 0,
        createdAt: p.now,
        messageId: p.messageId,
        expiresAt,
      });
    }
    await ctx.scheduler.runAt(expiresAt, internal.runner.expireJob, { jobId, expiresAt });
  }
}

/** The runner device's `runnerSeen` doc (its own doc: see the schema). */
export async function runnerSeenRow(ctx: QueryCtx, deviceId: Id<"devices">): Promise<Doc<"runnerSeen"> | null> {
  return await ctx.db
    .query("runnerSeen")
    .withIndex("by_deviceId", (q) => q.eq("deviceId", deviceId))
    .unique();
}

/**
 * How a seat is reached for the stall timer: null when it is not a runner seat or the runner is
 * off (it is then a polling agent). Paused runners or no device marked count as not seen.
 */
export async function runnerReach(ctx: QueryCtx, participant: string, now: number): Promise<{ kind: "runner"; macSeenRecently: boolean } | null> {
  if (!couldBeSeat(participant)) return null;
  const rs = await loadRunnerSettings(ctx);
  if (!rs.enabled || seatOf(rs, participant) === null) return null;
  if (rs.paused || rs.deviceId === null) return { kind: "runner", macSeenRecently: false };
  const seen = (await runnerSeenRow(ctx, rs.deviceId))?.seenAt;
  return { kind: "runner", macSeenRecently: seen !== undefined && now - seen < RUNNER_LIMITS.seenRecentlyMs };
}
