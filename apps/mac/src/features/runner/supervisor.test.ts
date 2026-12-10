// Ownership: tests for the runner bridge (TR1): when it claims, beats and finishes, and when it must not.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunnerClaimResult, RunnerFinishArgs, RunnerPort, RunnerQueueJob, RunnerQueueView } from "../../data/runner/types";
import type { NativeOutcome, NativeRunnerStatus, RunnerNative } from "./native";
import { runnerLocal, runnerLocalActions } from "./runnerLocal";
import { RUNNER_BEAT_MS, RUNNER_IDLE_BEAT_MS, RunnerSupervisor } from "./supervisor";

const NOW = 1_800_000_000_000;

function job(id: string, extra: Partial<RunnerQueueJob> = {}): RunnerQueueJob {
  return { jobId: id, kind: "room_reply", participant: "duet", roomId: "r1", taskId: null, status: "queued", attempts: 0, createdAt: NOW - 1000, notBefore: null, expiresAt: null, leaseUntil: null, ...extra };
}

function on(jobs: RunnerQueueJob[], extra: Partial<RunnerQueueView> = {}): RunnerQueueView {
  return { enabled: true, paused: false, deviceMarked: true, thisDevice: true, jobs, ...extra };
}

function nativeStatus(program: NativeRunnerStatus["runners"][number]["program"]): NativeRunnerStatus {
  return { runners: [{ runner: "claude", path: "/x/claude", confirmedAt: 1, program, running: false }], running: 0, maxRuns: 2, keepAwakeHeld: false, testedVersion: "2.1.296", lastVersion: null };
}

