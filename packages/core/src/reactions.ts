/**
 * Ownership: Reaction glyph set (`packages/core/src/reactions.ts`). Glyph vocabulary only: no emoji, no counts, no storage.
 */

import { DECEPTIVE_CHARS_RE } from "./connections";
import { SCHEMA_V2_LIMITS } from "./constants";
import { COPY } from "./copy";
import { checkInertLine } from "./questions";

export const REACTION_GLYPHS = ["yes", "no", "keep", "unclear", "later", "pass"] as const;
export type ReactionGlyph = (typeof REACTION_GLYPHS)[number];

/** You use five (Keep pins the slip to the room's keepsakes). */
export const OWNER_REACTION_GLYPHS = ["yes", "no", "keep", "unclear", "later"] as const;
/** Agents use four plus Pass; Keep is owner-only. */
export const AGENT_REACTION_GLYPHS = ["yes", "no", "unclear", "later", "pass"] as const;

/** Drawn icon names from the icon set (tick, cross, bookmark, question, clock). Pass has none: it is a sentence. */
export const REACTION_ICON: Readonly<Record<ReactionGlyph, string | null>> = {
  yes: "tick",
  no: "cross",
  keep: "bookmark",
  unclear: "question",
  later: "clock",
  pass: null,
};

export const REACTION_LABELS: Readonly<Record<ReactionGlyph, string>> = {
  yes: COPY.reactions.yes,
  no: COPY.reactions.no,
  keep: COPY.reactions.keep,
  unclear: COPY.reactions.unclear,
  later: COPY.reactions.later,
  pass: COPY.reactions.pass,
};

export function isReactionGlyph(value: unknown): value is ReactionGlyph {
  return typeof value === "string" && (REACTION_GLYPHS as readonly string[]).includes(value);
}

/** Who may set a glyph. Keep is owner-only; Pass is agent-only. */
export function canReact(who: "owner" | "agent", glyph: ReactionGlyph): boolean {
  return (who === "owner" ? OWNER_REACTION_GLYPHS : AGENT_REACTION_GLYPHS).includes(glyph as never);
}

/** Pass draws no capsule; it reads as a sentence in the read line. */
export function isCapsuleGlyph(glyph: ReactionGlyph): boolean {
  return glyph !== "pass";
}

/** Old free-form rows (emoji only) render as Yes; a known glyph passes through. */
export function normalizeReactionGlyph(glyph: unknown): ReactionGlyph {
  return isReactionGlyph(glyph) ? glyph : "yes";
}

/** "Muse passed." (after a list of readers). */
export function passSentence(name: string): string {
  return COPY.reactions.passSentenceTemplate.replace("{name}", name);
}

/** "Muse read this and passed." (Muse is the only reader). */
export function readAndPassedSentence(name: string): string {
  return COPY.reactions.readAndPassedTemplate.replace("{name}", name);
}

/** Emoji an old free-form reaction row may hold, mapped to the nearest glyph. Anything else becomes Yes. */
const LEGACY_EMOJI_GLYPH: Readonly<Record<string, ReactionGlyph>> = {
  "\u{1F44E}": "no", // thumbs down
  "\u274C": "no", // cross mark
  "\u2716\uFE0F": "no",
  "\u2753": "unclear", // question mark
  "\u2754": "unclear",
  "\u{1F914}": "unclear", // thinking face
  "\u23F0": "later", // alarm clock
  "\u23F3": "later", // hourglass
  "\u{1F552}": "later",
  "\u{1F4CC}": "keep", // pushpin
  "\u{1F516}": "keep", // bookmark
  "\u2B50": "keep", // star
};

/** Nearest glyph for a stored emoji (schema v2 migration); default Yes. */
export function glyphForLegacyEmoji(emoji: string): ReactionGlyph {
  if (isReactionGlyph(emoji)) return emoji;
  return LEGACY_EMOJI_GLYPH[emoji.trim()] ?? "yes";
}

/** The five emoji the installed iPhone build offers on a slip. */
const IPHONE_REACTION_EMOJI: readonly string[] = ["\u{1F44D}", "\u2764\uFE0F", "\u{1F602}", "\u2705", "\u{1F440}"];

/**
 * True for an emoji an installed client really sends (the legacy map plus the iPhone five): only
 * those are stored verbatim beside the glyph so the client keeps drawing what it sent. Anything
 * else the owner path accepts is stored as its glyph name.
 */
export function isEchoableOwnerEmoji(emoji: string): boolean {
  const e = emoji.trim();
  return e in LEGACY_EMOJI_GLYPH || IPHONE_REACTION_EMOJI.includes(e);
}

/** At most 2 glyphs per agent per message and 30 per agent per hour. */
export const REACTION_LIMITS = { perAgentPerMessage: 2, perAgentPerHour: 30 } as const;

export type AgentReactionCheck =
  | { ok: true; glyph: ReactionGlyph; note: string | null }
  | { ok: false; code: "GLYPH_OWNER_ONLY" | "INVALID_GLYPH" | "INVALID_NOTE"; error: string };

/** Checks an agent's `react` input: four glyphs plus Pass (Keep is the owner's), an optional one-line note. */
export function checkAgentReaction(glyph: string, note: string | undefined): AgentReactionCheck {
  const g = glyph.trim();
  if (g === "keep") {
    return {
      ok: false,
      code: "GLYPH_OWNER_ONLY",
      error: "keep is the owner's glyph (it pins a slip). Agents react with yes, no, unclear, later or pass.",
    };
  }
  if (!isReactionGlyph(g) || !canReact("agent", g)) {
    return { ok: false, code: "INVALID_GLYPH", error: "glyph must be one of yes, no, unclear, later or pass (no emoji)." };
  }
  const n = (note ?? "").trim();
  if (n.length > SCHEMA_V2_LIMITS.reactionNoteChars) {
    return { ok: false, code: "INVALID_NOTE", error: `note must be at most ${SCHEMA_V2_LIMITS.reactionNoteChars} characters.` };
  }
  if (/[\n\r\t\u2028\u2029]/.test(n) || DECEPTIVE_CHARS_RE.test(n)) {
    return { ok: false, code: "INVALID_NOTE", error: "note must be one line of plain text with no hidden or control characters." };
  }
  const inert = n.length > 0 ? checkInertLine(n) : null;
  if (inert) {
    return { ok: false, code: "INVALID_NOTE", error: `note ${inert}. A note is one short line of plain text: no links, markdown or @.` };
  }
  return { ok: true, glyph: g, note: n.length > 0 ? n : null };
}

/**
 * The glyph an owner `toggleReaction` input stands for, or null when it is outside the closed set.
 * Glyph names from the owner five pass through; an emoji (the installed clients still send them)
 * maps to its nearest glyph (anything unmapped is Yes). Pass and words are refused.
 */
export function resolveOwnerReactionGlyph(input: string): ReactionGlyph | null {
  const value = input.trim();
  if (value.length === 0) return null;
  if (isReactionGlyph(value)) return canReact("owner", value) ? value : null;
  if (/[A-Za-z0-9]/.test(value) || !/\p{Extended_Pictographic}/u.test(value)) return null;
  const glyph = glyphForLegacyEmoji(value);
  return canReact("owner", glyph) ? glyph : null;
}
