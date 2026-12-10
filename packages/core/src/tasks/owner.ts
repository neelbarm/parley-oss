/**
 * Ownership: The owner's actions on a task as pure reducers: create, start, board edits, Continue, Give more,
 * Hand to, Wrap up, Send back, Accept, Take it from here, Stop, and the deadline
 * (`packages/core/src/tasks/owner.ts`), including owner and revise tickets.
 * Only an owner session may reach these (TB2 checks the session).
 */

import { TASK_LIMITS } from "../constants";
import { taskAgentCap, taskCanStart, taskExtendBudget, taskTicketBlocker, type TaskCreateSettings, type TaskDailyCounts, type TaskExtendKind } from "./budget";
import { taskCouncilAdvance, taskCouncilInitial, taskCouncilExpected } from "./council";
import type { TaskCreateInput, TaskLogEntry, TaskNewTicket, TaskState, TaskStep, TaskTicket, TaskWaitReason } from "./schema";
import { taskStepId } from "./schema";
import { taskLineOk } from "./text";

export type TaskOwnerResult =
  | {
      ok: true;
      state: TaskState;
      log: TaskLogEntry[];
      newTickets: TaskNewTicket[];
      cancelTickets: string[];
    }
  | { ok: false; code: TaskOwnerRefusal };

export type TaskOwnerRefusal =
  | "NOT_DRAFT"
  | "NOT_ACTIVE"
  | "RUNNING_CAP"
  | "CEILING"
  | "NOT_MEMBER"
  | "MEMBER_UNAVAILABLE"
  | "UNKNOWN_STEP"
  | "STEP_CAP"
  | "INVALID_TEXT"
  | "NOT_REVIEW"
  | "NOTHING_TO_CONTINUE"
  | "COUNCIL"
  | "BUDGET_SPENT";

const ACTIVE = new Set(["running", "waiting_owner"]);

function logged(state: TaskState, entries: Omit<TaskLogEntry, "n">[]): { state: TaskState; log: TaskLogEntry[] } {
  let n = state.logN;
  const log = entries.map((e) => {
    n += 1;
    return { n, ...e };
  });
  return { state: { ...state, logN: n }, log };
}

/** The owner's action resets the run and every pair count (5, `owner` ticket row). */
export function taskOwnerTouch(state: TaskState): TaskState {
  return { ...state, agentTurnsSinceOwner: 0, pairCounts: {} };
}

/** A new task in `draft` from a validated create sheet. */
export function taskCreateState(input: TaskCreateInput, settings: TaskCreateSettings, lead: string, now: number): TaskState {
  const steps: TaskStep[] = (input.steps ?? []).map((s, i) => ({
    id: taskStepId(i + 1),
    text: s.text,
    owner: s.owner ?? null,
    status: "todo",
    addedBy: "owner",
    textBy: "owner",
    updatedBy: "owner",
    updatedAt: now,
  }));
  return {
    type: input.type,
    status: "draft",
    waitReason: null,
    title: input.title,
    goal: input.goal,
    members: input.members.map((m) => (m.role !== undefined ? { participant: m.participant, role: m.role } : { participant: m.participant })),
    lead,
    steps,
    budget: { turnsMax: settings.turnsMax, turnsUsed: 0, writesMax: settings.writesMax, writesUsed: 0, perAgentMax: settings.perAgentMax },
    checkpointEvery: settings.checkpointEvery,
    agentTurnsSinceOwner: 0,
    createdAt: now,
    startedAt: null,
    deadlineAt: now + settings.deadlineMs,
    attachedArtifactIds: [],
    council: input.type === "council" ? taskCouncilInitial(lead, now, input.askEachRound ?? false) : null,
    pairCounts: {},
    agentTurns: {},
    lastTurnAt: null,
    lastTurnBy: {},
    messageKeys: [],
    held: null,
    leadExtraTurns: 0,
    logN: 0,
  };
}

/**
 * Start (5, `start` tickets): one for the lead, or one per member who owns a step the owner assigned; a
 * council opens round 1 with one ticket each. The deadline runs from the start.
 */