function harness(opts: { program?: "ok" | "unset" | "missing" | "version"; claim?: (id: string) => RunnerClaimResult; status?: Partial<NativeRunnerStatus> } = {}) {
  let push: (q: RunnerQueueView) => void = () => undefined;
  const finishes: RunnerFinishArgs[] = [];
  const claims: string[] = [];
  const beats: Array<{ jobId: string; attempt: number } | undefined> = [];
  let beatAnswer: { ok: true; leaseUntil: number | null } | { ok: false; code: string; message: string } = { ok: true, leaseUntil: null };
  const runs: Array<{ jobId: string; prompt: string; keepAwake: boolean; resolve: (o: NativeOutcome) => void }> = [];
  const cancels: string[] = [];
  const switches: Array<{ enabled: boolean; paused: boolean }> = [];
  const port: RunnerPort = {
    watchQueue: (cb) => {
      push = cb;
      return () => undefined;
    },
    watchStatus: () => () => undefined,
    claim: async (id) => {
      claims.push(id);
      return opts.claim ? opts.claim(id) : { ok: true, job: { jobId: id, attempt: 1, kind: "room_reply", participant: id.startsWith("m") ? "muse" : "duet", cli: "claude", roomId: "r1", taskId: null, leaseUntil: NOW + 240_000, prompt: `PROMPT-${id}` } };
    },
    heartbeat: async (j) => {
      beats.push(j);
      return beatAnswer;
    },
    finish: async (a) => {
      finishes.push(a);
      return { ok: true, jobStatus: "done", code: null };
    },
    markThisDevice: vi.fn(),
    setEnabled: vi.fn(),
    setPaused: vi.fn(),
    setDailyCap: vi.fn(),
  };
  const native: RunnerNative = {
    status: async () => ({ ...nativeStatus(opts.program ?? "ok"), ...opts.status }),
    run: (a) => new Promise<NativeOutcome>((resolve) => runs.push({ ...a, resolve })),
    cancel: async (id) => {
      cancels.push(id);
      const r = runs.find((x) => x.jobId === id);
      r?.resolve({ status: "failed", code: "CANCELLED", detail: null, usage: { ms: 5 }, version: null });
      return true;
    },
    pickBinary: vi.fn(),
    setSwitches: async (enabled, paused) => {
      switches.push({ enabled, paused });
    },
    resume: vi.fn(),
  };
  const sup = new RunnerSupervisor({ port, native, now: () => Date.now() });
  const stop = sup.start();
  return {
    sup,
    stop,
    push: (q: RunnerQueueView) => push(q),
    finishes,
    claims,
    beats,
    runs,
    cancels,
    switches,
    setBeat: (a: typeof beatAnswer) => (beatAnswer = a),
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(0);
  await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  runnerLocalActions.reset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("runner bridge", () => {
  it("claims, runs with the prompt on stdin only via Rust, and finishes with the structured output", async () => {
    const h = harness();
    h.push(on([job("j1")]));
    await flush();
    expect(h.claims).toEqual(["j1"]);
    expect(h.runs).toHaveLength(1);
    expect(h.runs[0]).toMatchObject({ jobId: "j1", prompt: "PROMPT-j1", keepAwake: false });
    expect(runnerLocal.get().running).toEqual(["duet"]);
    h.runs[0]!.resolve({ status: "done", output: '{"kind":"pass","text":"","handoff_to":null,"result":null}', usage: { ms: 3100, inputTokens: 640, outputTokens: 20 }, version: "2.1.296" });
    await flush();
    expect(h.finishes).toEqual([{ jobId: "j1", attempt: 1, output: '{"kind":"pass","text":"","handoff_to":null,"result":null}', usage: { ms: 3100, inputTokens: 640, outputTokens: 20 } }]);
    expect(runnerLocal.get().running).toEqual([]);
    expect(runnerLocal.get().lastRun).toMatchObject({ participant: "duet", ok: true });
    // The cached queue still lists j1 until the next answer: it is not claimed a second time.
    expect(h.claims).toEqual(["j1"]);
    h.stop();
  });

  it("finishes a failed run with its code, never an output", async () => {
    const h = harness();
    h.push(on([job("j1")]));
    await flush();
    h.runs[0]!.resolve({ status: "failed", code: "INIT_CHECK", detail: "init: tools present", usage: { ms: 900 }, version: null });
    await flush();
    expect(h.finishes).toEqual([{ jobId: "j1", attempt: 1, failure: { code: "INIT_CHECK", detail: "init: tools present" }, usage: { ms: 900 } }]);
    h.stop();
  });

  it("never claims before notBefore, and wakes itself when it passes", async () => {
    const h = harness();
    h.push(on([job("j1", { notBefore: NOW + 90_000 })]));
    await flush();
    expect(h.claims).toEqual([]);
    await vi.advanceTimersByTimeAsync(89_000);
    expect(h.claims).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    await flush();
    expect(h.claims).toEqual(["j1"]);
    h.stop();
  });

  it("honours a refusal's retryAt with one timer", async () => {
    let n = 0;
    const h = harness({
      claim: (id) =>
        ++n === 1
          ? { ok: false, code: "NOT_YET", message: "Not yet.", retryAt: NOW + 30_000 }
          : { ok: true, job: { jobId: id, attempt: 1, kind: "task_turn", participant: "duet", cli: "claude", roomId: "r1", taskId: "t1", leaseUntil: NOW + 240_000, prompt: "P" } },
    });
    h.push(on([job("j1")]));
    await flush();
    h.push(on([job("j1")])); // the subscription re-fires: still no second claim before retryAt
    await flush();
    expect(h.claims).toEqual(["j1"]);
    await vi.advanceTimersByTimeAsync(31_000);
    await flush();
    expect(h.claims).toEqual(["j1", "j1"]);
    h.stop();
  });

  it("claims nothing while off, paused, on another Mac, or without a confirmed program", async () => {
    for (const q of [on([job("j1")], { enabled: false }), on([job("j1")], { paused: true }), on([job("j1")], { thisDevice: false })]) {
      const h = harness();
      h.push(q);
      await flush();
      expect(h.claims).toEqual([]);
      h.stop();
    }
    for (const program of ["unset", "missing"] as const) {
      const h = harness({ program });
      h.push(on([job("j1")]));
      await flush();
      expect(h.claims).toEqual([]);
      expect(runnerLocal.get().held).toBe("program");
      h.stop();
    }
  });

  it("with the app quit (no supervisor), jobs stay queued: nothing claims them", async () => {
    const h = harness();
    h.stop();
    h.push(on([job("j1")]));
    await flush();
    expect(h.claims).toEqual([]);
  });

  it("runs at most two at once and one per seat", async () => {
    const h = harness();
    h.push(on([job("j1"), job("j2", { createdAt: NOW - 500 }), job("m3", { participant: "muse", createdAt: NOW - 400 }), job("m4", { participant: "muse", createdAt: NOW - 300 })]));
    await flush();
    expect(h.claims).toEqual(["j1", "m3"]);
    h.push(on([job("j1", { status: "claimed" }), job("j2"), job("m3", { status: "claimed", participant: "muse" }), job("m4", { participant: "muse" })]));
    await flush();
    expect(h.claims).toEqual(["j1", "m3"]);
    h.runs[0]!.resolve({ status: "done", output: "{}", usage: { ms: 1 }, version: null });
    await flush();
    expect(h.claims).toEqual(["j1", "m3", "j2"]);
    h.stop();
  });

  it("beats every 60 s during a run; a beat NOT_CLAIMED or STALE_ATTEMPT stops the run and skips the finish", async () => {
    for (const code of ["NOT_CLAIMED", "STALE_ATTEMPT"]) {
      const h = harness();
      h.push(on([job("j1")]));
      await flush();
      const runBeats = () => h.beats.filter((b) => b !== undefined);
      await vi.advanceTimersByTimeAsync(RUNNER_BEAT_MS);
      expect(runBeats()).toEqual([{ jobId: "j1", attempt: 1 }]);
      h.setBeat({ ok: false, code, message: "No." });
      await vi.advanceTimersByTimeAsync(RUNNER_BEAT_MS);
      await flush();
      expect(h.cancels).toEqual(["j1"]);
      expect(h.finishes).toEqual([]);
      expect(h.sup.busy).toEqual([]);
      // A cancelled run is not a confinement failure: the runner keeps going.
      expect(runnerLocal.get().held).toBe(null);
      h.stop();
    }
  });

  it("a thrown beat or any other beat answer never stops the run", async () => {
    const h = harness();
    h.push(on([job("j1")]));
    await flush();
    h.setBeat({ ok: false, code: "RUNNER_OFF", message: "Off." });
    await vi.advanceTimersByTimeAsync(RUNNER_BEAT_MS);
    await flush();
    expect(h.cancels).toEqual([]);
    h.runs[0]!.resolve({ status: "done", output: "{}", usage: { ms: 1 }, version: null });
    await flush();
    expect(h.finishes).toHaveLength(1);
    expect(h.finishes[0]).toMatchObject({ jobId: "j1", attempt: 1, output: "{}" });
    h.stop();
  });

  it("HELD codes set no timer and never claim again while the job stays listed", async () => {
    for (const code of ["TASK_NOT_RUNNING", "ROOM_PAUSED", "SEAT_PAUSED"]) {
      const h = harness({ claim: () => ({ ok: false, code, message: "Held." }) });
      h.push(on([job("j1")]));
      await flush();
      for (let i = 0; i < 6; i++) {
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        h.push(on([job("j1")]));
        await flush();
      }
      expect(h.claims, code).toEqual(["j1"]);
      // Freed: it left the queue and came back.
      h.push(on([]));
      await flush();
      h.push(on([job("j1")]));
      await flush();
      expect(h.claims, code).toEqual(["j1", "j1"]);
      h.stop();
    }
  });

  it("OVER and STALE codes forget the job", async () => {
    for (const code of ["TASKS_OFF", "NOT_A_MEMBER", "ROOM_ARCHIVED", "TICKET_CLOSED", "MESSAGE_GONE", "EXPIRED", "NOT_A_SEAT", "MENTION_REQUIRED", "ALREADY_CLAIMED", "NOT_QUEUED", "NOT_FOUND"]) {
      const h = harness({ claim: () => ({ ok: false, code, message: "Over." }) });
      h.push(on([job("j1")]));
      await flush();
      for (let i = 0; i < 6; i++) {
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        h.push(on([job("j1")]));
        await flush();
      }
      expect(h.claims, code).toEqual(["j1"]);
      h.stop();
    }
  });

  it("a STALE job that comes back queued at a new attempt may be claimed again", async () => {
    let n = 0;
    const h = harness({
      claim: (id) =>
        ++n === 1
          ? { ok: false, code: "ALREADY_CLAIMED", message: "Taken." }
          : { ok: true, job: { jobId: id, attempt: 2, kind: "room_reply", participant: "duet", cli: "claude", roomId: "r1", taskId: null, leaseUntil: NOW + 240_000, prompt: "P" } },
    });
    h.push(on([job("j1")]));
    await flush();
    h.push(on([job("j1", { status: "claimed", attempts: 1 })]));
    await flush();
    await vi.advanceTimersByTimeAsync(31_000);
    h.push(on([job("j1", { attempts: 1 })]));
    await flush();
    expect(h.claims).toEqual(["j1", "j1"]);
    h.stop();
  });

  it("BUSY waits until the queue's claimed jobs change", async () => {
    let n = 0;
    const h = harness({
      claim: (id) =>
        ++n === 1
          ? { ok: false, code: "BUSY", message: "Busy." }
          : { ok: true, job: { jobId: id, attempt: 1, kind: "room_reply", participant: "duet", cli: "claude", roomId: "r1", taskId: null, leaseUntil: NOW + 240_000, prompt: "P" } },
    });
    const other = job("x9", { status: "claimed", participant: "muse" });
    h.push(on([other, job("j1")]));
    await flush();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    h.push(on([other, job("j1")]));
    await flush();
    expect(h.claims).toEqual(["j1"]);
    h.push(on([job("j1")]));
    await flush();
    expect(h.claims).toEqual(["j1", "j1"]);
    h.stop();
  });

  it("with the Mac's clock 10 minutes fast, a DAILY_CAP or NOT_YET refusal is never a tight loop", async () => {
    for (const code of ["DAILY_CAP", "NOT_YET"]) {
      vi.setSystemTime(NOW + 10 * 60_000);
      // The server's clock says NOW; its retryAt is 5 minutes on, which the Mac thinks is already past.
      const h = harness({ claim: () => ({ ok: false, code, message: "Later.", retryAt: NOW + 5 * 60_000 }) });
      h.push(on([job("j1")]));
      await flush();
      await vi.advanceTimersByTimeAsync(10_000);
      await flush();
      expect(h.claims.length, code).toBe(1);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      await flush();
      // At most one claim per 30 s, whatever the clocks say.
      expect(h.claims.length, code).toBeLessThanOrEqual(1 + Math.ceil((5 * 60_000 + 10_000) / 30_000));
      h.stop();
      vi.setSystemTime(NOW);
    }
  });

  it("a refusal's retryAt is measured on the server's clock once a claim has shown it", async () => {
    // The Mac is 10 minutes slow. A first claim shows the server's time (its lease ends 4 minutes after the server's now).
    vi.setSystemTime(NOW - 10 * 60_000);
    let n = 0;
    const h = harness({
      claim: (id) => {
        n++;
        if (n === 1) return { ok: true, job: { jobId: id, attempt: 1, kind: "room_reply", participant: "duet", cli: "claude", roomId: "r1", taskId: null, leaseUntil: NOW + 240_000, prompt: "P" } };
        return { ok: false, code: "NOT_YET", message: "Later.", retryAt: NOW + 2 * 60_000 };
      },
    });
    h.push(on([job("j1")]));
    await flush();
    h.runs[0]!.resolve({ status: "done", output: "{}", usage: { ms: 1 }, version: null });
    await flush();
    h.push(on([job("j2")]));
    await flush();
    expect(h.claims).toEqual(["j1", "j2"]);
    // By the Mac's own clock retryAt is 12 minutes away; on the server's it is 2 minutes.
    await vi.advanceTimersByTimeAsync(2 * 60_000 + 1_000);
    await flush();
    expect(h.claims).toEqual(["j1", "j2", "j2"]);
    h.stop();
    vi.setSystemTime(NOW);
  });

  it("after a confinement or sign-in failure the runner stops claiming until the owner resumes it", async () => {
    for (const code of ["INIT_CHECK", "TOOL_USE", "NOT_SIGNED_IN", "SPAWN", "VERSION"]) {
      runnerLocalActions.reset();
      const h = harness();
      h.push(on([job("j1")]));
      await flush();
      h.runs[0]!.resolve({ status: "failed", code, detail: null, usage: { ms: 1 }, version: null });
      await flush();
      expect(h.finishes).toHaveLength(1);
      h.push(on([job("j2"), job("j3")]));
      await flush();
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      await flush();
      expect(h.claims, code).toEqual(["j1"]);
      expect(runnerLocal.get().held, code).toBe("stopped");
      h.stop();
    }
  });

  it("a finish answered claimed (the server holds the result) is never run again", async () => {
    const h = harness();
    const sup = h.sup as unknown as { deps: { port: RunnerPort } };
    sup.deps.port.finish = async () => ({ ok: true, jobStatus: "claimed", code: "COOLDOWN_ACTIVE" });
    h.push(on([job("j1")]));
    await flush();
    h.runs[0]!.resolve({ status: "done", output: "{}", usage: { ms: 1 }, version: null });
    await flush();
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      h.push(on([job("j1", { status: "claimed" })]));
      await flush();
    }
    expect(h.claims).toEqual(["j1"]);
    h.stop();
  });

  it("a claim refused because runners were just paused is claimed once they resume", async () => {
    let paused = true;
    const h = harness({
      claim: (id) =>
        paused
          ? { ok: false, code: "RUNNERS_PAUSED", message: "Paused." }
          : { ok: true, job: { jobId: id, attempt: 1, kind: "room_reply", participant: "duet", cli: "claude", roomId: "r1", taskId: null, leaseUntil: NOW + 240_000, prompt: "P" } },
    });
    h.push(on([job("j1")]));
    await flush();
    expect(h.claims).toEqual(["j1"]);
    h.push(on([job("j1")], { paused: true }));
    await flush();
    paused = false;
    h.push(on([job("j1")]));
    await flush();
    expect(h.claims).toEqual(["j1", "j1"]);
    expect(h.runs).toHaveLength(1);
    h.stop();
  });

  it("a claim that throws backs off 30 s", async () => {
    let n = 0;
    const h = harness({
      claim: (id) => {
        if (++n === 1) throw new Error("network");
        return { ok: true, job: { jobId: id, attempt: 1, kind: "room_reply", participant: "duet", cli: "claude", roomId: "r1", taskId: null, leaseUntil: NOW + 240_000, prompt: "P" } };
      },
    });
    h.push(on([job("j1")]));
    await flush();
    h.push(on([job("j1")]));
    await flush();
    expect(h.claims).toEqual(["j1"]);
    await vi.advanceTimersByTimeAsync(31_000);
    await flush();
    expect(h.claims).toEqual(["j1", "j1"]);
    h.stop();
  });

  it("a finish that throws is retried with the same attempt, then reported as a failure", async () => {
    const h = harness();
    let calls = 0;
    const sent: RunnerFinishArgs[] = [];
    // Swap finish for one that throws three times.
    const sup = h.sup as unknown as { deps: { port: RunnerPort } };
    sup.deps.port.finish = async (a) => {
      sent.push(a);
      if (++calls <= 3) throw new Error("network");
      return { ok: true, jobStatus: "queued", code: "LOST" };
    };
    h.push(on([job("j1")]));
    await flush();
    h.runs[0]!.resolve({ status: "done", output: '{"kind":"pass"}', usage: { ms: 1 }, version: null });
    await flush();
    await vi.advanceTimersByTimeAsync(10_000);
    await flush();
    expect(sent.slice(0, 3).every((a) => a.output === '{"kind":"pass"}' && a.attempt === 1)).toBe(true);
    expect(sent[3]).toMatchObject({ jobId: "j1", attempt: 1, failure: { code: "FINISH_FAILED" } });
    expect(sent).toHaveLength(4);
    h.stop();
  });

  it("a NOT_CLAIMED finish (requeued meanwhile) just ends the run", async () => {
    const h = harness();
    const sup = h.sup as unknown as { deps: { port: RunnerPort } };
    let n = 0;
    sup.deps.port.finish = async () => {
      n++;
      return { ok: false, code: "NOT_CLAIMED", message: "Not claimed." };
    };
    h.push(on([job("j1")]));
    await flush();
    h.runs[0]!.resolve({ status: "done", output: "{}", usage: { ms: 1 }, version: null });
    await flush();
    expect(n).toBe(1);
    expect(h.sup.busy).toEqual([]);
    h.stop();
  });

  it("beats while idle at launch and every 5 minutes, only as the runner device", async () => {
    const h = harness();
    h.push(on([]));
    await flush();
    expect(h.beats).toEqual([undefined]);
    await vi.advanceTimersByTimeAsync(RUNNER_IDLE_BEAT_MS);
    expect(h.beats).toEqual([undefined, undefined]);
    h.push(on([], { thisDevice: false }));
    await vi.advanceTimersByTimeAsync(RUNNER_IDLE_BEAT_MS * 2);
    expect(h.beats).toEqual([undefined, undefined]);
    h.stop();
  });

  it("turning the runner off stops a run in progress", async () => {
    const h = harness();
    h.push(on([job("j1")]));
    await flush();
    h.push(on([], { enabled: false }));
    await flush();
    expect(h.cancels).toEqual(["j1"]);
    h.stop();
  });


  it("tells Rust the switches before it claims (Rust refuses runs while off or paused)", async () => {
    const h = harness();
    h.push(on([job("j1")]));
    await flush();
    expect(h.switches[0]).toEqual({ enabled: true, paused: false });
    h.push(on([], { paused: true }));
    await flush();
    h.push(on([], { thisDevice: false }));
    await flush();
    expect(h.switches).toEqual([
      { enabled: true, paused: false },
      { enabled: true, paused: true },
      { enabled: false, paused: false },
    ]);
    h.stop();
  });

  it("claims nothing while Rust says the runner stopped itself or the version is not accepted, and claims once the owner resumes", async () => {
    const h = harness({ status: { stopped: { code: "INIT_CHECK", at: NOW - 1000 } } });
    h.push(on([job("j1")]));
    await flush();
    expect(h.claims).toEqual([]);
    expect(runnerLocal.get().held).toBe("stopped");
    h.stop();
    runnerLocalActions.reset();
    const v = harness({ program: "version" });
    v.push(on([job("j1")]));
    await flush();
    expect(v.claims).toEqual([]);
    expect(runnerLocal.get().held).toBe("program");
    v.stop();
    // A stop seen here clears only when the owner resumes (This Mac sets held back to null).
    runnerLocalActions.reset();
    const r = harness();
    r.push(on([job("j1")]));
    await flush();
    r.runs[0]!.resolve({ status: "failed", code: "TOOL_USE", detail: null, usage: { ms: 1 }, version: null });
    await flush();
    r.push(on([job("j2")]));
    await flush();
    expect(r.claims).toEqual(["j1"]);
    runnerLocalActions.setHeld(null);
    await flush();
    expect(r.claims).toEqual(["j1", "j2"]);
    r.stop();
  });

  it("a reloaded webview cancels the runs Rust still has that it does not know", async () => {
    const h = harness({ status: { runningJobs: ["old1"] } });
    await flush();
    expect(h.cancels).toEqual(["old1"]);
    h.stop();
  });


  it("a HELD job freed later is claimed again even when the queue answer beat the refusal back", async () => {
    const h = harness();
    const sup = h.sup as unknown as { deps: { port: RunnerPort } };
    let n = 0;
    sup.deps.port.claim = async (id) => {
      n++;
      if (n === 1) {
        // The held job leaves the queue before the refusal returns.
        h.push(on([]));
        return { ok: false, code: "TASK_NOT_RUNNING", message: "Held." };
      }
      return { ok: true, job: { jobId: id, attempt: 1, kind: "task_turn", participant: "duet", cli: "claude", roomId: "r1", taskId: "t1", leaseUntil: NOW + 240_000, prompt: "P" } };
    };
    h.push(on([job("j1")]));
    await flush();
    expect(n).toBe(1);
    // The owner continues the task: the job comes back, listed exactly as before.
    h.push(on([job("j1")]));
    await flush();
    expect(n).toBe(2);
    h.stop();
  });

  it("a finish answered queued (a lost run requeued) is claimed again, whichever arrives first", async () => {
    for (const order of ["queue-first", "finish-first"] as const) {
      const h = harness();
      const sup = h.sup as unknown as { deps: { port: RunnerPort } };
      sup.deps.port.finish = async () => {
        if (order === "queue-first") h.push(on([job("j1", { attempts: 1 })]));
        return { ok: true, jobStatus: "queued", code: "LOST" };
      };
      h.push(on([job("j1")]));
      await flush();
      h.runs[0]!.resolve({ status: "failed", code: "EXIT", detail: null, usage: { ms: 1 }, version: null });
      await flush();
      if (order === "finish-first") {
        h.push(on([job("j1", { attempts: 1 })]));
        await flush();
      }
      expect(h.claims, order).toEqual(["j1", "j1"]);
      h.stop();
    }
  });

  it("claims nothing while Rust has not taken the switches", async () => {
    const h = harness();
    const sup = h.sup as unknown as { deps: { native: RunnerNative } };
    sup.deps.native.setSwitches = async () => {
      throw new Error("ipc");
    };
    h.push(on([job("j1")]));
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(h.claims).toEqual([]);
    h.stop();
  });

  it("passes the keep-awake preference to Rust", async () => {
    runnerLocalActions.setKeepAwake(true);
    const h = harness();
    h.push(on([job("j1")]));
    await flush();
    expect(h.runs[0]!.keepAwake).toBe(true);
    h.stop();
  });
});
