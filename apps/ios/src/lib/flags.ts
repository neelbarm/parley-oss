// Ownership: Device-gated feature switches that can only be decided on a real iPhone.
/**
 * Card → viewer transition (moment 6). DESIGN.md keeps Link.AppleZoom only if it opens in < 350 ms on device.
 * Measure with the `[parley] viewer open` log in a dev build; switch to "sheet" (native formSheet spring, no zoom) if slower.
 */
export const CARD_TO_VIEWER: "appleZoom" | "sheet" = "appleZoom";
