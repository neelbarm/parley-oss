/**
 * Ownership: The step reducer for one agent turn: ticket check, shape and ownership rules, budget,
 * pace, the chain (hand-off or mention) and what the mutation must write (`packages/core/src/tasks/turn.ts`).
 * The turn rules and what happens when a cap is hit. `tasks.applyTurn` (TB2) is its only caller.
 */

import { TASK_LIMITS } from "../constants";
import { taskAgentCap, taskChainBlocker, taskPairKey, taskSpentReason, taskDailyAllows, type TaskDailyCounts } from "./budget";
import { taskCouncilAfterTurn, taskCouncilExpected } from "./council";
import type {
  TaskLogEntry,
  TaskNewTicket,
  TaskState,
  TaskStep,
  TaskTicket,
  TaskTurnInput,
  TaskTurnKind,
  TaskVia,
  TaskWaitReason,
} from "./schema";
import { taskStepId } from "./schema";
import { taskClip, taskLineOk, taskMessageKey, taskTextOk, taskUtf8Bytes } from "./text";

export const TASK_REFUSAL_CODES = [
  "TICKET",
  "NOT_MEMBER",
  "TASK_NOT_RUNNING",
  "TASK_BUDGET",
  "WRITE_BUDGET",
  "AGENT_BUDGET",
  "DAILY_CAP",
  "PAST_DEADLINE",
  "ROOM_PAUSED",
  "AGENT_PAUSED",
  "PACE",
  "COOLDOWN",
  "DUPLICATE",
  "INVALID_TEXT",
  "EMPTY_TURN",
  "SHAPE",
  "UNKNOWN_STEP",
  "NOT_YOUR_STEP",
  "STEP_STATUS",
  "STEP_CAP",
  "BAD_OWNER",
  "BAD_HANDOFF",
  "BAD_TO",
  "TWO_WRITES",
  "TOO_LARGE",
  "ATTACH_CAP",
  "NOT_ATTACHED",
  "NOT_LEAD",
  "COUNCIL_SHAPE",
  "ROUND_NOT_OPEN",
] as const;
export type TaskRefusalCode = (typeof TASK_REFUSAL_CODES)[number];

/** HTTP status per refusal (the gateway's `409` with a readable reason, `429` with Retry-After). */
export const TASK_REFUSAL_STATUS: Readonly<Record<TaskRefusalCode, 403 | 409 | 422 | 429>> = {
  TICKET: 409,
  NOT_MEMBER: 403,
  TASK_NOT_RUNNING: 409,
  TASK_BUDGET: 409,
  WRITE_BUDGET: 409,
  AGENT_BUDGET: 409,
  DAILY_CAP: 409,
  PAST_DEADLINE: 409,
  ROOM_PAUSED: 409,
  AGENT_PAUSED: 409,
  PACE: 429,
  COOLDOWN: 429,
  DUPLICATE: 409,
  INVALID_TEXT: 422,
  EMPTY_TURN: 422,
  SHAPE: 422,
  UNKNOWN_STEP: 422,
  NOT_YOUR_STEP: 403,
  STEP_STATUS: 409,
  STEP_CAP: 409,
  BAD_OWNER: 422,
  BAD_HANDOFF: 422,
  BAD_TO: 422,
  TWO_WRITES: 422,
  TOO_LARGE: 422,
  ATTACH_CAP: 409,
  NOT_ATTACHED: 403,
  NOT_LEAD: 403,
  COUNCIL_SHAPE: 422,
  ROUND_NOT_OPEN: 409,
};

/**
 * Retry-later refusals: the turn was fine but cannot land now (pace, a paused or waiting task, a spent
 * budget or day, the round not open). They never count toward a ticket's three-refusal cancel; only an
 * agent's own faults do (content, scope, ticket mismatch, a cap it chose to exceed). Owner ruling S1,
 * which supersedes the earlier "pace counts" rule.
 */
