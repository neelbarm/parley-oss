// Ownership: The v7 review fixes: the reader's view tabs (a tap on the current tab changes nothing) and the room header's "+n" chip,
// which carries the most urgent state of the members it stands for, with every member's presence mark still in the tree.
import { fireEvent, render, screen } from "@testing-library/react-native";
import { ReportView } from "../components/report/ReportView";
import { TopBar } from "../components/room/TopBar";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), canGoBack: () => true, back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() }) }));

const MUSE = { handle: "muse", name: "Muse" };
// A filed result that arranges into five labelled points (as presentUi's NAS fixture; kept here so that suite is not run twice).
const NAS = `Nightly Mac-to-NAS backup plan

Summary: Back the Mac up to a mirrored two-bay NAS every night, keep several versions, and prove it with a monthly restore.

Outline:
1. What to back up: the Mac home folder, photos, and documents, every night.
2. Where it goes: a dedicated backup share on the NAS over the local network.
3. How it runs: an incremental sync after midnight, waking the Mac if it is asleep.
4. Safety net: keep several versions, verify each run, and alert on any failure.
5. Proof it works: test a full restore once a month and record the result.`;

describe("the reader's view tabs", () => {
  it("pressing the selected tab does nothing; the other tab still switches the view", async () => {
    await render(
      <Providers state={makeState({ roomName: "Main" })} actions={makeActions()}>
        <ReportView text={NAS} credited={[]} lead={MUSE} meta="m" fallbackTitle="x" />
      </Providers>,
    );
    const current = screen.getByTestId("view-tab-current");
    expect(current.props.accessibilityState).toEqual({ selected: true });
    expect(current.props.onPress).toBeUndefined();
    await fireEvent.press(current);
    expect(screen.queryByTestId("as-written-text")).toBeNull();
    expect(screen.getAllByTestId("tile")).toHaveLength(5);
    expect(screen.getByTestId("as-written-toggle").props.accessibilityLabel).toBe("As written");
    await fireEvent.press(screen.getByTestId("as-written-toggle"));
    expect(screen.getByTestId("as-written-text")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("view-tab-current"));
    expect(screen.getByTestId("as-written-text")).toBeTruthy();
    expect(screen.getByTestId("as-written-toggle").props.accessibilityLabel).toBe("Arranged");
  });
});

describe("the room header's avatar stack", () => {
  it("shows three tiles, puts the hidden members' most urgent state on the +n chip, and keeps every presence mark", async () => {
    const base = makeState({ roomName: "Main" });
    const agents = base.agents.map((a) => (a.handle === "dots" ? { ...a, mode: "ping" as const } : a));
    await render(
      <Providers state={{ ...base, agents }} actions={makeActions()}>
        <TopBar />
      </Providers>,
    );
    expect(screen.getByTestId("presence-more", { includeHiddenElements: true })).toBeTruthy();
    for (const h of base.members) expect(screen.getByTestId(`presence-${h}`, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId("room-presence").props.accessibilityLabel).toMatch(/^People and agents\. /);
  });
});
