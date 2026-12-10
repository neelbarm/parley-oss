// Ownership: The one glass bar on iOS: a blur view under `chrome.bar`, solid under Reduce Transparency or Increase Contrast.
import { BlurView } from "expo-blur";
import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useBarBlur, useTheme } from "../../theme/ThemeProvider";

type Props = { children?: ReactNode; edge: "top" | "bottom"; style?: StyleProp<ViewStyle>; testID?: string };

export function Bar({ children, edge, style, testID }: Props) {
  const t = useTheme();
  const blur = useBarBlur();
  return (
    <View
      testID={testID}
      style={[
        { backgroundColor: blur ? t.c.bar : t.c.barSolid, overflow: "hidden" },
        edge === "top" ? { borderBottomWidth: StyleSheet.hairlineWidth * 2, borderBottomColor: t.c.hairline } : { borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: t.c.hairline },
        style,
      ]}
    >
      {blur ? <BlurView intensity={60} tint={t.isDark ? "dark" : "light"} style={StyleSheet.absoluteFill} /> : null}
      {blur ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: t.c.bar }]} /> : null}
      {children}
    </View>
  );
}
