// Ownership: The council view's words and small decisions, pure (no React): the room card's round line, the roll-call of each round, who Close
// round would name absent, the time left, the sealed line, the answers a round holds and each member's round-one pick. Every sentence here is
// Parley's own and is built from server state only (the council counts, the log's sealed and phase marks, the member handles); an agent's words
// are only ever an input to `answersOf` and `picksOf`, and come out as plain text for the screen to quote, never as Parley's line.
// These sentences are not in core's copy (this build may touch only apps/ios and docs), so they live here until a core copy task moves them.
import { stripControlAndBidiChars, TASK_COPY, TASK_LIMITS, taskFill, taskOneLine, type TaskStatus, type TaskWaitReason } from "@parley/core";
import type { TaskCouncilPhase, TaskCouncilView, TaskLogRow, TaskThreadRow } from "../data/tasks/types";
import { nameOf, type OwnerButton } from "./taskWords";

export const COUNCIL_COPY = {
  /** The one plain line on the start sheet. */
  explain: "Each answers alone, then they critique each other without names, then the chair gives the verdict.",
  kindWork: "Work together",
  kindCouncil: "Council",
  question: "Your question",
  members: "Who is on the council",
  membersHint: "Pick at least two. The first one chairs and gives the verdict.",
  askEach: "Ask me before each round",
  askEachHint: "Off, the rounds follow each other. On, each waits for you to open it.",
  start: "Start the council",
  chair: "Chairs",
  makeChair: "Make chair",
  sealedOpen: "Sealed from the agents until round 3. You can read every answer.",
  sealedRound1: "Sealed: no agent can read another's answer. You can read every answer.",
  sealedLettered: "In round 2 the members read these under letters, without names. You see the names.",
  sealedOpenRound3: "Round 3 has begun, so the agents can read these now.",
  sealedOver: "The council is over, so the agents can read these now.",
  basisMark: "Mark as the basis",
  basisClear: "Clear the basis",
  basisIs: "The room continues from this answer.",
  howTheyGotHere: "How they got here",
  howTheyGotHereNote: "Each member's round-one answer, one line each. Written by the members; arranged by Parley from the log.",
  absentPlain: "{name} was absent: the round closed without an answer.",
  notAsked: "{name} was absent in round 1, so was not asked.",
  clockOver: "The round's time is up. Parley closes it in a moment.",
  clockOverChair: "No time is left on this round's clock. The chair still owes the verdict.",
} as const;

const WORD: Record<TaskCouncilPhase, string> = { 1: "answers", 2: "critiques", 3: "verdict" };
export const councilRoundWord = (phase: TaskCouncilPhase): string => WORD[phase];

/** "Round 2 of 3 · critiques · 1 of 2 in": the room card's line, from `tasks.card`'s counts alone. */
export function councilCardLine(c: { phase: TaskCouncilPhase; answered: number; expected: number }): string {
  return `Round ${c.phase} of 3 · ${WORD[c.phase]} · ${c.answered} of ${c.expected} in`;
}

export const isCouncilTask = (t: { council?: unknown } | null | undefined): boolean => Boolean(t && t.council);

