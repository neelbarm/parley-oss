/**
 * Ownership: Untrusted text inspection (control/bidi flagging) and WebCrypto digest helpers (`packages/core/src/text.ts`).
 */

import { DECEPTIVE_CHARS_RE } from "./connections";

/*
 * Audit #21: hidden-text flagging uses the approval cards' deceptive set (`DECEPTIVE_CHARS_RE`:
 * C0/C1 controls, every format character \p{Cf} including bidi, zero-width, soft hyphen, U+2060-206F
 * and Unicode tag characters U+E0000-E007F, private use, invisible fillers U+034F/115F/1160/3164/
 * FFA0, variation selector supplement) with two exceptions that ordinary chat text contains:
 * `\r` (CRLF line ends) and the emoji variation selectors U+FE00-FE0F (as in a red heart emoji).
 */
// eslint-disable-next-line no-control-regex, no-misleading-character-class -- deliberately matches these
const HIDDEN_TEXT_CLASS = /[\p{Cf}\p{Co}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/u;

// eslint-disable-next-line no-misleading-character-class -- same deliberate class as above
const CONTROL_OR_BIDI_REGEX = new RegExp(HIDDEN_TEXT_CLASS.source, "u");
// eslint-disable-next-line no-misleading-character-class -- same deliberate class as above
const CONTROL_OR_BIDI_GLOBAL_REGEX = new RegExp(HIDDEN_TEXT_CLASS.source, "gu");
/** Every deceptive character, `\r` and emoji variation selectors included (text for a model). */
const DECEPTIVE_GLOBAL_REGEX = new RegExp(DECEPTIVE_CHARS_RE.source, "gu");

// A ZWJ joins emoji (family, profession, flag sequences) and must survive; it is only a hidden character
// when it is not between an emoji (or its modifier/variation selector) and a following emoji.
// Explicit ranges instead of \p{Extended_Pictographic}: Hermes' Unicode property support is narrower than V8's.
const EMOJI =
  "\\u00A9\\u00AE\\u203C\\u2049\\u2122\\u2139\\u2194-\\u21AA\\u231A-\\u23FF\\u24C2\\u25AA-\\u25FE\\u2600-\\u27BF\\u2934\\u2935\\u2B05-\\u2B55\\u3030\\u303D\\u3297\\u3299\\u{1F000}-\\u{1FAFF}";
const ISOLATED_ZWJ_SOURCE = `(?<![${EMOJI}])(?<!\\uFE0F)\\u200D|\\u200D(?![${EMOJI}])`;
const EMOJI_CODE_POINT_REGEX = new RegExp(`^[${EMOJI}]$`, "u");

/**
 * The lookbehind regexes, or null where the engine cannot parse a lookbehind (Safari before 16.4 throws a
 * SyntaxError, and a regex literal would blank the whole page at load). Built at runtime so the failure is caught.
 */
function buildLookbehindRegexes(): { test: RegExp; global: RegExp } | null {
  try {
    return { test: new RegExp(ISOLATED_ZWJ_SOURCE, "u"), global: new RegExp(ISOLATED_ZWJ_SOURCE, "gu") };
  } catch {
    return null;
  }
}
const LOOKBEHIND = buildLookbehindRegexes();

/** String indexes of the ZWJs that are not inside an emoji sequence (the loop twin of ISOLATED_ZWJ_SOURCE). */
function isolatedZwjIndexes(text: string): number[] {
  const hits: number[] = [];
  let prev = ""; // the code point before the current one
  let i = 0;
  for (const cp of text) {
    if (cp === "\u200D") {
      const next = nextCodePoint(text, i + 1);
      const joinsEmoji = (EMOJI_CODE_POINT_REGEX.test(prev) || prev === "\uFE0F") && next !== "" && EMOJI_CODE_POINT_REGEX.test(next);
      if (!joinsEmoji) hits.push(i);
    }
    prev = cp;
    i += cp.length;
  }
  return hits;
}

function nextCodePoint(text: string, index: number): string {
  const cp = text.codePointAt(index);
  return cp === undefined ? "" : String.fromCodePoint(cp);
}

/** Loop implementation of "has an isolated ZWJ", exported so a test can pin it to the regex. */
export function hasIsolatedZwjByLoop(text: string): boolean {
  return isolatedZwjIndexes(text).length > 0;
}

/** Loop implementation of "remove the isolated ZWJs", exported so a test can pin it to the regex. */
export function stripIsolatedZwjByLoop(text: string): string {
  const hits = isolatedZwjIndexes(text);
  if (hits.length === 0) return text;
  let out = "";
  let from = 0;
  for (const at of hits) {
    out += text.slice(from, at);
    from = at + 1;
  }
  return out + text.slice(from);
}

function hasIsolatedZwj(text: string): boolean {
  return LOOKBEHIND ? LOOKBEHIND.test.test(text) : hasIsolatedZwjByLoop(text);
}

function stripIsolatedZwj(text: string): string {
  return LOOKBEHIND ? text.replace(LOOKBEHIND.global, "") : stripIsolatedZwjByLoop(text);
}

export type UntrustedTextInspection = {
  raw: string;
  hasControlChars: boolean;
  displayPlainText: string;
};

/** Returns true if text contains disallowed control or Unicode bidi override characters. */
export function hasControlOrBidiChars(text: string): boolean {
  // The class covers every format character, U+200D included; a joiner is judged only by the isolated-ZWJ rule (emoji sequences stay).
  return CONTROL_OR_BIDI_REGEX.test(text.replace(/\u200D/g, "")) || hasIsolatedZwj(text);
}

/** Strips control/bidi characters for safe plain-text display while preserving raw storage. */
export function stripControlAndBidiChars(text: string): string {
  return stripIsolatedZwj(text).replace(CONTROL_OR_BIDI_GLOBAL_REGEX, (c) => (c === "\u200D" ? c : ""));
}

/**
 * Audit #21: text sent to Host (or any model) loses every deceptive character, so hidden
 * instructions (tag characters, invisible operators) never reach it. Newlines and tabs stay.
 */
export function stripHiddenCharsForModel(text: string): string {
  return text.replace(DECEPTIVE_GLOBAL_REGEX, "");
}

/** Inspects untrusted text, flagging control/bidi characters without mutating the stored string. */
export function inspectUntrustedText(text: string): UntrustedTextInspection {
  const flagged = hasControlOrBidiChars(text);
  return {
    raw: text,
    hasControlChars: flagged,
    displayPlainText: flagged ? stripControlAndBidiChars(text) : text,
  };
}

/**
 * Strips common Markdown syntax and control/bidi characters for safe plain-text single-line previews
 * (e.g. sidebar room previews, Invite hello quotes, notification previews).
 */
export function stripMarkdownForPreview(text: string): string {
  const plain = inspectUntrustedText(text).displayPlainText;
  return plain
    .replace(/```[^\n`]*\n?([\s\S]*?)```/g, " $1 ")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]{0,3}(?:#{1,6}|>+)[ \t]*/gm, "")
    .replace(/^[ \t]{0,3}(?:[-*+]|\d+\.)[ \t]+/gm, "")
    .replace(/\*\*\*([^*]+)\*\*\*/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|[^\w])__([^_]+)__(?=[^\w]|$)/g, "$1$2")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/(^|[^\w])\*([^*\n]+)\*(?=[^\w]|$)/g, "$1$2")
    .replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, "$1$2")
    // Server previews cut at 120 characters, so an unpaired opener (`**bold`) can survive the pairs above.
    .replace(/(\*{1,3}|_{2}|~~|`+)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Computes lowercase hex SHA-256 digest via WebCrypto (`crypto.subtle`). */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Constant-time string comparison iterating over max length to avoid short-circuiting. */
export function constantTimeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const codeA = i < a.length ? a.charCodeAt(i) : 0;
    const codeB = i < b.length ? b.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0;
}
