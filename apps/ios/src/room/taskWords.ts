// Ownership: The words and the small decisions of the Tasks UI, pure (no React): names, times, the budget sentence, a step's state,
// the paused block's buttons per reason, the room card's model, and the "what it means" sentence. Every sentence is core's
// (`TASK_COPY`, `taskFill`, `taskCreateMeaning`); an agent's own words are never an input here, only shown (and then as plain text).
import { PARTICIPANT_DEFAULTS, TASK_COPY, TASK_LIMITS, taskCreateMeaning, taskFill, taskStepNumber, type TaskStep, type TaskStatus, type TaskWaitReason } from "@parley/core";
import type { TaskCardModel } from "../components/room/TaskCard";
import type { TaskCardView, TaskLogRow, TaskThreadRow, TaskView } from "../data/tasks/types";
import { formatClock } from "../lib/format";

const RUNNER_NAMES: Record<string, string> = { claude: "Claude", codex: "Codex", gemini: "Gemini", copilot: "Copilot" };

/** A member's name for a sentence: the owner's own is "You"; an unknown handle is capitalised and cleaned, never shown raw. */
export function nameOf(handle: string | null | undefined): string {
  if (!handle) return "Nobody";
  if (handle === "owner") return "You";
  if (handle === "parley") return "Parley";
  const known = (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[handle];
  if (known) return known.displayName;
  if (RUNNER_NAMES[handle]) return RUNNER_NAMES[handle]!;
  const clean = handle.replace(/[^a-z0-9]/gi, "");
  return clean ? clean[0]!.toUpperCase() + clean.slice(1, 24) : "Someone";
}

export function stepNo(stepId: string): number {
  try {
    return taskStepNumber(stepId);
  } catch {
    return 0;
  }
}

const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
export function countWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

/** "today at 6:00 PM", "tomorrow at 6:00 PM", "Thursday at 6:00 PM". */
export function whenWords(ts: number, now: number): string {
  const day = (x: number) => {
    const d = new Date(x);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const diff = Math.round((day(ts) - day(now)) / 86_400_000);
  const clock = formatClock(ts);
  if (diff === 0) return `today at ${clock}`;
  if (diff === 1) return `tomorrow at ${clock}`;
  if (diff === -1) return `yesterday at ${clock}`;
  const wd = new Date(ts).toLocaleDateString("en-US", { weekday: "long" });
  return diff > 1 && diff < 7 ? `${wd} at ${clock}` : `${new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric" })} at ${clock}`;
}

/** "5 of 24 turns used, 1 of 12 writes. Ends tomorrow at 6:00 PM." */
export function budgetSentence(t: Pick<TaskView, "budget" | "deadlineAt">, now: number): string {
  return taskFill(TASK_COPY.budgetLine, { used: t.budget.turnsUsed, max: t.budget.turnsMax, wused: t.budget.writesUsed, wmax: t.budget.writesMax, when: whenWords(t.deadlineAt, now) });
}

export type StepState = "done" | "doing" | "todo" | "blocked" | "skipped";
export function stepState(s: Pick<TaskStep, "status">): StepState {
  return s.status;
}

export function countedSteps(steps: readonly TaskStep[]): TaskStep[] {
  return steps.filter((s) => s.status !== "skipped");
}
export function doneCount(steps: readonly TaskStep[]): number {
  return countedSteps(steps).filter((s) => s.status === "done").length;
}

/** The meter's segments: one per step; "doing" is the one being worked on. */
export function meterOf(steps: readonly TaskStep[]): ("done" | "doing" | "todo")[] {
  return countedSteps(steps).map((s) => (s.status === "done" ? "done" : s.status === "doing" ? "doing" : "todo"));
}

export const STATUS_WORD: Record<TaskStatus, string> = {
  draft: "not started",
  running: "running",
  waiting_owner: "waiting for you",
  review: "waiting for you to read the result",
  done: "done",
  stopped: "stopped",
  expired: "expired",
};

export const isActive = (s: TaskStatus) => s === "running" || s === "waiting_owner" || s === "review";
export const isEnded = (s: TaskStatus) => s === "done" || s === "stopped" || s === "expired";

// ---------------------------------------------------------------------------------------------- the owner's buttons

export type OwnerActionId = "continue" | "give-turns" | "give-writes" | "give-time" | "wrap-up" | "stop" | "hand-to" | "accept" | "send-back" | "read" | "take-over";
export type OwnerButton = { id: OwnerActionId; label: string; primary?: boolean; danger?: boolean };

/** The paused block's buttons for each reason Parley can pause for (14.7): the first is the one owner-ink capsule. */
export function pausedButtons(reason: TaskWaitReason | null): OwnerButton[] {
  const A = TASK_COPY.actions;
  const stop: OwnerButton = { id: "stop", label: A.stop };
  switch (reason) {
    case "budget_turns":
      return [{ id: "give-turns", label: A.giveMore, primary: true }, { id: "wrap-up", label: A.wrapUp }, stop];
    case "budget_writes":
      return [{ id: "give-writes", label: "Give 6 more writes", primary: true }, { id: "wrap-up", label: A.wrapUp }, stop];
    case "nobody":
    case "blocked":
      return [{ id: "hand-to", label: A.handTo, primary: true }, { id: "continue", label: A.continue }, stop];
    case "agent_budget":
    case "refusals":
      return [{ id: "hand-to", label: A.handTo, primary: true }, { id: "continue", label: A.continue }, stop];
    default:
      return [{ id: "continue", label: A.continue, primary: true }, stop];
  }
}

/** A task in review: Accept is the capsule; Send it back and Take it from here are under it. */
export function reviewButtons(): OwnerButton[] {
  return [{ id: "accept", label: TASK_COPY.actions.accept, primary: true }, { id: "send-back", label: TASK_COPY.actions.sendBack }, { id: "take-over", label: TASK_COPY.actions.takeOver }];
}

/** The reasons whose pause is about who holds the next step: Hand to… is the capsule everywhere (the page, the card, Today). */
export const HANDS_TO: ReadonlySet<TaskWaitReason> = new Set<TaskWaitReason>(["nobody", "blocked", "agent_budget", "refusals"]);

/** "about once an hour", "about every 20 minutes", "about once a day" from a median gap between its reads. */
export function gapWords(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 2) return "about once a minute";
  if (min < 50) return `about every ${min} minutes`;
  if (min <= 75) return "about once an hour";
  const h = Math.round(min / 60);
  if (h < 36) return `about every ${h} hours`;
  return "about once a day";
}

/** How a member is reached, in words (from the server's `memberInfo`). `ping` is a member that cannot check in on its own. */
export type Reach = { pingOnly: boolean; gap: string | null };
export function reachOf(info: { mode: string; usualGapMs: number | null } | undefined, fallbackPingOnly: boolean): Reach {
  if (!info) return { pingOnly: fallbackPingOnly, gap: null };
  const pingOnly = info.mode === "ping" || info.mode === "paste";
  return { pingOnly, gap: !pingOnly && info.usualGapMs !== null ? gapWords(info.usualGapMs) : null };
}

// ---------------------------------------------------------------------------------------------- the room card

/** Bold the members' names inside a sentence the server wrote (never an agent's words: the sentence is Parley's). */
export function boldNames(text: string, names: readonly string[]): (string | { b: string })[] {
  const uniq = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!uniq.length) return [text];
  const re = new RegExp(`\\b(${uniq.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "g");
  const out: (string | { b: string })[] = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push({ b: m[0] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** The first sentence bold, the rest plain: "**8 turns in.** It has paused for you." */
export function leadSentence(first: string, rest = ""): (string | { b: string })[] {
  return rest ? [{ b: first }, ` ${rest}`] : [{ b: first }];
}

/** Log kinds that are a landed turn by an agent (not a pass, a refusal, a ping, a nudge or Parley's own rows). */
const LANDED_TURN_KINDS: ReadonlySet<string> = new Set(["claim", "update", "handoff", "mention", "message", "artifact", "result"]);

/**
 * Who may be credited in review: the server's list when it sends one; else the members with a landed turn, as the server's `creditedFrom` counts them (turns that
 * are not a pass). The page holds only its own thread and log pages, so a member whose every turn is older than them is not credited; never
 * the other way round. The lead always is: it filed the result.
 */
export function creditedInReview(p: {
  members: readonly string[];
  lead: string;
  thread: readonly TaskThreadRow[];
  log: readonly TaskLogRow[];
  /** `tasks.get`'s `result.credited` (the row's `agentTurns`): used whole when the server sends it. */
  server?: readonly { handle: string; name: string }[] | undefined;
}): { handle: string; name: string }[] {
  if (p.server) return p.server.slice(0, 8).map((c) => ({ handle: c.handle, name: c.name }));
  const took = new Set<string>([p.lead]);
  for (const r of p.thread) if (r.authorType === "agent") took.add(r.author);
  for (const r of p.log) if (LANDED_TURN_KINDS.has(r.kind)) took.add(r.actor);
  return p.members.filter((h) => h !== "owner" && took.has(h)).slice(0, 8).map((h) => ({ handle: h, name: nameOf(h) }));
}

export type CardAction = "continue" | "stop" | "give" | "wrap-up" | "send-back" | "read" | "ping" | "hand-to" | "open-result";

export type CardPlan = { model: TaskCardModel; secondary?: CardAction; primary?: CardAction; links?: { label: string; action: CardAction }[] };

const SPENT: TaskWaitReason[] = ["budget_turns", "budget_writes"];

/** Draws the card for its state (6.11). Rich fields (steps, holder, members) are used when the server serves them. */
export function cardPlan(c: TaskCardView, now: number, roomName?: string): CardPlan {
  const steps = c.steps ?? Array.from({ length: c.total }, (_, i) => (i < c.done ? ("done" as const) : ("todo" as const)));
  const meterSteps = steps.length ? steps : (["todo"] as const);
  const names = [...(c.members ?? []), ...(c.holder ? [c.holder] : [])].map(nameOf);
  const base = { title: c.title, steps: [...meterSteps], members: (c.members ?? []).map((handle) => ({ handle })) };
  const turns = `${c.budget.turnsUsed} of ${c.budget.turnsMax} turns`;
  const open = Math.max(c.total - c.done, 0);
  const F = TASK_COPY.card;
  if (c.status === "review") {
    // `tasks.card` names who filed it (`lead`); an older server serves neither that nor a holder in review, so the member its line names.
    const lead = c.lead ?? c.holder ?? (c.members ?? []).find((h) => c.line.startsWith(`${nameOf(h)} `)) ?? null;
    const line = lead && c.resultAt ? taskFill(F.review, { name: nameOf(lead), time: formatClock(c.resultAt) }) : c.line;
    return {
      model: {
        ...base,
        state: "result",
        meta: `${c.done} of ${c.total} steps`,
        ...(lead ? { holder: lead } : {}),
        now: boldNames(line, [...names, ...(lead ? [nameOf(lead)] : [])]),
        // A stored preview draws the page's picture; with none the file row stays, as before.
        ...(c.resultPreview && lead ? { thumb: { preview: c.resultPreview, by: { handle: lead, name: nameOf(lead) }, meta: `Result${roomName ? `, in ${roomName}` : ""} · Not yet accepted` } } : { file: { title: `${c.title}, the result`, kind: "Result" } }),
        footer: `${turns} used`,
      },
      secondary: "send-back",
      primary: "read",
    };
  }
  if (c.status === "waiting_owner") {
    if (c.waitReason !== null && SPENT.includes(c.waitReason)) {
      const writes = c.waitReason === "budget_writes";
      return {
        model: {
          ...base,
          state: "spent",
          meta: writes ? `${c.budget.writesUsed} of ${c.budget.writesMax} writes` : turns,
          now: leadSentence(c.line, open > 0 ? `${countWord(open)} ${open === 1 ? "step is" : "steps are"} still open.` : ""),
          footer: "Or stop the task from its page",
        },
        secondary: "wrap-up",
        primary: "give",
      };
    }
    const first = c.line.split(/(?<=[.?])\s/)[0] ?? c.line;
    const resumable = c.waitReason === "checkpoint" || c.waitReason === "pair" || c.waitReason === "daily";
    return {
      model: { ...base, state: "waiting", meta: "Paused for you", now: resumable ? leadSentence(first.replace(/ Continue\?$/, "").replace(/\?$/, "."), "It has paused for you.") : [{ b: c.line }], footer: `${turns}, ends ${whenWords(c.deadlineAt, now)}` },
      secondary: "stop",
      primary: c.waitReason !== null && HANDS_TO.has(c.waitReason) ? "hand-to" : "continue",
    };
  }
  if (c.status === "done" && c.resultPreview && c.lead) {
    // Accepted (ended): the picture of the page stays, the buttons go, the line above is in ink 2; it opens the stored card.
    return {
      model: {
        ...base,
        state: "done",
        meta: `${c.done} of ${c.total} steps`,
        holder: c.lead,
        now: [c.line],
        thumb: { preview: c.resultPreview, by: { handle: c.lead, name: nameOf(c.lead) }, meta: `Result${roomName ? `, in ${roomName}` : ""} · Accepted by you` },
        footer: `${turns} used`,
      },
      ...(c.resultArtifactId ? { primary: "open-result" as const } : {}),
    };
  }
  if (c.status === "done" || c.status === "stopped" || c.status === "expired") {
    return {
      model: {
        ...base,
        state: "done",
        meta: c.status === "done" ? "Done" : c.status === "stopped" ? "Stopped" : "Expired",
        now: [c.line],
        ...(c.resultArtifactId ? { file: { title: `${c.title}, the result`, kind: "Result" } } : {}),
        footer: `${turns} used`,
      },
      ...(c.resultArtifactId ? { primary: "open-result" as const } : {}),
    };
  }
  if (c.stalled) {
    const n = nameOf(c.stalled.participant);
    return {
      model: { ...base, state: "stalled", meta: `waiting on ${n}`, now: [`${n} hasn't picked up its turn since ${formatClock(c.stalled.since)}.`], footer: `${turns}, ends ${whenWords(c.deadlineAt, now)}` },
      links: [{ label: taskFill(TASK_COPY.actions.pingName, { name: n }), action: "ping" }, { label: TASK_COPY.actions.handTo, action: "hand-to" }],
    };
  }
  return {
    model: { ...base, state: "running", meta: `${c.done} of ${c.total} steps`, ...(c.holder ? { holder: c.holder } : {}), now: boldNames(c.line, names), footer: `${turns}, ends ${whenWords(c.deadlineAt, now)}` },
  };
}

