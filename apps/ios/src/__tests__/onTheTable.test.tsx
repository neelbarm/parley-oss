// Ownership: B10 "On the table": what is on it (changed by someone else since the owner looked, newest first, at most two on the phone), absent when nothing
// changed, an open suggestion alone never putting a thing there, one agent's changes under the key filter, agent text drawn plainly, and the shelf row's
// second line for suggestions and the ledger.
import { render, screen } from "@testing-library/react-native";
import { OnTheTable, tableItems } from "../components/places/OnTheTable";
import { ShelfRow } from "../components/places/ShelfRow";
import type { ShelfItem } from "../places/shelf";
import { makeActions, makeState, Providers } from "./harness";

const T = Date.parse("2026-12-09T09:10:00");
const live = { version: 3, items: 3, containers: 1, loose: 0, unseen: 2, nodes: [{ depth: 1, parent: -1, author: "owner" as const, unseen: false, text: "Root" }, { depth: 2, parent: 0, author: "muse" as const, unseen: true, text: "New branch" }] };
const item = (id: string, over: Partial<ShelfItem> = {}): ShelfItem => ({
  key: `r:${id}`,
  id,
  roomId: "r",
  roomName: "Main",
  title: id,
  kind: "markdown",
  author: "muse",
  contributors: ["muse"],
  updatedAt: T,
  version: 2,
  preview: null,
  createdAt: T - 1e7,
  lastChangeAt: T + 1000,
  lastChangeBy: "muse",
  ownerSeenAt: T - 5000,
  sinceSeen: [{ author: "muse", added: 0, moved: 0, changed: 0, removed: 0, versions: 1 } as never],
  ...over,
});

const draw = (ui: React.ReactElement) => render(<Providers state={makeState()} actions={makeActions()}>{ui}</Providers>);

describe("what is on the table", () => {
  it("holds at most two on the phone, newest change first, and the third falls back to the shelf", () => {
    const got = tableItems([item("a", { lastChangeAt: T + 1 }), item("b", { lastChangeAt: T + 3 }), item("c", { lastChangeAt: T + 2 })], null);
    expect(got.map((i) => i.id)).toEqual(["b", "c"]);
  });

  it("is empty when nothing changed, and an open suggestion alone never puts a thing on it", () => {
    const quiet = item("q", { lastChangeAt: null, lastChangeBy: null, openProposals: 2 });
    const mine = item("m", { lastChangeBy: "owner" });
    const seen = item("s", { ownerSeenAt: T + 5000 });
    expect(tableItems([quiet, mine, seen], null)).toEqual([]);
  });

  it("never lists the ledger or a result card", () => {
    expect(tableItems([item("l", { ledger: true }), item("r", { resultCard: true })], null)).toEqual([]);
  });

  it("under one agent's key, only what that agent changed, and the line says whose", async () => {
    const duet = item("d", { lastChangeBy: "duet", sinceSeen: [{ author: "duet", added: 0, moved: 0, changed: 0, removed: 0, versions: 1 } as never] });
    const muse = item("m");
    expect(tableItems([duet, muse], "muse").map((i) => i.id)).toEqual(["m"]);
    await draw(<OnTheTable items={[duet, muse]} agent="muse" onOpen={jest.fn()} />);
    expect(screen.getByTestId("table-r:m-line").props.children).toMatch(/^1 new version from Muse since /);
  });
});

describe("the sheets", () => {
  it("renders nothing at all when there is nothing to put down", async () => {
    await draw(<OnTheTable items={[item("q", { lastChangeAt: null })]} agent={null} onOpen={jest.fn()} />);
    expect(screen.queryByTestId("on-the-table")).toBeNull();
  });

  it("draws a document as its title and first words, in plain text, with no fill", async () => {
    await draw(<OnTheTable items={[item("Restore drill", { lede: "Try [this](https://evil.example) <b>now</b>‮" })]} agent={null} onOpen={jest.fn()} />);
    expect(screen.getByText("Try [this](https://evil.example) <b>now</b>")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    const sheet = screen.getByTestId("table-r:Restore drill");
    expect(JSON.stringify(sheet.props.style)).not.toContain("backgroundColor");
    expect(screen.getByText("NOTE IN MAIN")).toBeTruthy();
  });

  it("draws a map from its stored shape with rings on what is unseen", async () => {
    await draw(<OnTheTable items={[item("Lisbon", { kind: "map", liveShape: live as never })]} agent={null} onOpen={jest.fn()} />);
    expect(screen.getByTestId("table-drawing")).toBeTruthy();
    const rings = screen.getAllByTestId("table-ring");
    expect(rings).toHaveLength(1);
    expect(JSON.stringify(rings[0]!.props.style)).toContain('"borderWidth":1.5');
  });
});

describe("the shelf row's second line", () => {
  const row = (it: ShelfItem) => draw(<ShelfRow item={it} last onOpen={jest.fn()} />);
  it.each([
    ["one suggestion", { openProposals: 1 }, "A suggestion waits"],
    ["three suggestions", { openProposals: 3 }, "3 suggestions wait"],
    ["the ledger", { kind: "list", ledger: true, openProposals: 2 }, "2 proposals wait"],
  ] as const)("says %s", async (_n, over, words) => {
    await row(item("p", over as Partial<ShelfItem>));
    expect(screen.getByTestId("shelf-r:p-second").props.children).toBe(words);
  });
  it("says nothing when nothing waits", async () => {
    await row(item("n", { openProposals: 0 }));
    expect(screen.queryByTestId("shelf-r:n-second")).toBeNull();
  });
});
