/**
 * Ownership: Plain argument lines for approvals (`packages/core/src/argumentLines.ts`).
 * A tool call's arguments become label/value lines a person can read: never JSON, never braces or quotes.
 * Pure and total: any input (deep, huge, hostile, cyclic) gives a bounded list and never throws.
 * Agent-authored strings are plain text: nothing here parses them as Markdown or HTML, and hidden or
 * bidirectional control characters are removed from what is shown (and the line says so).
 */

import { MAX_TOOL_ARG_DEPTH, MAX_TOOL_ARG_KEYS } from "./connections";
import { stripControlAndBidiChars } from "./text";

export const ARGUMENT_LINE_LIMITS = {
  /** Lines returned, not counting the closing "more" line. */
  maxLines: 64,
  /** The depth a valid call may have (`validateToolArgs`), so no valid call is summarised for being deep. */
  maxDepth: MAX_TOOL_ARG_DEPTH,
  /** Array items that get their own line; the rest are summarised. */
  maxArrayItems: 10,
  /** The keys a valid call may have (`validateToolArgs`), so no valid call loses a key. */
  maxKeys: MAX_TOOL_ARG_KEYS,
  /** Code points in one value before it is cut and ends in an ellipsis. */
  maxValueCodePoints: 240,
  /** Code points in one label. */
  maxLabelCodePoints: 80,
  /** Code points of values across all lines. */
  maxTotalCodePoints: 4000,
} as const;

export type ArgumentLine = {
  label: string;
  value: string;
  /** The value is an identifier, URL, address, path or number: show it in the mono face. */
  mono: boolean;
  /** The value was cut (it ends in an ellipsis), or is a summary of items not shown. */
  truncated: boolean;
  /** Hidden or bidirectional control characters were removed from the label or value. */
  hidden: boolean;
};

const L = ARGUMENT_LINE_LIMITS;

/** Names that read better than their humanised key. Keys are compared lower case with separators as underscores. */
const LABELS: Record<string, string> = {
  start: "Starts",
  start_time: "Starts",
  start_at: "Starts",
  starts_at: "Starts",
  start_date: "Starts",
  end: "Ends",
  end_time: "Ends",
  end_at: "Ends",
  ends_at: "Ends",
  end_date: "Ends",
  due: "Due",
  due_at: "Due",
  due_date: "Due",
  desc: "Description",
  url: "Link",
  uri: "Link",
  href: "Link",
  id: "ID",
  to: "To",
  cc: "Cc",
  bcc: "Bcc",
};

/** The label for an object key, and whether hidden characters were dropped from it. Reads a bounded prefix of the key. */
function labelFor(key: string): { text: string; hidden: boolean } {
  const clipped = key.length > 400 ? key.slice(0, 400) : key;
  const clean = stripControlAndBidiChars(clipped);
  return { text: humanise(clean), hidden: clean.length !== clipped.length };
}

