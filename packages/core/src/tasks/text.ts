/**
 * Ownership: Text rules for task strings: the plain-text check, the duplicate key, clipping and UTF-8
 * size (`packages/core/src/tasks/text.ts`). Deceptive characters are refused.
 */

import { hasControlOrBidiChars, stripControlAndBidiChars } from "../text";

/** A UTF-16 surrogate with no partner. A loop, not a lookbehind regex: old iOS cannot parse a lookbehind and blanks the page. */
function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i += 1;
      else return true;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}
/** A carriage return not followed by a newline (CommonMark reads it as a line end). */
const BARE_CR_RE = /\r(?!\n)/;

/**
 * A message or result may be stored: not blank, no hidden or control characters (newlines, CRLF and
 * tabs allowed), no lone surrogate, no bare carriage return.
 */
export function taskTextOk(text: string): boolean {
  return text.trim().length > 0 && !hasControlOrBidiChars(text) && !hasLoneSurrogate(text) && !BARE_CR_RE.test(text);
}

/** A step text, note or title: one line of plain text. */
export function taskLineOk(text: string): boolean {
  return taskTextOk(text) && !/[\r\n\t]/.test(text);
}

/** One line, hidden characters removed, whitespace collapsed, at most `max` UTF-16 units with an ellipsis. */
export function taskOneLine(text: string, max: number): string {
  const clean = stripControlAndBidiChars(text).replace(/\s+/g, " ").trim();
  return taskClip(clean, max);
}

/** Clips to `max` UTF-16 units without splitting a surrogate pair, adding "…" when cut. */
export function taskClip(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 0) return "";
  let cut = max - 1;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  return `${text.slice(0, Math.max(0, cut)).trimEnd()}…`;
}

/** UTF-8 byte length (what the 16 KB and 50 KB caps measure). */
export function taskUtf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * The duplicate key of a message (5.6): case, spacing and hidden characters ignored, then a 52-bit
 * FNV-1a hash in hex so the task row keeps 13 characters per message, not the text.
 */
export function taskMessageKey(text: string): string {
  const norm = stripControlAndBidiChars(text).replace(/\s+/g, " ").trim().toLowerCase();
  // Two 32-bit FNV-1a lanes with different offsets give 52 usable bits.
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < norm.length; i += 1) {
    const c = norm.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x01000193) >>> 0;
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${((h2 >>> 0) & 0xfffff).toString(16).padStart(5, "0")}`;
}
