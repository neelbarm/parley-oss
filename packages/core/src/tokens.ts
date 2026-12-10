/**
 * Ownership: Typed design token exports and theme accessors for iOS and Mac clients (`packages/core/src/tokens.ts`).
 */

import { DESIGN_TOKENS, NUMERIC_TOKENS, V51_SHAPE_COLLISIONS } from "./tokens.generated";

export { DESIGN_TOKENS, NUMERIC_TOKENS, V51_SHAPE_COLLISIONS };

export type ThemeMode = "dark" | "light";
export type AgentAccentKey = "duet" | "muse" | "instinct" | "dots" | "host";
export type ColorTokens = (typeof DESIGN_TOKENS.color)[ThemeMode];
export type AgentAccentTokens = {
  readonly ink: string;
  readonly soft: string;
  readonly ring: string;
};

export const tokens = {
  ...DESIGN_TOKENS,
  numeric: NUMERIC_TOKENS,
} as const;

/** Returns the color palette for the requested theme mode (`dark` or `light`). */
export function getThemeColors(mode: ThemeMode): ColorTokens {
  return DESIGN_TOKENS.color[mode];
}

/** Returns the ink, soft surface, and ring color tokens for an agent or host. */
export function getAgentAccent(
  mode: ThemeMode,
  handle: AgentAccentKey,
): AgentAccentTokens {
  return DESIGN_TOKENS.color[mode].agent[handle];
}

// ---- v6 "Command" ----
// `design/tokens-v6.json` is the fifth layer and sits wholly under `DESIGN_TOKENS.v6`; nothing earlier changed.
// v6 numbers are already unitless (px and ms), so none of it goes into NUMERIC_TOKENS.

/** The v6 token group (`DESIGN_TOKENS.v6`). */
export const V6 = DESIGN_TOKENS.v6;

/** v6 themes are `dark` and `light`; the older layers call them `night` and `day`. */
export type V6Theme = "dark" | "light";
export type V6Platform = "iphone" | "mac";
export type V6Colors = (typeof V6.color)[V6Theme];
export type V6TypeRole = keyof typeof V6.type;
/** Agents with a v6 colour; any other handle draws as Host. */
export type V6AgentHandle = keyof V6Colors["agent"];

/** Maps the older `night` / `day` (or `dark` / `light`) to the v6 theme. */
export function toV6Theme(mode: V6Theme | "night" | "day"): V6Theme {
  return mode === "night" || mode === "dark" ? "dark" : "light";
}

/** The v6 palette for a theme: ground, surfaces, lines, ink, primary, state, agent, status, chrome, code, thumb, elevation. */
export function v6Colors(theme: V6Theme | "night" | "day"): V6Colors {
  return V6.color[toV6Theme(theme)];
}

export type V6TypeStyle = {
  /** `sans` (Inter) or `mono` (JetBrains Mono); the apps map face and weight to their static font cuts. */
  face: "sans" | "mono";
  /** The CSS stack for `face` (web and Mac). */
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  fontWeight: 400 | 500 | 600 | 700;
  /** Pixels (not em). */
  letterSpacing: number;
};

/** One v6 type role at the size for a platform (the Mac web build uses `mac`). */
export function v6Type(role: V6TypeRole, platform: V6Platform): V6TypeStyle {
  const t = V6.type[role][platform];
  const face = t.family === "mono" ? "mono" : "sans";
  return {
    face,
    fontFamily: V6.font.family[face].join(", "),
    fontSize: t.size,
    lineHeight: t.line,
    fontWeight: t.weight as V6TypeStyle["fontWeight"],
    letterSpacing: t.tracking,
  };
}

/** The agent's colour in a theme; an unknown handle (or Parley's own) gets the Host colour. */
export function v6AgentColor(theme: V6Theme | "night" | "day", handle: string): string {
  const agent = v6Colors(theme).agent as Record<string, string>;
  return Object.prototype.hasOwnProperty.call(agent, handle) ? agent[handle]! : agent.host!;
}

/** The rendered stroke for an icon drawn at `size` px: the nearest listed size at or below it (12 for anything smaller). */
export function iconStroke(size: number): number {
  const table = V6.icon.stroke as Record<string, number>;
  const sizes = Object.keys(table).map(Number).sort((a, b) => a - b);
  let pick = sizes[0]!;
  for (const n of sizes) if (n <= size) pick = n;
  return table[String(pick)]!;
}
