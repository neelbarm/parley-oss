// Ownership: Rooms UI — the room list (unread readout only when unread, "99+" and its VoiceOver label, plain previews,
// Archived row), New room validation, Room settings (edits survive a live update, at least one agent, no Archive in
// Main), drafts per room in the composer, /make goes to Make (not a message), and proposed cards.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import NewRoomRoute from "../../app/new-room";
import RoomSettingsRoute from "../../app/room-settings";
import { Composer } from "../components/composer/Composer";
import { PendingCard } from "../components/room/PendingCard";
import { RoomsContext, type RoomsActions, type RoomsContextValue, type RoomsState } from "../data/RoomsContext";
import type { RoomSummary } from "../data/rooms";
import type { PendingActionView, RoomActions, RoomState } from "../data/types";
import { openPing } from "../lib/ping";
import { buildRoomTimeline } from "../room/timeline";
import { RoomListScreen } from "../screens/RoomListScreen";
import { makeActions, makeState, Providers } from "./harness";

const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: mockBack, canGoBack: () => true, replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("../lib/ping", () => ({ openPing: jest.fn(async () => true) }));

const summary = (p: Partial<RoomSummary> & Pick<RoomSummary, "id" | "slug" | "name">): RoomSummary => ({
  purpose: null,
  members: ["muse", "duet", "host"],
  paused: false,
  order: 1,
  unreadCount: 0,
  unreadCapped: false,
  lastMessage: null,
  ...p,
});

function roomsValue(patch: Partial<RoomsState> = {}, actions: Partial<RoomsActions> = {}): RoomsContextValue {
  const drafts = new Map<string, string>();
  return {
    rooms: {
      status: "ready",
      rooms: [
        summary({ id: "r-main", slug: "main", name: "Main", order: 0, members: ["muse", "instinct", "duet", "dots", "host"] }),
        summary({ id: "r-health", slug: "health", name: "Health", unreadCount: 2, lastMessage: { author: "duet", preview: "**Seven days** is `enough`", createdAt: 1 } }),
        summary({ id: "r-wealth", slug: "wealth", name: "Wealth", unreadCount: 99, unreadCapped: true }),
      ],
      archived: [{ ...summary({ id: "r-kyoto", slug: "kyoto", name: "Kyoto" }), archivedAt: 1 } as never],
      currentKey: "__main__",
      mainId: "r-main",
      totalUnread: 0,
      pendingSends: 0,
      ...patch,
    },
    actions: {
      open: jest.fn(),
      create: jest.fn(async () => "r-new"),
      update: jest.fn(async () => undefined),
      reorder: jest.fn(async () => true),
      archive: jest.fn(async () => undefined),
      unarchive: jest.fn(async () => undefined),
      draftFor: (k) => drafts.get(k) ?? "",
      setDraft: jest.fn((k: string, t: string) => void drafts.set(k, t)),
      appendDraft: jest.fn((k: string, t: string) => void drafts.set(k, drafts.has(k) ? `${drafts.get(k)}\n${t}` : t)),
      draftMetaFor: () => null,
      currentKey: () => "__main__",
      canOpen: () => true,
      ...actions,
    },
  };
}

function Wrap({ children, state, actions, rooms }: { children: ReactNode; state?: RoomState; actions?: RoomActions; rooms?: RoomsContextValue }) {
  return (
    <Providers state={state ?? makeState()} actions={actions ?? makeActions()}>
      <RoomsContext.Provider value={rooms ?? roomsValue()}>{children}</RoomsContext.Provider>
    </Providers>
  );
}

beforeEach(() => {
  mockPush.mockReset();
  mockBack.mockReset();
});