export const TASK_RETRY_LATER_CODES: ReadonlySet<TaskRefusalCode> = new Set<TaskRefusalCode>([
  "PACE",
  "COOLDOWN",
  "TASK_NOT_RUNNING",
  "TASK_BUDGET",
  "AGENT_BUDGET",
  "DAILY_CAP",
  "PAST_DEADLINE",
  "ROOM_PAUSED",
  "AGENT_PAUSED",
  "ROUND_NOT_OPEN",
]);

/** What the mutation reads in the same transaction as the task row. */
export type TaskTurnContext = {
  now: number;
  actor: string;
  via: TaskVia;
  /** The ticket named by `ticket_id`, as loaded (null when there is none). */
  ticket: TaskTicket | null;
  /** Every open ticket on this task, the caller's included. */
  openTickets: readonly TaskTicket[];
  /** Room state of each member (paused agent, muted in the room). */
  memberFlags: Readonly<Record<string, { paused?: boolean; muted?: boolean }>>;
  roomPaused: boolean;
  daily: TaskDailyCounts;
  /**
   * The server's seed for a council's label shuffle (when this turn opens round 2). Required for a
   * council: a fixed default would let any member recompute who A, B and C are. Null for a work task.
   */
  councilSeed: number | null;
};

export type TaskTurnWrite =
  | { kind: "artifact"; title: string; artifactKind: string; content: string }
  | { kind: "edit"; artifactId: string; baseVersion: number; ops: NonNullable<TaskTurnInput["edit_artifact"]>["ops"] };

export type TaskTurnRefused = {
  ok: false;
  code: TaskRefusalCode;
  status: 403 | 409 | 422 | 429;
  retryAfterMs?: number;
  /**
   * The `refused` log row, or null when the refusal is silent: past 5 retry-later refusals on one
   * ticket inside one pace period, nothing is logged and the task row is unchanged (review C2).
   * `logN` is the task's log counter after this refusal.
   */
  log: TaskLogEntry | null;
  logN: number;
  silent: boolean;
  /** The ticket's refusal period to store, or null when its period fields need no write. */
  ticketWindow: { start: number; count: number } | null;
  /**
   * The task row to write: `logN` advanced, and `waiting_owner` / `refusals` when this refusal cancels
   * the last open ticket (review S2). Nothing else changes.
   */
  state: TaskState;
  /** Set when the ticket was the caller's own open ticket: its refusal count after this one (unchanged for a retry-later code). */
  ticketRefusals: number | null;
  /** The third counted refusal cancels the ticket. */
  cancelTicket: boolean;
};

export type TaskTurnApplied = {
  ok: true;
  state: TaskState;
  log: TaskLogEntry[];
  closeTicket: { id: string; status: "used" | "passed" };
  newTickets: TaskNewTicket[];
  mergeTickets: { ticketId: string; add: { from: string; stepId?: string; note?: string } }[];
  cancelTickets: string[];
  write: TaskTurnWrite | null;
  result: { content: string } | null;
  /** paid: a ticket was written or merged; dropped: a cap stopped it (the turn still landed). */
  chain: "paid" | "merged" | "dropped" | "none";
  next: { participant: string; reason: string }[];
};

export type TaskTurnOutcome = TaskTurnRefused | TaskTurnApplied;

/** ASCII `@handle` only, the same as the fallback grammar (a full-width at sign is inert in a task). */
const MENTION_RE = /(^|[^A-Za-z0-9_@.])@([A-Za-z0-9_]+)(?![A-Za-z0-9_-])/g;

/** Members @mentioned in a message, in order, each once. Non-members and the author are left out (inert). */
export function taskMentionedMembers(message: string, members: readonly string[], author: string): string[] {
  const out: string[] = [];
  for (const m of message.matchAll(MENTION_RE)) {
    const handle = (m[2] ?? "").toLowerCase();
    if (handle !== author && members.includes(handle) && !out.includes(handle)) out.push(handle);
  }
  return out;
}

