// Ownership: Lane-B polish, the live object's two new server fields: `live.get.sinceSeen` (the per-author notice, "moved from" on a card, less when
// the tally is not complete) and `requests.listForArtifact[].usualGapMs` (the waiting line's usual-gap sentence, only when known). The adapter is
// checked against a stub client for the function and arguments; the screen is drawn on the demo backend, which serves the same shapes.
import { render, screen, waitFor, within } from "@testing-library/react-native";
import { getFunctionName } from "convex/server";
import type { ReactNode } from "react";
import { createDemoLive } from "../data/live/demo";
import { LiveScope } from "../data/live/LiveContext";
import { createLiveObjects } from "../data/live/live";
import type { LiveBackend, LiveObjectView, LiveRequestRow, LiveSinceSeen } from "../data/live/types";
import { formatShortTime } from "../lib/format";
import { movedHint, noticeOf, sinceSeenSentence, waitingSentence } from "../live/words";
import { LiveScreen } from "../screens/LiveScreen";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), canGoBack: () => true, back: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));
jest.mock("../data/placesData", () => ({ invalidateShelf: jest.fn(), useShelf: () => ({ status: "ready", items: [], failedRooms: 0, ensure: jest.fn(), refresh: jest.fn() }) }));

const T = "TOKEN";
const AT = Date.parse("2026-12-09T03:03:00");
const tally = (author: LiveSinceSeen["byAuthor"][number]["author"], over: Partial<LiveSinceSeen["byAuthor"][number]> = {}): LiveSinceSeen["byAuthor"][number] => ({ author, versions: 1, added: 0, moved: 0, reworded: 0, edited: 0, ticked: 0, unticked: 0, removed: 0, ...over });

describe("the notice names who did what, from live.get's sinceSeen", () => {
  const since: LiveSinceSeen = { since: AT, complete: true, byAuthor: [tally("muse", { versions: 2, moved: 2 }), tally("duet", { added: 1 })], movedFrom: [] };

  it("reads per author on a board: moves lead and name the cards, a later author drops the noun", () => {
    expect(sinceSeenSentence("board", since)?.text).toBe(`Muse moved 2 cards and Duet added 1 since ${formatShortTime(AT)}`);
    expect(sinceSeenSentence("board", since)?.count).toBe(3);
  });

  it("keeps the loose tail, leaves the owner's own work out, and past two clauses says a count", () => {
    expect(sinceSeenSentence("map", { ...since, byAuthor: [tally("owner", { added: 4 }), tally("muse", { added: 1 })] }, 2)?.text).toBe(`Muse added 1 since ${formatShortTime(AT)}. 2 are loose.`);
    expect(sinceSeenSentence("map", { ...since, byAuthor: [tally("muse", { added: 1, moved: 1, removed: 1 })] })?.text).toBe(`Muse made 3 changes since ${formatShortTime(AT)}`);
    expect(sinceSeenSentence("map", { ...since, byAuthor: [tally("owner", { added: 4 })] })).toBeNull();
  });

  it("says less when the tally is not complete: versions only, no counts of what they did", () => {
    const text = sinceSeenSentence("board", { since: AT, complete: false, byAuthor: [tally("muse", { versions: 2 }), tally("duet", { versions: 1 })], movedFrom: [] })?.text;
    expect(text).toBe(`Muse made 2 versions and Duet 1 since ${formatShortTime(AT)}`);
    expect(text).not.toMatch(/added|moved/);
    expect(sinceSeenSentence("board", { since: AT, complete: false, byAuthor: [tally("muse", { versions: 1 })], movedFrom: [] })?.text).toBe(`Muse made 1 version since ${formatShortTime(AT)}`);
  });

  it("a card says where it moved from only when the tally is complete; null is the top level", () => {
    const moved = [{ nodeId: "c1", fromParentId: "col-1", fromText: "To do", by: "muse" as const }, { nodeId: "c2", fromParentId: null, fromText: null, by: "muse" as const }];
    expect(movedHint({ sinceSeen: { ...since, movedFrom: moved } }, "c1")).toBe("Moved from To do");
    expect(movedHint({ sinceSeen: { ...since, movedFrom: moved } }, "c2")).toBe("Moved from the top level");
    expect(movedHint({ sinceSeen: { ...since, movedFrom: moved } }, "other")).toBeNull();
    expect(movedHint({ sinceSeen: { ...since, complete: false, movedFrom: moved } }, "c1")).toBeNull();
    expect(movedHint({ sinceSeen: null }, "c1")).toBeNull();
    expect(movedHint({}, "c1")).toBeNull();
  });

  it("noticeOf uses the sentence while a ring shows, and the ring count when the server serves none", () => {
    const demo = createDemoLive({ seed: "all", enabled: true });
    let v: LiveObjectView | null = null;
    demo.watchObject("demo-live-1", (x) => (v = x))();
    const view = v!;
    expect(view.sinceSeen?.complete).toBe(true);
    expect(noticeOf(view, null)!.text).toMatch(/^Muse added 1, Instinct added 2 and Duet added 2 since .+\. 2 are loose\.$/);
    expect(noticeOf({ doc: view.doc, sinceSeen: null }, null)!.text).toMatch(/^\d+ changes since you last looked\. 2 are loose\.$/);
  });
});

