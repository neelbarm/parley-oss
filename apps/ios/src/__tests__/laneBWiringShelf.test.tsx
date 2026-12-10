// Ownership: Lane-B polish on the Playground shelf: `playground.list` rows carry `changesSinceSeen`, and a row says "N new" when it is above 0.
// The read is checked against a stub client for the function and its arguments; the row is drawn as the shelf draws it.
import { render, screen } from "@testing-library/react-native";
import { getFunctionName } from "convex/server";
import { ShelfRow, newWords } from "../components/places/ShelfRow";
import { loadPlayground } from "../data/placesData";
import type { ShelfItem } from "../places/shelf";
import { makeActions, makeState, Providers } from "./harness";

const mockClient = { query: jest.fn() };
jest.mock("../data/convexApi", () => ({ ...jest.requireActual("../data/convexApi"), getConvexClient: () => mockClient }));

const live = { version: 3, items: 2, containers: 1, loose: 0, unseen: 1, nodes: [] };
const row = (id: string, over: Record<string, unknown>) => ({
  id,
  roomId: "r1",
  roomName: "Main",
  kind: "markdown",
  title: id,
  author: "muse",
  contributors: ["muse"],
  currentVersion: 2,
  createdAt: 1,
  updatedAt: 2,
  lastChangeAt: null,
  lastChangeBy: null,
  ownerSeenAt: null,
  sinceSeen: [],
  changesSinceSeen: 0,
  openProposals: 0,
  thumb: { lede: null, preview: null, versionId: null, hasImage: false, live: null },
  ...over,
});

describe("playground.list is the whole shelf", () => {
  beforeEach(() => mockClient.query.mockReset());

  it("reads playground:list with the session and the limit only, and keeps the count, the lede, the shape and the open proposals", async () => {
    mockClient.query.mockResolvedValueOnce({
      table: [row("a1", { kind: "map", thumb: { lede: null, preview: null, versionId: null, hasImage: false, live }, changesSinceSeen: 3 })],
      page: [row("a2", { changesSinceSeen: 2, openProposals: 1, thumb: { lede: "First lines.", preview: null, versionId: null, hasImage: false, live: null } }), row("a3", {})],
      isDone: true,
      continueCursor: "",
    });
    const got = await loadPlayground("TOK", new Set());
    expect(mockClient.query).toHaveBeenCalledTimes(1);
    const [ref, args] = mockClient.query.mock.calls[0]!;
    expect([getFunctionName(ref), args]).toEqual(["playground:list", { sessionToken: "TOK", limit: 50 }]);
    expect(got.ok).toBe(true);
    expect(got.items.map((i) => i.id)).toEqual(["a1", "a2", "a3"]);
    expect(got.items[0]).toMatchObject({ changesSinceSeen: 3, liveShape: live });
    expect(got.items[1]).toMatchObject({ changesSinceSeen: 2, openProposals: 1, lede: "First lines." });
    expect(got.items[2]!.changesSinceSeen).toBeUndefined();
  });

  it("pages with the cursor and leaves Today out and marks the room's ledger", async () => {
    mockClient.query.mockResolvedValueOnce({
      table: [],
      page: [row("t1", { kind: "blocks", title: "Today", author: "host" }), row("led", { kind: "list", title: "Ledger" }), row("a1", {})],
      isDone: false,
      continueCursor: "c2",
    });
    const first = await loadPlayground("TOK", new Set(["led"]));
    expect(first.items.map((i) => i.id)).toEqual(["led", "a1"]);
    expect(first.items[0]!.ledger).toBe(true);
    expect(first.cursor).toBe("c2");
    mockClient.query.mockResolvedValueOnce({ table: [], page: [], isDone: true, continueCursor: "" });
    await loadPlayground("TOK", new Set(), "c2");
    expect(mockClient.query.mock.calls[1]![1]).toEqual({ sessionToken: "TOK", limit: 50, cursor: "c2" });
  });

  it("fails calmly: nothing thrown, ok false", async () => {
    mockClient.query.mockRejectedValueOnce(new Error("boom"));
    expect(await loadPlayground("TOK", new Set())).toMatchObject({ ok: false, items: [] });
  });
});

const item = (over: Partial<ShelfItem> = {}): ShelfItem => ({ key: "r:a", id: "a", roomId: "r", roomName: "Main", title: "Lisbon in March", kind: "map", author: "muse", contributors: ["muse"], updatedAt: Date.parse("2026-12-09T09:00:00"), version: 3, preview: null, ...over });

describe("the shelf row says N new when the count is above 0", () => {
  it("words: the count wins, the bare ring mark stays for a live object whose rings outlast opening, nothing otherwise", () => {
    expect(newWords({ changesSinceSeen: 3 })).toBe(". 3 new");
    expect(newWords({ changesSinceSeen: 1, liveShape: live as never })).toBe(". 1 new");
    expect(newWords({ changesSinceSeen: 0, liveShape: live as never })).toBe(". New");
    expect(newWords({ liveShape: { ...live, unseen: 0 } as never })).toBe("");
    expect(newWords({ changesSinceSeen: 0 })).toBe("");
    expect(newWords({})).toBe("");
  });

  it("draws it on the row, for a document as much as a map, and not at 0", async () => {
    const draw = (it: ShelfItem) =>
      render(
        <Providers state={makeState()} actions={makeActions()}>
          <ShelfRow item={it} last onOpen={jest.fn()} />
        </Providers>,
      );
    await draw(item({ kind: "markdown", title: "Notes", changesSinceSeen: 4 }));
    expect(screen.getByText(/^Note, v3\. 4 new$/)).toBeTruthy();
    screen.unmount();
    await draw(item({ changesSinceSeen: 0 }));
    expect(screen.queryByText(/new$/i)).toBeNull();
  });
});
