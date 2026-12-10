// Ownership: the runner port (TB6's TR1 contract, `convex/runner.ts`): what the Mac's supervisor and the This Mac panel read and
// call. One subscription for the queue, one for the status; every act is an owner mutation. Nothing here carries a token.

export type RunnerSeatView = { participant: string; cli: "claude" };

/** `runner.enabled`, and every switch's answer. */
export type RunnerSettingsView = {
  enabled: boolean;
  paused: boolean;
  dailyCap: number;
  dailyCapCeiling: number;
  deviceMarked: boolean;
  thisDevice: boolean;
  seats: RunnerSeatView[];
};

export type RunnerJobKind = "task_turn" | "room_reply";

export type RunnerQueueJob = {
  jobId: string;
  kind: RunnerJobKind;
  participant: string;
  roomId: string;
  taskId: string | null;
  status: "queued" | "claimed";
  attempts: number;
  createdAt: number;
  notBefore: number | null;
  expiresAt: number | null;
  leaseUntil: number | null;
};

export type RunnerQueueView = {
  enabled: boolean;
  paused: boolean;
  deviceMarked: boolean;
  thisDevice: boolean;
  jobs: RunnerQueueJob[];
};

/** `runner.status`: what any device shows (the queued sentence, This Mac). */
export type RunnerStatusView = Omit<RunnerSettingsView, "seats"> & {
  runnerSeenAt: number | null;
  seenRecentlyMs: number;
  seats: Array<RunnerSeatView & { runsToday: number }>;
  resetsAt: number;
  queued: number;
  claimed: number;
};

export type RunnerClaimedJob = {
  jobId: string;
  attempt: number;
  kind: RunnerJobKind;
  participant: string;
  cli: "claude";
  roomId: string;
  taskId: string | null;
  leaseUntil: number;
  /** The CLI's whole stdin. Never logged, never stored. */
  prompt: string;
};

/** `serverNow` is not sent by the server today; when it is, the bridge measures `retryAt` against it (backend ask, review S3). */
export type RunnerRefusal = { ok: false; code: string; message: string; retryAt?: number; serverNow?: number };
export type RunnerClaimResult = { ok: true; job: RunnerClaimedJob } | RunnerRefusal;
export type RunnerBeatResult = { ok: true; leaseUntil: number | null } | RunnerRefusal;

export type RunnerUsage = { ms: number; inputTokens?: number; outputTokens?: number };
export type RunnerFinishArgs = {
  jobId: string;
  attempt: number;
  output?: string;
  failure?: { code: string; detail?: string };
  usage?: RunnerUsage;
};
export type RunnerFinishResult = { ok: true; jobStatus: string; code: string | null } | RunnerRefusal;

export interface RunnerPort {
  watchQueue(cb: (q: RunnerQueueView) => void): () => void;
  watchStatus(cb: (s: RunnerStatusView) => void): () => void;
  claim(jobId: string): Promise<RunnerClaimResult>;
  /** No job: the idle beat ("last seen"). With a job: extends its lease. */
  heartbeat(job?: { jobId: string; attempt: number }): Promise<RunnerBeatResult>;
  finish(args: RunnerFinishArgs): Promise<RunnerFinishResult>;
  markThisDevice(): Promise<RunnerSettingsView>;
  setEnabled(on: boolean): Promise<RunnerSettingsView>;
  setPaused(paused: boolean): Promise<RunnerSettingsView>;
  setDailyCap(cap: number): Promise<RunnerSettingsView>;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The native side (`runner.rs`): the Mac app's four Rust commands. A demo backend carries a fake one for the This Mac panel.
// ---------------------------------------------------------------------------------------------------------------------------

export type RunnerName = "claude";

/**
 * `ok`, `unset` (never picked), `missing` (moved or deleted, e.g. after an update), `notExecutable`, or `version` (a Claude Code
 * version Parley has not checked; `version` says which, null when the program does not say).
 */
export type RunnerProgram = "ok" | "unset" | "missing" | "notExecutable" | "version";

export type NativeRunnerEntry = {
  runner: RunnerName;
  path: string | null;
  confirmedAt: number | null;
  program: RunnerProgram;
  /** The version the program states about itself (read by Rust, never by running it). */
  version?: string | null;
  running: boolean;
};

/** Why the runner stopped itself (a confinement, sign-in or version failure). Only the owner clears it, in a native confirm. */
export type NativeRunnerStop = { code: string; at: number; version?: string | null };

export type NativeRunnerStatus = {
  runners: NativeRunnerEntry[];
  running: number;
  /** The jobs Rust is running now (a reloaded webview cancels the ones it no longer knows). */
  runningJobs?: string[];
  maxRuns: number;
  keepAwakeHeld: boolean;
  testedVersion: string;
  acceptedVersions?: string[];
  lastVersion: string | null;
  stopped?: NativeRunnerStop | null;
};

export type NativeUsage = { ms: number; inputTokens?: number; outputTokens?: number };

/** `runner_run`'s answer: the finish arguments, ready to send. */
export type NativeOutcome =
  | { status: "done"; output: string; usage: NativeUsage; version: string | null }
  | { status: "failed"; code: string; detail: string | null; usage: NativeUsage; version: string | null };

export interface RunnerNative {
  status(): Promise<NativeRunnerStatus>;
  run(args: { jobId: string; runner: RunnerName; prompt: string; keepAwake: boolean }): Promise<NativeOutcome>;
  cancel(jobId: string): Promise<boolean>;
  /** The native file panel, then a native confirm showing the real path. `picked` is false when the owner cancelled. */
  pickBinary(runner: RunnerName): Promise<{ picked: boolean; status: NativeRunnerStatus }>;
  /** The server's switches as the bridge sees them; Rust refuses runs while off or paused. */
  setSwitches(enabled: boolean, paused: boolean): Promise<void>;
  /** A native confirm the owner answers personally, then the stop is cleared. `picked` is false when the owner cancelled. */
  resume(): Promise<{ picked: boolean; status: NativeRunnerStatus }>;
}

