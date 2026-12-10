// Ownership: the live Tasks port — `convex/tasks.ts`, `artifacts.agentReadsEnabled`/`setAgentReadsEnabled` and `artifacts.agentAccess`/
// `setKeepFromAgents` over the one ConvexClient. Reads are subscriptions parsed tolerantly; the owner's acts are mutations, each with the
// caller's `clientId`. Errors reach the screen only as the server's readable sentence.
import type { ConvexClient } from "convex/browser";
import { m, q, readableError, isSessionError } from "./convexApi";
import {
  actResultSchema,
  enabledSchema,
  keepSchema,
  needingRowSchema,
  parseRows,
  pingTextSchema,
  taskCardSchema,
  taskListRowSchema,
  taskPageSchema,
} from "./taskSchemas";
import type { TaskActResult, TaskCardLine, TaskCreateRequest, TaskListItem, TaskNeedingRow, TaskOwnerAct, TaskPage, TaskPageData, TasksPort } from "../tasks/types";

const ref = {
  enabled: q("tasks:enabled"),
  setEnabled: m("tasks:setEnabled"),
  create: m("tasks:create"),
  start: m("tasks:start"),
  editBoard: m("tasks:editBoard"),
  post: m("tasks:post"),
  nudge: m("tasks:nudge"),
  reassign: m("tasks:reassign"),
  extend: m("tasks:extend"),
  continue: m("tasks:continue"),
  stop: m("tasks:stop"),
  takeOver: m("tasks:takeOver"),
  markSeen: m("tasks:markSeen"),
  acceptResult: m("tasks:acceptResult"),
  sendBack: m("tasks:sendBack"),
  wrapUp: m("tasks:wrapUp"),
  paste: m("tasks:paste"),
  closeCouncilRound: m("tasks:closeCouncilRound"),
  setCouncilBasis: m("tasks:setCouncilBasis"),
  pingText: q("tasks:pingText"),
  get: q("tasks:get"),
  list: q("tasks:list"),
  needing: q("tasks:needing"),
  card: q("tasks:card"),
  agentReads: q("artifacts:agentReadsEnabled"),
  setAgentReads: m("artifacts:setAgentReadsEnabled"),
  agentAccess: q("artifacts:agentAccess"),
  setKeep: m("artifacts:setKeepFromAgents"),
} as const;

export type LiveTasksHost = {
  client: () => ConvexClient | null;
  args: (extra?: Record<string, unknown>) => Record<string, unknown>;
  /** The session ended (an UNAUTHORIZED answer). */
  onSessionInvalid: () => void;
};

export class LiveTasks implements TasksPort {
  constructor(private readonly host: LiveTasksHost) {}

  private watch(refx: (typeof ref)[keyof typeof ref], extra: Record<string, unknown>, on: (raw: unknown) => void): () => void {
    const client = this.host.client();
    if (!client || typeof client.onUpdate !== "function") return () => undefined;
    return client.onUpdate(
      refx as typeof ref.enabled,
      this.host.args(extra),
      on,
      (err) => {
        if (isSessionError(err)) this.host.onSessionInvalid();
      },
    );
  }

  private async mutate(refx: (typeof ref)[keyof typeof ref], extra: Record<string, unknown>): Promise<unknown> {
    const client = this.host.client();
    if (!client) throw new Error("Can't reach Parley right now.");
    try {
      return await client.mutation(refx as typeof ref.setEnabled, this.host.args(extra));
    } catch (err) {
      if (isSessionError(err)) this.host.onSessionInvalid();
      throw new Error(readableError(err), { cause: err });
    }
  }

  watchEnabled(cb: (on: boolean) => void): () => void {
    return this.watch(ref.enabled, {}, (raw) => {
      const p = enabledSchema.safeParse(raw);
      if (p.success) cb(p.data.enabled);
    });
  }

  async setEnabled(on: boolean): Promise<void> {
    await this.mutate(ref.setEnabled, { enabled: on });
  }

  watchAgentReads(cb: (on: boolean) => void): () => void {
    return this.watch(ref.agentReads, {}, (raw) => {
      const p = enabledSchema.safeParse(raw);
      if (p.success) cb(p.data.enabled);
    });
  }

  async setAgentReads(on: boolean): Promise<void> {
    await this.mutate(ref.setAgentReads, { enabled: on });
  }

  watchKeep(artifactId: string, cb: (keep: boolean | null) => void): () => void {
    return this.watch(ref.agentAccess, { artifactId }, (raw) => {
      const p = keepSchema.safeParse(raw);
      cb(p.success ? (p.data ? p.data.keepFromAgents : null) : null);
    });
  }

  async setKeep(artifactId: string, keep: boolean): Promise<void> {
    await this.mutate(ref.setKeep, { artifactId, keep });
  }

  watchCard(messageId: string, cb: (card: TaskCardLine | null) => void): () => void {
    return this.watch(ref.card, { messageId }, (raw) => {
      const p = taskCardSchema.safeParse(raw);
      if (p.success) cb(p.data as TaskCardLine | null);
    });
  }

  watchTask(taskId: string, page: TaskPage, cb: (data: TaskPageData | null) => void): () => void {
    return this.watch(ref.get, { taskId, ...(page.beforeSeq !== undefined ? { beforeSeq: page.beforeSeq } : {}), ...(page.beforeN !== undefined ? { beforeN: page.beforeN } : {}) }, (raw) => {
      const p = taskPageSchema.safeParse(raw);
      if (p.success) cb(p.data as TaskPageData | null);
    });
  }

  watchList(cb: (items: TaskListItem[]) => void): () => void {
    return this.watch(ref.list, { limit: 50 }, (raw) => {
      // A draft is a task the owner never started (a refused Start leaves one): it has no page worth opening, so it is not listed.
      const rows = parseRows(taskListRowSchema, raw);
      if (rows) cb(rows.filter((r) => r.status !== "draft") as TaskListItem[]);
    });
  }

  watchNeeding(cb: (rows: TaskNeedingRow[]) => void): () => void {
    return this.watch(ref.needing, {}, (raw) => {
      const rows = parseRows(needingRowSchema, raw);
      if (rows) cb(rows as TaskNeedingRow[]);
    });
  }

  private result(raw: unknown): TaskActResult {
    return actResultSchema.parse(raw) as TaskActResult;
  }

  async create(input: TaskCreateRequest): Promise<TaskActResult> {
    const { roomId, ...rest } = input;
    return this.result(await this.mutate(ref.create, { ...(roomId !== undefined ? { roomId } : {}), ...rest }));
  }

  async act(act: TaskOwnerAct): Promise<TaskActResult> {
    const { op, ...rest } = act;
    return this.result(await this.mutate(ref[op], rest));
  }

  async markSeen(taskId: string): Promise<void> {
    await this.mutate(ref.markSeen, { taskId });
  }

  async pingText(taskId: string, participant: string): Promise<{ text: string; hasTurn: boolean } | null> {
    const client = this.host.client();
    if (!client) return null;
    try {
      const raw = await client.query(ref.pingText as typeof ref.enabled, this.host.args({ taskId, participant }));
      const p = pingTextSchema.safeParse(raw);
      return p.success ? p.data : null;
    } catch (err) {
      if (isSessionError(err)) this.host.onSessionInvalid();
      throw new Error(readableError(err), { cause: err });
    }
  }
}
