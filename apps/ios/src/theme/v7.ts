// Ownership: Design v7 "Graphite+" tokens for the iPhone and web app. Layered graphite (three
// surface steps), one indigo accent, status colour that carries meaning, agents as 22 px tinted square monograms. Values only: theme.ts
// turns them into the `Palette`, type roles, radius, space and size every component already reads. The reader's serif lives in fonts.ts.

export type V7Mode = "dark" | "light";

export type V7Colors = {
  /** The phone screen and the thread (A `bg.1`). */
  ground: string;
  /** Behind panels: the web page outside the phone column (A `bg.0`). */
  window: string;
  /** Cards, the composer, fields, sheets, the pinned strip (A `bg.2`). */
  s1: string;
  /** Chips, inline code, quotes in cards, the selected segment, secondary buttons (A `bg.3`). */
  s2: string;
  /** Empty meter segments, pressed rows, key caps on a card (A `bg.4`). */
  s3: string;
  /** Your own message: the only filled message (V7 fix 3). */
  own: string;
  overlay: string;
  hairline: string;
  line2: string;
  line3: string;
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
  /** Mention and active-mode text on `accentTint` (V7 fix 5). */
  accent: string;
  accentTint: string;
  /** The selection ring (1 px at 45%) and the focus ring. */
  accentLine: string;
  hover: string;
  pressed: string;
  selected: string;
  selection: string;
  danger: string;
  dangerTint: string;
  warning: string;
  warningTint: string;
  success: string;
  successTint: string;
  bar: string;
  barSolid: string;
  scrim: string;
  media: string;
  hero: readonly [string, string];
  agent: Record<"muse" | "instinct" | "duet" | "dots" | "host" | "claude" | "codex" | "gemini" | "copilot", string>;
  code: { ink: string; dim: string; comment: string; addedFill: string; removedInk: string };
  thumb: { ground: string; ink: string; dim: string; faint: string; line: string; deep: string };
  elev: { card: string; overlay: string; sheet: string };
};

const DARK: V7Colors = {
  ground: "#0F1011",
  window: "#08090A",
  s1: "#151618",
  s2: "#1B1C1F",
  s3: "#232428",
  own: "#17181C",
  overlay: "#1A1B1E",
  hairline: "rgba(255, 255, 255, 0.07)",
  line2: "rgba(255, 255, 255, 0.11)",
  line3: "rgba(255, 255, 255, 0.18)",
  focus: "#7C7BFF",
  ink1: "#F7F8F8",
  inkBody: "#C4C8D0",
  ink2: "#A9AEB7",
  ink3: "#8A8F98",
  ink4: "#62666D",
  primary: "#6E78F0",
  primaryHover: "#7C86F4",
  primaryPressed: "#5F69DE",
  onPrimary: "#FFFFFF",
  accent: "#AEB4FF",
  accentTint: "rgba(110, 120, 240, 0.15)",
  accentLine: "rgba(124, 123, 255, 0.45)",
  hover: "rgba(255, 255, 255, 0.04)",
  pressed: "rgba(255, 255, 255, 0.07)",
  selected: "rgba(255, 255, 255, 0.07)",
  selection: "rgba(124, 123, 255, 0.32)",
  danger: "#F2706B",
  dangerTint: "rgba(242, 112, 107, 0.13)",
  warning: "#E8B04A",
  warningTint: "rgba(232, 176, 74, 0.13)",
  success: "#4CC38A",
  successTint: "rgba(76, 195, 138, 0.13)",
  bar: "rgba(15, 16, 17, 0.88)",
  barSolid: "#0F1011",
  scrim: "rgba(0, 0, 0, 0.56)",
  media: "rgba(255, 255, 255, 0.16)",
  hero: ["#1A1B20", "#121316"],
  agent: { muse: "#F472B6", instinct: "#34D399", duet: "#FB7A50", dots: "#38BDF8", host: "#B3B7C2", claude: "#F2B84B", codex: "#B8DC5A", gemini: "#B79CFA", copilot: "#8FA7C4" },
  code: { ink: "#D7DAE0", dim: "#A9AEB7", comment: "#8A8F98", addedFill: "rgba(76, 195, 138, 0.08)", removedInk: "#8A8F98" },
  thumb: { ground: "#17181B", ink: "#E4E6EA", dim: "#9A9EA7", faint: "#6B6F78", line: "rgba(255, 255, 255, 0.08)", deep: "#08090A" },
  elev: {
    card: "inset 0 0 0 1px rgba(255, 255, 255, 0.07)",
    overlay: "0 0 0 1px rgba(255, 255, 255, 0.11), 0 2px 6px -2px rgba(0, 0, 0, 0.40), 0 12px 28px -10px rgba(0, 0, 0, 0.55)",
    sheet: "0 0 0 1px rgba(255, 255, 255, 0.10), 0 24px 64px -24px rgba(0, 0, 0, 0.70)",
  },
};

