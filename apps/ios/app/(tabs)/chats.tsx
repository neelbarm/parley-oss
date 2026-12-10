// Ownership: The chats tab — the screen lives in src/screens.
import { RequireRoom } from "../../src/components/RequireRoom";
import { RoomListScreen } from "../../src/screens/RoomListScreen";
export { RouteError as ErrorBoundary } from "../../src/components/RoomBoundary";

export default function ChatsTab() {
  return (
    <RequireRoom>
      <RoomListScreen />
    </RequireRoom>
  );
}
