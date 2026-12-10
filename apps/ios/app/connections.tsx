// Ownership: Settings → Connections route (DESIGN-V4 §9.18). QA: `/connections?connection=<id>` or `?add=google-calendar`.
import { RequireRoom } from "../src/components/RequireRoom";
import { ConnectionsScreen } from "../src/screens/connections/ConnectionsScreen";
export { RouteError as ErrorBoundary } from "../src/components/RoomBoundary";

export default function ConnectionsRoute() {
  return (
    <RequireRoom>
      <ConnectionsScreen />
    </RequireRoom>
  );
}