const LIGHT: V7Colors = {
  ground: "#FFFFFF",
  window: "#F1F2F5",
  s1: "#F7F8FA",
  s2: "#EFF0F3",
  s3: "#E6E7EB",
  own: "#F2F3F6",
  overlay: "#FFFFFF",
  hairline: "#E6E6EA",
  line2: "rgba(15, 16, 20, 0.12)",
  line3: "rgba(15, 16, 20, 0.20)",
  focus: "#5E6AD2",
  ink1: "#16171A",
  inkBody: "#3C3F46",
  ink2: "#52565E",
  ink3: "#6B6F78",
  ink4: "#9A9EA7",
  primary: "#5E6AD2",
  primaryHover: "#5560C9",
  primaryPressed: "#4C57BE",
  onPrimary: "#FFFFFF",
  accent: "#4F5BC4",
  accentTint: "rgba(94, 106, 210, 0.10)",
  accentLine: "rgba(94, 106, 210, 0.45)",
  hover: "rgba(15, 16, 20, 0.035)",
  pressed: "rgba(15, 16, 20, 0.06)",
  selected: "rgba(15, 16, 20, 0.06)",
  selection: "rgba(94, 106, 210, 0.22)",
  danger: "#C9342F",
  dangerTint: "rgba(201, 52, 47, 0.09)",
  warning: "#8A5A00",
  warningTint: "#FBF1DC",
  success: "#1F7A4D",
  successTint: "rgba(31, 122, 77, 0.10)",
  bar: "rgba(255, 255, 255, 0.90)",
  barSolid: "#FFFFFF",
  scrim: "rgba(15, 16, 20, 0.32)",
  media: "rgba(15, 16, 20, 0.12)",
  hero: ["#F4F5F8", "#FBFBFC"],
  agent: { muse: "#D6338C", instinct: "#0A8A5C", duet: "#D2461F", dots: "#0A7DBE", host: "#5B5F69", claude: "#B7791F", codex: "#5E8A12", gemini: "#7C5CD6", copilot: "#4F6B8C" },
  code: { ink: "#2A2C31", dim: "#52565E", comment: "#6B6F78", addedFill: "rgba(31, 122, 77, 0.07)", removedInk: "#6B6F78" },
  thumb: { ground: "#F7F8FA", ink: "#1D1E22", dim: "#6B6F78", faint: "#9A9EA7", line: "rgba(15, 16, 20, 0.08)", deep: "#E6E7EB" },
  elev: {
    card: "inset 0 0 0 1px #E6E6EA",
    overlay: "0 0 0 1px rgba(15, 16, 20, 0.10), 0 2px 6px -2px rgba(15, 16, 20, 0.10), 0 12px 28px -10px rgba(15, 16, 20, 0.18)",
    sheet: "0 0 0 1px rgba(15, 16, 20, 0.08), 0 24px 64px -24px rgba(15, 16, 20, 0.25)",
  },
};

export function v7Colors(mode: V7Mode): V7Colors {
  return mode === "dark" ? DARK : LIGHT;
}

/** An agent's hue; unknown handles get Host's. */
export function v7AgentColor(mode: V7Mode, handle: string): string {
  const a = v7Colors(mode).agent as Record<string, string>;
  return a[handle] ?? a.host!;
}

// ---------------------------------------------------------------- type (A section 1, iPhone column)

export type V7Face = "sans" | "mono";
export type V7TypeStyle = { face: V7Face; fontSize: number; lineHeight: number; fontWeight: number; letterSpacing: number };

