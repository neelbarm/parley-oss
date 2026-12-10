/**
 * Ownership: Council as a task type: who is expected in each round, round advance and close, absent
 * members, per-reader label shuffling and the sealed-read rule (`packages/core/src/tasks/council.ts`).
 * TB5 builds the Convex side on these.
 */

import { TASK_LIMITS } from "../constants";
import type { TaskCouncilPhase, TaskCouncilState, TaskLogEntry, TaskNewTicket, TaskState, TaskTicket } from "./schema";

export const TASK_COUNCIL_LABELS = ["A", "B", "C", "D", "E"] as const;

/** mulberry32 over a 32-bit seed: deterministic, so the caller's seed decides every shuffle. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

/**
 * Per reader, the other answers get labels A, B, C in an order shuffled for that reader (9, round 2).
 * A reader never gets a label for its own answer. `seed` comes from the server (no randomness here).
 */
export function taskCouncilLabels(
  answerers: readonly string[],
  readers: readonly string[],
  seed: number,
): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const reader of readers) {
    const others = answerers.filter((a) => a !== reader);
    const r = seeded((seed ^ hash32(reader)) >>> 0);
    for (let i = others.length - 1; i > 0; i -= 1) {
      const j = Math.floor(r() * (i + 1));
      const tmp = others[i]!;
      others[i] = others[j]!;
      others[j] = tmp;
    }
    const map: Record<string, string> = {};
    others.forEach((who, i) => {
      const label = TASK_COUNCIL_LABELS[i];
      if (label !== undefined) map[label] = who;
    });
    out[reader] = map;
  }
  return out;
}

export function taskCouncilInitial(chair: string, now: number, askEachRound: boolean): TaskCouncilState {
  return {
    phase: 1,
    chair,
    phaseStartedAt: now,
    phaseEndsAt: now + TASK_LIMITS.councilPhaseMs,
    askEachRound,
    answered: { 1: [], 2: [], 3: [] },
    absent: { 1: [], 2: [] },
    labels: {},
  };
}

/** Who holds a ticket in a round: everyone; then those who answered round 1; then the chair. */
export function taskCouncilExpected(state: TaskState, phase: TaskCouncilPhase): string[] {
  const c = state.council;
  if (!c) return [];
  if (phase === 1) return state.members.map((m) => m.participant);
  if (phase === 2) return [...c.answered[1]];
  return [c.chair];
}

function phaseComplete(state: TaskState): boolean {
  const c = state.council;
  if (!c) return false;
  const expected = taskCouncilExpected(state, c.phase);
  const absent = c.phase === 3 ? [] : c.absent[c.phase];
  return expected.every((m) => c.answered[c.phase].includes(m) || absent.includes(m));
}

export type TaskCouncilStep = { state: TaskState; newTickets: TaskNewTicket[]; log: TaskLogEntry[] };

function nextLog(state: TaskState, entry: Omit<TaskLogEntry, "n">): { state: TaskState; entry: TaskLogEntry } {
  const n = state.logN + 1;
  return { state: { ...state, logN: n }, entry: { n, ...entry } };
}

/**
 * Opens the next round: round 2 gets labels and one ticket per round-1 answerer; round 3 one ticket
 * for the chair. With "Ask me before each round" on and `ownerTapped` false, the task waits instead.
 */
export function taskCouncilAdvance(state: TaskState, now: number, seed: number, ownerTapped: boolean): TaskCouncilStep {
  const c = state.council;
  if (!c || c.phase === 3) return { state, newTickets: [], log: [] };
  if (c.askEachRound && !ownerTapped) {
    return { state: { ...state, status: "waiting_owner", waitReason: "round" }, newTickets: [], log: [] };
  }
  const phase: TaskCouncilPhase = c.phase === 1 ? 2 : 3;
  const council: TaskCouncilState = {
    ...c,
    phase,
    phaseStartedAt: now,
    phaseEndsAt: now + TASK_LIMITS.councilPhaseMs,
    labels: phase === 2 ? taskCouncilLabels(c.answered[1], c.answered[1], seed) : c.labels,
  };
  let next: TaskState = { ...state, council, status: "running", waitReason: null };
  const expected = taskCouncilExpected(next, phase);
  const logged = nextLog(next, { actor: "parley", kind: "phase", detail: { phase, absent: phase === 2 ? c.absent[1] : c.absent[2] } });
  next = logged.state;
  if (expected.length === 0) {
    return { state: { ...next, status: "waiting_owner", waitReason: "nobody" }, newTickets: [], log: [logged.entry] };
  }
  const newTickets: TaskNewTicket[] = expected.map((participant) => ({ participant, reason: "council", hop: 0 }));
  return { state: next, newTickets, log: [logged.entry] };
}

