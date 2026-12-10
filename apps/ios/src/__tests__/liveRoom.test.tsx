// Ownership: Live rooms data layer (LiveRoomsProvider + the per-room bridge) — every owner call carries roomId, the
// outbox and drafts are per room, a late ack lands in its own room, `__main__` maps to Main's id, markRead is guarded,
// reorder rolls back, Make / Ask / pending cards are room-scoped; plus feed backfill and the offline cold start.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AppState } from "react-native";
import { ArtifactCard } from "../components/room/ArtifactCard";
import { PendingCard } from "../components/room/PendingCard";
import { UiProvider } from "../components/ui/UiProvider";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider } from "../theme/ThemeProvider";
import { useRoom } from "../data/RoomContext";
import { useRooms, type RoomsContextValue } from "../data/RoomsContext";
import { clearRoomCache, readKv, readRoomCacheRaw, writeRoomCacheRaw } from "../lib/roomCache";
import { LiveRoomsProvider, OUTBOX_KEY } from "../data/LiveRoomsProvider";
import { payloadHashOf } from "../data/LiveRoomProvider";
import { MAIN_KEY } from "../data/rooms";
import type { RoomContextValue } from "../data/types";
import { serializeRoomCache } from "@parley/core";

type Row = { id: string; seq: number; author: string; authorType: "human" | "agent"; text: string; mentions: string[]; via: string; hop: number; createdAt: number; status?: string; topic?: string; reactions: { emoji: string; count: number; participants: string[] }[] };
const mkRow = (seq: number, room = "m"): Row => ({ id: `${room}${seq}`, seq, author: "owner", authorType: "human", text: `t${seq}`, mentions: [], via: "app", hop: 0, createdAt: 1000 + seq, reactions: [] });
const rng = (a: number, b: number, room = "m") => Array.from({ length: b - a + 1 }, (_, i) => mkRow(a + i, room));

jest.mock("expo-router", () => {
  const Link = Object.assign(({ children }: { children: unknown }) => children, {
    AppleZoom: ({ children }: { children: unknown }) => children,
  });
  return { useRouter: () => ({ push: jest.fn(), back: jest.fn() }), Link };
});

jest.mock("../lib/picker", () => ({
  nativeShareIo: {
    readBytes: jest.fn(async () => new TextEncoder().encode("# notes\nhello\n")),
    sha256: jest.fn(async () => "a".repeat(64)),
    post: jest.fn(async () => "storage1"),
  },
}));

const MAIN = "room_main";
const HEALTH = "room_health";
type Feed = { messages: Row[]; hasMore: boolean; roomName: string; roomPaused: boolean };
const roomRow = (id: string, slug: string, name: string, order: number, members: string[]) => ({
  id, slug, name, purpose: null, members, paused: false, order, unreadCount: 0, unreadCapped: false, lastMessage: null,
});

type Call = { kind: "query" | "mutation" | "action" | "imperative"; ref: string; args: Record<string, unknown> };
const mock = {
  feeds: {} as Record<string, Feed | undefined>,
  artifacts: [] as unknown[],
  rooms: undefined as ReturnType<typeof roomRow>[] | undefined,
  connected: true,
  hasEverConnected: true,
  server: rng(1, 400),
  calls: [] as Call[],
  query: jest.fn(),
  mutations: {} as Record<string, jest.Mock>,
  actions: {} as Record<string, jest.Mock>,
  site: null as string | null,
  hostMaker: "host" as string,
  pending: [] as unknown[],
};
const mut = (ref: string) => (mock.mutations[ref] ??= jest.fn(async () => null));

jest.mock("../data/session", () => {
  const out = { ...jest.requireActual("../data/session") };
  // Live, so a test can point the app at a site (signed-URL checks); null otherwise, as before.
  Object.defineProperty(out, "__esModule", { value: true });
  Object.defineProperty(out, "CONVEX_SITE_URL", { get: () => (typeof mock === "undefined" ? null : mock.site), enumerable: true });
  return out;
});
jest.mock("../data/convexApi", () => {
  const names = (o: Record<string, string[]>) => Object.fromEntries(Object.entries(o).map(([m, fns]) => [m, Object.fromEntries(fns.map((f) => [f, `${m}.${f}`]))]));
  return {
    api: names({
      messages: ["feed", "getCursors", "send", "toggleReaction", "markRead", "postAsAgent", "hide", "unhide", "listHidden"],
      questions: ["answer"],
      host: ["status"],
      uploads: ["create", "finalize"],
      artifacts: ["list", "get", "tickChecklistItem", "pin", "unpin", "getContent", "saveWaveform"],
      admin: ["listAgents", "getSettings", "setAgentMode", "setAgentPaused", "setRoomPaused", "createAgentToken", "revokeAgentToken", "listAgentTokens", "listPendingActions", "resolvePendingAction"],
      auth: ["listDevices", "revokeDevice"],
      rooms: ["list", "listArchived", "create", "update", "archive", "unarchive"],
      presence: ["list"],
      asks: ["list", "create", "compare"],
      maker: ["make", "prepareAgentMake", "refreshToday"],
    }),
    errorMessage: (e: unknown, f: string) => (e instanceof Error && e.message.startsWith("say:") ? e.message.slice(4) : f),
  };
});
jest.mock("convex/react", () => ({
  useConvex: () => ({
    query: (ref: string, args: Record<string, unknown>) => {
      mock.calls.push({ kind: "imperative", ref, args });
      return mock.query(ref, args);
    },
  }),
  useConvexConnectionState: () => ({ isWebSocketConnected: mock.connected, hasEverConnected: mock.hasEverConnected }),
  useAction: (ref: string) => (args: Record<string, unknown>) => {
    mock.calls.push({ kind: "action", ref, args });
    return mock.actions[ref] ? mock.actions[ref]!(args) : Promise.resolve(null);
  },
  useMutation: (ref: string) => (args: Record<string, unknown>) => {
    mock.calls.push({ kind: "mutation", ref, args });
    return mut(ref)(args);
  },
  useQuery: (ref: string, args: Record<string, unknown>) => {
    mock.calls.push({ kind: "query", ref, args });
    const room = (args.roomId as string | undefined) ?? MAIN;
    const feed = mock.feeds[room];
    switch (ref) {
      case "rooms.list":
        return mock.rooms;
      case "rooms.listArchived":
        return mock.rooms ? [] : undefined;
      case "messages.feed":
        return feed;
      case "artifacts.list":
        return feed ? mock.artifacts : undefined;
      case "admin.listAgents":
      case "presence.list":
      case "asks.list":
        return feed ? [] : undefined;
      case "admin.listPendingActions":
        return feed ? mock.pending : undefined;
      case "auth.listDevices":
        return feed ? { devices: [] } : undefined;
      case "admin.getSettings":
        return feed ? { roomPaused: false, maker: mock.hostMaker, hostEnabled: true } : undefined;
      case "messages.getCursors":
        return feed ? [] : undefined;
      case "host.status":
        return feed ? { spentTodayCents: 142, reservedTodayCents: 8, dailyCapCents: 200, maker: mock.hostMaker, reason: "ok" } : undefined;
      default:
        return undefined;
    }
  },
}));

