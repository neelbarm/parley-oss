// Ownership: Pure room rules — unread sum and "99+", create validation, first-screen rule, order, reorder, previews,
// room-titled alerts, the per-room outbox map (`__main__` mapping, persistence) and Make's recipe → kind mapping.
import { enqueueOutboxMessage, markOutboxFailed, type OutboxState } from "@parley/core";
import { mergeMainKey, outboxFor, parseOutboxMap, pendingTotal, resolveRoomKey, serializeOutboxMap, updateRoomOutbox } from "../data/outboxByRoom";
import {
  badgeLabel,
  canCreateRoom,
  MAIN_KEY,
  memberStack,
  moveRoom,
  notificationFor,
  orderPatches,
  roomPreview,
  sortRooms,
  totalUnread,
  unreadA11y,
  unreadText,
} from "../data/rooms";
import { makeKindFor, makeSourceIds, runLabel } from "../room/make";

const room = (id: string, slug: string, order: number, unreadCount = 0, unreadCapped = false) => ({ id, slug, name: id, order, unreadCount, unreadCapped });

describe("unread", () => {
  it("sums across rooms; a capped room counts past the cap so the badge says 99+", () => {
    expect(totalUnread([room("a", "main", 0, 2), room("b", "x", 1, 3)])).toBe(5);
    expect(badgeLabel(totalUnread([room("a", "main", 0, 2), room("b", "x", 1, 99, true)]))).toBe("99+");
    expect(badgeLabel(0)).toBe("");
    expect(badgeLabel(7)).toBe("7");
  });
  it("shows no readout when nothing is unread, '99+' when capped, with a VoiceOver label", () => {
    expect(unreadText({ unreadCount: 0, unreadCapped: false })).toBeNull();
    expect(unreadA11y({ unreadCount: 0, unreadCapped: false })).toBeNull();
    expect(unreadText({ unreadCount: 3, unreadCapped: false })).toBe("3");
    expect(unreadText({ unreadCount: 99, unreadCapped: true })).toBe("99+");
    expect(unreadA11y({ unreadCount: 99, unreadCapped: true })).toBe("99+ unread");
    expect(unreadA11y({ unreadCount: 2, unreadCapped: false })).toBe("2 unread");
  });
});

describe("create validation", () => {
  it("needs a name and at least one agent; Host alone is not enough", () => {
    expect(canCreateRoom("Health", "", ["muse", "host"])).toBe(true);
    expect(canCreateRoom("  ", "", ["muse"])).toBe(false);
    expect(canCreateRoom("Health", "", ["host"])).toBe(false);
    expect(canCreateRoom("Health", "", [])).toBe(false);
    expect(canCreateRoom("x".repeat(41), "", ["muse"])).toBe(false);
    expect(canCreateRoom("Health", "y".repeat(281), ["muse"])).toBe(false);
  });
});

describe("order and reorder", () => {
  it("puts Main first, then the owner's order", () => {
    expect(sortRooms([room("w", "wealth", 2), room("m", "main", 9), room("h", "health", 1)]).map((r) => r.id)).toEqual(["m", "h", "w"]);
  });
  it("moves a room up or down but never above Main, and Main never moves", () => {
    const ids = ["m", "h", "w", "c"];
    expect(moveRoom(ids, "m", "w", -1)).toEqual(["m", "w", "h", "c"]);
    expect(moveRoom(ids, "m", "h", -1)).toEqual(ids);
    expect(moveRoom(ids, "m", "m", 1)).toEqual(ids);
    expect(moveRoom(ids, "m", "c", 1)).toEqual(ids);
  });
  it("patches only rooms whose order changed, skipping Main", () => {
    const rooms = [room("m", "main", 0), room("h", "health", 1), room("w", "wealth", 2)];
    expect(orderPatches(rooms, ["m", "w", "h"])).toEqual([
      { id: "w", order: 1 },
      { id: "h", order: 2 },
    ]);
  });
});