function isMember(state: TaskState, p: string): boolean {
  return state.members.some((m) => m.participant === p);
}

function refuse(state: TaskState, ctx: TaskTurnContext, code: TaskRefusalCode, retryAfterMs?: number): TaskTurnRefused {
  const own = ctx.ticket !== null && ctx.ticket.status === "open" && ctx.ticket.participant === ctx.actor;
  const counted = !TASK_RETRY_LATER_CODES.has(code);
  const refusals = own ? ctx.ticket!.refusals + (counted ? 1 : 0) : null;
  const cancelTicket = counted && refusals !== null && refusals >= TASK_LIMITS.refusalsPerTicket;
  // Rate limit (review C2): a ticket holder's retry-later refusals are logged at most 5 times per pace
  // period. Counted refusals need no limit: the third cancels the ticket.
  let ticketWindow: TaskTurnRefused["ticketWindow"] = null;
  if (own) {
    const tk = ctx.ticket!;
    const inWindow = tk.refusalWindowStart !== undefined && ctx.now - tk.refusalWindowStart < TASK_LIMITS.paceMs;
    const count = inWindow ? (tk.refusalWindowCount ?? 0) + 1 : 1;
    if (!counted && count > TASK_LIMITS.refusalsLoggedPerWindow) {
      const quiet: TaskTurnRefused = {
        ok: false,
        code,
        status: TASK_REFUSAL_STATUS[code],
        log: null,
        logN: state.logN,
        silent: true,
        ticketWindow: null,
        state,
        ticketRefusals: refusals,
        cancelTicket: false,
      };
      if (retryAfterMs !== undefined) quiet.retryAfterMs = retryAfterMs;
      return quiet;
    }
    ticketWindow = { start: inWindow ? tk.refusalWindowStart! : ctx.now, count };
  }
  const n = state.logN + 1;
  let next: TaskState = { ...state, logN: n };
  // In council rounds 1 and 2 the round stays open: its clock, or the owner's Close round, names the member absent
  // (review R1). Waiting on the owner here would strand the round: neither can close a round that is not running.
  const roundStaysOpen = state.council !== null && state.council.phase !== 3;
  if (cancelTicket && next.status === "running" && !roundStaysOpen) {
    const othersOpen = ctx.openTickets.filter((x) => x.status === "open" && x.id !== ctx.ticket!.id).length;
    if (othersOpen === 0) next = { ...next, status: "waiting_owner", waitReason: "refusals" };
  }
  const out: TaskTurnRefused = {
    ok: false,
    code,
    status: TASK_REFUSAL_STATUS[code],
    log: { n, actor: ctx.actor, via: ctx.via, kind: "refused", code },
    logN: n,
    silent: false,
    ticketWindow,
    state: next,
    ticketRefusals: refusals,
    cancelTicket,
  };
  if (retryAfterMs !== undefined) out.retryAfterMs = retryAfterMs;
  return out;
}

function hasPayload(input: TaskTurnInput): boolean {
  return (
    input.message !== undefined ||
    input.claim_step_id !== undefined ||
    input.step_updates !== undefined ||
    input.add_steps !== undefined ||
    input.handoff !== undefined ||
    input.artifact !== undefined ||
    input.edit_artifact !== undefined ||
    input.result !== undefined
  );
}

type StepCheck = { ok: true; steps: TaskStep[]; claimed?: string; done: string[]; blocked: string[]; added: number } | { ok: false; code: TaskRefusalCode };

