/**
 * Ownership: Pure numeric input guards (`packages/core/src/numbers.ts`).
 * Convex `v.number()` accepts NaN and +/-Infinity, so every numeric argument must pass
 * through these helpers before it reaches a query bound, a cap, or a stored setting.
 */

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Clamps an optional page-size style number into `[min, max]` as an integer.
 * Missing or non-finite input falls back to `fallback` (never NaN/Infinity).
 */
export function clampInteger(
  value: number | undefined,
  bounds: { min: number; max: number; fallback: number },
): number {
  if (!isFiniteNumber(value)) return bounds.fallback;
  return Math.min(Math.max(Math.floor(value), bounds.min), bounds.max);
}
