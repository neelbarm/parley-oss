/**
 * Ownership: Composer behaviour shared by iPhone and Mac — active `@mention` query at the caret,
 * mention candidates, completion, slash commands (`/make`, `/ask`), and send gating (`packages/core/src/composer.ts`).
 */

import {
  PARTICIPANT_DEFAULTS,
  type ParticipantHandle,
  type ParticipantMode,
} from "./constants";
import type { MentionTarget } from "./mentions";

export const COMPOSER_MAX_LINES = 6;

export type ActiveMentionQuery = {
  /** Index of the `@` (or `＠`) character. */
  start: number;
  /** Caret index (exclusive end of the query). */
  end: number;
  /** Lower-cased characters typed after `@`. */
  query: string;
};

export type MentionCandidate = {
  handle: MentionTarget;
  label: string;
  initial: string;
  roleHint: string | null;
  mode: ParticipantMode | null;
  paused: boolean;
};

export type MentionParticipantState = {
  handle: ParticipantHandle;
  mode: ParticipantMode;
  paused: boolean;
};

const MENTION_ORDER: readonly MentionTarget[] = [
  "duet",
  "muse",
  "instinct",
  "dots",
  "host",
  "everyone",
];

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /^[a-zA-Z0-9_]$/.test(ch);
}

/**
 * Returns the `@query` the caret is currently inside, or `null`.
 * The `@` must start the text or follow a non-word character (so `a@b.c` never opens the picker).
 */
export function getActiveMentionQuery(
  text: string,
  caret: number,
): ActiveMentionQuery | null {
  const end = Math.max(0, Math.min(caret, text.length));
  let i = end - 1;
  while (i >= 0) {
    const ch = text[i];
    if (ch === "@" || ch === "＠") {
      if (isWordChar(text[i - 1])) return null;
      const query = text.slice(i + 1, end);
      if (query.length > 20) return null;
      return { start: i, end, query: query.toLowerCase() };
    }
    if (!isWordChar(ch)) return null;
    i -= 1;
  }
  return null;
}

/** Lists mention candidates (agents, Host, `@everyone`) filtered by prefix on handle or display name. */
export function filterMentionCandidates(
  query: string,
  participants?: readonly MentionParticipantState[],
): MentionCandidate[] {
  const q = query.trim().toLowerCase();
  const byHandle = new Map(participants?.map((p) => [p.handle, p]) ?? []);
  const out: MentionCandidate[] = [];
  for (const handle of MENTION_ORDER) {
    if (handle === "everyone") {
      if ("everyone".startsWith(q)) {
        out.push({
          handle,
          label: "everyone",
          initial: "@",
          roleHint: "Ask everyone",
          mode: null,
          paused: false,
        });
      }
      continue;
    }
    const defaults = PARTICIPANT_DEFAULTS[handle];
    const live = byHandle.get(handle);
    const name = defaults.displayName.toLowerCase();
    if (!handle.startsWith(q) && !name.startsWith(q)) continue;
    out.push({
      handle,
      label: defaults.displayName,
      initial: defaults.initial,
      roleHint: handle === "host" ? "Maker" : null,
      mode: live?.mode ?? defaults.mode,
      paused: live?.paused ?? false,
    });
  }
  return out;
}

/** Replaces the active `@query` with `@DisplayName ` and returns the new text and caret. */
export function applyMentionCompletion(
  text: string,
  active: ActiveMentionQuery,
  handle: MentionTarget,
): { text: string; caret: number } {
  const label =
    handle === "everyone" ? "everyone" : PARTICIPANT_DEFAULTS[handle].displayName;
  const insert = `@${label} `;
  const after = text.slice(active.end).replace(/^\s+/, "");
  const next = `${text.slice(0, active.start)}${insert}${after}`;
  return { text: next, caret: active.start + insert.length };
}

export type MakeRecipe =
  | "decision_memo"
  | "todo_list"
  | "catch_up"
  | "draft_reply"
  | "plan"
  | "comparison";

export const MAKE_RECIPE_LABELS: Record<MakeRecipe, string> = {
  decision_memo: "Decision memo",
  todo_list: "To-do list",
  catch_up: "Catch-up",
  draft_reply: "Draft reply",
  plan: "Plan",
  comparison: "Comparison table",
};

const RECIPE_ALIASES: ReadonlyArray<readonly [RegExp, MakeRecipe]> = [
  [/^(decision|memo|decision memo)\b/i, "decision_memo"],
  [/^(todo|to-do|checklist|to do)\b/i, "todo_list"],
  [/^(catch ?up|summary|recap)\b/i, "catch_up"],
  [/^(draft|reply|draft reply)\b/i, "draft_reply"],
  [/^plan\b/i, "plan"],
  [/^(compare|comparison|table)\b/i, "comparison"],
];

export type SlashCommand =
  | { kind: "make"; recipe: MakeRecipe | null; argument: string }
  | { kind: "ask"; argument: string };

/** Parses a leading `/make …` or `/ask …` command; anything else returns `null`. */
export function parseSlashCommand(text: string): SlashCommand | null {
  const trimmed = text.trimStart();
  const match = /^\/(make|ask)(?:\s+([\s\S]*))?$/i.exec(trimmed);
  if (!match) return null;
  const argument = (match[2] ?? "").trim();
  if (match[1]!.toLowerCase() === "ask") {
    return { kind: "ask", argument };
  }
  let recipe: MakeRecipe | null = null;
  for (const [re, value] of RECIPE_ALIASES) {
    if (re.test(argument)) {
      recipe = value;
      break;
    }
  }
  return { kind: "make", recipe, argument };
}

/** Text the owner actually posts for a slash command (Ask everyone becomes an `@everyone` message). */
export function slashCommandToMessageText(cmd: SlashCommand): string {
  if (cmd.kind === "ask") {
    return `@everyone ${cmd.argument}`.trim();
  }
  const label = cmd.recipe ? MAKE_RECIPE_LABELS[cmd.recipe].toLowerCase() : cmd.argument;
  return `/make ${label}`.trim();
}

export type ComposerSendState = {
  canSend: boolean;
  trimmed: string;
  overLimitBy: number;
};

/** Send is allowed for any non-blank text within the 4,000 character cap (offline sends queue). */
export function getComposerSendState(
  text: string,
  maxChars = 4000,
): ComposerSendState {
  const trimmed = text.trim();
  const overLimitBy = Math.max(0, trimmed.length - maxChars);
  return {
    canSend: trimmed.length > 0 && overLimitBy === 0,
    trimmed,
    overLimitBy,
  };
}