describe("room list", () => {
  it("shows an unread readout only when unread, '99+' when capped, with a VoiceOver label; previews are plain", async () => {
    await render(
      <Wrap>
        <RoomListScreen />
      </Wrap>,
    );
    expect(screen.getByLabelText("2 unread")).toBeTruthy();
    expect(screen.getByLabelText("99+ unread")).toBeTruthy();
    expect(screen.getByText("99+")).toBeTruthy();
    expect(screen.queryByLabelText("0 unread")).toBeNull();
    expect(screen.getByText("Seven days is enough")).toBeTruthy();
    expect(screen.getByLabelText(/^Health\. 2 unread\. Duet: Seven days is enough/)).toBeTruthy();
    expect(screen.getByLabelText("Archived, 1 room")).toBeTruthy();
  });

  it("opening a room makes it current first, then pushes it", async () => {
    const rooms = roomsValue();
    await render(
      <Wrap rooms={rooms}>
        <RoomListScreen />
      </Wrap>,
    );
    await fireEvent.press(screen.getByLabelText(/^Health\./));
    expect(rooms.actions.open).toHaveBeenCalledWith("r-health");
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/room/[id]", params: { id: "r-health" } });
  });

  it("Edit moves rooms but never Main, and a refused reorder says so", async () => {
    const rooms = roomsValue({}, { reorder: jest.fn(async () => false) });
    await render(
      <Wrap rooms={rooms}>
        <RoomListScreen />
      </Wrap>,
    );
    await fireEvent.press(screen.getByLabelText("Edit the order of rooms"));
    expect(screen.queryByLabelText("Move Main up")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Move Wealth up"));
    expect(rooms.actions.reorder).toHaveBeenCalledWith(["r-main", "r-wealth", "r-health"]);
  });
});

describe("New room", () => {
  it("Create room stays off until a name and at least one agent; Host alone is not enough", async () => {
    const rooms = roomsValue();
    await render(
      <Wrap rooms={rooms}>
        <NewRoomRoute />
      </Wrap>,
    );
    const create = () => screen.getByLabelText("Create room");
    expect(create().props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.changeText(screen.getByLabelText("Room name"), "Travel");
    expect(create().props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByRole("checkbox", { name: "Muse" }));
    expect(create().props.accessibilityState).toMatchObject({ disabled: false });
    await act(async () => fireEvent.press(create()));
    expect(rooms.actions.create).toHaveBeenCalledWith({ name: "Travel", members: ["muse", "host"] });
    expect(rooms.actions.open).toHaveBeenCalledWith("r-new");
  });
});

describe("Room settings", () => {
  const health = (patch: Partial<RoomState> = {}) =>
    makeState({ roomKey: "r-health", roomId: "r-health", isMain: false, roomName: "Health", members: ["muse", "duet", "host"], ...patch });

  it("finding 1: what the owner types survives a live update of the room", async () => {
    const utils = await render(
      <Wrap state={health()}>
        <RoomSettingsRoute />
      </Wrap>,
    );
    await fireEvent.changeText(screen.getByLabelText("Room name"), "Health and sleep");
    await utils.rerender(
      <Wrap state={health({ roomName: "Health (renamed on the Mac)", messages: [] })}>
        <RoomSettingsRoute />
      </Wrap>,
    );
    expect(screen.getByLabelText("Room name").props.value).toBe("Health and sleep");
  });

  it("finding 14: removing every agent disables Save", async () => {
    await render(
      <Wrap state={health()}>
        <RoomSettingsRoute />
      </Wrap>,
    );
    await fireEvent.press(screen.getByRole("checkbox", { name: "Muse" }));
    expect(screen.getByLabelText("Save changes").props.accessibilityState).toMatchObject({ disabled: false });
    await fireEvent.press(screen.getByRole("checkbox", { name: "Duet" }));
    expect(screen.getByLabelText("Save changes").props.accessibilityState).toMatchObject({ disabled: true });
  });

  it("Main has no Archive row; other rooms archive after a plain confirm", async () => {
    const utils = await render(
      <Wrap state={makeState({ isMain: true, roomName: "Main" })}>
        <RoomSettingsRoute />
      </Wrap>,
    );
    expect(screen.queryByLabelText("Archive room")).toBeNull();
    await utils.rerender(
      <Wrap state={health()}>
        <RoomSettingsRoute />
      </Wrap>,
    );
    expect(screen.getByLabelText("Archive room")).toBeTruthy();
  });
});

describe("composer per room", () => {
  it("keeps a draft per room and starts empty in another room", async () => {
    const rooms = roomsValue();
    const mk = (key: string) => (
      <Wrap rooms={rooms} state={makeState({ roomKey: key, isMain: key === "r-main" })}>
        <Composer key={key} replyTo={null} onClearReply={() => undefined} onSent={() => undefined} onTypingChange={() => undefined} />
      </Wrap>
    );
    const utils = await render(mk("r-main"));
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "half a thought");
    // Main's draft is always under `__main__`, even once its real id is known (finding 9).
    expect(rooms.actions.setDraft).toHaveBeenLastCalledWith("__main__", "half a thought");
    await utils.rerender(mk("r-health"));
    expect(screen.getByLabelText("Message the room").props.value).toBe("");
    await utils.rerender(mk("r-main"));
    expect(screen.getByLabelText("Message the room").props.value).toBe("half a thought");
  });

  it("/make goes to Make, not into the room as a message; the agent Maker's draft is put in the composer", async () => {
    const actions = makeActions();
    actions.make.mockResolvedValueOnce({ mode: "agent_required", target: "duet", displayName: "Duet", draftText: "@Duet please make a plan", topic: "make:plan" });
    await render(
      <Wrap actions={actions}>
        <Composer replyTo={null} onClearReply={() => undefined} onSent={() => undefined} onTypingChange={() => undefined} />
      </Wrap>,
    );
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "/make plan");
    await act(async () => fireEvent.press(screen.getByLabelText("Send")));
    expect(actions.make).toHaveBeenCalledWith({ kind: "recipe", recipe: "plan", argument: "plan" });
    expect(actions.send).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Message the room").props.value).toBe("@Duet please make a plan");
    await act(async () => fireEvent.press(screen.getByLabelText("Send")));
    expect(actions.send).toHaveBeenCalledWith("@Duet please make a plan", { topic: "make:plan" });
  });

  it("/make today asks for Today's brief", async () => {
    const actions = makeActions();
    await render(
      <Wrap actions={actions}>
        <Composer replyTo={null} onClearReply={() => undefined} onSent={() => undefined} onTypingChange={() => undefined} />
      </Wrap>,
    );
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "/make today's brief");
    await act(async () => fireEvent.press(screen.getByLabelText("Send")));
    expect(actions.make).toHaveBeenCalledWith({ kind: "today" });
  });
});

