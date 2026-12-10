/**
 * Ownership: Task budget, loop and cap rules: create-sheet ranges, what a turn may spend, whether a
 * hand-off can be paid for, extensions, daily caps (`packages/core/src/tasks/budget.ts`).
 * The caps and what happens when a cap is hit.
 */

import { TASK_LIMITS } from "../constants";
import type { TaskBudget, TaskCreateInput, TaskState, TaskWaitReason } from "./schema";
import { taskLineOk, taskTextOk } from "./text";

export type TaskCreateSettings = {
  turnsMax: number;
  writesMax: number;
  perAgentMax: number;
  checkpointEvery: number | null;
  deadlineMs: number;
};

export type TaskCreateCheck =
  | { ok: true; settings: TaskCreateSettings; lead: string }
  | { ok: false; code: "MEMBERS" | "LEAD" | "TURNS" | "WRITES" | "CHECKPOINT" | "DEADLINE" | "STEP_OWNER" | "STEPS" | "COUNCIL_STEPS" | "TEXT" };

/** A council of N takes exactly 2N + 1 agent turns: N answers, N critiques, one verdict (9). */
export function taskCouncilTurns(memberCount: number): number {
  return 2 * memberCount + 1;
}

/** Ranges from the create sheet (6): turns 8 to 60, writes 4 to 30, checkpoint 4 to 24 or null, deadline 1 h to 7 d. */
export function taskValidateCreate(input: TaskCreateInput): TaskCreateCheck {
  const L = TASK_LIMITS;
  // The owner's words too go through the plain-text checks (4.1: deceptive characters refused).
  const lines = [input.title, ...input.members.flatMap((m) => (m.role !== undefined ? [m.role] : [])), ...(input.steps ?? []).map((s) => s.text)];
  if (!taskTextOk(input.goal) || !lines.every(taskLineOk)) return { ok: false, code: "TEXT" };
  const handles = input.members.map((m) => m.participant);
  if (new Set(handles).size !== handles.length) return { ok: false, code: "MEMBERS" };
  const lead = input.lead ?? handles[0];
  if (lead === undefined || !handles.includes(lead)) return { ok: false, code: "LEAD" };
  const deadlineMs = input.deadlineMs ?? L.deadlineDefaultMs;
  if (deadlineMs < L.deadlineMinMs || deadlineMs > L.deadlineCeilingMs) return { ok: false, code: "DEADLINE" };
  const writesMax = input.writesMax ?? L.writesDefault;
  if (writesMax < L.writesMin || writesMax > L.writesCeiling) return { ok: false, code: "WRITES" };
  if (input.type === "council") {
    if (input.steps !== undefined && input.steps.length > 0) return { ok: false, code: "COUNCIL_STEPS" };
    // A council's budget is fixed; the run limit does not apply (it has its own rounds).
    const turnsMax = taskCouncilTurns(handles.length);
    return {
      ok: true,
      lead,
      settings: { turnsMax, writesMax, perAgentMax: 3, checkpointEvery: null, deadlineMs },
    };
  }
  const turnsMax = input.turnsMax ?? L.turnsDefault;
  if (turnsMax < L.turnsMin || turnsMax > L.turnsCeiling) return { ok: false, code: "TURNS" };
  const checkpointEvery = input.checkpointEvery === undefined ? L.checkpointDefault : input.checkpointEvery;
  if (checkpointEvery !== null && (checkpointEvery < L.checkpointMin || checkpointEvery > L.checkpointMax)) {
    return { ok: false, code: "CHECKPOINT" };
  }
  for (const s of input.steps ?? []) {
    if (s.owner !== undefined && !handles.includes(s.owner)) return { ok: false, code: "STEP_OWNER" };
  }
  return {
    ok: true,
    lead,
    settings: { turnsMax, writesMax, perAgentMax: L.perAgentDefault, checkpointEvery, deadlineMs },
  };
}

/** Running tasks at once (6): at most 3. */
export function taskCanStart(runningTasks: number): boolean {
  return runningTasks < TASK_LIMITS.runningTasksMax;
}

export type TaskDailyCounts = {
  /** Task turns today (New York day), every task. */
  total: number;
  /** Per member, task turns today. */
  byAgent: Readonly<Record<string, number>>;
};

/** Whether one more turn by `participant` fits today's caps (120 total, 40 per agent). */
export function taskDailyAllows(daily: TaskDailyCounts, participant: string, pending = 0): boolean {
  const mine = (daily.byAgent[participant] ?? 0) + (pending > 0 ? pending : 0);
  return daily.total + pending < TASK_LIMITS.dailyTurnsTotal && mine < TASK_LIMITS.dailyTurnsPerAgent;
}

