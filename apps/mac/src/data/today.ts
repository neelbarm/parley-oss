// Ownership: Today v0 data rules shared by both backends — which message is the rundown.
import type { RoomMessage } from "@parley/core";

/**
 * The latest rundown in Main: Instinct's newest finished message on the `today` topic, or (until the
 * backend tags rundowns) its newest message that calls itself one. Instinct keeps Today by default.
 */
export function findRundown(messages: readonly RoomMessage[]): RoomMessage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.author !== "instinct" || m.status === "thinking") continue;
    if (m.topic === "today" || /\brundown\b/i.test(m.text)) return m;
  }
  return null;
}
