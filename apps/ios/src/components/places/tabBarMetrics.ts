// Ownership: The tab bar's measurements, shared by the bar and by every page that clears it. The bar is flat:
// 9 px above the icons, a 22 px icon, 3 px, a 12 px `tab` label, then 2 px plus the home-indicator inset (never less than 32).
export const TAB_BAR_TOP = 9;
export const TAB_BAR_CONTENT = 9 + 22 + 3 + 12;
export const TAB_BAR_BOTTOM_MIN = 32;

/** Bottom padding under the labels: the safe-area inset (a desktop browser keeps 32) plus 2. */
export function tabBarBottom(insetBottom: number): number {
  return Math.max(insetBottom, TAB_BAR_BOTTOM_MIN) + 2;
}

/** The whole bar's height. */
export function tabBarHeight(insetBottom: number): number {
  return TAB_BAR_CONTENT + tabBarBottom(insetBottom);
}

/** What a scrolling page keeps clear at the bottom so its last row clears the bar. */
export function tabBarReserve(insetBottom: number, extra = 0): number {
  return tabBarHeight(insetBottom) + 16 + extra;
}

/** The place cross-fade is instant in v6 (3.8: tab switch is instant); a Reduce Motion fade is kept for the navigator's contract. */
export const TAB_SWITCH_MS = 0;
export const TAB_SWITCH_REDUCED_MS = 120;
