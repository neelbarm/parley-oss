// Ownership: Make (pure) — the composer's six recipes onto the backend's five kinds, which messages a Make reads, and
// the floor-line label for a Host run (from the message's topic).
import type { MakeRecipe, RoomMessage } from "@parley/core";

export type MakeKind = "todo" | "compare" | "memo" | "plan" | "draft";

/** How many recent messages a Make reads. */
export const MAKE_CONTEXT_MESSAGES = 30;
const MAX_INSTRUCTIONS = 2000;

/** Six recipes, five backend kinds: a decision memo and a catch-up are both memos (the catch-up says so). */
export function makeKindFor(recipe: MakeRecipe | null, argument: string): { kind: MakeKind; instructions?: string } {
  const words = argument.trim().slice(0, MAX_INSTRUCTIONS);
  switch (recipe) {
    case "todo_list":
      return { kind: "todo" };
    case "comparison":
      return { kind: "compare" };
    case "plan":
      return { kind: "plan" };
    case "draft_reply":
      return { kind: "draft" };
    case "decision_memo":
      return { kind: "memo" };
    case "catch_up":
      return { kind: "memo", instructions: "A catch-up: what happened, what was decided, and what is still open." };
    case null:
      return words ? { kind: "memo", instructions: words } : { kind: "memo" };
  }
}

/** A message still being written (Host thinking or streaming) is not part of the room yet. */
export function isInFlight(m: Pick<RoomMessage, "status">): boolean {
  return m.status === "thinking" || m.status === "streaming";
}

/** The last few finished messages with words in them. */
export function makeSourceIds(messages: readonly Pick<RoomMessage, "id" | "text" | "status">[]): string[] {
  return messages
    .filter((m) => !isInFlight(m) && m.text.trim().length > 0)
    .slice(-MAKE_CONTEXT_MESSAGES)
    .map((m) => m.id);
}

/** What each backend kind is called in the floor line. */
export const MAKE_KIND_LABEL: Record<MakeKind, string> = { todo: "to-do list", compare: "comparison", memo: "memo", plan: "plan", draft: "draft" };
const KIND_WORDS: Record<string, string> = MAKE_KIND_LABEL;

/** "is making a to-do list…" — the floor line puts the speaker's name in front. */
export function runLabel(topic: string | null | undefined): string | null {
  const t = topic ?? "";
  if (t.startsWith("make:")) return `is making a ${KIND_WORDS[t.slice(5)] ?? "document"}…`;
  if (t.startsWith("compare:")) return "is comparing the answers…";
  if (t === "today") return "is updating Today…";
  return null;
}

/** Host just made a to-do list: "Turn into checklist" under it would offer what it has already done. */
export function madeChecklist(m: { topic?: string | null } | undefined): boolean {
  return m?.topic === "make:todo";
}
