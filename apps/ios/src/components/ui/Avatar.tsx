// Ownership: The agent avatar: a square tile, radius 6 at 22 px, the monogram (M, I, Du, Do, H) in Inter 600 in the
// agent's hue at full strength, on the hue at 14% with a 1 px edge at 28%. Agent colour lives here and nowhere else in a message.
// Stacks (v7 final, matching Mac) sit side by side with a 3 px gap and no ring, at most three tiles and then "+n"; status dots ride on
// each tile's bottom-right corner in their own 2 px ring.
// The tile is decoration: the name beside it, or the label of the group it sits in, says who it is.
import { useEffect, type ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import { useMotionPrefs, useTheme } from "../../theme/ThemeProvider";
import { durations, hueFor, size } from "../../theme/theme";
import { V7_MONOGRAM } from "../../theme/v7";
import { withAlpha } from "./Dot";
import { Txt } from "./Txt";

/** The tile's letters: two only where first letters collide (Duet, Dots), so no two tiles in a room are the same. */
export function monogramFor(handle: string): string {
  return V7_MONOGRAM[handle] ?? (handle.slice(0, 1).toUpperCase() || "?");
}

function radiusFor(px: number): number {
  if (px >= 32) return 10;
  if (px >= 22) return 6;
  if (px >= 18) return 5;
  return 4.5;
}

function letterSize(px: number, two: boolean): number {
  const base = px >= 32 ? 15 : px >= 22 ? 12 : px >= 18 ? 10 : 9;
  return two && px < 32 ? base - (px >= 22 ? 1 : 0.5) : base;
}

type Props = {
  handle: string;
  /** 22 in a message (default), 18 in card rows, 16 in chips, 38 for a big tile. */
  px?: number;
  /** "Has the floor": the tile breathes, as the dot did (stops under Reduce Motion). */
  pulse?: boolean;
  /** Absent or idle: drawn at reduced strength. */
  dim?: boolean;
  /** A 2 px ring in this colour (a tile in a stack). */
  ring?: string;
  /** A small status mark on the bottom-right corner. */
  badge?: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export function Avatar({ handle, px = size.avatar, pulse, dim, ring, badge, style, testID }: Props) {
  const t = useTheme();
  const { reduceMotion } = useMotionPrefs();
  const o = useSharedValue(1);
  const breathing = Boolean(pulse) && !reduceMotion;
  useEffect(() => {
    if (breathing) o.value = withRepeat(withSequence(withTiming(0.45, { duration: durations.pulse / 2, easing: Easing.inOut(Easing.ease) }), withTiming(1, { duration: durations.pulse / 2, easing: Easing.inOut(Easing.ease) })), -1, false);
    else {
      cancelAnimation(o);
      o.value = 1;
    }
  }, [breathing, o]);
  const anim = useAnimatedStyle(() => ({ opacity: o.value }));
  const owner = handle === "owner";
  const hue = owner ? t.c.ink2 : hueFor(t, handle);
  const letters = monogramFor(handle);
  const r = radiusFor(px);
  const tile = (
    <Animated.View
      testID={testID}
      {...{ "aria-hidden": true }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          width: px,
          height: px,
          borderRadius: r,
          backgroundColor: owner ? t.c.s2 : withAlpha(hue, 0.14),
          borderWidth: 1,
          borderColor: owner ? t.c.line2 : withAlpha(hue, 0.28),
          alignItems: "center",
          justifyContent: "center",
          opacity: dim ? 0.45 : 1,
        },
        breathing ? anim : null,
        ring ? null : style,
      ]}
    >
      <Txt variant="caption" weight={600} color={hue} style={{ fontSize: letterSize(px, letters.length > 1), lineHeight: px - 2, letterSpacing: letters.length > 1 ? -0.2 : 0 }} maxFontSizeMultiplier={1} numberOfLines={1}>
        {letters}
      </Txt>
    </Animated.View>
  );
  // A status badge sits on the bottom-right corner, over the tile's edge (V7 room header: the state that the old dot row carried).
  const corner = badge ? <View style={{ position: "absolute", right: ring ? -2 : -4, bottom: ring ? -2 : -4, zIndex: 2 }}>{badge}</View> : null;
  if (!ring && !corner) return tile;
  if (!ring) return <View style={style}>{tile}{corner}</View>;
  return <View style={[{ padding: 2, borderRadius: r + 2, backgroundColor: ring }, style]}>{tile}{corner}</View>;
}

/** The gap between tiles in a stack (v7 final, as on Mac): tiles sit side by side, never overlapping, each with only its own 1 px edge. */
const STACK_GAP = 3;

/** Up to three tiles side by side, then "+n" in ink 3. */
export function AvatarStack({ handles, px = size.avatar, badges, moreBadge, testID }: { handles: readonly string[]; px?: number; badges?: Partial<Record<string, ReactNode>>; /** A status mark on the "+n" chip: the most urgent state among the members it stands for. */ moreBadge?: ReactNode; testID?: string }) {
  const shown = handles.slice(0, 3);
  const more = handles.length - shown.length;
  return (
    <View testID={testID} style={{ flexDirection: "row", alignItems: "center" }} {...{ "aria-hidden": true }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {shown.map((h, i) => (
        <Avatar key={h} handle={h} px={px} style={{ marginLeft: i === 0 ? 0 : STACK_GAP }} />
      ))}
      {badges
        ? // Status marks in one layer above the tiles, each on its tile's bottom-right corner in a 2 px ring (drawn by the caller).
          shown.map((h, i) =>
            badges[h] ? (
              <View key={`b-${h}`} style={{ position: "absolute", left: i * (px + STACK_GAP) + px - 8, bottom: -4, zIndex: 10 }}>
                {badges[h]}
              </View>
            ) : null,
          )
        : null}
      {more > 0 ? (
        <View style={{ marginLeft: 4, paddingRight: moreBadge ? 6 : 0 }}>
          <Txt variant="caption" weight={500} tone="ink3" tabularNums maxFontSizeMultiplier={1}>
            {`+${more}`}
          </Txt>
          {moreBadge ? <View style={{ position: "absolute", right: -4, bottom: -4 }}>{moreBadge}</View> : null}
        </View>
      ) : null}
    </View>
  );
}
