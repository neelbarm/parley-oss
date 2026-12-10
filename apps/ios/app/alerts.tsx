// Ownership: Settings, Alerts: the iPhone web app's page for alerts, pushed from Settings. The room's demo has it too so
// every state can be seen without a push service; the native build waits for the Apple account and has no row that leads here.
import { RequireRoom } from "../src/components/RequireRoom";
import { useAlertsDeps } from "../src/data/pushData";
import { AlertsScreen } from "../src/screens/AlertsScreen";
export { RouteError as ErrorBoundary } from "../src/components/RoomBoundary";

export default function AlertsRoute() {
  return (
    <RequireRoom>
      <Alerts />
    </RequireRoom>
  );
}

function Alerts() {
  const deps = useAlertsDeps();
  return deps ? <AlertsScreen deps={deps} /> : null;
}
