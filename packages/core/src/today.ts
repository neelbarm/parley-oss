/**
 * Ownership: Due items and the rundown grammar (`packages/core/src/today.ts`).
 * Pure: day keys on the New York calendar, the checks a filed item
 * must pass, roll-over and the Due today / This week buckets, the 15-minute alert plan, the strict
 * rundown line parser, and the view model that keeps item text plain. No storage, no clock reads.
 */

import { z } from "zod";
import { DECEPTIVE_CHARS_RE } from "./connections";
import { SCHEMA_V2_LIMITS } from "./constants";
import { getNewYorkTimeParts } from "./hostEngine";

export const DUE_LIMITS = {
  /** Items one `file_items` call (or one parsed rundown) may carry. */
  itemsPerCall: 12,
  /** Open items in total; only agent filings and suggestions are held to it. */
  openTotal: 30,
  /** Open suggestions per agent. */
  suggestionsPerAgent: 5,
  textChars: SCHEMA_V2_LIMITS.dueItemTextChars,
  noteChars: SCHEMA_V2_LIMITS.dueItemNoteChars,
  keyChars: 80,
  /** "This week": tomorrow through today + 7. */
  weekDays: 7,
  weekRows: 6,
  /** Furthest a filed day may lie ahead. */
  horizonDays: 366,
  alertLeadMs: 15 * 60_000,
} as const;

export type DueKind = "todo" | "deadline" | "event";
export type DueStatus = "suggested" | "open" | "done" | "dismissed";
export const DUE_KINDS: readonly DueKind[] = ["todo", "deadline", "event"];

// ---------------------------------------------------------------------------------------------
// Day keys (New York calendar). Day arithmetic is on the calendar date, never "plus 24 hours", so
// the 23-hour and 25-hour days around daylight saving cannot skip or repeat a day.
// ---------------------------------------------------------------------------------------------

const DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDayKey(s: string): boolean {
  const m = DAY_KEY_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function formatDayKey(dt: Date): string {
  return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** The day key `days` calendar days after `dayKey` (negative goes back). */
export function shiftDayKey(dayKey: string, days: number): string {
  const m = DAY_KEY_RE.exec(dayKey);
  if (!m) throw new Error(`Invalid day key: ${dayKey}`);
  return formatDayKey(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days)));
}

