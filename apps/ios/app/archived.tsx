// Ownership: Archived rooms (DESIGN-V4 §9.17) — read-only rows (name, then the last line with its bare mark) and one
// well action, "Unarchive". Nothing is deleted; archiving only takes a room off the list.
import { PARTICIPANT_DEFAULTS } from "@parley/core";
import { View } from "react-native";
import { WellAction } from "../src/components/identity/SeatRow";
import { Dot } from "../src/components/ui/Dot";
import { Panel, Sheet } from "../src/components/ui/Sheet";
import { Txt } from "../src/components/ui/Txt";
import { useUi } from "../src/components/ui/UiProvider";
import { RequireRoom } from "../src/components/RequireRoom";
import { useRooms } from "../src/data/RoomsContext";
import { roomPreview } from "../src/data/rooms";
import { useTheme } from "../src/theme/ThemeProvider";
import { hueFor } from "../src/theme/theme";
export { RouteError as ErrorBoundary } from "../src/components/RoomBoundary";

export default function ArchivedRoute() {
  return (
    <RequireRoom>
      <Archived />
    </RequireRoom>
  );
}

function Archived() {
  const t = useTheme();
  const ui = useUi();
  const { rooms, actions } = useRooms();
  const list = rooms.archived;
  return (
    <Sheet title="Archived" subtitle="Rooms you put away. Their messages and documents are kept.">
      <Panel>
        {list.length === 0 ? (
          <Txt variant="body" tone="ink2" style={{ paddingVertical: 14 }}>
            Nothing archived.
          </Txt>
        ) : (
          list.map((r, i) => {
            const p = roomPreview({ ...r, paused: false });
            const who = p.author && p.author !== "owner" ? PARTICIPANT_DEFAULTS[p.author].displayName : "You";
            return (
              <View key={r.id} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, borderBottomWidth: i === list.length - 1 ? 0 : 1, borderBottomColor: t.c.hairline }}>
                <View accessible accessibilityLabel={`${r.name}. ${who}: ${p.text}`} style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <Txt variant="label" weight={600} numberOfLines={1}>
                    {r.name}
                  </Txt>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    {p.author && p.author !== "owner" ? <Dot color={hueFor(t, p.author)} px={6} /> : null}
                    <Txt variant="body" tone="ink2" numberOfLines={1} style={{ flex: 1, fontSize: 14, lineHeight: 19 }}>
                      {p.text}
                    </Txt>
                  </View>
                </View>
                <WellAction
                  label="Unarchive"
                  onPress={() =>
                    void actions
                      .unarchive(r.id)
                      .then(() => ui.toast(`${r.name} is back in the list`))
                      .catch((err: unknown) => ui.toast(err instanceof Error ? err.message : "Couldn't bring the room back. Try again."))
                  }
                />
              </View>
            );
          })
        )}
      </Panel>
    </Sheet>
  );
}
