// Ownership: People (DESIGN-V4 §9.13) as the Agents tab's list: rows on the solid panel — key 34 with its
// light, name, one status sentence, and either a 32 well "…" (Pause, how it hears you, Set up again, Remove) or one text
// action ("Resume"). Host is built in. Every agent is listed: they are shared across rooms.
import { PARTICIPANT_DEFAULTS, type AgentHandle, type ParticipantMode } from "@parley/core";
import { useRouter } from "expo-router";
import { View } from "react-native";
import { Icon } from "../components/icons/Icon";
import { Dot } from "../components/ui/Dot";
import { SeatRow, WellAction } from "../components/identity/SeatRow";
import { AppMenu } from "../components/ui/AppMenu";
import { Panel } from "../components/ui/Sheet";
import { useUi } from "../components/ui/UiProvider";
import { useRoom } from "../data/RoomContext";
import { haptics } from "../lib/haptics";
import { revokeAgentKeys } from "../room/copySetup";
import { dotOfSeat, peopleSentence, seatFor } from "../room/agentStatus";
import { INVITE_ORDER } from "../room/inviteCopy";
import { useTheme } from "../theme/ThemeProvider";
import { hueFor } from "../theme/theme";

const MODES: { id: ParticipantMode; title: string }[] = [
  { id: "connected", title: "Hears the room directly" },
  { id: "ping", title: "Ping only" },
  { id: "paste", title: "Paste only" },
];

/** `members`: the sheet opened from a room lists that room's members; the Agents tab passes nothing and lists every agent. */
export function PeoplePanel({ members }: { members?: readonly string[] }) {
  const t = useTheme();
  const ui = useUi();
  const router = useRouter();
  const { state, actions } = useRoom();
  // The Agents tab lists every agent (they are shared across rooms), not one room's members.
  const ordered = INVITE_ORDER.filter((h) => !members || members.includes(h))
    .map((h) => state.agents.find((a) => a.handle === h))
    .filter((a) => a !== undefined);
  // Thinking agents lead the list, as in the mock; otherwise the stack order.
  const agents = [...ordered.filter((a) => state.live.some((l) => l.author === a.handle)), ...ordered.filter((a) => !state.live.some((l) => l.author === a.handle))];
  const host = !members || members.includes("host") ? state.agents.find((a) => a.handle === "host") : undefined;
  const makerName = state.maker === "host" ? "Host" : PARTICIPANT_DEFAULTS[state.maker].displayName;

  const remove = async (handle: AgentHandle) => {
    const name = PARTICIPANT_DEFAULTS[handle].displayName;
    const ok = await ui.confirm({ title: `Remove ${name}?`, message: `${name}'s keys stop working at once. You can invite it again any time.`, confirmLabel: `Remove ${name}`, destructive: true });
    if (!ok) return;
    const done = await revokeAgentKeys(handle, actions);
    ui.toast(done ? `${name} removed` : `Couldn't remove ${name}. Try again.`);
  };

  return (
    <>
      <Panel>
        {agents.map((a) => {
          const handle = a.handle as AgentHandle;
          const seat = seatFor(a, state.live, state.hostEnabled);
          const sentence = peopleSentence(a, state.live, state.hostEnabled, makerName);
          return (
            <SeatRow
              key={handle}
              name={a.displayName}
              sentence={sentence}
              seat={<Dot color={hueFor(t, handle)} shape={dotOfSeat(seat).shape} />}
              action={
                a.paused ? (
                  <WellAction label="Resume" onPress={() => actions.setAgentPaused(handle, false)} />
                ) : (
                  <AppMenu
                    accessibilityLabel={`${a.displayName} options`}
                    items={[
                      { id: "pause", title: `Pause ${a.displayName}`, icon: "pause" },
                      { id: "mode", title: "How it hears you", icon: "user-plus", children: MODES.map((m) => ({ id: `mode:${m.id}`, title: m.title, checked: a.mode === m.id })) },
                      { id: "setup", title: a.activeTokens ? "Set up again" : "Set up", icon: "refresh" },
                      ...(a.activeTokens ? [{ id: "remove", title: `Remove ${a.displayName}`, icon: "trash" as const }] : []),
                    ]}
                    onSelect={(id) => {
                      if (id === "pause") actions.setAgentPaused(handle, true);
                      else if (id.startsWith("mode:")) {
                        haptics.selection();
                        actions.setAgentMode(handle, id.slice(5) as ParticipantMode);
                      } else if (id === "setup") router.push({ pathname: "/invite/[handle]", params: { handle } });
                      else if (id === "remove") void remove(handle);
                    }}
                  >
                    <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                      <Icon name="more" size={18} color={t.c.ink3} />
                    </View>
                  </AppMenu>
                )
              }
            />
          );
        })}
        {host ? (
          <SeatRow
            last
            name="Host"
            sentence={peopleSentence(host, state.live, state.hostEnabled, makerName)}
            seat={<Dot color={hueFor(t, "host")} shape={dotOfSeat(seatFor(host, state.live, state.hostEnabled)).shape} />}
          />
        ) : null}
      </Panel>
    </>
  );
}
