// Ownership: the one clock format for the app — "9:14", as the V5 mock writes it. A 12-hour locale drops its day period
// (AM/PM); a 24-hour locale keeps "14:05". The full form (with day and period) stays for tooltips.
const clockParts = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const fullFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** "9:14" (or "14:05" where the locale is 24-hour). */
export function formatClock(at: number | Date): string {
  const parts = clockParts.formatToParts(at);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i]!;
    if (p.type === "dayPeriod") continue;
    // The literal joining the time and its period ("4:27 PM", "下午4:27") goes with the period.
    if (p.type === "literal" && (parts[i + 1]?.type === "dayPeriod" || parts[i - 1]?.type === "dayPeriod")) continue;
    out.push(p.value);
  }
  return out.join("").trim();
}

/** "Tue, Dec 8, 4:27 PM": for titles and tooltips, where the day matters. */
export function formatClockFull(at: number | Date): string {
  return fullFmt.format(at);
}

/** The one dateline formatter (DESIGN-QA M-A 5): weekday, day and month in the system locale's own order, on every top bar. */
export const DATELINE_FORMAT = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
export function formatDateline(d: Date | number): string {
  return DATELINE_FORMAT.format(d);
}
