/**
 * Ownership: Mention parsing and highlighting (`packages/core/src/mentions.ts`).
 * Supports ASCII `@handle` and fullwidth `＠handle`, case-insensitive, word-boundary safe.
 */

import { PARTICIPANT_HANDLES, type ParticipantHandle } from "./constants";

export type MentionTarget = ParticipantHandle | "everyone";

export type MentionMatch = {
  handle: MentionTarget;
  raw: string;
  start: number;
  end: number;
};

export type TextSegment =
  | { type: "text"; text: string }
  | { type: "mention"; text: string; handle: MentionTarget };

const PARTICIPANT_HANDLE_SET = new Set<string>(PARTICIPANT_HANDLES);
const ALL_TARGETS_SET = new Set<string>([...PARTICIPANT_HANDLES, "everyone"]);

const BOUNDARY_IDENTIFIER_CHAR_RE = /^[\p{L}\p{M}\p{N}\p{Pc}-]$/u;

function isIdentifierBoundaryChar(ch: string | undefined): boolean {
  if (!ch) return false;
  return BOUNDARY_IDENTIFIER_CHAR_RE.test(ch);
}

function getPrevCodePoint(text: string, index: number): string | undefined {
  if (index <= 0) return undefined;
  const slice = text.slice(Math.max(0, index - 2), index);
  const cps = Array.from(slice);
  return cps[cps.length - 1];
}

function getNextCodePoint(text: string, index: number): string | undefined {
  if (index >= text.length) return undefined;
  const cp = text.codePointAt(index);
  return cp !== undefined ? String.fromCodePoint(cp) : undefined;
}

/**
 * Finds all valid `@handle` or `＠handle` occurrences in `text`.
 * Rejects embedded email/identifier prefixes (e.g. `a@muse.ai`, `café@muse`) and
 * trailing identifier extensions (e.g. `@duet2`, `@muse-bot`).
 */
export function parseMentionMatches(
  text: string,
  options?: { includeEveryone?: boolean },
): MentionMatch[] {
  const includeEveryone = options?.includeEveryone ?? false;
  const allowed = includeEveryone ? ALL_TARGETS_SET : PARTICIPANT_HANDLE_SET;
  const matches: MentionMatch[] = [];

  // Match ASCII '@' or fullwidth '＠' (\uFF20) followed by ASCII handle chars.
  const regex = /[@\uFF20]([a-zA-Z0-9_]+)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const start = m.index;
    const raw = m[0];
    const end = start + raw.length;
    const prevChar = getPrevCodePoint(text, start);
    const nextChar = getNextCodePoint(text, end);

    if (isIdentifierBoundaryChar(prevChar) || isIdentifierBoundaryChar(nextChar)) {
      continue;
    }

    const candidate = (m[1] ?? "").toLowerCase();
    if (!allowed.has(candidate)) {
      continue;
    }

    matches.push({
      handle: candidate as MentionTarget,
      raw,
      start,
      end,
    });
  }

  return matches;
}

/** Extracts unique canonical `ParticipantHandle` targets from message text. */
export function extractMentions(text: string): ParticipantHandle[] {
  const found = new Set<ParticipantHandle>();
  for (const match of parseMentionMatches(text, { includeEveryone: false })) {
    if (match.handle !== "everyone") {
      found.add(match.handle);
    }
  }
  return Array.from(found);
}

/** Returns true if message text contains `@everyone` (or `＠everyone`). */
export function hasEveryoneMention(text: string): boolean {
  return parseMentionMatches(text, { includeEveryone: true }).some(
    (m) => m.handle === "everyone",
  );
}

/** Splits text into plain text and highlighted mention segments for UI rendering. */
export function segmentTextWithMentions(
  text: string,
  options?: { includeEveryone?: boolean },
): TextSegment[] {
  const matches = parseMentionMatches(text, {
    includeEveryone: options?.includeEveryone ?? true,
  });
  if (matches.length === 0) {
    return text.length > 0 ? [{ type: "text", text }] : [];
  }

  const segments: TextSegment[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (match.start > cursor) {
      segments.push({ type: "text", text: text.slice(cursor, match.start) });
    }
    segments.push({
      type: "mention",
      text: match.raw,
      handle: match.handle,
    });
    cursor = match.end;
  }
  if (cursor < text.length) {
    segments.push({ type: "text", text: text.slice(cursor) });
  }
  return segments;
}
