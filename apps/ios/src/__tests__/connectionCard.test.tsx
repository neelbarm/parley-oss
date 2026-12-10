// Ownership: The connection request card (DESIGN-V4 §9.18) — full argsDisplay, Run it only when what is shown is exactly
// what is hashed and has no hidden characters, only after the whole request has been seen, never offline, bound to the
// payload it first showed; expired is one sentence. Plus the hidden-character check against core's own refusal.
import { describeArguments, validateToolArgs } from "@parley/core";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { PendingCard } from "../components/room/PendingCard";
import type { PendingActionView } from "../data/types";
import { hasHiddenChars, toolCardView } from "../room/pendingActions";
import { makeActions, makeState, Providers } from "./harness";

const payloadOf = (args: Record<string, unknown>) => JSON.stringify({ args, connectorId: "c1", connectorName: "Notes", tool: "append_note" });
const pretty = (p: string) => JSON.stringify(JSON.parse(p), null, 2);

function card(p: Partial<PendingActionView> = {}): PendingActionView {
  const payload = p.payload ?? payloadOf({ note: "backup-plan", text: "Restic nightly at 03:00." });
  return {
    id: "act-1",
    type: "mcp_tool_call",
    payload,
    argsDisplay: pretty(payload),
    payloadHash: "h",
    expiresAt: Date.now() + 3_600_000,
    proposedBy: "duet",
    messageId: null,
    createdAt: 1,
    ...p,
  };
}

async function mount(action: PendingActionView, offline = false) {
  const actions = makeActions();
  await render(
    <Providers state={makeState({ connection: offline ? "offline" : "online" })} actions={actions}>
      <PendingCard action={action} onSeed={jest.fn()} />
    </Providers>,
  );
  return actions;
}

/** Jest has no layout: tell the sheet how tall it is and how tall its text is. */
async function measure(box: number, content: number) {
  const sheet = screen.getByTestId("args-sheet");
  await act(async () => {
    await fireEvent(sheet, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: box } } });
    await fireEvent(sheet, "contentSizeChange", 300, content);
  });
}

const runIt = () => screen.getByLabelText("Run it");

