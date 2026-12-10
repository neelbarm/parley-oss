// Ownership: Review finding 4 — links from outside. Only `/` and `/pair` are followed; a room link, a sheet or an artifact
// is sent to `/`; a room route for an id that is not one of the owner's rooms goes back to the list instead of crashing.
import { render } from "@testing-library/react-native";
import { View } from "react-native";
import { redirectSystemPath } from "../../app/+native-intent";
import { safeSystemPath } from "../lib/nativeIntent";
import { RoomsContext, type RoomsContextValue } from "../data/RoomsContext";
import { makeActions, makeState, Providers } from "./harness";
import RoomRoute from "../../app/room/[id]";

const mockDismissTo = jest.fn();
const mockParams: { id?: string } = {};
jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));
jest.mock("../screens/RoomScreen", () => ({ RoomScreen: () => null }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ dismissTo: mockDismissTo, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (cb: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("react").useEffect(cb, [cb]);
  },
}));

describe("safeSystemPath", () => {
  it.each([
    ["parley://room/xyz", "/"],
    ["parley://room/k57abc123", "/"],
    ["parley:///room/xyz?x=1", "/"],
    ["/room/xyz", "/"],
    ["room/xyz", "/"],
    ["parley://room-settings?id=r1", "/"],
    ["/room-settings?id=r1", "/"],
    ["parley://artifact/a1", "/"],
    ["/artifact/a1", "/"],
    ["/library", "/"],
    ["/today", "/"],
    ["parley://chats", "/"],
    ["/playground?find=1", "/"],
    ["/agents", "/"],
    ["/desk/growth", "/"],
    ["parley://desk/news", "/"],
    ["/people", "/"],
    ["/invite", "/"],
    ["/connections?add=google-calendar", "/"],
    ["https://example.com/room/xyz", "/"],
    ["javascript:alert(1)", "/"],
    ["parley://pair", "/pair"],
    ["parley:///pair?code=abc", "/pair"],
    ["/pair", "/pair"],
    ["/pair/", "/pair"],
    ["pair", "/pair"],
    ["/pairing-evil", "/"],
    ["/pair/../room/x", "/"],
    ["parley://", "/"],
    ["/", "/"],
    ["", "/"],
  ])("%s -> %s", (input, out) => {
    expect(safeSystemPath(input)).toBe(out);
  });

  it("is what expo-router calls (initial or while running)", () => {
    expect(redirectSystemPath({ path: "parley://room/xyz", initial: false })).toBe("/");
    expect(redirectSystemPath({ path: "parley://room/xyz", initial: true })).toBe("/");
    expect(redirectSystemPath({ path: "/pair", initial: true })).toBe("/pair");
  });
});

function roomsValue(canOpen: (id: string) => boolean, open = jest.fn(), archived: { id: string }[] = []): RoomsContextValue {
  return {
    rooms: { status: "ready", rooms: [], archived, currentKey: "__main__", mainId: "r-main", totalUnread: 0, pendingSends: 0 },
    actions: { open, canOpen, currentKey: () => "__main__", create: jest.fn(), update: jest.fn(), reorder: jest.fn(), archive: jest.fn(), unarchive: jest.fn(), draftFor: () => "", setDraft: jest.fn(), appendDraft: jest.fn(), draftMetaFor: () => null },
  } as unknown as RoomsContextValue;
}

describe("the room route", () => {
  beforeEach(() => {
    mockDismissTo.mockReset();
    mockParams.id = "xyz";
  });

  it("an id that is not one of the owner's rooms is never made current, and the route goes back to the list", async () => {
    const open = jest.fn();
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <RoomsContext.Provider value={roomsValue(() => false, open)}>
          <RoomRoute />
        </RoomsContext.Provider>
      </Providers>,
    );
    expect(open).not.toHaveBeenCalled();
    expect(mockDismissTo).toHaveBeenCalledWith("/chats");
  });

  it("an archived room is never made current by its route", async () => {
    mockParams.id = "r-kyoto";
    const open = jest.fn();
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <RoomsContext.Provider value={roomsValue(() => false, open, [{ id: "r-kyoto" }])}>
          <RoomRoute />
        </RoomsContext.Provider>
      </Providers>,
    );
    expect(open).not.toHaveBeenCalledWith("r-kyoto");
    expect(open).toHaveBeenCalledWith("__main__"); // Main becomes current as the route leaves, once
    expect(mockDismissTo).toHaveBeenCalledTimes(1);
  });

  it("one of the owner's rooms is opened and stays", async () => {
    mockParams.id = "r-health";
    const open = jest.fn();
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <RoomsContext.Provider value={roomsValue((id) => id === "r-health", open)}>
          <RoomRoute />
        </RoomsContext.Provider>
      </Providers>,
    );
    expect(open).toHaveBeenCalledWith("r-health");
    expect(mockDismissTo).not.toHaveBeenCalled();
    void View;
  });
});
