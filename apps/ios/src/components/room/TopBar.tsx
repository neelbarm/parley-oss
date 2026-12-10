// Ownership: Room header and presence row (iPhone): one glass bar — the status bar, then a 44 px row (back, the room's
// name in `headline` as a menu, Search, More), then the 28 px presence row: each member as a 6 px dot and its name in `caption` 500
// (ink 2, or ink 1 while reading or holding the floor), 14 apart from the 16 px gutter. Tapping the name opens room settings;
// tapping the presence row opens People. If the names overflow the row scrolls sideways; it never wraps or truncates a name.
import { PARTICIPANT_DEFAULTS } from "@parley/core";
import { useRouter } from "expo-router";
import { ScrollView, View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRoom } from "../../data/RoomContext";
import { dotOfSeat, seatFor } from "../../room/agentStatus";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor, space } from "../../theme/theme";
import { Bar } from "../ui/Bar";
import { IconButton } from "../ui/Buttons";
import { Dot } from "../ui/Dot";
import { PressableScale } from "../ui/PressableScale";
import { AppMenu } from "../ui/AppMenu";
import { Txt } from "../ui/Txt";

const STACK = ["muse", "instinct", "duet", "dots", "host"] as const;
/** Find in a room moves to the room-title menu. */
export const TITLE_MENU = [
  { id: "settings", title: "Room settings", icon: "settings" as const },
  { id: "find", title: "Find in Playground", icon: "search" as const },
];
/** The dateline, "Tuesday, 8 December" (en-GB) or "Tuesday, December 8" (en-US): the system locale's own order, one
 * formatter on every platform (QA M-A 5). */
const DATELINE = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
export function dateline(ts: number): string {
  return DATELINE.format(new Date(ts));
}

/** One calm sentence for the room's connection or pause state (§9.16); null when all is well. */
export function useStatusSentence(): string | null {
  const { state } = useRoom();
  // Only messages still waiting will send; a failed one has its own "Didn't send" line.
  const queued = state.outbox.items.filter((i) => i.status === "pending").length;
  if (state.connection === "offline") {
    return queued ? `You're offline. ${queued} ${queued === 1 ? "message" : "messages"} will send when you're back.` : "You're offline. New messages arrive when you're back.";
  }
  if (state.connection === "connecting") return "Connecting to the room…";
  if (state.roomPaused) return "The room is paused. Agents won't reply until you resume it.";
  return null;
}

export function TopBar({ onHeight, onBack }: { onHeight?: (h: number) => void; onBack?: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { state } = useRoom();
  // The row shows who is in this room (Main: everyone).
  const stack = STACK.filter((m) => state.members.includes(m));
  const openMenu = (id: string) => {
    if (id === "settings") router.push(`/room-settings?id=${encodeURIComponent(state.roomKey)}`);
    else if (id === "find") router.dismissTo({ pathname: "/playground", params: { find: "1" } });
  };
  return (
    <Bar
      edge="top"
      testID="room-bar"
      style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 5, paddingTop: insets.top }}
    >
      <View
        onLayout={(e: LayoutChangeEvent) => onHeight?.(e.nativeEvent.layout.height + insets.top)}
      >
        <View style={{ height: space.navBar, flexDirection: "row", alignItems: "center", paddingLeft: onBack ? 4 : space.gutter, paddingRight: 8, gap: 2 }}>
          {onBack ? <IconButton icon="chevron-left" label="All rooms" iconSize={24} active onPress={onBack} /> : null}
          <AppMenu accessibilityLabel={`${state.roomName}, room menu`} items={TITLE_MENU} onSelect={openMenu} style={{ flex: 1, minHeight: 44, justifyContent: "center", paddingLeft: onBack ? 0 : 0 }}>
            <Txt variant="headline" accessibilityRole="header" numberOfLines={1}>
              {state.roomName}
            </Txt>
          </AppMenu>
          <IconButton icon="search" label="Find in Playground" onPress={() => openMenu("find")} />
          <IconButton icon="more" label="Room settings" onPress={() => openMenu("settings")} />
        </View>
        <PressableScale accessibilityLabel="People and agents" onPress={() => router.push("/people")} minHit={44} visualSize={{ height: space.presenceRow }} style={{ height: space.presenceRow }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} scrollEnabled contentContainerStyle={{ alignItems: "center", gap: 14, paddingHorizontal: space.gutter, paddingBottom: 4, minWidth: "100%" }} style={{ height: space.presenceRow }}>
            {stack.map((m) => {
              const row = state.agents.find((a) => a.handle === m);
              const seat = seatFor(row, state.live, state.hostEnabled);
              const dot = dotOfSeat(seat);
              return (
                <View key={m} testID={`presence-${m}`} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Dot color={hueFor(t, m)} shape={dot.shape} px={6} />
                  <Txt variant="caption" weight={500} numberOfLines={1} tone={dot.nameInk === 1 ? "ink1" : "ink2"}>
                    {PARTICIPANT_DEFAULTS[m].displayName}
                  </Txt>
                </View>
              );
            })}
          </ScrollView>
        </PressableScale>
      </View>
    </Bar>
  );
}