const session = { sessionToken: "tok_0123456789abcdef", deviceId: "dev1", name: "iPhone" };
let ctx!: RoomContextValue;
let rooms!: RoomsContextValue;
function Grab() {
  ctx = useRoom();
  rooms = useRooms();
  return null;
}
const seqs = () => ctx.state.messages.map((m) => m.seq);
const liveOf = (a: number, b: number, hasMore = true, room = "m") => ({ messages: rng(a, b, room), hasMore, roomName: "Parley", roomPaused: false });
const tree = () => (
  <LiveRoomsProvider session={session} onSignedOut={() => undefined}>
    <Grab />
  </LiveRoomsProvider>
);
const twoRooms = () => [roomRow(MAIN, "main", "Main", 0, ["muse", "instinct", "duet", "dots", "host"]), roomRow(HEALTH, "health", "Health", 1, ["muse", "duet", "host"])];

function setAppState(state: string) {
  (AppState as { currentState: string }).currentState = state;
}

/** Owner calls that are not about one room. Everything else must carry roomId. */
const GLOBAL = new Set([
  "rooms.list", "rooms.listArchived", "rooms.create", "rooms.update", "rooms.archive", "rooms.unarchive",
  "admin.listAgents", "auth.listDevices", "auth.revokeDevice", "admin.setAgentMode", "admin.setAgentPaused",
  "admin.createAgentToken", "admin.revokeAgentToken", "admin.listAgentTokens",
]);

afterEach(() => {
  setAppState("active");
  jest.useRealTimers();
});

beforeEach(() => {
  clearRoomCache();
  mock.feeds = {};
  mock.artifacts = [];
  mock.rooms = undefined;
  mock.connected = true;
  mock.hasEverConnected = true;
  mock.calls = [];
  mock.mutations = {};
  mock.actions = {};
  mock.site = null;
  mock.hostMaker = "host";
  mock.pending = [];
  mut("messages.send").mockResolvedValue({ messageId: "mx", seq: 999 });
  mut("messages.postAsAgent").mockResolvedValue({ messageId: "mp", seq: 1000 });
  for (const ref of ["maker.make", "maker.refreshToday", "asks.compare"]) mut(ref).mockResolvedValue({ mode: "host", target: "host", messageId: "mh", runId: "r1" });
  mut("admin.resolvePendingAction").mockResolvedValue({ actionId: "act1", status: "dismissed" });
  mut("uploads.create").mockResolvedValue({ uploadId: "up1", uploadUrl: "https://upload.example/1" });
  mut("asks.create").mockResolvedValue({ askId: "ask9", messageId: "mq9", seq: 9, targets: [], pendingActionIds: [] });
  mock.query.mockReset().mockImplementation(async (_ref: string, args: { beforeSeq?: number; limit?: number }) => {
    const rows = mock.server.filter((r) => r.seq < (args.beforeSeq ?? Infinity)).slice(-(args.limit ?? 50));
    return { messages: rows, hasMore: rows.length > 0 && rows[0]!.seq > 1, roomName: "Parley", roomPaused: false };
  });
});

