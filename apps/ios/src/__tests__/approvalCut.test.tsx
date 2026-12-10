// Ownership: V6 review B1/S6 on the web app — Run it needs every argument line shown whole (the room card and Today's Needs you),
// and a tool's name can't make a destructive call read like a look-up.
import { describeArguments } from "@parley/core";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { PendingCard } from "../components/room/PendingCard";
import { TodayDataProvider } from "../data/todayData";
import { RoomsContext, type RoomsContextValue } from "../data/RoomsContext";
import type { PendingActionView } from "../data/types";
import { humanToolAction } from "../room/pendingActions";
import { TodayScreen } from "../screens/TodayScreen";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), dismissTo: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
  useFocusEffect: (cb: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("react").useEffect(cb, [cb]);
  },
}));
jest.mock("../data/placesData", () => ({ useShelf: () => ({ status: "ready", items: [], failedRooms: 0, ensure: jest.fn(), refresh: jest.fn() }) }));
jest.mock("../lib/haptics", () => ({ haptics: { selection: jest.fn(), success: jest.fn(), light: jest.fn() } }));

const CUT_SENTENCE = "Part of this request is cut short here, so Parley won't run it.";
const payloadOf = (args: unknown, tool = "append_note") => JSON.stringify({ args, connectorId: "c1", connectorName: "Notes", tool });
const action = (payload: string): PendingActionView => ({
  id: "act-1", type: "mcp_tool_call", payload, argsDisplay: JSON.stringify(JSON.parse(payload), null, 2), payloadHash: "h",
  expiresAt: Date.now() + 3_600_000, proposedBy: "duet", messageId: null, createdAt: 1,
});

const CUT: Array<[string, unknown]> = [
  ["a 300-character value", { body: "x".repeat(300) }],
  ["an 11-item list", { to: Array.from({ length: 11 }, (_, i) => `a${i}@example.com`) }],
  ["an object with more than 64 leaves", { rows: Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`k${i}`, `v${i}`])) }],
];

async function measure(box: number, content: number) {
  const sheet = screen.getByTestId("args-sheet");
  await act(async () => {
    await fireEvent(sheet, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: box } } });
    await fireEvent(sheet, "contentSizeChange", 300, content);
  });
}

describe("a cut request on the room card", () => {
  it.each(CUT)("%s keeps Run it off, even measured as fitting", async (_n, args) => {
    expect(describeArguments(args).some((l) => l.truncated || l.hidden)).toBe(true);
    const actions = makeActions();
    await render(
      <Providers state={makeState()} actions={actions}>
        <PendingCard action={action(payloadOf(args))} onSeed={jest.fn()} />
      </Providers>,
    );
    await measure(120, 120);
    const run = screen.getByLabelText("Run it");
    expect(run.props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText(CUT_SENTENCE)).toBeTruthy();
    expect(screen.queryByText("This is exactly what it will send.")).toBeNull();
    await act(async () => fireEvent.press(run));
    expect(actions.resolvePendingAction).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Not now/)).toBeTruthy();
  });
});

describe("a name that says more than a look-up or a change", () => {
  it.each(["read_and_delete_messages", "set_up_forwarding"])("%s reads neutrally with Details open", async (tool) => {
    expect(humanToolAction(tool, "Gmail")).toBe("use a Gmail action");
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <PendingCard action={action(payloadOf({ q: "x" }, tool))} onSeed={jest.fn()} />
      </Providers>,
    );
    expect(screen.getByText("Duet wants to use a Notes action")).toBeTruthy();
    expect(screen.getByText(tool)).toBeTruthy();
  });
  it("known verb and one noun is unchanged", () => {
    expect(humanToolAction("append_note", "Notes")).toBe("add a note to Notes");
    expect(humanToolAction("frobnicate", "Notes")).toBe("use Notes");
  });
});

describe("Today's Needs you", () => {
  const rooms = {
    rooms: { status: "ready", rooms: [], archived: [], currentKey: "__main__", mainId: "r-main", totalUnread: 0, pendingSends: 0 },
    actions: { open: jest.fn(), canOpen: () => true, currentKey: () => "__main__", reorder: jest.fn(), appendDraft: jest.fn(), draftFor: () => "", setDraft: jest.fn() },
  } as unknown as RoomsContextValue;
  async function mount(args: unknown) {
    const actions = makeActions();
    const a = action(payloadOf(args));
    await render(
      <Providers state={makeState({ pendingActions: [a] })} actions={actions}>
        <RoomsContext.Provider value={rooms}>
          <TodayDataProvider>
            <TodayScreen />
          </TodayDataProvider>
        </RoomsContext.Provider>
      </Providers>,
    );
    await act(async () => fireEvent.press(screen.getByLabelText(/^Duet wants to add a note/)));
    return { actions, a };
  }
  it.each(CUT)("%s keeps Run it off and says why", async (_n, args) => {
    const { actions } = await mount(args);
    const run = screen.getByText("Run it");
    expect(screen.getByText(CUT_SENTENCE)).toBeTruthy();
    await act(async () => fireEvent.press(run));
    expect(actions.resolvePendingAction).not.toHaveBeenCalled();
  });
  it("a whole request runs the frozen action", async () => {
    const { actions, a } = await mount({ note: "plan" });
    await act(async () => fireEvent.press(screen.getByText("Run it")));
    expect(actions.resolvePendingAction).toHaveBeenCalledWith(a, "approve");
  });
});
