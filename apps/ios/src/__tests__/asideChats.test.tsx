// Ownership: WEB13 — the Chats list marks a room whose last message is an aside: the lock and the word, never the unread count.
import { render, screen } from "@testing-library/react-native";
import { RoomsContext, type RoomsContextValue } from "../data/RoomsContext";
import type { RoomSummary } from "../data/rooms";
import { RoomListScreen } from "../screens/RoomListScreen";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn() }), useLocalSearchParams: () => ({}) }));

const room = (p: Partial<RoomSummary> & Pick<RoomSummary, "id" | "slug" | "name">): RoomSummary => ({ purpose: null, members: ["muse", "host"], paused: false, order: 0, unreadCount: 0, unreadCapped: false, lastMessage: null, ...p });
const value = (rooms: RoomSummary[]): RoomsContextValue =>
  ({
    rooms: { status: "ready", rooms, archived: [], currentKey: "__main__", mainId: "r-main", totalUnread: 0, pendingSends: 0 },
    actions: { open: jest.fn(), create: jest.fn(), update: jest.fn(), reorder: jest.fn(), archive: jest.fn(), unarchive: jest.fn(), draftFor: () => "", setDraft: jest.fn(), appendDraft: jest.fn(), draftMetaFor: () => null, currentKey: () => "__main__", canOpen: () => true },
  }) as unknown as RoomsContextValue;

it("an aside as the last message shows the lock and the word Aside, and says so to VoiceOver", async () => {
  const rooms = [
    room({ id: "r-main", slug: "main", name: "Main", lastMessage: { author: "owner", preview: "That is more than I told Alex.", createdAt: 1, aside: true } }),
    room({ id: "r-health", slug: "health", name: "Health", order: 1, lastMessage: { author: "owner", preview: "ordinary words", createdAt: 1 } }),
  ];
  await render(
    <Providers state={makeState()} actions={makeActions()}>
      <RoomsContext.Provider value={value(rooms)}>
        <RoomListScreen />
      </RoomsContext.Provider>
    </Providers>,
  );
  expect(screen.getByTestId("preview-aside")).toBeTruthy();
  expect(screen.getByText("Aside")).toBeTruthy();
  expect(screen.getByLabelText(/^Main\. Aside: That is more than I told Alex\./)).toBeTruthy();
  expect(screen.getByLabelText(/^Health\. You: ordinary words/)).toBeTruthy();
  expect(screen.queryAllByTestId("preview-aside")).toHaveLength(1);
});