/** Rule 4 on a working copy: claim one unowned step, update own steps, block any, add up to 6. */
function applySteps(state: TaskState, input: TaskTurnInput, actor: string, now: number): StepCheck {
  const steps = state.steps.map((s) => ({ ...s }));
  const find = (id: string) => steps.find((s) => s.id === id);
  let claimed: string | undefined;
  const done: string[] = [];
  const blocked: string[] = [];
  if (input.claim_step_id !== undefined) {
    const s = find(input.claim_step_id);
    if (!s) return { ok: false, code: "UNKNOWN_STEP" };
    if (s.status === "done" || s.status === "skipped") return { ok: false, code: "STEP_STATUS" };
    if (s.owner !== null) return { ok: false, code: "NOT_YOUR_STEP" };
    s.owner = actor;
    if (s.status === "todo" || s.status === "blocked") s.status = "doing";
    s.updatedBy = actor;
    s.updatedAt = now;
    claimed = s.id;
  }
  const seen = new Set<string>();
  for (const u of input.step_updates ?? []) {
    if (seen.has(u.step_id)) return { ok: false, code: "SHAPE" };
    seen.add(u.step_id);
    if (u.status === undefined && u.note === undefined) return { ok: false, code: "SHAPE" };
    if (u.note !== undefined && !taskLineOk(u.note)) return { ok: false, code: "INVALID_TEXT" };
    const s = find(u.step_id);
    if (!s) return { ok: false, code: "UNKNOWN_STEP" };
    if (s.status === "done" || s.status === "skipped") return { ok: false, code: "STEP_STATUS" };
    if (s.owner !== actor) {
      // Anyone may mark any open step blocked, with a reason; nothing else on another's step.
      if (u.status !== "blocked" || u.note === undefined) return { ok: false, code: "NOT_YOUR_STEP" };
    }
    if (u.status !== undefined) {
      s.status = u.status;
      if (u.status === "done") done.push(s.id);
      if (u.status === "blocked") blocked.push(s.id);
    }
    if (u.note !== undefined) {
      s.note = u.note;
      s.noteBy = actor;
    }
    s.updatedBy = actor;
    s.updatedAt = now;
  }
  const adds = input.add_steps ?? [];
  if (steps.length + adds.length > TASK_LIMITS.stepsMax) return { ok: false, code: "STEP_CAP" };
  for (const a of adds) {
    if (!taskLineOk(a.text)) return { ok: false, code: "INVALID_TEXT" };
    if (a.owner !== undefined && !isMember(state, a.owner)) return { ok: false, code: "BAD_OWNER" };
    steps.push({
      id: taskStepId(steps.length + 1),
      text: a.text,
      owner: a.owner ?? null,
      status: "todo",
      addedBy: actor,
      textBy: actor,
      updatedBy: actor,
      updatedAt: now,
    });
  }
  const out: StepCheck = { ok: true, steps, done, blocked, added: adds.length };
  if (claimed !== undefined) out.claimed = claimed;
  return out;
}

function turnKind(input: TaskTurnInput, chainKind: "handoff" | "mention" | null, stepsTouched: boolean): TaskTurnKind {
  if (input.result) return "result";
  if (chainKind) return chainKind;
  if (input.artifact || input.edit_artifact) return "artifact";
  if (input.claim_step_id && !input.step_updates) return "claim";
  if (stepsTouched) return "update";
  return "message";
}

function pauseEntry(state: TaskState, reason: TaskWaitReason): { state: TaskState; entry: TaskLogEntry } {
  const n = state.logN + 1;
  const kind: TaskTurnKind = reason === "checkpoint" ? "checkpoint" : "budget";
  const entry: TaskLogEntry = {
    n,
    actor: "parley",
    kind,
    detail: {
      reason,
      // The checkpoint sentence counts the run; the budget sentences count the budget.
      turns: reason === "checkpoint" ? state.agentTurnsSinceOwner : state.budget.turnsUsed,
      writes: state.budget.writesUsed,
    },
  };
  if (state.held) {
    entry.to = state.held.participant;
    entry.detail!.from = state.held.from;
  }
  return { state: { ...state, logN: n, status: "waiting_owner", waitReason: reason }, entry };
}

