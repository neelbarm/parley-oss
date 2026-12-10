// Ownership: the Lane-B polish fields on the Mac screens: the notice that names who did what
// from `live.get.sinceSeen`, "Moved from <column>", the waiting line's usual-gap clause, and "N new" on shelf rows and cards. The demo
// port serves the same fields the server does, from the real core engine.
import { Tooltip } from "@base-ui/react/tooltip";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../app/uiStore";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import type { LiveObjectData, LiveRequestRow, LiveShelfEntry, LiveSinceSeen } from "../../data/objects/types";
import { renderInRoom } from "../../test/renderRoom";
import { LiveCard } from "./LiveCard";
import { LivePage } from "./LivePage";
import { LiveShelfLine } from "./LiveShelfLine";
import { movedHint, sinceLabel, sinceSeenSentence } from "./liveModel";
import { resetLiveShelf } from "./useLiveObject";
import { usualGapWords } from "../tasks/taskWords";
import { waitingSentence } from "./WaitingLine";

vi.mock("sonner", () => ({ toast: Object.assign(() => undefined, { error: () => undefined }), Toaster: () => null }));
afterEach(() => {
  ui.update((s) => ({ ...s, openArtifactId: null }));
  resetLiveShelf();
});

const withoutTally = (d: LiveObjectData): LiveObjectData => {
  const { sinceSeen: _gone, ...rest } = d;
  return rest;
};

const MAP = "live-map-1";
const BOARD = "live-board-2";
const T0 = new Date(2026, 11, 9, 3, 3).getTime();
const none = { versions: 0, added: 0, moved: 0, reworded: 0, edited: 0, ticked: 0, unticked: 0, removed: 0 };
const tally = (author: LiveSinceSeen["byAuthor"][number]["author"], t: Partial<typeof none>): LiveSinceSeen["byAuthor"][number] => ({ author, ...none, versions: 1, ...t });
const seen = (byAuthor: LiveSinceSeen["byAuthor"], extra: Partial<LiveSinceSeen> = {}): LiveSinceSeen => ({ since: T0, complete: true, byAuthor, movedFrom: [], ...extra });

describe("the notice sentence from the server's per-author tally", () => {
  const at = sinceLabel(T0, T0);
  it("reads per author: 'Muse moved 2 cards and Duet added 1 since 3:03' on a board", () => {
    const s = sinceSeenSentence("board", seen([tally("muse", { moved: 2 }), tally("duet", { added: 1 })]), 0, T0)!;
    expect(s.text).toBe(`Muse moved 2 cards and Duet added 1 since ${at}`);
    expect(s.authors).toEqual(["muse", "duet"]);
  });
  it("moves lead on a board, only the first clause names the noun, and the loose count ends it", () => {
    expect(sinceSeenSentence("board", seen([tally("muse", { added: 1, moved: 1 })]), 2, T0)!.text).toBe(`Muse moved 1 card and added 1 since ${at}. 2 are loose.`);
    expect(sinceSeenSentence("map", seen([tally("muse", { added: 3 })]), 1, T0)!.text).toBe(`Muse added 3 since ${at}. 1 is loose.`);
  });
  it("more than two clauses say 'made N changes'; the owner's own work is left out", () => {
    expect(sinceSeenSentence("list", seen([tally("muse", { added: 1, edited: 1, ticked: 2 }), tally("owner", { added: 9 })]), 0, T0)!.text).toBe(`Muse made 4 changes since ${at}`);
  });
  it("when the tally is not complete only the versions are true, so it says less", () => {
    const s = sinceSeenSentence("board", seen([tally("muse", { versions: 2, moved: 2 }), tally("duet", { versions: 1, added: 1 })], { complete: false }), 0, T0)!;
    expect(s.text).toBe(`Muse made 2 versions and Duet 1 since ${at}`);
    expect(sinceSeenSentence("board", seen([tally("duet", { versions: 1 })], { complete: false }), 0, T0)!.text).toBe(`Duet made 1 version since ${at}`);
  });
  it("says nothing when nobody else did anything", () => {
    expect(sinceSeenSentence("map", seen([tally("owner", { added: 2 })]), 0, T0)).toBeNull();
    expect(sinceSeenSentence("map", seen([]), 0, T0)).toBeNull();
  });
  it("'Moved from' names the column, the top level for null, and nothing when the tally is not complete", () => {
    const s = seen([tally("muse", { moved: 1 })], { movedFrom: [{ nodeId: "n1", fromParentId: "c1", fromText: "To do", by: "muse" }, { nodeId: "n2", fromParentId: null, fromText: null, by: "duet" }] });
    expect(movedHint(s, "n1")).toBe("Moved from To do");
    expect(movedHint(s, "n2")).toBe("Moved from the top level");
    expect(movedHint(s, "n3")).toBeNull();
    expect(movedHint({ ...s, complete: false }, "n1")).toBeNull();
    expect(movedHint(null, "n1")).toBeNull();
    expect(movedHint(undefined, "n1")).toBeNull();
  });
});

