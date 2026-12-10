// Ownership: Small pure formatters for times and relative ages shown in chrome (tabular numbers).
function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** `20:42` in the device's local time. */
export function formatClock(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Exact timestamp shown on long-press: `Dec 7, 20:42:05`. */
export function formatExact(ts: number): string {
  const d = new Date(ts);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** `now`, `4 min ago`, `3 h ago`, `Dec 6`. */
export function formatAgo(ts: number, nowTs: number): string {
  const diff = Math.max(0, nowTs - ts);
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} h ago`;
  const d = new Date(ts);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** Single-line preview of untrusted text for reply bars and menus. */
export function snippet(text: string, max = 80): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max)}…`;
}

/** `142` -> `$1.42`. Cents are whole numbers; anything else is rounded. */
export function formatCents(cents: number): string {
  return `$${(Math.max(0, Math.round(cents)) / 100).toFixed(2)}`;
}

/** "$1.42 of $2.00 today" and the 0..1 share of the cap already spent. */
export function budgetLine(spentCents: number, capCents: number): { text: string; share: number } {
  return { text: `${formatCents(spentCents)} of ${formatCents(capCents)} today`, share: capCents > 0 ? Math.min(1, Math.max(0, spentCents / capCents)) : 0 };
}

/** "0:42", "3:18", "1:02:05": elapsed and total time for players (tabular sans, not the count face). Floors, so 0:06 / 0:06 ends. */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** "840 B", "240 KB", "3.2 MB", "48 MB". */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  const mb = n / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/**
 * A short clock for one locale: hour and minute only, in that locale's own style ("9:14 AM", "09:14", "21:07"). The
 * formatter is built once per locale (`Intl.DateTimeFormat` is slow to construct) and shared by every time on screen.
 */
export function makeShortTime(locale?: string | string[]): (ts: number) => string {
  const f = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
  return (ts) => f.format(ts);
}

const shortTime = makeShortTime(undefined);

/** The short time the thread, the press line and Connections print, in the system's own clock style. */
export function formatShortTime(ts: number): string {
  return shortTime(ts);
}

/** Today's time as a clock, anything older as "Yesterday", the weekday or the short date: a list's right-hand time. */
export function formatStamp(ts: number, now: number = Date.now()): string {
  const n = new Date(now);
  const d = new Date(ts);
  if (d.toDateString() === n.toDateString()) return formatShortTime(ts);
  const days = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000);
  if (days === 1) return "Yesterday";
  if (days > 1 && days < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
