/**
 * Ownership: Unit tests for the typed glass material accessors and recipe helpers (`packages/core/src/glass.ts`).
 */

import { describe, expect, it } from "vitest";
import {
  DESIGN_TOKENS,
  GLASS_SCALARS,
  SHEET_SPRING_V51,
  glassEdges,
  glassFilter,
  glassMaterial,
  glassMaterials,
  glassRimGradient,
  glassSheen,
} from "../index";

describe("glass materials", () => {
  it("returns the five materials with the spec tints, blurs and solid twins for both themes", () => {
    const day = glassMaterials("day");
    expect(day.clear).toMatchObject({ tint: "rgba(255, 255, 255, 0.46)", blurPx: 16, solid: "#F7F9FA", shadow: "glass" });
    expect(day.regular).toMatchObject({ tint: "rgba(255, 255, 255, 0.62)", blurPx: 24 });
    expect(day.field).toMatchObject({ tint: "rgba(255, 255, 255, 0.72)", blurPx: 24, solid: "#FCFDFD" });
    expect(day.thick).toMatchObject({ blurPx: 30, shadow: "glassLift" });
    expect(day.window).toMatchObject({ blurPx: 40, shadow: "window" });
    const night = glassMaterials("night");
    expect(night.clear.tint).toBe("rgba(42, 56, 74, 0.46)");
    expect(night.regular.tint).toBe("rgba(38, 52, 70, 0.58)");
    expect(night.field.tint).toBe("rgba(30, 42, 58, 0.72)");
    expect(glassMaterial("thick", "night").tint).toBe(DESIGN_TOKENS.color.night.glass.thick);
  });

  it("builds the backdrop filter with brightness 100% by day and 72% at night", () => {
    expect(glassFilter("regular", "day")).toBe("blur(24px) saturate(180%) brightness(100%)");
    expect(glassFilter("clear", "night")).toBe("blur(16px) saturate(180%) brightness(72%)");
    expect(glassFilter("window", "day")).toBe("blur(40px) saturate(180%) brightness(100%)");
  });

  it("builds edges, sheen and rim from tokens (day and night, lift or not)", () => {
    expect(glassEdges("day")).toBe(
      "inset 0 1px 0 rgba(255, 255, 255, 0.95), inset 0 -1px 0 rgba(12, 22, 32, 0.05), inset 0 -10px 14px -12px rgba(12, 22, 32, 0.09), 0 0 0 0.5px rgba(12, 22, 32, 0.15), " +
        DESIGN_TOKENS.color.day.shadow.glass,
    );
    expect(glassEdges("night", true).endsWith(DESIGN_TOKENS.color.night.shadow.glassLift)).toBe(true);
    expect(glassSheen("day")).toBe("linear-gradient(180deg, rgba(255, 255, 255, 0.34) 0%, transparent 46%)");
    expect(glassRimGradient("night")).toBe(
      "linear-gradient(180deg, rgba(255, 255, 255, 0.26) 0%, rgba(255, 255, 255, 0.05) 50%, rgba(255, 255, 255, 0.10) 100%)",
    );
  });

  it("exposes scalars and the v5.1 sheet spring", () => {
    expect(GLASS_SCALARS).toMatchObject({ auraDay: 0.14, auraNight: 0.18, budgetLayers: 8, pressScale: 0.97 });
    expect(SHEET_SPRING_V51).toBe("stiffness 380, damping 36, mass 1");
  });
});
