// Ownership: the owner's acts on one task, once per press. A press makes one `clientId` and keeps it until the call settles; while it is in
// flight the same act is refused (Return plus a click, a double tap, a second tap while offline all land as one queued call), and
// every button for that task reads busy. A failed act says the server's own sentence in a toast and changes nothing on screen.
import { TASK_COPY, generateClientId } from "@parley/core";
import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";
import { uiActions } from "../../app/uiStore";
import { useRoom } from "../../data/RoomContext";
import type { TaskOwnerAct, TasksPort } from "../../data/tasks/types";
import { useConfirm } from "../../ui/ConfirmDialog";
import { nameOf } from "./taskWords";
import { useTasksPort } from "./useTasks";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type TaskActBody = DistributiveOmit<TaskOwnerAct, "taskId" | "clientId">;

// ---------------------------------------------------------------- the lock (module level: a card and a page share it)

/** act key (task + the act's own words) -> the clientId of the press that is in flight. */
const inflight = new Map<string, string>();
const busyByTask = new Map<string, number>();
const subscribers = new Set<() => void>();
const notify = () => subscribers.forEach((f) => f());
const subscribe = (f: () => void) => (subscribers.add(f), () => void subscribers.delete(f));

/** Test helper: forget every call in flight. */
export function resetTaskActLocks(): void {
  inflight.clear();
  busyByTask.clear();
  notify();
}

/**
 * Makes one act. Returns `null` when the same act is already in flight (nothing is sent), the server's answer otherwise; a refusal
 * or a transport error throws. The `clientId` made for this press is held until the call settles, then dropped.
 */
export async function guardedAct(port: TasksPort, taskId: string, body: TaskActBody): Promise<Awaited<ReturnType<TasksPort["act"]>> | null> {
  const key = `${taskId}|${JSON.stringify(body)}`;
  if (inflight.has(key)) return null;
  const clientId = generateClientId();
  inflight.set(key, clientId);
  busyByTask.set(taskId, (busyByTask.get(taskId) ?? 0) + 1);
  notify();
  try {
    return await port.act({ ...body, taskId, clientId } as TaskOwnerAct);
  } finally {
    inflight.delete(key);
    const left = (busyByTask.get(taskId) ?? 1) - 1;
    if (left <= 0) busyByTask.delete(taskId);
    else busyByTask.set(taskId, left);
    notify();
  }
}

/** True while any act on this task is in flight, in any component. */
export function useTaskBusy(taskId: string): boolean {
  return useSyncExternalStore(subscribe, () => (busyByTask.get(taskId) ?? 0) > 0);
}

const FAILED = "That didn't work. Try again.";
export const RELEASE_CHANGED_SENTENCE = "What Accept shares changed. Look again.";
/** The server's sentence for `RELEASE_HASH_REQUIRED`, kept so a bare code still reads calmly. */
export const RELEASE_HASH_REQUIRED_SENTENCE = "This version of the app cannot accept a result safely. Update the app, then accept it.";

export function useTaskActions(taskId: string): {
  busy: boolean;
  run: (body: TaskActBody, done?: string) => Promise<boolean>;
  giveMore: (kind?: "turns" | "writes" | "deadline") => Promise<boolean>;
  continueTask: () => Promise<boolean>;
  wrapUp: () => Promise<boolean>;
  stop: () => void;
  /** "Take it from here": the owner closes the task with the board as it stands (asks first). */
  takeOver: () => void;
  /** Ping: a member reached by Ping opens the Ping sheet; one that checks in is nudged (its stall timer starts again). */
  pingOrNudge: (participant: string, mode?: string) => void;
  handTo: (participant: string, stepId?: string) => Promise<boolean>;
  confirmNode: ReactNode;
} {
  const port = useTasksPort();
  const participants = useRoom((s) => s.participants);
  const busy = useTaskBusy(taskId);
  const { ask, node } = useConfirm();

  const run = useCallback(
    async (body: TaskActBody, done?: string): Promise<boolean> => {
      if (!port) return false;
      try {
        const out = await guardedAct(port, taskId, body);
        if (out === null) return false;
        if (done) toast(done);
        return true;
      } catch (e) {
        // What Accept would share changed after the owner looked: the page already shows the new list; the owner reads it again.
        const data = (e as { cause?: { data?: { code?: string; message?: string } } } | null)?.cause?.data;
        const code = data?.code;
        if (code === "RELEASE_CHANGED" || (e instanceof Error && e.message.includes("would share with the room changed"))) toast.error(RELEASE_CHANGED_SENTENCE);
        else if (code === "RELEASE_HASH_REQUIRED" || (e instanceof Error && e.message === RELEASE_HASH_REQUIRED_SENTENCE)) toast.error(typeof data?.message === "string" && data.message ? data.message : RELEASE_HASH_REQUIRED_SENTENCE);
        else toast.error(e instanceof Error && e.message ? e.message : FAILED);
        return false;
      }
    },
    [port, taskId],
  );

  return {
    busy,
    run,
    giveMore: (kind = "turns") => run({ op: "extend", kind }),
    continueTask: () => run({ op: "continue" }),
    wrapUp: () => run({ op: "wrapUp" }),
    stop: () =>
      ask({
        title: "Stop the task?",
        description: "It ends now. What the agents already did stays on the board.",
        confirmLabel: TASK_COPY.actions.stop,
        run: async () => {
          if (port) await guardedAct(port, taskId, { op: "stop" });
        },
        success: "Task stopped",
      }),
    takeOver: () =>
      ask({
        title: "Take it from here?",
        description: "The task ends now with the board as it stands, and the agents' result is set aside.",
        confirmLabel: TASK_COPY.actions.takeOver,
        run: async () => {
          if (port) await guardedAct(port, taskId, { op: "takeOver" });
        },
        success: "You took it from here",
      }),
    pingOrNudge: (participant: string, mode?: string) => {
      const m = mode ?? participants.find((p) => p.handle === participant)?.mode;
      if (m === "ping" || m === "paste") uiActions.openPing(taskId, participant);
      else void run({ op: "nudge", participant }, `Nudged ${nameOf(participant)}`);
    },
    handTo: (participant, stepId) => run({ op: "reassign", participant, ...(stepId ? { stepId } : {}) }, `Handed to ${nameOf(participant)}`),
    confirmNode: node,
  };
}