function humanise(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  if (spaced === "") return "Value";
  const known = Object.prototype.hasOwnProperty.call(LABELS, spaced) ? LABELS[spaced] : undefined;
  if (known) return known;
  const words = spaced.split("_").filter(Boolean);
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** First `max` code points of `text`; never splits a surrogate pair. */
function cutCodePoints(text: string, max: number): { text: string; cut: boolean } {
  let units = 0;
  let count = 0;
  while (units < text.length && count < max) {
    const cp = text.codePointAt(units);
    units += cp !== undefined && cp > 0xffff ? 2 : 1;
    count += 1;
  }
  if (units >= text.length) return { text, cut: false };
  return { text: text.slice(0, units), cut: true };
}

/** Plain text for display: no hidden characters, no carriage returns, tabs as spaces, cut to `max` code points. */
function plain(raw: string, max: number): { text: string; cut: boolean; hidden: boolean } {
  // Look at a bounded prefix only: a 1 MB string must cost the same as a long one.
  const limit = max * 4 + 16;
  const clipped = raw.length > limit;
  const prefix = (clipped ? raw.slice(0, limit) : raw).replace(/\t/g, " ").replace(/\r\n?/g, "\n");
  const stripped = stripControlAndBidiChars(prefix);
  const hidden = stripped.length !== prefix.length;
  const { text, cut } = cutCodePoints(stripped, max);
  const ended = cut || clipped;
  return { text: ended ? `${text.replace(/\s+$/, "")}\u2026` : text, cut: ended, hidden };
}

function looksMono(value: string): boolean {
  if (value === "" || /\s/.test(value) || value.length > 120) return false;
  return /^[\w./:@+#%=~?&,-]+$/.test(value) && /[\d/:@._-]/.test(value);
}

function scalarText(value: unknown): string | null {
  switch (typeof value) {
    case "string":
      return value === "" ? "empty" : value;
    case "number":
      return Number.isFinite(value) ? String(value) : "not a number";
    case "boolean":
      return value ? "Yes" : "No";
    case "bigint":
      return value.toString();
    case "undefined":
      return "none";
    case "function":
    case "symbol":
      return "not shown";
    default:
      break;
  }
  if (value === null) return "none";
  return null;
}

function dateText(value: unknown): string | null {
  if (!(value instanceof Date)) return null;
  const t = value.getTime();
  return Number.isNaN(t) ? "invalid date" : value.toISOString();
}

type Walk = { lines: ArgumentLine[]; budget: number; overflow: boolean; seen: WeakSet<object> };

function safeKeys(obj: object, limit: number): { keys: string[]; more: boolean } {
  const keys: string[] = [];
  try {
    for (const k in obj) {
      if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
      if (keys.length >= limit) return { keys, more: true };
      keys.push(k);
    }
  } catch {
    // A hostile getter or Proxy trap: show what was read.
  }
  return { keys, more: false };
}

function read(obj: object, key: string): unknown {
  try {
    return (obj as Record<string, unknown>)[key];
  } catch {
    return "not shown";
  }
}

function push(w: Walk, label: string, rawValue: string, summary = false, labelHidden = false): void {
  if (w.lines.length >= L.maxLines) {
    w.overflow = true;
    return;
  }
  const lab = plain(label, L.maxLabelCodePoints);
  const room = Math.max(0, Math.min(L.maxValueCodePoints, w.budget));
  const val = room === 0 && rawValue !== "" ? { text: "…", cut: true, hidden: false } : plain(rawValue, room || 1);
  w.budget -= Array.from(val.text).length;
  w.lines.push({
    label: lab.text,
    value: val.text,
    mono: !summary && !val.cut && looksMono(val.text),
    truncated: summary || val.cut,
    hidden: labelHidden || lab.hidden || val.hidden,
  });
}

function walk(w: Walk, label: string, value: unknown, depth: number, lh = false): void {
  if (w.lines.length >= L.maxLines) {
    w.overflow = true;
    return;
  }
  const scalar = scalarText(value);
  if (scalar !== null) return push(w, label, scalar, false, lh);
  const date = dateText(value);
  if (date !== null) return push(w, label, date, false, lh);
  if (typeof value !== "object" || value === null) return push(w, label, "not shown", false, lh);
  if (w.seen.has(value)) return push(w, label, "repeats an earlier value", true, lh);
  if (depth >= L.maxDepth) return push(w, label, "more detail not shown", true, lh);
  w.seen.add(value);
  try {
    if (Array.isArray(value)) {
      let length = 0;
      try {
        length = value.length;
      } catch {
        length = 0;
      }
      if (length === 0) return push(w, label, "none", false, lh);
      const shown = Math.min(length, L.maxArrayItems);
      for (let i = 0; i < shown; i += 1) {
        let item: unknown;
        try {
          item = value[i];
        } catch {
          item = "not shown";
        }
        walk(w, `${label}, ${i + 1}`, item, depth + 1, lh);
      }
      if (length > shown) push(w, label, `and ${length - shown} more not shown`, true, lh);
      return;
    }
    const { keys, more } = safeKeys(value, L.maxKeys);
    if (keys.length === 0) return push(w, label, more ? "more not shown" : "none", more, lh);
    for (const key of keys) {
      const k = labelFor(key);
      walk(w, `${label}, ${k.text}`, read(value, key), depth + 1, lh || k.hidden);
    }
    if (more) push(w, label, "and more not shown", true, lh);
  } finally {
    w.seen.delete(value);
  }
}

/**
 * Turns a tool call's arguments into plain label/value lines.
 * One line per leaf, in key order. Labels are humanised ("start_time" is "Starts"); nested keys are joined with ", "
 * ("Event, Starts"); arrays are numbered ("Attendees, 1") and, past a few items, summarised in one closing line.
 * Output is bounded (see `ARGUMENT_LINE_LIMITS`): long values end in an ellipsis and carry `truncated`, and when
 * lines run out the last one says so. No arguments give no lines.
 */
export function describeArguments(args: unknown): ArgumentLine[] {
  const w: Walk = { lines: [], budget: L.maxTotalCodePoints, overflow: false, seen: new WeakSet() };
  try {
    if (args === undefined || args === null) return [];
    if (typeof args === "object" && !Array.isArray(args) && !(args instanceof Date)) {
      const { keys, more } = safeKeys(args, L.maxKeys);
      for (const key of keys) {
        const k = labelFor(key);
        walk(w, k.text, read(args, key), 1, k.hidden);
      }
      if (more && !w.overflow) push(w, "More", "and more not shown", true);
    } else {
      walk(w, Array.isArray(args) ? "Items" : "Value", args, 1);
    }
  } catch {
    if (w.lines.length === 0) push(w, "Arguments", "not shown", true);
  }
  if (w.overflow) w.lines.push({ label: "More", value: "More arguments not shown", mono: false, truncated: true, hidden: false });
  return w.lines;
}
