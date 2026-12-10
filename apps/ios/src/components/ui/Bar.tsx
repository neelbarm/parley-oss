// Ownership: The one glass bar, allowed on the iPhone navigation bar, the composer dock and the tab bar only:
// `blur(24px) saturate(160%)` over `chrome.bar`, a hairline on the content side, and `chrome.barSolid` under Reduce
// Transparency, Increase Contrast, or where backdrop blur is unavailable. No sheen, no rim, no scroll-edge fade.
import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useBarBlur, useTheme } from "../../theme/ThemeProvider";

type Props = {
  children?: ReactNode;
  /** Which side faces the content: a top bar's hairline is below it, a dock's is above it. */
  edge: "top" | "bottom";
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export function Bar({ children, edge, style, testID }: Props) {
  const t = useTheme();
  const blur = useBarBlur();
  const filter = "blur(24px) saturate(160%)";
  return (
    <View
      testID={testID}
      style={[
        {
          backgroundColor: blur ? t.c.bar : t.c.barSolid,
          ...(edge === "top" ? { borderBottomWidth: 1, borderBottomColor: t.c.hairline } : { borderTopWidth: 1, borderTopColor: t.c.hairline }),
          ...(blur ? ({ backdropFilter: filter, WebkitBackdropFilter: filter } as object) : null),
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