describe("rooms: every owner call carries roomId", () => {
  it("queries, mutations and the imperative feed page in Health all carry Health's id", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 5, true);
    mock.feeds[HEALTH] = liveOf(1, 3, true, "h");
    const utils = await render(tree());
    await act(async () => rooms.actions.open(HEALTH));
    await act(async () => utils.rerender(tree()));
    expect(ctx.state.roomKey).toBe(HEALTH);
    expect(ctx.state.messages.map((m) => m.id)).toEqual(["h1", "h2", "h3"]);
    mock.calls = [];
    await act(async () => utils.rerender(tree()));
    await act(async () => {
      ctx.actions.send("hello health");
      ctx.actions.react("h1", "yes");
      await ctx.actions.answerQuestion({ id: "q1", agent: "muse", text: "Which night?", options: ["Thu", "Fri"], allowText: false, status: "open", answerIndex: null, answerText: null, answeredAt: null, answerMessageId: null, expiresAt: Date.now() + 1000, createdAt: 0 }, { option: 1 });
      ctx.actions.markRead(3, HEALTH);
      ctx.actions.tick("a1", "i1", true);
      await ctx.actions.pin("a1");
      ctx.actions.unpin("a1");
      ctx.actions.ensureArtifact("a1");
      ctx.actions.loadOlder();
      ctx.actions.setRoomPaused(true);
      await ctx.actions.postAsAgent("duet", "pasted");
      await ctx.actions.make({ kind: "recipe", recipe: "todo_list", argument: "" });
      await ctx.actions.compareAsk("ask1");
      await ctx.actions.shareFile({ uri: "file:///notes.md", name: "notes.md", mime: "text/markdown", size: 15 });
      ctx.actions.send("@everyone keep Time Machine?");
      await ctx.actions.resolvePendingAction(
        { id: "act1", type: "post_as_owner", payload: "{}", payloadHash: "", expiresAt: Date.now() + 1000, proposedBy: "host", messageId: null, createdAt: 0 },
        "dismiss",
      );
      ctx.actions.setAgentPaused("muse", true);
    });
    const roomCalls = mock.calls.filter((c) => !GLOBAL.has(c.ref));
    expect(roomCalls.length).toBeGreaterThan(20);
    for (const c of roomCalls) expect([c.ref, c.args.roomId]).toEqual([c.ref, HEALTH]);
    for (const ref of ["messages.feed", "messages.send", "uploads.create", "uploads.finalize", "asks.create", "messages.markRead", "messages.toggleReaction", "questions.answer", "artifacts.get", "maker.make", "asks.compare", "admin.setRoomPaused", "admin.resolvePendingAction", "presence.list", "asks.list", "admin.listPendingActions", "host.status", "messages.getCursors", "admin.getSettings"]) {
      expect(roomCalls.some((c) => c.ref === ref)).toBe(true);
    }
    // The last render subscribes to Health only: Main's room subscriptions are gone.
    const subs = mock.calls.filter((c) => c.kind === "query" && !GLOBAL.has(c.ref));
    expect(subs.every((c) => c.args.roomId === HEALTH)).toBe(true);
  });

  it("pausing Main omits roomId on purpose (the server keeps the old global flag in step with Main)", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 5, false);
    await render(tree());
    await act(async () => ctx.actions.setRoomPaused(true));
    const pause = mock.calls.find((c) => c.ref === "admin.setRoomPaused")!;
    expect(pause.args).toEqual({ sessionToken: session.sessionToken, paused: true });
  });

  it("Make in a room: recipe → backend kind, the last messages, Host or the agent Maker's draft", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 40, false);
    const utils = await render(tree());
    await act(async () => void (await ctx.actions.make({ kind: "recipe", recipe: "catch_up", argument: "" })));
    const make = mock.calls.find((c) => c.ref === "maker.make")!;
    expect(make.args).toMatchObject({ roomId: MAIN, kind: "memo" });
    expect((make.args.messageIds as string[]).length).toBe(30);
    mock.hostMaker = "duet";
    mock.query.mockResolvedValueOnce({ target: "duet", displayName: "Duet", kind: "todo", title: "To-do", draftText: "@Duet please make a to-do list", topic: "make:todo", sourceSeqs: [] });
    await act(async () => utils.rerender(tree()));
    let out: unknown;
    await act(async () => void (out = await ctx.actions.make({ kind: "recipe", recipe: "todo_list", argument: "" })));
    expect(out).toEqual({ mode: "agent_required", target: "duet", displayName: "Duet", draftText: "@Duet please make a to-do list", topic: "make:todo" });
    expect(mock.calls.find((c) => c.ref === "maker.prepareAgentMake")!.args).toMatchObject({ roomId: MAIN, kind: "todo" });
    await expect(ctx.actions.make({ kind: "today" })).resolves.toBeDefined();
  });

  it("Today lives in Main: refusing it elsewhere, without a call", async () => {
    mock.rooms = twoRooms();
    mock.feeds[HEALTH] = liveOf(1, 3, false, "h");
    mock.feeds[MAIN] = liveOf(1, 3, false);
    const utils = await render(tree());
    await act(async () => rooms.actions.open(HEALTH));
    await act(async () => utils.rerender(tree()));
    await expect(ctx.actions.make({ kind: "today" })).rejects.toThrow("Today lives in Main.");
    expect(mock.calls.some((c) => c.ref === "maker.refreshToday")).toBe(false);
  });

  it("@everyone becomes an Ask in the room it was written in; an empty question fails locally", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 3, false);
    mut("asks.create").mockResolvedValue({ askId: "a1", messageId: "mq", seq: 4, targets: [], pendingActionIds: [] });
    await render(tree());
    await act(async () => ctx.actions.send("@everyone keep Time Machine?"));
    expect(mock.calls.find((c) => c.ref === "asks.create")!.args).toMatchObject({ roomId: MAIN, question: "keep Time Machine?" });
    expect(mock.calls.some((c) => c.ref === "messages.send")).toBe(false);
    await act(async () => ctx.actions.send("@everyone"));
    expect(ctx.state.outbox.items.find((i) => i.text === "@everyone")?.status).toBe("failed");
  });

  it("approve is bound to the payload shown; a changed card is refused before any call", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 3, false);
    mut("admin.resolvePendingAction").mockResolvedValue({ actionId: "act1", status: "approved" });
    await render(tree());
    const payload = JSON.stringify({ target: "dots" });
    const card = { id: "act1", type: "ping_agent" as const, payload, payloadHash: await payloadHashOf(payload), expiresAt: Date.now() + 1000, proposedBy: "host" as const, messageId: null, createdAt: 0 };
    await expect(ctx.actions.resolvePendingAction(card, "approve")).resolves.toBe("approved");
    expect(mock.calls.find((c) => c.ref === "admin.resolvePendingAction")!.args).toMatchObject({ roomId: MAIN, decision: "approve", payloadHash: card.payloadHash });
    mock.calls = [];
    await expect(ctx.actions.resolvePendingAction({ ...card, payloadHash: "something-else" }, "approve")).rejects.toThrow("This card changed");
    expect(mock.calls.some((c) => c.ref === "admin.resolvePendingAction")).toBe(false);
  });

  it("a connection card keeps argsDisplay, and Run it sends the hash of the payload it shows", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 3, false);
    const payload = JSON.stringify({ args: { text: "Lunch" }, connectorId: "c1", connectorName: "Notes", tool: "append_note" });
    const argsDisplay = JSON.stringify(JSON.parse(payload), null, 2);
    mock.pending = [{ id: "act9", type: "mcp_tool_call", payload, argsDisplay, payloadHash: await payloadHashOf(payload), status: "pending", expiresAt: Date.now() + 60_000, proposedBy: "duet", messageId: null, createdAt: 0 }];
    mut("admin.resolvePendingAction").mockResolvedValue({ actionId: "act9", status: "approved" });
    await render(tree());
    const card = ctx.state.pendingActions.find((p) => p.id === "act9")!;
    expect(card.argsDisplay).toBe(argsDisplay);
    await expect(ctx.actions.resolvePendingAction(card, "approve")).resolves.toBe("approved");
    expect(mock.calls.find((c) => c.ref === "admin.resolvePendingAction")!.args).toMatchObject({ actionId: "act9", decision: "approve", payloadHash: await payloadHashOf(payload) });
    mock.pending = [];
  });

  it("a Host run in progress is a floor line, not a message", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = { ...liveOf(1, 3, false), messages: [...rng(1, 3), { ...mkRow(4), author: "host", authorType: "agent", text: "", status: "thinking", topic: "make:plan" }] };
    await render(tree());
    expect(seqs()).toEqual([1, 2, 3]);
    expect(ctx.state.live).toEqual([expect.objectContaining({ id: "m4", author: "host", phase: "thinking", label: "is making a plan…" })]);
  });
});

