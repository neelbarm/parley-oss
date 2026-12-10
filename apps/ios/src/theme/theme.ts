// Ownership: The iPhone and web theme for design v6 "Command": the dark and light palettes, the sixteen type
// roles, radius, space, size and motion. Every value comes from `V6` in `@parley/core` (design/tokens-v6.json); nothing is
// restated here except how a token becomes a React Native style. One agent colour per agent, shown only as a dot or a 2 px line.
import { V6, iconStroke, v6AgentColor, v6Colors, v6Type, type V6TypeRole, type ParticipantHandle } from "@parley/core";
import { Platform, type TextStyle } from "react-native";
import { fontFamily } from "./fonts";

export type ThemeMode = "dark" | "light";
export type HueKey = "muse" | "instinct" | "duet" | "dots" | "host" | "claude" | "codex" | "gemini" | "copilot";

export type Palette = {
  ground: string;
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
  const v = v6Colors(mode);
  return {
    ground: v.ground,
    s1: v.surface["1"],
    s2: v.surface["2"],
    s3: v.surface["3"],
    overlay: v.surface.overlay,
    hairline: v.line.hairline,
    line2: v.line.strong,
    focus: v.line.focus,
    ink1: v.ink["1"],
    inkBody: v.ink.body,
    ink2: v.ink["2"],
    ink3: v.ink["3"],
    ink4: v.ink["4"],
    primary: v.primary.fill,
    primaryHover: v.primary.hover,
    primaryPressed: v.primary.pressed,
    onPrimary: v.ink.onPrimary,
    hover: v.state.hover,
    pressed: v.state.pressed,
    selected: v.state.selected,
    selection: v.state.selection,
    danger: v.status.danger,
    warning: v.status.warning,
    success: v.status.success,
    bar: v.chrome.bar,
    barSolid: v.chrome.barSolid,
    scrim: v.chrome.scrim,
    media: v.chrome.media,
    agent: { ...v.agent },
    code: { ...v.code },
    thumb: { ...v.thumb },
    elev: { card: v.elevation.card, overlay: v.elevation.overlay, sheet: v.elevation.sheet },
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

/** The agent's one colour (a dot or a 2 px line, never text or a fill). You have none: ink 1. Unknown handles get Host's. */
export function hueFor(t: Theme, handle: ParticipantHandle | string): string {
  if (handle === "owner") return t.c.ink1;
  return v6AgentColor(t.mode, handle);
}

// ---------------------------------------------------------------- type

/** Chrome text (tab labels, badges, captions in bars) does not scale with Dynamic Type; prose scales up to 1.3x (3.1). */
export const CHROME_MAX_SCALE = 1;
export const PROSE_MAX_SCALE = 1.3;

export type TypeName = V6TypeRole;

const TABULAR_ROLES: ReadonlySet<TypeName> = new Set<TypeName>(["micro", "tab"]);

function styleOf(role: TypeName, weight?: number): TextStyle {
  const s = v6Type(role, "iphone");
  return {
    fontFamily: fontFamily(s.face, weight ?? s.fontWeight),
    fontSize: s.fontSize,
    lineHeight: s.lineHeight,
    letterSpacing: s.letterSpacing,
    ...(TABULAR_ROLES.has(role) ? { fontVariant: ["tabular-nums" as const] } : null),
  };
}

export const type = Object.fromEntries((Object.keys(V6.type) as TypeName[]).map((k) => [k, styleOf(k)])) as Record<TypeName, TextStyle>;

/** Same role at another weight (600 for a mention or a bold run, 500 for a table's first column). */
export function weighted(name: TypeName, weight: number): TextStyle {
  return { fontFamily: fontFamily(v6Type(name, "iphone").face, weight) };
}

export const tabular: TextStyle = { fontVariant: ["tabular-nums"] };

/** The web build wraps prose with `text-wrap: pretty` (3.1); native ignores it. */
export const prettyWrap: TextStyle = (Platform.OS === "web" ? { textWrap: "pretty" } : {}) as TextStyle;
export const balanceWrap: TextStyle = (Platform.OS === "web" ? { textWrap: "balance" } : {}) as TextStyle;

// ---------------------------------------------------------------- shape, space, size

export const radius = {
  key: V6.radius["4"],
  chip: V6.radius["6"],
  small: V6.radius["8"],
  button: V6.radius["10"],
  card: V6.radius["12"],
  sheet: V6.radius["16"],
  bubble: V6.radius["16"],
  full: V6.radius.full,
} as const;

export const space = {
  gutter: V6.layout.gutter.iphone,
  messageGap: V6.layout.messageGap,
  groupGap: V6.layout.groupGap,
  headerToText: V6.layout.headerToText,
  textIndent: V6.layout.textIndent,
  textToCard: V6.layout.textToCard,
  cardPad: V6.layout.cardPad,
  sectionGap: V6.layout.sectionGap,
  inline: V6.layout.rowGapInline,
  ownMax: V6.layout.ownMax.iphone,
  navBar: V6.layout.navBar.iphone,
  presenceRow: V6.layout.presenceRow.iphone,
  tabBar: V6.layout.tabBar.iphone,
} as const;

export const size = {
  dot: V6.size.dot,
  dotSmall: V6.size.dotSmall,
  dotRing: V6.size.dotRing,
  dashW: V6.size.dash.width,
  dashH: V6.size.dash.height,
  hit: V6.size.hit.iphone,
  button: V6.size.button.iphone,
  buttonSmall: V6.size.buttonSmall.iphone,
  iconButton: V6.size.iconButton.iphone,
  composer: V6.size.field.composer,
  search: V6.size.field.search.iphone,
  input: V6.size.field.input.iphone,
  row: V6.size.row.iphone,
  rowDense: V6.size.row.iphoneDense,
  cardHeader: V6.size.cardHeader.iphone,
  keyCap: V6.size.keyCap,
  checkbox: V6.size.checkbox.iphone,
  send: V6.size.send.iphone,
  play: V6.size.playButton,
  badge: V6.size.badge.iphone,
  thumbW: V6.size.thumb.iphone.width,
  thumbH: V6.size.thumb.iphone.height,
  blur: V6.glass.blur,
} as const;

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
