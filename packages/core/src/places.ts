/**
 * Ownership: The four places and their keys (`packages/core/src/places.ts`): Today, Chats, Playground, Agents.
 */

import { COPY } from "./copy";

export const PLACES = ["today", "chats", "playground", "agents"] as const;
export type Place = (typeof PLACES)[number];

/** iPhone tab bar order. */
export const PLACE_TAB_ORDER: readonly Place[] = PLACES;

/**
 * Mac sidebar order: Today, Playground, then the room list (which is Chats), then Agents
 * pinned to the bottom. "Nothing else may be added": this is a closed set.
 */
export const PLACE_SIDEBAR_ORDER: readonly Place[] = ["today", "playground", "chats", "agents"];

export const PLACE_LABELS: Readonly<Record<Place, string>> = {
  today: COPY.places.today,
  chats: COPY.places.chats,
  playground: COPY.places.playground,
  agents: COPY.places.agents,
};

/** The three desks inside Today (not places). */
export const DESKS = ["growth", "news", "jobs"] as const;
export type Desk = (typeof DESKS)[number];

export const DESK_LABELS: Readonly<Record<Desk, string>> = {
  growth: COPY.places.desks.growth,
  news: COPY.places.desks.news,
  jobs: COPY.places.desks.jobs,
};

export function isPlace(value: unknown): value is Place {
  return typeof value === "string" && (PLACES as readonly string[]).includes(value);
}

/** Room hotkeys: Cmd+3 to Cmd+9 jump to the first seven rooms in list order. */
export const ROOM_HOTKEY_FIRST_DIGIT = 3;
export const ROOM_HOTKEY_LAST_DIGIT = 9;
export const MAX_ROOM_HOTKEYS = ROOM_HOTKEY_LAST_DIGIT - ROOM_HOTKEY_FIRST_DIGIT + 1;

/** Fixed place hotkeys by digit. Chats has none of its own: rooms take 3 to 9. */
export const PLACE_HOTKEY_DIGITS: Readonly<Partial<Record<Place, string>>> = {
  today: "1",
  playground: "2",
  agents: "0",
};

export type HotkeyTarget =
  | { place: "today" }
  | { place: "playground" }
  | { place: "agents" }
  | { place: "chats"; roomIndex: number };

/** Resolves a Cmd+digit press: 1 Today, 2 Playground, 3 to 9 rooms by zero-based index, 0 Agents. */
export function placeForHotkey(digit: string): HotkeyTarget | null {
  switch (digit) {
    case "1":
      return { place: "today" };
    case "2":
      return { place: "playground" };
    case "0":
      return { place: "agents" };
    default: {
      if (!/^[3-9]$/.test(digit)) return null;
      return { place: "chats", roomIndex: Number(digit) - ROOM_HOTKEY_FIRST_DIGIT };
    }
  }
}

/** The digit that opens the room at a zero-based list index, or null past the seventh room. */
export function hotkeyDigitForRoomIndex(roomIndex: number): string | null {
  if (!Number.isInteger(roomIndex) || roomIndex < 0 || roomIndex >= MAX_ROOM_HOTKEYS) return null;
  return String(ROOM_HOTKEY_FIRST_DIGIT + roomIndex);
}

export type PlaceCounts = {
  /** Things still due today. */
  dueToday: number;
  /** Rooms with anything unread. */
  unreadRooms: number;
};

/**
 * The number drawn beside a place, or null when none shows: Today's due count (hidden at zero), Chats' unread
 * rooms, and nothing for Playground or Agents.
 */
export function placeBadge(place: Place, counts: PlaceCounts): number | null {
  const n = place === "today" ? counts.dueToday : place === "chats" ? counts.unreadRooms : 0;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

/** Title for a desk with no keeper: "Nobody keeps Growth." */
export function deskEmptyTitle(desk: Desk): string {
  return COPY.places.empty.desk.titleTemplate.replace("{desk}", DESK_LABELS[desk]);
}