describe("rooms: outbox, drafts, read marks", () => {
  it("the outbox is per room; a late ack lands in its own room and does not mark the room the owner left as read (finding 8)", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 5, false);
    mock.feeds[HEALTH] = liveOf(1, 3, false, "h");
    let ack!: (v: { messageId: string; seq: number }) => void;
    mut("messages.send").mockReturnValueOnce(new Promise((r) => (ack = r)));
    const utils = await render(tree());
    await act(async () => ctx.actions.send("for main"));
    expect(ctx.state.outbox.items.map((i) => i.text)).toEqual(["for main"]);
    await act(async () => rooms.actions.open(HEALTH));
    await act(async () => utils.rerender(tree()));
    expect(ctx.state.roomKey).toBe(HEALTH);
    expect(ctx.state.outbox.items).toEqual([]);
    expect(rooms.rooms.pendingSends).toBe(1);
    await act(async () => ack({ messageId: "m6", seq: 6 }));
    // The owner is in Health: Main's earlier agent posts must not become read because a send of the owner's was acknowledged.
    expect(mock.calls.some((c) => c.ref === "messages.markRead")).toBe(false);
    expect(ctx.state.outbox.items).toEqual([]);
    await act(async () => rooms.actions.open(MAIN));
    await act(async () => utils.rerender(tree()));
    expect(ctx.state.outbox.items.map((i) => i.status)).toEqual(["sent"]);
    expect(rooms.rooms.pendingSends).toBe(0);
  });

  it("an acknowledged send marks its own room read only while the owner is in it and the app is active (finding 8)", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 5, false);
    await render(tree());
    await act(async () => ctx.actions.send("here and now"));
    expect(mock.calls.filter((c) => c.ref === "messages.markRead").at(-1)!.args).toMatchObject({ roomId: MAIN, seq: 999 });
    mock.calls = [];
    setAppState("background");
    await act(async () => ctx.actions.send("while backgrounded"));
    expect(mock.calls.some((c) => c.ref === "messages.markRead")).toBe(false);
  });

  it("markRead ignores a call for another room (a stale screen after a switch)", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 5, false);
    await render(tree());
    await act(async () => ctx.actions.markRead(5, HEALTH));
    expect(mock.calls.some((c) => c.ref === "messages.markRead")).toBe(false);
    expect(ctx.state.ownerLastReadSeq).toBe(0);
    await act(async () => ctx.actions.markRead(5, MAIN));
    expect(ctx.state.ownerLastReadSeq).toBe(5);
  });

  it("drafts are kept per room", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 5, false);
    await render(tree());
    rooms.actions.setDraft(MAIN, "half a thought");
    expect(rooms.actions.draftFor(MAIN)).toBe("half a thought");
    expect(rooms.actions.draftFor(HEALTH)).toBe("");
    rooms.actions.setDraft(MAIN, "");
    expect(rooms.actions.draftFor(MAIN)).toBe("");
  });

  it("legacy `__main__` lines from before rooms wait for Main's real id, then send there", async () => {
    // A pre-rooms cache: one queued line, no room id anywhere.
    writeRoomCacheRaw(
      serializeRoomCache({
        deviceId: "dev1",
        roomName: "Parley",
        hasMoreOlder: false,
        messages: [],
        outbox: [{ clientId: "c1", text: "from before rooms", status: "pending", attempts: 1, createdAt: 1, updatedAt: 1 }],
      }),
      MAIN_KEY,
      true,
    );
    const utils = await render(tree());
    expect(ctx.state.outbox.items.map((i) => i.text)).toEqual(["from before rooms"]);
    expect(mock.calls.some((c) => c.ref === "messages.send")).toBe(false);
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 2, false);
    await act(async () => utils.rerender(tree()));
    await act(async () => undefined);
    const sends = mock.calls.filter((c) => c.ref === "messages.send");
    expect(sends).toHaveLength(1);
    expect(sends[0]!.args).toMatchObject({ roomId: MAIN, clientId: "c1", text: "from before rooms" });
    expect(ctx.state.outbox.items.map((i) => i.status)).toEqual(["sent"]);
    expect(rooms.rooms.pendingSends).toBe(0);
  });

  it("a refused reorder puts the old order back", async () => {
    mock.rooms = [...twoRooms(), roomRow("room_wealth", "wealth", "Wealth", 2, ["dots", "host"])];
    mock.feeds[MAIN] = liveOf(1, 2, false);
    mut("rooms.update").mockRejectedValue(new Error("offline"));
    await render(tree());
    const before = rooms.rooms.rooms.map((r) => r.id);
    let ok: boolean | undefined;
    await act(async () => void (ok = await rooms.actions.reorder([MAIN, "room_wealth", HEALTH])));
    expect(ok).toBe(false);
    expect(rooms.rooms.rooms.map((r) => r.id)).toEqual(before);
  });
});