/** 0 = Sunday ... 6 = Saturday, for a calendar date. */
export function weekdayOfDayKey(dayKey: string): number {
  const m = DAY_KEY_RE.exec(dayKey);
  if (!m) throw new Error(`Invalid day key: ${dayKey}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
}

/** Whole calendar days from `a` to `b` (b minus a). */
export function daysBetweenDayKeys(a: string, b: string): number {
  const ma = DAY_KEY_RE.exec(a);
  const mb = DAY_KEY_RE.exec(b);
  if (!ma || !mb) throw new Error("Invalid day key");
  const ta = Date.UTC(Number(ma[1]), Number(ma[2]) - 1, Number(ma[3]));
  const tb = Date.UTC(Number(mb[1]), Number(mb[2]) - 1, Number(mb[3]));
  return Math.round((tb - ta) / 86_400_000);
}

export function nyDayKeyOf(ms: number): string {
  return getNewYorkTimeParts(ms).dayKey;
}

/**
 * The instant of New York wall time `hour:minute` on `dayKey`. A time the clock skips (02:30 on the
 * spring-forward day) is `null`; a time it repeats (01:30 on the fall-back day) is the first one.
 */
export function nyWallToMs(dayKey: string, hour: number, minute: number): number | null {
  const m = DAY_KEY_RE.exec(dayKey);
  if (!m || !Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const base = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hour, minute);
  // New York is UTC-5 (standard) or UTC-4 (daylight); the earlier instant is the daylight one.
  for (const offsetHours of [4, 5]) {
    const ms = base + offsetHours * 3_600_000;
    const p = getNewYorkTimeParts(ms);
    if (p.dayKey === dayKey && p.hour === hour && p.minute === minute) return ms;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Quiet hours and the 15-minute alert plan.
// ---------------------------------------------------------------------------------------------

export type QuietHours = { startMin: number; endMin: number };
export const DEFAULT_QUIET_HOURS: QuietHours = { startMin: 22 * 60, endMin: 7 * 60 };

export function isInQuietHours(ms: number, quiet: QuietHours = DEFAULT_QUIET_HOURS): boolean {
  const p = getNewYorkTimeParts(ms);
  const min = p.hour * 60 + p.minute;
  if (quiet.startMin === quiet.endMin) return false;
  if (quiet.startMin < quiet.endMin) return min >= quiet.startMin && min < quiet.endMin;
  return min >= quiet.startMin || min < quiet.endMin;
}

export type AlertPlan = { alertAt: number; held: boolean };

/**
 * The alert recorded when a timed item is filed (nothing sends it yet). Only an open item with a
 * due time still ahead has one. It is due 15 minutes before; if that moment has already passed
 * (the item is under 15 minutes away) it is due now. Quiet hours hold every alert except one on an
 * item the owner timed personally.
 */
export function planAlert(input: {
  dueAt: number | undefined;
  status: DueStatus;
  filedBy: string;
  now: number;
  quietHours?: QuietHours | undefined;
}): AlertPlan | null {
  if (input.status !== "open" || input.dueAt === undefined) return null;
  if (!(input.dueAt > input.now)) return null;
  const alertAt = Math.max(input.dueAt - DUE_LIMITS.alertLeadMs, input.now);
  const held = input.filedBy !== "owner" && isInQuietHours(alertAt, input.quietHours);
  return { alertAt, held };
}

// ---------------------------------------------------------------------------------------------
// What a filed item must look like.
// ---------------------------------------------------------------------------------------------

const BLANK_RE = /[\p{Z}\p{C}⠀ㅤᅟᅠﾠ]/gu;
const KEY_RE = /^[A-Za-z0-9._:-]+$/;
const ISO_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** One visible line of text: no line breaks, no control or deceptive characters. Not markdown-checked: item text is shown as plain text and never linked. */
export function checkItemLine(text: string): string | null {
  if (/[\n\r\t\u2028\u2029]/.test(text)) return "must be one line";
  if (DECEPTIVE_CHARS_RE.test(text)) return "contains hidden or control characters";
  if (text.replace(BLANK_RE, "").length === 0) return "must not be blank";
  return null;
}

export const fileItemInputSchema = z
  .object({
    text: z.string().max(2000),
    kind: z.string().max(40).optional(),
    day: z.string().max(40).optional(),
    due_at: z.union([z.number(), z.string().max(60)]).optional(),
    note: z.string().max(2000).optional(),
    key: z.string().max(200).optional(),
  })
  .strict();
export type FileItemInput = z.infer<typeof fileItemInputSchema>;

/** Shape only. The 12-item cap is the gateway's, so 13 items reach it and get a readable refusal. */
export const fileItemsInputSchema = z
  .object({
    items: z.array(fileItemInputSchema).max(200),
    rundown_message_id: z.string().min(1).max(64).optional(),
    /** Follow-up (g): the owner's open `extract_due` request this call fulfils. */
    request_id: z.string().min(1).max(64).optional(),
  })
  .strict();
export type FileItemsInput = z.infer<typeof fileItemsInputSchema>;

export type NormalizedDueItem = {
  kind: DueKind;
  text: string;
  note?: string;
  dayKey: string;
  dueAt?: number;
  allDay: boolean;
  key?: string;
};

export type NormalizeResult =
  | { ok: true; item: NormalizedDueItem }
  | { ok: false; code: "INVALID_ITEM"; reason: string };

function bad(reason: string): NormalizeResult {
  return { ok: false, code: "INVALID_ITEM", reason };
}

/** Parses `due_at`: epoch milliseconds, or an ISO-8601 instant with a zone ("2026-12-10T17:00:00-05:00"). */
export function parseDueAt(raw: number | string): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && Number.isInteger(raw) && raw > 0 ? raw : null;
  }
  if (!ISO_INSTANT_RE.test(raw)) return null;
  // `Date.parse` rolls an impossible date over ("2026-02-30" becomes 2 March): refuse it instead,
  // and refuse an hour, minute or offset out of range.
  if (!isValidDayKey(raw.slice(0, 10))) return null;
  if (Number(raw.slice(11, 13)) > 23 || Number(raw.slice(14, 16)) > 59) return null;
  const zone = /([+-])(\d{2}):(\d{2})$/.exec(raw);
  if (zone && (Number(zone[2]) > 23 || Number(zone[3]) > 59)) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/** How far a `due_at` may lie from now: a day back (a late filing), a little past the 366-day horizon. */
export const DUE_AT_WINDOW = { pastMs: 86_400_000, futureMs: 367 * 86_400_000 } as const;

/**
 * Null when `dueAt` lies within `[now - 1 day, now + 367 days]`, else the reason. Checked before any
 * day math: a huge instant makes the New York calendar formatter throw.
 */
export function checkDueAtWindow(dueAt: number, now: number): string | null {
  if (dueAt < now - DUE_AT_WINDOW.pastMs) return "due_at is more than a day in the past";
  if (dueAt > now + DUE_AT_WINDOW.futureMs) return "due_at is more than 367 days ahead";
  return null;
}

/** The text two filers' rows are compared on: trimmed, spaces collapsed, case and width folded. */
export function normalizeDueText(text: string): string {
  return text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Checks one item and resolves its day. `now` is the clock the gateway read. */
export function normalizeFileItem(raw: FileItemInput, now: number): NormalizeResult {
  const text = raw.text.trim();
  if (text.length === 0) return bad("text must not be empty");
  if (text.length > DUE_LIMITS.textChars) return bad(`text must be at most ${DUE_LIMITS.textChars} characters`);
  const textProblem = checkItemLine(text);
  if (textProblem) return bad(`text ${textProblem}`);

  let note: string | undefined;
  if (raw.note !== undefined) {
    const n = raw.note.trim();
    if (n.length > 0) {
      if (n.length > DUE_LIMITS.noteChars) return bad(`note must be at most ${DUE_LIMITS.noteChars} characters`);
      const noteProblem = checkItemLine(n);
      if (noteProblem) return bad(`note ${noteProblem}`);
      note = n;
    }
  }

  let kind: DueKind = "todo";
  if (raw.kind !== undefined) {
    if (!(DUE_KINDS as readonly string[]).includes(raw.kind)) return bad('kind must be "todo", "deadline" or "event"');
    kind = raw.kind as DueKind;
  }

  let key: string | undefined;
  if (raw.key !== undefined) {
    const k = raw.key.trim();
    if (k.length < 1 || k.length > DUE_LIMITS.keyChars || !KEY_RE.test(k)) {
      return bad(`key must be 1 to ${DUE_LIMITS.keyChars} characters of letters, digits and . _ : -`);
    }
    key = k;
  }

  const todayKey = nyDayKeyOf(now);
  let dueAt: number | undefined;
  if (raw.due_at !== undefined) {
    const parsed = parseDueAt(raw.due_at);
    if (parsed === null) return bad('due_at must be epoch milliseconds or an ISO time with a zone, like "2026-12-10T17:00:00-05:00"');
    const outside = checkDueAtWindow(parsed, now);
    if (outside) return bad(outside);
    dueAt = parsed;
  }
  let dayKey: string;
  if (raw.day !== undefined) {
    if (!isValidDayKey(raw.day)) return bad('day must be a real date written YYYY-MM-DD, like "2026-12-10"');
    dayKey = raw.day;
    if (dueAt !== undefined && nyDayKeyOf(dueAt) !== dayKey) {
      return bad("day and due_at disagree (the day is read on the New York calendar)");
    }
  } else if (dueAt !== undefined) {
    dayKey = nyDayKeyOf(dueAt);
  } else {
    dayKey = todayKey;
  }
  if (dayKey < todayKey) return bad(`day ${dayKey} is in the past (today is ${todayKey} in New York)`);
  if (daysBetweenDayKeys(todayKey, dayKey) > DUE_LIMITS.horizonDays) {
    return bad(`day ${dayKey} is more than ${DUE_LIMITS.horizonDays} days ahead`);
  }

  return {
    ok: true,
    item: {
      kind,
      text,
      ...(note !== undefined ? { note } : {}),
      dayKey,
      ...(dueAt !== undefined ? { dueAt } : {}),
      allDay: dueAt === undefined,
      ...(key !== undefined ? { key } : {}),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Roll-over and the page's buckets.
// ---------------------------------------------------------------------------------------------

export type DueItemFacts = { kind: DueKind; status: DueStatus; dayKey: string; doneAt?: number | undefined };

/**
 * Where an item shows on `todayKey`: open to-dos from earlier days roll into today; deadlines and
 * events do not (a past one is `gone`). A done row stays where it was for the rest of the day it
 * was ticked, dimmed at the bottom: Due today for a row of
 * today or earlier, This week for a later one (B5 review #15; it used to vanish). Suggested and
 * dismissed rows are `hidden` (suggestions wait in Needs you).
 */
export type DueBucket = "today" | "week" | "later" | "gone" | "hidden";

export function bucketDueItem(item: DueItemFacts, todayKey: string): DueBucket {
  if (item.status === "suggested" || item.status === "dismissed") return "hidden";
  if (item.status === "done") {
    if (item.doneAt === undefined || nyDayKeyOf(item.doneAt) !== todayKey) return "gone";
    if (item.dayKey <= todayKey) return "today";
    return item.dayKey <= shiftDayKey(todayKey, DUE_LIMITS.weekDays) ? "week" : "gone";
  }
  if (item.dayKey < todayKey) return item.kind === "todo" ? "today" : "gone";
  if (item.dayKey === todayKey) return "today";
  return item.dayKey <= shiftDayKey(todayKey, DUE_LIMITS.weekDays) ? "week" : "later";
}

/** An open row still counts against the 30-open cap: a to-do always, a deadline or event until its day has passed. */
export function countsAsOpen(item: DueItemFacts, todayKey: string): boolean {
  return item.status === "open" && (item.kind === "todo" || item.dayKey >= todayKey);
}

type Sortable = { status: DueStatus; dayKey: string; dueAt?: number | undefined; createdAt: number };

/** Due today: open before done; timed rows first by time, then the rest by filing order. */
export function compareDueToday(a: Sortable, b: Sortable): number {
  const doneA = a.status === "done" ? 1 : 0;
  const doneB = b.status === "done" ? 1 : 0;
  if (doneA !== doneB) return doneA - doneB;
  return compareTimedThenFiled(a, b);
}

/** This week: by day, open before done within a day, then timed rows first by time, then filing order. */
export function compareDueWeek(a: Sortable, b: Sortable): number {
  if (a.dayKey !== b.dayKey) return a.dayKey < b.dayKey ? -1 : 1;
  const doneA = a.status === "done" ? 1 : 0;
  const doneB = b.status === "done" ? 1 : 0;
  if (doneA !== doneB) return doneA - doneB;
  return compareTimedThenFiled(a, b);
}

function compareTimedThenFiled(a: Sortable, b: Sortable): number {
  if (a.dueAt !== undefined && b.dueAt !== undefined && a.dueAt !== b.dueAt) return a.dueAt - b.dueAt;
  if ((a.dueAt !== undefined) !== (b.dueAt !== undefined)) return a.dueAt !== undefined ? -1 : 1;
  return a.createdAt - b.createdAt;
}

// ---------------------------------------------------------------------------------------------
// View model. Item text and notes come from agents; they are always one plain run, never a link.
// ---------------------------------------------------------------------------------------------

export type PlainRun = { type: "plain"; text: string };

export type DueRowViewModel = {
  id: string;
  kind: DueKind;
  status: DueStatus;
  dayKey: string;
  dueAt: number | null;
  allDay: boolean;
  filedBy: string;
  doneAt: number | null;
  rolledOver: boolean;
  /** Agent-written text, already plain. Draw `textRuns` as text: never as markdown, never linkified. */
  text: string;
  textRuns: PlainRun[];
  note: string | null;
  noteRuns: PlainRun[];
};

export function buildDueRowViewModel(
  item: {
    id: string;
    kind: DueKind;
    status: DueStatus;
    dayKey: string;
    dueAt?: number | undefined;
    allDay?: boolean | undefined;
    filedBy: string;
    doneAt?: number | undefined;
    text: string;
    note?: string | undefined;
  },
  todayKey: string,
): DueRowViewModel {
  return {
    id: item.id,
    kind: item.kind,
    status: item.status,
    dayKey: item.dayKey,
    dueAt: item.dueAt ?? null,
    allDay: item.allDay ?? item.dueAt === undefined,
    filedBy: item.filedBy,
    doneAt: item.doneAt ?? null,
    rolledOver: item.kind === "todo" && item.dayKey < todayKey && item.status === "open",
    text: item.text,
    textRuns: [{ type: "plain", text: item.text }],
    note: item.note ?? null,
    noteRuns: item.note !== undefined ? [{ type: "plain", text: item.note }] : [],
  };
}

// ---------------------------------------------------------------------------------------------
// The rundown grammar. A closed set of two line forms, at the start
// of a line, nothing else:
//
//   - [ ] Call the landlord (by 17:00)     a to-do for today; "(by H:MM)" is optional, 24-hour
//   - Fri: Dentist, leave by 8:05          an event on that day; ", leave by H:MM" is optional
//
// Day words: Mon Tue Wed Thu Fri Sat Sun (or the full name), Today, Tomorrow. A weekday means its
// next occurrence from today (today itself counts). Anything else is prose and files nothing:
// done boxes, plain bullets, indented or quoted lines, numbered lists, lines in code fences, a
// time that is not a clock time, text over 160 characters (never cut), empty text.
// ---------------------------------------------------------------------------------------------

const WEEKDAY_NAMES: Array<[string, number]> = [
  ["sun", 0],
  ["mon", 1],
  ["tue", 2],
  ["wed", 3],
  ["thu", 4],
  ["fri", 5],
  ["sat", 6],
];
const FULL_WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function resolveDayWord(word: string, todayKey: string): string | null {
  const w = word.toLowerCase();
  if (w === "today") return todayKey;
  if (w === "tomorrow") return shiftDayKey(todayKey, 1);
  let target = -1;
  for (const [abbr, n] of WEEKDAY_NAMES) if (w === abbr) target = n;
  const full = FULL_WEEKDAYS.indexOf(w);
  if (full >= 0) target = full;
  if (target < 0) return null;
  for (let k = 0; k < 7; k += 1) {
    const day = shiftDayKey(todayKey, k);
    if (weekdayOfDayKey(day) === target) return day;
  }
  return null;
}

const CLOCK_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export type RundownItem = {
  /** Zero-based line in the message. */
  line: number;
  kind: "todo" | "event";
  text: string;
  note?: string;
  dayKey: string;
  dueAt?: number;
};

export type RundownParse = {
  items: RundownItem[];
  /** Non-blank lines that are prose (or parse-shaped lines refused). */
  prose: number;
  /** Lines that parsed but fall past the 12-item cap. */
  overflow: number;
};

function parseBody(
  body: string,
  dayKey: string,
  form: "box" | "day",
): { text: string; dueAt?: number; note?: string } | null {
  if (body !== body.trim() || body.length === 0) return null;
  let text = body;
  let clock: string | null = null;
  let note: string | undefined;
  const byClause = /^(.*\S) \(by ([^()]*)\)$/i.exec(body);
  const leaveClause = form === "day" ? /^(.*\S), leave by (.*)$/i.exec(body) : null;
  if (byClause) {
    text = byClause[1]!;
    clock = byClause[2]!;
  } else if (leaveClause) {
    text = leaveClause[1]!;
    clock = leaveClause[2]!;
    note = `leave by ${clock}`;
  } else if (/\(by [^()]*\)\s*$/i.test(body) || (form === "day" && /, leave by /i.test(body))) {
    return null;
  }
  let dueAt: number | undefined;
  if (clock !== null) {
    const m = CLOCK_RE.exec(clock);
    if (!m) return null;
    const ms = nyWallToMs(dayKey, Number(m[1]), Number(m[2]));
    if (ms === null) return null;
    dueAt = ms;
  }
  if (text.length === 0 || text.length > DUE_LIMITS.textChars) return null;
  if (checkItemLine(text) !== null) return null;
  return { text, ...(dueAt !== undefined ? { dueAt } : {}), ...(note !== undefined ? { note } : {}) };
}

/** Reads a rundown's lines with the grammar above. `todayKey` is the New York day of the rundown. */
export function parseRundown(message: string, todayKey: string): RundownParse {
  const out: RundownParse = { items: [], prose: 0, overflow: 0 };
  let fence: string | null = null;
  const lines = message.split(/\r\n|\n|\r/);
  lines.forEach((line, index) => {
    const fenceMatch = /^(```|~~~)/.exec(line);
    if (fenceMatch) {
      fence = fence === null ? fenceMatch[1]! : fence === fenceMatch[1] ? null : fence;
      out.prose += 1;
      return;
    }
    if (line.trim().length === 0) return;
    let parsed: RundownItem | null = null;
    if (fence === null) {
      const box = /^- \[ \] (.+)$/.exec(line);
      if (box) {
        const body = parseBody(box[1]!, todayKey, "box");
        if (body) parsed = { line: index, kind: "todo", dayKey: todayKey, ...body };
      } else {
        const dayLine = /^- ([A-Za-z]+): (.+)$/.exec(line);
        const dayKey = dayLine ? resolveDayWord(dayLine[1]!, todayKey) : null;
        if (dayLine && dayKey) {
          const body = parseBody(dayLine[2]!, dayKey, "day");
          if (body) parsed = { line: index, kind: "event", dayKey, ...body };
        }
      }
    }
    if (!parsed) {
      out.prose += 1;
    } else if (out.items.length < DUE_LIMITS.itemsPerCall) {
      out.items.push(parsed);
    } else {
      out.overflow += 1;
    }
  });
  return out;
}
