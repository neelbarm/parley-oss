// Ownership: the Invite list's setup sentence (DESIGN-V4 §9.14). What an agent is doing now lives in `features/presence`:
// the old "Connected through …", "Thinking now" and "Waiting for hello" sentences claimed more than the facts and are gone.
import type { RoomMessage } from "@parley/core";
import type { Participant } from "../../data/types";
import { formatClock } from "../../ui/time";

export function inviteStatusSentence(
  p: Participant | undefined,
  messages: readonly RoomMessage[],
): string {
  if (!p) return "Not set up";
  if (p.kind === "host") return "Built in";
  if (p.mode === "ping" || p.mode === "paste") return "Ping only on your plan";
  // A revoked or never-issued key can't have said hello, whatever the thread still shows.
  if (p.activeTokens <= 0) return "Not set up";
  if (p.lastUsedAt !== null) return `Said hello at ${formatClock(p.lastUsedAt)}`;
  const first = messages.find((m) => m.author === p.handle);
  if (first) return `Said hello at ${formatClock(first.createdAt)}`;
  return "Waiting for hello";
}
