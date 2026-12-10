// Ownership: lets a message group ask the thread to move focus past the rows the virtual list has rendered (↑/↓ at the edge).
import type { RoomMessage } from "@parley/core";
import { createContext, useContext, useLayoutEffect } from "react";

export type ThreadNav = {
  focusBeyond: (fromRowKey: string, delta: 1 | -1) => void;
  /** Scrolls the list to the message (a quote's original) and flashes its edge. False when it is not in the loaded window. */
  scrollToMessage: (messageId: string, opts?: { focus?: boolean }) => boolean;
  /** Asks to hide a message from this room, through the thread's one confirm (the hover bar's Hide and the menu share it). */
  requestHide: (message: RoomMessage, opts?: { beforeHide?: () => void | Promise<void> }) => void;
};

export const ThreadNavContext = createContext<ThreadNav | null>(null);

export type RowOverlaySetter = (key: string, open: boolean) => void;

export const RowOverlayContext = createContext<RowOverlaySetter | null>(null);

/** Registers an overlay (reaction picker, note popover, pass note) with its enclosing row host so containment lifts only there. */
export function useOverlay(key: string, active: boolean): void {
  const setOverlay = useContext(RowOverlayContext);
  useLayoutEffect(() => {
    if (!setOverlay || !active) return undefined;
    setOverlay(key, true);
    return () => setOverlay(key, false);
  }, [setOverlay, key, active]);
}
