// Ownership: The places on screen — the tab bar (four items, selection by shape and weight,
// labels capped at 1.3x, counts), Today (rundown slip, Due today ticks and sinks, the three desks, the empty states), the
// Playground shelf (ruled list, filters, opening in the object's room), Agents (People and Setup, first run) and a desk page.
import { COPY } from "@parley/core";
import { act, fireEvent, render, screen, userEvent, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { PlaceTabBar, tabLabelSize } from "../components/places/TabBar";
import { buildDemoRoom } from "../data/demoFixtures";
import { TodayDataProvider } from "../data/todayData";
import { RoomsContext, type RoomsContextValue } from "../data/RoomsContext";
import type { RoomSummary } from "../data/rooms";
import type { RoomState } from "../data/types";
import { NO_FILTER, type ShelfItem } from "../places/shelf";
import { findRundown } from "../places/today";
import { AgentsScreen } from "../screens/AgentsScreen";
import { DeskScreen } from "../screens/DeskScreen";
import { PeoplePanel } from "../screens/PeoplePanel";
import { PlaygroundScreen } from "../screens/PlaygroundScreen";
import { RoomListScreen } from "../screens/RoomListScreen";
import { TodayScreen } from "../screens/TodayScreen";
import { makeActions, makeState, Providers } from "./harness";

const mockPush = jest.fn();
const mockDismissTo = jest.fn();
let mockShelf: { status: "idle" | "loading" | "ready"; items: ShelfItem[]; failedRooms: number; ensure: jest.Mock; refresh: jest.Mock };
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: mockPush, dismissTo: mockDismissTo, back: jest.fn(), canGoBack: () => true, replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
  useFocusEffect: (cb: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("react").useEffect(cb, [cb]);
  },
}));
jest.mock("../data/placesData", () => ({ useShelf: () => mockShelf }));
jest.mock("../lib/haptics", () => ({ haptics: { selection: jest.fn(), success: jest.fn(), light: jest.fn() } }));

const now = Date.parse("2026-12-08T10:00:00");

function mainState(patch: Partial<RoomState> = {}): RoomState {
  const seed = buildDemoRoom(now);
  const artifacts: RoomState["artifacts"] = {};
  const versions: RoomState["versions"] = {};
  const content: RoomState["content"] = {};
  for (const a of seed.artifacts) {
    artifacts[a.summary.id] = a.summary;
    versions[a.summary.id] = a.versions;
    Object.assign(content, a.content);
  }
  return makeState({ artifacts, versions, content, messages: seed.messages, ...patch });
}

const room = (id: string, slug: string, name: string, extra: Partial<RoomSummary> = {}): RoomSummary => ({ id, slug, name, purpose: null, members: ["muse", "host"], paused: false, order: 0, unreadCount: 0, unreadCapped: false, lastMessage: { author: "muse", preview: "hello there", createdAt: 1 }, ...extra });
const roomsValue = (rs: RoomSummary[], open = jest.fn(), over: Partial<RoomsContextValue["rooms"]> = {}, appendDraft = jest.fn()): RoomsContextValue =>
  ({
    rooms: { status: "ready", rooms: rs, archived: [], currentKey: "__main__", mainId: "r-main", totalUnread: 0, pendingSends: 0, ...over },
    actions: { open, canOpen: () => true, currentKey: () => "__main__", reorder: jest.fn(), appendDraft, draftFor: () => "", setDraft: jest.fn() },
  }) as unknown as RoomsContextValue;
const main = room("r-main", "main", "Main");
const health = room("r-health", "health", "Health", { order: 1, unreadCount: 2 });

function renderToday(state: RoomState, rooms = roomsValue([main, health]), actions = makeActions()) {
  return render(
    <Providers state={state} actions={actions}>
      <RoomsContext.Provider value={rooms}>
        <TodayDataProvider>
          <TodayScreen />
        </TodayDataProvider>
      </RoomsContext.Provider>
    </Providers>,
  );
}