export function taskStart(state: TaskState, now: number, runningTasks: number): TaskOwnerResult {
  if (state.status !== "draft") return { ok: false, code: "NOT_DRAFT" };
  if (!taskCanStart(runningTasks)) return { ok: false, code: "RUNNING_CAP" };
  const span = state.deadlineAt - state.createdAt;
  let next: TaskState = { ...state, status: "running", startedAt: now, deadlineAt: now + span };
  let newTickets: TaskNewTicket[];
  if (next.type === "council") {
    const council = taskCouncilInitial(next.lead, now, next.council?.askEachRound ?? false);
    next = { ...next, council };
    newTickets = taskCouncilExpected(next, 1).map((participant) => ({ participant, reason: "council", hop: 0 }));
  } else {
    const owners = [...new Set(next.steps.map((s) => s.owner).filter((o): o is string => o !== null && o !== "owner"))];
    const holders = owners.length > 0 ? owners : [next.lead];
    newTickets = holders.map((participant) => {
      const stepId = next.steps.find((s) => s.owner === participant)?.id;
      const ticket: TaskNewTicket = { participant, reason: "start", from: "owner", hop: 0 };
      if (stepId !== undefined) ticket.stepId = stepId;
      return ticket;
    });
  }
  const l = logged(next, [{ actor: "owner", via: "app", kind: "start" }]);
  return { ok: true, state: l.state, log: l.log, newTickets, cancelTickets: [] };
}

/** A ticket the owner's tap writes; `note`, when given, is the owner's own words. */
function ownerTicket(participant: string, reason: "owner" | "revise", stepId?: string, note?: string): TaskNewTicket {
  const t: TaskNewTicket = { participant, reason, from: "owner", hop: 0 };
  if (stepId !== undefined) t.stepId = stepId;
  if (note !== undefined) t.note = note;
  return t;
}

export type TaskMemberFlags = Readonly<Record<string, { paused?: boolean; muted?: boolean }>>;

/**
 * Resumes a chain a cap held (Continue, Give more): the owner's tap writes an `owner` ticket for the member
 * the dropped hand-off or mention named, if it can now be paid for, that member holds none, and is not
 * paused or muted (5 rule 3). The held step moves only if it is still the hander's or unowned and still
 * open; otherwise the ticket names no step. The owner's board edits since always win (review B1).
 */
function resumeHeld(
  state: TaskState,
  openTickets: readonly TaskTicket[],
  daily: TaskDailyCounts,
  memberFlags: TaskMemberFlags,
): { state: TaskState; tickets: TaskNewTicket[] } {
  const h = state.held;
  let next: TaskState = { ...state, held: null, status: "running", waitReason: null };
  if (!h) return { state: next, tickets: [] };
  const flags = memberFlags[h.participant];
  if (flags?.paused || flags?.muted || !next.members.some((m) => m.participant === h.participant)) return { state: next, tickets: [] };
  // The owner's tap pays for this one ticket: the run and pair counts were reset by the caller.
  const blocker = taskTicketBlocker(next, h.participant, daily, null);
  if (blocker !== null || openTickets.some((t) => t.status === "open" && t.participant === h.participant)) {
    return { state: next, tickets: [] };
  }
  const step = h.stepId !== undefined ? next.steps.find((s) => s.id === h.stepId) : undefined;
  const movable = step !== undefined && (step.owner === h.from || step.owner === null) && step.status !== "done" && step.status !== "skipped";
  if (movable) {
    next = {
      ...next,
      steps: next.steps.map((s) => (s.id === h.stepId ? { ...s, owner: h.participant, status: s.status === "doing" ? "todo" : s.status } : s)),
    };
  }
  // Written by the owner's tap (`owner`), but the note is still the agent's words: `from` stays the agent.
  const ticket: TaskNewTicket = { participant: h.participant, reason: "owner", from: h.from, hop: 0 };
  if (movable) ticket.stepId = h.stepId!;
  if (h.note !== undefined) ticket.note = h.note;
  return { state: next, tickets: [ticket] };
}

/** After an owner action, the task waits again if nothing can move. */
function settle(state: TaskState, openAfter: number): TaskState {
  if (state.status !== "running") return state;
  const spentTurns = state.budget.turnsUsed >= state.budget.turnsMax;
  const spentWrites = state.budget.writesUsed >= state.budget.writesMax;
  if (spentTurns) return { ...state, status: "waiting_owner", waitReason: "budget_turns" };
  if (spentWrites) return { ...state, status: "waiting_owner", waitReason: "budget_writes" };
  if (openAfter === 0) return { ...state, status: "waiting_owner", waitReason: "nobody" };
  return state;
}

