// Ownership: New map, board or list sheet route. `?kind=` picks the kind; `?from=<message ids>` starts a map from messages.
import { useLocalSearchParams } from "expo-router";
import { RequireRoom } from "../src/components/RequireRoom";
import { NewLiveSheet } from "../src/screens/NewLiveSheet";
import type { LiveKind } from "../src/data/live/types";
export { RouteError as ErrorBoundary } from "../src/components/RoomBoundary";

export default function NewLiveRoute() {
  const { kind, from } = useLocalSearchParams<{ kind?: string; from?: string }>();
  const k: LiveKind | null = kind === "board" || kind === "list" || kind === "map" ? kind : null;
  return (
    <RequireRoom>
      <NewLiveSheet kind={k} from={from ?? null} />
    </RequireRoom>
  );
}