// ---------------------------------------------------------------------------------------------- the create sheet

export const TURN_CHOICES = [12, 24, 36, 48] as const;
export const CHECK_CHOICES: { label: string; value: number | null }[] = [
  { label: "Every 4 turns", value: 4 },
  { label: "Every 8 turns", value: 8 },
  { label: "Every 16 turns", value: 16 },
  { label: "Only at the end", value: null },
];
const H = 60 * 60 * 1000;
export const ENDS_CHOICES: { label: string; ms: number }[] = [
  { label: "In 4 hours", ms: 4 * H },
  { label: "Tomorrow", ms: 24 * H },
  { label: "In 3 days", ms: 72 * H },
  { label: "In a week", ms: TASK_LIMITS.deadlineCeilingMs },
];

export function createMeaning(turns: number, checkpoint: number | null): string {
  return taskCreateMeaning(turns, checkpoint);
}

/** The title is one short line made from the owner's goal (the server needs one; the sheet has only the goal). */
export function titleFromGoal(goal: string): string {
  const first = goal.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s/)[0] ?? "";
  const clipped = first.length > 60 ? `${first.slice(0, 57).replace(/\s+\S*$/, "")}…` : first;
  return clipped.replace(/[.!?]+$/, "") || "New task";
}

/** An id for one act (idempotency): the same press retried is the same act. */
export function newClientId(op: string): string {
  const r = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `app-${op}-${r}`.slice(0, 128);
}

