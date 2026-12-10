// Ownership: One entrance wrapper for every surface — Reanimated springs on iPhone, CSS keyframes on the web preview.
import type { ReactNode } from "react";
import { Platform, View, type StyleProp, type ViewProps, type ViewStyle } from "react-native";
import Animated from "react-native-reanimated";
import { useMotionPrefs } from "../../theme/ThemeProvider";
import { enteringFor, exitingFor, layoutFor, webEnterStyle, type EnterKind } from "../../theme/motion";

type Props = Omit<ViewProps, "style"> & {
  kind?: EnterKind;
  animate?: boolean;
  delayMs?: number;
  exit?: boolean;
  layout?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
};

export function Enter({ kind = "fade", animate = true, delayMs = 0, exit = false, layout = false, style, children, ...rest }: Props) {
  const { reduceMotion } = useMotionPrefs();
  if (Platform.OS === "web") {
    // Reanimated's web view drops compiled keyframe styles, and on the web nothing else here is used: a plain view
    // carries the CSS entrance (Reduce Motion: a 150 ms fade).
    return (
      <View style={[animate ? webEnterStyle(kind, reduceMotion, delayMs) : null, style]} {...rest}>
        {children}
      </View>
    );
  }
  return (
    <Animated.View
      entering={animate ? enteringFor(kind, reduceMotion, delayMs) : undefined}
      exiting={exit ? exitingFor(kind, reduceMotion) : undefined}
      layout={layout ? layoutFor(reduceMotion) : undefined}
      style={[animate ? webEnterStyle(kind, reduceMotion, delayMs) : null, style]}
      {...rest}
    >
      {children}
    </Animated.View>
  );
}