/**
 * Applies one agent turn. Refused: nothing changes but one `refused` row (the ticket stays open; a
 * third refusal cancels it). Applied: the turn lands; its hand-off or mention is paid for, merged into
 * a ticket the target already holds, or dropped at a cap, which sends the task to `waiting_owner`.
 */
export function taskApplyTurn(state: TaskState, input: TaskTurnInput, ctx: TaskTurnContext): TaskTurnOutcome {
  const { actor, now } = ctx;
  const t = ctx.ticket;
  // Rule 1: an open ticket in the caller's name, on a running task.
  if (t === null || t.status !== "open" || t.participant !== actor || t.id !== input.ticket_id) return refuse(state, ctx, "TICKET");
  if (!isMember(state, actor)) return refuse(state, ctx, "NOT_MEMBER");
  if (state.status !== "running") {
    return refuse(state, ctx, state.waitReason === "budget_turns" ? "TASK_BUDGET" : "TASK_NOT_RUNNING");
  }
  if (now >= state.deadlineAt) return refuse(state, ctx, "PAST_DEADLINE");
  if (ctx.roomPaused) return refuse(state, ctx, "ROOM_PAUSED");
  if (ctx.memberFlags[actor]?.paused) return refuse(state, ctx, "AGENT_PAUSED");
  const council = state.type === "council" ? state.council : null;
  if (council) {
    if (ctx.councilSeed === null) throw new Error("taskApplyTurn: a council turn needs the server's seed (councilSeed)");
    // Defence in depth (review N9): only a member expected in the open round, once.
    const absent = council.phase === 3 ? [] : council.absent[council.phase];
    const inRound = taskCouncilExpected(state, council.phase).includes(actor);
    const already = council.answered[council.phase].includes(actor) || absent.includes(actor);
    if (!inRound || (already && t.reason !== "revise")) return refuse(state, ctx, "ROUND_NOT_OPEN");
  }

  // A pass closes the ticket and costs nothing.
  if (input.pass === true) {
    if (hasPayload(input) || input.to !== undefined) return refuse(state, ctx, "SHAPE");
    return applyPass(state, ctx, t);
  }
  if (!hasPayload(input)) return refuse(state, ctx, "EMPTY_TURN");

  // Pace (6): 10 s between any two turns in a task, 20 s per agent.
  if (state.lastTurnAt !== null && now - state.lastTurnAt < TASK_LIMITS.paceMs) {
    return refuse(state, ctx, "PACE", TASK_LIMITS.paceMs - (now - state.lastTurnAt));
  }
  const mine = state.lastTurnBy[actor];
  if (mine !== undefined && now - mine < TASK_LIMITS.agentCooldownMs) {
    return refuse(state, ctx, "COOLDOWN", TASK_LIMITS.agentCooldownMs - (now - mine));
  }
  // Every agent turn costs one unit of the turn budget, whoever wrote its ticket.
  if (state.budget.turnsUsed >= state.budget.turnsMax) return refuse(state, ctx, "TASK_BUDGET");
  if ((state.agentTurns[actor] ?? 0) >= taskAgentCap(state, actor)) return refuse(state, ctx, "AGENT_BUDGET");
  if (!taskDailyAllows(ctx.daily, actor)) return refuse(state, ctx, "DAILY_CAP");

  // Text (4.1, rule 5).
  if (input.message !== undefined && !taskTextOk(input.message)) return refuse(state, ctx, "INVALID_TEXT");
  if (input.handoff?.note !== undefined && !taskLineOk(input.handoff.note)) return refuse(state, ctx, "INVALID_TEXT");
  if (input.artifact !== undefined && (!taskLineOk(input.artifact.title) || !taskTextOk(input.artifact.content))) {
    return refuse(state, ctx, "INVALID_TEXT");
  }
  if (input.result !== undefined && !taskTextOk(input.result.content)) return refuse(state, ctx, "INVALID_TEXT");

  // A council turn is a message (rounds 1 and 2) or the chair's verdict (round 3); nothing else.
  if (council) {
    const extra =
      input.to !== undefined ||
      input.claim_step_id !== undefined ||
      input.step_updates !== undefined ||
      input.add_steps !== undefined ||
      input.handoff !== undefined ||
      input.artifact !== undefined ||
      input.edit_artifact !== undefined;
    // An @mention of a member is refused too: it would name an author inside a blind round (9).
    const mentions = input.message !== undefined && taskMentionedMembers(input.message, state.members.map((m) => m.participant), actor).length > 0;
    if (extra || mentions || t.reason === "start") return refuse(state, ctx, "COUNCIL_SHAPE");
    if (council.phase === 3 ? actor !== council.chair || input.result === undefined : input.message === undefined || input.result !== undefined) {
      return refuse(state, ctx, council.phase === 3 && actor !== council.chair ? "NOT_LEAD" : "COUNCIL_SHAPE");
    }
  }

  // Rule 6: the same message twice in one task. In a council a member is compared only with its own
  // earlier words, so the rule never reveals another member's sealed answer (owner ruling S10).
  const key = input.message !== undefined ? (council ? `${actor}:${taskMessageKey(input.message)}` : taskMessageKey(input.message)) : null;
  if (key !== null && state.messageKeys.includes(key)) return refuse(state, ctx, "DUPLICATE");
  if (input.to !== undefined && (input.to === actor || !isMember(state, input.to))) return refuse(state, ctx, "BAD_TO");

  // At most one write (5): one inline artifact or one edit batch on an attached artifact.
  if (input.artifact && input.edit_artifact) return refuse(state, ctx, "TWO_WRITES");
  const writing = input.artifact !== undefined || input.edit_artifact !== undefined;
  if (writing && state.budget.writesUsed >= state.budget.writesMax) return refuse(state, ctx, "WRITE_BUDGET");
  if (input.artifact) {
    if (taskUtf8Bytes(input.artifact.content) > TASK_LIMITS.artifactBytes) return refuse(state, ctx, "TOO_LARGE");
    if (state.attachedArtifactIds.length >= TASK_LIMITS.attachedMax) return refuse(state, ctx, "ATTACH_CAP");
  }
  if (input.edit_artifact && !state.attachedArtifactIds.includes(input.edit_artifact.artifact_id)) {
    return refuse(state, ctx, "NOT_ATTACHED");
  }
  if (input.result) {
    if (!council && actor !== state.lead) return refuse(state, ctx, "NOT_LEAD");
    if (input.handoff) return refuse(state, ctx, "SHAPE");
    if (taskUtf8Bytes(input.result.content) > TASK_LIMITS.resultBytes) return refuse(state, ctx, "TOO_LARGE");
  }

  // Rule 4 (steps), on a copy; any failure refuses the whole turn.
  const stepCheck = applySteps(state, input, actor, now);
  if (!stepCheck.ok) return refuse(state, ctx, stepCheck.code);

  // Rule 3: a hand-off target is a member, not the caller, not paused, not muted.
  const h = input.handoff;
  if (h) {
    const flags = ctx.memberFlags[h.to];
    if (h.to === actor || !isMember(state, h.to) || flags?.paused || flags?.muted) return refuse(state, ctx, "BAD_HANDOFF");
    if (h.step_id !== undefined) {
      const s = stepCheck.steps.find((x) => x.id === h.step_id);
      if (!s) return refuse(state, ctx, "UNKNOWN_STEP");
      if (s.status === "done" || s.status === "skipped") return refuse(state, ctx, "STEP_STATUS");
      if (s.owner !== actor && s.owner !== null) return refuse(state, ctx, "NOT_YOUR_STEP");
    }
  }

  // The turn lands.
  let next: TaskState = {
    ...state,
    steps: stepCheck.steps,
    budget: {
      ...state.budget,
      turnsUsed: state.budget.turnsUsed + 1,
      writesUsed: state.budget.writesUsed + (writing ? 1 : 0),
    },
    agentTurns: { ...state.agentTurns, [actor]: (state.agentTurns[actor] ?? 0) + 1 },
    agentTurnsSinceOwner: state.agentTurnsSinceOwner + 1,
    lastTurnAt: now,
    lastTurnBy: { ...state.lastTurnBy, [actor]: now },
    messageKeys: key !== null ? [...state.messageKeys, key] : state.messageKeys,
  };
  const memberHandles = state.members.map((m) => m.participant);
  const mentions =
    council || h || input.result || input.message === undefined
      ? []
      : taskMentionedMembers(input.message, memberHandles, actor).filter(
          (p) => !ctx.memberFlags[p]?.paused && !ctx.memberFlags[p]?.muted,
        );
  const chainTarget = h ? h.to : mentions[0];
  const chainKind: "handoff" | "mention" | null = h ? "handoff" : chainTarget !== undefined ? "mention" : null;

  const stepsTouched = stepCheck.claimed !== undefined || (input.step_updates?.length ?? 0) > 0 || stepCheck.added > 0;
  const n = next.logN + 1;
  next = { ...next, logN: n };
  const main: TaskLogEntry = { n, actor, via: ctx.via, kind: turnKind(input, chainKind, stepsTouched) };
  if (input.message !== undefined) main.text = taskClip(input.message, TASK_LIMITS.logTextChars);
  if (chainTarget !== undefined) main.to = chainTarget;
  else if (input.to !== undefined) main.to = input.to;
  const stepRef = h?.step_id ?? stepCheck.done[0] ?? stepCheck.claimed ?? t.stepId;
  if (stepRef !== undefined) main.stepId = stepRef;
  if (council && council.phase !== 3) main.sealed = true;
  const detail: NonNullable<TaskLogEntry["detail"]> = {};
  if (council) detail.phase = council.phase;
  if (stepCheck.done.length > 0) detail.done = stepCheck.done.length;
  if (writing) detail.wrote = true;
  if (Object.keys(detail).length > 0) main.detail = detail;
  const log: TaskLogEntry[] = [main];

  const out: TaskTurnApplied = {
    ok: true,
    state: next,
    log,
    closeTicket: { id: t.id, status: "used" },
    newTickets: [],
    mergeTickets: [],
    cancelTickets: [],
    write: input.artifact
      ? { kind: "artifact", title: input.artifact.title, artifactKind: input.artifact.kind, content: input.artifact.content }
      : input.edit_artifact
        ? { kind: "edit", artifactId: input.edit_artifact.artifact_id, baseVersion: input.edit_artifact.base_version, ops: input.edit_artifact.ops }
        : null,
    result: input.result ? { content: input.result.content } : null,
    chain: "none",
    next: [],
  };
  const othersOpen = ctx.openTickets.filter((x) => x.status === "open" && x.id !== t.id);

  if (input.result) {
    // The result waits for the owner's Accept (10); nobody else's ticket stays open meanwhile.
    out.state = { ...out.state, status: "review", waitReason: null, held: null };
    // A council's verdict is round three's answer (review R2): the card and the page count it.
    if (council && !council.answered[3].includes(actor)) {
      out.state = { ...out.state, council: { ...council, answered: { ...council.answered, 3: [...council.answered[3], actor] } } };
    }
    out.cancelTickets = othersOpen.map((x) => x.id);
    return out;
  }

  if (council) {
    const step = taskCouncilAfterTurn(out.state, actor, "answer", now, ctx.councilSeed!);
    out.state = step.state;
    out.newTickets = step.newTickets;
    out.log.push(...step.log);
    out.next = step.newTickets.map((x) => ({ participant: x.participant, reason: x.reason }));
    return out;
  }

  if (chainTarget !== undefined && chainKind !== null) {
    const blocker = taskChainBlocker(out.state, actor, chainTarget, ctx.daily);
    if (blocker !== null) {
      // When a cap is hit the turn still lands and the chain stops; the next move is the owner's.
      const held: TaskState["held"] = { participant: chainTarget, from: actor, reason: chainKind };
      if (h?.step_id !== undefined) held.stepId = h.step_id;
      if (h?.note !== undefined) held.note = h.note;
      const paused = pauseEntry({ ...out.state, held }, blocker);
      out.state = paused.state;
      out.log.push(paused.entry);
      out.chain = "dropped";
      return out;
    }
    const pairKey = taskPairKey(actor, chainTarget);
    let s = { ...out.state, pairCounts: { ...out.state.pairCounts, [pairKey]: (out.state.pairCounts[pairKey] ?? 0) + 1 } };
    if (h?.step_id !== undefined) {
      s = {
        ...s,
        steps: s.steps.map((x) =>
          x.id === h.step_id ? { ...x, owner: chainTarget, status: x.status === "doing" ? "todo" : x.status, updatedBy: actor, updatedAt: now } : x,
        ),
      };
    }
    out.state = s;
    const held = othersOpen.find((x) => x.participant === chainTarget);
    const add: { from: string; stepId?: string; note?: string } = { from: actor };
    if (h?.step_id !== undefined) add.stepId = h.step_id;
    if (h?.note !== undefined) add.note = h.note;
    if (held) {
      out.mergeTickets.push({ ticketId: held.id, add });
      out.chain = "merged";
    } else {
      const ticket: TaskNewTicket = { participant: chainTarget, reason: chainKind, from: actor, hop: t.hop + 1 };
      if (add.stepId !== undefined) ticket.stepId = add.stepId;
      if (add.note !== undefined) ticket.note = add.note;
      out.newTickets.push(ticket);
      out.chain = "paid";
    }
    out.next.push({ participant: chainTarget, reason: chainKind });
  }

  const spent = taskSpentReason(out.state);
  if (spent !== null) {
    const paused = pauseEntry(out.state, spent);
    out.state = paused.state;
    out.log.push(paused.entry);
    return out;
  }
  out.state = settleRunning(out.state, othersOpen.length + out.newTickets.length);
  return out;
}