describe("previews and alerts", () => {
  it("never shows raw markdown; a paused room says so", () => {
    const last = { author: "instinct" as const, preview: "after sleep the NAS takes **40 s**; added a `sleep 45` guard", createdAt: 1 };
    expect(roomPreview({ paused: false, lastMessage: last })).toEqual({ author: "instinct", text: "after sleep the NAS takes 40 s; added a sleep 45 guard", paused: false, aside: false });
    expect(roomPreview({ paused: true, lastMessage: last }).text).toBe("Paused by you");
    expect(roomPreview({ paused: false, lastMessage: { ...last, preview: "cut at **bold sta" } }).text).toBe("cut at bold sta");
  });
  it("member keys: at most four, then a count", () => {
    expect(memberStack(["host", "muse", "duet"]).keys).toEqual(["muse", "duet", "host"]);
    expect(memberStack(["muse", "instinct", "duet", "dots", "host"])).toEqual({ keys: ["muse", "instinct", "duet", "dots"], more: 1 });
  });
  it("an agent post notifies with the room name as the title and the agent in the body", () => {
    expect(notificationFor({ roomName: "Health", author: "muse", text: "Move the **run** earlier.", showPreview: true })).toEqual({ title: "Health", body: "Muse: Move the run earlier." });
    expect(notificationFor({ roomName: "Health", author: "muse", text: "secret", showPreview: false })).toEqual({ title: "Health", body: "Muse: New message" });
  });
});

describe("per-room outbox", () => {
  const add = (s: OutboxState, text: string, clientId: string) => enqueueOutboxMessage(s, { text, clientId, nowTs: 1 }).state;
  it("keeps rooms apart and counts pending across them", () => {
    let map = updateRoomOutbox({}, "room_a", "room_main", (s) => add(s, "a", "c1"));
    map = updateRoomOutbox(map, "room_b", "room_main", (s) => add(s, "b", "c2"));
    expect(outboxFor(map, "room_a", "room_main").items.map((i) => i.text)).toEqual(["a"]);
    expect(outboxFor(map, "room_b", "room_main").items.map((i) => i.text)).toEqual(["b"]);
    expect(pendingTotal(map)).toBe(2);
    map = updateRoomOutbox(map, "room_b", "room_main", (s) => markOutboxFailed(s, "c2", "x"));
    expect(pendingTotal(map)).toBe(1);
  });
  it("maps `__main__` to Main's id, and merges legacy lines into it once known", () => {
    expect(resolveRoomKey(MAIN_KEY, null)).toBe(MAIN_KEY);
    expect(resolveRoomKey(MAIN_KEY, "room_main")).toBe("room_main");
    let map = updateRoomOutbox({}, MAIN_KEY, null, (s) => add(s, "old", "c1"));
    map = updateRoomOutbox(map, "room_main", "room_main", (s) => add(s, "new", "c2"));
    map = mergeMainKey(map, "room_main");
    expect(map[MAIN_KEY]).toBeUndefined();
    expect(outboxFor(map, MAIN_KEY, "room_main").items.map((i) => i.text)).toEqual(["new", "old"]);
  });
  it("saves pending and failed lines only, for this device", () => {
    let map = updateRoomOutbox({}, "room_a", null, (s) => add(s, "a", "c1"));
    map = updateRoomOutbox(map, "room_b", null, (s) => markOutboxFailed(add(s, "b", "c2"), "c2", "no"));
    const raw = serializeOutboxMap(map, "dev1");
    expect(parseOutboxMap(raw, "dev2")).toBeNull();
    const back = parseOutboxMap(raw, "dev1")!;
    expect(back.room_a!.items[0]!.status).toBe("pending");
    expect(back.room_b!.items[0]!.status).toBe("failed");
    expect(parseOutboxMap("{oops", "dev1")).toBeNull();
  });
});

describe("Make", () => {
  it("maps six recipes onto five backend kinds", () => {
    expect(makeKindFor("decision_memo", "")).toEqual({ kind: "memo" });
    expect(makeKindFor("catch_up", "").kind).toBe("memo");
    expect(makeKindFor("catch_up", "").instructions).toMatch(/catch-up/);
    expect(makeKindFor("todo_list", "")).toEqual({ kind: "todo" });
    expect(makeKindFor("comparison", "")).toEqual({ kind: "compare" });
    expect(makeKindFor("draft_reply", "")).toEqual({ kind: "draft" });
    expect(makeKindFor("plan", "")).toEqual({ kind: "plan" });
    expect(makeKindFor(null, "a packing list")).toEqual({ kind: "memo", instructions: "a packing list" });
  });
  it("reads the last finished messages with words", () => {
    const ms = [
      { id: "a", text: "hi", status: "sent" as const },
      { id: "b", text: "", status: "sent" as const },
      { id: "c", text: "", status: "thinking" as const },
      { id: "d", text: "ok", status: "sent" as const },
    ];
    expect(makeSourceIds(ms)).toEqual(["a", "d"]);
  });
  it("labels the floor line from the run's topic", () => {
    expect(runLabel("make:todo")).toBe("is making a to-do list…");
    expect(runLabel("compare:ask1")).toBe("is comparing the answers…");
    expect(runLabel("today")).toBe("is updating Today…");
    expect(runLabel(null)).toBeNull();
  });
});
