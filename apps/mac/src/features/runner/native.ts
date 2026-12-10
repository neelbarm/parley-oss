// Ownership: the webview side of `runner.rs` (TR1): the six Rust commands, typed. The webview sends only a job id, a runner name
// from the closed set and the prompt; Rust owns the program path, argv, environment and folder. Outside the Mac app there is no
// native runner (`null`), so nothing can be claimed from a browser.
import { isTauri } from "../../platform/native";

import type { NativeOutcome, NativeRunnerEntry, NativeRunnerStatus, RunnerNative } from "../../data/runner/types";

export type { NativeOutcome, NativeRunnerEntry, NativeRunnerStatus, NativeRunnerStop, NativeUsage, RunnerName, RunnerNative, RunnerProgram } from "../../data/runner/types";

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke: tauriInvoke } = await import("@tauri-apps/api/core");
  return tauriInvoke<T>(cmd, args);
}

export const tauriRunnerNative: RunnerNative = {
  status: () => invoke<NativeRunnerStatus>("runner_status"),
  run: ({ jobId, runner, prompt, keepAwake }) => invoke<NativeOutcome>("runner_run", { jobId, runner, prompt, keepAwake }),
  cancel: (jobId) => invoke<boolean>("runner_cancel", { jobId }),
  pickBinary: (runner) => invoke<{ picked: boolean; status: NativeRunnerStatus }>("runner_pick_binary", { runner }),
  setSwitches: (enabled, paused) => invoke<void>("runner_set_switches", { enabled, paused }),
  resume: () => invoke<{ picked: boolean; status: NativeRunnerStatus }>("runner_resume"),
};

/** The Mac app's runner, or null in a browser (preview, web): a browser never runs one. */
export function defaultRunnerNative(): RunnerNative | null {
  return isTauri ? tauriRunnerNative : null;
}

/** The entry for one runner, or null. */
export function entryFor(status: NativeRunnerStatus | null | undefined, runner: string): NativeRunnerEntry | null {
  return status?.runners.find((r) => r.runner === runner) ?? null;
}
