// Ownership: Quiet structural rows of the room: the date divider (centred `caption` 500 ink 3, no lines), the
// unread line (a `line.strong` hairline across the column with centred "New since 10:37 PM" in `caption` 500 ink 2, the only
// full-width line in a thread), your read line (right-aligned `caption` ink 3, at most 296 wide) and notices as one `callout`
// sentence on the ground. Reactions live in Reactions.tsx.
import { View } from "react-native";
import type { RoomNotice } from "../../data/types";
import { useTheme } from "../../theme/ThemeProvider";
import { space } from "../../theme/theme";
import { TextButton } from "../ui/Buttons";
import { Txt } from "../ui/Txt";

export function DayDivider({ label }: { label: string }) {
  return (
    <View accessibilityRole="header" testID="day-divider" style={{ paddingTop: space.messageGap, alignItems: "center" }}>
      <Txt variant="caption" weight={500} tone="ink3" align="center">
        {label}
      </Txt>
    </View>
  );
}

export function UnreadDivider({ since }: { since?: string }) {
  const t = useTheme();
  return (
    <View accessibilityLabel="New messages below" style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingTop: space.messageGap }}>
      <View style={{ flex: 1, height: 1, backgroundColor: t.c.line2 }} />
      <Txt variant="caption" weight={500} tone="ink2" tabularNums>
        {since ? `New since ${since}` : "New"}
      </Txt>
      <View style={{ flex: 1, height: 1, backgroundColor: t.c.line2 }} />
    </View>
  );
}

export function ReadLine({ label }: { label: string }) {
  return (
    <View accessibilityLabel={label} style={{ alignItems: "flex-end", paddingTop: 6 }}>
      <Txt variant="caption" tone="ink3" align="right" style={{ maxWidth: 296 }}>
        {label}
      </Txt>
    </View>
  );
}

export function NoticeRow({ notice, onAction }: { notice: RoomNotice; onAction: (id: string) => void }) {
  return (
    <View accessibilityRole="alert" style={{ gap: 6, marginLeft: space.textIndent }}>
      <Txt variant="callout" tone="ink2">
        {notice.text}
      </Txt>
      {notice.actionLabel && notice.actionId ? <TextButton label={notice.actionLabel} onPress={() => onAction(notice.actionId!)} style={{ alignSelf: "flex-start" }} /> : null}
    </View>
  );
}
