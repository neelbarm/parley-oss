// Ownership: People (DESIGN-V4 §9.13) as a sheet — opened from a room's key stack and from Settings, pushed over
// everything. The same list is the Agents tab's body (`PeoplePanel`); this wraps it with the sheet header and Settings.
import { INVITE_ORDER } from "../src/room/inviteCopy";
import { useRouter } from "expo-router";
import { View } from "react-native";
import { Icon } from "../src/components/icons/Icon";
import { PressableScale } from "../src/components/ui/PressableScale";
import { Sheet } from "../src/components/ui/Sheet";
import { Txt } from "../src/components/ui/Txt";
import { RequireRoom } from "../src/components/RequireRoom";
import { useRoom } from "../src/data/RoomContext";
import { hasSaidHello } from "../src/room/agentStatus";
import { PeoplePanel } from "../src/screens/PeoplePanel";
import { useTheme } from "../src/theme/ThemeProvider";
import { PARTICIPANT_DEFAULTS } from "@parley/core";
export { RouteError as ErrorBoundary } from "../src/components/RoomBoundary";

export default function PeopleRoute() {
  return (
    <RequireRoom>
      <People />
    </RequireRoom>
  );
}

function People() {
  const t = useTheme();
  const router = useRouter();
  const { state } = useRoom();
  const connected = INVITE_ORDER.filter((h) => {
    const a = state.agents.find((x) => x.handle === h);
    return a ? hasSaidHello(a) : false;
  }).length;
  const makerName = state.maker === "host" ? "Host" : PARTICIPANT_DEFAULTS[state.maker].displayName;
  return (
    <Sheet title="People" subtitle={state.isMain ? "Who is in the room and how each one hears you." : `Who is in ${state.roomName} and how each one hears you.`} tally={{ value: connected, total: INVITE_ORDER.length, label: "agents connected" }}>
      <PeoplePanel members={state.members} />
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, gap: 12 }}>
        <Txt variant="caption" tone="ink3" style={{ flex: 1 }}>
          {state.hostEnabled ? "Host makes documents when you ask. It never posts on its own." : `Host is off. ${makerName} makes documents now.`}
        </Txt>
        <PressableScale accessibilityLabel="Settings" onPress={() => router.push("/settings")} minHit={44} visualSize={{ height: 32, width: 90 }} style={{ height: 32, paddingHorizontal: 13, borderRadius: 16, backgroundColor: t.c.s2, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name="settings" size={15} color={t.c.ink2} />
          <Txt variant="button" style={{ fontSize: 13.5, lineHeight: 16 }}>
            Settings
          </Txt>
        </PressableScale>
      </View>
    </Sheet>
  );
}
