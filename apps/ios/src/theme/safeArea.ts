// Ownership: Safe-area math the room dock shares with its loading and empty states: the composer dock is 8 px
// of padding over the field plus the home-indicator inset, never less than 32 so a desktop browser still gets the mock's 40.
export const DOCK_TOP_PAD = 8;
export const DOCK_MIN_INSET = 32;

export function dockBottomPad(insetBottom: number): number {
  return DOCK_TOP_PAD + Math.max(insetBottom, DOCK_MIN_INSET);
}
