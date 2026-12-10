// Ownership: The agents tab — the screen lives in src/screens.
import { RequireRoom } from "../../src/components/RequireRoom";
import { AgentsScreen } from "../../src/screens/AgentsScreen";
export { RouteError as ErrorBoundary } from "../../src/components/RoomBoundary";

export default function AgentsTab() {
  return (
    <RequireRoom>
      <AgentsScreen />
    </RequireRoom>
  );
}
