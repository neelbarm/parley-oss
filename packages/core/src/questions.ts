/**
 * Ownership: Question cards (`packages/core/src/questions.ts`).
 * Input shape for `ask_owner`, plain-text checks for the question and its options, the plain
 * message text a card degrades to, the answer text, and effective expiry. No storage.
 */

import { z } from "zod";
import { DECEPTIVE_CHARS_RE } from "./connections";
import { MAX_IDEMPOTENCY_KEY_CHARS, SCHEMA_V2_LIMITS, type QuestionStatus } from "./constants";
import { roomSlugSchema } from "./schemas";

export const QUESTION_LIMITS = {
  ttlMs: 72 * 60 * 60 * 1000,
  openPerAgentPerRoom: 1,
  openPerAgent: 3,
  textChars: SCHEMA_V2_LIMITS.questionTextChars,
  optionsMin: SCHEMA_V2_LIMITS.questionOptionsMin,
  optionsMax: SCHEMA_V2_LIMITS.questionOptionsMax,
  optionChars: SCHEMA_V2_LIMITS.questionOptionChars,
  answerTextChars: 1000,
} as const;

/**
 * Shape only. Content rules (length, links, markdown, hidden characters) are checked by
 * `checkQuestionContent` so the refusal can say exactly what is wrong.
 */
export const askOwnerInputSchema = z
  .object({
    room: roomSlugSchema.optional(),
    question: z.string().max(4000),
    options: z.array(z.string().max(400)).max(10),
    allow_text: z.boolean().optional(),
    idempotency_key: z.string().trim().min(1).max(MAX_IDEMPOTENCY_KEY_CHARS),
  })
  .strict();
export type AskOwnerInput = z.infer<typeof askOwnerInputSchema>;

const LINK_RES: readonly RegExp[] = [
  /[a-z][a-z0-9+.-]*:\/\//i,
  /\bwww\./i,
  /\b(?:mailto|tel|sms|javascript|data|file|vbscript):/i,
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|ai|dev|app|co|me|ly|gg|xyz|info|biz|us|uk|ca|de|fr|so|sh|to|tv|link|site|online|page|test|local|ru|cn|jp|br|in|au|nl|es|it|ch|se|no|fi|pl|cz|kr|mx|ar|za|nz|ie|be|at|dk|pt|gr|tr|ua|il|sg|hk|tw|id|vn|th|my|ph|eu|top|club|shop|store|tech|cloud|live|life|world|today|news|email|pro|name|mobi|asia|art|fun|icu|vip|one|zip|mov|xxx|cc|ws|su|by|kz|ir|pk|ng|ke|eg|sa|ae)\b/i,
];

const MARKDOWN_CHARS_RE = /[`*_#~|<>[\]\\]/;
const LIST_MARKER_RE = /^\s*(?:[-+]|\d+[.)])\s/;
const AT_SIGN_RE = /[@\uff20\ufe6b]/;
/** Characters that draw nothing: spaces, controls, and the blank-looking letters (Braille blank, Hangul fillers). */
const INVISIBLE_RE = /[\p{Z}\p{C}\u2800\u3164\u115F\u1160\uFFA0]/gu;
/** Lookalike letters folded to Latin for the duplicate check (Cyrillic and Greek that read as a Latin letter). */
const CONFUSABLES: Readonly<Record<string, string>> = {
  "\u0430": "a", "\u0435": "e", "\u043E": "o", "\u0440": "p", "\u0441": "c", "\u0443": "y", "\u0445": "x",
  "\u0456": "i", "\u0458": "j", "\u0455": "s", "\u04CF": "l", "\u0501": "d", "\u051B": "q", "\u0475": "v",
  "\u03BF": "o", "\u03B1": "a", "\u03BD": "v", "\u03C1": "p", "\u03B9": "i", "\u03BA": "k", "\u0261": "g",
};

/** Dots written as other characters (ideographic and fullwidth full stops) count as dots in the link check. */
function foldDots(text: string): string {
  return text.replace(/[\u3002\uff0e\uff61\u2024]/g, ".");
}

function hasLink(text: string): boolean {
  const t = foldDots(text.normalize("NFKC"));
  return LINK_RES.some((re) => re.test(t));
}

/** The key two options are compared on: NFKC, no combining marks, lookalikes folded, lower case. */
function optionKey(option: string): string {
  const folded = option.normalize("NFKD").replace(/\p{M}/gu, "").normalize("NFKC").toLowerCase();
  let out = "";
  for (const ch of folded) out += CONFUSABLES[ch] ?? ch;
  return out.replace(/\s+/g, " ");
}

/**
 * Reason one line of agent text (an option or a reaction note) is refused, or null: one line, no
 * hidden or blank characters, no stacked combining marks, no @, link or markdown. Clients still render it inert.
 */
export function checkInertLine(text: string): string | null {
  if (/[\n\r\t\u2028\u2029]/.test(text)) return "must be one line (no line breaks or tabs)";
  if (DECEPTIVE_CHARS_RE.test(text)) return "contains hidden or control characters";
  if (text.replace(INVISIBLE_RE, "").length === 0) return "must not be blank";
  if (/\p{M}{2,}/u.test(text)) return "cannot stack combining marks";
  if (AT_SIGN_RE.test(text)) return "cannot contain @ (no mentions or addresses)";
  if (hasLink(text)) return "cannot contain a link";
  if (MARKDOWN_CHARS_RE.test(text) || LIST_MARKER_RE.test(text)) {
    return "must be plain text (no markdown: ` * _ # ~ | < > [ ] \\ or list markers)";
  }
  return null;
}

