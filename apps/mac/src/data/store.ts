// Ownership: tiny external store (useSyncExternalStore-compatible) plus message merge helpers.
import type { RoomMessage } from "@parley/core";
import type { RoomState } from "./types";

export class Store<T> {
  private state: T;
  private readonly listeners = new Set<() => void>();

  constructor(initial: T) {
    this.state = initial;
  }

  get = (): T => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  update(fn: (prev: T) => T): void {
    const next = fn(this.state);
    if (next === this.state) return;
    this.state = next;
    for (const l of this.listeners) l();
  }
}

/** Merges messages by id and keeps ascending `seq`; later copies win (status/ack updates). */
export function mergeMessages(
  existing: readonly RoomMessage[],
  incoming: readonly RoomMessage[],
): RoomMessage[] {
  if (incoming.length === 0) return existing as RoomMessage[];
  const byId = new Map<string, RoomMessage>();
  for (const m of existing) byId.set(m.id, m);
  let changed = false;
  for (const m of incoming) {
    const prev = byId.get(m.id);
    if (!prev || prev.seq !== m.seq || prev.text !== m.text || prev.status !== m.status || prev.artifactId !== m.artifactId) {
      byId.set(m.id, m);
      changed = true;
    }
  }
  if (!changed) return existing as RoomMessage[];
  return Array.from(byId.values()).sort((a, b) => a.seq - b.seq);
}

/**
 * Reconciles a server feed window (or `beforeSeq` page) into locally cached messages,
 * dropping any message inside the authoritative server seq range that disappeared (e.g. hidden on the server).
 */
export function reconcileFeedWindow(
  existing: readonly RoomMessage[],
  incoming: readonly RoomMessage[],
  opts: { hasMore: boolean; history?: readonly RoomMessage[]; beforeSeq?: number },
): RoomMessage[] {
  const serverMessages =
    opts.history && opts.history.length > 0 ? mergeMessages(opts.history, incoming) : incoming;
  let fromSeq: number;
  if (!opts.hasMore) {
    fromSeq = 0;
  } else if (serverMessages.length === 0) {
    fromSeq = Infinity;
  } else {
    fromSeq = serverMessages[0]!.seq;
    for (const m of serverMessages) {
      if (m.seq < fromSeq) fromSeq = m.seq;
    }
  }
  const serverIds = new Set(serverMessages.map((m) => m.id));
  const kept =
    fromSeq === Infinity
      ? existing
      : existing.filter(
          (m) => m.seq < fromSeq || (opts.beforeSeq !== undefined && m.seq >= opts.beforeSeq) || serverIds.has(m.id),
        );
  return mergeMessages(kept, serverMessages);
}

export function latestSeq(state: RoomState): number {
  const last = state.messages[state.messages.length - 1];
  return last ? last.seq : 0;
}
