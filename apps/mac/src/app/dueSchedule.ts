// Ownership: when a timed to-do alerts on the Mac — 15 minutes before it, once each. Pure: items, what already
// alerted and `now` in; what to fire now, what to remember, and when to look again out.
import type { DueAlertItem } from "../data/alerts/types";

export const DUE_LEAD_MS = 15 * 60_000;

export type DueSchedule = {
  /** Alert now: the lead time has come and the item is still ahead. */
  fire: DueAlertItem[];
  /** Remember these keys (`dueKey`): fired, or already past (never alerts later). */
  settled: string[];
  /** The next instant something comes due, or null. */
  next: number | null;
};

/** What "already alerted" remembers: the item at its time, so a to-do re-timed later alerts again at the new time. */
export function dueKey(it: Pick<DueAlertItem, "id" | "dueAt">): string {
  return `${it.id}@${it.dueAt}`;
}

export function dueSchedule(items: readonly DueAlertItem[], done: ReadonlySet<string>, now: number): DueSchedule {
  const fire: DueAlertItem[] = [];
  const settled: string[] = [];
  let next: number | null = null;
  for (const it of items) {
    const key = dueKey(it);
    if (done.has(key)) continue;
    if (it.dueAt <= now) {
      settled.push(key);
      continue;
    }
    const alertAt = it.dueAt - DUE_LEAD_MS;
    if (alertAt <= now) {
      fire.push(it);
      settled.push(key);
    } else if (next === null || alertAt < next) {
      next = alertAt;
    }
  }
  return { fire, settled, next };
}
