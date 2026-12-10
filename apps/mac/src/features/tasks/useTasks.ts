// Ownership: React bindings for the Tasks port — each hook watches one read and returns its latest value (or `undefined` until it
// has answered). A backend with no Tasks port, and tasks switched off, both read as "no task UI".
import { useEffect, useMemo, useState } from "react";
import { useBackend } from "../../data/RoomContext";
import type { TaskCardLine, TaskListItem, TaskNeedingRow, TaskPage, TaskPageData, TasksPort } from "../../data/tasks/types";

/** Watches `subscribe(cb)` while `key` stays the same. `undefined` until the first answer. */
function useWatched<T>(subscribe: ((cb: (v: T) => void) => () => void) | null, key: string): T | undefined {
  const [value, setValue] = useState<{ key: string; v: T } | undefined>(undefined);
  useEffect(() => {
    if (!subscribe) return;
    return subscribe((v) => setValue({ key, v }));
    // `subscribe` is rebuilt each render; `key` names what it watches.
  }, [key, subscribe === null]);
  return subscribe && value?.key === key ? value.v : undefined;
}

export function useTasksPort(): TasksPort | null {
  return useBackend().tasks ?? null;
}

/** True only when the server says tasks are on. Off, unknown and no port all read false: no task UI is drawn. */
export function useTasksEnabled(): boolean {
  const port = useTasksPort();
  const on = useWatched<boolean>(port ? (cb) => port.watchEnabled(cb) : null, "enabled");
  return on === true;
}

/**
 * Whether task UI that only reads or stops is drawn: cards, pages, the Tasks segment and Needs you rows. True whenever the backend has a
 * Tasks port, whatever the switch says (a task that exists is always reachable, so the owner can read it, stop it or continue it). The switch
 * gates only what makes something new: New task, Make a task from this, Start and Paste a reply.
 */
export function useTasksReadable(): boolean {
  return useTasksPort() !== null;
}

/** The switch's own value for Settings: `undefined` until known. */
export function useTasksSwitch(): boolean | undefined {
  const port = useTasksPort();
  return useWatched<boolean>(port ? (cb) => port.watchEnabled(cb) : null, "enabled");
}

export function useAgentReadsSwitch(): boolean | undefined {
  const port = useTasksPort();
  return useWatched<boolean>(port ? (cb) => port.watchAgentReads(cb) : null, "reads");
}

/** Whether one artifact is kept from agents: `null` while unknown. */
export function useKeepFromAgents(artifactId: string | null): boolean | null {
  const port = useTasksPort();
  const v = useWatched<boolean | null>(port && artifactId ? (cb) => port.watchKeep(artifactId, cb) : null, `keep:${artifactId ?? ""}`);
  return v ?? null;
}

export function useTaskCard(messageId: string | null): TaskCardLine | null | undefined {
  const port = useTasksPort();
  return useWatched<TaskCardLine | null>(port && messageId ? (cb) => port.watchCard(messageId, cb) : null, `card:${messageId ?? ""}`);
}

export function useTaskPage(taskId: string | null, page: TaskPage = {}): TaskPageData | null | undefined {
  const port = useTasksPort();
  const pageKey = useMemo(() => `${page.beforeSeq ?? ""}:${page.beforeN ?? ""}`, [page.beforeSeq, page.beforeN]);
  return useWatched<TaskPageData | null>(port && taskId ? (cb) => port.watchTask(taskId, page, cb) : null, `task:${taskId ?? ""}:${pageKey}`);
}

export function useTaskList(on: boolean): TaskListItem[] | undefined {
  const port = useTasksPort();
  return useWatched<TaskListItem[]>(port && on ? (cb) => port.watchList(cb) : null, "list");
}

export function useTaskNeeding(on: boolean): TaskNeedingRow[] | undefined {
  const port = useTasksPort();
  return useWatched<TaskNeedingRow[]>(port && on ? (cb) => port.watchNeeding(cb) : null, "needing");
}
