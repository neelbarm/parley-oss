// Ownership: Web motion for design v6 — CSS keyframes via react-native-web style props (Reanimated layout animations are
// unreliable on web), the same timings as native: a new row rises 4 px in 120 ms, a menu scales from 0.98 in 180 ms, a toast
// rises 8 px in 180 ms, all on `easing.out`. Reduce Motion: opacity only, 120 ms.
import { StyleSheet, type ViewStyle } from "react-native";
import type { EnterKind } from "./motion";
import { distance, durations, scale } from "./theme";

export type { EnterKind };

const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

export function enteringFor(_kind: EnterKind, _reduceMotion: boolean, _delayMs = 0) {
  return undefined;
}

export function layoutFor(_reduceMotion: boolean) {
  return undefined;
}

/** react-native-web compiles `animationKeyframes` only through `StyleSheet.create` (inline styles drop it), so each
 * entrance is created once and cached. */
const compiled = new Map<string, ViewStyle>();

/** Style that plays a one-shot CSS entrance on mount (web only). */
export function webEnterStyle(kind: EnterKind, reduceMotion: boolean, delayMs = 0): ViewStyle {
  const key = `${kind}|${reduceMotion ? 1 : 0}|${delayMs}`;
  let style = compiled.get(key);
  if (!style) {
    style = StyleSheet.create({ s: rawEnterStyle(kind, reduceMotion, delayMs) }).s;
    compiled.set(key, style);
  }
  return style;
}

/** The plain description of an entrance (tests read it). */
export function rawEnterStyle(kind: EnterKind, reduceMotion: boolean, delayMs = 0): ViewStyle {
  const from =
    reduceMotion || kind === "fade"
      ? { opacity: 0 }
      : kind === "pop"
        ? { opacity: 0, transform: [{ scale: scale.menuFrom }, { translateY: distance.menu }] }
        : { opacity: 0, transform: [{ translateY: kind === "toast" ? distance.toast : distance.rise }] };
  const ms = reduceMotion ? durations.reduce : kind === "pop" || kind === "toast" ? durations.base : durations.fast;
  return {
    animationKeyframes: [{ from, to: { opacity: 1, transform: kind === "pop" ? [{ scale: 1 }, { translateY: 0 }] : [{ translateY: 0 }] } }],
    animationDuration: `${ms}ms`,
    animationTimingFunction: reduceMotion ? "linear" : EASE_OUT,
    animationDelay: `${delayMs}ms`,
    // `backwards`, not `both`: a held end state keeps the element a backdrop root in Chrome, so a bar inside would not blur what is behind it.
    animationFillMode: "backwards",
  } as unknown as ViewStyle;
}

export function exitingFor(_kind: EnterKind, _reduceMotion: boolean) {
  return undefined;
}