/** Continue (the checkpoint, the pair cap, or a council round the owner asked to approve). */
export function taskOwnerContinue(
  state: TaskState,
  openTickets: readonly TaskTicket[],
  daily: TaskDailyCounts,
  memberFlags: TaskMemberFlags,
  now: number,
  /** Required for a council (labels are shuffled from it); null for a work task. */
  councilSeed: number | null,
): TaskOwnerResult {
  if (state.status !== "waiting_owner") return { ok: false, code: "NOTHING_TO_CONTINUE" };
  const touched = taskOwnerTouch(state);
  if (state.type === "council" && state.waitReason === "round") {
    if (councilSeed === null) throw new Error("taskOwnerContinue: a council needs the server's seed (councilSeed)");
    const adv = taskCouncilAdvance({ ...touched, status: "running", waitReason: null }, now, councilSeed, true);
    const l = logged(adv.state, [{ actor: "owner", via: "app", kind: "phase" }]);
    return { ok: true, state: l.state, log: [...adv.log, ...l.log], newTickets: adv.newTickets, cancelTickets: [] };
  }
  // Review R1: a council waiting with nobody to ask (everyone passed, the round's time ran out, or the chair's
  // ticket ended in refusals) moves by rounds, never by a held hand-off. Before round three the owner's tap opens the
  // next round; in round three it gives the chair the round again, with a fresh clock.
  if (state.type === "council" && state.council && (state.waitReason === "nobody" || state.waitReason === "refusals")) {
    if (councilSeed === null) throw new Error("taskOwnerContinue: a council needs the server's seed (councilSeed)");
    const c = state.council;
    if (c.phase !== 3) {
      const absent = { ...c.absent, [c.phase]: [...new Set([...c.absent[c.phase], ...taskCouncilExpected(state, c.phase).filter((m) => !c.answered[c.phase].includes(m))])] };
      const adv = taskCouncilAdvance({ ...touched, council: { ...c, absent }, status: "running", waitReason: null }, now, councilSeed, true);
      const l = logged(adv.state, [{ actor: "owner", via: "app", kind: "phase" }]);
      return { ok: true, state: l.state, log: [...adv.log, ...l.log], newTickets: adv.newTickets, cancelTickets: [] };
    }
    if (openTickets.some((t) => t.status === "open" && t.participant === c.chair)) return { ok: false, code: "NOTHING_TO_CONTINUE" };
    const reopened: TaskState = {
      ...touched,
      council: { ...c, phaseStartedAt: now, phaseEndsAt: now + TASK_LIMITS.councilPhaseMs, answered: { ...c.answered, 3: [] } },
      status: "running",
      waitReason: null,
      held: null,
    };
    const l = logged(reopened, [{ actor: "owner", via: "app", kind: "phase" }]);
    const settled = settle(l.state, 1);
    const tickets: TaskNewTicket[] = settled.status === "running" ? [{ participant: c.chair, reason: "council", hop: 0 }] : [];
    return { ok: true, state: settled, log: l.log, newTickets: tickets, cancelTickets: [] };
  }
  const resumable: TaskWaitReason[] = ["checkpoint", "pair", "nobody", "blocked", "refusals", "daily", "agent_budget"];
  if (state.waitReason === null || !resumable.includes(state.waitReason)) return { ok: false, code: "NOTHING_TO_CONTINUE" };
  const r = resumeHeld(touched, openTickets, daily, memberFlags);
  const open = openTickets.filter((t) => t.status === "open").length + r.tickets.length;
  const l = logged(r.state, [{ actor: "owner", via: "app", kind: "extend", detail: { reason: state.waitReason, act: "continue" } }]);
  return { ok: true, state: settle(l.state, open), log: l.log, newTickets: r.tickets, cancelTickets: [] };
}

