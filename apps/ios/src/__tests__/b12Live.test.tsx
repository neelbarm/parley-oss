// Ownership: WEB13 — the live room's B12 wiring: an aside goes out as `messages.send({aside: true})` and never as an ask, a blind ask carries
// `blind`, the feed's aside and sealed flags reach the rows, an aside is not kept in the cold-start cache, `asks.list` maps blind / closed /
// absent / basis / verdict, and close, basis, verdict and the ask watch call the server with the room and the ask.
import { act, render } from "@testing-library/react-native";
import { useRoom } from "../data/RoomContext";
import { useRooms, type RoomsContextValue } from "../data/RoomsContext";
import { clearRoomCache } from "../lib/roomCache";
import { LiveRoomsProvider } from "../data/LiveRoomsProvider";
import type { RoomContextValue } from "../data/types";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }), Link: ({ children }: { children: unknown }) => children }));
jest.mock("../lib/picker", () => ({ nativeShareIo: { readBytes: jest.fn(), sha256: jest.fn(), post: jest.fn() } }));

const MAIN = "room_main";
type Call = { kind: string; ref: string; args: Record<string, unknown> };
const mock = {
  feed: undefined as unknown,
  asks: [] as unknown[],
  calls: [] as Call[],
  mutations: {} as Record<string, jest.Mock>,
  watch: jest.fn(),
};
const mut = (ref: string) => (mock.mutations[ref] ??= jest.fn(async () => null));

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
      asks: ["list", "get", "create", "compare", "close", "setBasis", "requestVerdict"],
      maker: ["make", "prepareAgentMake", "refreshToday"],
    }),
    errorMessage: (_e: unknown, f: string) => f,
  };
});
// Stable references, as Convex gives: a fresh array on every call would loop the bridge's memos.
const STABLE = {
  rooms: [{ id: "room_main", slug: "main", name: "Main", purpose: null, members: ["muse", "instinct", "duet", "dots", "host"], paused: false, order: 0, unreadCount: 0, unreadCapped: false, lastMessage: null }],
  none: [] as unknown[],
  devices: { devices: [] as unknown[] },
  settings: { roomPaused: false, maker: "muse", hostEnabled: true },
  host: { spentTodayCents: 0, reservedTodayCents: 0, dailyCapCents: 200, maker: "muse", reason: "ok" },
};
jest.mock("convex/react", () => ({
  useConvex: () => ({ query: jest.fn(async () => ({ messages: [], hasMore: false, roomName: "Main", roomPaused: false })), watchQuery: (ref: string, args: Record<string, unknown>) => mock.watch(ref, args) }),
  useConvexConnectionState: () => ({ isWebSocketConnected: true, hasEverConnected: true }),
  useAction: () => async () => null,
  useMutation: (ref: string) => (args: Record<string, unknown>) => {
    mock.calls.push({ kind: "mutation", ref, args });
    return mut(ref)(args);
  },
  useQuery: (ref: string) => {
    switch (ref) {
      case "rooms.list":
        return STABLE.rooms;
      case "rooms.listArchived":
        return STABLE.none;
      case "messages.feed":
        return mock.feed;
      case "asks.list":
        return mock.asks;
      case "artifacts.list":
      case "admin.listAgents":
      case "presence.list":
      case "messages.getCursors":
      case "admin.listPendingActions":
        return STABLE.none;
      case "auth.listDevices":
        return STABLE.devices;
      case "admin.getSettings":
        return STABLE.settings;
      case "host.status":
        return STABLE.host;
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
const tree = () => (
  <LiveRoomsProvider session={session} onSignedOut={() => undefined}>
    <Grab />
  </LiveRoomsProvider>
);
const row = (seq: number, patch: Record<string, unknown> = {}) => ({
  id: `m${seq}`, seq, author: "owner", authorType: "human", text: `t${seq}`, mentions: [], via: "app", hop: 0, createdAt: 1000 + seq, glyphs: [], question: null, answerToQuestionId: null, aside: false, sealed: false, ...patch,
});
const refusal = (code: string) => Object.assign(new Error("ConvexError"), { data: { code, message: `server words for ${code} chat:post` } });
const sendCall = () => mock.calls.find((c) => c.ref === "messages.send")!;

beforeEach(() => {
  clearRoomCache();
  mock.feed = { messages: [row(1), row(2)], hasMore: false, roomName: "Main", roomPaused: false };
  mock.asks = [];
  mock.calls = [];
  mock.mutations = {};
  mock.watch.mockReset();
  mut("messages.send").mockResolvedValue({ messageId: "mx", seq: 9 });
  mut("asks.create").mockResolvedValue({ askId: "ask9", messageId: "mq9", seq: 9, targets: [], pendingActionIds: [] });
});

describe("an aside goes out as an aside", () => {
  it("is `messages.send` with aside: true, in the room it was written in", async () => {
    await render(tree());
    await act(async () => ctx.actions.send("Ask Alex tonight", { aside: true }));
    expect(sendCall().args).toMatchObject({ roomId: MAIN, text: "Ask Alex tonight", aside: true });
    expect(ctx.state.outbox.items[0]).toMatchObject({ aside: true });
  });

  it("never becomes an ask, even when it starts with @everyone, and never carries a topic", async () => {
    await render(tree());
    await act(async () => ctx.actions.send("@everyone keep Time Machine?", { aside: true, topic: "make:plan" }));
    expect(mock.calls.some((c) => c.ref === "asks.create")).toBe(false);
    expect(sendCall().args).toMatchObject({ text: "@everyone keep Time Machine?", aside: true });
    expect(sendCall().args).not.toHaveProperty("topic");
    expect(sendCall().args).not.toHaveProperty("askId");
  });

  it("a retry after a failure is still an aside", async () => {
    mut("messages.send").mockRejectedValueOnce(new Error("Network lost"));
    await render(tree());
    await act(async () => ctx.actions.send("private", { aside: true }));
    const item = ctx.state.outbox.items[0]!;
    expect(item.status).toBe("failed");
    mock.calls = [];
    await act(async () => ctx.actions.retry(item.clientId));
    expect(sendCall().args).toMatchObject({ text: "private", aside: true, clientId: item.clientId });
  });

  it("a normal send carries no aside key", async () => {
    await render(tree());
    await act(async () => ctx.actions.send("hello"));
    expect(sendCall().args).not.toHaveProperty("aside");
  });
});

describe("a blind ask", () => {
  it("asks.create carries blind: true only when the owner turned Blind on", async () => {
    await render(tree());
    await act(async () => ctx.actions.send("@everyone Restic or Borg?", { blind: true }));
    const call = mock.calls.find((c) => c.ref === "asks.create")!;
    expect(call.args).toMatchObject({ roomId: MAIN, question: "Restic or Borg?", blind: true });
    mock.calls = [];
    await act(async () => ctx.actions.send("@everyone Tea or coffee?"));
    expect(mock.calls.find((c) => c.ref === "asks.create")!.args).not.toHaveProperty("blind");
  });
});

describe("the feed and the cache", () => {
  it("carries the aside and sealed flags to the rows", async () => {
    mock.feed = { messages: [row(1, { aside: true }), row(2, { author: "muse", authorType: "agent", sealed: true }), row(3)], hasMore: false, roomName: "Main", roomPaused: false };
    await render(tree());
    expect(ctx.state.messages.map((m) => [m.aside, m.sealed])).toEqual([[true, false], [false, true], [false, false]]);
  });

  it("WEB13 review: an aside older than the live window survives a cold start, still an aside; the sealed flag is not cached", async () => {
    mock.feed = { messages: [row(1, { text: "visible words" }), row(2, { aside: true, text: "private words" }), row(3, { author: "muse", authorType: "agent", sealed: true, text: "sealed words" })], hasMore: false, roomName: "Main", roomPaused: false };
    const first = await render(tree());
    await first.unmount();
    // Cold start: the live window now holds only the newest row; the older rows come from the cache and are never fetched again.
    mock.feed = { messages: [row(4)], hasMore: true, roomName: "Main", roomPaused: false };
    await render(tree());
    const byId = Object.fromEntries(ctx.state.messages.map((m) => [m.id, m]));
    expect(byId.m2?.aside).toBe(true);
    expect(byId.m2?.text).toBe("private words");
    expect(byId.m1?.aside).toBeFalsy();
    // A cached sealed flag could outlive the close; the answer's note reads the ask instead.
    expect(byId.m3?.sealed).toBeFalsy();
  });
});

describe("asks.list", () => {
  it("maps blind, closed, absent, the basis, the verdict, the asked agent and each seat's time and number", async () => {
    mock.asks = [
      {
        id: "ask1", messageId: "m1", question: "Restic or Borg?", targets: ["muse", "instinct", "duet", "dots"], answers: { muse: "m2", instinct: "m3" }, compareArtifactId: null, createdAt: 1, updatedAt: 2,
        answeredCount: 2, canCompare: true, blind: true, closedAt: 99, absent: ["duet", "dots"], primaryAnswerId: "m3", verdictArtifactId: "art1", chair: "muse",
        rollCall: [
          { handle: "muse", displayName: "Muse", status: "answered", answerMessageId: "m2", answerSeq: 2, arrivalIndex: 1, answeredAt: 50 },
          { handle: "instinct", displayName: "Instinct", status: "answered", answerMessageId: "m3", answerSeq: 3, arrivalIndex: 2, answeredAt: 60 },
          { handle: "duet", displayName: "Duet", status: "pending_ping", answerMessageId: null, answerSeq: null, arrivalIndex: null, answeredAt: null },
          { handle: "dots", displayName: "Dots", status: "pending_ping", answerMessageId: null, answerSeq: null, arrivalIndex: null, answeredAt: null },
        ],
      },
    ];
    await render(tree());
    expect(ctx.state.asks[0]).toMatchObject({ id: "ask1", blind: true, closedAt: 99, absent: ["duet", "dots"], primaryAnswerId: "m3", verdictArtifactId: "art1", chair: "muse" });
    expect(ctx.state.asks[0]!.seats).toEqual([
      { handle: "muse", answeredAt: 50, arrivalIndex: 1 },
      { handle: "instinct", answeredAt: 60, arrivalIndex: 2 },
      { handle: "duet", answeredAt: null, arrivalIndex: null },
      { handle: "dots", answeredAt: null, arrivalIndex: null },
    ]);
  });
});

describe("close, basis, verdict", () => {
  it("closeAsk calls asks.close with the room and the ask and returns who is absent", async () => {
    mut("asks.close").mockResolvedValue({ askId: "ask1", closedAt: 5, absent: ["duet", "dots"], deduped: false });
    await render(tree());
    let out: unknown;
    await act(async () => void (out = await ctx.actions.closeAsk("ask1")));
    expect(mock.calls.find((c) => c.ref === "asks.close")!.args).toMatchObject({ roomId: MAIN, askId: "ask1" });
    expect(out).toEqual({ absent: ["duet", "dots"] });
  });

  it("setBasis sends the message, or null to clear it", async () => {
    mut("asks.setBasis").mockResolvedValue({ askId: "ask1", primaryAnswerId: "m3" });
    await render(tree());
    await act(async () => ctx.actions.setBasis("ask1", "m3"));
    await act(async () => ctx.actions.setBasis("ask1", null));
    const calls = mock.calls.filter((c) => c.ref === "asks.setBasis");
    expect(calls[0]!.args).toMatchObject({ roomId: MAIN, askId: "ask1", messageId: "m3" });
    expect(calls[1]!.args).toMatchObject({ roomId: MAIN, askId: "ask1", messageId: null });
  });

  it("requestVerdict names the target itself, so the button's name and the request are the same agent", async () => {
    mut("asks.requestVerdict").mockResolvedValue({ requestId: "r1", created: true, target: "muse", expiresAt: 9 });
    await render(tree());
    let out: unknown;
    await act(async () => void (out = await ctx.actions.requestVerdict("ask1", "muse")));
    expect(mock.calls.find((c) => c.ref === "asks.requestVerdict")!.args).toMatchObject({ roomId: MAIN, askId: "ask1", target: "muse" });
    expect(out).toEqual({ created: true });
  });

  it.each([
    ["ASK_SEALED", /blind and still open/],
    ["NOT_ENOUGH_ANSWERS", /at least two answers/],
    ["NOT_A_MEMBER", /Muse is not in this room/],
    ["NOT_CONNECTED", /Muse is reached by Ping or paste/],
    ["CANNOT_POST", /Muse has no key/],
    ["NOT_FOUND", /no longer in this room/],
  ])("a %s refusal reads in plain words, never the server's sentence", async (code, words) => {
    mut("asks.requestVerdict").mockRejectedValue(refusal(code));
    await render(tree());
    let message = "";
    await act(async () => {
      await ctx.actions.requestVerdict("ask1", "muse").catch((e: Error) => void (message = e.message));
    });
    expect(message).toMatch(words);
    expect(message).not.toMatch(/chat:post|server words/);
  });

  it("BAD_BASIS and a refused close read in plain words", async () => {
    mut("asks.setBasis").mockRejectedValue(refusal("BAD_BASIS"));
    mut("asks.close").mockRejectedValue(refusal("NOT_FOUND"));
    await render(tree());
    let a = "";
    let b = "";
    await act(async () => {
      await ctx.actions.setBasis("ask1", "m9").catch((e: Error) => void (a = e.message));
      await ctx.actions.closeAsk("ask1").catch((e: Error) => void (b = e.message));
    });
    expect(a).toBe("Only an answer to this ask can be the basis.");
    expect(b).toBe("That ask is no longer in this room.");
  });

  it("an unsent send of an aside refused by the server shows the plain words on the failed line", async () => {
    mut("messages.send").mockRejectedValueOnce(refusal("ASIDE_REFUSED"));
    await render(tree());
    await act(async () => ctx.actions.send("x", { aside: true }));
    expect(ctx.state.outbox.items[0]).toMatchObject({ status: "failed", error: "An aside cannot carry a topic, a question or an attachment." });
  });
});

describe("watchAsk", () => {
  it("follows asks.get for that ask in this room and passes each answer on, in arrival order", async () => {
    let push: () => void = () => undefined;
    const detail = {
      ask: { id: "ask1" },
      answerPreviews: [{ participant: "muse", messageId: "m2", seq: 2, text: "Restic.", createdAt: 5, index: 1, sealed: false }],
      verdictRequest: { requestId: "r1", target: "muse", status: "open", createdAt: 6, expiresAt: 9 },
    };
    const stop = jest.fn();
    mock.watch.mockReturnValue({ onUpdate: (cb: () => void) => ((push = cb), stop), localQueryResult: () => detail });
    await render(tree());
    const seen: unknown[] = [];
    let unsub: () => void = () => undefined;
    await act(async () => void (unsub = ctx.actions.watchAsk("ask1", (d) => seen.push(d))));
    expect(mock.watch).toHaveBeenCalledWith("asks.get", { sessionToken: session.sessionToken, roomId: MAIN, askId: "ask1" });
    expect(seen[0]).toEqual({
      answers: [{ participant: "muse", messageId: "m2", seq: 2, text: "Restic.", createdAt: 5, index: 1, sealed: false }],
      verdictRequest: { requestId: "r1", target: "muse", status: "open", createdAt: 6, expiresAt: 9 },
    });
    push();
    expect(seen).toHaveLength(2);
    unsub();
    expect(stop).toHaveBeenCalled();
    void rooms;
  });
});
