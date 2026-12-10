// Ownership: The agent's dot: 7 px (6 in a row of dots) in the agent's colour, with the six states of 4.2 told
// apart by shape (solid, halo, pulse, dash, ring, dim). Shape is the state, never a second colour. Pulse stops under Reduce Motion.
import { dotShape, presenceNameInk, type AgentPresenceState, type PresenceDotShape } from "@parley/core";
import { useEffect } from "react";
import { View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import { useMotionPrefs, useTheme } from "../../theme/ThemeProvider";
import { durations, hueFor, size } from "../../theme/theme";

export { dotShape, presenceNameInk };
export type { PresenceDotShape };

/** `#RRGGBB` plus an alpha as `rgba(...)` (the halo is the agent's colour at 30%). */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

type Props = {
  /** The dot's colour: an agent's (`hueFor`), or ink 1 for you (reaction chips only). */
  color: string;
  shape?: PresenceDotShape;
  /** 7 (default), 6 in a row of dots, 10 on the doctor. */
  px?: number;
  testID?: string;
};

export function Dot({ color, shape = "solid", px = size.dot, testID }: Props) {
  const t = useTheme();
  const { reduceMotion } = useMotionPrefs();
  const o = useSharedValue(1);
  const pulse = shape === "pulse" && !reduceMotion;
  useEffect(() => {
    if (pulse) o.value = withRepeat(withSequence(withTiming(0.4, { duration: durations.pulse / 2, easing: Easing.inOut(Easing.ease) }), withTiming(1, { duration: durations.pulse / 2, easing: Easing.inOut(Easing.ease) })), -1, false);
    else {
      cancelAnimation(o);
      o.value = 1;
    }
  }, [pulse, o]);
  const anim = useAnimatedStyle(() => ({ opacity: o.value }));
  if (shape === "dash") return <View testID={testID} style={{ width: size.dashW, height: size.dashH, borderRadius: 1, backgroundColor: t.c.ink2, alignSelf: "center" }} />;
  const base = { width: px, height: px, borderRadius: px / 2 } as const;
  if (shape === "ring") return <View testID={testID} style={{ ...base, borderWidth: size.dotRing, borderColor: color }} />;
  if (shape === "halo") return <View testID={testID} style={{ ...base, backgroundColor: color, boxShadow: `0 0 0 2.5px ${withAlpha(color, 0.3)}` }} />;
  if (shape === "dim") return <View testID={testID} style={{ ...base, backgroundColor: color, opacity: 0.38 }} />;
  return <Animated.View testID={testID} style={[base, { backgroundColor: color }, pulse ? anim : null]} />;
}

/** The dot for a participant in a presence state, in their colour. */
export function AgentDot({ handle, presence, px }: { handle: string; presence?: AgentPresenceState | { state: AgentPresenceState }; px?: number }) {
  const t = useTheme();
  return <Dot color={hueFor(t, handle)} shape={presence ? dotShape(presence) : "solid"} px={px} />;
}
