// Ownership: The pure rules of the places — what the app remembers, Today's rundown and Due today, the Playground shelf's
// filters and labels, Chats' search and empty rule, and the one-read cache stamps.
import { chatsAreEmpty, filterRooms } from "../places/chats";
import { dayKeyOf, parseLastPlace, placeToOpen } from "../places/lastPlace";
import { applyShelfFilter, clockOf, NO_FILTER, roomAndDay, roomStamp, segmentOf, shelfCaps, waveformBars, type ShelfItem } from "../places/shelf";
import { dueOpenCount, dueRows, findBrief, findRundown } from "../places/today";
import type { ArtifactSummary, FeedMessage } from "../data/types";

const NOON = Date.parse("2026-12-08T12:00:00");

describe("the place the owner left", () => {
  it("parses only a known place and a day", () => {
    expect(parseLastPlace(JSON.stringify({ place: "chats", day: "2026-12-08" }))).toEqual({ place: "chats", day: "2026-12-08" });
    expect(parseLastPlace(JSON.stringify({ place: "library", day: "2026-12-08" }))).toBeNull();
    expect(parseLastPlace("nope")).toBeNull();
    expect(parseLastPlace(null)).toBeNull();
  });

  it("reopens the same place today, Today on a new day, Today with nothing remembered", () => {
    expect(placeToOpen({ place: "playground", day: dayKeyOf(NOON) }, NOON)).toBe("playground");
    expect(placeToOpen({ place: "playground", day: "2026-12-07" }, NOON)).toBe("today");
    expect(placeToOpen(null, NOON)).toBe("today");
  });
});

const msg = (seq: number, author: string, text: string, extra: Partial<FeedMessage> = {}) => ({ id: `m${seq}`, seq, author, text, createdAt: seq, glyphs: [], mentions: [], hop: 0, authorType: "agent", via: "mcp", ...extra }) as unknown as FeedMessage;

describe("the rundown", () => {
  it("is Instinct's newest finished message on the today topic, or one that calls itself a rundown", () => {
    expect(findRundown([msg(1, "instinct", "hello"), msg(2, "muse", "the rundown", { topic: "today" } as never)])).toBeNull();
    expect(findRundown([msg(1, "instinct", "Today's rundown: two things"), msg(2, "instinct", "ok")])?.seq).toBe(1);
    expect(findRundown([msg(1, "instinct", "x", { topic: "today" } as never), msg(2, "instinct", "newer", { topic: "today" } as never)])?.seq).toBe(2);
    expect(findRundown([msg(1, "instinct", "x", { topic: "today" } as never), msg(2, "instinct", "", { topic: "today", status: "thinking" } as never)])?.seq).toBe(1);
  });
});

