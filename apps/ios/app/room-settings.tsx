// Ownership: Room settings (DESIGN-V4 §9.17), from the room's title — rename, purpose, members (the same rows as New
// room), Pause this room, and Archive room (a plain confirm; absent for Main). The body is keyed by the room id and
// starts from the room as it was when opened, so a live update elsewhere never wipes what the owner is typing.
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Switch, View } from "react-native";
import { MemberRows } from "../src/components/rooms/MemberRows";
import { RoomFields } from "../src/components/rooms/RoomFields";
import { Button, TextButton } from "../src/components/ui/Buttons";
import { Group, Panel, Row, Sheet } from "../src/components/ui/Sheet";
import { PressableScale } from "../src/components/ui/PressableScale";
import { Txt } from "../src/components/ui/Txt";
import { useUi } from "../src/components/ui/UiProvider";
import { RequireRoom } from "../src/components/RequireRoom";
import { useRoom } from "../src/data/RoomContext";
import { useRooms } from "../src/data/RoomsContext";
import { canCreateRoom, cleanMembers, type RoomMember } from "../src/data/rooms";
import { useLedgerState, useSuggestBackend } from "../src/data/suggest/SuggestContext";
import { ledgerSwitchLine } from "../src/suggest/model";
import { haptics } from "../src/lib/haptics";
import { useTheme } from "../src/theme/ThemeProvider";
export { RouteError as ErrorBoundary } from "../src/components/RoomBoundary";

export default function RoomSettingsRoute() {
  return (
    <RequireRoom>
      <KeyedRoomSettings />
    </RequireRoom>
  );
}

/** The body is keyed by the room it was opened for, so it never carries one room's edits into another. */
function KeyedRoomSettings() {
  const { state } = useRoom();
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <RoomSettings key={id ?? state.roomKey} />;
}

