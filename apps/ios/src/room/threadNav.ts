// Ownership: Jumping to a message inside the thread — a quote's tap scrolls to the original and flashes
// its edge to full hue for 600 ms. The room provides `scrollToMessage`; the flash is a tiny external store so only the one
// slip or card that is flashing re-renders, not the whole thread.
import { createContext, useContext, useSyncExternalStore } from "react";

export const FLASH_MS = 600;

type ThreadNav = {
  /** Scrolls the room to the message and returns true; false when it is not in the loaded window (nothing happens then). */
  scrollToMessage: (messageId: string) => boolean;
};

export const ThreadNavContext = createContext<ThreadNav>({ scrollToMessage: () => false });
export const useThreadNav = (): ThreadNav => useContext(ThreadNavContext);

let flashing: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Flashes one message's edge for 600 ms; a newer flash replaces an older one. */
export function flashMessage(messageId: string): void {
  if (timer) clearTimeout(timer);
  flashing = messageId;
  emit();
  timer = setTimeout(() => {
    flashing = null;
    timer = null;
    emit();
  }, FLASH_MS);
}

export function clearFlash(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  flashing = null;
  emit();
}

/** True while this message's edge is at full hue. */
export function useFlash(messageId: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => flashing === messageId,
    () => false,
  );
}
