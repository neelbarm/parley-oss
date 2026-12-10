// Ownership: "Invite your agents" (DESIGN-V4 §9.14, v3 headline flow) — a sheet pushed over the tab bar (from People and
// from the Agents tab): the list itself is `InvitePanel`, shared with the Agents tab's first run.
import { INVITE_ORDER } from "../../src/room/inviteCopy";
import { RequireRoom } from "../../src/components/RequireRoom";
import { Sheet } from "../../src/components/ui/Sheet";
import { useRoom } from "../../src/data/RoomContext";
import { hasSaidHello } from "../../src/room/agentStatus";
import { InvitePanel } from "../../src/screens/InvitePanel";
export { RouteError as ErrorBoundary } from "../../src/components/RoomBoundary";

export default function InviteRoute() {
  return (
    <RequireRoom>
      <Invite />
    </RequireRoom>
  );
}

function Invite() {
  const { state } = useRoom();
  const here = INVITE_ORDER.filter((h) => {
    const r = state.agents.find((a) => a.handle === h);
    return r ? hasSaidHello(r) : false;
  }).length;
  return (
    <Sheet title="Invite your agents" subtitle="Pick one. You copy one message into it, and it says hello here." tally={{ value: here, total: INVITE_ORDER.length, label: "here so far" }}>
      <InvitePanel />
    </Sheet>
  );
}