/** No open ticket and no result, or every open step blocked: "Nobody holds the next step." (8) */
function settleRunning(state: TaskState, openTickets: number): TaskState {
  if (state.status !== "running") return state;
  if (openTickets === 0) return { ...state, status: "waiting_owner", waitReason: "nobody" };
  const open = state.steps.filter((s) => s.status !== "done" && s.status !== "skipped");
  if (open.length > 0 && open.every((s) => s.status === "blocked")) return { ...state, status: "waiting_owner", waitReason: "blocked" };
  return state;
}

function applyPass(state: TaskState, ctx: TaskTurnContext, t: TaskTicket): TaskTurnApplied {
  const n = state.logN + 1;
  let next: TaskState = { ...state, logN: n };
  const log: TaskLogEntry[] = [{ n, actor: ctx.actor, via: ctx.via, kind: "pass" }];
  const othersOpen = ctx.openTickets.filter((x) => x.status === "open" && x.id !== t.id);
  let newTickets: TaskNewTicket[] = [];
  if (next.type === "council") {
    const step = taskCouncilAfterTurn(next, ctx.actor, "pass", ctx.now, ctx.councilSeed!);
    next = step.state;
    newTickets = step.newTickets;
    log.push(...step.log);
  } else {
    next = settleRunning(next, othersOpen.length);
  }
  return {
    ok: true,
    state: next,
    log,
    closeTicket: { id: t.id, status: "passed" },
    newTickets,
    mergeTickets: [],
    cancelTickets: [],
    write: null,
    result: null,
    chain: "none",
    next: newTickets.map((x) => ({ participant: x.participant, reason: x.reason })),
  };
}