describe("LiveRoomsProvider feed", () => {
  it("backfills the gap when the new live slice starts past newest + 1, with no hole shown", async () => {
    mock.feeds[MAIN] = liveOf(1, 60);
    const utils = await render(tree());
    expect(seqs()).toEqual(rng(1, 60).map((r) => r.seq));

    mock.feeds[MAIN] = liveOf(341, 400); // 280 messages arrived while backgrounded
    await act(async () => utils.rerender(tree()));
    await act(async () => undefined);
    expect(seqs()).toEqual(rng(1, 400).map((r) => r.seq));
    expect(mock.query).toHaveBeenCalled();
  });

  it("does not backfill when the new slice connects to what is held (rows are kept, not replaced)", async () => {
    mock.feeds[MAIN] = liveOf(1, 60);
    const utils = await render(tree());
    mock.feeds[MAIN] = liveOf(20, 61);
    await act(async () => utils.rerender(tree()));
    expect(seqs()).toEqual(rng(1, 61).map((r) => r.seq));
    expect(mock.query).not.toHaveBeenCalled();
  });

  it("drops stale older rows (no hole) when the gap cannot be closed", async () => {
    mock.feeds[MAIN] = liveOf(1, 60);
    const utils = await render(tree());
    mock.query.mockRejectedValue(new Error("offline"));
    mock.feeds[MAIN] = liveOf(341, 400);
    await act(async () => utils.rerender(tree()));
    await act(async () => undefined);
    expect(seqs()).toEqual(rng(341, 400).map((r) => r.seq));
  });
});

describe("LiveRoomsProvider persistence", () => {
  it("persists the last page and the per-room outbox, then restores them on an offline cold start", async () => {
    mock.feeds[MAIN] = liveOf(1, 60, false);
    mut("messages.send").mockReturnValue(new Promise(() => undefined)); // never acks: stays pending
    const first = await render(tree());
    await act(async () => ctx.actions.send("queued hello"));
    expect(readKv(OUTBOX_KEY)).toContain("queued hello");
    expect(readRoomCacheRaw()).not.toContain("tok_0123456789abcdef");
    expect(readKv(OUTBOX_KEY)).not.toContain("tok_0123456789abcdef");
    await first.unmount();

    // Cold start offline: live query never answers, socket never connects.
    mock.feeds = {};
    mock.connected = false;
    mock.hasEverConnected = false;
    jest.useFakeTimers();
    await render(tree());
    expect(ctx.state.status).toBe("ready");
    expect(seqs()).toHaveLength(60);
    expect(ctx.state.outbox.items.map((i) => i.text)).toEqual(["queued hello"]);
    expect(ctx.state.connection).toBe("connecting");
    await act(async () => {
      jest.advanceTimersByTime(2600);
    });
    expect(ctx.state.connection).toBe("offline");
    expect(rooms.rooms.status).toBe("ready");
  });

  it("answers a question card through questions.answer with the owner's pick and a stable clientId, and offline it fails at once in one sentence", async () => {
    mock.feeds[MAIN] = liveOf(1, 3, false);
    await render(tree());
    const card = { id: "q9", agent: "muse" as const, text: "Which night?", options: ["Thu", "Fri"], allowText: true, status: "open" as const, answerIndex: null, answerText: null, answeredAt: null, answerMessageId: null, expiresAt: Date.now() + 1000, createdAt: 0 };
    mock.calls = [];
    await act(async () => ctx.actions.answerQuestion(card, { option: 1 }));
    const call = mock.calls.find((c) => c.ref === "questions.answer")!;
    expect(call.args).toMatchObject({ questionId: "q9", option: 1, clientId: "q-q9" });
    expect(call.args).not.toHaveProperty("text");
    mock.calls = [];
    mock.connected = false;
    await render(tree());
    await expect(ctx.actions.answerQuestion(card, { text: "Wednesday" })).rejects.toThrow("You're offline. Answer when you're back.");
    expect(mock.calls.some((c) => c.ref === "questions.answer")).toBe(false);
  });

  it("re-sends restored pending messages once the server says which room is Main", async () => {
    mock.feeds[MAIN] = liveOf(1, 5, false);
    mut("messages.send").mockReturnValue(new Promise(() => undefined));
    const first = await render(tree());
    await act(async () => ctx.actions.send("survive a kill"));
    await first.unmount();

    mock.mutations = {};
    mut("messages.send").mockResolvedValue({ messageId: "m9", seq: 9 });
    mock.calls = [];
    const utils = await render(tree());
    expect(mock.calls.some((c) => c.ref === "messages.send")).toBe(false);
    mock.rooms = twoRooms();
    await act(async () => utils.rerender(tree()));
    const sends = mock.calls.filter((c) => c.ref === "messages.send");
    expect(sends).toHaveLength(1);
    expect(sends[0]!.args).toMatchObject({ text: "survive a kill", roomId: MAIN });
  });

  it("only marks read while the app is active", async () => {
    mock.feeds[MAIN] = liveOf(1, 5, false);
    await render(tree());
    setAppState("background");
    await act(async () => ctx.actions.markRead(5, ctx.state.roomKey));
    expect(ctx.state.ownerLastReadSeq).toBe(0);
    setAppState("active");
    await act(async () => ctx.actions.markRead(5, ctx.state.roomKey));
    expect(ctx.state.ownerLastReadSeq).toBe(5);
  });

  it("exposes Host's spend today from the backend", async () => {
    mock.feeds[MAIN] = liveOf(1, 5, false);
    await render(tree());
    expect(ctx.state.hostSpend).toEqual({ spentCents: 142, reservedCents: 8, capCents: 200 });
  });

  it("posts a pasted reply as the agent with a clientId, and says no while offline", async () => {
    mock.feeds[MAIN] = liveOf(1, 5, false);
    const utils = await render(tree());
    let ok: boolean | undefined;
    await act(async () => void (ok = await ctx.actions.postAsAgent("dots", "Here is my answer")));
    expect(ok).toBe(true);
    expect(mut("messages.postAsAgent")).toHaveBeenCalledWith(expect.objectContaining({ participant: "dots", text: "Here is my answer", clientId: expect.any(String) }));
    await act(async () => void (ok = await ctx.actions.postAsAgent("dots", "for the ask", { askId: "ask1" })));
    expect(mut("messages.postAsAgent")).toHaveBeenLastCalledWith(expect.objectContaining({ text: "for the ask", askId: "ask1" }));
    mock.connected = false;
    await act(async () => utils.rerender(tree()));
    await act(async () => void (ok = await ctx.actions.postAsAgent("dots", "again")));
    expect(ok).toBe(false);
    expect(mut("messages.postAsAgent")).toHaveBeenCalledTimes(2);
  });
});

