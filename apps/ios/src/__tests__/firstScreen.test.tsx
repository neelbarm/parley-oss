// Ownership: The first screen — the gate, then the place the owner left: an unpaired device goes to pairing,
// Today opens on the first open of a day, the remembered tab otherwise. And Chats is always the room list, even with one
// room (the list is the only way back to the tab bar), where it used to open straight into that room.
import { render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import Index from "../../app/index";
import { RoomsContext, type RoomsContextValue } from "../data/RoomsContext";
import type { RoomSummary } from "../data/rooms";
import { RoomListScreen } from "../screens/RoomListScreen";
import { makeActions, makeState, Providers } from "./harness";

const mockRedirect = jest.fn();
let mockMode: { kind: string } = { kind: "live" };
let mockLast: string | null = null;
jest.mock("expo-router", () => ({
  Redirect: ({ href }: { href: string }) => {
    mockRedirect(href);
    return null;
  },
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
}));
jest.mock("../data/AppMode", () => ({ useAppMode: () => ({ mode: mockMode }) }));
jest.mock("../places/lastPlace", () => {
  const actual = jest.requireActual<typeof import("../places/lastPlace")>("../places/lastPlace");
  return { ...actual, readLastPlace: async () => actual.parseLastPlace(mockLast) };
});

const room = (id: string, slug: string, order: number): RoomSummary => ({ id, slug, name: slug === "main" ? "Main" : slug, purpose: null, members: ["muse", "host"], paused: false, order, unreadCount: 0, unreadCapped: false, lastMessage: { author: "muse", preview: "hello", createdAt: 1 } });
const value = (rs: RoomSummary[], status: "loading" | "ready" = "ready"): RoomsContextValue =>
  ({
    rooms: { status, rooms: rs, archived: [], currentKey: "__main__", mainId: "r-main", totalUnread: 0, pendingSends: 0 },
    actions: { open: jest.fn(), canOpen: () => true, currentKey: () => "__main__", reorder: jest.fn() },
  }) as unknown as RoomsContextValue;

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

describe("first screen: the gate and the remembered place", () => {
  beforeEach(() => {
    mockRedirect.mockClear();
    mockMode = { kind: "live" };
    mockLast = null;
  });

  it("an unpaired device goes to pairing", async () => {
    mockMode = { kind: "pair" };
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <Index />
      </Providers>,
    );
    expect(mockRedirect).toHaveBeenCalledWith("/pair");
  });

  it("opens where the owner left it on the same day", async () => {
    mockLast = JSON.stringify({ place: "playground", day: dayKey(new Date()) });
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <Index />
      </Providers>,
    );
    expect(await screen.findByTestId("never", {}, { timeout: 50 }).catch(() => null)).toBeNull();
    expect(mockRedirect).toHaveBeenCalledWith("/playground");
  });

  it("lands on Today on the first open of a new day, and when nothing is remembered", async () => {
    mockLast = JSON.stringify({ place: "agents", day: "2020-01-01" });
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <Index />
      </Providers>,
    );
    await screen.findByTestId("never", {}, { timeout: 50 }).catch(() => null);
    expect(mockRedirect).toHaveBeenLastCalledWith("/today");
  });

  it("waits for boot before choosing", async () => {
    mockMode = { kind: "boot" };
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <Index />
      </Providers>,
    );
    await screen.findByTestId("never", {}, { timeout: 50 }).catch(() => null);
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("Chats is the list", () => {
  it("one room is still a list (the way back to the tab bar), with Main in it", async () => {
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <RoomsContext.Provider value={value([room("r-main", "main", 0)])}>
          <RoomListScreen />
        </RoomsContext.Provider>
      </Providers>,
    );
    expect(screen.getByText("Chats")).toBeTruthy();
    expect(screen.getAllByText("Main").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("New room")).toBeTruthy();
    void Text;
  });
});
