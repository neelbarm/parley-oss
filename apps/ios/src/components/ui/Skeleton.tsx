// Ownership: Loading bars: surface 2, 8 px high, radius 4, at 100%, 92% and 60% width. No shimmer.
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";

export function SkeletonBar({ width = "100%", height = 8, style }: { width?: number | `${number}%`; height?: number; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return <View style={[{ width, height, borderRadius: 4, backgroundColor: t.c.s2 }, style]} />;
}

export function SkeletonLines({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <View accessibilityLabel="Loading" style={[{ gap: 8 }, style]}>
      <SkeletonBar width="100%" />
      <SkeletonBar width="92%" />
      <SkeletonBar width="60%" />
    </View>
  );
}
