// Ownership: One room, pushed from the room list (DESIGN-V4 §9.17): the room's name in the top bar with a back chevron.
// It renders only once the current room is this one, so a screen never shows another room's messages for a frame.
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { View } from "react-native";
import { useUi } from "../../src/components/ui/UiProvider";
import { RequireRoom } from "../../src/components/RequireRoom";
import { useRoom } from "../../src/data/RoomContext";
import { useRooms } from "../../src/data/RoomsContext";
import { MAIN_KEY } from "../../src/data/rooms";
import { RoomScreen } from "../../src/screens/RoomScreen";
import { useTheme } from "../../src/theme/ThemeProvider";
export { RouteError as ErrorBoundary } from "../../src/components/RoomBoundary";

export default function RoomRoute() {
  return (
    <RequireRoom>
      <Room />
    </RequireRoom>
  );
}

function Room() {
  const t = useTheme();
  const ui = useUi();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { rooms, actions } = useRooms();
  const { state } = useRoom();
  const archived = rooms.archived.some((r) => r.id === id);
  const archivedRef = useRef(archived);
  archivedRef.current = archived;
  // Only one of the owner's rooms (or one the owner just made) is ever opened: an id typed into a link or left in a stale route is not.
  const known = Boolean(id) && actions.canOpen(id);
  // Coming back to this screen (another room was pushed over it) makes it current again — never an archived room.
  useFocusEffect(
    useCallback(() => {
      if (id && known && !archivedRef.current) actions.open(id);
    }, [id, known, actions]),
  );
  // The list has answered and this is not a room of the owner's: back to the list, once, rather than a screen that can never load.
  const bounced = useRef(false);
  useEffect(() => {
    if (rooms.status !== "ready" || known || archived || bounced.current) return;
    bounced.current = true;
    router.dismissTo("/chats");
  }, [rooms.status, known, archived, router]);
  // The one owner of leaving an archived room (archived here from Room settings, or on another device): Main becomes
  // current, one sentence, and everything above the list (the settings sheet and this room) is dismissed together.
  const left = useRef(false);
  useEffect(() => {
    if (!archived || left.current) return;
    left.current = true;
    actions.open(MAIN_KEY);
    ui.toast("Room archived. It's in Archived on the list.");
    router.dismissTo("/chats");
  }, [archived, actions, router, ui]);
  const showing = state.roomId === id;
  if (!showing || archived || !known) return <View style={{ flex: 1, backgroundColor: t.c.ground }} />;
  return <RoomScreen key={id} onBack={() => (router.canGoBack() ? router.back() : router.replace("/chats"))} />;
}
