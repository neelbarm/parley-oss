/**
 * Ownership: Parley's sentences about a task: the log line per turn, the server-written summary, the
 * card's "now" line, the paused title, Needs-you rows and the budget line
 * (`packages/core/src/tasks/sentences.ts`). Agent words never enter these;
 * they are shown separately, quoted and attributed.
 */

import { PARTICIPANT_DEFAULTS } from "../constants";
import { TASK_COPY } from "../copy";
import type { TaskLogEntry, TaskState, TaskTurnKind, TaskWaitReason } from "./schema";
import { taskStepNumber } from "./schema";
import { taskOneLine } from "./text";

/** Fills `{slot}`s; a missing slot becomes an empty string. */
export function taskFill(template: string, vars: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = vars[k];
    return v === undefined ? "" : String(v);
  });
}

const RUNNER_NAMES: Readonly<Record<string, string>> = { claude: "Claude", codex: "Codex", gemini: "Gemini", copilot: "Copilot" };

/** Display name for a member handle; "You" for the owner, "Parley" for Parley. */
export function taskName(handle: string, names?: Readonly<Record<string, string>>): string {
  if (handle === "owner") return TASK_COPY.you;
  if (handle === "parley") return TASK_COPY.parley;
  const given = names?.[handle];
  if (given !== undefined) return taskOneLine(given, 40);
  const known = (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[handle]?.displayName ?? RUNNER_NAMES[handle];
  return known ?? handle.charAt(0).toUpperCase() + handle.slice(1);
}

/** "Claude, Codex and Muse". */
export function taskNameList(handles: readonly string[], names?: Readonly<Record<string, string>>): string {
  const ns = handles.map((h) => taskName(h, names));
  if (ns.length <= 1) return ns.join("");
  return `${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`;
}

function stepNo(id: string | undefined): string {
  return id === undefined ? "" : String(taskStepNumber(id));
}

type LogCtx = { state: TaskState; names?: Readonly<Record<string, string>> };
type LogFn = (e: TaskLogEntry, c: LogCtx) => string;

const L = TASK_COPY.log;

function pausedSentence(e: TaskLogEntry, c: LogCtx): string {
  const reason = e.detail?.reason;
  // Names come from the row itself, never from live state (the held chain is gone after Continue).
  const vars = {
    turns: e.detail?.turns ?? 0,
    writes: e.detail?.writes ?? 0,
    from: e.detail?.from !== undefined ? taskName(e.detail.from, c.names) : "",
    to: e.to !== undefined ? taskName(e.to, c.names) : "",
  };
  switch (reason) {
    case "budget_turns":
      return taskFill(L.pausedTurns, vars);
    case "budget_writes":
      return taskFill(L.pausedWrites, vars);
    case "checkpoint":
      return taskFill(L.pausedCheckpoint, vars);
    case "pair":
      return taskFill(L.pausedPair, vars);
    case "agent_budget":
      return taskFill(L.pausedAgentBudget, vars);
    case "daily":
      return taskFill(L.pausedDaily, vars);
    default:
      return L.pausedNobody;
  }
}

/** One sentence per log kind (exhaustive: a new kind fails to compile until it has words). */
const LOG_SENTENCES: Readonly<Record<TaskTurnKind, LogFn>> = {
  start: (e, c) => taskFill(L.start, { name: taskName(e.actor, c.names), members: taskNameList(c.state.members.map((m) => m.participant), c.names) }),
  claim: (e, c) => taskFill(L.claim, { name: taskName(e.actor, c.names), step: stepNo(e.stepId) }),
  update: (e, c) => {
    const name = taskName(e.actor, c.names);
    if (e.actor === "owner") return L.ownerEdit;
    if ((e.detail?.done ?? 0) > 0 && e.stepId !== undefined) return taskFill(L.finished, { name, step: stepNo(e.stepId) });
    return e.stepId !== undefined ? taskFill(L.update, { name, step: stepNo(e.stepId) }) : taskFill(L.updateNoStep, { name });
  },
  handoff: (e, c) => {
    const to = taskName(e.to ?? "", c.names);
    if (e.actor === "owner") return e.stepId !== undefined ? taskFill(L.ownerHandTo, { step: stepNo(e.stepId), to }) : taskFill(L.ownerHandToNoStep, { to });
    const name = taskName(e.actor, c.names);
    return e.stepId !== undefined ? taskFill(L.handoff, { name, step: stepNo(e.stepId), to }) : taskFill(L.handoffNoStep, { name, to });
  },
  mention: (e, c) => {
    const name = taskName(e.actor, c.names);
    const to = taskName(e.to ?? "", c.names);
    return (e.detail?.done ?? 0) > 0 && e.stepId !== undefined
      ? taskFill(L.finishedAndMentioned, { name, step: stepNo(e.stepId), to })
      : taskFill(L.mention, { name, to });
  },
  message: (e, c) => {
    const name = taskName(e.actor, c.names);
    if (e.detail?.phase === 1) return taskFill(L.answer, { name });
    if (e.detail?.phase === 2) return taskFill(L.critique, { name });
    return e.to !== undefined ? taskFill(L.messageTo, { name, to: taskName(e.to, c.names) }) : taskFill(L.message, { name });
  },
  artifact: (e, c) => taskFill(L.artifact, { name: taskName(e.actor, c.names) }),
  pass: (e, c) => taskFill(L.pass, { name: taskName(e.actor, c.names) }),
  result: (e, c) => taskFill(c.state.type === "council" ? L.verdict : L.result, { name: taskName(e.actor, c.names) }),
  accept: (e) => (e.detail?.act === "take_over" ? L.takeOver : L.accept),
  revise: (e, c) => taskFill(e.detail?.act === "wrap_up" ? L.wrapUp : L.revise, { to: taskName(e.to ?? c.state.lead, c.names) }),
  nudge: (e, c) => taskFill(L.nudge, { to: taskName(e.to ?? "", c.names) }),
  ping: (e, c) => taskFill(L.ping, { to: taskName(e.to ?? "", c.names) }),
  refused: (e, c) => {
    const reason = (TASK_COPY.refusal as Readonly<Record<string, string>>)[e.code ?? ""] ?? "";
    return taskFill(L.refused, { name: taskName(e.actor, c.names), reason }).trim();
  },
  budget: pausedSentence,
  checkpoint: pausedSentence,
  extend: (e) => {
    switch (e.detail?.act) {
      case "turns":
        return taskFill(L.ownerExtendTurns, { turns: e.detail.turns ?? 0 });
      case "writes":
        return taskFill(L.ownerExtendWrites, { writes: e.detail.writes ?? 0 });
      case "deadline":
        return L.ownerExtendDeadline;
      default:
        return L.ownerContinue;
    }
  },
  stall: (e, c) => taskFill(L.stall, { name: taskName(e.actor, c.names) }),
  stop: () => L.stop,
  expire: (e) => taskFill(L.expire, { done: e.detail?.done ?? 0, total: e.detail?.total ?? 0 }),
  phase: (e, c) => {
    if (e.actor === "owner") return L.ownerContinue;
    const absent = e.detail?.absent ?? [];
    const phase = e.detail?.phase ?? 1;
    return absent.length > 0 ? taskFill(L.phaseAbsent, { phase, names: taskNameList(absent, c.names) }) : taskFill(L.phase, { phase });
  },
};

/** Parley's sentence for a log row. A turn that finished a step and handed another says both. */
export function taskLogSentence(entry: TaskLogEntry, state: TaskState, names?: Readonly<Record<string, string>>): string {
  return LOG_SENTENCES[entry.kind](entry, names === undefined ? { state } : { state, names });
}

/**
 * The running summary, written from the steps only (never free text from an agent). For the owner's own view
 * leave `ownerName` out ("You have step 2."); for text an agent reads pass the owner's name or "the owner".
 */
export function taskSummary(state: TaskState, names?: Readonly<Record<string, string>>, ownerName?: string): string {
  const counted = state.steps.filter((s) => s.status !== "skipped");
  if (counted.length === 0) return TASK_COPY.summary.noSteps;
  const parts = [taskFill(TASK_COPY.summary.progress, { done: counted.filter((s) => s.status === "done").length, total: counted.length })];
  for (const s of state.steps) {
    if (s.status === "doing" && s.owner !== null) {
      const step = taskStepNumber(s.id);
      if (s.owner === "owner") {
        parts.push(ownerName === undefined ? taskFill(TASK_COPY.summary.youHold, { step }) : taskFill(TASK_COPY.summary.holds, { name: ownerName, step }));
      } else {
        parts.push(taskFill(TASK_COPY.summary.holds, { name: taskName(s.owner, names), step }));
      }
    }
    if (s.status === "blocked") parts.push(taskFill(TASK_COPY.summary.blocked, { step: taskStepNumber(s.id) }));
  }
  return parts.join(" ");
}

/** The title of the paused block at the top of the board (14.7). */
export function taskWaitTitle(state: TaskState, names?: Readonly<Record<string, string>>): string | null {
  const r: TaskWaitReason | null = state.status === "waiting_owner" ? state.waitReason : null;
  if (r === null) return null;
  const held = state.held;
  return taskFill(TASK_COPY.wait[r], {
    turns: r === "checkpoint" ? state.agentTurnsSinceOwner : state.budget.turnsMax,
    writes: state.budget.writesMax,
    from: held ? taskName(held.from, names) : "",
    to: held ? taskName(held.participant, names) : "",
    name: held ? taskName(held.participant, names) : "",
    phase: state.council ? Math.min(state.council.phase + 1, 3) : "",
  });
}

/** "5 of 24 turns used, 1 of 12 writes. Ends tomorrow at 18:00." (`when` is the client's words). */
export function taskBudgetLine(state: TaskState, when: string): string {
  return taskFill(TASK_COPY.budgetLine, {
    used: state.budget.turnsUsed,
    max: state.budget.turnsMax,
    wused: state.budget.writesUsed,
    wmax: state.budget.writesMax,
    when,
  });
}

/** The create sheet's "what it means" sentence (14.2). */
export function taskCreateMeaning(turns: number, checkpoint: number | null, council?: { count: number }): string {
  if (council) return taskFill(TASK_COPY.create.council, { count: council.count, turns: 2 * council.count + 1 });
  return checkpoint === null
    ? taskFill(TASK_COPY.create.meaningToEnd, { turns })
    : taskFill(TASK_COPY.create.meaning, { turns, checkpoint });
}

/** The Needs-you row sentence for a task, or null when it needs nothing from the owner (at most one per task). */
export function taskNeedsSentence(
  state: TaskState,
  waitingOn: { participant: string; stepId?: string } | null,
  names?: Readonly<Record<string, string>>,
): string | null {
  const title = taskOneLine(state.title, 80);
  const N = TASK_COPY.needs;
  if (state.status === "review") return taskFill(N.result, { name: taskName(state.council?.chair ?? state.lead, names), title });
  if (state.status === "waiting_owner") {
    if (state.waitReason === "budget_turns") return taskFill(N.spent, { title, turns: state.budget.turnsMax });
    if (state.waitReason === "nobody" || state.waitReason === "blocked") return taskFill(N.nobody, { title });
    return taskFill(N.paused, { title });
  }
  if (state.status === "running" && waitingOn) {
    const name = taskName(waitingOn.participant, names);
    return waitingOn.stepId !== undefined
      ? taskFill(N.waitsOnStep, { title, name, step: taskStepNumber(waitingOn.stepId) })
      : taskFill(N.waitsOn, { title, name });
  }
  return null;
}
