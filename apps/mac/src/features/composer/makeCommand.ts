// Ownership: "/make …" → maker.make / refreshToday, and agent-Maker drafts placed in the composer for the owner's tap.
import { type MakeKind, type RoomMessage } from "@parley/core";
import { toast } from "sonner";
import { ui, uiActions } from "../../app/uiStore";
import type { MakeOutcome } from "../../data/types";
import { isThinkingMessage } from "../../data/live/hostActivity";

export type MakeCommand = { kind: "today" } | { kind: MakeKind; instructions?: string };

const MAX_INSTRUCTIONS = 2000;
/** How many recent messages a Make reads when no message was picked. */
export const MAKE_CONTEXT_MESSAGES = 30;

const KINDS: Array<[RegExp, MakeKind]> = [
  [/^(a\s+)?(to-?do(\s+list)?|to do(\s+list)?|checklist|tasks?)\b/, "todo"],
  [/^(a\s+)?compar(e|ison)(\s+(the\s+)?answers)?\b/, "compare"],
  [/^(a\s+)?(memo|summary|recap)\b/, "memo"],
  [/^(a\s+)?plan\b/, "plan"],
  [/^(a\s+)?(draft|reply|email)\b/, "draft"],
];

/** Null when the text isn't a /make command. Unknown kinds become a memo with the words as instructions. */
export function parseMakeCommand(text: string): MakeCommand | null {
  const m = /^\/make\b\s*([\s\S]*)$/i.exec(text.trim());
  if (!m) return null;
  const rest = (m[1] ?? "").trim();
  const lower = rest.toLowerCase();
  if (/^(today('|’)?s?(\s+brief)?|brief|rundown)\b/.test(lower)) return { kind: "today" };
  for (const [re, kind] of KINDS) {
    const hit = re.exec(lower);
    if (!hit) continue;
    const instructions = rest.slice(hit[0].length).trim().slice(0, MAX_INSTRUCTIONS);
    return instructions ? { kind, instructions } : { kind };
  }
  return rest ? { kind: "memo", instructions: rest.slice(0, MAX_INSTRUCTIONS) } : { kind: "memo" };
}

/** The picked message (row "Make"), else the last few messages in the room. */
export function makeSourceIds(messages: readonly RoomMessage[], picked: string | null, marks: Readonly<Record<string, { aside?: boolean; sealed?: boolean }>> = {}): string[] {
  // An aside is a note for the owner only: it is never a source for what an agent makes, even when it was picked.
  const open = messages.filter((m) => marks[m.id]?.aside !== true);
  if (picked && open.some((m) => m.id === picked)) return [picked];
  return open
    .filter((m) => !isThinkingMessage(m) && m.text.trim().length > 0)
    .slice(-MAKE_CONTEXT_MESSAGES)
    .map((m) => m.id);
}

/** The room key the composer and drafts use for the room the owner is looking at right now. */
export function roomKeyOf(backend: { getState(): { currentRoomId: string | null } }): string {
  return backend.getState().currentRoomId ?? "main";
}

/**
 * Puts text for the owner to review into the composer of the room it was asked in. Never replaces what the owner already typed
 * (it goes in front of it) and never lands in another room's composer: if the owner has switched rooms, it waits in that room's draft.
 */
export function placeInComposer(text: string, roomKey: string, currentKey: string): void {
  const typed = ui.get().draftsByRoom[roomKey] ?? "";
  if (typed.includes(text)) return; // already placed (a second tap, or Compare asked twice): don't double it
  const merged = typed.trim() ? `${text}\n\n${typed}` : text;
  if (roomKey === currentKey) uiActions.seedComposer(merged);
  else uiActions.setRoomDraft(roomKey, merged);
}

/** Host is already on it (the floor line shows), or the agent Maker's draft goes into the composer — never sent for you. */
export function applyMakeOutcome(outcome: MakeOutcome, roomKey: string, currentKey: string = roomKey): void {
  if (outcome.mode === "host") return;
  placeInComposer(outcome.draftText, roomKey, currentKey);
  uiActions.setAgentDraft({ roomKey, topic: outcome.topic, target: outcome.target });
  toast(
    roomKey === currentKey
      ? `${outcome.displayName} makes this one. Check the message, then send.`
      : `${outcome.displayName} makes this one. The message is waiting in the room you asked from.`,
  );
}
