// Ownership: When the owner's slip can still be withdrawn: nobody has read it. A cursor at or past it is a read,
// and so is any reaction (a reaction counts as a read, 12.3). Withdraw is the existing Hide; once anyone has read it, the
// row reads "Hide from this room" instead.
import { hasReadMessage, type ReadCursorEntry } from "@parley/core";
import type { FeedMessage } from "../data/types";
import { nobodyHasReacted } from "./reactions";

export function canWithdraw(message: Pick<FeedMessage, "author" | "seq" | "glyphs" | "aside">, cursors: readonly ReadCursorEntry[]): boolean {
  if (message.author !== "owner") return false;
  // An aside was never sent to anyone, so there is nothing to withdraw (it can only be hidden).
  if (message.aside) return false;
  const anyRead = cursors.some((c) => c.participant !== "owner" && c.participant !== "host" && hasReadMessage(c.lastSeq, message.seq));
  return !anyRead && nobodyHasReacted(message);
}

/** The plain confirm before withdrawing; it is the same removal as Hide, restored from Settings -> Advanced. */
export const WITHDRAW_CONFIRM = {
  title: "Withdraw this message?",
  message: "Nobody has read it yet. It leaves this room for everyone. You can bring it back from Settings, Advanced.",
  confirmLabel: "Withdraw",
} as const;

export const WITHDRAW_LABEL = "Withdraw";
