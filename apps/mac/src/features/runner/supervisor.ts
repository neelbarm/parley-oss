// Ownership: the runner bridge (TR1, the TR1 contract as updated by the TB6 review fixes). One subscription to
// `runner.queue`; claims only when the runner is on, not paused, this Mac is the runner device, Rust says the program is set up
// and an accepted version, and the runner has not stopped itself; never before a job's `notBefore` or a refusal's `retryAt`,
// both measured on the server's clock, and never sooner than 30 s after a refusal with a time; at most two runs at once and one
// per seat (the server enforces the same). Refusals are handled by kind: WAIT (a timer, the claimed set, or the switches),
// HELD (no timer, no claim until the job leaves the queue and comes back), OVER and STALE (forget the job). During a run it beats
// every 60 s; a beat answered NOT_CLAIMED or STALE_ATTEMPT stops the run and skips the finish. Then it finishes with
// `JSON.stringify(structured_output)` or a failure code; `finish` is authoritative. After a confinement, sign-in or version
// failure it stops claiming until the owner resumes the runner in Agents → This Mac. Idle, it beats every 5 minutes.
import { RUNNER_LIMITS } from "@parley/core";
import type { RunnerFinishArgs, RunnerPort, RunnerQueueJob, RunnerQueueView } from "../../data/runner/types";
import { entryFor, type NativeOutcome, type RunnerNative } from "./native";
import { runnerLocal, runnerLocalActions } from "./runnerLocal";

export const RUNNER_BEAT_MS = 60_000;
export const RUNNER_IDLE_BEAT_MS = 5 * 60_000;
export const RUNNER_MAX_RUNS = 2;
/** A claim that failed on the network is tried again no sooner than this. */
export const RUNNER_CLAIM_RETRY_MS = 30_000;
/** A refusal with a retry time is never claimed again sooner than this, whatever the clocks say (review S3). */
export const RUNNER_WAIT_FLOOR_MS = 30_000;
/** A forgotten job the queue still lists, unchanged, is looked at again after this (a hold and its release can both land
 * between two queue answers; a held job is never listed, so a listed one has been freed). */
export const RUNNER_FORGET_MS = 60 * 60_000;
/** While the program is not ready and jobs wait, Rust is asked again this often (a local call, no server traffic). */
export const RUNNER_PROGRAM_RECHECK_MS = 15_000;

/** WAIT: the job stays queued; the switches gate it (no timer). */
const SWITCH_CODES = new Set(["RUNNERS_PAUSED", "RUNNER_OFF", "NOT_RUNNER_DEVICE"]);
/** A run ending with one of these stops the runner until the owner resumes it (Rust records the same stop). */
export const RUNNER_STOP_CODES = new Set(["INIT_CHECK", "TOOL_USE", "NOT_SIGNED_IN", "SPAWN", "VERSION", "STOPPED"]);
/** Heartbeat answers that mean the run is already lost: stop it and do not finish. */
const LOST_BEAT_CODES = new Set(["NOT_CLAIMED", "STALE_ATTEMPT"]);
const FINISH_TRIES = 3;
const FINISH_BACKOFF_MS = [2_000, 5_000];

export type SupervisorDeps = {
  port: RunnerPort;
  native: RunnerNative;
  /**
   * This Mac's clock. Server times are never compared with it directly: a wait is `retryAt − serverNow` (a duration on the
   * server's clock) added to this clock's now, so a fast or slow Mac cancels out. Wall time keeps running while the Mac sleeps.
   */
  now?: () => number;
};

type Timer = ReturnType<typeof setTimeout>;

/** Why a job is not claimed now. */
type Wait =
  /** Not before this local time (a refusal's retryAt as a duration, floored; a thrown claim's back-off). */
  | { kind: "until"; at: number }
  /** Until the next queue answer (a switch changed during the claim). */
  | { kind: "next" }
  /** BUSY: until the queue's set of claimed jobs changes. */
  | { kind: "busy"; claimed: string }
  /**
   * HELD, OVER, STALE, or finished here: until the job leaves the queue, its status or attempts change, or an hour passes. When
   * the queue answer that dropped it arrived before the refusal (`absent`), any later listing means it is back.
   */
  | { kind: "forget"; status: string; attempts: number; at: number; absent: boolean };

function claimedSig(q: RunnerQueueView | null): string {
  return (q?.jobs ?? [])
    .filter((j) => j.status === "claimed")
    .map((j) => j.jobId)
    .sort()
    .join(",");
}

