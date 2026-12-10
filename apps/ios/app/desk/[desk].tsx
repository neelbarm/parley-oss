// Ownership: A desk page (Growth, News, Jobs), pushed above the tab bar. Anything else is not a desk.
import { DESKS, type Desk } from "@parley/core";
import { Redirect, useLocalSearchParams } from "expo-router";
import { RequireRoom } from "../../src/components/RequireRoom";
import { DeskScreen } from "../../src/screens/DeskScreen";
export { RouteError as ErrorBoundary } from "../../src/components/RoomBoundary";

export default function DeskRoute() {
  const { desk } = useLocalSearchParams<{ desk: string }>();
  if (!(DESKS as readonly string[]).includes(desk)) return <Redirect href="/today" />;
  return (
    <RequireRoom>
      <DeskScreen desk={desk as Desk} />
    </RequireRoom>
  );
}
