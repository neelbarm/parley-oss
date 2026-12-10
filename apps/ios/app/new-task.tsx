// Ownership: New task sheet route. `?from=<message id>` starts it from a message ("Make a task from this").
import { useLocalSearchParams } from "expo-router";
import { RequireRoom } from "../src/components/RequireRoom";
import { NewTaskSheet } from "../src/screens/NewTaskSheet";
export { RouteError as ErrorBoundary } from "../src/components/RoomBoundary";

export default function NewTaskRoute() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  return (
    <RequireRoom>
      <NewTaskSheet from={from ?? null} />
    </RequireRoom>
  );
}
