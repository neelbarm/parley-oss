// Ownership: The today tab — the screen lives in src/screens.
import { RequireRoom } from "../../src/components/RequireRoom";
import { TodayScreen } from "../../src/screens/TodayScreen";
export { RouteError as ErrorBoundary } from "../../src/components/RoomBoundary";

export default function TodayTab() {
  return (
    <RequireRoom>
      <TodayScreen />
    </RequireRoom>
  );
}