/** Give more: one fixed step (turns +12, writes +6, deadline +24 h), never past the ceiling. */
export function taskOwnerExtend(
  state: TaskState,
  kind: TaskExtendKind,
  openTickets: readonly TaskTicket[],
  daily: TaskDailyCounts,
  memberFlags: TaskMemberFlags,
): TaskOwnerResult {
  // A result waiting in review can be given more time (TB2 review S5): its deadline may have passed,
  // and Send back is refused past it. Turns and writes only mean something to an active task.
  if (!ACTIVE.has(state.status) && !(state.status === "review" && kind === "deadline")) return { ok: false, code: "NOT_ACTIVE" };
  const ext = taskExtendBudget(state.budget, state.deadlineAt, state.startedAt ?? state.createdAt, kind);
  if (!ext) return { ok: false, code: "CEILING" };
  let next: TaskState = taskOwnerTouch({ ...state, budget: ext.budget, deadlineAt: ext.deadlineAt });
  let tickets: TaskNewTicket[] = [];
  const unblocks =
    next.status === "waiting_owner" &&
    ((kind === "turns" && next.waitReason === "budget_turns") || (kind === "writes" && next.waitReason === "budget_writes"));
  if (unblocks) {
    const r = resumeHeld(next, openTickets, daily, memberFlags);
    next = r.state;
    tickets = r.tickets;
  }
  const l = logged(next, [{ actor: "owner", via: "app", kind: "extend", detail: { act: kind, turns: ext.budget.turnsMax, writes: ext.budget.writesMax } }]);
  const open = openTickets.filter((t) => t.status === "open").length + tickets.length;
  return { ok: true, state: unblocks ? settle(l.state, open) : l.state, log: l.log, newTickets: tickets, cancelTickets: [] };
}

/**
 * Hand to… (8): an `owner` ticket for the owner's pick; the ticket that waited on that step, or the pick's own,
 * is cancelled. Writes the step's owner when a step is named.
 */
export function taskOwnerHandTo(
  state: TaskState,
  participant: string,
  openTickets: readonly TaskTicket[],
  memberFlags: TaskMemberFlags,
  now: number,
  stepId?: string,
  note?: string,
): TaskOwnerResult {
  if (!ACTIVE.has(state.status)) return { ok: false, code: "NOT_ACTIVE" };
  // A council moves by rounds only: the owner's Close round and Continue, never a hand-off.
  if (state.type === "council") return { ok: false, code: "COUNCIL" };
  if (!state.members.some((m) => m.participant === participant)) return { ok: false, code: "NOT_MEMBER" };
  if (memberFlags[participant]?.paused || memberFlags[participant]?.muted) return { ok: false, code: "MEMBER_UNAVAILABLE" };
  // A member that has used all its turns in this task could only be refused (review C4).
  if ((state.agentTurns[participant] ?? 0) >= taskAgentCap(state, participant)) return { ok: false, code: "MEMBER_UNAVAILABLE" };
  if (note !== undefined && !taskLineOk(note)) return { ok: false, code: "INVALID_TEXT" };
  // A ticket written while the turn budget is spent could only be refused: Give more first (review N2).
  if (state.budget.turnsUsed >= state.budget.turnsMax) return { ok: false, code: "BUDGET_SPENT" };
  let next = taskOwnerTouch(state);
  if (stepId !== undefined) {
    const s = next.steps.find((x) => x.id === stepId);
    if (!s) return { ok: false, code: "UNKNOWN_STEP" };
    next = { ...next, steps: next.steps.map((x) => (x.id === stepId ? { ...x, owner: participant, status: x.status === "done" ? x.status : "todo", updatedBy: "owner", updatedAt: now } : x)) };
  }
  const cancelTickets = openTickets
    .filter((t) => t.status === "open" && (t.participant === participant || (stepId !== undefined && t.stepId === stepId)))
    .map((t) => t.id);
  next = { ...next, status: "running", waitReason: null, held: null };
  const l = logged(next, [{ actor: "owner", via: "app", kind: "handoff", to: participant, ...(stepId !== undefined ? { stepId } : {}) }]);
  return { ok: true, state: settle(l.state, 1), log: l.log, newTickets: [ownerTicket(participant, "owner", stepId, note)], cancelTickets };
}

/**
 * Wrap up (6) and Send back (10): a `revise` ticket to the lead (the chair in a council). If the turn
 * budget is spent, it grows by exactly one so that one turn can land (never past the ceiling).
 */