describe("review fixes: the connection, the shown payload, deep links", () => {
  const rowFor = (payload: string, payloadHash: string, id = "act1") => ({
    id, type: "post_as_owner", payload, payloadHash, expiresAt: Date.now() + 60_000, proposedBy: "host", messageId: null, createdAt: 1, status: "pending",
  });
  // The test's own stand-in for the hash (jest.setup's deterministic digest), not the bridge's function.
  const standIn = (data: string) => `h${data.length}${data.slice(0, 8)}`;
  const wrapped = () => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <ThemeProvider>
        <UiProvider>
          <LiveRoomsProvider session={session} onSignedOut={() => undefined}>
            <Grab />
            {ctx?.state.pendingActions[0] ? <PendingCard action={ctx.state.pendingActions[0]} onSeed={() => undefined} /> : null}
          </LiveRoomsProvider>
        </UiProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );

  it("finding 1: offline, an approval, Make and Compare are refused before any call (nothing queues to run later)", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 40, false);
    mock.connected = false;
    await render(tree());
    const payload = JSON.stringify({ text: "hi" });
    const card = { id: "act1", type: "post_as_owner" as const, payload, payloadHash: standIn(payload), expiresAt: Date.now() + 60_000, proposedBy: "host" as const, messageId: null, createdAt: 0 };
    await expect(ctx.actions.resolvePendingAction(card, "approve")).rejects.toThrow("You're offline");
    await expect(ctx.actions.make({ kind: "recipe", recipe: "plan", argument: "" })).rejects.toThrow("You're offline");
    await expect(ctx.actions.make({ kind: "today" })).rejects.toThrow("You're offline");
    await expect(ctx.actions.compareAsk("ask1")).rejects.toThrow("You're offline");
    for (const ref of ["admin.resolvePendingAction", "maker.make", "maker.refreshToday", "maker.prepareAgentMake", "asks.compare"]) {
      expect(mock.calls.some((c) => c.ref === ref)).toBe(false);
    }
    // A dismissal is harmless and may queue.
    await expect(ctx.actions.resolvePendingAction(card, "dismiss")).resolves.toBeDefined();
  });

  it("finding 7: approve is bound to the payload the card rendered, and a card whose hash does not match is refused", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 3, false);
    const payload = JSON.stringify({ text: "Ship it on Friday" });
    mock.pending = [rowFor(payload, standIn(payload))];
    const utils = await render(wrapped());
    await act(async () => utils.rerender(wrapped()));
    expect(screen.getByText("Ship it on Friday")).toBeTruthy();
    mut("admin.resolvePendingAction").mockResolvedValue({ actionId: "act1", status: "approved" });
    await act(async () => fireEvent.press(screen.getByLabelText("Put in the composer")));
    const call = mock.calls.find((c) => c.ref === "admin.resolvePendingAction")!;
    expect(call.args).toMatchObject({ roomId: MAIN, actionId: "act1", decision: "approve", payloadHash: standIn(payload) });

    // The server's hash belongs to different words than the card holds: nothing is sent.
    mock.calls = [];
    mock.pending = [rowFor(payload, standIn(JSON.stringify({ text: "Delete everything now" })))];
    await act(async () => utils.rerender(wrapped()));
    await act(async () => utils.rerender(wrapped()));
    await act(async () => fireEvent.press(screen.getByLabelText("Put in the composer")));
    expect(mock.calls.some((c) => c.ref === "admin.resolvePendingAction")).toBe(false);
  });

  it("finding 4: open() ignores an id that is not a room of the owner's; a room just created is accepted before the list shows it", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 3, false);
    mut("rooms.create").mockResolvedValue({ id: "room_new" });
    await render(tree());
    await act(async () => rooms.actions.open("xyz"));
    expect(rooms.rooms.currentKey).toBe(MAIN_KEY);
    expect(rooms.actions.canOpen("xyz")).toBe(false);
    expect(rooms.actions.canOpen(HEALTH)).toBe(true);
    expect(rooms.actions.canOpen(MAIN)).toBe(true);
    await act(async () => void (await rooms.actions.create({ name: "New", members: ["muse", "host"] })));
    expect(rooms.actions.canOpen("room_new")).toBe(true);
    await act(async () => rooms.actions.open("room_new"));
    expect(rooms.rooms.currentKey).toBe("room_new");
  });

  it("finding 3: a draft appended for a room the owner left waits in that room's draft, with its topic, and never replaces words already there", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 3, false);
    await render(tree());
    rooms.actions.setDraft(MAIN, "what I was typing");
    rooms.actions.appendDraft(MAIN, "@Duet please make a plan", { topic: "make:plan", target: "duet" });
    expect(rooms.actions.draftFor(MAIN)).toBe("what I was typing\n@Duet please make a plan");
    expect(rooms.actions.draftMetaFor(MAIN)).toEqual({ topic: "make:plan", target: "duet" });
    // The same words twice (a second tap) are not added again.
    rooms.actions.appendDraft(MAIN, "@Duet please make a plan", { topic: "make:plan", target: "duet" });
    expect(rooms.actions.draftFor(MAIN)).toBe("what I was typing\n@Duet please make a plan");
    rooms.actions.setDraft(MAIN, "");
    expect(rooms.actions.draftMetaFor(MAIN)).toBeNull();
    rooms.actions.appendDraft(HEALTH, "only this");
    expect(rooms.actions.draftFor(HEALTH)).toBe("only this");
  });
});

