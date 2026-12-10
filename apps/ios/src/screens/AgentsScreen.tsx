// Ownership: The Agents place on iPhone — title "Agents", the agent rows (the dot in its
// state, the name in `bodyStrong`, the sentence in `label` ink 2) and a "Setup" group of 48 px rows with an 18 px icon in ink 2:
// Invite an agent, Connections, Settings. With nobody set up it opens on "Invite your agents" and the invite list (a dot stays dim
// until its agent says hello). Room rules are WEB4.
import { useRouter } from "expo-router";
import { View } from "react-native";
import { EmptyState } from "../components/places/EmptyState";
import { PlacePage } from "../components/places/PlacePage";
import { Icon, type AnyIconName } from "../components/icons/Icon";
import { PressableScale } from "../components/ui/PressableScale";
import { Group } from "../components/ui/Sheet";
import { Txt } from "../components/ui/Txt";
import { useRoom } from "../data/RoomContext";
import { hasSaidHello } from "../room/agentStatus";
import { INVITE_ORDER } from "../room/inviteCopy";
import { useTheme } from "../theme/ThemeProvider";
import { InvitePanel } from "./InvitePanel";
import { PeoplePanel } from "./PeoplePanel";
import { SectionLabel } from "./TodayScreen";

/** A Setup row: an 18 px icon in ink 2, the word in `body`, a chevron in ink 3 at the right, hairlines between. */
function SetupRow({ icon, label, onPress, last }: { icon: AnyIconName; label: string; onPress: () => void; last?: boolean }) {
  const t = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      minHit={44}
      pressedStyle={{ backgroundColor: t.c.pressed }}
      style={{ height: 48, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: last ? 0 : 1, borderBottomColor: t.c.hairline }}
    >
      <Icon name={icon} size={18} color={t.c.ink2} />
      <Txt variant="body" style={{ flex: 1 }}>
        {label}
      </Txt>
      <Icon name="chevron-right" size={16} color={t.c.ink3} />
    </PressableScale>
  );
}

export function AgentsScreen() {
  const router = useRouter();
  const { state } = useRoom();
  const anyHello = INVITE_ORDER.some((h) => {
    const row = state.agents.find((a) => a.handle === h);
    return row ? hasSaidHello(row) : false;
  });
  const firstRun = state.status === "ready" && !anyHello;
  return (
    <PlacePage testID="place-agents" title="Agents">
      {state.status !== "ready" ? null : firstRun ? (
        <View style={{ gap: 18 }}>
          <EmptyState testID="empty-agents" title="Invite your agents" sentence="Pick one. You copy one message into it, and it says hello here." />
          <InvitePanel />
        </View>
      ) : (
        <View style={{ marginTop: 8 }}>
          <Txt variant="callout" tone="ink3" style={{ marginBottom: 4 }}>
            Who is in your rooms, and when each one last came by.
          </Txt>
          <SectionLabel title="People" first />
          <PeoplePanel />
          <Txt variant="caption" tone="ink3" style={{ marginTop: 10 }}>
            {state.hostEnabled ? "A dot shows only what Parley has seen. A dim one is not a broken one." : "Host is off. Another agent makes documents now."}
          </Txt>
          <View style={{ marginTop: 24 }}>
          <Group title="Setup">
            <SetupRow icon="user-plus" label="Invite an agent" onPress={() => router.push("/invite")} />
            <SetupRow icon="plug" label="Connections" onPress={() => router.push("/connections")} />
            <SetupRow icon="settings" label="Settings" onPress={() => router.push("/settings")} last />
          </Group>
          </View>
        </View>
      )}
    </PlacePage>
  );
}
