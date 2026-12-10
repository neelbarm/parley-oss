// Ownership: keeps the Host status honest between server updates. `host:status` is a cached query that reads the clock once, so an
// app left open past Host's end date (when one is set) or past New York midnight would keep showing yesterday's answer until some data it reads changes.
import type { HostStatusView } from "./types";

// Host's day and cutoff are New York days on the server.
const nyDayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

export function nyDay(ts: number): string {
  return nyDayFmt.format(ts);
}

/** The status as it stands at `now`: ended once the cutoff (if any) has passed, and a new New York day starts at $0 spent. */
export function currentHostStatus(status: HostStatusView, now: number = Date.now()): HostStatusView {
  if (status.hostEndsAt !== null && now >= status.hostEndsAt) {
    if (status.reason === "ended") return status;
    return { ...status, status: "resting", reason: "ended", maker: status.maker === "host" ? "duet" : status.maker };
  }
  if (nyDay(now) !== nyDay(status.asOf)) {
    const reopened = status.reason === "cap_reached" ? { status: "active" as const, reason: "ok" as const } : {};
    return { ...status, spentTodayCents: 0, reservedTodayCents: 0, ...reopened };
  }
  return status;
}

/** Milliseconds until the next New York midnight (plus a second), for a timer that re-renders the budget. */
export function msUntilNyMidnight(now: number = Date.now()): number {
  const today = nyDay(now);
  // Walk forward in 15-minute steps (DST-safe) until the New York date changes.
  let t = now;
  while (nyDay(t) === today) t += 15 * 60_000;
  // Refine back to the minute.
  while (nyDay(t - 60_000) !== today) t -= 60_000;
  return t - now + 1000;
}
