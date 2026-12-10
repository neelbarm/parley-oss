// Ownership: Opens the artifact viewer sheet from a card (web preview: plain navigation). NEST: a stretched link, not a
// wrapper. The open target is a sibling layer under the card, and the card above it takes no pointer, so a tap anywhere on
// the card lands on the open target. The card's own controls (keep menu, players; see `StopPress`) take pointers again and
// sit beside the open target in the DOM, never inside it, so no button is nested in another. iPhone keeps the wrapper
// (`ArtifactLink.ios.tsx`), because Link.AppleZoom needs the card as its source and native press handling nests safely.
import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useMotionPrefs } from "../../theme/ThemeProvider";
import { durations, easing, springs } from "../../theme/theme";
import { HitArea, slopFor } from "../ui/HitArea";
import { pressScaleFor } from "../ui/PressableScale";

export type ArtifactLinkProps = { artifactId: string; label: string; children: ReactNode };

export function ArtifactLink({ artifactId, label, children }: ArtifactLinkProps) {
  const router = useRouter();
  const { reduceMotion } = useMotionPrefs();
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  // The whole card still presses in (PressableScale's 0.97 in 120 ms, its spring back), now driven by the open target.
  const scale = useSharedValue(1);
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Animated.View
      style={anim}
      onLayout={(e: LayoutChangeEvent) => {
        const { width, height } = e.nativeEvent.layout;
        setBox((b) => (b && b.width === width && b.height === height ? b : { width, height }));
      }}
    >
      {/* First in the DOM, so the card paints over it and Tab reaches it before the card's own controls. */}
      <Pressable
        testID="artifact-open"
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => router.push({ pathname: "/artifact/[id]", params: { id: artifactId } })}
        onPressIn={() => {
          if (!reduceMotion) scale.value = withTiming(pressScaleFor(box), { duration: durations.fast, easing: Easing.bezier(...easing.out) });
        }}
        onPressOut={() => {
          scale.value = withSpring(1, springs.press);
        }}
        style={StyleSheet.absoluteFill}
      >
        {/* A header-only card is 38 px tall: the target still reaches 44. */}
        <HitArea slop={slopFor(44, box?.width, box?.height)} />
      </Pressable>
      <View style={{ pointerEvents: "none" }}>{children}</View>
    </Animated.View>
  );
}
