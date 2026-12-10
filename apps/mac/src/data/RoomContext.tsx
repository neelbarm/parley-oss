// Ownership: React bindings for the active RoomBackend (context + selector hook).
import { createContext, useCallback, useContext, useRef, useSyncExternalStore, type ReactNode } from "react";
import type { RoomBackend, RoomState } from "./types";

const RoomContext = createContext<RoomBackend | null>(null);

export function RoomProvider({ backend, children }: { backend: RoomBackend; children: ReactNode }) {
  return <RoomContext.Provider value={backend}>{children}</RoomContext.Provider>;
}

export function useBackend(): RoomBackend {
  const b = useContext(RoomContext);
  if (!b) throw new Error("useBackend outside RoomProvider");
  return b;
}

/** Subscribes to a slice of room state. Selectors must return stable references (or primitives). */
export function useRoom<T>(selector: (s: RoomState) => T): T {
  const backend = useBackend();
  const selRef = useRef(selector);
  selRef.current = selector;
  const get = useCallback(() => selRef.current(backend.getState()), [backend]);
  return useSyncExternalStore(backend.subscribe, get, get);
}