/** The same sixteen role names as v6, so every `Txt variant` keeps working; values for the iPhone. */
export const V7_TYPE = {
  display: { face: "sans", fontSize: 28, lineHeight: 34, fontWeight: 700, letterSpacing: -0.98 },
  title: { face: "sans", fontSize: 20, lineHeight: 26, fontWeight: 600, letterSpacing: -0.4 },
  headline: { face: "sans", fontSize: 16, lineHeight: 20, fontWeight: 600, letterSpacing: -0.32 },
  lede: { face: "sans", fontSize: 16, lineHeight: 24, fontWeight: 400, letterSpacing: -0.24 },
  body: { face: "sans", fontSize: 15, lineHeight: 21, fontWeight: 400, letterSpacing: -0.165 },
  read: { face: "sans", fontSize: 16, lineHeight: 25, fontWeight: 400, letterSpacing: -0.16 },
  bodyStrong: { face: "sans", fontSize: 15, lineHeight: 21, fontWeight: 600, letterSpacing: -0.225 },
  callout: { face: "sans", fontSize: 14, lineHeight: 20, fontWeight: 400, letterSpacing: -0.084 },
  label: { face: "sans", fontSize: 13, lineHeight: 18, fontWeight: 500, letterSpacing: -0.08 },
  labelStrong: { face: "sans", fontSize: 13, lineHeight: 18, fontWeight: 600, letterSpacing: -0.08 },
  caption: { face: "sans", fontSize: 12, lineHeight: 16, fontWeight: 400, letterSpacing: 0 },
  micro: { face: "sans", fontSize: 11, lineHeight: 14, fontWeight: 500, letterSpacing: 0 },
  tab: { face: "sans", fontSize: 10.5, lineHeight: 14, fontWeight: 500, letterSpacing: 0 },
  button: { face: "sans", fontSize: 14, lineHeight: 20, fontWeight: 500, letterSpacing: -0.08 },
  code: { face: "mono", fontSize: 13, lineHeight: 20, fontWeight: 400, letterSpacing: 0 },
  codeInline: { face: "mono", fontSize: 13, lineHeight: 20, fontWeight: 500, letterSpacing: 0 },
} as const satisfies Record<string, V7TypeStyle>;

export type V7TypeRole = keyof typeof V7_TYPE;

// ---------------------------------------------------------------- shape, space, size

/** V7 fix 6: 6 chips and key caps, 8 buttons, 12 cards and your message, 16 the composer and sheets. */
export const V7_RADIUS = { key: 6, chip: 6, small: 8, button: 8, card: 12, own: 12, sheet: 16, composer: 16, full: 999 } as const;

export const V7_SPACE = {
  gutter: 16,
  messageGap: 18,
  groupGap: 6,
  headerToText: 2,
  /** 22 px avatar + 10 gap: the agent text column, from the gutter (V7 fix 3). */
  textIndent: 32,
  textToCard: 10,
  cardPad: 12,
  sectionGap: 24,
  inline: 8,
  ownMax: 361,
  navBar: 48,
  presenceRow: 28,
  tabBar: 49,
} as const;

export const V7_SIZE = {
  dot: 7,
  dotSmall: 6,
  dotRing: 1.5,
  dashW: 7,
  dashH: 2,
  hit: 44,
  button: 34,
  buttonSmall: 28,
  iconButton: 36,
  composer: 44,
  search: 36,
  input: 44,
  row: 44,
  rowDense: 44,
  cardHeader: 36,
  keyCap: 18,
  checkbox: 18,
  send: 30,
  play: 32,
  badge: 18,
  thumbW: 72,
  thumbH: 48,
  /** V7 fix 1: the agent tile in a message; 18 in card rows, 16 in chips, 36 for a room tile. */
  avatar: 22,
  avatarSmall: 18,
  avatarChip: 16,
  roomTile: 38,
  blur: 20,
} as const;

/** V7 fix 1: two letters only where letters collide (Duet, Dots; Claude, Codex, Copilot). Never two identical tiles. */
export const V7_MONOGRAM: Record<string, string> = { muse: "M", instinct: "I", duet: "Du", dots: "Do", host: "H", claude: "Cl", codex: "Cx", gemini: "G", copilot: "Cp", owner: "Y" };