// ---------------------------------------------------------------------------------------------- the result (14.8)

export type ResultSections = {
  done: { step: number; text: string; owner: string | null; note: string | null; noteBy: string | null }[];
  open: { step: number; text: string; owner: string | null; state: string }[];
  budget: string;
};

/** Parley's own sections of a result, written from the board (never from an agent's prose): what was done, what is open, the budget. */
export function resultSections(task: Pick<TaskView, "steps" | "budget" | "startedAt" | "createdAt">, endedAt: number): ResultSections {
  const counted = task.steps.filter((s) => s.status !== "skipped");
  const mins = Math.max(1, Math.round((endedAt - (task.startedAt ?? task.createdAt)) / 60_000));
  const span = mins < 90 ? `${mins} minutes` : mins < 60 * 36 ? `${Math.round(mins / 60)} hours` : `${Math.round(mins / 1440)} days`;
  return {
    done: counted.filter((s) => s.status === "done").map((s) => ({ step: stepNo(s.id), text: s.text, owner: s.owner, note: s.note ?? null, noteBy: s.noteBy ?? null })),
    open: counted.filter((s) => s.status !== "done").map((s) => ({ step: stepNo(s.id), text: s.text, owner: s.owner, state: TASK_COPY.status[s.status] })),
    budget: taskFill(TASK_COPY.result.budget, { turns: task.budget.turnsUsed, turnsMax: task.budget.turnsMax, writes: task.budget.writesUsed, writesMax: task.budget.writesMax, time: span }),
  };
}

/** One log row's clock, "9:12 AM". */
export const logClock = (ts: number): string => formatClock(ts);

/** Kinds of log rows that belong in the thread as Parley's one-sentence outcome lines (a hand-off, a finished step, a pause). */
export const THREAD_LOG_KINDS: ReadonlySet<string> = new Set(["start", "handoff", "mention", "result", "accept", "revise", "stall", "budget", "checkpoint", "extend", "stop", "expire"]);
