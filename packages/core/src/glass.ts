/**
 * Ownership: Typed glass material accessors and recipe helpers over the v5.1 tokens (`packages/core/src/glass.ts`); clients never write the glass recipe by hand.
 */

import { DESIGN_TOKENS, NUMERIC_TOKENS, V51_SHAPE_COLLISIONS } from "./tokens.generated";

export type GlassTheme = "day" | "night";
export type GlassMaterial = "clear" | "regular" | "field" | "thick" | "window";

export type GlassMaterialSpec = {
  readonly material: GlassMaterial;
  /** The tint colour (rgba string). */
  readonly tint: string;
  /** Blur radius in px. */
  readonly blurPx: number;
  /** Reduce Transparency twin (a solid colour); the Mac-chrome material shares regular's. */
  readonly solid: string;
  /** Which drop shadow the material carries: the Mac-chrome material uses the host's own shadow. */
  readonly shadow: "glass" | "glassLift" | "window";
};

const BLUR: Readonly<Record<GlassMaterial, number>> = {
  clear: NUMERIC_TOKENS.glassPx.blurClear,
  regular: NUMERIC_TOKENS.glassPx.blur,
  field: NUMERIC_TOKENS.glassPx.blur,
  thick: NUMERIC_TOKENS.glassPx.blurThick,
  window: NUMERIC_TOKENS.glassPx.blurWindow,
};

const SHADOW: Readonly<Record<GlassMaterial, GlassMaterialSpec["shadow"]>> = {
  clear: "glass",
  regular: "glass",
  field: "glass",
  thick: "glassLift",
  window: "window",
};

/** The five glass materials for a theme, with tint, blur, solid twin and shadow kind. */
export function glassMaterial(material: GlassMaterial, theme: GlassTheme): GlassMaterialSpec {
  const g = DESIGN_TOKENS.color[theme].glass;
  const tint = g[material];
  const solid = {
    clear: g.solidClear,
    regular: g.solid,
    field: g.solidField,
    thick: g.solidThick,
    window: g.solid,
  }[material];
  return { material, tint, blurPx: BLUR[material], solid, shadow: SHADOW[material] };
}

/** All five materials for a theme, keyed by name. */
export function glassMaterials(theme: GlassTheme): Readonly<Record<GlassMaterial, GlassMaterialSpec>> {
  return {
    clear: glassMaterial("clear", theme),
    regular: glassMaterial("regular", theme),
    field: glassMaterial("field", theme),
    thick: glassMaterial("thick", theme),
    window: glassMaterial("window", theme),
  };
}

/** `backdrop-filter` value: `blur(B) saturate(180%) brightness(K)`; K is 100% by day and 72% at night. */
export function glassFilter(material: GlassMaterial, theme: GlassTheme): string {
  const blur = BLUR[material];
  const saturate = DESIGN_TOKENS.glass.saturate;
  const brightness = DESIGN_TOKENS.glass.brightness[theme];
  return `blur(${blur}px) saturate(${saturate}) brightness(${brightness})`;
}

/** The edge `box-shadow`: specular top, thickness, soft depth, 0.5 px hairline, then the drop shadow (`lift` for menus and sheets). */
export function glassEdges(theme: GlassTheme, lift = false): string {
  const c = DESIGN_TOKENS.color[theme];
  const drop = lift ? c.shadow.glassLift : c.shadow.glass;
  return [
    `inset 0 1px 0 ${c.glass.highlight}`,
    `inset 0 -1px 0 ${c.glass.shade}`,
    `inset 0 -10px 14px -12px ${c.glass.depth}`,
    `0 0 0 0.5px ${c.glass.edge}`,
    drop,
  ].join(", ");
}

/** The lit gradient over the tint: `sheen` at the top reaching transparent at `glass.sheenStop` of the height. */
export function glassSheen(theme: GlassTheme): string {
  return `linear-gradient(180deg, ${DESIGN_TOKENS.color[theme].glass.sheen} 0%, transparent ${DESIGN_TOKENS.glass.sheenStop})`;
}

/** The 1 px gradient rim (masked to the padding ring by the client). */
export function glassRimGradient(theme: GlassTheme): string {
  const g = DESIGN_TOKENS.color[theme].glass;
  return `linear-gradient(180deg, ${g.rimTop} 0%, ${g.rimSide} 50%, ${g.rimBottom} 100%)`;
}

/** Ratios and counts that are never pixels. */
export const GLASS_SCALARS = {
  auraDay: NUMERIC_TOKENS.scalars["glass.aura"].day,
  auraNight: NUMERIC_TOKENS.scalars["glass.aura"].night,
  budgetLayers: NUMERIC_TOKENS.scalars["glass.budget"].layers,
  budgetWide: NUMERIC_TOKENS.scalars["glass.budget"].wide,
  pressScale: NUMERIC_TOKENS.scalars["motion.scale"].press,
  pressSmallScale: NUMERIC_TOKENS.scalars["motion.scale"].pressSmall,
  menuFromScale: NUMERIC_TOKENS.scalars["motion.scale"].menuFrom,
} as const;

/** The v5.1 sheet spring (`stiffness 380, damping 36, mass 1`); the legacy `motion.spring.sheet` group is untouched. */
export const SHEET_SPRING_V51 = V51_SHAPE_COLLISIONS["motion.spring.sheet"];
