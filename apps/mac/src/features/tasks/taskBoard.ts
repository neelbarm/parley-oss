// Ownership: the pure rules the task page draws from — which sentence a waiting turn gets, what Parley writes in a result's own
// sections (never an agent), which log rows are Parley's, and which thread slip a log sentence belongs to. No React, no clock but the one passed in.
import { TASK_COPY, taskFill } from "@parley/core";
import type { TaskLogRow, TaskPageData, TaskStep, TaskTicketView } from "../../data/tasks/types";
import { formatClock } from "../../ui/time";
import { nameOf, plain, stepNo } from "./taskWords";

/** Pauses where the useful move is to pick who takes the work (nobody holds the next step, every step is blocked, an agent's own turns are spent, three refusals). */
export const HAND_FIRST_REASONS: ReadonlySet<string> = new Set(["nobody", "blocked", "agent_budget", "refusals"]);

/** A step's box: done (filled with a tick), doing (a ring and a dot), blocked (a short bar), skipped, to do (empty). */
export type StepBox = "done" | "doing" | "blocked" | "skipped" | "todo";
export const stepBox = (s: Pick<TaskStep, "status">): StepBox => s.status;

/** The words at a step's right: "since 9:34" while it is being done, "blocked", "skipped"; empty for to do and done. */
export function stepMeta(s: TaskStep, stalled: boolean): string {
  if (stalled) return "stalled";
  if (s.status === "doing") return `since ${formatClock(s.updatedAt)}`;
  if (s.status === "blocked") return "blocked";
  if (s.status === "skipped") return "skipped";
  return "";
}

/** The two stages of a turn that has not been picked up: waiting (a sentence), stalled (a sentence, Ping, Hand to…, Skip). */
export type WaitingTurn = {
  ticket: TaskTicketView;
  stage: 1 | 2;
  name: string;
  /** Dots and anyone reached by Ping: they never check in, so the step moves when the owner carries it. */
  pingOnly: boolean;
  sentence: string;
};

export function waitingTurns(
  tickets: readonly TaskTicketView[],
  opts: { status: string; pingOnly: (handle: string) => boolean; usualGap: (handle: string) => string | null },
): WaitingTurn[] {
  if (opts.status !== "running") return [];
  const out: WaitingTurn[] = [];
  for (const ticket of tickets) {
    if (ticket.stallStage < 1 && !opts.pingOnly(ticket.participant)) continue;
    const name = nameOf(ticket.participant);
    const pingOnly = opts.pingOnly(ticket.participant);
    const stage = ticket.stallStage >= 2 || pingOnly ? 2 : 1;
    const since = formatClock(ticket.nudgedAt ?? ticket.createdAt);
    const gap = opts.usualGap(ticket.participant);
    const sentence = pingOnly
      ? taskFill(TASK_COPY.waiting.pingOnly, { name })
      : `${taskFill(TASK_COPY.waiting.since, { name, time: since })}${gap ? ` ${taskFill(TASK_COPY.waiting.usualGap, { gap })}` : ""}`;
    out.push({ ticket, stage, name, pingOnly, sentence });
  }
  return out;
}

/** Parley's own sections of a result (14.8): written from the board, never from an agent, never editable. */
export type ResultSections = {
  done: Array<{ n: number; owner: string | null; text: string; note: string | null }>;
  open: Array<{ n: number; owner: string | null; text: string }>;
  budget: string;
};

export function resultSections(steps: readonly TaskStep[], budget: { turnsUsed: number; turnsMax: number; writesUsed: number; writesMax: number }): ResultSections {
  const counted = steps.filter((s) => s.status !== "skipped");
  const done = counted
    .filter((s) => s.status === "done")
    .map((s) => ({ n: stepNo(s.id), owner: s.owner, text: plain(s.text), note: s.note ? plain(s.note) : null }));
  const open = counted.filter((s) => s.status !== "done").map((s) => ({ n: stepNo(s.id), owner: s.owner, text: plain(s.text) }));
  return {
    done,
    open,
    budget: `${budget.turnsUsed} of ${budget.turnsMax} turns, ${budget.writesUsed} of ${budget.writesMax} writes.`,
  };
}

/** Whose entry a log row is: the owner's, Parley's own (limits, checkpoints, the deadline) or an agent's. */
export function logActorOf(row: Pick<TaskLogRow, "actor">): "owner" | "parley" | string {
  return row.actor === "owner" ? "owner" : row.actor === "parley" ? "parley" : row.actor;
}

/** The Parley sentence that explains why the task paused: the newest limit or checkpoint row. */
export function pauseReason(log: readonly TaskLogRow[]): string | null {
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const l = log[i]!;
    if (l.kind === "budget" || l.kind === "checkpoint") return l.sentence;
  }
  return null;
}

/** Who "Wait on" is: the open turns of a task, in the order they were handed over. */
export function holdersOf(data: Pick<TaskPageData, "tickets">): string[] {
  return [...data.tickets].sort((a, b) => a.createdAt - b.createdAt).map((t) => t.participant);
}

/** The step meter's filled parts out of eight (14.4). */
export function meterParts(used: number, max: number): number {
  if (max <= 0) return 0;
  return Math.min(8, Math.max(0, Math.round((used / max) * 8)));
}
