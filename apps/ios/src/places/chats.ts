// Ownership: Chats' pure rules — the pull-down search and the empty state.
import { roomPreview, type RoomSummary } from "../data/rooms";

/** Rooms matching the pull-down search: by name, purpose or the words on the row. Empty text is everyone. */
export function filterRooms<T extends Pick<RoomSummary, "name" | "purpose" | "paused" | "lastMessage">>(rooms: readonly T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...rooms];
  return rooms.filter((r) => [r.name, r.purpose ?? "", roomPreview(r).text].some((s) => s.toLowerCase().includes(needle)));
}

/**
 * The Chats empty state: exactly the one room, nothing said in it, and no agent has said hello. Any of
 * those changing keeps Main's row reachable (a fresh pairing with agents checked in, an agent that has not posted yet).
 * With no list at all (offline, no cache) there is no empty state either: it would hide Main.
 */
export function chatsAreEmpty(rooms: readonly Pick<RoomSummary, "lastMessage">[], anyAgentHello: boolean): boolean {
  return rooms.length === 1 && rooms[0]!.lastMessage === null && !anyAgentHello;
}
