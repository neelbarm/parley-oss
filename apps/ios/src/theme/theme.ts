// Ownership: The iPhone and web theme for design v7 "Graphite+": the dark and light palettes, the sixteen
// type roles, radius, space and size from `./v7`; motion, easing and icon sizes still come from `V6` in `@parley/core`. Only how a token
// becomes a React Native style lives here. An agent's colour is confined to its avatar tile, a presence dot or a 2 px line.
import { V6, iconStroke, type ParticipantHandle } from "@parley/core";
import { Platform, type TextStyle } from "react-native";
import { fontFamily } from "./fonts";
import { V7_RADIUS, V7_SIZE, V7_SPACE, V7_TYPE, v7AgentColor, v7Colors, type V7TypeRole } from "./v7";

export type ThemeMode = "dark" | "light";
export type HueKey = "muse" | "instinct" | "duet" | "dots" | "host" | "claude" | "codex" | "gemini" | "copilot";

export type Palette = {
  ground: string;
  /** Behind everything: the web page outside the phone column. */
  window: string;
  /** Your own message (the only filled message). */
  own: string;
  line3: string;
  accent: string;
  accentTint: string;
  accentLine: string;
  dangerTint: string;
  warningTint: string;
  successTint: string;
  /** The reader hero's top and bottom stops. */
  hero: readonly [string, string];
  s1: string;
  s2: string;
  s3: string;
  overlay: string;
  hairline: string;
  line2: string;
  focus: string;
  ink1: string;
  inkBody: string;
  ink2: string;
  ink3: string;
  ink4: string;
  primary: string;
  primaryHover: string;
  primaryPressed: string;
  onPrimary: string;
  hover: string;
  pressed: string;
  selected: string;
  selection: string;
  danger: string;
  warning: string;
  success: string;
  bar: string;
  barSolid: string;
  scrim: string;
  media: string;
  agent: Record<HueKey, string>;
  code: { ink: string; dim: string; comment: string; addedFill: string; removedInk: string };
  thumb: { ground: string; ink: string; dim: string; faint: string; line: string; deep: string };
  /** `elevation.card` (level 1), `overlay` (level 2) and `sheet` (level 3) as CSS box-shadow strings (web). */
  elev: { card: string; overlay: string; sheet: string };
};

export type Theme = {
  mode: ThemeMode;
  isDark: boolean;
  c: Palette;
  highContrast: boolean;
};

/** Doubles the alpha of an `rgba(r, g, b, a)` colour (capped at 1); anything else comes back unchanged. */
export function doubleAlpha(color: string): string {
  const m = /^rgba\((\s*[\d.]+\s*),(\s*[\d.]+\s*),(\s*[\d.]+\s*),\s*([\d.]+)\s*\)$/.exec(color);
  return m ? `rgba(${m[1]!.trim()}, ${m[2]!.trim()}, ${m[3]!.trim()}, ${Math.min(1, Number(m[4]) * 2)})` : color;
}

function palette(mode: ThemeMode): Palette {
  const v = v7Colors(mode);
  return {
    ground: v.ground,
    window: v.window,
    own: v.own,
    line3: v.line3,
    accent: v.accent,
    accentTint: v.accentTint,
    accentLine: v.accentLine,
    dangerTint: v.dangerTint,
    warningTint: v.warningTint,
    successTint: v.successTint,
    hero: v.hero,
    s1: v.s1,
    s2: v.s2,
    s3: v.s3,
    overlay: v.overlay,
    hairline: v.hairline,
    line2: v.line2,
    focus: v.focus,
    ink1: v.ink1,
    inkBody: v.inkBody,
    ink2: v.ink2,
    ink3: v.ink3,
    ink4: v.ink4,
    primary: v.primary,
    primaryHover: v.primaryHover,
    primaryPressed: v.primaryPressed,
    onPrimary: v.onPrimary,
    hover: v.hover,
    pressed: v.pressed,
    selected: v.selected,
    selection: v.selection,
    danger: v.danger,
    warning: v.warning,
    success: v.success,
    bar: v.bar,
    barSolid: v.barSolid,
    scrim: v.scrim,
    media: v.media,
    agent: { ...v.agent },
    code: { ...v.code },
    thumb: { ...v.thumb },
    elev: { ...v.elev },
  };
}

/**
 * `highContrast` is the system's Increase Contrast (3.3): `line.hairline` becomes `line.strong` and `line.strong` becomes ink 3.
 */
export function buildTheme(mode: ThemeMode, highContrast = false): Theme {
  const base = palette(mode);
  const c = highContrast ? { ...base, hairline: base.line2, line2: base.ink3 } : base;
  return { mode, isDark: mode === "dark", c, highContrast };
}

