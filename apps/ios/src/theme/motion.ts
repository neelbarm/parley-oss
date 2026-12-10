// Ownership: Entering/layout animation builders for design v6. Almost no motion: a new row or card is opacity 0
// to 1 with a 4 px rise in 120 ms; menus, popovers and the hover bar scale from 0.98 and move 4 px in 180 ms; a toast rises 8 px
// in 180 ms. Nothing bounces or staggers. Reduce Motion: opacity only, 120 ms, linear; menus and pops are cuts.
import { Easing, FadeIn, FadeInDown, FadeOut, LinearTransition, ZoomIn, ZoomOut } from "react-native-reanimated";
import { distance, durations, easing, scale } from "./theme";

/** `rise`: a new row or card. `fade`: opacity only. `pop`: a menu or popover. `toast`: 8 px rise. `chip` and `pill` are `rise`. */
export type EnterKind = "rise" | "fade" | "chip" | "pill" | "pop" | "slip" | "toast";

const OUT = Easing.bezier(...easing.out);

export function enteringFor(kind: EnterKind, reduceMotion: boolean, delayMs = 0) {
  if (reduceMotion) return kind === "pop" ? undefined : FadeIn.duration(durations.reduce);
  switch (kind) {
    case "fade":
      return FadeIn.duration(durations.fast).delay(delayMs);
    case "pop":
      return ZoomIn.delay(delayMs).duration(durations.base).easing(OUT).withInitialValues({ transform: [{ scale: scale.menuFrom }] });
    case "toast":
      return FadeInDown.delay(delayMs).duration(durations.base).easing(OUT).withInitialValues({ transform: [{ translateY: distance.toast }] });
    default:
      return FadeInDown.delay(delayMs).duration(durations.fast).easing(OUT).withInitialValues({ transform: [{ translateY: distance.rise }] });
  }
}

export function layoutFor(reduceMotion: boolean) {
  return reduceMotion ? undefined : LinearTransition.duration(durations.base).easing(OUT);
}

/** Native: Reanimated drives entrances, so no style is needed. */
export function webEnterStyle(_kind: EnterKind, _reduceMotion: boolean, _delayMs = 0): Record<string, never> {
  return {};
}

export function exitingFor(kind: EnterKind, reduceMotion: boolean) {
  if (kind === "pop") return reduceMotion ? undefined : ZoomOut.duration(durations.fast);
  return FadeOut.duration(durations.fast);
}
