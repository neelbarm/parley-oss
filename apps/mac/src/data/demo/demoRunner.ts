// Ownership: the demo runner — `RunnerPort` and a fake native runner held in memory, so the This Mac panel and the queued sentence
// can be seen in a browser and shot in each state (`?runner=on|off|nodevice|othermac|paused|cap|unseen|setup|moved|running|
// stopped|version`). It
// never claims or runs anything: the supervisor only mounts against the live backend in the Mac app.
import { RUNNER_LIMITS } from "@parley/core";
import type {
  NativeRunnerStatus,
  RunnerBeatResult,
  RunnerClaimResult,
  RunnerFinishResult,
  RunnerNative,
  RunnerPort,
  RunnerQueueView,
  RunnerSettingsView,
  RunnerStatusView,
} from "../runner/types";
import { runnerLocalActions } from "../../features/runner/runnerLocal";

export type RunnerScene = "on" | "off" | "nodevice" | "othermac" | "paused" | "cap" | "unseen" | "setup" | "moved" | "running" | "stopped" | "version";

export const RUNNER_SCENES: readonly RunnerScene[] = ["on", "off", "nodevice", "othermac", "paused", "cap", "unseen", "setup", "moved", "running", "stopped", "version"];

const DEMO_PATH = "/Users/you/.local/share/claude/versions/2.1.296";

export class DemoRunner implements RunnerPort {
  private status: RunnerStatusView;
  private readonly listeners = new Set<(s: RunnerStatusView) => void>();
  private native: NativeRunnerStatus;
  readonly nativeRunner: RunnerNative;

  constructor(scene: RunnerScene = "off", now: number = Date.now()) {
    const day = new Date(now);
    day.setHours(24, 0, 0, 0);
    this.status = {
      enabled: false,
      paused: false,
      dailyCap: RUNNER_LIMITS.dailyRunsDefault,
      dailyCapCeiling: RUNNER_LIMITS.dailyRunsCeiling,
      deviceMarked: false,
      thisDevice: false,
      seats: [{ participant: "duet", cli: "claude", runsToday: 0 }],
      runnerSeenAt: null,
      seenRecentlyMs: RUNNER_LIMITS.seenRecentlyMs,
      resetsAt: day.getTime(),
      queued: 0,
      claimed: 0,
    };
    this.native = {
      runners: [{ runner: "claude", path: null, confirmedAt: null, program: "unset", version: null, running: false }],
      running: 0,
      runningJobs: [],
      maxRuns: 2,
      keepAwakeHeld: false,
      testedVersion: "2.1.296",
      acceptedVersions: ["2.1.296"],
      lastVersion: null,
      stopped: null,
    };
    this.apply(scene, now);
    this.nativeRunner = {
      status: async () => this.native,
      run: async () => ({ status: "failed", code: "DEMO", detail: null, usage: { ms: 0 }, version: null }),
      cancel: async () => false,
      pickBinary: async () => {
        this.native = { ...this.native, runners: [{ runner: "claude", path: DEMO_PATH, confirmedAt: Date.now(), program: "ok", version: "2.1.296", running: false }] };
        return { picked: true, status: this.native };
      },
      setSwitches: async () => undefined,
      resume: async () => {
        this.native = { ...this.native, stopped: null };
        return { picked: true, status: this.native };
      },
    };
  }

  private apply(scene: RunnerScene, now: number): void {
    const ready = scene !== "setup" && scene !== "nodevice" && scene !== "off";
    const picked = scene !== "setup";
    this.native = {
      ...this.native,
      runners: [
        {
          runner: "claude",
          path: picked ? DEMO_PATH : null,
          confirmedAt: picked ? now - 86_400_000 : null,
          program: scene === "moved" ? "missing" : scene === "version" ? "version" : picked ? "ok" : "unset",
          version: scene === "version" ? "2.1.310" : picked ? "2.1.296" : null,
          running: scene === "running",
        },
      ],
      running: scene === "running" ? 1 : 0,
      lastVersion: picked ? "2.1.296" : null,
      stopped: scene === "stopped" ? { code: "INIT_CHECK", at: now - 12 * 60_000 } : null,
    };
    const s = this.status;
    this.status = {
      ...s,
      enabled: ready,
      paused: scene === "paused",
      deviceMarked: scene !== "nodevice" && scene !== "setup",
      thisDevice: scene !== "nodevice" && scene !== "setup" && scene !== "othermac",
      runnerSeenAt: scene === "unseen" ? now - 3 * 3_600_000 : scene === "nodevice" || scene === "setup" ? null : now - 90_000,
      seats: [{ participant: "duet", cli: "claude", runsToday: scene === "cap" ? s.dailyCap : picked ? 7 : 0 }],
      queued: scene === "unseen" || scene === "paused" || scene === "cap" ? 1 : 0,
      claimed: scene === "running" ? 1 : 0,
    };
    if (scene === "othermac") this.status = { ...this.status, enabled: true };
    runnerLocalActions.setRunning("duet", scene === "running");
    if (picked) runnerLocalActions.setLastRun({ at: now - 41 * 60_000, participant: "duet", ok: true, code: null });
  }

  private publish(): void {
    for (const l of this.listeners) l(this.status);
  }

  private settings(): RunnerSettingsView {
    const { enabled, paused, dailyCap, dailyCapCeiling, deviceMarked, thisDevice } = this.status;
    return { enabled, paused, dailyCap, dailyCapCeiling, deviceMarked, thisDevice, seats: this.status.seats.map(({ participant, cli }) => ({ participant, cli })) };
  }

  private patch(p: Partial<RunnerStatusView>): RunnerSettingsView {
    this.status = { ...this.status, ...p };
    this.publish();
    return this.settings();
  }

  watchQueue(cb: (q: RunnerQueueView) => void): () => void {
    const { enabled, paused, deviceMarked, thisDevice } = this.status;
    cb({ enabled, paused, deviceMarked, thisDevice, jobs: [] });
    return () => undefined;
  }

  watchStatus(cb: (s: RunnerStatusView) => void): () => void {
    this.listeners.add(cb);
    cb(this.status);
    return () => this.listeners.delete(cb);
  }

  async claim(): Promise<RunnerClaimResult> {
    return { ok: false, code: "NOT_RUNNER_DEVICE", message: "The demo never runs anything." };
  }
  async heartbeat(): Promise<RunnerBeatResult> {
    return { ok: true, leaseUntil: null };
  }
  async finish(): Promise<RunnerFinishResult> {
    return { ok: false, code: "NOT_CLAIMED", message: "The demo never runs anything." };
  }
  async markThisDevice(): Promise<RunnerSettingsView> {
    return this.patch({ deviceMarked: true, thisDevice: true, runnerSeenAt: Date.now() });
  }
  async setEnabled(on: boolean): Promise<RunnerSettingsView> {
    return this.patch({ enabled: on });
  }
  async setPaused(paused: boolean): Promise<RunnerSettingsView> {
    return this.patch({ paused });
  }
  async setDailyCap(cap: number): Promise<RunnerSettingsView> {
    if (!Number.isInteger(cap) || cap < 1 || cap > this.status.dailyCapCeiling) throw new Error("Pick between 1 and 60 runs a day.");
    return this.patch({ dailyCap: cap });
  }
}
