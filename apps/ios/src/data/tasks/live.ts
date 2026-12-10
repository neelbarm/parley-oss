// Ownership: Live Tasks: the owner's `tasks.*` and the two `artifacts.*` switches over the shared Convex client. Reads are
// subscriptions (`onUpdate`), so a turn an agent files reaches the card and the page at once. Every call carries the session only.
// A refusal is rethrown as the server's own sentence plus its code, never with `cause`: a transport error can quote what was sent.
import type { ConvexReactClient } from "convex/react";
import { api } from "../convexApi";
import type { TaskFinishCheck, TaskFinishCount } from "@parley/core";
import { TaskError, type TaskAct, type TaskCardView, type TaskListItem, type TaskPage, type TasksBackend, type Unsub } from "./types";

type Client = Pick<ConvexReactClient, "query" | "mutation" | "watchQuery">;

function readData(err: unknown): { message: string | null; code: string | null } {
  if (err && typeof err === "object" && "data" in err) {
    const data = (err as { data?: unknown }).data;
    if (data && typeof data === "object") {
      const d = data as { message?: unknown; code?: unknown };
      return { message: typeof d.message === "string" ? d.message : null, code: typeof d.code === "string" ? d.code : null };
    }
  }
  return { message: null, code: null };
}

export const TASK_FALLBACK = "That did not work. Check the connection and try again.";

export function taskError(err: unknown): TaskError {
  const { message, code } = readData(err);
  return new TaskError(message ?? TASK_FALLBACK, code);
}