describe("review fixes: expiry and pasted replies", () => {
  it("finding 10: a card disappears when it expires even though nothing else changed", async () => {
    jest.useFakeTimers();
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 3, false);
    mock.pending = [{ id: "act1", type: "ping_agent", payload: JSON.stringify({ target: "dots" }), payloadHash: "h", expiresAt: Date.now() + 5_000, proposedBy: "host", messageId: null, createdAt: 1, status: "pending" }];
    await render(tree());
    expect(ctx.state.pendingActions.map((p) => p.id)).toEqual(["act1"]);
    await act(async () => void jest.advanceTimersByTime(5_200));
    expect(ctx.state.pendingActions).toEqual([]);
  });

  it("finding 13: a retried paste reuses its clientId (the server dedupes by it); a new paste of the same words after success gets a fresh one", async () => {
    mock.feeds[MAIN] = liveOf(1, 5, false);
    await render(tree());
    const post = mut("messages.postAsAgent");
    post.mockRejectedValueOnce(new Error("lost the answer"));
    let ok: boolean | undefined;
    await act(async () => void (ok = await ctx.actions.postAsAgent("dots", "Same words")));
    expect(ok).toBe(false);
    await act(async () => void (ok = await ctx.actions.postAsAgent("dots", "Same words")));
    expect(ok).toBe(true);
    const ids = post.mock.calls.map((c) => (c[0] as { clientId: string }).clientId);
    expect(ids[0]).toBe(ids[1]);
    await act(async () => void (await ctx.actions.postAsAgent("dots", "Same words")));
    expect((post.mock.calls[2]![0] as { clientId: string }).clientId).not.toBe(ids[0]);
    await act(async () => void (await ctx.actions.postAsAgent("dots", "Other words")));
    expect((post.mock.calls[3]![0] as { clientId: string }).clientId).not.toBe((post.mock.calls[2]![0] as { clientId: string }).clientId);
  });

  it("uploads: offline, a share fails at once and nothing is created", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 5, false);
    mock.connected = false;
    await render(tree());
    await expect(ctx.actions.shareFile({ uri: "file:///n.md", name: "n.md", mime: "text/markdown", size: 5 })).rejects.toThrow("You're offline");
    expect(mock.calls.some((c) => c.ref === "uploads.create")).toBe(false);
  });
});

describe("forward-compat artifact kinds and hidden messages", () => {
  it("loads a room with audio, video and unknown-kind artifacts (with preview fields) and renders cards", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 3, false);
    const audioPreview = { bytes: 8000, mime: "audio/wav", durationMs: 100, width: null, height: null, pageCount: null, waveform: Array.from({ length: 48 }, () => 128) };
    const videoPreview = { bytes: 204800, mime: "video/mp4", durationMs: 2500, width: 1280, height: 720, pageCount: null, waveform: null };
    const unknownPreview = { bytes: 512, mime: "application/x-future", durationMs: null, width: null, height: null, pageCount: null, waveform: null };
    mock.artifacts = [
      { id: "art_audio", roomId: MAIN, author: "owner", title: "Voice memo", kind: "audio", currentVersion: 1, filedBy: "owner", ticks: {}, slug: null, pinOrder: null, hasControlChars: false, createdAt: 1, updatedAt: 3, preview: audioPreview },
      { id: "art_video", roomId: MAIN, author: "owner", title: "Clip demo", kind: "video", currentVersion: 1, filedBy: "owner", ticks: {}, slug: null, pinOrder: null, hasControlChars: false, createdAt: 1, updatedAt: 2, preview: videoPreview },
      { id: "art_future", roomId: MAIN, author: "muse", title: "Future file", kind: "hologram", currentVersion: 1, filedBy: null, ticks: {}, slug: null, pinOrder: null, hasControlChars: false, createdAt: 1, updatedAt: 1, preview: unknownPreview },
    ];
    mock.query.mockImplementation(async (ref: string, args: { artifactId?: string }) => {
      if (ref !== "artifacts.get") return { messages: [], hasMore: false, roomName: "Parley", roomPaused: false };
      const art = (mock.artifacts as { id: string; kind: string; title: string; author: string; preview: unknown }[]).find((a) => a.id === args.artifactId);
      if (!art) return null;
      return {
        artifact: art,
        versions: [{ id: `ver_${art.id}`, artifactId: art.id, n: 1, kind: art.kind, title: art.title, mime: "application/octet-stream", size: 100, sha256: "a".repeat(64), madeBy: art.author, url: null, hasStorage: true, hasControlChars: false, createdAt: 1, preview: art.preview }],
      };
    });

    const cardsTree = () => (
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
        <ThemeProvider>
          <UiProvider>
            <LiveRoomsProvider session={session} onSignedOut={() => undefined}>
              <Grab />
              {ctx?.state.artifacts.art_audio ? <ArtifactCard artifactId="art_audio" /> : null}
              {ctx?.state.artifacts.art_video ? <ArtifactCard artifactId="art_video" /> : null}
              {ctx?.state.artifacts.art_future ? <ArtifactCard artifactId="art_future" /> : null}
            </LiveRoomsProvider>
          </UiProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    );

    const origFetch = globalThis.fetch;
    const fetchSpy = jest.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const utils = await render(cardsTree());
      await act(async () => utils.rerender(cardsTree()));
      await act(async () => undefined);

      expect(ctx.state.status).toBe("ready");
      expect(ctx.state.artifacts.art_audio?.preview).toEqual(audioPreview);
      expect(ctx.state.artifacts.art_video?.preview).toEqual(videoPreview);
      expect(ctx.state.artifacts.art_future?.preview).toEqual(unknownPreview);
      expect(ctx.state.versions.art_audio?.[0]?.preview).toEqual(audioPreview);
      expect(ctx.state.versions.art_video?.[0]?.preview).toEqual(videoPreview);
      expect(ctx.state.versions.art_future?.[0]?.preview).toEqual(unknownPreview);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Audio is a player (WEB1): the play button, the stored waveform and the size in the footer, provenance last.
      expect(screen.getByText("Voice memo")).toBeTruthy();
      expect(screen.getByLabelText("Play Voice memo")).toBeTruthy();
      expect(screen.getByText("audio, 8 KB, filed by you")).toBeTruthy();

      expect(screen.getByText("Clip demo")).toBeTruthy();
      expect(screen.getByText("video, 200 KB, filed by you")).toBeTruthy();

      // An unknown kind is a plain file card with one sentence; it never throws.
      expect(screen.getByText("Future file")).toBeTruthy();
      expect(screen.getByText("File, 512 B.")).toBeTruthy();
      expect(screen.getByText("file")).toBeTruthy();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("removes a message locally when it disappears from the server feed (middle, oldest, or all hidden)", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 4, false);
    const utils = await render(tree());
    expect(seqs()).toEqual([1, 2, 3, 4]);

    // Middle message (seq 2) hidden: removed locally.
    mock.feeds[MAIN] = { messages: [mkRow(1), mkRow(3), mkRow(4)], hasMore: false, roomName: "Parley", roomPaused: false };
    await act(async () => utils.rerender(tree()));
    expect(seqs()).toEqual([1, 3, 4]);

    // Oldest message (seq 1) hidden with hasMore=false: removed locally, not kept.
    mock.feeds[MAIN] = { messages: [mkRow(3), mkRow(4)], hasMore: false, roomName: "Parley", roomPaused: false };
    await act(async () => utils.rerender(tree()));
    expect(seqs()).toEqual([3, 4]);

    // Remaining messages hidden (empty feed, hasMore=false): removed locally and from the persisted cache.
    mock.feeds[MAIN] = { messages: [], hasMore: false, roomName: "Parley", roomPaused: false };
    await act(async () => utils.rerender(tree()));
    expect(seqs()).toEqual([]);
    await utils.unmount();

    mock.feeds = {};
    await render(tree());
    expect(seqs()).toEqual([]);
  });
});