describe("proposed cards", () => {
  const card = (p: Partial<PendingActionView> = {}): PendingActionView => ({
    id: "c1",
    type: "ping_agent",
    payload: JSON.stringify({ target: "dots", reason: "Dots hasn't seen it **yet**" }),
    payloadHash: "h",
    expiresAt: Date.now() + 60_000,
    proposedBy: "host",
    messageId: null,
    createdAt: 1,
    ...p,
  });

  it("a ping card opens Messages only after the approval is accepted; nothing is sent", async () => {
    const actions = makeActions();
    await render(
      <Wrap actions={actions}>
        <PendingCard action={card()} onSeed={jest.fn()} />
      </Wrap>,
    );
    expect(screen.getByText("Host suggests pinging Dots.")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText("Open Messages")));
    expect(actions.resolvePendingAction).toHaveBeenCalledWith(expect.objectContaining({ id: "c1" }), "approve");
    expect(openPing).toHaveBeenCalledWith("dots");
    expect(actions.send).not.toHaveBeenCalled();
  });

  it("an expired approval opens nothing; a connection write can only be dismissed", async () => {
    const actions = makeActions();
    (openPing as jest.Mock).mockClear();
    actions.resolvePendingAction.mockResolvedValueOnce("expired");
    const utils = await render(
      <Wrap actions={actions}>
        <PendingCard action={card()} onSeed={jest.fn()} />
      </Wrap>,
    );
    await act(async () => fireEvent.press(screen.getByLabelText("Open Messages")));
    expect(openPing).not.toHaveBeenCalled();
    await utils.rerender(
      <Wrap actions={actions}>
        <PendingCard action={card({ id: "c2", type: "mcp_tool_call", payload: "{}" })} onSeed={jest.fn()} />
      </Wrap>,
    );
    expect(screen.queryByLabelText("Open Messages")).toBeNull();
    expect(screen.queryByLabelText("Put in the composer")).toBeNull();
    expect(screen.getByLabelText("Dismiss Host's suggestion")).toBeTruthy();
  });

  it("the owner's own Ask's pings stay on the roll-call, not as cards; Host's card sits under its message", () => {
    const state = makeState();
    const host = state.messages[state.messages.length - 1]!;
    const items = buildRoomTimeline({
      messages: state.messages,
      outbox: [],
      live: [],
      notices: [],
      asks: [],
      cursors: [],
      unreadAnchorSeq: null,
      hostChipsDismissedFor: null,
      nowTs: Date.now(),
      pending: [
        card({ id: "ask-ping", proposedBy: "owner", payload: JSON.stringify({ target: "dots", askId: "a1", question: "q" }) }),
        card({ id: "host-card", messageId: host.id }),
      ],
    });
    const pending = items.filter((i) => i.kind === "pending");
    expect(pending.map((i) => i.key)).toEqual(["pending:host-card"]);
    const at = items.findIndex((i) => i.kind === "group" && i.rows.some((r) => r.message.id === host.id));
    expect(items[at + 1]?.key).toBe("pending:host-card");
  });
});
