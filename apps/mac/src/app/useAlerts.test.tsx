// Ownership: hook tests for useAlerts — current-room skipping, no doubles, room-name notification title, Dock badge sum.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomProvider } from "../data/RoomContext";
import { Store } from "../data/store";
import type { RoomMessage } from "@parley/core";
import type { AlertFeed, AlertSettings, AlertsPort } from "../data/alerts/types";
import { emptyRoomState, type PendingActionView, type RoomBackend, type RoomState, type RoomSummary } from "../data/types";
import { uiActions } from "./uiStore";
import { useAlerts } from "./useAlerts";

const mocks = vi.hoisted(() => ({
  notify: vi.fn(async (_t: string, _b: string, _o?: { silent?: boolean }) => undefined),
  setDockBadge: vi.fn(async () => undefined),
  attentionCb: null as ((attentive: boolean) => void) | null,
  alertClick: null as ((roomId: string) => void) | null,
  switchRoom: vi.fn((_id: string) => undefined),
}));

vi.mock("../platform/native", async (orig) => {
  const actual = await orig<typeof import("../platform/native")>();
  return {
    ...actual,
    notify: mocks.notify,
    setDockBadge: mocks.setDockBadge,
    onAlertClick: (cb: (roomId: string) => void) => {
      mocks.alertClick = cb;
      return () => {
        mocks.alertClick = null;
      };
    },
    onAttentionChange: (cb: (attentive: boolean) => void) => {
      mocks.attentionCb = cb;
      cb(true);
      return () => {
        mocks.attentionCb = null;
      };
    },
  };
});

let server: AlertSettings = { quietHours: { startMin: 1320, endMin: 420, isDefault: true }, previews: false };
// A deployed MAC13 server always sends the approvals list (empty here). An older server sends none: `OLD_SERVER_FEED`.
const NO_FEED: AlertFeed = { needs: 0, dueToday: 0, jobsRoomId: null, due: [], approvals: [] };
const OLD_SERVER_FEED: AlertFeed = { needs: 0, dueToday: 0, jobsRoomId: null, due: [] };

const watchedDays: string[] = [];

function makeFakeAlerts(initial: AlertFeed = NO_FEED) {
  let push: ((f: AlertFeed) => void) | null = null;
  const port: AlertsPort = {
    watchFeed: (dayKey, cb) => {
      watchedDays.push(dayKey);
      push = cb;
      cb(initial);
      return () => {
        push = null;
      };
    },
    getSettings: async () => server,
    setQuietHours: async () => ({ startMin: 1320, endMin: 420, isDefault: true }),
    setPreviews: async (on) => on,
  };
  return { port, feed: (f: AlertFeed) => act(() => push?.(f)) };
}

function makeLiveHarness(initial: RoomState, withAlerts = true, initialFeed: AlertFeed = NO_FEED) {
  const store = new Store<RoomState>(initial);
  const fake = makeFakeAlerts(initialFeed);
  const backend: RoomBackend = {
    ...(withAlerts ? { alerts: fake.port } : {}),
    mode: "live",
    getState: () => store.get(),
    subscribe: (l) => store.subscribe(l),
    start: () => () => undefined,
    switchRoom: (id) => mocks.switchRoom(id),
    watchMemberSettings: () => () => undefined,
    closeAsk: async () => undefined,
    setAskBasis: async () => undefined,
    requestVerdict: async () => ({ created: true }),
    watchAsk: () => () => undefined,
    setMemberSettings: async () => undefined,
    createRoom: async () => {
      throw new Error("unused");
    },
    updateRoom: async () => undefined,
    reorderRooms: async () => undefined,
    archiveRoom: async () => undefined,
    unarchiveRoom: async () => undefined,
    send: () => undefined,
    retry: () => undefined,
    dismissOutbox: () => undefined,
    loadOlder: async () => undefined,
    markRead: () => undefined,
    pin: async () => undefined,
    unpin: async () => undefined,
    tick: async () => undefined,
    getArtifact: async () => null,
    getVersionText: async () => "",
    mintSignedUrl: async () => null,
    getVersionBytes: async () => ({ bytes: new Uint8Array(0), mime: "application/octet-stream" }),
    saveWaveform: async () => ({ saved: true }),
    toggleReaction: async () => undefined,
    answerQuestion: async () => undefined,
    hideMessage: async () => undefined,
    unhideMessage: async () => undefined,
    listHiddenMessages: async () => [],
    revertArtifact: async () => false,
    setAgentMode: async () => undefined,
    setAgentPaused: async () => undefined,
    setRoomPaused: async () => undefined,
    listTokens: async () => [],
    createToken: async () => "",
    revokeToken: async () => undefined,
    listDevices: async () => [],
    revokeDevice: async () => undefined,
    signOut: async () => undefined,
    dismissNotice: () => undefined,
    fileIn: async () => undefined,
    dismissUpload: () => undefined,
    cancelUpload: () => undefined,
    make: async () => ({ mode: "host" }),
    refreshToday: async () => ({ mode: "host" }),
    compareAsk: async () => ({ mode: "host" }),
    resolvePendingAction: async () => "dismissed",
    postAsAgent: async () => undefined,
    listConnections: async () => ({ keyConfigured: true, statusNote: null, agentsCanUseConnections: false, maxConnectors: 3, presets: [], connectors: [] }),
    listToolCalls: async () => [],
    addConnection: async () => ({ connectorId: "c", status: "active" as const, toolCount: 0, lastError: null }),
    startConnectionSignIn: async () => ({ authorizeUrl: null, expiresAt: null, signInHost: "", crossOrigin: false, needsConfirmation: false }),
    refreshConnectionTools: async () => ({ status: "active" as const, toolCount: 0, lastError: null }),
    setConnectionMode: async () => undefined,
    setConnectionToolMode: async () => undefined,
    trustConnectionTools: async () => undefined,
    removeConnection: async () => undefined,
    setAgentConnectionAccess: async () => undefined,
  };
  return { store, backend, feed: fake.feed };
}

