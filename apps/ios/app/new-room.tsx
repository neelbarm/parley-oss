// Ownership: New room sheet (DESIGN-V4 §9.17) — "New room", one sentence, Name, Purpose, then the members as rows with
// round checkboxes (Host on by default). "Create room" stays off until there is a name and at least one agent. No emoji
// or colour picker: colour stays speaker-only.
import { useRouter } from "expo-router";
import { useState } from "react";
import { MemberRows } from "../src/components/rooms/MemberRows";
import { RoomFields } from "../src/components/rooms/RoomFields";
import { Button } from "../src/components/ui/Buttons";
import { Group, Panel, Sheet } from "../src/components/ui/Sheet";
import { useUi } from "../src/components/ui/UiProvider";
import { RequireRoom } from "../src/components/RequireRoom";
import { useRooms } from "../src/data/RoomsContext";
import { canCreateRoom, type RoomMember } from "../src/data/rooms";
import { haptics } from "../src/lib/haptics";
export { RouteError as ErrorBoundary } from "../src/components/RoomBoundary";

export default function NewRoomRoute() {
  return (
    <RequireRoom>
      <NewRoom />
    </RequireRoom>
  );
}

function NewRoom() {
  const router = useRouter();
  const ui = useUi();
  const { actions } = useRooms();
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [members, setMembers] = useState<RoomMember[]>(["host"]);
  const [busy, setBusy] = useState(false);
  const valid = canCreateRoom(name, purpose, members);

  const create = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      const id = await actions.create({ name, ...(purpose.trim() ? { purpose } : {}), members });
      haptics.success();
      actions.open(id);
      router.back();
      // Push after the sheet has gone, never while it is still dismissing.
      setTimeout(() => router.push({ pathname: "/room/[id]", params: { id } }), 350);
    } catch (err) {
      setBusy(false);
      ui.toast(err instanceof Error ? err.message : "Couldn't create the room. Try again.");
    }
  };

  return (
    <Sheet
      title="New room"
      subtitle="Give it a name and pick who's in it."
      footer={<Button label="Create room" align="stretch" busy={busy} disabled={!valid || busy} onPress={() => void create()} />}
    >
      <Panel>
        <RoomFields name={name} purpose={purpose} onName={setName} onPurpose={setPurpose} autoFocus />
      </Panel>
      <Group title="Members" footer="At least one agent. Host makes documents when you ask.">
        <MemberRows value={members} onChange={setMembers} />
      </Group>
    </Sheet>
  );
}