describe("connection card", () => {
  it("names the proposer, tool and connection, and shows the whole request", async () => {
    await mount(card());
    expect(screen.getByText("Duet wants to add a note to Notes")).toBeTruthy();
    // v6: the request is plain lines (a label and its value), never JSON.
    expect(screen.getByText("backup-plan")).toBeTruthy();
    expect(screen.getByText("Restic nightly at 03:00.")).toBeTruthy();
    expect(screen.queryByText(/[{}]/)).toBeNull();
  });

  it("Run it stays off until the request is measured (fails closed), then runs and sends the card as shown", async () => {
    const action = card();
    const actions = await mount(action);
    expect(runIt().props.accessibilityState.disabled).toBe(true);
    await measure(120, 120);
    expect(runIt().props.accessibilityState.disabled).toBe(false);
    await act(async () => fireEvent.press(runIt()));
    expect(actions.resolvePendingAction).toHaveBeenCalledWith(action, "approve");
  });

  it("a request taller than the sheet says so and needs scrolling to the end first", async () => {
    const long = payloadOf(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${String(i).padStart(2, "0")}`, `v${i}`])));
    const actions = await mount(card({ payload: long, argsDisplay: pretty(long) }));
    await measure(260, 900);
    expect(screen.getByText(`Scroll to see all ${describeArguments(JSON.parse(long).args).length} lines.`)).toBeTruthy();
    await act(async () => fireEvent.press(runIt()));
    expect(actions.resolvePendingAction).not.toHaveBeenCalled();
    await act(async () => {
      await fireEvent.scroll(screen.getByTestId("args-sheet"), { nativeEvent: { contentOffset: { x: 0, y: 300 }, layoutMeasurement: { width: 300, height: 260 }, contentSize: { width: 300, height: 900 } } });
    });
    expect(runIt().props.accessibilityState.disabled).toBe(true);
    await act(async () => {
      await fireEvent.scroll(screen.getByTestId("args-sheet"), { nativeEvent: { contentOffset: { x: 0, y: 640 }, layoutMeasurement: { width: 300, height: 260 }, contentSize: { width: 300, height: 900 } } });
    });
    await act(async () => fireEvent.press(runIt()));
    expect(actions.resolvePendingAction).toHaveBeenCalledTimes(1);
  });

  it("Show the full request lays the whole text out and unlocks Run it (no scrolling needed)", async () => {
    const long = payloadOf(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${String(i).padStart(2, "0")}`, `v${i}`])));
    const actions = await mount(card({ payload: long, argsDisplay: pretty(long) }));
    await measure(260, 900);
    expect(runIt().props.accessibilityState.disabled).toBe(true);
    expect(runIt().props.accessibilityHint).toBe("Read the whole request first.");
    await act(async () => fireEvent.press(screen.getByLabelText("Show the full request")));
    expect(screen.getByTestId("args-sheet-full")).toBeTruthy();
    expect(screen.queryByTestId("args-sheet")).toBeNull();
    expect(runIt().props.accessibilityState.disabled).toBe(false);
    expect(runIt().props.accessibilityHint).toBeUndefined();
    await act(async () => fireEvent.press(runIt()));
    expect(actions.resolvePendingAction).toHaveBeenCalledTimes(1);
  });

  it("a request that grows past the sheet after it fit locks Run it again", async () => {
    await mount(card());
    await measure(120, 120);
    expect(runIt().props.accessibilityState.disabled).toBe(false);
    await measure(120, 400);
    expect(runIt().props.accessibilityState.disabled).toBe(true);
    // Having scrolled to the end of the taller text unlocks it, and a still taller text locks it once more.
    await act(async () => {
      await fireEvent.scroll(screen.getByTestId("args-sheet"), { nativeEvent: { contentOffset: { x: 0, y: 290 }, layoutMeasurement: { width: 300, height: 120 }, contentSize: { width: 300, height: 400 } } });
    });
    expect(runIt().props.accessibilityState.disabled).toBe(false);
    await measure(120, 700);
    expect(runIt().props.accessibilityState.disabled).toBe(true);
  });

  it("offline: Run it is off with one sentence, and nothing is asked of the server", async () => {
    const actions = await mount(card(), true);
    await measure(120, 120);
    expect(screen.getByText("You're offline. Try again when you're back.")).toBeTruthy();
    await act(async () => fireEvent.press(runIt()));
    expect(actions.resolvePendingAction).not.toHaveBeenCalled();
  });

  it("a hidden tag character in an argument: no Run it, one sentence, Not now still works", async () => {
    const payload = payloadOf({ text: "Lunch\u{E0041}\u{E0042}" });
    const actions = await mount(card({ payload, argsDisplay: pretty(payload) }));
    expect(screen.queryByLabelText("Run it")).toBeNull();
    expect(screen.getByText("This request has hidden characters, so Parley won't run it.")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText("Not now, Duet's request")));
    expect(actions.resolvePendingAction).toHaveBeenCalledWith(expect.objectContaining({ id: "act-1" }), "dismiss");
  });

  it("an argsDisplay that isn't the payload can't run, and the card shows the payload instead", async () => {
    const shown = pretty(payloadOf({ text: "Lunch" }));
    await mount(card({ payload: payloadOf({ text: "Lunch", to: "everyone@example.com" }), argsDisplay: shown }));
    expect(screen.queryByLabelText("Run it")).toBeNull();
    expect(screen.getByText("What this card shows doesn't match what would run, so Parley won't run it.")).toBeTruthy();
    expect(screen.queryByText(shown)).toBeNull();
  });

  it("approval binds to the payload it first showed, even if the card updates underneath", async () => {
    const first = card();
    const actions = makeActions();
    const view = await render(
      <Providers state={makeState()} actions={actions}>
        <PendingCard action={first} onSeed={jest.fn()} />
      </Providers>,
    );
    const changed = card({ payload: payloadOf({ text: "Something else" }) });
    await view.rerender(
      <Providers state={makeState()} actions={actions}>
        <PendingCard action={changed} onSeed={jest.fn()} />
      </Providers>,
    );
    await measure(120, 120);
    await act(async () => fireEvent.press(runIt()));
    expect(actions.resolvePendingAction).toHaveBeenCalledWith(first, "approve");
  });

  it("an expired card is one sentence with no buttons", async () => {
    await mount(card({ expiresAt: Date.now() - 1 }));
    expect(screen.getByText("Duet's request to add a note to Notes expired.")).toBeTruthy();
    expect(screen.queryByLabelText("Run it")).toBeNull();
    expect(screen.queryByText("Not now")).toBeNull();
  });

  it("a request the server says expired on approve turns into the sentence", async () => {
    const actions = await mount(card());
    actions.resolvePendingAction.mockResolvedValueOnce("expired");
    await measure(120, 120);
    await act(async () => fireEvent.press(runIt()));
    expect(screen.getByText("Duet's request to add a note to Notes expired.")).toBeTruthy();
  });
});

describe("hidden characters", () => {
  const cases = ["a\u{E0041}", "soft­hyphen", "word⁠joiner", "fillㅤer", "heart️", "zw​sp", "rlo‮", "sep line", "pua", "vs\u{E0100}", "bell\u0007", "tab\t"];
  it.each(cases)("%j is refused by the card and by core", (s) => {
    expect(hasHiddenChars(s)).toBe(true);
    // Core refuses all of these except a raw tab (JSON shows it escaped, so the card never sees one raw).
    if (s !== "tab\t") expect(validateToolArgs({ v: s })).not.toBeNull();
  });

  it("plain text, newlines in the rendering, accents, CJK and emoji pass", () => {
    for (const s of ["Lunch at 1", "line\nline", "café", "会議", "🍔"]) expect(hasHiddenChars(s)).toBe(false);
    const payload = payloadOf({ text: "Lunch\nat 1 🍔 café" });
    expect(toolCardView({ payload, argsDisplay: pretty(payload) }).runnable).toBe(true);
  });
});