async function guard<T>(p: () => Promise<T>): Promise<T> {
  try {
    return await p();
  } catch (err) {
    throw taskError(err);
  }
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** FINISH: the card's counts, or null when absent (an older server) or garbled: no chip, never a wrong one. */
function finishOf(v: unknown): TaskFinishCount | null {
  if (!v || typeof v !== "object") return null;
  const f = v as Record<string, unknown>;
  return isNum(f.total) && isNum(f.met) && isNum(f.unchecked) ? { total: f.total, met: f.met, unchecked: f.unchecked } : null;
}

/** FINISH: each check read on its own; a garbled one is dropped, so its line reads as not checked. */
function checksOf(v: unknown): TaskFinishCheck[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((c): TaskFinishCheck[] => {
    if (!c || typeof c !== "object") return [];
    const x = c as Record<string, unknown>;
    if (!isNum(x.n) || !Number.isInteger(x.n) || typeof x.met !== "boolean") return [];
    return [typeof x.note === "string" ? { n: x.n, met: x.met, note: x.note } : { n: x.n, met: x.met }];
  });
}

/** `tasks.get`, with FINISH's fields read tolerantly: the owner's lines (text only) and the result's checks, empty from an older server. */
export function pageFromServer(p: TaskPage | null): TaskPage | null {
  if (!p) return null;
  const task = p.task as TaskPage["task"] & { doneWhen?: unknown };
  const doneWhen = Array.isArray(task.doneWhen) ? task.doneWhen.filter((x): x is string => typeof x === "string") : [];
  const result = task.result ? { ...task.result, checks: checksOf((task.result as { checks?: unknown }).checks) } : null;
  return { ...p, task: { ...task, doneWhen, result } };
}

/** `tasks.card` serves each step with its state; the card's meter is one segment per counted step (skipped steps are not counted, blocked reads as to do). */
export function cardFromServer(v: { taskId: unknown; steps?: { id: string; status: string }[] } & Record<string, unknown>): TaskCardView {
  const steps = (v.steps ?? []).filter((s) => s.status !== "skipped").map((s) => (s.status === "done" ? ("done" as const) : s.status === "doing" ? ("doing" as const) : ("todo" as const)));
  return { ...(v as unknown as TaskCardView), taskId: String(v.taskId), steps, finish: finishOf(v.finish) };
}

/** A draft is a task the owner has not started (a refused Start leaves one): it is not a task the owner has, so no list shows it. */
export function listFromServer(rows: TaskListItem[]): TaskListItem[] {
  return rows.filter((r) => r.status !== "draft").map((r) => ({ ...r, id: String(r.id), roomId: String(r.roomId) }));
}

export function createLiveTasks(client: Client, sessionToken: string): TasksBackend {
  const live = <A, R>(query: unknown, args: A, cb: (v: R) => void): Unsub => {
    // The generated reference types are per query; the call sites below are checked by the return mapping.
    const w = client.watchQuery(query as never, args as never);
    const push = () => {
      try {
        const v = w.localQueryResult() as unknown;
        if (v !== undefined) cb(v as R);
      } catch {
        // A failed read leaves the last value on screen; the error boundary owns auth failures.
      }
    };
    const unsub = w.onUpdate(push);
    push();
    return () => unsub();
  };
  const id = (taskId: string) => taskId as never;
  const act = (p: Promise<{ taskId: string; status: TaskAct["status"]; waitReason: TaskAct["waitReason"]; deduped: boolean }>): Promise<TaskAct> =>
    guard(async () => {
      const r = await p;
      return { taskId: String(r.taskId), status: r.status, waitReason: r.waitReason, deduped: r.deduped };
    });

  return {
    mode: "live",
    watchEnabled: (cb) => live<object, { enabled: boolean }>(api.tasks.enabled, { sessionToken }, (v) => cb(v.enabled)),
    setEnabled: async (on) => void (await guard(() => client.mutation(api.tasks.setEnabled, { sessionToken, enabled: on }))),
    watchAgentReads: (cb) => live<object, { enabled: boolean }>(api.artifacts.agentReadsEnabled, { sessionToken }, (v) => cb(v.enabled)),
    setAgentReads: async (on) => void (await guard(() => client.mutation(api.artifacts.setAgentReadsEnabled, { sessionToken, enabled: on }))),
    keepFromAgents: (artifactId) =>
      guard(async () => (await client.query(api.artifacts.agentAccess, { sessionToken, artifactId: artifactId as never }))?.keepFromAgents ?? false),
    watchKept: (artifactId, cb) => live<object, { keepFromAgents: boolean } | null>(api.artifacts.agentAccess, { sessionToken, artifactId: artifactId as never }, (v) => cb(v?.keepFromAgents ?? false)),
    setKeepFromAgents: (artifactId, keep) => guard(async () => (await client.mutation(api.artifacts.setKeepFromAgents, { sessionToken, artifactId: artifactId as never, keep })).keepFromAgents),
    watchList: (roomId, cb) => live<object, TaskListItem[]>(api.tasks.list, { sessionToken, ...(roomId ? { roomId: roomId as never } : {}), limit: 30 }, (v) => cb(listFromServer(v))),
    watchNeeding: (cb) => live(api.tasks.needing, { sessionToken }, cb as never),
    watchCard: (messageId, cb) => live<object, TaskCardView | null>(api.tasks.card, { sessionToken, messageId: messageId as never }, (v) => cb(v ? cardFromServer(v as never) : null)),
    watchPage: (taskId, cb) => live<object, TaskPage | null>(api.tasks.get, { sessionToken, taskId: id(taskId) }, (v) => cb(pageFromServer(v))),
    olderPage: (taskId, before) => guard(async () => pageFromServer((await client.query(api.tasks.get, { sessionToken, taskId: id(taskId), ...before })) as TaskPage | null)),
    pingText: (taskId, participant) => guard(async () => await client.query(api.tasks.pingText, { sessionToken, taskId: id(taskId), participant })),

    create: (d, roomId, clientId) =>
      act(
        client.mutation(api.tasks.create, {
          sessionToken,
          clientId,
          ...(roomId ? { roomId: roomId as never } : {}),
          title: d.title,
          goal: d.goal,
          // A council's budget is 2N + 1 turns and it has no checkpoint: the server's own rule, so neither is sent.
          ...(d.type === "council"
            ? { type: "council" as const, members: d.members, lead: d.lead, askEachRound: Boolean(d.askEachRound), deadlineMs: d.deadlineMs }
            : { type: "work" as const, members: d.members, lead: d.lead, turnsMax: d.turnsMax, checkpointEvery: d.checkpointEvery, deadlineMs: d.deadlineMs }),
          // FINISH: only when the owner wrote a line, so an older server is never sent a field it does not know.
          ...(d.doneWhen && d.doneWhen.length > 0 ? { doneWhen: d.doneWhen } : {}),
        }),
      ),
    start: (taskId, clientId) => act(client.mutation(api.tasks.start, { sessionToken, clientId, taskId: id(taskId) })),
    editBoard: (taskId, edits, clientId) => act(client.mutation(api.tasks.editBoard, { sessionToken, clientId, taskId: id(taskId), edits })),
    post: (taskId, text, to, clientId) => act(client.mutation(api.tasks.post, { sessionToken, clientId, taskId: id(taskId), text, ...(to ? { to } : {}) })),
    nudge: (taskId, participant, clientId) => act(client.mutation(api.tasks.nudge, { sessionToken, clientId, taskId: id(taskId), participant })),
    reassign: (taskId, participant, stepId, clientId) => act(client.mutation(api.tasks.reassign, { sessionToken, clientId, taskId: id(taskId), participant, ...(stepId ? { stepId } : {}) })),
    extend: (taskId, kind, clientId) => act(client.mutation(api.tasks.extend, { sessionToken, clientId, taskId: id(taskId), kind })),
    continueTask: (taskId, clientId) => act(client.mutation(api.tasks.continue, { sessionToken, clientId, taskId: id(taskId) })),
    closeCouncilRound: (taskId, clientId) => act(client.mutation(api.tasks.closeCouncilRound, { sessionToken, clientId, taskId: id(taskId) })),
    setCouncilBasis: (taskId, turn, clientId) => act(client.mutation(api.tasks.setCouncilBasis, { sessionToken, clientId, taskId: id(taskId), turn })),
    stop: (taskId, clientId) => act(client.mutation(api.tasks.stop, { sessionToken, clientId, taskId: id(taskId) })),
    acceptResult: (taskId, contentHash, clientId, releaseHash) => act(client.mutation(api.tasks.acceptResult, { sessionToken, clientId, taskId: id(taskId), contentHash, ...(releaseHash !== undefined ? { releaseHash } : {}) })),
    sendBack: (taskId, note, clientId) => act(client.mutation(api.tasks.sendBack, { sessionToken, clientId, taskId: id(taskId), ...(note ? { note } : {}) })),
    wrapUp: (taskId, clientId) => act(client.mutation(api.tasks.wrapUp, { sessionToken, clientId, taskId: id(taskId) })),
    paste: (taskId, participant, text, clientId) => act(client.mutation(api.tasks.paste, { sessionToken, clientId, taskId: id(taskId), participant, text })),
    takeOver: (taskId, clientId) => act(client.mutation(api.tasks.takeOver, { sessionToken, clientId, taskId: id(taskId) })),
    markSeen: async (taskId) => {
      // Best effort: a failed stamp only leaves the "changed" mark up a little longer.
      await client.mutation(api.tasks.markSeen, { sessionToken, taskId: id(taskId) }).catch(() => undefined);
    },
  };
}
