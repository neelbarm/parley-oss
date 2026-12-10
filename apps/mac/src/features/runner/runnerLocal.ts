// Ownership: what only this Mac knows about its runner — which seats are taking a turn right now, the last run it finished here,
// and the "Keep this Mac awake while a task runs" preference (per device, in local storage). The supervisor writes it; the This
// Mac panel reads it. Never holds a prompt, an output or a path.
import { useSyncExternalStore } from "react";
import { Store } from "../../data/store";

export type LastRun = { at: number; participant: string; ok: boolean; code: string | null };

export type RunnerLocalState = {
  /** Seats with a run in progress on this Mac. */
  running: string[];
  lastRun: LastRun | null;
  keepAwake: boolean;
  /**
   * Why the supervisor is holding back although jobs wait: the program is not set up or not an accepted version (`program`), or
   * the runner stopped itself after a confinement, sign-in or version failure and waits for the owner's Resume (`stopped`).
   */
  held: "program" | "stopped" | null;
};

const KEEP_KEY = "parley.runner.keepAwake";
const LAST_KEY = "parley.runner.lastRun";

function readKeep(): boolean {
  try {
    return window.localStorage.getItem(KEEP_KEY) === "1";
  } catch {
    return false;
  }
}

function readLast(): LastRun | null {
  try {
    const raw = window.localStorage.getItem(LAST_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<LastRun>;
    if (typeof v.at !== "number" || typeof v.participant !== "string" || typeof v.ok !== "boolean") return null;
    return { at: v.at, participant: v.participant, ok: v.ok, code: typeof v.code === "string" ? v.code : null };
  } catch {
    return null;
  }
}

export const runnerLocal = new Store<RunnerLocalState>({ running: [], lastRun: readLast(), keepAwake: readKeep(), held: null });

export const runnerLocalActions = {
  setRunning(participant: string, on: boolean): void {
    runnerLocal.update((s) => {
      const has = s.running.includes(participant);
      if (on === has) return s;
      return { ...s, running: on ? [...s.running, participant] : s.running.filter((p) => p !== participant) };
    });
  },
  setLastRun(run: LastRun): void {
    try {
      window.localStorage.setItem(LAST_KEY, JSON.stringify(run));
    } catch {
      /* private mode: kept for this session only */
    }
    runnerLocal.update((s) => ({ ...s, lastRun: run }));
  },
  setKeepAwake(on: boolean): void {
    try {
      window.localStorage.setItem(KEEP_KEY, on ? "1" : "0");
    } catch {
      /* kept for this session only */
    }
    runnerLocal.update((s) => (s.keepAwake === on ? s : { ...s, keepAwake: on }));
  },
  setHeld(held: RunnerLocalState["held"]): void {
    runnerLocal.update((s) => (s.held === held ? s : { ...s, held }));
  },
  /** Tests and sign-out. */
  reset(): void {
    runnerLocal.update(() => ({ running: [], lastRun: null, keepAwake: false, held: null }));
  },
};

export function useRunnerLocal(): RunnerLocalState {
  return useSyncExternalStore(runnerLocal.subscribe, runnerLocal.get, runnerLocal.get);
}
