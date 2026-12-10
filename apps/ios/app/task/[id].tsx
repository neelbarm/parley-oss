// Ownership: The task page route. `?sendBack=1`, `?ping=1` and `?hand=1` open the matching control from a card or Today.
import { useLocalSearchParams } from "expo-router";
import { RequireRoom } from "../../src/components/RequireRoom";
import { TaskScreen } from "../../src/screens/TaskScreen";
export { RouteError as ErrorBoundary } from "../../src/components/RoomBoundary";

export default function TaskRoute() {
  const { id, sendBack, ping, hand } = useLocalSearchParams<{ id: string; sendBack?: string; ping?: string; hand?: string }>();
  return (
    <RequireRoom>
      <TaskScreen id={id} flags={{ sendBack: sendBack === "1", ping: ping === "1", hand: hand === "1" }} />
    </RequireRoom>
  );
}