beforeEach(() => {
  mockPush.mockClear();
  mockDismissTo.mockClear();
  mockShelf = { status: "ready", items: [], failedRooms: 0, ensure: jest.fn(), refresh: jest.fn() };
});

describe("the tab bar", () => {
  const bar = (active: "today" | "chats" | "playground" | "agents", badges = {}, onSelect = jest.fn()) =>
    render(
      <Providers state={makeState()} actions={makeActions()}>
        <PlaceTabBar active={active} badges={badges} onSelect={onSelect} />
      </Providers>,
    );

  it("has four items in order and marks the one the owner is on as selected", async () => {
    await bar("playground");
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.props.accessibilityLabel)).toEqual(["Today", "Chats", "Playground", "Agents"]);
    expect(tabs.map((t) => Boolean(t.props.accessibilityState?.selected))).toEqual([false, false, true, false]);
  });

  it("selection is ink 1 with a 600 label, no pane: the others are ink 2", async () => {
    await bar("chats");
    const on = StyleSheet.flatten(screen.getByTestId("tab-chats").props.style);
    expect(on.backgroundColor).toBeUndefined();
    const lOn = StyleSheet.flatten(screen.getByTestId("tab-label-chats").props.style);
    const lOff = StyleSheet.flatten(screen.getByTestId("tab-label-today").props.style);
    expect(lOn.fontFamily).toBe("Inter_600SemiBold");
    expect(lOff.fontFamily).toBe("Inter_500Medium");
    expect(lOn.color).not.toBe(lOff.color);
  });

  it("does not scale the labels (chrome)", async () => {
    await bar("today");
    // v6 3.1: tab labels are chrome and do not scale.
    expect(screen.getByTestId("tab-label-today").props.maxFontSizeMultiplier).toBe(1);
    expect(tabLabelSize(1)).toBe(10);
    expect(tabLabelSize(3.12)).toBe(10);
  });

  it("shows a count only where given, and a tap selects", async () => {
    const onSelect = jest.fn();
    await bar("today", { chats: 3, today: null }, onSelect);
    expect(screen.getByTestId("tab-badge-chats")).toBeTruthy();
    expect(screen.queryByTestId("tab-badge-today")).toBeNull();
    expect(screen.queryByTestId("tab-badge-agents")).toBeNull();
    await userEvent.press(screen.getByTestId("tab-agents"));
    expect(onSelect).toHaveBeenCalledWith("agents");
  });
});