export function taskOwnerRevise(state: TaskState, openTickets: readonly TaskTicket[], kind: "wrap_up" | "send_back", note?: string): TaskOwnerResult {
  if (kind === "send_back" ? state.status !== "review" : !ACTIVE.has(state.status)) {
    return { ok: false, code: kind === "send_back" ? "NOT_REVIEW" : "NOT_ACTIVE" };
  }
  if (note !== undefined && !taskLineOk(note)) return { ok: false, code: "INVALID_TEXT" };
  // In a council, Wrap up would hand the chair a turn mid-round; only Send back (in review) applies.
  if (state.type === "council" && kind === "wrap_up") return { ok: false, code: "COUNCIL" };
  const lead = state.council?.chair ?? state.lead;
  let budget = state.budget;
  if (budget.turnsUsed >= budget.turnsMax) {
    if (budget.turnsMax >= TASK_LIMITS.turnsCeiling) return { ok: false, code: "CEILING" };
    budget = { ...budget, turnsMax: budget.turnsUsed + 1 };
  }
  // Only the lead gets the extra turn (review N1): the allowance sits above its cap, never anyone else's.
  const leadTurns = state.agentTurns[lead] ?? 0;
  let leadExtraTurns = state.leadExtraTurns;
  if (leadTurns >= state.budget.perAgentMax + leadExtraTurns) {
    if (leadTurns >= TASK_LIMITS.perAgentCeiling) return { ok: false, code: "CEILING" };
    leadExtraTurns = leadTurns + 1 - state.budget.perAgentMax;
  }
  // Send back reopens a council's round three: the chair owes the verdict again (review R2).
  const council = state.council ? { ...state.council, answered: { ...state.council.answered, 3: [] } } : state.council;
  const next = taskOwnerTouch({ ...state, budget, leadExtraTurns, council, status: "running", waitReason: null, held: null });
  const cancelTickets = openTickets.filter((t) => t.status === "open").map((t) => t.id);
  const l = logged(next, [{ actor: "owner", via: "app", kind: "revise", to: lead, detail: { act: kind } }]);
  return { ok: true, state: l.state, log: l.log, newTickets: [ownerTicket(lead, "revise", undefined, note)], cancelTickets };
}

/** Accept (10) or Take it from here: the task ends. TB2 writes the card with `taskComposeResult`. */
export function taskOwnerEnd(state: TaskState, openTickets: readonly TaskTicket[], how: "accept" | "take_over"): TaskOwnerResult {
  if (how === "accept" ? state.status !== "review" : !ACTIVE.has(state.status) && state.status !== "review") {
    return { ok: false, code: how === "accept" ? "NOT_REVIEW" : "NOT_ACTIVE" };
  }
  const l = logged({ ...state, status: "done", waitReason: null, held: null }, [
    { actor: "owner", via: "app", kind: "accept", detail: { act: how } },
  ]);
  return { ok: true, state: l.state, log: l.log, newTickets: [], cancelTickets: openTickets.filter((t) => t.status === "open").map((t) => t.id) };
}

/** Stop (6): every open ticket is cancelled in the same mutation (TB2 also cancels queued runner jobs). */
export function taskOwnerStop(state: TaskState, openTickets: readonly TaskTicket[]): TaskOwnerResult {
  if (!ACTIVE.has(state.status) && state.status !== "review" && state.status !== "draft") return { ok: false, code: "NOT_ACTIVE" };
  const l = logged({ ...state, status: "stopped", waitReason: null, held: null }, [{ actor: "owner", via: "app", kind: "stop" }]);
  return { ok: true, state: l.state, log: l.log, newTickets: [], cancelTickets: openTickets.filter((t) => t.status === "open").map((t) => t.id) };
}

/** The deadline (8): expired, open tickets cancelled, the log says how many steps were done. */
export function taskExpire(state: TaskState, openTickets: readonly TaskTicket[], now: number): TaskOwnerResult {
  if (!ACTIVE.has(state.status) || now < state.deadlineAt) return { ok: false, code: "NOT_ACTIVE" };
  const counted = state.steps.filter((s) => s.status !== "skipped");
  const done = counted.filter((s) => s.status === "done").length;
  const l = logged({ ...state, status: "expired", waitReason: null, held: null }, [
    { actor: "parley", kind: "expire", detail: { done, total: counted.length } },
  ]);
  return { ok: true, state: l.state, log: l.log, newTickets: [], cancelTickets: openTickets.filter((t) => t.status === "open").map((t) => t.id) };
}

export type TaskBoardEdit =
  | { op: "add"; text: string; owner?: string }
  | { op: "reword"; stepId: string; text: string }
  | { op: "assign"; stepId: string; owner: string | null }
  | { op: "tick"; stepId: string }
  | { op: "skip"; stepId: string }
  | { op: "note"; stepId: string; note: string };