describe("the adapter reads the new fields without touching its arguments", () => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const view = {
    artifact: { id: "a1", roomId: "r1", kind: "board" },
    doc: { version: 4, nodes: [], unseen: [], loose: [] },
    looseSentences: [],
    changes: [],
    oldestScrubVersion: 0,
    proposals: [],
    sinceSeen: { since: AT, complete: true, byAuthor: [tally("muse", { moved: 2 })], movedFrom: [{ nodeId: "c1", fromParentId: "col-1", fromText: "To do", by: "muse" }] },
  };
  const rows = [{ requestId: "rq1", target: "duet", kind: "expand", nodeId: null, note: null, status: "open", createdAt: AT, expiresAt: AT + 1000, fulfilledAt: null, usualGapMs: 3_600_000 }];
  const client = {
    query: jest.fn(),
    mutation: jest.fn(),
    watchQuery: jest.fn((ref: never, args: Record<string, unknown>) => {
      const fn = getFunctionName(ref);
      calls.push({ fn, args });
      return { localQueryResult: () => (fn === "live:get" ? view : rows), onUpdate: () => () => undefined };
    }),
  };
  const b = createLiveObjects(client as never, T);

  it("live:get is watched with the session and artifact only, and sinceSeen reaches the screen as served", () => {
    let got: LiveObjectView | null = null;
    b.watchObject("a1", (v) => (got = v))();
    expect(calls).toContainEqual({ fn: "live:get", args: { sessionToken: T, artifactId: "a1" } });
    expect(got!.sinceSeen).toEqual(view.sinceSeen);
    expect(got!.doc.kind).toBe("board");
  });

  it("requests:listForArtifact is watched with the session and artifact only, and usualGapMs reaches the waiting line", () => {
    calls.length = 0;
    let got: LiveRequestRow[] = [];
    b.watchRequests("a1", (r) => (got = r))();
    expect(calls).toEqual([{ fn: "requests:listForArtifact", args: { sessionToken: T, artifactId: "a1" } }]);
    expect(got[0]!.usualGapMs).toBe(3_600_000);
    expect(waitingSentence(got[0]!, null)).toMatch(/^Asked Duet to expand this at .+\. It usually checks in about once an hour\.$/);
  });
});

describe("the waiting line adds the usual gap only when it is known", () => {
  const base = { target: "muse", kind: "critique" as const, createdAt: AT, status: "open" };
  it("formats it like the rest of the app, and says nothing for null, zero or absent", () => {
    expect(waitingSentence({ ...base, usualGapMs: 60 * 60_000 }, null)).toMatch(/It usually checks in about once an hour\.$/);
    expect(waitingSentence({ ...base, usualGapMs: 20 * 60_000 }, null)).toMatch(/It usually checks in about every 20 minutes\.$/);
    expect(waitingSentence({ ...base, usualGapMs: 26 * 60 * 60_000 }, null)).toMatch(/It usually checks in about every 26 hours\.$/);
    for (const usualGapMs of [null, 0, undefined]) expect(waitingSentence({ ...base, usualGapMs }, null)).not.toMatch(/checks in/);
  });
});