describe("Today", () => {
  it("shows the rundown as Instinct's slip, Due today with the brief's checklist, and the three desks", async () => {
    await renderToday(mainState());
    expect(screen.getByTestId("rundown-slip")).toBeTruthy();
    expect(screen.getByText(/Two things carry today/)).toBeTruthy();
    expect(screen.getByText(/the rundown, \d+:\d\d/)).toBeTruthy();
    expect(screen.getByText("Due today")).toBeTruthy();
    expect(screen.getByText("10:00 standup")).toBeTruthy();
    // No desk is kept yet, so the three rows collapse to one quiet line (polish #2).
    expect(screen.getByText("Desks are off. Set them up in Agents.")).toBeTruthy();
    expect(screen.queryByTestId("empty-today")).toBeNull();
  });

  it("makes Main the current room while Today is on screen", async () => {
    const open = jest.fn();
    await renderToday(mainState(), roomsValue([main, health], open, { currentKey: "r-health" }));
    expect(open).toHaveBeenCalledWith("__main__");
  });

  it("ticks an item and the done row sinks to the bottom", async () => {
    const actions = makeActions();
    const state = mainState();
    state.artifacts.today = { ...state.artifacts.today!, ticks: { t1: true } };
    await renderToday(state, undefined, actions);
    const rows = screen.getByTestId("due-today");
    const ids = within(rows).getAllByRole("checkbox").map((c) => c.props.accessibilityLabel);
    expect(ids).toEqual(["Finish the backup script", "10:00 standup"]);
    await userEvent.press(within(rows).getByLabelText("Finish the backup script"));
    expect(actions.tick).toHaveBeenCalledWith("today", "t2", true);
  });

  it("has Find in its top bar, and the rundown shows at most four sentences (review web wave 1 #25)", async () => {
    const state = mainState();
    const rundown = findRundown(state.messages)!;
    state.messages = state.messages.map((m) => (m.id === rundown.id ? { ...m, text: "One. Two. Three. Four. Five is cut." } : m));
    await renderToday(state);
    await userEvent.press(screen.getByLabelText("Find"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/playground", params: { find: "1" } });
    expect(screen.getByTestId("rundown-slip").props.accessibilityLabel).toBe("One. Two. Three. Four.");
  });

  it("the meter counts done items, not open ones (review web wave 1 #14)", async () => {
    await renderToday(mainState());
    expect(screen.getByLabelText("0 of 2 done")).toBeTruthy();
    const ticked = mainState();
    ticked.artifacts.today = { ...ticked.artifacts.today!, ticks: { t2: true } };
    await renderToday(ticked);
    expect(screen.getByLabelText("1 of 2 done")).toBeTruthy();
  });

  it("with nothing due it says so where the list would be", async () => {
    const state = mainState();
    state.content["today-v1"] = JSON.stringify({ blocks: [{ type: "heading", level: 1, text: "Today" }] });
    await renderToday(state);
    expect(screen.getByTestId("nothing-due")).toBeTruthy();
    expect(screen.getByText(COPY.places.empty.todayNothingDue)).toBeTruthy();
    expect(screen.getByTestId("rundown")).toBeTruthy();
  });

  it("with no rundown it is the empty state, with the one action", async () => {
    const appendDraft = jest.fn();
    const open = jest.fn();
    await renderToday(mainState({ messages: [], artifacts: {}, versions: {}, content: {} }), roomsValue([main, health], open, {}, appendDraft));
    expect(screen.getByText("Nothing from Instinct yet.")).toBeTruthy();
    expect(screen.getByText("The rundown lands at 7:30. You can ask for it now.")).toBeTruthy();
    expect(screen.queryByTestId("due-today")).toBeNull();
    await userEvent.press(screen.getByText("Ask for the rundown"));
    expect(appendDraft).toHaveBeenCalledWith("__main__", expect.stringContaining("@Instinct"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/room/[id]", params: { id: "r-main" } });
  });

  it("the quiet desks line opens Agents (no desk has a keeper yet, so there are no desk rows to open)", async () => {
    await renderToday(mainState());
    await userEvent.press(screen.getByLabelText("Desks are off. Set them up in Agents."));
    expect(mockPush).toHaveBeenCalledWith("/agents");
  });
});

describe("a desk page", () => {
  it("nobody keeps it: the title, the sentence and one action that goes to Agents", async () => {
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <DeskScreen desk="growth" />
      </Providers>,
    );
    expect(screen.getByText("Nobody keeps Growth.")).toBeTruthy();
    expect(screen.getByText("Pick an agent to keep it. They post here once a day.")).toBeTruthy();
    await userEvent.press(screen.getByText("Choose an agent"));
    expect(mockDismissTo).toHaveBeenCalledWith("/agents");
  });
});

const item = (key: string, title: string, kind: string, author: ShelfItem["author"], updatedAt: number, roomId = "r-main", roomName = "Main"): ShelfItem => ({ key, id: key.split(":")[1] ?? key, roomId, roomName, title, kind, author, contributors: [author], updatedAt, version: 1, preview: null });

const shelfRows = () => within(screen.getByTestId("shelf")).queryAllByRole("button");

describe("Playground", () => {
  const items = [item("r-main:a", "Older note", "markdown", "muse", 1), item("r-main:b", "Newest plan", "blocks", "duet", 9), item("r-health:c", "Run log", "csv", "instinct", 5, "r-health", "Health")];
  const renderPlay = (open = jest.fn()) =>
    render(
      <Providers state={makeState()} actions={makeActions()}>
        <RoomsContext.Provider value={roomsValue([main, health], open)}>
          <PlaygroundScreen />
        </RoomsContext.Provider>
      </Providers>,
    );

  it("is a ruled list, newest first, never a grid, and asks the shelf to load when it appears", async () => {
    mockShelf.items = items;
    await renderPlay();
    const rows = within(screen.getByTestId("shelf")).getAllByRole("button");
    expect(rows.map((r) => r.props.testID)).toEqual(["shelf-r-main:b", "shelf-r-health:c", "shelf-r-main:a"]);
    const list = StyleSheet.flatten(screen.getByTestId("shelf").props.style);
    expect(list.borderTopWidth).toBeUndefined();
    expect(list.flexDirection).toBeUndefined();
    expect(list.flexWrap).toBeUndefined();
    expect(mockShelf.ensure).toHaveBeenCalled();
  });

  it("filters by key and by kind, and shows everything again", async () => {
    mockShelf.items = items;
    await renderPlay();
    await userEvent.press(screen.getByTestId("filter-duet"));
    expect(shelfRows()).toHaveLength(1);
    expect(screen.getByText("Newest plan")).toBeTruthy();
    await userEvent.press(screen.getByTestId("filter-duet"));
    expect(shelfRows()).toHaveLength(3);
    await userEvent.press(screen.getByTestId("segment-files"));
    expect(shelfRows()).toHaveLength(0);
    await userEvent.press(screen.getByLabelText("Show everything"));
    expect(shelfRows()).toHaveLength(3);
    void NO_FILTER;
  });

  it("opens an object in its own room: that room becomes current, then the viewer is pushed", async () => {
    mockShelf.items = items;
    const open = jest.fn();
    await renderPlay(open);
    await userEvent.press(screen.getByTestId("shelf-r-health:c"));
    expect(open).toHaveBeenCalledWith("r-health");
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/artifact/[id]", params: { id: "c", room: "r-health" } });
  });

  it("nothing made yet: the empty state and its action; nothing while still loading", async () => {
    mockShelf.status = "loading";
    const utils = await renderPlay();
    expect(screen.queryByTestId("empty-playground")).toBeNull();
    mockShelf.status = "ready";
    await utils.rerender(
      <Providers state={makeState()} actions={makeActions()}>
        <RoomsContext.Provider value={roomsValue([main, health])}>
          <PlaygroundScreen />
        </RoomsContext.Provider>
      </Providers>,
    );
    expect(screen.getByText("Nothing made yet.")).toBeTruthy();
    expect(screen.getByText("Documents, maps and files from every room collect here.")).toBeTruthy();
    expect(screen.getByText("Start a map")).toBeTruthy();
  });

  it("says when a room did not load", async () => {
    mockShelf.items = items;
    mockShelf.failedRooms = 1;
    await renderPlay();
    expect(screen.getByText("One room didn't load. Pull down to try again.")).toBeTruthy();
  });
  it("leaves Today's brief off the shelf by its id from Main's own room, whatever title the Host gave it (B10 UI review)", async () => {
    const state = mainState({ isMain: true, status: "ready" } as Partial<RoomState>);
    const brief = Object.values(state.artifacts).find((a) => a.slug === "today")!;
    mockShelf.items = [...items, { ...item(`r-main:${brief.id}`, "Your Wednesday, 9 December", "blocks", "host", 20), lastChangeAt: 20, lastChangeBy: "host", ownerSeenAt: 1, sinceSeen: [{ author: "host", added: 0, moved: 0, changed: 0, removed: 0, versions: 1 } as never] }];
    await render(
      <Providers state={state} actions={makeActions()}>
        <RoomsContext.Provider value={roomsValue([main, health])}>
          <TodayDataProvider>
            <PlaygroundScreen />
          </TodayDataProvider>
        </RoomsContext.Provider>
      </Providers>,
    );
    expect(screen.queryByText("Your Wednesday, 9 December")).toBeNull();
    expect(screen.queryByTestId("on-the-table")).toBeNull();
    expect(screen.getByText("Newest plan")).toBeTruthy();
  });
});

describe("Agents", () => {
  it("lists People and a Setup group: Invite, Connections, Settings", async () => {
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <AgentsScreen />
      </Providers>,
    );
    expect(screen.getByText("People")).toBeTruthy();
    expect(screen.getByText("Setup")).toBeTruthy();
    await userEvent.press(screen.getByLabelText(/^Invite an agent/));
    await userEvent.press(screen.getByLabelText(/^Connections/));
    await userEvent.press(screen.getByLabelText(/^Settings/));
    expect(mockPush.mock.calls.map((c) => c[0])).toEqual(["/invite", "/connections", "/settings"]);
    expect(screen.queryByTestId("empty-agents")).toBeNull();
  });

  it("first run: opens on Invite your agents and the invite list", async () => {
    const state = makeState();
    await render(
      <Providers state={{ ...state, agents: state.agents.map((a) => ({ ...a, activeTokens: 0, lastUsedAt: null, lastPostAt: null })) }} actions={makeActions()}>
        <AgentsScreen />
      </Providers>,
    );
    expect(screen.getByText("Invite your agents")).toBeTruthy();
    expect(screen.getByText("Pick one. You copy one message into it, and it says hello here.")).toBeTruthy();
    expect(screen.getAllByText("Set up").length).toBeGreaterThan(0);
    expect(screen.queryByText("Setup")).toBeNull();
  });
});

describe("People in a room", () => {
  it("the sheet lists that room's members; the tab (no filter) lists everyone", async () => {
    const utils = await render(
      <Providers state={makeState()} actions={makeActions()}>
        <PeoplePanel members={["muse", "host"]} />
      </Providers>,
    );
    expect(screen.getByText("Muse")).toBeTruthy();
    expect(screen.getByText("Host")).toBeTruthy();
    expect(screen.queryByText("Duet")).toBeNull();
    expect(screen.queryByText("Dots")).toBeNull();
    await utils.rerender(
      <Providers state={makeState()} actions={makeActions()}>
        <PeoplePanel />
      </Providers>,
    );
    expect(screen.getByText("Duet")).toBeTruthy();
  });
});

describe("Chats", () => {
  const quiet = () => {
    const state = makeState();
    return { ...state, agents: state.agents.map((a) => ({ ...a, activeTokens: 0, lastUsedAt: null, lastPostAt: null })) };
  };
  const renderChats = (rs: RoomSummary[], state: RoomState = makeState()) =>
    render(
      <Providers state={state} actions={makeActions()}>
        <RoomsContext.Provider value={roomsValue(rs)}>
          <RoomListScreen />
        </RoomsContext.Provider>
      </Providers>,
    );

  it("the pull-down field filters the rooms", async () => {
    await renderChats([main, health]);
    const field = screen.getByTestId("rooms-find");
    await act(async () => fireEvent.changeText(field, "heal"));
    expect(screen.queryByLabelText(/^Main\./)).toBeNull();
    expect(screen.getByLabelText(/^Health\./)).toBeTruthy();
    await act(async () => fireEvent.changeText(field, "zzz"));
    expect(screen.getByText("No room matches that.")).toBeTruthy();
  });

  it("an agent that has said hello keeps Main's row, even with nothing said yet", async () => {
    await renderChats([room("r-main", "main", "Main", { lastMessage: null })]);
    expect(screen.queryByText("Nobody's here yet.")).toBeNull();
    expect(screen.getByLabelText(/^Main\./)).toBeTruthy();
  });

  it("nobody here yet: the empty state, with no New room capsule and no find", async () => {
    await renderChats([room("r-main", "main", "Main", { lastMessage: null })], quiet());
    expect(screen.getByText("Nobody's here yet.")).toBeTruthy();
    expect(screen.getByText("Invite an agent and start talking.")).toBeTruthy();
    expect(screen.queryByLabelText("New room")).toBeNull();
    await userEvent.press(screen.getByText("Invite your agents"));
    expect(mockPush).toHaveBeenCalledWith("/invite");
  });
});
