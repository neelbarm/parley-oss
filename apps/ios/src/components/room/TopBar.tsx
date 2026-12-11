// Ownership: Room header (v7 Graphite+): one bar — the status bar, then a 48 px row: back, the room's name in
// `headline` 16/600 as a menu with one `caption` line under it ("5 agents", and "blind ask open" while one is), the members' avatar
// stack, Search, More. The old presence row is gone: each avatar carries an 8 px status dot on its corner (a 2 px ring in the bar's
// colour), in the same states as before — thinking pulses green, connected is green, ping is an amber ring, paused is the dash,
// anything quiet is a dim grey. The stack is one button that opens People, and its label reads every member with its state.
import { PARTICIPANT_DEFAULTS } from "@parley/core";
import { useRouter } from "expo-router";
import { View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRoom } from "../../data/RoomContext";
import { dotOfSeat, peopleSentence, seatFor, type Seat } from "../../room/agentStatus";
import { useTheme } from "../../theme/ThemeProvider";
import { space, type Palette } from "../../theme/theme";
import { AvatarStack } from "../ui/Avatar";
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

/** The corner dot's colour for a seat: status colours keep their meanings. */
function statusColor(c: Palette, seat: Seat): string {
  switch (seat.light) {
    case "thinking":
    case "connected":
      return c.success;
    case "ping":
      return c.warning;
    default:
      return c.ink3;
  }
}

/** How many tiles the stack shows before "+n". */
const STACK_SHOWN = 3;
const urgency = (seat: Seat): number => (seat.light === "thinking" || seat.light === "ping" ? 3 : seat.light === "connected" ? 2 : 1);

export function TopBar({ onHeight, onBack }: { onHeight?: (h: number) => void; onBack?: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { state } = useRoom();
  // The row shows who is in this room (Main: everyone).
  const stack = STACK.filter((m) => state.members.includes(m));
  const makerName = state.maker === "host" ? "Host" : PARTICIPANT_DEFAULTS[state.maker].displayName;
  const seats = stack.map((m) => {
    const row = state.agents.find((a) => a.handle === m);
    return { m, row, seat: seatFor(row, state.live, state.hostEnabled) };
  });
  // Every member's state stays readable: the stack's label is the roster, each name with the People sheet's sentence.
  const roster = seats.map(({ m, row }) => `${PARTICIPANT_DEFAULTS[m].displayName}, ${row ? peopleSentence(row, state.live, state.hostEnabled, makerName) : "Not set up"}`).join(". ");
  const mark = (seat: Seat, id: string) => (
    <View key={id} testID={id} style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: t.c.barSolid, alignItems: "center", justifyContent: "center" }}>
      <Dot color={statusColor(t.c, seat)} shape={dotOfSeat(seat).shape} px={8} />
    </View>
  );
  const badges = Object.fromEntries(seats.slice(0, STACK_SHOWN).map(({ m, seat }) => [m, mark(seat, `presence-${m}`)]));
  // The members behind "+n": the chip carries the most urgent of their states (thinking or ping, then connected, then quiet).
  const hidden = seats.slice(STACK_SHOWN);
  const urgent = hidden.reduce<Seat | null>((best, { seat }) => (best === null || urgency(seat) > urgency(best) ? seat : best), null);
  const blindOpen = state.asks.some((a) => a.blind && !a.closedAt);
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
            <Txt testID="room-subtitle" variant="caption" tone="ink3" numberOfLines={1} style={{ fontSize: 12, lineHeight: 15 }}>
              {[`${stack.length} ${stack.length === 1 ? "agent" : "agents"}`, blindOpen ? "blind ask open" : null].filter(Boolean).join(" · ")}
            </Txt>
          </AppMenu>
          {/* The hidden members keep their presence marks in the tree (no size, nothing announced): the chip above draws their state. */}
          {hidden.map(({ m, seat }) => (
            <View key={m} {...{ "aria-hidden": true }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }}>
              {mark(seat, `presence-${m}`)}
            </View>
          ))}
          <PressableScale testID="room-presence" accessibilityRole="button" accessibilityLabel={`People and agents. ${roster}`} onPress={() => router.push("/people")} minHit={44} visualSize={{ height: 28 }} style={{ height: 44, justifyContent: "center", paddingHorizontal: 4, marginRight: 2 }}>
            <AvatarStack handles={stack} px={22} badges={badges} moreBadge={urgent ? mark(urgent, "presence-more") : null} testID="room-avatar-stack" />
          </PressableScale>
          <IconButton icon="search" label="Find in Playground" onPress={() => openMenu("find")} />
          <IconButton icon="more" label="Room settings" onPress={() => openMenu("settings")} />
        </View>
      </View>
    </Bar>
  );
}
