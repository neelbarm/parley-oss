// Ownership: The one strip above the composer and the scroll-to-bottom control (6.13). The slot is 32 px inside the
// dock and holds one thing at a time (now playing beats a suggestion; a menu hides both). The control is a 36 px circle on
// surface overlay with `elevation.overlay`, an 18 px arrow-down in ink 1, 12 above the dock at the right gutter, with a count
// badge when messages wait below. Reads playback itself so the time ticks re-render this strip only, never the room.
import type { ReactNode } from "react";
import { View } from "react-native";
import { usePlayback } from "../../media/player";
import { capsuleFor } from "../../room/capsuleSlot";
import { useTheme } from "../../theme/ThemeProvider";
import { Icon } from "../icons/Icon";
import { Badge } from "../ui/Badge";
import { Enter } from "../ui/Enter";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { elev } from "../ui/UiProvider";
import { NowPlaying, showsNowPlaying } from "./NowPlaying";

/** The round arrow to the end of the thread: 36 px, surface overlay, a count badge at its top right when unread waits below. */
export function LatestArrow({ count, onPress }: { count: number; onPress: () => void }) {
  const t = useTheme();
  return (
    <Enter kind="fade" exit>
      <PressableScale
        testID="latest-arrow"
        accessibilityLabel={count > 0 ? `Jump to ${count} new messages` : "Jump to latest"}
        onPress={onPress}
        visualSize={{ width: 36, height: 36 }}
        pressedStyle={{ backgroundColor: t.c.pressed }}
        style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.c.overlay, alignItems: "center", justifyContent: "center", ...elev(t.c.elev.overlay, t.c.line2) }}
      >
        <Icon name="arrow-down" size={18} color={t.c.ink1} />
        {count > 0 ? (
          <View style={{ position: "absolute", top: -6, right: -6 }}>
            <Badge count={count} px={16} />
          </View>
        ) : null}
      </PressableScale>
    </Enter>
  );
}

export function CapsuleSlot({ suggestion, menuOpen, latest, status }: { suggestion: ReactNode | null; menuOpen: boolean; latest: ReactNode | null; status?: string | null }) {
  const t = useTheme();
  const snap = usePlayback();
  const kind = capsuleFor({ nowPlaying: showsNowPlaying(snap), suggestion: suggestion !== null, menuOpen });
  if (!kind && !latest && !status) return null;
  return (
    <View testID="capsule-slot" pointerEvents="box-none">
      {status ? (
        <View accessibilityRole="alert" style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingTop: 8 }}>
          {status.startsWith("You're offline") || status.startsWith("Connecting") ? <Icon name="offline" size={16} color={t.c.warning} /> : null}
          <Txt variant="caption" tone="ink2" style={{ flexShrink: 1 }}>
            {status}
          </Txt>
        </View>
      ) : kind ? <View style={{ minHeight: 32, justifyContent: "center", paddingHorizontal: 16, paddingTop: 8 }}>{kind === "nowPlaying" ? <NowPlaying /> : suggestion}</View> : null}
      {latest ? <View style={{ position: "absolute", right: 16, bottom: "100%", marginBottom: 12 }}>{latest}</View> : null}
    </View>
  );
}
