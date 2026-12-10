// Ownership: the council page's model (TM3), pure. Every word here is Parley's and comes from server state only: `tasks.get`'s
// `task.council` (phase, chair, clock, rounds[].answered/absent, waitingForRound, basisTurn), the task's status and the log rows'
// `sealed`/`phase`/`kind`. Agent text is only ever carried through (`text`), never read to decide anything.
import type { TaskLogRow, TaskPageData, TaskThreadRow } from "../../data/tasks/types";

export type CouncilPhase = 1 | 2 | 3;
/** upcoming: not open yet. open: taking answers, with a clock. ready: done, the next round waits on the owner's tap. paused: the task waits
 * on the owner for something else (nobody left to ask, a refused turn). closed: over. */
export type RoundState = "upcoming" | "open" | "ready" | "paused" | "closed";

export type CouncilEntry = {
  n: number;
  actor: string;
  at: number;
  /** The whole answer when its thread row is on the page, else the log's copy (at most 280 characters, already ending in "…" if cut). */
  text: string;
  /** Only the log's shortened copy is on the page. */
  cut: boolean;
};

export type CouncilRound = {
  phase: CouncilPhase;
  state: RoundState;
  /** Who this round asks: every member, then those who answered round 1, then the chair. */
  expected: string[];
  answered: string[];
  absent: string[];
  /** Asked, has not answered and is not named absent. While the round is open: who Close round would name absent. */
  out: string[];
  entries: CouncilEntry[];
};

export const ROUND_NAMES: Record<CouncilPhase, string> = { 1: "Blind answers", 2: "Anonymous critiques", 3: "Verdict" };
export const ROUND_WORDS: Record<CouncilPhase, string> = { 1: "answers", 2: "critiques", 3: "verdict" };

const ENDED = new Set(["done", "stopped", "expired"]);

/** The council's rounds, in order, as the owner sees them. Null for a work task. */
export function councilRounds(data: TaskPageData): CouncilRound[] | null {
  const c = data.task.council;
  if (!c) return null;
  const status = data.task.status;
  const members = data.task.members.map((m) => m.participant);
  const threadById = new Map<string, TaskThreadRow>(data.thread.map((r) => [r.id, r]));
  const roundOf = (p: CouncilPhase) => c.rounds.find((r) => r.phase === p) ?? { phase: p, answered: [], absent: [] };
  const r1 = roundOf(1);

  return ([1, 2, 3] as const).map((phase): CouncilRound => {
    const round = roundOf(phase);
    const expected = phase === 1 ? members : phase === 2 ? [...r1.answered] : [c.chair];
    const answered = round.answered.filter((h) => expected.includes(h));
    const absent = round.absent.filter((h) => !answered.includes(h));
    const out = expected.filter((h) => !answered.includes(h) && !absent.includes(h));
    let state: RoundState;
    if (phase < c.phase) state = "closed";
    else if (phase > c.phase) state = ENDED.has(status) || status === "review" ? "closed" : "upcoming";
    else if (status === "running") state = "open";
    else if (c.waitingForRound) state = "ready";
    else if (status === "waiting_owner") state = "paused";
    else state = "closed";
    return { phase, state, expected, answered, absent, out, entries: entriesOf(data.log, phase, threadById) };
  });
}

/** A council answer or critique: a sealed `message` row of that round. A pass is sealed too, but it is not an answer. */
export function isCouncilAnswer(row: TaskLogRow, phase?: CouncilPhase): boolean {
  return row.sealed === true && row.kind === "message" && row.phase != null && (phase === undefined || row.phase === phase);
}

function entriesOf(log: TaskLogRow[], phase: CouncilPhase, threadById: Map<string, TaskThreadRow>): CouncilEntry[] {
  if (phase === 3) return [];
  return log
    .filter((row) => isCouncilAnswer(row, phase))
    .map((row) => {
      const whole = row.messageId ? threadById.get(row.messageId)?.text : undefined;
      const text = whole ?? row.text ?? "";
      return { n: row.n, actor: row.actor, at: row.createdAt, text, cut: whole === undefined && text.endsWith("…") };
    });
}

/** When `actor` answered round `phase`, from the log page (null when the row is not on the page). */
export function answeredAt(data: TaskPageData, phase: CouncilPhase, actor: string): number | null {
  const row = data.log.find((r) => r.actor === actor && r.phase === phase && (phase === 3 ? r.kind === "result" : isCouncilAnswer(r)));
  return row ? row.createdAt : null;
}

/** "1 hr 25 min left", from `phaseEndsAt` and the clock. */
export function timeLeft(endsAt: number, now: number): string {
  const ms = endsAt - now;
  if (ms <= 0) return "Time is up";
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} hr ${rest} min left` : `${hours} hr left`;
}

/** "Duet", "Muse and Duet", "Muse, Instinct and Duet". */
export function nameList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Can the owner mark a round-one answer as the basis now? Until Accept (the server refuses once the task has ended). */
export function basisOpen(status: string): boolean {
  return status === "running" || status === "waiting_owner" || status === "review";
}
