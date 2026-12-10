// Ownership: The room list contract (demo and live) — active and archived rooms, the one current room, per-room
// drafts, the unread sum, and create / update / reorder / archive. The current room's contents stay in RoomContext.
import { createContext, useContext } from "react";
import type { ArchivedRoom, DraftMeta, RoomDraft, RoomPatch, RoomSummary } from "./rooms";

export type RoomsState = {
  /** "loading" until the list (or its cache) is known; the first-screen rule waits for it. */
  status: "loading" | "ready";
  rooms: RoomSummary[];
  archived: ArchivedRoom[];
  /** The room the RoomContext shows: a room id, or `__main__` (Main). Only `open` changes it. */
  currentKey: string;
  mainId: string | null;
  /** Unread across active rooms (the app badge); a capped room counts as 100. */
  totalUnread: number;
  /** Queued messages across every room. */
  pendingSends: number;
};

export type RoomsActions = {
  /** The one writer of the current room. Call it before pushing a room. */
  open: (roomId: string) => void;
  /** Resolves with the new room's id. Rejects with one calm sentence. */
  create: (draft: RoomDraft) => Promise<string>;
  update: (roomId: string, patch: RoomPatch) => Promise<void>;
  /** New order of all active rooms (Main stays first). Rolls back and resolves false if the server refuses. */
  reorder: (ids: string[]) => Promise<boolean>;
  archive: (roomId: string) => Promise<void>;
  unarchive: (roomId: string) => Promise<void>;
  draftFor: (roomKey: string) => string;
  /** Replaces the room's draft (empty clears it, and its agent-Maker topic with it). */
  setDraft: (roomKey: string, text: string) => void;
  /** Adds words to a room's draft on a new line without touching what is already there; an agent Maker's topic stays with it. */
  appendDraft: (roomKey: string, text: string, meta?: DraftMeta) => void;
  /** The agent Maker's topic that belongs to a room's draft, if the draft is its message. */
  draftMetaFor: (roomKey: string) => DraftMeta | null;
  /** The current room's key right now (a ref read, never stale): `__main__` or a room id. */
  currentKey: () => string;
  /** Whether `open(id)` would accept this id: Main, a room in the list, or one just created. */
  canOpen: (roomId: string) => boolean;
};


export type RoomsContextValue = { rooms: RoomsState; actions: RoomsActions };

export const RoomsContext = createContext<RoomsContextValue | null>(null);

export function useRooms(): RoomsContextValue {
  const ctx = useContext(RoomsContext);
  if (!ctx) throw new Error("useRooms outside a rooms provider");
  return ctx;
}

/** For components that also render outside a rooms provider (tests, previews). */
export function useRoomsMaybe(): RoomsContextValue | null {
  return useContext(RoomsContext);
}

/** The current room's summary (null before the list is known). */
export function currentSummary(r: RoomsState): RoomSummary | null {
  const id = r.currentKey === "__main__" ? r.mainId : r.currentKey;
  return r.rooms.find((x) => x.id === id) ?? null;
}
