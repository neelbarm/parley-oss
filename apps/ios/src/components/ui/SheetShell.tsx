// Ownership: The sheet shell — iPhone: surface 1, radius 16 on the top corners, a 36 x 5 grabber in `line.strong`
// 6 below the top edge. No glass, no shadow: the scrim alone separates it from the screen (drawn by the caller).
import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";

export const GRABBER_ROW = 11;

export function Grabber() {
  const t = useTheme();
  return (
    <View testID="sheet-grabber" style={{ height: GRABBER_ROW, alignItems: "center", paddingTop: 6 }}>
      <View style={{ width: 36, height: 5, borderRadius: 3, backgroundColor: t.c.line2 }} />
    </View>
  );
}

type Props = {
  children: ReactNode;
  /** A sheet anchored to the screen's bottom edge squares its bottom corners (the route sheet); a card keeps all four. */
  edgeToBottom?: boolean;
  style?: StyleProp<ViewStyle>;
  panelStyle?: StyleProp<ViewStyle>;
  testID?: string;
};

export function SheetShell({ children, edgeToBottom, style, panelStyle, testID }: Props) {
  const t = useTheme();
  return (
    <View
      testID={testID}
      style={[
        {
          backgroundColor: t.c.s1,
          borderTopLeftRadius: radius.sheet,
          borderTopRightRadius: radius.sheet,
          borderBottomLeftRadius: edgeToBottom ? 0 : radius.sheet,
          borderBottomRightRadius: edgeToBottom ? 0 : radius.sheet,
          borderWidth: 1,
          borderBottomWidth: edgeToBottom ? 0 : 1,
          borderColor: t.c.line2,
          overflow: "hidden",
        },
        style,
      ]}
    >
      <Grabber />
      <View style={panelStyle}>{children}</View>
    </View>
  );
}
