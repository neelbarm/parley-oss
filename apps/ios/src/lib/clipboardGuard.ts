// Ownership: Clears the clipboard a couple of minutes after a setup copy, if it still holds exactly that setup text.
import { SETUP_CLIPBOARD_TTL_MS } from "@parley/core";
import * as Clipboard from "expo-clipboard";
import { AppState } from "react-native";

type Pending = { text: string; expiresAt: number; timer: ReturnType<typeof setTimeout>; unsubscribe: () => void };
let pending: Pending | null = null;

async function clearIfStillHeld(p: Pending): Promise<void> {
  if (pending !== p) return;
  cancelClipboardGuard();
  try {
    // hasString does not trigger the iOS paste prompt; only read the contents when there is something to compare.
    if (!(await Clipboard.hasStringAsync())) return;
    if ((await Clipboard.getStringAsync()) === p.text) await Clipboard.setStringAsync("");
  } catch {
    // Best effort: the clipboard may be unavailable while the app is not in the foreground.
  }
}

export function cancelClipboardGuard(): void {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending.unsubscribe();
  pending = null;
}

/** Arms (or re-arms) the guard for `text`. JS timers pause while suspended, so a return to the foreground also checks the deadline. */
export function guardClipboard(text: string, ttlMs: number = SETUP_CLIPBOARD_TTL_MS, nowTs: number = Date.now()): void {
  cancelClipboardGuard();
  const p: Pending = {
    text,
    expiresAt: nowTs + ttlMs,
    timer: setTimeout(() => void clearIfStillHeld(p), ttlMs),
    unsubscribe: () => undefined,
  };
  const sub = AppState.addEventListener("change", (s) => {
    if (s === "active" && Date.now() >= p.expiresAt) void clearIfStillHeld(p);
  });
  p.unsubscribe = () => sub.remove();
  pending = p;
}
