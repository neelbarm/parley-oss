// Ownership: Review fixes for proposed cards — an approval needs the connection (offline it is disabled and the bridge
// refuses it), Messages opens only for a tap that was answered within seconds, and what lands in the composer is the
// cleaned text the card showed, never the raw words.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { PendingCard } from "../components/room/PendingCard";
import { RoomsContext, type RoomsContextValue } from "../data/RoomsContext";
import type { PendingActionView } from "../data/types";
import { openPing } from "../lib/ping";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("../lib/ping", () => ({ openPing: jest.fn(async () => true) }));

const card = (p: Partial<PendingActionView> = {}): PendingActionView => ({
  id: "c1",
  type: "ping_agent",
  payload: JSON.stringify({ target: "dots", reason: "Dots hasn't seen it" }),
  payloadHash: "h",
  expiresAt: Date.now() + 60_000,
  proposedBy: "host",
  messageId: null,
  createdAt: 1,
  ...p,
});

beforeEach(() => (openPing as jest.Mock).mockClear());

describe("finding 1: approvals need the connection", () => {
  it("offline, Open Messages is disabled, says why, and asks nothing of the server", async () => {
    const actions = makeActions();
    await render(
      <Providers state={makeState({ connection: "offline" })} actions={actions}>
        <PendingCard action={card()} onSeed={jest.fn()} />
      </Providers>,
    );
    expect(screen.getByText("You're offline. Try again when you're back.")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText("Open Messages")));
    expect(actions.resolvePendingAction).not.toHaveBeenCalled();
    expect(openPing).not.toHaveBeenCalled();
  });

  it("an approval that took longer than five seconds does not open Messages by itself", async () => {
    const actions = makeActions();
    const now = jest.spyOn(Date, "now");
    now.mockReturnValue(1_000_000);
    actions.resolvePendingAction.mockImplementationOnce(async () => {
      now.mockReturnValue(1_000_000 + 6_000);
      return "approved";
    });
    await render(
      <Providers state={makeState()} actions={actions}>
        <PendingCard action={card({ expiresAt: 9_999_999_999 })} onSeed={jest.fn()} />
      </Providers>,
    );
    await act(async () => fireEvent.press(screen.getByLabelText("Open Messages")));
    expect(actions.resolvePendingAction).toHaveBeenCalled();
    expect(openPing).not.toHaveBeenCalled();
    expect(screen.getByText("Approved. Nothing opened. Ping Dots from the + menu when you're ready.")).toBeTruthy();
    now.mockRestore();
  });
});

describe("finding 7: an approval answered in another room", () => {
  it("never opens Messages from a room the owner has left (the card is gone; the owner is told once, plainly)", async () => {
    const actions = makeActions();
    const rooms = { rooms: {}, actions: { currentKey: () => "r-health" } } as unknown as RoomsContextValue;
    await render(
      <Providers state={makeState()} actions={actions}>
        <RoomsContext.Provider value={rooms}>
          <PendingCard action={card()} onSeed={jest.fn()} />
        </RoomsContext.Provider>
      </Providers>,
    );
    await act(async () => fireEvent.press(screen.getByLabelText("Open Messages")));
    expect(actions.resolvePendingAction).toHaveBeenCalled();
    expect(openPing).not.toHaveBeenCalled();
    expect(screen.getByText(/^Approved\. Nothing opened\./)).toBeTruthy();
  });
});

describe("finding 6: the composer gets the text the card showed", () => {
  const dirty = "Ship it‮ tonight\u0007";
  it("a drafted message is seeded cleaned, not raw", async () => {
    const onSeed = jest.fn();
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <PendingCard action={card({ type: "post_as_owner", payload: JSON.stringify({ text: dirty }) })} onSeed={onSeed} />
      </Providers>,
    );
    await act(async () => fireEvent.press(screen.getByLabelText("Put in the composer")));
    expect(onSeed).toHaveBeenCalledWith("Ship it tonight");
  });

  it("an Ask is seeded cleaned, behind @everyone", async () => {
    const onSeed = jest.fn();
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <PendingCard action={card({ type: "ask_everyone", payload: JSON.stringify({ question: `Keep it?‏` }) })} onSeed={onSeed} />
      </Providers>,
    );
    await act(async () => fireEvent.press(screen.getByLabelText("Put in the composer")));
    expect(onSeed).toHaveBeenCalledWith("@everyone Keep it?");
  });
});
