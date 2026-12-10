// Ownership: Which Tasks backend the app uses (demo or live) and the small hooks the screens read it through. A backend that is
// absent (a test, a build without Convex) means "no tasks". The switch gates only what creates work (`useTasksEnabled`: New task…,
// Make a task from this, the create sheet, paste): the reads (list, needing, card, page) always run, so a task that exists can still
// be found, stopped, continued and read while tasks are off (agent turns freeze meanwhile; the owner's own acts still work).
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { DeviceSession } from "../session";
import { getConvexClient } from "../convexApi";
import { createLiveTasks } from "./live";
import { getDemoTasks } from "./demo";
import type { TaskCardView, TaskListItem, TaskNeedingRow, TaskPage, TasksBackend, Unsub } from "./types";

export const TasksContext = createContext<TasksBackend | null>(null);
const EnabledContext = createContext<boolean>(false);

/** Mounts a backend and reads its on/off once for every screen below (one subscription, not one per message). */
export function TasksScope({ backend, children }: { backend: TasksBackend | null; children: ReactNode }) {
  const on = useWatch<boolean>(backend, (x, cb) => x.watchEnabled(cb), "enabled") === true;
  return (
    <TasksContext.Provider value={backend}>
      <EnabledContext.Provider value={on}>{children}</EnabledContext.Provider>
    </TasksContext.Provider>
  );
}

export function useTasksBackend(): TasksBackend | null {
  return useContext(TasksContext);
}

export function DemoTasksProvider({ children }: { children: ReactNode }) {
  return <TasksScope backend={getDemoTasks()}>{children}</TasksScope>;
}

export function LiveTasksProvider({ session, children }: { session: DeviceSession; children: ReactNode }) {
  const token = session.sessionToken;
  const backend = useMemo(() => {
    const client = getConvexClient();
    return client ? createLiveTasks(client, token) : null;
  }, [token]);
  return <TasksScope backend={backend}>{children}</TasksScope>;
}

/** Subscribes while mounted; `undefined` is "not read yet". */
function useWatch<T>(backend: TasksBackend | null, watch: ((b: TasksBackend, cb: (v: T) => void) => Unsub) | null, key: string): T | undefined {
  const [value, setValue] = useState<T | undefined>(undefined);
  useEffect(() => {
    setValue(undefined);
    if (!backend || !watch) return;
    return watch(backend, setValue);
    // `watch` is a stable literal at each call site; the key says when it means something else.
  }, [backend, key]);
  return value;
}

/** True only once the server has answered "on". */
export function useTasksEnabled(): boolean {
  return useContext(EnabledContext);
}

export function useTasksSwitch(): { enabled: boolean | undefined; set: (on: boolean) => Promise<void> } {
  const b = useTasksBackend();
  const enabled = useWatch<boolean>(b, (x, cb) => x.watchEnabled(cb), "enabled");
  const set = useCallback(async (on: boolean) => void (await b?.setEnabled(on)), [b]);
  return { enabled, set };
}

export function useAgentReadsSwitch(): { enabled: boolean | undefined; set: (on: boolean) => Promise<void> } {
  const b = useTasksBackend();
  const enabled = useWatch<boolean>(b, (x, cb) => x.watchAgentReads(cb), "reads");
  const set = useCallback(async (on: boolean) => void (await b?.setAgentReads(on)), [b]);
  return { enabled, set };
}

export function useTaskCard(messageId: string): TaskCardView | null | undefined {
  const b = useTasksBackend();
  return useWatch<TaskCardView | null>(b, (x, cb) => x.watchCard(messageId, cb), `card:${messageId}`);
}

export function useTaskPage(taskId: string): TaskPage | null | undefined {
  const b = useTasksBackend();
  return useWatch<TaskPage | null>(b, (x, cb) => x.watchPage(taskId, cb), `page:${taskId}`);
}

export function useTaskList(roomId: string | null): TaskListItem[] | undefined {
  const b = useTasksBackend();
  return useWatch<TaskListItem[]>(b, (x, cb) => x.watchList(roomId, cb), `list:${roomId ?? "all"}`);
}

export function useTasksNeeding(): TaskNeedingRow[] {
  const b = useTasksBackend();
  return useWatch<TaskNeedingRow[]>(b, (x, cb) => x.watchNeeding(cb), "needing") ?? [];
}

/**
 * "Kept from agents" for one document. The summary's `ownerOnly` is the answer when the room served it (no read per object);
 * otherwise the backend is followed, so a change on another device shows without remounting. `null` until known.
 * `set` flips it and shows the new value at once, until the summary or the subscription says otherwise.
 */
export function useKeepFromAgents(artifactId: string, enabled = true, summaryKept?: boolean): { kept: boolean | null; set: (keep: boolean) => Promise<boolean> } {
  const b = useTasksBackend();
  const [watched, setWatched] = useState<boolean | null>(null);
  const [local, setLocal] = useState<{ from: boolean | undefined; value: boolean } | null>(null);
  useEffect(() => {
    setWatched(null);
    if (!b || !enabled || summaryKept !== undefined) return;
    return b.watchKept(artifactId, setWatched);
  }, [b, artifactId, enabled, summaryKept !== undefined]);
  const set = useCallback(
    async (keep: boolean) => {
      if (!b) return false;
      const v = await b.setKeepFromAgents(artifactId, keep);
      setLocal({ from: summaryKept, value: v });
      return v;
    },
    [b, artifactId, summaryKept],
  );
  // A value the owner just set stands until the summary moves on from what it was when the owner set it.
  const kept = local && local.from === summaryKept ? local.value : summaryKept !== undefined ? summaryKept : watched;
  return { kept: enabled ? kept : null, set };
}
