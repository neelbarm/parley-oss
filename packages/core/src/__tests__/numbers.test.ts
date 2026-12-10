/**
 * Ownership: Unit tests for numeric input guards (`packages/core/src/__tests__/numbers.test.ts`).
 */

import { describe, expect, it } from "vitest";
import { clampInteger, isFiniteNumber } from "../numbers";

describe("numeric guards", () => {
  it("rejects NaN, Infinity and non-numbers", () => {
    expect(isFiniteNumber(0)).toBe(true);
    expect(isFiniteNumber(-3.5)).toBe(true);
    expect(isFiniteNumber(Number.NaN)).toBe(false);
    expect(isFiniteNumber(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isFiniteNumber(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(isFiniteNumber("5")).toBe(false);
    expect(isFiniteNumber(undefined)).toBe(false);
  });

  it("clamps to integer bounds and falls back for non-finite input", () => {
    const b = { min: 1, max: 100, fallback: 50 };
    expect(clampInteger(undefined, b)).toBe(50);
    expect(clampInteger(Number.NaN, b)).toBe(50);
    expect(clampInteger(Number.POSITIVE_INFINITY, b)).toBe(50);
    expect(clampInteger(Number.NEGATIVE_INFINITY, b)).toBe(50);
    expect(clampInteger(0, b)).toBe(1);
    expect(clampInteger(-9, b)).toBe(1);
    expect(clampInteger(7.9, b)).toBe(7);
    expect(clampInteger(1e9, b)).toBe(100);
  });
});