function sameMembers(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

function RoomSettings() {
  const t = useTheme();
  const router = useRouter();
  const ui = useUi();
  const { state, actions } = useRoom();
  const { rooms, actions: roomsApi } = useRooms();
  // Starts from the room as it was when the sheet opened; nothing later overwrites the owner's edits.
  // It also remembers which room it opened for: Save, Archive and Pause only ever touch that room.
  const [start] = useState(() => ({ name: state.roomName, purpose: state.purpose ?? "", members: cleanMembers(state.members), roomId: state.roomId, isMain: state.isMain }));
  const [name, setName] = useState(start.name);
  const [purpose, setPurpose] = useState(start.purpose);
  const [members, setMembers] = useState<RoomMember[]>(start.members);
  const [busy, setBusy] = useState(false);
  // Main's id may only arrive after the sheet opened; any other room is the one it opened for.
  const roomId = start.roomId ?? (start.isMain ? state.roomId : null);
  const moved = start.isMain ? !state.isMain : state.roomId !== start.roomId;
  const changed = name.trim() !== start.name || purpose.trim() !== start.purpose.trim() || !sameMembers(members, start.members);
  // The same rule as New room: a name and at least one agent.
  const valid = canCreateRoom(name, purpose, members);

  const save = async () => {
    if (!roomId || !changed || !valid || busy) return;
    setBusy(true);
    try {
      await roomsApi.update(roomId, {
        ...(name.trim() !== start.name ? { name } : {}),
        ...(purpose.trim() !== start.purpose.trim() ? { purpose: purpose.trim() ? purpose : null } : {}),
        ...(!sameMembers(members, start.members) ? { members } : {}),
      });
      haptics.success();
      router.back();
    } catch (err) {
      setBusy(false);
      ui.toast(err instanceof Error ? err.message : "Couldn't save that. Try again.");
    }
  };

  const archive = async () => {
    if (!roomId) return;
    const ok = await ui.confirm({
      title: `Archive ${state.roomName}?`,
      message: "It leaves the list. Its messages and documents stay, and you can bring it back from Archived.",
      confirmLabel: "Archive",
    });
    if (!ok) return;
    try {
      // The room screen sees it archived and takes everything back to the list (this sheet included), once.
      await roomsApi.archive(roomId);
    } catch (err) {
      ui.toast(err instanceof Error ? err.message : "Couldn't archive the room. Try again.");
    }
  };

  if (moved) {
    // The room under this sheet changed (it was archived, or the app moved on): nothing here may act on the new room.
    return (
      <Sheet title="Room settings" subtitle="This room is no longer open. Close this and open its settings again.">
        <View />
      </Sheet>
    );
  }

  // Done with edits still showing "Save changes" must not throw them away without a word.
  const done = async () => {
    if (changed && !(await ui.confirm({ title: "Discard your changes?", message: "What you edited here hasn't been saved.", confirmLabel: "Discard" }))) return;
    router.back();
  };

  return (
    <Sheet
      title={state.roomName}
      onDone={() => void done()}
      subtitle="Who is in this room and what it's for."
      footer={changed ? <Button label="Save changes" align="stretch" busy={busy} disabled={!valid || busy} onPress={() => void save()} /> : undefined}
    >
      <Panel>
        <RoomFields name={name} purpose={purpose} onName={setName} onPurpose={setPurpose} />
      </Panel>
      <Group title="Members" footer={valid || !name.trim() ? "At least one agent stays in the room." : "Keep at least one agent in the room."}>
        <MemberRows value={members} onChange={setMembers} />
      </Group>
      <LedgerGroup />
      <Group footer="While a room is paused, its agents can't post. You can still write notes.">
        <Row last>
          <View style={{ flex: 1 }}>
            <Txt variant="label">Pause this room</Txt>
          </View>
          <Switch
            accessibilityLabel="Pause this room"
            value={state.roomPaused}
            onValueChange={actions.setRoomPaused}
            trackColor={{ true: t.c.ink1, false: t.c.s2 }}
            thumbColor={t.isDark && state.roomPaused ? t.c.ground : undefined}
            ios_backgroundColor={t.c.s2}
          />
        </Row>
      </Group>
      <View style={{ paddingHorizontal: 16, gap: 22, flexDirection: "row" }}>
        {state.isMain ? null : <TextButton label="Archive room" onPress={() => void archive()} />}
        {rooms.rooms.length <= 1 ? (
          <TextButton
            label="New room"
            onPress={() => {
              router.back();
              setTimeout(() => router.push("/new-room"), 350);
            }}
          />
        ) : null}
      </View>
    </Sheet>
  );
}

/** The room's ledger (13.6): "Open ledger" when it is on, and the switch that says whether agents read it. Nothing is read until this screen is open. */
function LedgerGroup() {
  const t = useTheme();
  const ui = useUi();
  const router = useRouter();
  const { state } = useRoom();
  const backend = useSuggestBackend();
  const roomId = state.roomId;
  const ledger = useLedgerState(backend ? roomId : null);
  if (!backend || !roomId || ledger === undefined) return null;
  const on = Boolean(ledger?.enabled && ledger.artifactId);
  const set = async (next: boolean) => {
    try {
      await backend.setLedger(roomId, next);
    } catch (e) {
      ui.toast(e instanceof Error && e.message ? e.message : "That did not save. Try again.");
    }
  };
  return (
    <Group title="Ledger" footer={on ? `On. Agents in ${state.roomName} get the ledger each time they check in.` : ledgerSwitchLine(false, state.roomName, 0)}>
      {on && ledger?.artifactId ? (
        <Row>
          <PressableScale testID="open-ledger" accessibilityRole="button" accessibilityLabel="Open ledger" onPress={() => router.push({ pathname: "/live/[id]", params: { id: ledger.artifactId! } } as never)} visualSize={{ height: 44 }} style={{ flex: 1, minHeight: 44, justifyContent: "center" }}>
            <Txt variant="label">Open ledger</Txt>
          </PressableScale>
        </Row>
      ) : null}
      <Row last>
        <View style={{ flex: 1 }}>
          <Txt variant="label">Agents read the ledger</Txt>
        </View>
        <Switch accessibilityLabel="Agents read the ledger" value={on} onValueChange={(v) => void set(v)} trackColor={{ true: t.c.ink1, false: t.c.s2 }} thumbColor={t.isDark && on ? t.c.ground : undefined} ios_backgroundColor={t.c.s2} />
      </Row>
    </Group>
  );
}