describe("Due today", () => {
  const doc = { blocks: [{ type: "heading", level: 1, text: "Today" }, { type: "checklist", items: [{ id: "a", text: "One" }, { id: "b", text: "Two", done: true }, { id: "c", text: "Three" }] }] } as never;
  it("lists the brief's checklist with ticks applied and done rows sunk", () => {
    const rows = dueRows(doc, { c: true });
    expect(rows.map((r) => [r.id, r.done])).toEqual([["a", false], ["b", true], ["c", true]]);
    expect(dueOpenCount(rows)).toBe(1);
    expect(dueRows(doc, { b: false }).map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(dueRows(null)).toEqual([]);
  });
  it("finds the brief by its slug", () => {
    const a = { id: "t", slug: "today", kind: "blocks" } as ArtifactSummary;
    expect(findBrief({ t: a, x: { id: "x", slug: null, kind: "blocks" } as ArtifactSummary })).toBe(a);
    expect(findBrief({})).toBeNull();
  });
});

const item = (key: string, kind: string, author: ShelfItem["author"], updatedAt: number, roomId = "r1"): ShelfItem => ({ key, id: key, roomId, roomName: roomId, title: key, kind, author, contributors: [author], updatedAt, version: 1, preview: null });

describe("the shelf", () => {
  const items = [item("a", "blocks", "duet", 5), item("b", "audio", "muse", 9), item("c", "map", "muse", 7, "r2"), item("d", "list", "dots", 1)];
  it("is newest first and never a reorder under a filter", () => {
    expect(applyShelfFilter(items, NO_FILTER).map((i) => i.key)).toEqual(["b", "c", "a", "d"]);
    expect(applyShelfFilter(items, { ...NO_FILTER, agent: "muse" }).map((i) => i.key)).toEqual(["b", "c"]);
    expect(applyShelfFilter(items, { ...NO_FILTER, roomId: "r2" }).map((i) => i.key)).toEqual(["c"]);
    expect(applyShelfFilter(items, { ...NO_FILTER, segment: "documents" }).map((i) => i.key)).toEqual(["a"]);
    expect(applyShelfFilter(items, { ...NO_FILTER, segment: "lists" }).map((i) => i.key)).toEqual(["d"]);
    expect(applyShelfFilter(items, { segment: "files", agent: "muse", roomId: "r1" }).map((i) => i.key)).toEqual(["b"]);
  });
  it("gives a list its own segment and puts unknown kinds with files", () => {
    expect([segmentOf("list"), segmentOf("map"), segmentOf("board"), segmentOf("pdf"), segmentOf("mystery")]).toEqual(["lists", "maps", "boards", "files", "files"]);
  });
  it("says kind, then the one fact a preview gives", () => {
    expect(shelfCaps({ kind: "audio", version: 1, preview: { bytes: 1, mime: "a", durationMs: 198_000 } })).toBe("audio, 3:18");
    expect(shelfCaps({ kind: "pdf", version: 2, preview: { bytes: 1, mime: "a", pageCount: 2 } })).toBe("pdf, 2 pages, v2");
    expect(clockOf(6200)).toBe("0:06");
  });
  it("names room and day", () => {
    expect(roomAndDay("Main", NOON - 3_600_000, NOON)).toBe("Main, today");
    expect(roomAndDay("Health", NOON - 2 * 86_400_000, NOON)).toBe("Health, Sun");
    expect(roomAndDay("Wealth", NOON - 20 * 86_400_000, NOON)).toBe("Wealth, 18 Nov");
  });
  it("reduces a waveform to bars", () => {
    expect(waveformBars(null)).toEqual([]);
    const bars = waveformBars(Array.from({ length: 48 }, (_, i) => i * 5), 12);
    expect(bars).toHaveLength(12);
    expect(Math.max(...bars)).toBeLessThanOrEqual(1);
  });
  it("re-reads a room only when a new message arrived, never when it was read (review web wave 1 #18)", () => {
    expect(roomStamp({ lastMessage: { createdAt: 5 }, unreadCount: 1 })).toBe(roomStamp({ lastMessage: { createdAt: 5 }, unreadCount: 0 }));
    expect(roomStamp({ lastMessage: { createdAt: 6 }, unreadCount: 0 })).not.toBe(roomStamp({ lastMessage: { createdAt: 5 }, unreadCount: 0 }));
    expect(roomStamp({ lastMessage: null, unreadCount: 0 })).toBe("0");
  });
});

describe("Chats", () => {
  const r = (name: string, last: string | null, purpose: string | null = null) => ({ name, purpose, paused: false, lastMessage: last ? { author: "muse" as const, preview: last, createdAt: 1 } : null });
  it("finds a room by name, purpose or its preview line", () => {
    const rooms = [r("Main", "Backup plan"), r("Health", "Run before 7", "Sleep and training"), r("Career", null)];
    expect(filterRooms(rooms, "heal").map((x) => x.name)).toEqual(["Health"]);
    expect(filterRooms(rooms, "sleep").map((x) => x.name)).toEqual(["Health"]);
    expect(filterRooms(rooms, "backup").map((x) => x.name)).toEqual(["Main"]);
    expect(filterRooms(rooms, "  ")).toHaveLength(3);
  });
  it("is empty only with the one room, nothing said and no agent hello", () => {
    expect(chatsAreEmpty([r("Main", null)], false)).toBe(true);
    expect(chatsAreEmpty([r("Main", "hi")], false)).toBe(false);
    expect(chatsAreEmpty([r("Main", null), r("Health", null)], false)).toBe(false);
    // An agent has said hello, or there is no list at all (offline, no cache): Main must stay reachable.
    expect(chatsAreEmpty([r("Main", null)], true)).toBe(false);
    expect(chatsAreEmpty([], false)).toBe(false);
  });
});
