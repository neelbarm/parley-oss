// Ownership: the live runner port — `convex/runner.ts` (TB6's TR1 contract) over the one ConvexClient. Reads are subscriptions
// parsed with Zod (a row that does not parse is dropped, never guessed); acts are owner mutations. The prompt a claim returns is
// handed to Rust and never logged.
import type { ConvexClient } from "convex/browser";
import { z } from "zod";
import { m, q, readableError, isSessionError } from "./convexApi";
import type {
  RunnerBeatResult,
  RunnerClaimResult,
  RunnerFinishArgs,
  RunnerFinishResult,
  RunnerPort,
  RunnerQueueJob,
  RunnerQueueView,
  RunnerSettingsView,
  RunnerStatusView,
} from "../runner/types";

const ref = {
  enabled: q("runner:enabled"),
  status: q("runner:status"),
  queue: q("runner:queue"),
  setEnabled: m("runner:setEnabled"),
  setPaused: m("runner:setPaused"),
  setDailyCap: m("runner:setDailyCap"),
  markThisDevice: m("runner:markThisDevice"),
  claim: m("runner:claim"),
  heartbeat: m("runner:heartbeat"),
  finish: m("runner:finish"),
} as const;

const seat = z.object({ participant: z.string(), cli: z.literal("claude") });

export const settingsSchema = z.object({
  enabled: z.boolean(),
  paused: z.boolean(),
  dailyCap: z.number(),
  dailyCapCeiling: z.number(),
  deviceMarked: z.boolean(),
  thisDevice: z.boolean(),
  seats: z.array(seat),
});

export const statusSchema = settingsSchema.extend({
  runnerSeenAt: z.number().nullable(),
  seenRecentlyMs: z.number(),
  seats: z.array(seat.extend({ runsToday: z.number() })),
  resetsAt: z.number(),
  queued: z.number(),
  claimed: z.number(),
});

const jobSchema = z.object({
  jobId: z.string(),
  kind: z.enum(["task_turn", "room_reply"]),
  participant: z.string(),
  roomId: z.string(),
  taskId: z.string().nullable(),
  status: z.string(),
  attempts: z.number(),
  createdAt: z.number(),
  notBefore: z.number().nullable(),
  expiresAt: z.number().nullable(),
  leaseUntil: z.number().nullable(),
});

const queueHead = z.object({ enabled: z.boolean(), paused: z.boolean(), deviceMarked: z.boolean(), thisDevice: z.boolean(), jobs: z.array(z.unknown()) });

/** Jobs the queue lists, dropping any row that does not parse or is not queued/claimed. */
export function parseQueue(raw: unknown): RunnerQueueView | null {
  const head = queueHead.safeParse(raw);
  if (!head.success) return null;
  const jobs: RunnerQueueJob[] = [];
  for (const j of head.data.jobs) {
    const p = jobSchema.safeParse(j);
    if (p.success && (p.data.status === "queued" || p.data.status === "claimed")) jobs.push(p.data as RunnerQueueJob);
  }
  return { ...head.data, jobs };
}

const refusalSchema = z.object({ ok: z.literal(false), code: z.string(), message: z.string(), retryAt: z.number().optional(), serverNow: z.number().optional() });

const claimSchema = z.union([
  z.object({
    ok: z.literal(true),
    job: z.object({
      jobId: z.string(),
      attempt: z.number(),
      kind: z.enum(["task_turn", "room_reply"]),
      participant: z.string(),
      cli: z.literal("claude"),
      roomId: z.string(),
      taskId: z.string().nullable(),
      leaseUntil: z.number(),
      prompt: z.string(),
    }),
  }),
  refusalSchema,
]);

const beatSchema = z.union([z.object({ ok: z.literal(true), leaseUntil: z.number().nullable() }), refusalSchema]);
const finishSchema = z.union([z.object({ ok: z.literal(true), jobStatus: z.string(), code: z.string().nullable().optional() }), refusalSchema]);

export type LiveRunnerHost = {
  client: () => ConvexClient | null;
  args: (extra?: Record<string, unknown>) => Record<string, unknown>;
  onSessionInvalid: () => void;
};

export class LiveRunner implements RunnerPort {
  constructor(private readonly host: LiveRunnerHost) {}

  private watch(refx: (typeof ref)[keyof typeof ref], on: (raw: unknown) => void): () => void {
    const client = this.host.client();
    if (!client || typeof client.onUpdate !== "function") return () => undefined;
    return client.onUpdate(refx as typeof ref.queue, this.host.args({}), on, (err) => {
      if (isSessionError(err)) this.host.onSessionInvalid();
    });
  }

  private async mutate(refx: (typeof ref)[keyof typeof ref], extra: Record<string, unknown>): Promise<unknown> {
    const client = this.host.client();
    if (!client) throw new Error("Can't reach Parley right now.");
    try {
      return await client.mutation(refx as typeof ref.claim, this.host.args(extra));
    } catch (err) {
      if (isSessionError(err)) this.host.onSessionInvalid();
      throw new Error(readableError(err), { cause: err });
    }
  }

  watchQueue(cb: (q: RunnerQueueView) => void): () => void {
    return this.watch(ref.queue, (raw) => {
      const v = parseQueue(raw);
      if (v) cb(v);
    });
  }

  watchStatus(cb: (s: RunnerStatusView) => void): () => void {
    return this.watch(ref.status, (raw) => {
      const p = statusSchema.safeParse(raw);
      if (p.success) cb(p.data);
    });
  }

  async claim(jobId: string): Promise<RunnerClaimResult> {
    return claimSchema.parse(await this.mutate(ref.claim, { jobId })) as RunnerClaimResult;
  }

  async heartbeat(job?: { jobId: string; attempt: number }): Promise<RunnerBeatResult> {
    return beatSchema.parse(await this.mutate(ref.heartbeat, job ? { jobId: job.jobId, attempt: job.attempt } : {})) as RunnerBeatResult;
  }

  async finish(args: RunnerFinishArgs): Promise<RunnerFinishResult> {
    const raw = finishSchema.parse(await this.mutate(ref.finish, { ...args }));
    if (raw.ok) return { ok: true, jobStatus: raw.jobStatus, code: raw.code ?? null };
    return { ok: false, code: raw.code, message: raw.message, ...(raw.retryAt !== undefined ? { retryAt: raw.retryAt } : {}), ...(raw.serverNow !== undefined ? { serverNow: raw.serverNow } : {}) };
  }

  private async settings(refx: (typeof ref)[keyof typeof ref], extra: Record<string, unknown>): Promise<RunnerSettingsView> {
    return settingsSchema.parse(await this.mutate(refx, extra));
  }

  markThisDevice(): Promise<RunnerSettingsView> {
    return this.settings(ref.markThisDevice, {});
  }
  setEnabled(on: boolean): Promise<RunnerSettingsView> {
    return this.settings(ref.setEnabled, { enabled: on });
  }
  setPaused(paused: boolean): Promise<RunnerSettingsView> {
    return this.settings(ref.setPaused, { paused });
  }
  setDailyCap(cap: number): Promise<RunnerSettingsView> {
    return this.settings(ref.setDailyCap, { dailyCap: cap });
  }
}
