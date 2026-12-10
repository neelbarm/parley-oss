// Ownership: derives the floor line and streaming map from Host message status (thinking → streaming → done | resting).
import type { RoomMessage } from "@parley/core";
import type { ThinkingRow } from "../types";

/** A `thinking` row has no text yet: it shows as the floor line, not as a message. */
export function isThinkingMessage(m: Pick<RoomMessage, "status">): boolean {
  return m.status === "thinking";
}

export function deriveHostActivity(messages: readonly RoomMessage[]): { thinking: ThinkingRow[]; streaming: Record<string, string> } {
  const thinking: ThinkingRow[] = [];
  const streaming: Record<string, string> = {};
  for (const m of messages) {
    if (m.status === "thinking") thinking.push({ id: m.id, handle: m.author, startedAt: m.createdAt });
    else if (m.status === "streaming") streaming[m.id] = m.text;
  }
  return { thinking, streaming };
}

/** Host is still working on the comparison for this ask (thinking or streaming), so a second Compare would spend the budget twice. */
export function compareInFlight(messages: readonly Pick<RoomMessage, "topic" | "status">[], askId: string): boolean {
  const topic = `compare:${askId}`;
  return messages.some((m) => m.topic === topic && (m.status === "thinking" || m.status === "streaming"));
}