/** "A", "A and B", "A, B and C". */
export function nameList(handles: readonly string[]): string {
  const n = handles.map(nameOf);
  return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

type CouncilTask = { status: TaskStatus; waitReason: TaskWaitReason | null; members: { participant: string }[]; council?: TaskCouncilView | null };

/** Who holds a ticket in a round: everyone; then those who answered round one; then the chair (core's `taskCouncilExpected`). */
export function expectedIn(task: CouncilTask, phase: TaskCouncilPhase): string[] {
  const c = task.council;
  if (!c) return [];
  if (phase === 1) return task.members.map((m) => m.participant);
  if (phase === 2) return [...(c.rounds[0]?.answered ?? [])];
  return [c.chair];
}

export type RollState = "in" | "out" | "absent" | "notAsked" | "later";
export type RollRow = { handle: string; state: RollState; at: number | null };

/** The time a member's answer in a round landed, from the log (the verdict is the chair's `result` row). */
function landedAt(log: readonly TaskLogRow[], handle: string, phase: TaskCouncilPhase): number | null {
  const row = log.find((r) => r.actor === handle && r.phase === phase && r.kind !== "phase" && (phase === 3 ? r.kind === "result" : r.sealed === true && r.text !== null));
  return row ? row.createdAt : null;
}

/** The roll-call of one round, in the order the members were named. A round not yet open lists who it will ask, as "later". */
export function rollCall(task: CouncilTask, phase: TaskCouncilPhase, log: readonly TaskLogRow[]): RollRow[] {
  const c = task.council;
  if (!c) return [];
  const round = c.rounds[phase - 1];
  const handles = phase === 3 ? [c.chair] : task.members.map((m) => m.participant);
  if (phase > c.phase) {
    // Round two's roster is whoever answered round one; while round one is still open that is not known, so nobody is listed.
    if (phase === 2 && !c.waitingForRound) return [];
    const next = expectedIn(task, phase);
    return handles.filter((h) => next.includes(h)).map((handle) => ({ handle, state: "later" as const, at: null }));
  }
  const expected = expectedIn(task, phase);
  return handles.map((handle): RollRow => {
    if (round?.answered.includes(handle)) return { handle, state: "in", at: landedAt(log, handle, phase) };
    if (round?.absent.includes(handle)) return { handle, state: "absent", at: null };
    if (!expected.includes(handle)) return { handle, state: "notAsked", at: null };
    return { handle, state: "out", at: null };
  });
}

/** Whom Close round would name absent right now: the members the open round still waits on. */
export function missingNow(task: CouncilTask): string[] {
  const c = task.council;
  if (!c || task.status !== "running") return [];
  const round = c.rounds[c.phase - 1];
  return expectedIn(task, c.phase).filter((h) => !round?.answered.includes(h) && !round?.absent.includes(h));
}

/** Whether a round is open for Close round now: the task is running (a stranded round with no ticket held is still open). */
export const roundOpen = (task: CouncilTask): boolean => Boolean(task.council) && task.status === "running";

/** What the Close round confirm says: who will be named absent, in words. */
export function closeSentence(task: CouncilTask): string {
  const c = task.council;
  if (!c) return "";
  const out = missingNow(task);
  if (c.phase === 3) {
    return out.length ? `${nameOf(c.chair)} has not filed the verdict. Closing round 3 stops the clock and the task waits on you.` : "Closing round 3 stops the clock and the task waits on you.";
  }
  if (out.length === 0) return `Everyone has answered. Closing round ${c.phase} moves on at once.`;
  return `${nameList(out)} ${out.length === 1 ? "has" : "have"} not answered. Closing round ${c.phase} names ${nameList(out)} absent.`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The round's clock: "1:12:05", "12:05", "0:05"; once the time is up there is no number (never a negative, never a frozen one). */
export function timeLeft(endsAt: number, now: number): { text: string; spoken: string; over: boolean } {
  const ms = endsAt - now;
  if (ms <= 0) return { text: "", spoken: "", over: true };
  const secs = Math.ceil(ms / 1000);
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const text = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  const parts = [h > 0 ? `${h} hour${h === 1 ? "" : "s"}` : "", m > 0 ? `${m} minute${m === 1 ? "" : "s"}` : ""].filter(Boolean);
  return { text, spoken: parts.length ? `${parts.join(" ")} left` : "less than a minute left", over: false };
}

/** Whether the agents can read a round's sealed answers now: from round three on, and once the council is over (core's `taskSealedReadable`). */
export function agentsCanRead(task: Pick<CouncilTask, "status" | "council">): boolean {
  return task.status === "review" || task.status === "done" || task.status === "expired" || task.status === "stopped" || task.council?.phase === 3;
}

/**
 * The sealed mark above a round's answers: true to what the agents can read now, never taken from any text. Round one's answers are
 * read by the other members in round two, under letters and without names (TB5 `councilBriefRows`); critiques stay sealed until round 3.
 */
export function sealedLine(task: Pick<CouncilTask, "status" | "council">, phase: TaskCouncilPhase): string {
  if (!agentsCanRead(task)) {
    if (phase !== 1) return COUNCIL_COPY.sealedOpen;
    return task.council?.phase === 2 ? COUNCIL_COPY.sealedLettered : COUNCIL_COPY.sealedRound1;
  }
  return task.status === "running" || task.status === "waiting_owner" ? COUNCIL_COPY.sealedOpenRound3 : COUNCIL_COPY.sealedOver;
}

export type Answer = { n: number; actor: string; at: number; phase: TaskCouncilPhase; text: string; truncated: boolean };

/** The answers of round 1 or 2, whole: from the thread row each log row wrote, else the log's clipped text (marked cut). Hidden characters are removed. */
export function answersOf(page: { log: readonly TaskLogRow[]; thread: readonly TaskThreadRow[] }, phase: 1 | 2): Answer[] {
  const byId = new Map(page.thread.map((r) => [r.id, r.text]));
  return page.log
    .filter((r) => r.sealed === true && r.phase === phase && r.kind !== "phase" && r.text !== null)
    .map((r) => {
      const whole = r.messageId ? byId.get(r.messageId) : undefined;
      const text = stripControlAndBidiChars(whole ?? r.text ?? "");
      return { n: r.n, actor: r.actor, at: r.createdAt, phase, text, truncated: whole === undefined && (r.text?.length ?? 0) >= TASK_LIMITS.logTextChars - 1 };
    });
}

/** `absent` comes from the council's own round state; an answer that is not in the loaded log page is `line: null` and not absent. */
export type RoundPick = { handle: string; n: number | null; at: number | null; line: string | null; absent: boolean; basis: boolean };

const PICK_CHARS = 140;

/** Each member's round-one pick in one line, in the order they were named; a member who did not answer round one is plainly absent. */
export function picksOf(task: CouncilTask & { council?: TaskCouncilView | null }, log: readonly TaskLogRow[], thread: readonly TaskThreadRow[]): RoundPick[] {
  const answers = answersOf({ log, thread }, 1);
  const basis = task.council?.basisTurn ?? null;
  const answered = task.council?.rounds[0]?.answered;
  return task.members.map(({ participant: handle }): RoundPick => {
    const a = answers.find((x) => x.actor === handle);
    // The log page is bounded: a missing row is not an absence. Absent is whoever the council has not counted as answering round one.
    if (!a) return { handle, n: null, at: null, line: null, absent: answered ? !answered.includes(handle) : true, basis: false };
    const first = a.text.split(/\n/).find((l) => l.trim()) ?? a.text;
    return { handle, n: a.n, at: a.at, line: taskOneLine(first, PICK_CHARS), absent: false, basis: basis === a.n };
  });
}

/** The pause block's buttons for a council: Continue (it opens the next round) and Stop. Hand to… and Wrap up are refused for a council, so never offered. */
export function councilButtons(task: { waitReason: TaskWaitReason | null; council?: { phase: TaskCouncilPhase } | null }): OwnerButton[] {
  const phase = task.council?.phase ?? 1;
  const label = task.waitReason === "round" || phase < 3 ? `Open round ${Math.min(phase + 1, 3)}` : "Ask the chair again";
  const cont = task.waitReason === "round" || task.waitReason === "nobody" || task.waitReason === "refusals" ? label : TASK_COPY.actions.continue;
  return [{ id: "continue", label: cont, primary: true }, { id: "stop", label: TASK_COPY.actions.stop }];
}

/** The paused block's title for a council, in Parley's words. */
export function councilBlock(task: { waitReason: TaskWaitReason | null; council?: { phase: TaskCouncilPhase } | null }): { title: string; sentence: string | null } | null {
  const c = task.council;
  if (!c) return null;
  switch (task.waitReason) {
    case "round":
      return { title: taskFill(TASK_COPY.wait.round, { phase: Math.min(c.phase + 1, 3) }), sentence: `Round ${c.phase} is done. Open round ${c.phase + 1} when you are ready.` };
    case "nobody":
      // Core opens round 2 before it finds nobody to ask, so a pause in round 2 is round 1's empty answers (nobody answered it).
      if (c.phase === 2) return { title: "Nobody answered round 1.", sentence: "So round 2 has nobody to ask. Open round 3 to ask the chair for a verdict, or stop the task." };
      return c.phase < 3 ? { title: `Nobody answered round ${c.phase}.`, sentence: "Continue opens the next round, or stop the task." } : { title: "The chair has not filed the verdict.", sentence: "Ask the chair again with a fresh clock, or stop the task." };
    case "refusals":
      return { title: "A turn was turned away and cancelled.", sentence: c.phase < 3 ? "Continue opens the next round, or stop the task." : "Ask the chair again with a fresh clock, or stop the task." };
    default:
      return null;
  }
}
