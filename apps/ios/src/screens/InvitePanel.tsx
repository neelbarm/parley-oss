// Ownership: The invite list (DESIGN-V4 §9.14), shared by the Invite sheet and the Agents tab's first run. A list, not
// tiles: each agent's key (grey until its hello arrives), light, one sentence and at most one well action; Host built in;
// "Other agent" for anything that speaks MCP or HTTPS. Setup pushes over the tab bar.
import { PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { Dot } from "../components/ui/Dot";
import { SeatRow, WellAction } from "../components/identity/SeatRow";
import { Enter } from "../components/ui/Enter";
import { Panel } from "../components/ui/Sheet";
import { Txt } from "../components/ui/Txt";
import { useRoom } from "../data/RoomContext";
import type { AgentRow } from "../data/types";
import { agentStatus, dotOfSeat, inviteSentence, seatFor } from "../room/agentStatus";
import { INVITE_COPY, INVITE_ORDER } from "../room/inviteCopy";
import { useTheme } from "../theme/ThemeProvider";
import { hueFor } from "../theme/theme";

function helloTime(row: AgentRow, messages: { author: string; createdAt: number }[]): number | null {
  for (let i = 0; i < messages.length; i++) if (messages[i]!.author === row.handle) return messages[i]!.createdAt;
  return null;
}

export function InvitePanel() {
  const t = useTheme();
  const router = useRouter();
  const { state } = useRoom();
  const [other, setOther] = useState(false);
  const rowFor = (h: AgentHandle | "host") => state.agents.find((a) => a.handle === h);
  const freeSeats = INVITE_ORDER.filter((h) => {
    const r = rowFor(h);
    return r && agentStatus(r) === "new";
  });
  const host = rowFor("host");
  const setup = (h: AgentHandle) => router.push({ pathname: "/invite/[handle]", params: { handle: h } });

  return (
    <>
      <Panel>
        {INVITE_ORDER.map((h) => {
          const row = rowFor(h);
          const seat = seatFor(row, state.live, state.hostEnabled);
          const status = row ? agentStatus(row) : "new";
          const sentence = row ? inviteSentence(row, helloTime(row, state.messages)) : "Not set up";
          const pingOnly = INVITE_COPY[h].pingOnly && row?.mode !== "connected";
          const action = status === "waiting" ? "Open" : status === "new" || (pingOnly && status === "ping") ? "Set up" : null;
          return (
            <SeatRow
              key={h}
              name={PARTICIPANT_DEFAULTS[h].displayName}
              sentence={sentence}
              onPress={() => setup(h)}
              seat={<Dot color={hueFor(t, h)} shape={dotOfSeat(seat).shape} />}
              action={action ? <WellAction label={action} onPress={() => setup(h)} /> : undefined}
            />
          );
        })}
        {host ? (
          <SeatRow
            name="Host"
            sentence="Built in. Nothing to set up."
            seat={<Dot color={hueFor(t, "host")} shape={state.hostEnabled ? "solid" : "dim"} />}
          />
        ) : null}
        <SeatRow
          last
          name="Other agent"
          sentence="Anything that speaks MCP or HTTPS"
          onPress={() => setOther((v) => !v)}
          seat={<Dot color={t.c.ink3} shape="ring" />}
          action={<WellAction label="Set up" onPress={() => setOther((v) => !v)} />}
        />
      </Panel>
      {other ? (
        <Enter kind="fade">
          <Panel padded>
            <Txt variant="callout" tone="ink2">
              Parley has four seats. Give another agent a free seat and it uses the same one-paste setup.
            </Txt>
            {freeSeats.length ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
                {freeSeats.map((h) => (
                  <WellAction key={h} label={`Use ${PARTICIPANT_DEFAULTS[h].displayName}'s seat`} onPress={() => setup(h)} />
                ))}
              </View>
            ) : (
              <Txt variant="caption" tone="ink3" style={{ marginTop: 8 }}>
                Every seat is set up. Setting a seat up again, from its … menu in People, revokes the old key first.
              </Txt>
            )}
          </Panel>
        </Enter>
      ) : null}
      <Txt variant="caption" tone="ink3">
        A dot stays dim until its agent says hello. Then it takes the agent's colour.
      </Txt>
    </>
  );
}