/** Reason an option is refused, or null. Options are one short line of plain text, and never contain "/" (the card's plain-text line joins options with " / "). */
export function checkQuestionOption(option: string): string | null {
  const inert = checkInertLine(option);
  if (inert) return inert;
  if (option.includes("/") || option.includes("\uff0f") || option.includes("\u2215")) {
    return 'cannot contain "/" (it separates the options in the plain-text card)';
  }
  return null;
}

/** Reason the whole question is refused, or null. `question` and options are compared trimmed. */
export function checkQuestionContent(question: string, options: readonly string[]): string | null {
  const q = question.trim();
  if (q.length === 0) return "question must not be empty";
  if (q.length > QUESTION_LIMITS.textChars) return `question must be at most ${QUESTION_LIMITS.textChars} characters`;
  if (DECEPTIVE_CHARS_RE.test(q)) return "question contains hidden or control characters";
  // The plain-text card ends with an "Options:" line; a question carrying its own would forge it.
  if (/(?:^|[\r\n])[ \t]*options[ \t]*:/i.test(q.normalize("NFKC"))) return 'question cannot contain a line starting "Options:"';
  if (options.length < QUESTION_LIMITS.optionsMin || options.length > QUESTION_LIMITS.optionsMax) {
    return `give 2 to 4 options (got ${options.length})`;
  }
  const seen = new Set<string>();
  for (let i = 0; i < options.length; i += 1) {
    const o = options[i]!.trim();
    const label = `Option ${i + 1}`;
    if (o.length === 0) return `${label} must not be empty`;
    if (o.length > QUESTION_LIMITS.optionChars) return `${label} must be at most ${QUESTION_LIMITS.optionChars} characters`;
    const reason = checkQuestionOption(o);
    if (reason) return `${label} ${reason}`;
    const key = optionKey(o);
    if (seen.has(key)) return `${label} repeats an earlier option (each option may appear only once, not twice)`;
    seen.add(key);
  }
  return null;
}

/** The plain message a question card degrades to (old clients, other agents' reads). */
export function formatQuestionCardText(question: string, options: readonly string[], allowText: boolean): string {
  const line = `Options: ${options.join(" / ")}`;
  return `${question}\n\n${line}${allowText ? " (or reply in your own words)" : ""}`;
}

/** The owner's answer slip: the chosen option, the owner's own words, or both. */
export function formatQuestionAnswerText(option: string | null, text: string | null): string {
  if (option !== null && text !== null) return `${option}. ${text}`;
  return option ?? text ?? "";
}

/** An open question at or past `expiresAt` reads as expired, before any cron flips the row. */
export function effectiveQuestionStatus(q: { status: QuestionStatus; expiresAt: number }, now: number): QuestionStatus {
  return q.status === "open" && now >= q.expiresAt ? "expired" : q.status;
}
