// Ownership: motion values from the v6 tokens — two durations, two springs; never library defaults.
import { V6 } from "@parley/core";

const m = V6.motion;
const spring = (s: { stiffness: number; damping: number; mass: number }) => ({ type: "spring", stiffness: s.stiffness, damping: s.damping, mass: s.mass }) as const;

/** 120 ms: press, hover, a row arriving, an overlay leaving. */
export const FAST_SEC = m.duration.fast / 1000;
/** 180 ms: details, menus, toasts, a state cross-fade. */
export const BASE_SEC = m.duration.base / 1000;
/** `easing.out` as a cubic-bezier array for Motion. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;

/** `spring.press`: stiffness 700, damping 50 — the release after a press. */
export const SPRING_PRESS = spring(m.spring.press);
/** `spring.sheet`: stiffness 420, damping 42, no overshoot — sheets and the Mac side pane. */
export const SPRING_SHEET = spring(m.spring.sheet);

/** Kept for existing callers (a row rising, the send ghost): v6 has no third spring, so this is the press spring. */
export const SPRING_UI = SPRING_PRESS;

/** The place cross-fade: a state change, 180 ms. */
export const TAB_SWITCH_SEC = BASE_SEC;
