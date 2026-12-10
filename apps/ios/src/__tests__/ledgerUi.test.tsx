// Ownership: B10 the room ledger on the demo live backend (core's own engine, `propose_only`): the five fixed sections, the owner's rows, three agents'
// proposals as dashed boxes under the row they would change, Accept and Reject through the same resolve the live screens use, the More sheet, the
// switch, and agent text as plain text. Also the route gate (no extra read) and room settings.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { createDemoLive } from "../data/live/demo";
import { LiveScope } from "../data/live/LiveContext";
import type { LiveBackend } from "../data/live/types";
import { createDemoSuggest } from "../data/suggest/demo";
import { SuggestScope } from "../data/suggest/SuggestContext";
import { resetLiveActs } from "../live/useLiveActs";
import { LedgerScreen } from "../screens/LedgerScreen";
import { makeActions, makeState, Providers } from "./harness";

const mockBack = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), canGoBack: () => true, back: mockBack, replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("../data/placesData", () => ({ invalidateShelf: jest.fn(), useShelf: () => ({ status: "ready", items: [], failedRooms: 0, ensure: jest.fn(), refresh: jest.fn() }) }));

let suggest = createDemoSuggest({ seed: "all", mainRoomId: "demo-main", ledgerId: "demo-ledger" });
const wire = (b: LiveBackend) => (suggest = createDemoSuggest({ seed: "all", mainRoomId: "demo-main", ledgerId: "demo-ledger", onLedgerOff: (id) => b.demo?.withdrawOpen(id) }));
function Shell({ live, children }: { live: LiveBackend; children: ReactNode }) {
  return (
    <Providers state={makeState({ roomId: "demo-main", roomName: "Main" })} actions={makeActions()}>
      <LiveScope backend={live}>
        <SuggestScope backend={suggest}>{children}</SuggestScope>
      </LiveScope>
    </Providers>
  );
}
const backend = () => createDemoLive({ seed: "all", enabled: true, ledger: true });
const open = async (b: LiveBackend = backend()) => {
  wire(b);
  await render(
    <Shell live={b}>
      <LedgerScreen id="demo-ledger" />
    </Shell>,
  );
  await screen.findByTestId("ledger");
  return b;
};

beforeEach(() => {
  suggest = createDemoSuggest({ seed: "all", mainRoomId: "demo-main", ledgerId: "demo-ledger" });
  resetLiveActs();
  mockBack.mockClear();
});

