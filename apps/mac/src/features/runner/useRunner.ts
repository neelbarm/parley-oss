// Ownership: React bindings for the runner — the server's status (`runner.status`, one subscription), the native runner (Rust in
// the Mac app, the demo's fake in a browser demo, none otherwise), and the queued sentence for a ticket that waits on the Mac.
import { useCallback, useEffect, useState } from "react";
import { runnerQueueSentence } from "@parley/core";
import { useBackend } from "../../data/RoomContext";
import type { NativeRunnerStatus, RunnerNative, RunnerPort, RunnerStatusView } from "../../data/runner/types";
import { formatClock } from "../../ui/time";
import { defaultRunnerNative } from "./native";
import { nameOfSeat } from "./runnerWords";

export function useRunnerPort(): RunnerPort | null {
  return useBackend().runner ?? null;
}

/** The server's runner status; `undefined` until it answers, `null` with no runner port. */
export function useRunnerStatus(): RunnerStatusView | null | undefined {
  const port = useRunnerPort();
  const [status, setStatus] = useState<RunnerStatusView | undefined>(undefined);
  useEffect(() => {
    if (!port) return;
    return port.watchStatus(setStatus);
  }, [port]);
  return port ? status : null;
}

export function useRunnerNative(): RunnerNative | null {
  const backend = useBackend();
  return backend.runnerNative ?? (backend.mode === "live" ? defaultRunnerNative() : null);
}

/** What Rust says about the program and live runs. Refreshed on mount, after a pick, and every 15 s while shown. */
export function useNativeStatus(native: RunnerNative | null): { status: NativeRunnerStatus | null | undefined; refresh: () => void; set: (s: NativeRunnerStatus) => void } {
  const [status, setStatus] = useState<NativeRunnerStatus | null | undefined>(native ? undefined : null);
  const refresh = useCallback(() => {
    if (!native) return;
    void native.status().then(setStatus, () => setStatus(null));
  }, [native]);
  useEffect(() => {
    refresh();
    if (!native) return;
    const t = setInterval(refresh, 15_000);
    return () => clearInterval(t);
  }, [native, refresh]);
  return { status, refresh, set: setStatus };
}

export function seenRecently(status: RunnerStatusView, now: number): boolean {
  return status.runnerSeenAt !== null && now - status.runnerSeenAt <= status.seenRecentlyMs;
}

export function capReached(status: RunnerStatusView, participant: string): boolean {
  const seat = status.seats.find((s) => s.participant === participant);
  return seat !== undefined && seat.runsToday >= status.dailyCap;
}

/** Core's queue sentence for a seat's job waiting on the Mac, in this client's time words. Never says "online". */
export function queueSentenceFor(status: RunnerStatusView, participant: string, now: number): string {
  return runnerQueueSentence({
    enabled: status.enabled,
    paused: status.paused,
    deviceMarked: status.deviceMarked,
    capReached: capReached(status, participant),
    seenRecently: seenRecently(status, now),
    lastSeenWords: status.runnerSeenAt === null ? null : formatClock(status.runnerSeenAt),
    seatName: nameOfSeat(participant),
    dailyCap: status.dailyCap,
  });
}

/**
 * The queued sentence for a ticket held by `participant`, or null when no runner serves that seat (the runner is off, or it is
 * not a seat): then the ticket waits on the agent's own check-ins and the usual waiting sentence says so.
 */
export function useRunnerWaitSentence(participant: string): string | null {
  const status = useRunnerStatus();
  if (!status || !status.enabled || !status.seats.some((s) => s.participant === participant)) return null;
  // Read at render, not from a ticking clock: the sentence changes with the status (beats move `runnerSeenAt`), and a waiting
  // line or card should not re-render every second for it.
  return queueSentenceFor(status, participant, Date.now());
}
