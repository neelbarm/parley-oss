// Ownership: One way for every Tasks control to act. An act is keyed by (task, op, target): while one is in flight a second press of
// the same control does nothing (Return plus a tap, a double tap, a tap while offline all land on the same lock, which is shared by
// every card and page, not per screen), and its buttons draw busy. The clientId is made once per press and kept until the act settles:
// it is dropped after success or after the server refuses, and kept when only the transport failed, so pressing again is truly the
// same act and the server de-duplicates it. A refusal is one calm sentence (the server's words, never a raw error); success is a light haptic.
import { useCallback, useSyncExternalStore } from "react";
import { useUi } from "../components/ui/UiProvider";
import { useTasksBackend } from "../data/tasks/TasksContext";
import { TaskError, type TaskAct, type TasksBackend } from "../data/tasks/types";
import { TASK_FALLBACK } from "../data/tasks/live";
import { haptics } from "../lib/haptics";
import { newClientId, type OwnerActionId } from "./taskWords";

const inflight = new Set<string>();
const kept = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;
const bump = () => {
  version++;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const snapshot = () => version;

export const actKey = (taskId: string, op: string, target = "") => `${taskId}|${op}|${target}`;

/** For tests: forget every lock and kept id. */
export function resetTaskActs(): void {
  inflight.clear();
  kept.clear();
  bump();
}

export type RunOptions = {
  /** The target the act is about (a step, a member, the text sent), so two different acts of one kind do not block each other. */
  target?: string;
  /** Asked after the lock is taken (a confirm); false cancels without acting. */
  confirm?: () => Promise<boolean>;
};

/** The server's own sentence for a refusal; two codes carry a fixed one so a bare code still reads calmly. */
export const RELEASE_HASH_WORDS = "This version of the app cannot accept a result safely. Update the app, then accept it.";
function refusalWords(e: unknown): string {
  if (e instanceof TaskError && e.code === "RELEASE_CHANGED") return "What Accept shares changed. Look again.";
  if (e instanceof TaskError && e.code === "RELEASE_HASH_REQUIRED") return RELEASE_HASH_WORDS;
  return e instanceof Error && e.message ? e.message : TASK_FALLBACK;
}

export function useTaskActs(taskId = "") {
  const backend = useTasksBackend();
  const ui = useUi();
  useSyncExternalStore(subscribe, snapshot, snapshot);
  const run = useCallback(
    async (op: string, fn: (b: TasksBackend, clientId: string) => Promise<TaskAct>, done?: string, opts: RunOptions = {}): Promise<boolean> => {
      if (!backend) return false;
      const key = actKey(taskId, op, opts.target);
      if (inflight.has(key)) return false;
      inflight.add(key);
      bump();
      try {
        if (opts.confirm && !(await opts.confirm())) return false;
        let clientId = kept.get(key);
        if (!clientId) {
          clientId = newClientId(op);
          kept.set(key, clientId);
        }
        try {
          await fn(backend, clientId);
        } catch (e) {
          // Only a transport failure keeps the id: the server may have taken the act, so a retry must be the same act.
          if (!(e instanceof TaskError) || e.code !== null) kept.delete(key);
          ui.toast(refusalWords(e));
          return false;
        }
        kept.delete(key);
        haptics.success();
        if (done) ui.toast(done);
        return true;
      } finally {
        inflight.delete(key);
        bump();
      }
    },
    [backend, ui, taskId],
  );
  const busy = useCallback((op: string, target = "") => inflight.has(actKey(taskId, op, target)), [taskId]);
  return { backend, run, busy };
}

/** The (op, target) an owner action locks on. */
const LOCK: Partial<Record<OwnerActionId, [string, string]>> = {
  continue: ["continue", ""],
  "give-turns": ["give", "turns"],
  "give-writes": ["give", "writes"],
  "give-time": ["give", "deadline"],
  "wrap-up": ["wrap", ""],
  stop: ["stop", ""],
  "take-over": ["takeover", ""],
};

/** The acts the paused block, the card and Today share. Stop and Take it from here ask first. */
export function useOwnerActionRunner(taskId: string) {
  const { run } = useTaskActs(taskId);
  const ui = useUi();
  return useCallback(
    async (id: OwnerActionId, ctx: { reason?: string | null } = {}): Promise<boolean> => {
      switch (id) {
        case "continue":
          return run("continue", (b, c) => b.continueTask(taskId, c));
        case "give-turns":
          return run("give", (b, c) => b.extend(taskId, "turns", c), "12 more turns given", { target: "turns" });
        case "give-writes":
          return run("give", (b, c) => b.extend(taskId, "writes", c), "6 more writes given", { target: "writes" });
        case "give-time":
          return run("give", (b, c) => b.extend(taskId, "deadline", c), "Another day given", { target: "deadline" });
        case "wrap-up":
          return run("wrap", (b, c) => b.wrapUp(taskId, c), "Asked the lead to wrap up");
        case "stop":
          return run("stop", (b, c) => b.stop(taskId, c), "Stopped", {
            confirm: () => ui.confirm({ title: "Stop this task?", message: "Nothing more will run. What was done stays on the board.", confirmLabel: "Stop the task", destructive: true }),
          });
        case "take-over":
          return run("takeover", (b, c) => b.takeOver(taskId, c), "Closed with the board as it stands", {
            confirm: () => ui.confirm({ title: "Take it from here?", message: "The task closes with the board as it stands and no result from the agents. Nothing more will run.", confirmLabel: "Take it from here" }),
          });
        default:
          void ctx;
          return false;
      }
    },
    [run, taskId, ui],
  );
}

/** Whether an owner action of this task is in flight (its button draws busy and does nothing). */
export function useOwnerActionBusy(taskId: string): (id: OwnerActionId) => boolean {
  const { busy } = useTaskActs(taskId);
  return useCallback(
    (id) => {
      const l = LOCK[id];
      return l ? busy(l[0], l[1]) : false;
    },
    [busy],
  );
}