/** A member's turn cap in this task: `perAgentMax`, plus the owner's Wrap up or Send back allowance for the lead alone. */
export function taskAgentCap(state: TaskState, participant: string): number {
  const lead = state.council?.chair ?? state.lead;
  return state.budget.perAgentMax + (participant === lead ? state.leadExtraTurns : 0);
}

export function taskPairKey(from: string, to: string): string {
  return `${from}>${to}`;
}

/**
 * Whether a new ticket for `to` could be used: the task's turn and write budgets, the member's own
 * budget in the task, and today's caps. `daily` is as read, plus `landedBy` when a turn just landed.
 */
export function taskTicketBlocker(
  state: TaskState,
  to: string,
  daily: TaskDailyCounts,
  landedBy: string | null,
): TaskWaitReason | null {
  if (state.budget.turnsUsed >= state.budget.turnsMax) return "budget_turns";
  if (state.budget.writesUsed >= state.budget.writesMax) return "budget_writes";
  if ((state.agentTurns[to] ?? 0) >= taskAgentCap(state, to)) return "agent_budget";
  const counts: TaskDailyCounts =
    landedBy === null
      ? daily
      : { total: daily.total + 1, byAgent: { ...daily.byAgent, [landedBy]: (daily.byAgent[landedBy] ?? 0) + 1 } };
  return taskDailyAllows(counts, to) ? null : "daily";
}

/**
 * Whether a hand-off or mention from `from` to `to` can be paid for after the turn that carries it
 * has landed (`state` already counts that turn; `daily` was read before it). The first failing rule
 * is the reason: budgets, then the run limit (checkpoint), then the pair cap, then the target's caps.
 */
export function taskChainBlocker(
  state: TaskState,
  from: string,
  to: string,
  daily: TaskDailyCounts,
): TaskWaitReason | null {
  if (state.budget.turnsUsed >= state.budget.turnsMax) return "budget_turns";
  if (state.budget.writesUsed >= state.budget.writesMax) return "budget_writes";
  if (state.type === "work" && state.checkpointEvery !== null && state.agentTurnsSinceOwner >= state.checkpointEvery) {
    return "checkpoint";
  }
  if ((state.pairCounts[taskPairKey(from, to)] ?? 0) >= TASK_LIMITS.pairPerDirection) return "pair";
  return taskTicketBlocker(state, to, daily, from);
}

/** Whether the task must stop for the owner after a landed turn, before any chain is considered. */
export function taskSpentReason(state: TaskState): TaskWaitReason | null {
  if (state.budget.turnsUsed >= state.budget.turnsMax) return "budget_turns";
  if (state.budget.writesUsed >= state.budget.writesMax) return "budget_writes";
  if (state.type === "work" && state.checkpointEvery !== null && state.agentTurnsSinceOwner >= state.checkpointEvery) {
    return "checkpoint";
  }
  return null;
}

export const TASK_EXTEND_KINDS = ["turns", "writes", "deadline"] as const;
export type TaskExtendKind = (typeof TASK_EXTEND_KINDS)[number];

/**
 * One fixed step of an extension (6): turns +12, writes +6, deadline +24 h, each capped at its ceiling
 * (the deadline at 7 days after the task started). Returns null when the ceiling leaves no room.
 */
export function taskExtendBudget(
  budget: TaskBudget,
  deadlineAt: number,
  startedAt: number,
  kind: TaskExtendKind,
): { budget: TaskBudget; deadlineAt: number } | null {
  const L = TASK_LIMITS;
  if (kind === "turns") {
    const next = Math.min(budget.turnsMax + L.extendTurns, L.turnsCeiling);
    return next > budget.turnsMax ? { budget: { ...budget, turnsMax: next }, deadlineAt } : null;
  }
  if (kind === "writes") {
    const next = Math.min(budget.writesMax + L.extendWrites, L.writesCeiling);
    return next > budget.writesMax ? { budget: { ...budget, writesMax: next }, deadlineAt } : null;
  }
  const next = Math.min(deadlineAt + L.extendDeadlineMs, startedAt + L.deadlineCeilingMs);
  return next > deadlineAt ? { budget, deadlineAt: next } : null;
}

/** "9 of 24 turns" facts for sentences and the brief. */
export function taskBudgetLeft(state: TaskState, participant: string): { turns: number; writes: number; yours: number } {
  return {
    turns: Math.max(0, state.budget.turnsMax - state.budget.turnsUsed),
    writes: Math.max(0, state.budget.writesMax - state.budget.writesUsed),
    yours: Math.max(0, taskAgentCap(state, participant) - (state.agentTurns[participant] ?? 0)),
  };
}
