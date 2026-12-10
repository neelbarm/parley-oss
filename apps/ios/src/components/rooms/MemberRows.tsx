// Ownership: Room members as rows (DESIGN-V4 §9.17) — key 34 with its light, the name, one sentence and an 18 px round
// checkbox (the checklist box: 1.5 px ink 3 ring, ink 1 fill with a sheet tick when on). Host is listed like the rest.
import { PARTICIPANT_DEFAULTS } from "@parley/core";
import { View } from "react-native";
import { useRoom } from "../../data/RoomContext";
import type { RoomMember } from "../../data/rooms";
import { dotOfSeat, peopleSentence, seatFor } from "../../room/agentStatus";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { Dot } from "../ui/Dot";
import { SeatRow } from "../identity/SeatRow";
import { haptics } from "../../lib/haptics";

export const MEMBER_CHOICES: readonly RoomMember[] = ["muse", "instinct", "duet", "dots", "host"];


export function RoundCheck({ on }: { on: boolean }) {
  const t = useTheme();
  return (
    <View
      style={{
        width: 18,
        height: 18,
        borderRadius: 9,
        borderWidth: on ? 0 : 1.5,
        borderColor: t.c.ink3,
        backgroundColor: on ? t.c.ink1 : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {on ? <Icon name="check" size={11} color={t.c.s1} stroke={2.2} /> : null}
    </View>
  );
}

export function MemberRows({ value, onChange }: { value: readonly RoomMember[]; onChange: (next: RoomMember[]) => void }) {
  const t = useTheme();
  const { state } = useRoom();
  const makerName = state.maker === "host" ? "Host" : PARTICIPANT_DEFAULTS[state.maker].displayName;
  return (
    <View>
      {MEMBER_CHOICES.map((h, i) => {
        const on = value.includes(h);
        const row = state.agents.find((a) => a.handle === h);
        const seat = seatFor(row, [], state.hostEnabled);
        const name = PARTICIPANT_DEFAULTS[h].displayName;
        return (
          <SeatRow
            key={h}
            last={i === MEMBER_CHOICES.length - 1}
            name={name}
            sentence={row ? peopleSentence(row, [], state.hostEnabled, makerName) : "Not set up yet"}
            accessibilityLabel={name}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            onPress={() => {
              haptics.selection();
              onChange(on ? value.filter((x) => x !== h) : MEMBER_CHOICES.filter((x) => x === h || value.includes(x)));
            }}
            seat={<Dot color={hueFor(t, h)} shape={dotOfSeat(seat).shape} />}
            action={
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                <RoundCheck on={on} />
              </View>
            }
          />
        );
      })}
    </View>
  );
}