describe("file previews (WEB1): signed URLs and hiding", () => {
  it("mints file URLs through the getContent action in this room, caches them, re-mints on fresh, refuses foreign URLs", async () => {
    mock.site = "https://deploy-1.convex.site";
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 3, false);
    mock.feeds[HEALTH] = liveOf(1, 2, false, "h");
    let n = 0;
    mock.actions["artifacts.getContent"] = jest.fn(async (args: { versionId: string }) => ({
      kind: args.versionId === "ver_audio" ? "audio" : "image",
      signedUrl: args.versionId === "ver_evil" ? "https://evil.example/x.mp3" : `https://deploy-1.convex.site/files/signed/t${++n}`,
    }));
    const utils = await render(tree());
    await act(async () => rooms.actions.open(HEALTH));
    await act(async () => utils.rerender(tree()));
    let a: string | null = null;
    let b: string | null = null;
    let c: string | null = null;
    await act(async () => {
      a = await ctx.actions.fileUrl("ver_audio");
      b = await ctx.actions.fileUrl("ver_audio");
      c = await ctx.actions.fileUrl("ver_audio", { fresh: true });
    });
    expect(a).toBe("https://deploy-1.convex.site/files/signed/t1");
    expect(b).toBe(a);
    expect(c).toBe("https://deploy-1.convex.site/files/signed/t2");
    const mints = mock.calls.filter((x) => x.ref === "artifacts.getContent");
    expect(mints).toHaveLength(2);
    for (const m of mints) expect(m.args).toMatchObject({ roomId: HEALTH, versionId: "ver_audio" });
    let evil: string | null = "x";
    await act(async () => {
      evil = await ctx.actions.fileUrl("ver_evil");
    });
    expect(evil).toBeNull();
  });

  it("hide drops the row at once (held pages too) and calls messages.hide in this room; unhide and listHidden carry it too", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 4, false);
    mut("messages.hide").mockResolvedValue({ messageId: "m2", roomId: MAIN, hiddenAt: 5 });
    mut("messages.unhide").mockResolvedValue({ messageId: "m2", roomId: MAIN, unhidden: true });
    await render(tree());
    expect(ctx.state.messages.map((m) => m.id)).toContain("m2");
    await act(async () => ctx.actions.hideMessage("m2"));
    expect(ctx.state.messages.map((m) => m.id)).not.toContain("m2");
    const hide = mock.calls.find((x) => x.ref === "messages.hide");
    expect(hide?.args).toMatchObject({ roomId: MAIN, messageId: "m2" });
    mock.query.mockImplementation(async (ref: string) =>
      ref === "messages.listHidden"
        ? { page: [{ id: "m2", roomId: MAIN, seq: 2, author: "muse", text: "two", artifactId: null, hasControlChars: false, createdAt: 2, hiddenAt: 5 }], isDone: true, continueCursor: "" }
        : { messages: [], hasMore: false, roomName: "Parley", roomPaused: false },
    );
    let hidden: Awaited<ReturnType<typeof ctx.actions.listHidden>> = [];
    await act(async () => {
      hidden = await ctx.actions.listHidden();
    });
    expect(hidden.map((h) => h.id)).toEqual(["m2"]);
    expect(mock.calls.find((x) => x.ref === "messages.listHidden")?.args).toMatchObject({ roomId: MAIN, paginationOpts: { numItems: 50, cursor: null } });
    await act(async () => ctx.actions.unhideMessage("m2"));
    expect(mock.calls.find((x) => x.ref === "messages.unhide")?.args).toMatchObject({ roomId: MAIN, messageId: "m2" });
  });

  it("hiding offline fails at once with one sentence and calls nothing", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 2, false);
    mock.connected = false;
    await render(tree());
    await expect(ctx.actions.hideMessage("m1")).rejects.toThrow(/offline/i);
    expect(mock.calls.find((x) => x.ref === "messages.hide")).toBeUndefined();
  });

  it("saveWaveform passes the 48 peaks for the version in this room and reports whether it was saved", async () => {
    mock.rooms = twoRooms();
    mock.feeds[MAIN] = liveOf(1, 2, false);
    mut("artifacts.saveWaveform").mockResolvedValue({ saved: true });
    await render(tree());
    const peaks = Array.from({ length: 48 }, (_, i) => i * 5);
    let saved = false;
    await act(async () => {
      saved = await ctx.actions.saveWaveform("art1", "ver1", peaks);
    });
    expect(saved).toBe(true);
    expect(mock.calls.find((x) => x.ref === "artifacts.saveWaveform")?.args).toMatchObject({ roomId: MAIN, versionId: "ver1", peaks });
  });
});
