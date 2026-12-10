// Ownership: One way for every live-object control to act. An act is keyed by (object, op, target): while one is in flight a second press of
// the same control does nothing (Return plus a tap, a double tap, a tap while offline all land on the same lock, shared by every
// surface), and its control draws busy. The clientId is made once per press and kept until the act settles: dropped after success or after
// the server refuses, kept when only the transport failed, so pressing again is truly the same act and the server de-duplicates it.
// A refusal is one calm sentence (the server's words); success is a light haptic. Same rules as the Tasks UI (`useTaskActs`).
import { useCallback, useSyncExternalStore } from "react";
import { useUi } from "../components/ui/UiProvider";
import { useLiveBackend } from "../data/live/LiveContext";
import { LiveError, type LiveBackend } from "../data/live/types";
import { LIVE_FALLBACK } from "../data/live/live";
import { haptics } from "../lib/haptics";
import { newLiveClientId } from "./words";

const inflight = new Set<string>();
const kept = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;
const bump = () => {
  version++;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const snapshot = () => version;

export const liveActKey = (artifactId: string, op: string, target = "") => `${artifactId}|${op}|${target}`;

/** For tests: forget every lock and kept id. */
export function resetLiveActs(): void {
  inflight.clear();
  kept.clear();
  bump();
}

export type LiveRunOptions = {
  /** What the act is about (a node, the text sent), so two different acts of one kind do not block each other. */
  target?: string;
  /** Said once the act settles well. */
  done?: string;
  /** Asked after the lock is taken; false cancels without acting. */
  confirm?: () => Promise<boolean>;
  /** Stay quiet on success (a frequent act: the owner's add). */
  quiet?: boolean;
};

export function useLiveActs(artifactId = "") {
  const backend = useLiveBackend();
  const ui = useUi();
  useSyncExternalStore(subscribe, snapshot, snapshot);
  const run = useCallback(
    async <T,>(op: string, fn: (b: LiveBackend, clientId: string) => Promise<T>, opts: LiveRunOptions = {}): Promise<{ ok: true; value: T } | { ok: false }> => {
      if (!backend) return { ok: false };
      const key = liveActKey(artifactId, op, opts.target);
      if (inflight.has(key)) return { ok: false };
      inflight.add(key);
      bump();
      try {
        if (opts.confirm && !(await opts.confirm())) return { ok: false };
        let clientId = kept.get(key);
        if (!clientId) {
          clientId = newLiveClientId(op);
          kept.set(key, clientId);
        }
        let value: T;
        try {
          value = await fn(backend, clientId);
        } catch (e) {
          // Only a transport failure keeps the id: the server may have taken the act, so a retry must be the same act.
          if (!(e instanceof LiveError) || e.code !== null) kept.delete(key);
          ui.toast(e instanceof Error && e.message ? e.message : LIVE_FALLBACK);
          return { ok: false };
        }
        kept.delete(key);
        if (!opts.quiet) haptics.success();
        if (opts.done) ui.toast(opts.done);
        return { ok: true, value };
      } finally {
        inflight.delete(key);
        bump();
      }
    },
    [backend, ui, artifactId],
  );
  const busy = useCallback((op: string, target = "") => inflight.has(liveActKey(artifactId, op, target)), [artifactId]);
  return { backend, run, busy };
}