export class RunnerSupervisor {
  private readonly now: () => number;
  private queue: RunnerQueueView | null = null;
  /** Jobs being claimed or run here (the subscription re-fires mid-claim). */
  private readonly inFlight = new Map<string, string>();
  private readonly waits = new Map<string, Wait>();
  /** Server time minus this Mac's time, from the last claim (its lease ends 4 minutes after the server's now). */
  private offset: number | null = null;
  private switchesSent: string | null = null;
  private wake: Timer | null = null;
  private idle: ReturnType<typeof setInterval> | null = null;
  private unsub: (() => void) | null = null;
  private unsubLocal: (() => void) | null = null;
  private stopped = true;
  private scheduling = false;
  private again = false;

  constructor(private readonly deps: SupervisorDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  start(): () => void {
    this.stopped = false;
    this.unsub = this.deps.port.watchQueue((q) => this.onQueue(q));
    // The owner resumed the runner (This Mac clears `held`): look at the queue again at once.
    let held = runnerLocal.get().held;
    this.unsubLocal = runnerLocal.subscribe(() => {
      const next = runnerLocal.get().held;
      if (held !== null && next === null) void this.schedule();
      held = next;
    });
    // A reloaded webview leaves Rust's runs going with nobody to finish them: stop them (review N4).
    void this.deps.native
      .status()
      .then((s) => {
        for (const id of s.runningJobs ?? []) if (!this.inFlight.has(id)) void this.deps.native.cancel(id).catch(() => undefined);
      })
      .catch(() => undefined);
    return () => this.stop();
  }

  stop(): void {
    this.stopped = true;
    this.unsub?.();
    this.unsub = null;
    this.unsubLocal?.();
    this.unsubLocal = null;
    if (this.wake) clearTimeout(this.wake);
    if (this.idle) clearInterval(this.idle);
    this.wake = null;
    this.idle = null;
    // A run still going is killed; its lease lapses and the server requeues it once.
    for (const jobId of this.inFlight.keys()) void this.deps.native.cancel(jobId).catch(() => undefined);
  }

  /** For tests: what is claimed or running. */
  get busy(): string[] {
    return [...this.inFlight.keys()];
  }

  private serverNow(): number {
    return this.now() + (this.offset ?? 0);
  }

  private onQueue(q: RunnerQueueView): void {
    if (this.stopped) return;
    this.queue = q;
    const listed = new Map(q.jobs.map((j) => [j.jobId, j]));
    const sig = claimedSig(q);
    for (const [id, w] of this.waits) {
      const j = listed.get(id);
      if (w.kind === "next") this.waits.delete(id);
      else if (w.kind === "busy" && w.claimed !== sig) this.waits.delete(id);
      else if (!j && w.kind !== "until") this.waits.delete(id);
      else if (!j && w.kind === "until" && w.at <= this.now()) this.waits.delete(id);
      else if (j && w.kind === "forget" && (w.absent || j.status !== w.status || j.attempts !== w.attempts)) this.waits.delete(id);
    }
    // Turned off (or moved to another Mac): the server cancelled the jobs, so the runs stop too.
    if (!q.enabled || !q.thisDevice) {
      for (const jobId of this.inFlight.keys()) void this.deps.native.cancel(jobId).catch(() => undefined);
    }
    void this.sendSwitches();
    this.syncIdleBeat();
    void this.schedule();
  }

  private switchSig(): string | null {
    const q = this.queue;
    return q ? `${q.enabled && q.thisDevice}|${q.paused}` : null;
  }

  /** Rust refuses runs while the runner is off or paused; it learns the switches from here. */
  private async sendSwitches(): Promise<void> {
    const q = this.queue;
    const sig = this.switchSig();
    if (!q || sig === null || sig === this.switchesSent) return;
    await this.deps.native.setSwitches(q.enabled && q.thisDevice, q.paused).then(
      () => {
        this.switchesSent = sig;
      },
      () => undefined,
    );
  }

  private syncIdleBeat(): void {
    const want = this.queue !== null && this.queue.enabled && this.queue.thisDevice;
    if (want && !this.idle) {
      void this.beatIdle();
      this.idle = setInterval(() => void this.beatIdle(), RUNNER_IDLE_BEAT_MS);
    } else if (!want && this.idle) {
      clearInterval(this.idle);
      this.idle = null;
    }
  }

  private async beatIdle(): Promise<void> {
    // During a run the job's own beats record "last seen".
    if (this.stopped || this.inFlight.size > 0) return;
    await this.deps.port.heartbeat().catch(() => undefined);
  }

  private canClaim(): boolean {
    const q = this.queue;
    return !this.stopped && q !== null && q.enabled && !q.paused && q.thisDevice && runnerLocal.get().held !== "stopped";
  }

  private waiting(): RunnerQueueJob[] {
    return (this.queue?.jobs ?? [])
      .filter((j) => j.status === "queued" && !this.inFlight.has(j.jobId))
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  /** A job may be claimed now: its notBefore has passed on the server's clock and nothing makes it wait. */
  private isDue(j: RunnerQueueJob): boolean {
    if ((j.notBefore ?? 0) > this.serverNow()) return false;
    const w = this.waits.get(j.jobId);
    if (!w) return true;
    if (w.kind === "until") return w.at <= this.now();
    if (w.kind === "forget") return this.now() - w.at >= RUNNER_FORGET_MS;
    return false;
  }

  private async schedule(): Promise<void> {
    if (this.scheduling) {
      this.again = true;
      return;
    }
    this.scheduling = true;
    let recheck = false;
    try {
      if (!this.canClaim()) return;
      const due = this.waiting().filter((j) => this.isDue(j));
      if (due.length > 0 && this.inFlight.size < RUNNER_MAX_RUNS) {
        // A claim spends a run of the day's cap and one of two attempts: never claim unless Rust would run it.
        const status = await this.deps.native.status().catch(() => null);
        if (status?.stopped) {
          runnerLocalActions.setHeld("stopped");
          return;
        }
        if (entryFor(status, "claude")?.program !== "ok") {
          runnerLocalActions.setHeld("program");
          recheck = true;
          return;
        }
        if (runnerLocal.get().held === "program") runnerLocalActions.setHeld(null);
        // Rust refuses runs until it has the switches: a claim before that would spend an attempt and a run of the cap for a
        // certain RUNNER_OFF. Try again on the recheck timer.
        await this.sendSwitches();
        if (this.switchesSent !== this.switchSig()) {
          recheck = true;
          return;
        }
        if (!this.canClaim()) return;
        for (const j of due) {
          if (this.inFlight.size >= RUNNER_MAX_RUNS) break;
          if ([...this.inFlight.values()].includes(j.participant) || this.inFlight.has(j.jobId)) continue;
          this.inFlight.set(j.jobId, j.participant);
          void this.runOne(j);
        }
      }
    } finally {
      this.planWake(recheck);
      this.scheduling = false;
      if (this.again) {
        this.again = false;
        void this.schedule();
      }
    }
  }

  /** The query does not re-run on time alone: one timer for the earliest notBefore or wait still ahead. */
  private planWake(recheck: boolean): void {
    if (this.wake) clearTimeout(this.wake);
    this.wake = null;
    if (this.stopped) return;
    let next = recheck ? RUNNER_PROGRAM_RECHECK_MS : Infinity;
    const serverNow = this.serverNow();
    const local = this.now();
    for (const j of this.waiting()) {
      let t = Math.max(0, (j.notBefore ?? 0) - serverNow);
      const w = this.waits.get(j.jobId);
      if (w?.kind === "until") t = Math.max(t, w.at - local);
      else if (w?.kind === "forget") t = Math.max(t, w.at + RUNNER_FORGET_MS - local);
      else if (w) continue;
      if (t > 0 && t < next) next = t;
    }
    if (next !== Infinity) this.wake = setTimeout(() => void this.schedule(), Math.min(next + 50, 2 ** 31 - 1));
  }

  /**
   * Forget a job until it leaves the queue or its listing changes (an hour at most). Works whichever came first, the queue answer
   * or the call's result: if the job is already gone from the cached queue, its next listing is a new one.
   */
  private forget(j: RunnerQueueJob): void {
    const listed = this.queue?.jobs.find((x) => x.jobId === j.jobId);
    this.waits.set(j.jobId, { kind: "forget", status: listed?.status ?? j.status, attempts: listed?.attempts ?? j.attempts, at: this.now(), absent: listed === undefined });
  }

  private async runOne(j: RunnerQueueJob): Promise<void> {
    let beat: ReturnType<typeof setInterval> | null = null;
    let ran = false;
    try {
      let claim;
      const sent = this.now();
      try {
        claim = await this.deps.port.claim(j.jobId);
      } catch {
        // Network: back off 30 s for this job, then look again (never a hot loop).
        this.waits.set(j.jobId, { kind: "until", at: this.now() + RUNNER_CLAIM_RETRY_MS });
        return;
      }
      const mid = (sent + this.now()) / 2;
      if (!claim.ok) {
        if (claim.serverNow !== undefined) this.offset = claim.serverNow - mid;
        if (claim.retryAt !== undefined) {
          // NOT_YET, DAILY_CAP: one timer at retryAt, on the server's clock, never sooner than 30 s.
          const wait = Math.max(claim.retryAt - this.serverNow(), RUNNER_WAIT_FLOOR_MS);
          this.waits.set(j.jobId, { kind: "until", at: this.now() + wait });
        } else if (claim.code === "BUSY") {
          this.waits.set(j.jobId, { kind: "busy", claimed: claimedSig(this.queue) });
        } else if (SWITCH_CODES.has(claim.code)) {
          this.waits.set(j.jobId, { kind: "next" });
        } else {
          // HELD (TASK_NOT_RUNNING, ROOM_PAUSED, SEAT_PAUSED: the server frees it and it comes back), OVER and STALE (it has
          // ended or is not ours), and any code not in the contract: no timer, no claim until the listing changes.
          this.forget(j);
        }
        return;
      }
      const job = claim.job;
      this.offset = job.leaseUntil - RUNNER_LIMITS.leaseMs - mid;
      ran = true;
      this.waits.delete(j.jobId);
      runnerLocalActions.setRunning(job.participant, true);
      // Beats keep the lease. NOT_CLAIMED or STALE_ATTEMPT means the run is already lost: stop it, and do not finish. Any other
      // answer, or a thrown beat, changes nothing (the next beat covers it).
      let lost = false;
      beat = setInterval(() => {
        void this.deps.port
          .heartbeat({ jobId: job.jobId, attempt: job.attempt })
          .then((r) => {
            if (!r.ok && LOST_BEAT_CODES.has(r.code) && !lost) {
              lost = true;
              void this.deps.native.cancel(job.jobId).catch(() => undefined);
            }
          })
          .catch(() => undefined);
      }, RUNNER_BEAT_MS);
      let outcome: NativeOutcome;
      try {
        outcome = await this.deps.native.run({ jobId: job.jobId, runner: job.cli, prompt: job.prompt, keepAwake: runnerLocal.get().keepAwake });
      } catch {
        outcome = { status: "failed", code: "RUN_FAILED", detail: null, usage: { ms: 0 }, version: null };
      }
      if (beat) clearInterval(beat);
      beat = null;
      if (this.stopped) return;
      if (lost) {
        this.forget(j);
        runnerLocalActions.setLastRun({ at: this.now(), participant: job.participant, ok: false, code: "NOT_CLAIMED" });
        return;
      }
      if (outcome.status === "failed" && RUNNER_STOP_CODES.has(outcome.code)) runnerLocalActions.setHeld("stopped");
      const usage = {
        ms: Math.max(0, Math.round(outcome.usage.ms)),
        ...(outcome.usage.inputTokens !== undefined ? { inputTokens: outcome.usage.inputTokens } : {}),
        ...(outcome.usage.outputTokens !== undefined ? { outputTokens: outcome.usage.outputTokens } : {}),
      };
      const failure = (code: string, detail: string | null) => ({ code, ...(detail ? { detail } : {}) });
      const args: RunnerFinishArgs =
        outcome.status === "done"
          ? { jobId: job.jobId, attempt: job.attempt, output: outcome.output, usage }
          : { jobId: job.jobId, attempt: job.attempt, failure: failure(outcome.code, outcome.detail), usage };
      let status = await this.finish(args);
      // A result that could not be delivered after three tries is reported once as a failure, so the server can requeue it.
      if (status === undefined && args.output !== undefined && !this.stopped) {
        status = await this.finish({ jobId: job.jobId, attempt: job.attempt, failure: failure("FINISH_FAILED", null), usage }, 1);
      }
      // `queued` (a lost run requeued once): the server lists it as queued again, so it may be claimed again at once. `claimed`
      // means the server holds the result and re-applies it; everything else (an ok:false included) is over: forgotten until the
      // listing changes.
      if (status === "queued") this.waits.delete(j.jobId);
      else this.forget(j);
      runnerLocalActions.setLastRun({ at: this.now(), participant: job.participant, ok: outcome.status === "done", code: outcome.status === "done" ? null : outcome.code });
    } finally {
      if (beat) clearInterval(beat);
      this.inFlight.delete(j.jobId);
      if (ran) runnerLocalActions.setRunning(j.participant, [...this.inFlight.values()].includes(j.participant));
      void this.schedule();
    }
  }

  /**
   * `finish` is idempotent for one attempt, so a thrown call is retried (same arguments) up to three times. Returns the job's
   * status, the refusal code (any ok:false means stop), or undefined when every try threw.
   */
  private async finish(args: RunnerFinishArgs, tries = FINISH_TRIES): Promise<string | undefined> {
    for (let i = 0; i < tries; i++) {
      try {
        const r = await this.deps.port.finish(args);
        return r.ok ? r.jobStatus : r.code;
      } catch {
        if (i === tries - 1 || this.stopped) return undefined;
        await new Promise((r) => setTimeout(r, FINISH_BACKOFF_MS[i] ?? 5_000));
      }
    }
    return undefined;
  }
}
