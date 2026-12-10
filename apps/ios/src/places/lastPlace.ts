// Ownership: "The app opens where you left it" — the last place is remembered, and the first open of a
// day lands on Today. Only the tab is restored (never a pushed room: the owner's thread is one tap away on Chats).
import { isPlace, type Place } from "@parley/core";
import { deleteItem, readItem, writeItem } from "../lib/storage";

export const PLACE_KEY = "parley.place.v1";

export type LastPlace = { place: Place; day: string };

export function dayKeyOf(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function parseLastPlace(raw: string | null): LastPlace | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { place?: unknown; day?: unknown };
    return isPlace(v.place) && typeof v.day === "string" ? { place: v.place, day: v.day } : null;
  } catch {
    return null;
  }
}

/** Where to land: Today on the first open of a new day; otherwise where the owner left it; Today if nothing is remembered. */
export function placeToOpen(last: LastPlace | null, nowTs: number): Place {
  if (!last) return "today";
  return last.day !== dayKeyOf(nowTs) ? "today" : last.place;
}

export async function readLastPlace(): Promise<LastPlace | null> {
  return parseLastPlace(await readItem(PLACE_KEY).catch(() => null));
}

export function rememberPlace(place: Place, nowTs = Date.now()): void {
  void writeItem(PLACE_KEY, JSON.stringify({ place, day: dayKeyOf(nowTs) })).catch(() => undefined);
}

export function forgetPlace(): void {
  void deleteItem(PLACE_KEY).catch(() => undefined);
}
