// Ownership: The playground tab — the screen lives in src/screens.
import { RequireRoom } from "../../src/components/RequireRoom";
import { PlaygroundScreen } from "../../src/screens/PlaygroundScreen";
export { RouteError as ErrorBoundary } from "../../src/components/RoomBoundary";

export default function PlaygroundTab() {
  return (
    <RequireRoom>
      <PlaygroundScreen />
    </RequireRoom>
  );
}
