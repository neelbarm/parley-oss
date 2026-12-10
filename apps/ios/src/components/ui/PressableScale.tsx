// Ownership: Press feedback primitive: scale 0.97 in 120 ms (0.94 for controls of 36 and under; none under
// Reduce Motion), `spring.press` on release, and a 44 pt hit area (hitSlop on iPhone; a transparent HitArea child on the
// web, sized from `visualSize` or the measured box, since the web ignores hitSlop).
import { useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, type LayoutChangeEvent, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useMotionPrefs } from "../../theme/ThemeProvider";
import { durations, easing, scale as scaleTokens, springs } from "../../theme/theme";
import { HitArea, slopFor, type Slop } from "./HitArea";

/**
 * The web hit area from the measured border box (the visual size until it is measured). The child is placed against the
 * padding box, so a border (the Today box's 1.5 px ring) is added back.
 */
function webSlop(minHit: number, size: { width?: number; height?: number } | null, style: StyleProp<ViewStyle>): Slop {
  const s = slopFor(minHit, size?.width, size?.height);
  const border = Number(StyleSheet.flatten(style)?.borderWidth ?? 0) || 0;
  if (!border) return s;
  return { top: s.top ? s.top + border : 0, bottom: s.bottom ? s.bottom + border : 0, left: s.left ? s.left + border : 0, right: s.right ? s.right + border : 0 };
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** 0.94 for a control whose larger side is 36 or less, else 0.97 (`motion.scale.pressSmall` / `press`). */
export function pressScaleFor(size: { width?: number; height?: number } | null): number {
  const big = Math.max(size?.width ?? 0, size?.height ?? 0);
  return big > 0 && big <= 36 ? scaleTokens.pressSmall : scaleTokens.press;
}

type Props = Omit<PressableProps, "style" | "children"> & {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  /** Minimum interactive size; extra area comes from hitSlop so the visual stays small. */
  minHit?: number;
  visualSize?: { width?: number; height?: number };
  pressedStyle?: StyleProp<ViewStyle>;
  /** Disabled controls fade to 45% unless the caller draws its own disabled state (3.2: surface 3 and ink 4). */
  dimWhenDisabled?: boolean;
  /** Receives the pressable's element: a row hands it to the screen so a key can move focus to it. */
  elRef?: (el: { focus?: () => void } | null) => void;
};

export function PressableScale({ style, children, minHit = 44, visualSize, disabled, pressedStyle, dimWhenDisabled = true, onPressIn, onPressOut, onLayout, elRef, ...rest }: Props) {
  const web = Platform.OS === "web";
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const scale = useSharedValue(1);
  const [pressed, setPressed] = useState(false);
  const { reduceMotion } = useMotionPrefs();
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const slopV = visualSize?.height ? Math.max(0, (minHit - visualSize.height) / 2) : 0;
  const slopH = visualSize?.width ? Math.max(0, (minHit - visualSize.width) / 2) : 0;
  return (
    <AnimatedPressable
      ref={elRef as never}
      accessibilityRole="button"
      hitSlop={{ top: slopV, bottom: slopV, left: slopH, right: slopH }}
      disabled={disabled}
      onPressIn={(e) => {
        if (pressedStyle) setPressed(true);
        if (!reduceMotion) scale.value = withTiming(pressScaleFor(box ?? visualSize ?? null), { duration: durations.fast, easing: Easing.bezier(...easing.out) });
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        if (pressedStyle) setPressed(false);
        scale.value = withSpring(1, springs.press);
        onPressOut?.(e);
      }}
      style={[style, anim, disabled && dimWhenDisabled ? { opacity: 0.45 } : null, pressed ? pressedStyle : null]}
      {...(web
        ? {
            onLayout: (e: LayoutChangeEvent) => {
              const { width, height } = e.nativeEvent.layout;
              setBox((b) => (b && b.width === width && b.height === height ? b : { width, height }));
              onLayout?.(e);
            },
          }
        : onLayout
          ? { onLayout }
          : null)}
      {...rest}
    >
      {children}
      {web ? <HitArea slop={webSlop(minHit, box ?? visualSize ?? null, style)} /> : null}
    </AnimatedPressable>
  );
}