function Shell({ backend, children }: { backend: LiveBackend; children: ReactNode }) {
  return (
    <Providers state={makeState({ roomId: "demo-main", roomName: "Main" })} actions={makeActions()}>
      <LiveScope backend={backend}>{children}</LiveScope>
    </Providers>
  );
}

describe("a board on screen", () => {
  async function boardAfterAgents() {
    const b = createDemoLive({ seed: "none", enabled: true });
    const made = await b.create({
      kind: "board",
      title: "Sprint",
      clientId: "mk",
      roomId: "demo-main",
      ops: [
        { op: "add", temp_id: "todo", parent_id: null, text: "To do" },
        { op: "add", temp_id: "doing", parent_id: null, text: "Doing" },
        { op: "add", temp_id: "c1", parent_id: "todo", text: "Write the brief" },
        { op: "add", temp_id: "c2", parent_id: "todo", text: "Pick a name" },
      ],
    });
    await b.markSeen(made.artifactId);
    const idOf = (text: string) => {
      let v: LiveObjectView | null = null;
      b.watchObject(made.artifactId, (x) => (v = x))();
      return v!.doc.nodes.find((n) => n.text === text)!.id;
    };
    b.demo!.agentBatch(made.artifactId, "muse", [{ op: "move", id: idOf("Write the brief"), parent_id: idOf("Doing") }, { op: "move", id: idOf("Pick a name"), parent_id: idOf("Doing") }]);
    b.demo!.agentBatch(made.artifactId, "duet", [{ op: "add", temp_id: "n1", parent_id: idOf("Doing"), text: "Book the venue" }]);
    return { b, id: made.artifactId };
  }

  it("the notice reads per author and a moved card says where it came from", async () => {
    const { b, id } = await boardAfterAgents();
    await render(
      <Shell backend={b}>
        <LiveScreen id={id} />
      </Shell>,
    );
    await waitFor(() => expect(screen.queryByTestId("live-screen")).toBeTruthy());
    expect(screen.getByText(/^Muse moved 2 cards and Duet added 1 since .+$/)).toBeTruthy();
    // Only one column shows at a time: the cards that moved are in Doing.
    await waitFor(() => expect(screen.queryByTestId("card-Write the brief") ?? screen.queryByTestId("card-Book the venue")).toBeTruthy());
    const card = within(screen.getByTestId("card-Write the brief"));
    expect(card.getByText(/^New\. Moved from To do\./)).toBeTruthy();
    expect(screen.getByTestId("select-Write the brief").props.accessibilityLabel).toMatch(/Moved from To do\./);
    // The card Duet added did not move: no hint.
    expect(within(screen.getByTestId("card-Book the venue")).queryByText(/Moved from/)).toBeNull();
  });

  it("when the server's tally is not complete the notice says less and no card claims a move", async () => {
    const { b, id } = await boardAfterAgents();
    const thin: LiveBackend = {
      ...b,
      watchObject: (aid, cb) => b.watchObject(aid, (v) => cb(v && v.sinceSeen ? { ...v, sinceSeen: { ...v.sinceSeen, complete: false, movedFrom: [], byAuthor: v.sinceSeen.byAuthor.map((a) => ({ ...tally(a.author, { versions: a.versions }) })) } } : v)),
    };
    await render(
      <Shell backend={thin}>
        <LiveScreen id={id} />
      </Shell>,
    );
    await waitFor(() => expect(screen.queryByTestId("live-screen")).toBeTruthy());
    expect(screen.getByText(/^Muse made 1 version and Duet 1 since .+$/)).toBeTruthy();
    expect(screen.queryByText(/Moved from/)).toBeNull();
  });
});