function AlertsProbe() {
  useAlerts();
  return null;
}

const roomHealth: RoomSummary = {
  id: "room-health",
  slug: "health",
  name: "Health",
  purpose: null,
  members: ["muse", "host"],
  paused: false,
  order: 1,
  unreadCount: 0,
  unreadCapped: false,
  lastMessage: { author: "muse", preview: "old", createdAt: 1000 },
};

const roomWealth: RoomSummary = {
  id: "room-wealth",
  slug: "wealth",
  name: "Wealth",
  purpose: null,
  members: ["duet", "host"],
  paused: false,
  order: 2,
  unreadCount: 1,
  unreadCapped: false,
  lastMessage: { author: "duet", preview: "old wealth", createdAt: 1000 },
};

// 2026-12-09 10:00 in New York: outside quiet hours. NIGHT is 23:00 there.
const DAY = Date.UTC(2026, 11, 9, 15, 0, 0);
const NIGHT = Date.UTC(2026, 11, 10, 4, 0, 0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(DAY);
  mocks.notify.mockClear();
  mocks.setDockBadge.mockClear();
  mocks.attentionCb = null;
  watchedDays.length = 0;
  localStorage.removeItem("parley.alerts.rundownDay");
  localStorage.removeItem("parley.alerts.approvalIds");
  mocks.switchRoom.mockClear();
  server = { quietHours: { startMin: 1320, endMin: 420, isDefault: true }, previews: false };
  uiActions.setAlertPrefs({ previews: false, quietHours: null });
});
afterEach(() => {
  vi.useRealTimers();
});

const ownerMsg = {
  id: "m1", seq: 1, author: "owner" as const, authorType: "human" as const, text: "check in", mentions: [], via: "app" as const, hop: 0, createdAt: 1000, status: "sent" as const,
};
const agentMsg = (over: Partial<RoomMessage> = {}): RoomMessage => ({
  id: "m2", seq: 2, author: "muse", authorType: "agent", text: "hydrate", mentions: [], via: "mcp", hop: 1, createdAt: 2000, status: "sent", ...over,
});

async function mountReady(initial: Partial<RoomState> = {}) {
  const h = makeLiveHarness({
    ...emptyRoomState(), phase: "ready", currentRoomId: "room-health", roomName: "Health", rooms: [roomHealth, roomWealth], lastReadSeq: 1, messages: [ownerMsg], ...initial,
  });
  render(
    <RoomProvider backend={h.backend}>
      <AlertsProbe />
    </RoomProvider>,
  );
  await act(async () => {});
  act(() => mocks.attentionCb?.(false));
  return h;
}

const push = (h: { store: Store<RoomState> }, m: RoomMessage) =>
  act(() => h.store.update((s) => ({ ...s, messages: [...s.messages, m] })));

