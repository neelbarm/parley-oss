// Ownership: React context + hooks exposing the active room (demo or live) to screens. `useRoom()` re-renders on every
// change of the room (a streamed chunk included); thread leaves read through `useRoomSelector` / `useRoomActions`, which
// re-render only when what they select changed (review web wave 1 #10).
import { createContext, createElement, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { RoomActions, RoomContextValue } from "./types";

export const RoomContext = createContext<RoomContextValue | null>(null);

export function useRoom(): RoomContextValue {
  const ctx = useContext(RoomContext);
  if (!ctx) throw new Error("useRoom outside a room provider");
  return ctx;
}

type RoomStore = { get: () => RoomContextValue; subscribe: (l: () => void) => () => void; set: (v: RoomContextValue) => void };

function createRoomStore(initial: RoomContextValue): RoomStore {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe: (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    set: (v) => {
      if (v === value) return;
      value = v;
      for (const l of [...listeners]) l();
    },
  };
}

const RoomStoreContext = createContext<RoomStore | null>(null);

/** Every room provider (demo, live, tests) goes through this: the context for `useRoom`, the store for selectors. */
export function RoomProvider({ value, children }: { value: RoomContextValue; children?: ReactNode }) {
  const [store] = useState(() => createRoomStore(value));
  useLayoutEffect(() => store.set(value), [store, value]);
  return createElement(RoomStoreContext.Provider, { value: store }, createElement(RoomContext.Provider, { value }, children));
}

/** Shallow equality for selectors that return a small object or array. */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Part of the room; the component re-renders only when `equal` says the selection changed. */
export function useRoomSelector<T>(select: (v: RoomContextValue) => T, equal: (a: T, b: T) => boolean = Object.is): T {
  const store = useContext(RoomStoreContext);
  if (!store) throw new Error("useRoomSelector outside a room provider");
  const last = useRef<{ value: RoomContextValue; select: (v: RoomContextValue) => T; out: T } | null>(null);
  const get = () => {
    const value = store.get();
    const prev = last.current;
    if (prev && prev.value === value && prev.select === select) return prev.out;
    const out = select(value);
    if (prev && equal(prev.out, out)) {
      last.current = { value, select, out: prev.out };
      return prev.out;
    }
    last.current = { value, select, out };
    return out;
  };
  return useSyncExternalStore(store.subscribe, get, get);
}

/** The room's actions without subscribing to its state. */
export function useRoomActions(): RoomActions {
  return useRoomSelector(selectActions);
}
const selectActions = (v: RoomContextValue) => v.actions;

const noop = () => undefined;
const refuse = async (): Promise<never> => {
  throw new Error("The room is still opening.");
};

/**
 * The value for the first frame, before the current room's bridge has reported (one layout pass): a loading room with
 * inert actions. It lets the navigator mount on the first render, so deep links and the initial route are kept.
 */
export function openingRoomValue(mode: "demo" | "live", roomKey: string): RoomContextValue {
  return {
    state: {
      mode,
      roomKey,
      roomId: null,
      isMain: true,
      purpose: null,
      members: [],
      pendingActions: [],
      status: "loading",
      errorText: null,
      connection: "connecting",
      roomName: "",
      roomPaused: false,
      maker: "host",
      hostEnabled: false,
      messages: [],
      hasMoreOlder: false,
      loadingOlder: false,
      artifacts: {},
      versions: {},
      content: {},
      contentFailed: {},
      agents: [],
      cursors: [],
      ownerLastReadSeq: 0,
      asks: [],
      live: [],
      notices: [],
      outbox: { items: [] },
      devices: [],
      siteUrl: null,
      hostSpend: null,
      supports: { undoVersion: false, make: false, asks: false, tokensList: false },
    },
    actions: {
      send: noop,
      retry: noop,
      dismissOutbox: noop,
      react: noop,
      answerQuestion: refuse,
      loadOlder: noop,
      markRead: noop,
      loadContent: async () => undefined,
      ensureArtifact: noop,
      tick: noop,
      pin: async () => false,
      unpin: noop,
      undoVersion: noop,
      runChip: () => "done",
      runNotice: noop,
      make: refuse,
      compareAsk: refuse,
      closeAsk: refuse,
      setBasis: refuse,
      requestVerdict: refuse,
      watchAsk: () => () => undefined,
      resolvePendingAction: refuse,
      setAgentMode: noop,
      setAgentPaused: noop,
      setRoomPaused: noop,
      mintToken: refuse,
      listTokens: async () => [],
      revokeToken: refuse,
      revokeDevice: refuse,
      signOut: async () => undefined,
      postAsAgent: async () => false,
      shareFile: refuse,
      fileUrl: async () => null,
      saveWaveform: async () => false,
      hideMessage: refuse,
      unhideMessage: refuse,
      listHidden: async () => [],
      demo: null,
    },
  };
}