export const THEMES: Record<ThemeMode, Theme> = { dark: buildTheme("dark"), light: buildTheme("light") };
export const THEMES_HIGH_CONTRAST: Record<ThemeMode, Theme> = { dark: buildTheme("dark", true), light: buildTheme("light", true) };

/** The agent's one colour (its avatar tile, a presence dot or a 2 px line). You have none: ink 1. Unknown handles get Host's. */
export function hueFor(t: Theme, handle: ParticipantHandle | string): string {
  if (handle === "owner") return t.c.ink1;
  return v7AgentColor(t.mode, handle);
}

// ---------------------------------------------------------------- type

/** Chrome text (tab labels, badges, captions in bars) does not scale with Dynamic Type; prose scales up to 1.3x (3.1). */
export const CHROME_MAX_SCALE = 1;
export const PROSE_MAX_SCALE = 1.3;

export type TypeName = V7TypeRole;

const TABULAR_ROLES: ReadonlySet<TypeName> = new Set<TypeName>(["micro", "tab"]);

function styleOf(role: TypeName, weight?: number): TextStyle {
  const s = V7_TYPE[role];
  return {
    fontFamily: fontFamily(s.face, weight ?? s.fontWeight),
    fontSize: s.fontSize,
    lineHeight: s.lineHeight,
    letterSpacing: s.letterSpacing,
    ...(TABULAR_ROLES.has(role) ? { fontVariant: ["tabular-nums" as const] } : null),
  };
}

export const type = Object.fromEntries((Object.keys(V7_TYPE) as TypeName[]).map((k) => [k, styleOf(k)])) as Record<TypeName, TextStyle>;

/** Same role at another weight (600 for a mention or a bold run, 500 for a table's first column). */
export function weighted(name: TypeName, weight: number): TextStyle {
  return { fontFamily: fontFamily(V7_TYPE[name].face, weight) };
}

export const tabular: TextStyle = { fontVariant: ["tabular-nums"] };

/** The web build wraps prose with `text-wrap: pretty` (3.1); native ignores it. */
export const prettyWrap: TextStyle = (Platform.OS === "web" ? { textWrap: "pretty" } : {}) as TextStyle;
export const balanceWrap: TextStyle = (Platform.OS === "web" ? { textWrap: "balance" } : {}) as TextStyle;

// ---------------------------------------------------------------- shape, space, size

export const radius = {
  key: V7_RADIUS.key,
  chip: V7_RADIUS.chip,
  small: V7_RADIUS.small,
  button: V7_RADIUS.button,
  card: V7_RADIUS.card,
  sheet: V7_RADIUS.sheet,
  /** Your own message (V7 fix 3). */
  bubble: V7_RADIUS.own,
  composer: V7_RADIUS.composer,
  full: V7_RADIUS.full,
} as const;

export const space = { ...V7_SPACE } as const;

export const size = { ...V7_SIZE } as const;

/** Icon sizes by use (3.7): the rendered stroke comes from `iconStrokeFor`. */
export const iconSize = { inline: V6.icon.size.inline, card: V6.icon.size.card, control: V6.icon.size.control, nav: V6.icon.size.nav, tab: V6.icon.size.tab, back: V6.icon.size.back } as const;

/** Rendered stroke in px for an icon drawn at `sizePx` (nearest listed size at or below). */
export function iconStrokeFor(sizePx: number): number {
  return iconStroke(sizePx);
}

// ---------------------------------------------------------------- motion

export const durations = {
  instant: V6.motion.duration.instant,
  fast: V6.motion.duration.fast,
  base: V6.motion.duration.base,
  slow: V6.motion.duration.slow,
  pulse: V6.motion.duration.pulse,
  reduce: V6.motion.reduce.duration,
} as const;

/** Parses `cubic-bezier(a, b, c, d)` into the four numbers Reanimated's `Easing.bezier` takes. */
function bezier(css: string): readonly [number, number, number, number] {
  const n = /cubic-bezier\(([^)]+)\)/.exec(css)![1]!.split(",").map(Number);
  return [n[0]!, n[1]!, n[2]!, n[3]!];
}

export const easing = { out: bezier(V6.motion.easing.out), inOut: bezier(V6.motion.easing.inOut) } as const;

export const springs = {
  sheet: { stiffness: V6.motion.spring.sheet.stiffness, damping: V6.motion.spring.sheet.damping, mass: V6.motion.spring.sheet.mass },
  press: { stiffness: V6.motion.spring.press.stiffness, damping: V6.motion.spring.press.damping, mass: V6.motion.spring.press.mass },
} as const;

export const scale = { press: V6.motion.scale.press, pressSmall: V6.motion.scale.pressSmall, menuFrom: V6.motion.scale.menuFrom } as const;
export const distance = { rise: V6.motion.distance.rise, menu: V6.motion.distance.menu, toast: V6.motion.distance.toast } as const;