describe("useAlerts (MAC11)", () => {
  it("one banner per event in the open room, none from the rooms-list path for it; background rooms alert once", async () => {
    const h = await mountReady();
    act(() =>
      h.store.update((s) => ({
        ...s,
        rooms: [{ ...roomHealth, unreadCount: 1, lastMessage: { author: "muse", preview: "hydrate", createdAt: 2000 } }, roomWealth],
        messages: [...s.messages, agentMsg({ mentions: ["owner"] })],
      })),
    );
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Health", "Muse mentioned you.", { silent: false });
    mocks.notify.mockClear();
    act(() =>
      h.store.update((s) => ({
        ...s,
        rooms: [s.rooms[0]!, { ...roomWealth, unreadCount: 2, lastMessage: { author: "duet", preview: "rebalance", createdAt: 3000 } }],
      })),
    );
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Wealth", "1 new message from Duet.", { silent: false });
  });

  it("classifies a reply to the owner and a question card", async () => {
    const h = await mountReady();
    push(h, agentMsg({ id: "m3", seq: 3, author: "instinct", replyTo: "m1" }));
    expect(mocks.notify).toHaveBeenLastCalledWith("Health", "Instinct answered you.", { silent: false });
    push(h, agentMsg({ id: "m4", seq: 4, author: "duet", questionId: "q1" }));
    expect(mocks.notify).toHaveBeenLastCalledWith("Health", "Duet asks you a question.", { silent: false });
    expect(mocks.notify).toHaveBeenCalledTimes(2);
  });

  it("previews on shows the start of the message as plain text; off never does", async () => {
    server = { ...server, previews: true };
    const h = await mountReady();
    push(h, agentMsg({ mentions: ["owner"], text: "**Tuesday** morning" }));
    expect(mocks.notify).toHaveBeenLastCalledWith("Muse in Health", "Tuesday morning", { silent: false });
  });

  it("Host's empty thinking row does not alert; the reply does when its words land", async () => {
    const h = await mountReady({ messages: [] });
    const host = (status: "thinking" | "done", text: string) => agentMsg({ id: "h2", author: "host", via: "host", text, status });
    act(() => h.store.update((s) => ({ ...s, messages: [host("thinking", "")] })));
    expect(mocks.notify).not.toHaveBeenCalled();
    act(() => h.store.update((s) => ({ ...s, messages: [host("done", "Here is the list.")] })));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Health", "1 new message from Host.", { silent: false });
  });

  it("does not alert while the window is attentive", async () => {
    const h = await mountReady();
    act(() => mocks.attentionCb?.(true));
    push(h, agentMsg({ mentions: ["owner"] }));
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("an approval's card message is one Needs-you alert, not also a message alert", async () => {
    const h = await mountReady();
    const action: PendingActionView = { id: "pa1", type: "mcp_tool_call", payload: "{}", payloadHash: "h", expiresAt: DAY + 3_600_000, proposedBy: "host", messageId: "m-card", createdAt: 2000 };
    act(() =>
      h.store.update((s) => ({
        ...s,
        pendingActions: [action],
        messages: [...s.messages, agentMsg({ id: "m-card", seq: 5, author: "host", via: "host", mentions: ["owner"] })],
      })),
    );
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Needs you", "Host is waiting for your approval in Health.", { silent: false, roomId: "room-health" });
  });

  it("alerts nothing for the owner's own messages, and nothing for rooms the Jobs desk posts into", async () => {
    const h = await mountReady();
    h.feed({ ...NO_FEED, jobsRoomId: "room-wealth" });
    push(h, agentMsg({ id: "m9", seq: 9, author: "owner", authorType: "human" }));
    expect(mocks.notify).not.toHaveBeenCalled();
    act(() =>
      h.store.update((s) => ({
        ...s,
        rooms: [s.rooms[0]!, { ...roomWealth, unreadCount: 2, lastMessage: { author: "duet", preview: "a listing", createdAt: 3000 } }],
      })),
    );
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("quiet hours hold the banner and show it once, as itself, when they end", async () => {
    vi.setSystemTime(NIGHT);
    const h = await mountReady();
    push(h, agentMsg({ mentions: ["owner"] }));
    expect(mocks.notify).not.toHaveBeenCalled();
    // Any other change in between re-runs the plan: the held mention must not be sent twice.
    act(() => h.store.update((s) => ({ ...s, roomName: "Health care" })));
    expect(mocks.notify).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(8 * 3_600_000 + 5 * 60_000)); // 07:00 passes
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Health", "Muse mentioned you.", { silent: false });
  });

  it("several held alerts show as one count; none of their text", async () => {
    vi.setSystemTime(NIGHT);
    const h = await mountReady();
    push(h, agentMsg({ mentions: ["owner"], text: "secret one" }));
    push(h, agentMsg({ id: "m3", seq: 3, author: "duet", questionId: "q1", text: "secret two" }));
    act(() => vi.advanceTimersByTime(9 * 3_600_000));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Parley", "2 alerts came in during quiet hours", { silent: false });
  });

  it("what was held is not shown if the owner is looking at the window when quiet hours end", async () => {
    vi.setSystemTime(NIGHT);
    const h = await mountReady();
    push(h, agentMsg({ mentions: ["owner"] }));
    act(() => mocks.attentionCb?.(true));
    act(() => vi.advanceTimersByTime(9 * 3_600_000));
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("a held approval that was answered before quiet hours ended is dropped", async () => {
    vi.setSystemTime(NIGHT);
    const h = await mountReady();
    const action: PendingActionView = { id: "pa1", type: "mcp_tool_call", payload: "{}", payloadHash: "h", expiresAt: NIGHT + 12 * 3_600_000, proposedBy: "host", messageId: null, createdAt: 2000 };
    act(() => h.store.update((s) => ({ ...s, pendingActions: [action] })));
    act(() => h.store.update((s) => ({ ...s, pendingActions: [] })));
    act(() => vi.advanceTimersByTime(9 * 3_600_000));
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("uses the owner's own quiet hours", async () => {
    server = { ...server, quietHours: { startMin: 9 * 60, endMin: 11 * 60, isDefault: false } };
    const h = await mountReady();
    push(h, agentMsg({ mentions: ["owner"] }));
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("the rundown is silent, and only the first of a day alerts", async () => {
    const h = await mountReady({ currentRoomId: null, roomName: "Main", rooms: [{ ...roomHealth, id: "room-main", slug: "main", name: "Main" }, roomWealth] });
    push(h, agentMsg({ author: "instinct", topic: "rundown", text: "Three things today." }));
    expect(mocks.notify).toHaveBeenCalledWith("Today", "Instinct's rundown is in.", { silent: true });
    push(h, agentMsg({ id: "m7", seq: 7, author: "instinct", topic: "rundown", text: "Restated." }));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
  });

  it("the Dock badge is needs plus due today; unread messages do not count; the switch turns it off", async () => {
    const h = await mountReady();
    h.feed({ ...NO_FEED, needs: 2, dueToday: 1 });
    expect(mocks.setDockBadge).toHaveBeenLastCalledWith(3);
    act(() => h.store.update((s) => ({ ...s, rooms: [{ ...roomHealth, unreadCount: 40 }, roomWealth] })));
    expect(mocks.setDockBadge).toHaveBeenLastCalledWith(3);
    act(() => uiActions.setDockBadgeOn(false));
    expect(mocks.setDockBadge).toHaveBeenLastCalledWith(0);
    act(() => uiActions.setDockBadgeOn(true));
  });

  it("a to-do with a time alerts 15 minutes before, once, and quiet hours let the one the owner timed personally through", async () => {
    const h = await mountReady();
    h.feed({ ...NO_FEED, due: [{ id: "d1", dueAt: DAY + 30 * 60_000, filedBy: "owner", text: "Call" }] });
    expect(mocks.notify).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(15 * 60_000 + 1000));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify.mock.calls[0]![0]).toMatch(/^Due at /);
    expect(mocks.notify.mock.calls[0]![1]).toBe("A to-do you timed.");
    act(() => vi.advanceTimersByTime(20 * 60_000));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
  });

  it("a to-do already past its lead time when the app opens does not alert", async () => {
    const h = makeLiveHarness(
      { ...emptyRoomState(), phase: "ready", currentRoomId: "room-health", roomName: "Health", rooms: [roomHealth], lastReadSeq: 1, messages: [] },
      true,
      { ...NO_FEED, due: [{ id: "d0", dueAt: DAY + 5 * 60_000, filedBy: "owner", text: "Call" }] },
    );
    render(
      <RoomProvider backend={h.backend}>
        <AlertsProbe />
      </RoomProvider>,
    );
    await act(async () => {});
    act(() => mocks.attentionCb?.(false));
    act(() => vi.advanceTimersByTime(60_000));
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("an agent-filed to-do is held by quiet hours; one the owner timed alerts through them", async () => {
    vi.setSystemTime(NIGHT);
    const h = await mountReady();
    h.feed({
      ...NO_FEED,
      due: [
        { id: "d1", dueAt: NIGHT + 10 * 60_000, filedBy: "muse", text: "theirs" },
        { id: "d2", dueAt: NIGHT + 12 * 60_000, filedBy: "owner", text: "mine" },
      ],
    });
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify.mock.calls[0]![1]).toBe("A to-do you timed.");
  });

  it("a backend without the Alerts port still runs: no badge, no crash, messages still alert", async () => {
    const h = makeLiveHarness(
      { ...emptyRoomState(), phase: "ready", currentRoomId: "room-health", roomName: "Health", rooms: [roomHealth], lastReadSeq: 1, messages: [ownerMsg] },
      false,
    );
    render(
      <RoomProvider backend={h.backend}>
        <AlertsProbe />
      </RoomProvider>,
    );
    await act(async () => {});
    act(() => mocks.attentionCb?.(false));
    push(h, agentMsg({ mentions: ["owner"] }));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.setDockBadge).toHaveBeenLastCalledWith(0);
  });

  it("a to-do with a time alerts even while the owner is looking at the window (MAC11 review: it is not on screen in a room)", async () => {
    const h = await mountReady();
    act(() => mocks.attentionCb?.(true));
    h.feed({ ...NO_FEED, due: [{ id: "d1", dueAt: DAY + 30 * 60_000, filedBy: "owner", text: "Call" }] });
    act(() => vi.advanceTimersByTime(15 * 60_000 + 1000));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify.mock.calls[0]![1]).toBe("A to-do you timed.");
  });

  it("asks for today's New York day, and asks again after midnight so due-today and the badge never go stale (MAC11 review)", async () => {
    await mountReady();
    expect(watchedDays).toEqual(["2026-12-09"]);
    act(() => vi.advanceTimersByTime(14 * 3_600_000 + 2 * 60_000)); // past 00:00 New York
    expect(watchedDays.at(-1)).toBe("2026-12-10");
  });

  it("after a sleep that slept through midnight, coming back to the window asks for the new day", async () => {
    await mountReady();
    act(() => vi.setSystemTime(DAY + 20 * 3_600_000)); // the timer never ran: the Mac slept
    act(() => mocks.attentionCb?.(true));
    expect(watchedDays.at(-1)).toBe("2026-12-10");
  });

  describe("background rooms say why (MAC11 review: rooms.list carries the newest message's flags)", () => {
    const wealthSays = (h: { store: Store<RoomState> }, last: RoomSummary["lastMessage"]) =>
      act(() => h.store.update((s) => ({ ...s, rooms: [s.rooms[0]!, { ...roomWealth, unreadCount: 2, lastMessage: last }] })));

    it("a mention or a question in a room the owner is not in says so", async () => {
      const h = await mountReady();
      wealthSays(h, { author: "duet", preview: "hey", createdAt: 3000, mentionsOwner: true, isQuestion: false, isRundown: false, pasted: false });
      expect(mocks.notify).toHaveBeenLastCalledWith("Wealth", "Duet mentioned you.", { silent: false });
      wealthSays(h, { author: "duet", preview: "which?", createdAt: 4000, mentionsOwner: false, isQuestion: true, isRundown: false, pasted: false });
      expect(mocks.notify).toHaveBeenLastCalledWith("Wealth", "Duet asks you a question.", { silent: false });
      expect(mocks.notify).toHaveBeenCalledTimes(2);
    });

    it("the owner's own paste never alerts", async () => {
      const h = await mountReady();
      wealthSays(h, { author: "duet", preview: "pasted", createdAt: 3000, mentionsOwner: false, isQuestion: false, isRundown: false, pasted: true });
      expect(mocks.notify).not.toHaveBeenCalled();
    });

    it("the rundown in Main while another room is open is the silent rundown, once a day", async () => {
      const main: RoomSummary = { ...roomHealth, id: "room-main", slug: "main", name: "Parley", unreadCount: 0, lastMessage: { author: "instinct", preview: "old", createdAt: 1000 } };
      const h = await mountReady({ rooms: [roomHealth, main] });
      const rundown = { author: "instinct" as const, preview: "Three things", createdAt: 3000, mentionsOwner: false, isQuestion: false, isRundown: true, pasted: false };
      act(() => h.store.update((s) => ({ ...s, rooms: [roomHealth, { ...main, unreadCount: 1, lastMessage: rundown }] })));
      expect(mocks.notify).toHaveBeenCalledTimes(1);
      expect(mocks.notify).toHaveBeenCalledWith("Today", "Instinct's rundown is in.", { silent: true });
      act(() => h.store.update((s) => ({ ...s, rooms: [roomHealth, { ...main, unreadCount: 2, lastMessage: { ...rundown, createdAt: 4000 } }] })));
      expect(mocks.notify).toHaveBeenCalledTimes(1);
    });

    it("Main is called Main in a banner, though its row says Parley, open or not", async () => {
      const main: RoomSummary = { ...roomHealth, id: "room-main", slug: "main", name: "Parley", unreadCount: 0, lastMessage: { author: "muse", preview: "old", createdAt: 1000 } };
      const h = await mountReady({ rooms: [roomHealth, main] });
      act(() => h.store.update((s) => ({ ...s, rooms: [roomHealth, { ...main, unreadCount: 1, lastMessage: { author: "muse", preview: "x", createdAt: 3000, mentionsOwner: true, isQuestion: false, isRundown: false, pasted: false } }] })));
      expect(mocks.notify).toHaveBeenLastCalledWith("Main", "Muse mentioned you.", { silent: false });
    });

    it("the open Main is called Main too", async () => {
      const main: RoomSummary = { ...roomHealth, id: "room-main", slug: "main", name: "Parley" };
      const h = await mountReady({ currentRoomId: "room-main", roomName: "Parley", rooms: [main, roomWealth] });
      push(h, agentMsg({ mentions: ["owner"] }));
      expect(mocks.notify).toHaveBeenLastCalledWith("Main", "Muse mentioned you.", { silent: false });
    });

    it("before the open room is known (Main), Main's newest message is not alerted twice", async () => {
      const main: RoomSummary = { ...roomHealth, id: "room-main", slug: "main", name: "Parley", unreadCount: 0, lastMessage: { author: "muse", preview: "old", createdAt: 1000 } };
      const h = await mountReady({ currentRoomId: null, roomName: "Main", rooms: [main, roomWealth] });
      act(() =>
        h.store.update((s) => ({
          ...s,
          rooms: [{ ...main, unreadCount: 1, lastMessage: { author: "muse", preview: "x", createdAt: 2000, mentionsOwner: true, isQuestion: false, isRundown: false, pasted: false } }, roomWealth],
          messages: [...s.messages, agentMsg({ mentions: ["owner"] })],
        })),
      );
      expect(mocks.notify).toHaveBeenCalledTimes(1);
    });
  });

  it("the once-a-day rundown survives a restart of the app", async () => {
    const mainState = { currentRoomId: null, roomName: "Main", rooms: [{ ...roomHealth, id: "room-main", slug: "main", name: "Main" }, roomWealth] };
    const first = await mountReady(mainState);
    push(first, agentMsg({ author: "instinct", topic: "rundown", text: "Three things today." }));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    cleanup();
    const again = await mountReady(mainState);
    push(again, agentMsg({ id: "m8", seq: 8, author: "instinct", topic: "rundown", text: "Restated." }));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
  });
});

describe("useAlerts: approvals in other rooms (MAC13)", () => {
  const approval = (id: string, roomId: string, agent = "muse", title = "Muse wants to post as you.") => ({ id, roomId, agent, title });
  const pending = (id: string, proposedBy: PendingActionView["proposedBy"] = "muse"): PendingActionView => ({
    id, type: "post_as_owner", payload: "{}", payloadHash: "h", expiresAt: DAY + 3_600_000, proposedBy, messageId: null, createdAt: 2000,
  });

  it("an approval waiting in another room alerts once, in the core words; clicking it opens that room", async () => {
    const h = await mountReady();
    h.feed({ ...NO_FEED, needs: 1, approvals: [approval("a1", "room-wealth")] });
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Needs you", "Muse is waiting for your approval in Wealth.", { silent: false, roomId: "room-wealth" });
    // The feed re-runs (a reconnect, another row): the same approval never alerts again.
    h.feed({ ...NO_FEED, needs: 2, dueToday: 1, approvals: [approval("a1", "room-wealth")] });
    h.feed({ ...NO_FEED, needs: 1, approvals: [approval("a1", "room-wealth")] });
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    act(() => mocks.alertClick?.("room-wealth"));
    expect(mocks.switchRoom).toHaveBeenCalledWith("room-wealth");
    // A room the Mac does not know opens nothing.
    act(() => mocks.alertClick?.("room-gone"));
    expect(mocks.switchRoom).toHaveBeenCalledTimes(1);
  });

  it("previews on: the body is Parley's summary of the request", async () => {
    server = { ...server, previews: true };
    const h = await mountReady();
    h.feed({ ...NO_FEED, needs: 1, approvals: [approval("a1", "room-wealth", "host", "Host wants to ping Dots.")] });
    expect(mocks.notify).toHaveBeenCalledWith("Needs you", "Host wants to ping Dots.", { silent: false, roomId: "room-wealth" });
  });

  it("the open room's approval alerts once, through the open room, whichever news comes first", async () => {
    const h = await mountReady();
    h.feed({ ...NO_FEED, needs: 1, approvals: [approval("a1", "room-health")] });
    act(() => h.store.update((s) => ({ ...s, pendingActions: [pending("a1")] })));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    act(() => h.store.update((s) => ({ ...s, pendingActions: [pending("a1"), pending("a2")] })));
    h.feed({ ...NO_FEED, needs: 2, approvals: [approval("a1", "room-health"), approval("a2", "room-health")] });
    expect(mocks.notify).toHaveBeenCalledTimes(2);
    expect(mocks.notify).toHaveBeenLastCalledWith("Needs you", "Muse is waiting for your approval in Health.", { silent: false, roomId: "room-health" });
  });

  it("moving between rooms never alerts an approval a second time", async () => {
    const h = await mountReady();
    h.feed({ ...NO_FEED, needs: 1, approvals: [approval("a1", "room-wealth")] });
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    // The owner opens Wealth (the alert's room); its pending list now holds the approval.
    act(() => h.store.update((s) => ({ ...s, currentRoomId: "room-wealth", roomName: "Wealth", pendingActions: [pending("a1")], messages: [] })));
    // And back to Health: Wealth is a background room again, and the feed still lists it.
    act(() => h.store.update((s) => ({ ...s, currentRoomId: "room-health", roomName: "Health", pendingActions: [], messages: [ownerMsg] })));
    h.feed({ ...NO_FEED, needs: 1, dueToday: 1, approvals: [approval("a1", "room-wealth")] });
    expect(mocks.notify).toHaveBeenCalledTimes(1);
  });

  it("the first look only records what already waits, and a restart never alerts one the owner was alerted about", async () => {
    const first = makeLiveHarness(
      { ...emptyRoomState(), phase: "ready", currentRoomId: "room-health", roomName: "Health", rooms: [roomHealth, roomWealth], lastReadSeq: 1, messages: [ownerMsg] },
      true,
      { ...NO_FEED, needs: 1, approvals: [approval("old", "room-wealth")] },
    );
    render(
      <RoomProvider backend={first.backend}>
        <AlertsProbe />
      </RoomProvider>,
    );
    await act(async () => {});
    act(() => mocks.attentionCb?.(false));
    expect(mocks.notify).not.toHaveBeenCalled();
    first.feed({ ...NO_FEED, needs: 2, approvals: [approval("old", "room-wealth"), approval("a2", "room-wealth", "duet")] });
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    cleanup();
    // After a restart the first answer may be empty (still loading); the approval then reappears.
    const again = await mountReady();
    again.feed({ ...NO_FEED, needs: 1, approvals: [approval("a2", "room-wealth", "duet")] });
    expect(mocks.notify).toHaveBeenCalledTimes(1);
  });

  it("a feed from an older server does not count as the first look: when the new server's list arrives, what already waits only records (MAC13 review)", async () => {
    const h = makeLiveHarness(
      { ...emptyRoomState(), phase: "ready", currentRoomId: "room-health", roomName: "Health", rooms: [roomHealth, roomWealth], lastReadSeq: 1, messages: [ownerMsg] },
      true,
      OLD_SERVER_FEED,
    );
    render(
      <RoomProvider backend={h.backend}>
        <AlertsProbe />
      </RoomProvider>,
    );
    await act(async () => {});
    act(() => mocks.attentionCb?.(false));
    h.feed({ ...OLD_SERVER_FEED, needs: 2 });
    // Convex is deployed under the running Mac: the list appears with two approvals that were already waiting.
    h.feed({ ...OLD_SERVER_FEED, needs: 2, approvals: [approval("w1", "room-wealth"), approval("w2", "room-wealth", "duet")] });
    expect(mocks.notify).not.toHaveBeenCalled();
    h.feed({ ...OLD_SERVER_FEED, needs: 3, approvals: [approval("w3", "room-wealth", "host"), approval("w1", "room-wealth"), approval("w2", "room-wealth", "duet")] });
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Needs you", "Host is waiting for your approval in Wealth.", { silent: false, roomId: "room-wealth" });
  });

  it("at launch, the open room's approval that already waits does not alert when its list loads after the feed (MAC13 review)", async () => {
    const h = makeLiveHarness(
      { ...emptyRoomState(), phase: "ready", currentRoomId: "room-health", roomName: "Health", rooms: [roomHealth, roomWealth], lastReadSeq: 1, messages: [ownerMsg] },
      true,
      { ...NO_FEED, needs: 1, approvals: [approval("a0", "room-health")] },
    );
    render(
      <RoomProvider backend={h.backend}>
        <AlertsProbe />
      </RoomProvider>,
    );
    await act(async () => {});
    act(() => mocks.attentionCb?.(false));
    // The open room's pending list was still loading; now it arrives with the approval that was already waiting.
    act(() => h.store.update((s) => ({ ...s, pendingActions: [pending("a0")] })));
    expect(mocks.notify).not.toHaveBeenCalled();
    // A new one in the open room still alerts.
    act(() => h.store.update((s) => ({ ...s, pendingActions: [pending("a0"), pending("a1")] })));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
  });

  it("never alerts the owner's own, the Jobs room's, or while the owner is looking at the window", async () => {
    const h = await mountReady();
    h.feed({ ...NO_FEED, jobsRoomId: "room-wealth", approvals: [approval("j1", "room-wealth")] });
    h.feed({ ...NO_FEED, jobsRoomId: "room-wealth", approvals: [approval("j1", "room-wealth"), approval("own", "room-career", "owner", "You want to ping Muse.")] });
    expect(mocks.notify).not.toHaveBeenCalled();
    act(() => mocks.attentionCb?.(true));
    h.feed({ ...NO_FEED, approvals: [approval("seen", "room-wealth")] });
    act(() => mocks.attentionCb?.(false));
    h.feed({ ...NO_FEED, needs: 1, approvals: [approval("seen", "room-wealth")] });
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("a background room's newest message that is an approval card is not also a message alert", async () => {
    const h = await mountReady();
    const card = { author: "muse" as const, preview: "@owner may I post?", createdAt: 3000, mentionsOwner: true, isQuestion: false, isRundown: false, pasted: false, approvalCard: true };
    act(() => h.store.update((s) => ({ ...s, rooms: [s.rooms[0]!, { ...roomWealth, unreadCount: 2, lastMessage: card }] })));
    h.feed({ ...NO_FEED, needs: 1, approvals: [approval("a1", "room-wealth")] });
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Needs you", "Muse is waiting for your approval in Wealth.", { silent: false, roomId: "room-wealth" });
  });

  it("Host's run in a background room alerts when its words land, and not at all when it is the approval's card", async () => {
    const h = await mountReady();
    const hostRow = (over: Partial<NonNullable<RoomSummary["lastMessage"]>>) => ({ author: "host" as const, preview: "", createdAt: 3000, inProgress: true, ...over });
    const wealth = (last: NonNullable<RoomSummary["lastMessage"]>, unread = 1) =>
      act(() => h.store.update((s) => ({ ...s, rooms: [s.rooms[0]!, { ...roomWealth, unreadCount: unread, lastMessage: last }] })));
    // A plain reply: nothing while thinking or streaming, one message alert when done.
    wealth(hostRow({}));
    wealth(hostRow({ preview: "Here is" }));
    expect(mocks.notify).not.toHaveBeenCalled();
    wealth(hostRow({ preview: "Here is the list.", inProgress: false }));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Wealth", "1 new message from Host.", { silent: false });
    mocks.notify.mockClear();
    // A run that proposes an action: its card never alerts as a message; the approval alerts once.
    wealth(hostRow({ createdAt: 4000 }), 2);
    wealth(hostRow({ createdAt: 4000, approvalCard: true }), 2);
    h.feed({ ...NO_FEED, needs: 1, approvals: [approval("h1", "room-wealth", "host", "Host wants to ping Dots.")] });
    wealth(hostRow({ createdAt: 4000, approvalCard: true, preview: "I can ping Dots.", inProgress: false }), 2);
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Needs you", "Host is waiting for your approval in Wealth.", { silent: false, roomId: "room-wealth" });
  });

  it("quiet hours hold it; it shows once when they end if it still waits, and not if the owner answered it", async () => {
    vi.setSystemTime(NIGHT);
    const h = await mountReady();
    h.feed({ ...NO_FEED, needs: 1, approvals: [approval("a1", "room-wealth")] });
    expect(mocks.notify).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(9 * 3_600_000));
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Needs you", "Muse is waiting for your approval in Wealth.", { silent: false, roomId: "room-wealth" });
  });

  it("a held approval the owner answered (on the phone) before quiet hours ended is dropped", async () => {
    vi.setSystemTime(NIGHT);
    const h = await mountReady();
    h.feed({ ...NO_FEED, needs: 1, approvals: [approval("a1", "room-wealth")] });
    h.feed({ ...NO_FEED, needs: 0, approvals: [] });
    act(() => vi.advanceTimersByTime(9 * 3_600_000));
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});
