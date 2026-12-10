// Ownership: A map, board or list opened: one route for the three live kinds. A room's ledger is a list too; it is drawn by its own
// screen, chosen from the room list (`rooms.list` already carries `ledgerArtifactId`), so the choice costs no read.
import { useLocalSearchParams } from "expo-router";
import { RequireRoom } from "../../src/components/RequireRoom";
import { useRoomsMaybe } from "../../src/data/RoomsContext";
import { LedgerScreen } from "../../src/screens/LedgerScreen";
import { LiveScreen } from "../../src/screens/LiveScreen";
export { RouteError as ErrorBoundary } from "../../src/components/RoomBoundary";

export default function LiveRoute() {
  const { id, overlay, past, mode } = useLocalSearchParams<{ id: string; overlay?: string; past?: string; mode?: string }>();
  const rooms = useRoomsMaybe();
  const isLedger = Boolean(rooms?.rooms.rooms.some((r) => r.ledgerArtifactId && r.ledgerArtifactId === id));
  return (
    <RequireRoom>
      {isLedger ? (
        <LedgerScreen id={id} />
      ) : (
        <LiveScreen id={id} flags={{ overlay: overlay === "review" || overlay === "changes" ? overlay : undefined, past: past ? Number(past) : undefined, outline: mode === "outline", map: mode === "map" }} />
      )}
    </RequireRoom>
  );
}
