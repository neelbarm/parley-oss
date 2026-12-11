// Ownership: The count badge (v7, unread is an indigo count badge): 18 px high, full radius, the indigo fill, `micro` 600 in white.
// Unread only; the one place a second bright thing is allowed.
import { View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { size } from "../../theme/theme";
import { Txt } from "./Txt";

export function Badge({ count, label, testID, ring, px = size.badge }: { count: number; label?: string; testID?: string; /** A 2 px ring in the ground colour (on a tab icon). */ ring?: boolean; px?: number }) {
  const t = useTheme();
  return (
    <View
      testID={testID}
      accessibilityLabel={label ?? `${count} unread`}
      style={{ minWidth: px, height: px, borderRadius: px / 2, paddingHorizontal: px > 16 ? 5 : 4, backgroundColor: t.c.primary, alignItems: "center", justifyContent: "center", ...(ring ? { borderWidth: 2, borderColor: t.c.ground, minWidth: px + 4, height: px + 4, borderRadius: (px + 4) / 2 } : null) }}
    >
      <Txt variant="micro" weight={600} tone="onPrimary" tabularNums style={{ lineHeight: px }}>
        {label ? label.replace(" unread", "") : count > 99 ? "99+" : count}
      </Txt>
    </View>
  );
}
