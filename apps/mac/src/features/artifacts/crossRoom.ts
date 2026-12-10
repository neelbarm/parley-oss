// Ownership: what the app knows about objects outside the open room (the Playground shelf's items), so the viewer can
// follow another room's object: its current version (for the detail cache key) and its own room's pin state.
import { useSyncExternalStore } from "react";
import { Store } from "../../data/store";
import type { PlaygroundArtifactItem } from "../../data/types";

const store = new Store<{ byId: Record<string, PlaygroundArtifactItem> }>({ byId: {} });

export const crossRoom = {
  /** Replaces the known set with the shelf's latest items. */
  setShelf(items: readonly PlaygroundArtifactItem[]): void {
    store.update(() => ({ byId: Object.fromEntries(items.map((i) => [i.artifact.id, i])) }));
  },
  get(id: string): PlaygroundArtifactItem | undefined {
    return store.get().byId[id];
  },
  /** Pins in one room, as the shelf last saw them. */
  pinCount(roomId: string): number {
    return Object.values(store.get().byId).filter((i) => i.roomId === roomId && i.pinned).length;
  },
  reset(): void {
    store.update(() => ({ byId: {} }));
  },
};

export function useCrossRoomItem(id: string | null): PlaygroundArtifactItem | undefined {
  const get = () => (id ? store.get().byId[id] : undefined);
  return useSyncExternalStore(store.subscribe, get, get);
}

export function useCrossRoomPinCount(roomId: string | null): number {
  const get = () => (roomId ? crossRoom.pinCount(roomId) : 0);
  return useSyncExternalStore(store.subscribe, get, get);
}
