// Ownership: the shelf's time words for a task ("10:12", "Yesterday", a weekday, a date).
import { formatClock } from "../../ui/time";

const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dayFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

export function shelfTimeOf(ts: number, now = Date.now()): string {
  const d = new Date(now);
  const startToday = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (ts >= startToday) return formatClock(ts);
  if (ts >= startToday - 86_400_000) return "Yesterday";
  if (ts >= startToday - 6 * 86_400_000) return weekdayFmt.format(ts);
  return dayFmt.format(ts);
}