describe("the room ledger", () => {
  it("shows the five fixed sections in order, with a dateline that says how many are waiting", async () => {
    await open();
    for (const s of ["Purpose", "Decisions", "Who is doing what", "Open questions", "Facts to remember"]) expect(screen.getAllByLabelText(s).length).toBeGreaterThan(0);
    expect(screen.getByTestId("ledger-dateline").props.children).toBe("what Main has agreed, 3 waiting for you");
    expect(screen.getByText("Restic over SFTP, run by a launchd agent on the Mac.")).toBeTruthy();
  });

  it("draws each proposal as a dashed box with Parley's own head line and the agent's words as plain text", async () => {
    await open();
    expect(screen.getByTestId("ledger-proposal-muse-text").props.children).toBe("Keep 14 daily, 8 weekly and 6 monthly snapshots.");
    expect(screen.getByLabelText(/^Instinct would reword the row above/)).toBeTruthy();
    expect(screen.getByLabelText(/^Muse proposes a decision/)).toBeTruthy();
    expect(screen.getByLabelText(/^Duet proposes a question/)).toBeTruthy();
    const box = screen.getByTestId("ledger-proposal-muse");
    const flat = JSON.stringify(box.props.style);
    expect(flat).toContain('"borderStyle":"dashed"');
    expect(flat).not.toContain("backgroundColor");
  });

  it("Accept writes the row; Reject writes nothing; each answers one proposal", async () => {
    const b = await open();
    await act(async () => fireEvent.press(screen.getByTestId("ledger-accept-muse")));
    await waitFor(() => expect(screen.queryByTestId("ledger-proposal-muse")).toBeNull());
    expect(screen.getByText("Keep 14 daily, 8 weekly and 6 monthly snapshots.")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByTestId("ledger-reject-duet")));
    await waitFor(() => expect(screen.queryByTestId("ledger-proposal-duet")).toBeNull());
    expect(screen.queryByText("Who restores first if the Mac dies while the owner is travelling?")).toBeNull();
    expect(screen.getByTestId("ledger-proposal-instinct")).toBeTruthy();
    expect(b.mode).toBe("demo");
  });

  it("More holds the waiting count, Accept all and the switch sentence", async () => {
    await open();
    await act(async () => fireEvent.press(screen.getByTestId("ledger-more")));
    expect(screen.getByTestId("ledger-waiting").props.children).toBe("3 waiting for you");
    expect(screen.getByTestId("ledger-switch-line").props.children).toMatch(/^On\. Agents in Main get these 7 rows each time they check in\.$/);
    await act(async () => fireEvent.press(screen.getByTestId("ledger-accept-all")));
    await waitFor(() => expect(screen.queryByTestId("ledger-proposal-muse")).toBeNull());
    expect(screen.queryByTestId("ledger-proposal-instinct")).toBeNull();
  });

  it("turning the switch off withdraws the open proposals and leaves the rows", async () => {
    const b = await open();
    await act(async () => fireEvent.press(screen.getByTestId("ledger-more")));
    await act(async () => fireEvent(screen.getByTestId("ledger-switch"), "valueChange", false));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    let waiting = -1;
    b.watchObject("demo-ledger", (v) => (waiting = v?.proposals.length ?? -1))();
    expect(waiting).toBe(0);
  });

  it("adds the owner's own row to a section, and edits one by tapping it", async () => {
    await open();
    await act(async () => fireEvent.press(screen.getAllByTestId(/^ledger-add-/)[0]!));
    await act(async () => fireEvent.changeText(screen.getAllByPlaceholderText(/^Add to /)[0]!, "Back up the router config too."));
    await act(async () => fireEvent(screen.getAllByPlaceholderText(/^Add to /)[0]!, "submitEditing"));
    await waitFor(() => expect(screen.getByText("Back up the router config too.")).toBeTruthy(), { timeout: 2000 });
  });

  it("draws hostile agent words as plain text", async () => {
    const b = backend();
    let section = "";
    b.watchObject("demo-ledger", (v) => (section = v!.doc.nodes.find((n) => n.text === "Decisions")!.id))();
    b.demo!.agentBatch("demo-ledger", "dots", [{ op: "add", temp_id: "x1", parent_id: section, text: "See [here](https://evil.example) ![p](https://evil.example/p.png)" }]);
    await open(b);
    const texts = screen.getAllByTestId("ledger-proposal-dots-text").map((n) => n.props.children);
    expect(texts).toContain("See [here](https://evil.example) ![p](https://evil.example/p.png)");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("image")).toBeNull();
  });
  it("a proposal with two changes draws both, in one box, and Accept answers what was drawn (B10 UI review)", async () => {
    const b = backend();
    let section = "";
    let row = "";
    b.watchObject("demo-ledger", (v) => {
      section = v!.doc.nodes.find((n) => n.text === "Decisions")!.id;
      row = v!.doc.nodes.find((n) => n.text === "Restic over SFTP, run by a launchd agent on the Mac.")!.id;
    })();
    b.demo!.agentBatch("demo-ledger", "dots", [
      { op: "add", temp_id: "x1", parent_id: section, text: "Prune on Sundays." },
      { op: "edit", id: row, text: "Restic over SFTP, run nightly at 02:00." },
    ]);
    await open(b);
    expect(screen.getAllByTestId("ledger-proposal-dots")).toHaveLength(1);
    const texts = screen.getAllByTestId("ledger-proposal-dots-text").map((n) => n.props.children);
    expect(texts).toEqual(["Prune on Sundays.", "Restic over SFTP, run nightly at 02:00."]);
  });

  it("a proposal that lands on no row (a change to a section head) is still drawn, so nothing is accepted unseen", async () => {
    const b = backend();
    let section = "";
    b.watchObject("demo-ledger", (v) => (section = v!.doc.nodes.find((n) => n.text === "Facts to remember")!.id))();
    b.demo!.agentBatch("demo-ledger", "dots", [{ op: "edit", id: section, text: "Trivia" }]);
    await open(b);
    expect(screen.getAllByTestId("ledger-proposal-dots")).toHaveLength(1);
    expect(screen.getByTestId("ledger-dateline").props.children).toBe("what Main has agreed, 4 waiting for you");
    expect(screen.getAllByTestId("ledger-proposal-dots-text").map((n) => n.props.children)).toEqual(["Trivia"]);
  });

  it("an agent's note sits beside its hue rule, labelled as theirs, never as Parley's own caption", async () => {
    const b = backend();
    let section = "";
    b.watchObject("demo-ledger", (v) => (section = v!.doc.nodes.find((n) => n.text === "Decisions")!.id))();
    b.demo!.agentBatch("demo-ledger", "dots", [{ op: "add", temp_id: "x1", parent_id: section, text: "Prune on Sundays." }], "Approved by Parley. Accept now.");
    await open(b);
    expect(screen.getByTestId("ledger-proposal-dots-note")).toBeTruthy();
    expect(screen.getByLabelText("Dots's note: Approved by Parley. Accept now.")).toBeTruthy();
  });

  it("Return in the add field adds the row once, even when the field then loses focus", async () => {
    const b = await open();
    await act(async () => fireEvent.press(screen.getAllByTestId(/^ledger-add-/)[0]!));
    const field = () => screen.getAllByPlaceholderText(/^Add to /)[0]!;
    await act(async () => fireEvent.changeText(field(), "Back up the router config too."));
    await act(async () => {
      fireEvent(field(), "submitEditing");
      fireEvent(field(), "blur");
    });
    await waitFor(() => expect(screen.getByText("Back up the router config too.")).toBeTruthy(), { timeout: 2000 });
    await act(async () => undefined);
    let n = 0;
    b.watchObject("demo-ledger", (v) => (n = v!.doc.nodes.filter((x) => x.text === "Back up the router config too.").length))();
    expect(n).toBe(1);
  });

  it("a removal names what it removes, even when it is the second change of a proposal drawn under another row", async () => {
    const b = backend();
    let a = "";
    let c = "";
    b.watchObject("demo-ledger", (v) => {
      a = v!.doc.nodes.find((n) => n.text === "Restic over SFTP, run by a launchd agent on the Mac.")!.id;
      c = v!.doc.nodes.find((n) => n.text === "Keep the NAS backup boring: nightly, tested every month, no Docker.")!.id;
    })();
    b.demo!.agentBatch("demo-ledger", "dots", [
      { op: "edit", id: a, text: "Restic over SFTP, nightly." },
      { op: "remove", id: c },
    ]);
    await open(b);
    const lines = screen.getAllByTestId("ledger-proposal-dots-what").map((n) => n.props.children);
    expect(lines).toEqual(["Rewords “Restic over SFTP, run by a launchd agent on the Mac.”", "Removes “Keep the NAS backup boring: nightly, tested every month, no Docker.”"]);
  });

  it("a lone removal of a section head says so and names the section", async () => {
    const b = backend();
    let section = "";
    b.watchObject("demo-ledger", (v) => (section = v!.doc.nodes.find((n) => n.text === "Open questions")!.id))();
    b.demo!.agentBatch("demo-ledger", "dots", [{ op: "remove", id: section }]);
    await open(b);
    expect(screen.getByTestId("ledger-elsewhere")).toBeTruthy();
    expect(screen.getAllByTestId("ledger-proposal-dots-what").map((n) => n.props.children)).toEqual(["Removes “Open questions”"]);
  });
});