describe("the notice and the cards on screen", () => {
  it("the board's notice names who did what, and a ringed card Muse moved says where from", async () => {
    const { backend } = renderInRoom(<LivePage artifactId={BOARD} />);
    const port = (backend as DemoBackend).objects;
    await screen.findByTestId("live-page");
    const head = port.peek(BOARD);
    expect(head.sinceSeen?.complete).toBe(true);
    const notice = await screen.findByTestId("notice-row");
    expect(notice.textContent).toMatch(/^Muse (moved \d+ cards?|made \d+ changes|added \d+)/);
    expect(notice.textContent).toContain("Duet");
    expect(notice.textContent).toContain(`since ${sinceLabel(head.sinceSeen!.since)}`);
    const moved = head.sinceSeen!.movedFrom.find((m) => m.by === "muse")!;
    expect(moved.fromText).toBe("To do");
    const card = document.querySelector(`[data-card-id="${moved.nodeId}"]`) as HTMLElement;
    expect(card.textContent).toContain("Moved from To do");
    expect(card.getAttribute("aria-label")).toContain("Moved from To do.");
  });

  it("with no tally from the server (an older one) the notice keeps the old reading and no card says 'Moved from'", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    const orig = backend.objects.watchObject.bind(backend.objects);
    vi.spyOn(backend.objects, "watchObject").mockImplementation((id: string, cb: (d: LiveObjectData | null) => void) => orig(id, (d) => cb(d ? withoutTally(d) : d)));
    vi.spyOn(backend.objects, "history").mockResolvedValue({ changes: [], oldestScrubVersion: 1, isDone: true });
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <LivePage artifactId={BOARD} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    const notice = await screen.findByTestId("notice-row");
    await waitFor(() => expect(notice.textContent).toMatch(/^\d+ new since /));
    expect(document.body.textContent).not.toContain("Moved from");
  });

  it("a tally that is not complete says versions only and no card claims a move", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    const orig = backend.objects.watchObject.bind(backend.objects);
    vi.spyOn(backend.objects, "watchObject").mockImplementation((id: string, cb: (d: LiveObjectData | null) => void) =>
      orig(id, (d) => cb(d && d.sinceSeen ? { ...d, sinceSeen: { ...d.sinceSeen, complete: false, movedFrom: [] } } : d)),
    );
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <LivePage artifactId={BOARD} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    const notice = await screen.findByTestId("notice-row");
    expect(notice.textContent).toMatch(/^Muse made \d+ versions?/);
    expect(document.body.textContent).not.toContain("Moved from");
  });
});

describe("the waiting line's usual-gap clause", () => {
  const row = (extra: Partial<LiveRequestRow>): LiveRequestRow => ({ requestId: "q", target: "muse", kind: "expand", nodeId: null, note: null, status: "open", createdAt: T0, expiresAt: T0 + 1, fulfilledAt: null, ...extra });
  it("adds the clause only when the gap is known", () => {
    expect(waitingSentence(row({}), "Food", 3_600_000)).toMatch(/^Asked Muse to expand Food at .+\. It usually checks in .+\.$/);
    for (const gap of [null, 0]) {
      const s = waitingSentence(row({}), "Food", gap);
      expect(s).toMatch(/^Asked Muse to expand Food at [^.]+\.$/);
      expect(s).not.toContain("checks in");
      expect(s).not.toContain("not checked in");
    }
    expect(waitingSentence(row({ kind: "critique" }), null, null)).toMatch(/^Asked Muse for a critique at [^.]+\.$/);
  });
  it("the line on screen takes the gap from the request row", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    const orig = backend.objects.watchRequests.bind(backend.objects);
    const gap = 7_200_000;
    vi.spyOn(backend.objects, "watchRequests").mockImplementation((id: string, cb: (rows: LiveRequestRow[]) => void) => orig(id, (rows) => cb(rows.map((r) => ({ ...r, usualGapMs: gap })))));
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <LivePage artifactId={MAP} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    await screen.findByTestId("live-page");
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    const line = (await screen.findAllByTestId("waiting-line"))[0]!;
    expect(line.textContent).toContain(`It usually checks in ${usualGapWords(gap)}.`);
    expect(usualGapWords(7_200_000)).not.toBe(usualGapWords(3_600_000));
  });
});

describe("'N new' on the shelf row and the card", () => {
  async function shelfEntry(port: DemoBackend["objects"], id: string): Promise<LiveShelfEntry> {
    let entry: LiveShelfEntry | undefined;
    port.watchShelf((e) => (entry = e.find((x) => x.id === id)))();
    return entry!;
  }
  it("the shelf row says the count of changes by others since the owner opened it", async () => {
    const { backend } = renderInRoom(<LiveShelfLine id={MAP} kind="map" mode="shelf" />);
    const port = (backend as DemoBackend).objects;
    const n = (await shelfEntry(port, MAP)).changesSinceSeen!;
    expect(n).toBeGreaterThan(0);
    const line = await waitFor(() => {
      const el = document.querySelector(".lv-shelf-line");
      if (!el) throw new Error("no line yet");
      return el as HTMLElement;
    });
    expect(line.textContent!.startsWith(`${n} new`)).toBe(true);
  });
  it("it goes away once the owner opens it", async () => {
    const { backend } = renderInRoom(<LiveShelfLine id={MAP} kind="map" mode="shelf" />);
    const port = (backend as DemoBackend).objects;
    await waitFor(() => expect(document.querySelector(".lv-shelf-line")).not.toBeNull());
    await act(async () => port.markOpened(MAP));
    expect((await shelfEntry(port, MAP)).changesSinceSeen).toBeUndefined();
    await waitFor(() => expect(document.body.textContent ?? "").not.toMatch(/\d+ new/));
  });
  it("the card's footer says it too", async () => {
    const { backend } = renderInRoom(<div />);
    const port = (backend as DemoBackend).objects;
    const n = (await shelfEntry(port, BOARD)).changesSinceSeen!;
    expect(n).toBeGreaterThan(0);
    const a = { id: BOARD, kind: "board", title: "Flat move", author: "owner", currentVersion: 1 } as never;
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <LiveCard a={a} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    const card = await screen.findByTestId("live-card");
    await waitFor(() => expect(within(card).getByText(new RegExp(`(^|, )${n} new`))).toBeTruthy());
  });
});