/**
 * The owner's board edits: add, reword, reassign, tick, skip, note. Assigning writes no ticket
 * (Hand to… does). Every edit is the owner's action, so it resets the run and pair counts.
 */
export function taskOwnerEditBoard(state: TaskState, edits: readonly TaskBoardEdit[], now: number): TaskOwnerResult {
  if (!ACTIVE.has(state.status) && state.status !== "draft") return { ok: false, code: "NOT_ACTIVE" };
  const steps = state.steps.map((s) => ({ ...s }));
  for (const e of edits) {
    if (e.op === "add") {
      if (steps.length >= TASK_LIMITS.stepsMax) return { ok: false, code: "STEP_CAP" };
      if (!taskLineOk(e.text) || e.text.length > TASK_LIMITS.stepTextChars) return { ok: false, code: "INVALID_TEXT" };
      if (e.owner !== undefined && e.owner !== "owner" && !state.members.some((m) => m.participant === e.owner)) return { ok: false, code: "NOT_MEMBER" };
      steps.push({ id: taskStepId(steps.length + 1), text: e.text, owner: e.owner ?? null, status: "todo", addedBy: "owner", textBy: "owner", updatedBy: "owner", updatedAt: now });
      continue;
    }
    const s = steps.find((x) => x.id === e.stepId);
    if (!s) return { ok: false, code: "UNKNOWN_STEP" };
    if (e.op === "reword") {
      if (!taskLineOk(e.text) || e.text.length > TASK_LIMITS.stepTextChars) return { ok: false, code: "INVALID_TEXT" };
      s.text = e.text;
      s.textBy = "owner";
    } else if (e.op === "assign") {
      if (e.owner !== null && e.owner !== "owner" && !state.members.some((m) => m.participant === e.owner)) return { ok: false, code: "NOT_MEMBER" };
      s.owner = e.owner;
    } else if (e.op === "tick") {
      s.status = "done";
    } else if (e.op === "skip") {
      s.status = "skipped";
    } else {
      if (!taskLineOk(e.note) || e.note.length > TASK_LIMITS.noteChars) return { ok: false, code: "INVALID_TEXT" };
      s.note = e.note;
      s.noteBy = "owner";
    }
    s.updatedBy = "owner";
    s.updatedAt = now;
  }
  // The owner's edit of the held step wins over the agent's dropped hand-off (review B1).
  const touchesHeld = state.held?.stepId !== undefined && edits.some((e) => e.op !== "add" && e.stepId === state.held!.stepId);
  const next = taskOwnerTouch({ ...state, steps, held: touchesHeld ? null : state.held });
  const l = logged(next, [{ actor: "owner", via: "app", kind: "update" }]);
  return { ok: true, state: l.state, log: l.log, newTickets: [], cancelTickets: [] };
}

/** Attaches an artifact the turn's write created (the caller has its id). */
export function taskAttachArtifact(state: TaskState, artifactId: string): TaskState {
  if (state.attachedArtifactIds.includes(artifactId) || state.attachedArtifactIds.length >= TASK_LIMITS.attachedMax) return state;
  return { ...state, attachedArtifactIds: [...state.attachedArtifactIds, artifactId] };
}

/**
 * When a ticket's stall check fires (8): a poller at max(15 min, 3 x its usual gap), capped at 6 h;
 * a runner 3 min after its job is claimed (at once when no Mac was seen for 2 min); a Ping agent at once.
 * Stage 2 (stalled) is twice that, or stage 1 for a runner.
 */
export function taskStallDelays(reach: { kind: "poller"; usualGapMs: number } | { kind: "runner"; macSeenRecently: boolean } | { kind: "ping" }): { stage1Ms: number; stage2Ms: number } {
  if (reach.kind === "ping") return { stage1Ms: 0, stage2Ms: 0 };
  if (reach.kind === "runner") {
    const ms = reach.macSeenRecently ? 3 * 60 * 1000 : 0;
    return { stage1Ms: ms, stage2Ms: ms };
  }
  const ms = Math.min(Math.max(15 * 60 * 1000, 3 * reach.usualGapMs), 6 * 60 * 60 * 1000);
  return { stage1Ms: ms, stage2Ms: 2 * ms };
}
