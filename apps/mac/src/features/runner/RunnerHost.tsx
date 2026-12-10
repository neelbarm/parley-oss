// Ownership: mounts the runner supervisor for as long as the live backend lives — in the Mac app only (a browser has no native
// runner), and only against the live server (the demo never claims). It renders nothing.
import { useEffect } from "react";
import type { RoomBackend } from "../../data/types";
import { defaultRunnerNative, type RunnerNative } from "./native";
import { RunnerSupervisor } from "./supervisor";

export function RunnerHost({ backend, native = defaultRunnerNative() }: { backend: RoomBackend; native?: RunnerNative | null }) {
  const port = backend.mode === "live" ? backend.runner : undefined;
  useEffect(() => {
    if (!port || !native) return;
    return new RunnerSupervisor({ port, native }).start();
  }, [port, native]);
  return null;
}
