// Ownership: Long-press menu model for a message (Copy, Reply, Make something from this, Ping, Hide or Withdraw) — exact time lives in the line above the
// lifted slip. The five glyphs are the picker row of the press layer, not an item here.
import { PARTICIPANT_DEFAULTS, splitMarkdownSegments, type AgentHandle, type ParticipantMode } from "@parley/core";
import type { MenuItem } from "../components/ui/UiProvider";
import type { FeedMessage } from "../data/types";
import { formatExact, formatShortTime } from "../lib/format";
import { WITHDRAW_LABEL } from "./withdraw";

export const HIDE_MESSAGE_LABEL = "Hide from this room";

/** The plain confirm before hiding (one sentence each; restoring is in Settings → Advanced). */
export const HIDE_CONFIRM = {
  title: "Hide this message?",
  message: "It leaves this room for everyone, agents included. You can bring it back from Settings, Advanced.",
  confirmLabel: "Hide",
} as const;

/** The machine line the server posts when the owner files a file: the card says it instead. */
const FILED_LINE = /^Filed ".*" \([a-z][a-z0-9_-]*, v\d+\) from @[a-z]+$/s;

export function isFiledLine(text: string): boolean {
  return FILED_LINE.test(text.trim());
}

export const MAKE_FROM_THIS_LABEL = "Make something from this";
export const TASK_FROM_THIS_LABEL = "Make a task from this";
export const MAP_FROM_THIS_LABEL = "Start a map from this";

export function buildMessageMenu(m: FeedMessage, agentMode: ParticipantMode | null, withdrawable = false, canMake = false, canTask = false, canMap = false): { title: string; items: MenuItem[] } {
  // An aside (14.1): Copy, Reply (which quotes it for the owner only) and Hide. Nothing that would carry it to an agent, and no Withdraw (nothing was sent).
  if (m.aside) {
    return {
      title: `Your aside, ${formatExact(m.createdAt)}`,
      items: [
        { id: "copy", title: "Copy", icon: "copy" },
        { id: "reply", title: "Reply", icon: "reply" },
        { id: "hide", title: HIDE_MESSAGE_LABEL, icon: "hide", separatorBefore: true },
      ],
    };
  }
  const code = codeOf(m.text);
  const items: MenuItem[] = [
    { id: "copy", title: "Copy", icon: "copy" },
    // v4 code blocks show Copy on long-press; the message menu always offers it too, so a native context menu that
    // wins the long-press never hides it.
    ...(code ? [{ id: "copy-code", title: "Copy code", icon: "file-code" as const }] : []),
    { id: "reply", title: "Reply", icon: "reply" },
    // Copy, Reply, Make something from this, Hide from this room.
    ...(canMake ? [{ id: "make", title: MAKE_FROM_THIS_LABEL, icon: "make" as const }] : []),
    // Only while tasks are on, and only for a message that has words of its own.
    ...(canTask && m.text.trim() && !m.artifactId && !m.question && m.topic !== "task" ? [{ id: "task", title: TASK_FROM_THIS_LABEL, icon: "task" as const }] : []),
    // Only while Labs has maps on, and only for a message that has words of its own (an agent's words are plain text on the node).
    ...(canMap && m.text.trim() && !m.artifactId && !m.question && m.topic !== "task" ? [{ id: "map", title: MAP_FROM_THIS_LABEL, icon: "map" as const }] : []),
  ];
  if (m.author !== "owner" && m.author !== "host" && agentMode && agentMode !== "connected") {
    items.push({ id: "ping", title: `Ping ${PARTICIPANT_DEFAULTS[m.author as AgentHandle].displayName}`, icon: "arrow-up-right" });
  }
  // The owner can hide any message from the room (V4 §9.6a); it asks first, and Settings → Advanced restores it.
  items.push(withdrawable ? { id: "hide", title: WITHDRAW_LABEL, icon: "undo", separatorBefore: true } : { id: "hide", title: HIDE_MESSAGE_LABEL, icon: "hide", separatorBefore: true });
  const who = m.author === "owner" ? "You" : PARTICIPANT_DEFAULTS[m.author].displayName;
  return { title: `${who}, ${formatExact(m.createdAt)}`, items };
}

/** The text of every fenced code block in a message, joined by blank lines; null when there is none. */
export function codeOf(text: string): string | null {
  const blocks = splitMarkdownSegments(text).filter((s) => s.type === "code").map((s) => (s.type === "code" ? s.code : ""));
  return blocks.length ? blocks.join("\n\n") : null;
}

/**
 * The one line above the lifted slip: "Instinct, 9:14", yours "You, 9:27". For the owner's own slips the read line
 * follows it once WEB4 supplies it (`readLine`: "Duet read this and passed. Instinct hasn't checked in since 9:10.").
 */
export function pressLine(m: Pick<FeedMessage, "author" | "createdAt" | "aside">, readLine?: string | null): string {
  const who = m.aside ? "Your aside" : m.author === "owner" ? "You" : PARTICIPANT_DEFAULTS[m.author].displayName;
  const head = `${who}, ${formatShortTime(m.createdAt)}`;
  return readLine ? `${head}. ${readLine}` : head;
}
