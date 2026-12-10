// Ownership: Room states: the empty room is left-aligned at the gutter (title in `bodyStrong`, one `callout`
// sentence in ink 3, at most one secondary button; no illustration), loading is three skeleton rows, and "Latest" lives in the
// scroll-to-bottom control of CapsuleSlot.
import { useRouter } from "expo-router";
import { View } from "react-native";
import { space } from "../../theme/theme";
import { Button } from "../ui/Buttons";
import { Enter } from "../ui/Enter";
import { SkeletonBar } from "../ui/Skeleton";
import { Txt } from "../ui/Txt";

export const EMPTY_ROOM = {
  title: "Nobody's here yet.",
  body: "Invite Muse, Instinct, Duet and Dots. Each one takes a single copy and paste, then says hello here.",
  action: "Invite your agents",
} as const;

export function EmptyRoom() {
  const router = useRouter();
  return (
    <Enter kind="fade" style={{ paddingHorizontal: space.gutter, paddingTop: 4, gap: 4, alignItems: "flex-start" }}>
      <Txt variant="bodyStrong" accessibilityRole="header">
        {EMPTY_ROOM.title}
      </Txt>
      <Txt variant="callout" tone="ink3" style={{ maxWidth: 320 }}>
        {EMPTY_ROOM.body}
      </Txt>
      <Button label={EMPTY_ROOM.action} icon="user-plus" onPress={() => router.push("/invite")} style={{ marginTop: 12 }} />
    </Enter>
  );
}

/** Nothing cached yet: three skeleton rows (a header bar over text bars), no shimmer. */
export function OpeningRoom() {
  return (
    <View accessibilityLabel="Opening the room" accessibilityLiveRegion="polite" style={{ flex: 1, justifyContent: "flex-end", paddingHorizontal: space.gutter, paddingBottom: 18, gap: 28 }}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ gap: 10 }}>
          <SkeletonBar width={96} />
          <View style={{ marginLeft: space.textIndent, gap: 8 }}>
            <SkeletonBar width="100%" />
            <SkeletonBar width="92%" />
            <SkeletonBar width="60%" />
          </View>
        </View>
      ))}
    </View>
  );
}
