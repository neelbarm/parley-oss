// Ownership: pure composer helpers — mention/slash trigger detection and insertion (unit-tested).
export type Trigger = { kind: "mention" | "slash"; query: string; start: number } | null;

/** Finds an active `@query` (any position) or `/query` (start of input) right before the caret. */
export function detectTrigger(text: string, caret: number): Trigger {
  const before = text.slice(0, caret);
  const mention = /(^|\s)([@＠])([a-zA-Z0-9_]*)$/.exec(before);
  if (mention) {
    const start = before.length - mention[3]!.length - 1;
    return { kind: "mention", query: mention[3]!.toLowerCase(), start };
  }
  const slash = /^\/([a-z]*)$/.exec(before);
  if (slash) return { kind: "slash", query: slash[1]!, start: 0 };
  return null;
}

/** Replaces the trigger token with `insert` + a trailing space; returns the new text and caret. */
export function applyTrigger(text: string, caret: number, trigger: NonNullable<Trigger>, insert: string): { text: string; caret: number } {
  const after = text.slice(caret).replace(/^\S*/, "");
  const head = text.slice(0, trigger.start) + insert + " ";
  return { text: head + after.replace(/^\s/, ""), caret: head.length };
}

export const SLASH_COMMANDS = [
  { id: "make", label: "/make", hint: "Ask the Maker to make a to-do list, memo or plan" },
  { id: "ask", label: "/ask", hint: "Ask everyone the same question" },
] as const;

/** Maps a slash command to the text placed in the composer. */
export function expandSlash(id: (typeof SLASH_COMMANDS)[number]["id"]): string {
  return id === "ask" ? "@everyone" : "/make";
}

/** Enter sends unless Shift is held or an IME composition is in progress (keyCode 229 on WebKit). */
export function shouldSendOnKey(e: { key: string; shiftKey: boolean; isComposing?: boolean; keyCode?: number; altKey?: boolean }): boolean {
  if (e.key !== "Enter" || e.shiftKey || e.altKey) return false;
  if (e.isComposing || e.keyCode === 229) return false;
  return true;
}

/** Merges a seed into the current draft without losing what the owner typed. */
export function mergeSeed(draft: string, seed: string, mode: "replace" | "append" | "prepend"): string {
  if (mode === "replace" || draft.trim().length === 0) return seed;
  if (mode === "append") return `${draft}${/\s$/.test(draft) ? "" : " "}${seed}`;
  // prepend: a command like "/make " goes in front; nothing changes if the draft already starts with it.
  return draft.startsWith(seed.trim()) ? draft : `${seed}${draft}`;
}