/** After a council turn (an answer, a critique, or a pass, which names the member absent for the round). */
export function taskCouncilAfterTurn(
  state: TaskState,
  actor: string,
  kind: "answer" | "pass",
  now: number,
  seed: number,
): TaskCouncilStep {
  const c = state.council;
  if (!c) return { state, newTickets: [], log: [] };
  const answered = { ...c.answered, [c.phase]: [...c.answered[c.phase], ...(kind === "answer" ? [actor] : [])] };
  const absent =
    kind === "pass" && c.phase !== 3 ? { ...c.absent, [c.phase]: [...c.absent[c.phase], actor] } : c.absent;
  const next: TaskState = { ...state, council: { ...c, answered, absent } };
  if (c.phase === 3) {
    // The chair's verdict is a result (review); a pass leaves nobody to write it.
    return kind === "pass"
      ? { state: { ...next, status: "waiting_owner", waitReason: "nobody" }, newTickets: [], log: [] }
      : { state: next, newTickets: [], log: [] };
  }
  return phaseComplete(next) ? taskCouncilAdvance(next, now, seed, false) : { state: next, newTickets: [], log: [] };
}

/**
 * Closes round `phase` now (its timer, or the owner's tap): whoever has not answered is named absent, their
 * round tickets expire, and the next round opens (the owner's tap counts as the round's approval). A no-op
 * unless `phase` is still the open round, so a stale timer never closes the next one (review S4).
 */
export function taskCouncilClose(
  state: TaskState,
  phase: TaskCouncilPhase,
  openTickets: readonly TaskTicket[],
  now: number,
  seed: number,
  ownerTapped: boolean,
): TaskCouncilStep & { expireTickets: string[] } {
  const c = state.council;
  // Open only while running, or while it waits on the owner's "Ask me before each round" tap. A task waiting on
  // the owner for anything else (nobody to ask, a spent budget) is never resumed by a timer or a close.
  const open = state.status === "running" || (state.status === "waiting_owner" && state.waitReason === "round");
  if (!c || c.phase !== phase || !open) {
    return { state, newTickets: [], log: [], expireTickets: [] };
  }
  const expected = taskCouncilExpected(state, c.phase);
  const missing = expected.filter((m) => !c.answered[c.phase].includes(m) && (c.phase === 3 || !c.absent[c.phase].includes(m)));
  const expireTickets = openTickets
    .filter((t) => t.status === "open" && (t.reason === "council" || c.phase === 3) && missing.includes(t.participant))
    .map((t) => t.id);
  if (c.phase === 3) {
    return { state: { ...state, status: "waiting_owner", waitReason: "nobody" }, newTickets: [], log: [], expireTickets };
  }
  const absent = { ...c.absent, [c.phase]: [...c.absent[c.phase], ...missing] };
  const advanced = taskCouncilAdvance({ ...state, council: { ...c, absent } }, now, seed, ownerTapped);
  return { ...advanced, expireTickets };
}

/**
 * The one sealed-read rule (S7): a sealed row is readable by its own author, and by everyone once
 * round 3 opens or the task has ended. Every brief and preview goes through this.
 */
export function taskSealedReadable(state: TaskState, reader: string, row: { actor: string; sealed?: true }): boolean {
  if (row.sealed !== true) return true;
  if (row.actor === reader) return true;
  if (state.status === "review" || state.status === "done" || state.status === "expired" || state.status === "stopped") {
    return true;
  }
  return state.council?.phase === 3;
}
