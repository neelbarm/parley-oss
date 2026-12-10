// Ownership: the Lane-B polish fields as the Mac port reads them: `live.get.sinceSeen`,
// `requests.listForArtifact[].usualGapMs` and `playground.list` rows' `changesSinceSeen`. The stub records WHICH function is watched
// and with exactly which arguments; the answers are shaped as the server sends them. A garbled row never drops its neighbours.
import type { ConvexClient } from "convex/browser";
import { getFunctionName } from "convex/server";
import { describe, expect, it } from "vitest";
import { LiveObjects } from "./liveObjects";
import type { LiveObjectData, LiveRequestRow, LiveShelfEntry } from "../objects/types";

type Sub = { fn: string; args: Record<string, unknown>; on: (v: unknown) => void };

function rig() {
  const subs: Sub[] = [];
  const client = {
    onUpdate: (ref: never, args: Record<string, unknown>, on: (v: unknown) => void) => {
      subs.push({ fn: getFunctionName(ref), args, on });
      return () => undefined;
    },
  } as unknown as ConvexClient;
  const port = new LiveObjects({ client: () => client, args: (extra) => ({ sessionToken: "tok", ...(extra ?? {}) }), onSessionInvalid: () => undefined });
  return { port, subs, last: () => subs[subs.length - 1]! };
}

const object = (extra: Record<string, unknown>) => ({
  artifact: { id: "a1", roomId: "r1", roomName: "Wealth", kind: "board", title: "Flat move", author: "owner", currentVersion: 4 },
  doc: { version: 4, nodes: [], unseen: [], loose: [] },
  looseSentences: [],
  changes: [],
  oldestScrubVersion: 1,
  proposals: [],
  ...extra,
});

describe("live.get.sinceSeen", () => {
  it("watches live:get with the artifact and reads the per-author tally and the moves", () => {
    const r = rig();
    const seen: Array<LiveObjectData | null> = [];
    r.port.watchObject("a1", (d) => seen.push(d));
    expect(r.last()).toMatchObject({ fn: "live:get", args: { sessionToken: "tok", artifactId: "a1" } });
    r.last().on(
      object({
        sinceSeen: {
          since: 1000,
          complete: true,
          byAuthor: [{ author: "muse", versions: 2, added: 0, moved: 2, reworded: 0, edited: 0, ticked: 0, unticked: 0, removed: 0 }, { author: "duet", versions: 1, added: 1, moved: 0, reworded: 0, edited: 0, ticked: 0, unticked: 0, removed: 0 }],
          movedFrom: [{ nodeId: "n1", fromParentId: "c1", fromText: "To do", by: "muse" }],
        },
      }),
    );
    expect(seen[0]!.sinceSeen).toEqual({
      since: 1000,
      complete: true,
      byAuthor: [
        { author: "muse", versions: 2, added: 0, moved: 2, reworded: 0, edited: 0, ticked: 0, unticked: 0, removed: 0 },
        { author: "duet", versions: 1, added: 1, moved: 0, reworded: 0, edited: 0, ticked: 0, unticked: 0, removed: 0 },
      ],
      movedFrom: [{ nodeId: "n1", fromParentId: "c1", fromText: "To do", by: "muse" }],
    });
  });

  it("null and absent read as no tally; a garbled author or move is dropped and its neighbours stay", () => {
    const r = rig();
    const seen: Array<LiveObjectData | null> = [];
    r.port.watchObject("a1", (d) => seen.push(d));
    r.last().on(object({ sinceSeen: null }));
    r.last().on(object({}));
    r.last().on(object({ sinceSeen: { since: 5, complete: false, byAuthor: [{ author: "nobody", versions: 1 }, { author: "muse", versions: 3 }], movedFrom: [{ oops: true }] } }));
    expect(seen[0]!.sinceSeen).toBeNull();
    expect(seen[1]!.sinceSeen).toBeNull();
    expect(seen[2]!.sinceSeen).toEqual({
      since: 5,
      complete: false,
      byAuthor: [{ author: "muse", versions: 3, added: 0, moved: 0, reworded: 0, edited: 0, ticked: 0, unticked: 0, removed: 0 }],
      movedFrom: [],
    });
  });
});

describe("requests.listForArtifact usualGapMs", () => {
  it("watches requests:listForArtifact and keeps the gap when known, null when not", () => {
    const r = rig();
    const rows: LiveRequestRow[][] = [];
    r.port.watchRequests("a1", (x) => rows.push(x));
    expect(r.last()).toMatchObject({ fn: "requests:listForArtifact", args: { sessionToken: "tok", artifactId: "a1" } });
    const base = { target: "muse", kind: "expand", nodeId: null, note: null, status: "open", createdAt: 1, expiresAt: 2, fulfilledAt: null };
    r.last().on([{ ...base, requestId: "q1", usualGapMs: 3_600_000 }, { ...base, requestId: "q2", usualGapMs: null }, { ...base, requestId: "q3" }]);
    expect(rows[0]!.map((x) => [x.requestId, x.usualGapMs])).toEqual([["q1", 3_600_000], ["q2", null], ["q3", null]]);
  });
});

describe("playground.list changesSinceSeen", () => {
  it("watches playground:list with limit 50 and keeps the count of changes by others on the live rows", () => {
    const r = rig();
    const shelf: LiveShelfEntry[][] = [];
    r.port.watchShelf((e) => shelf.push(e));
    expect(r.last()).toMatchObject({ fn: "playground:list", args: { sessionToken: "tok", limit: 50 } });
    const row = (id: string, extra: Record<string, unknown>) => ({ id, kind: "board", thumb: { live: null }, ...extra });
    r.last().on({ table: [row("b1", { changesSinceSeen: 4 })], page: [row("b2", { changesSinceSeen: 0 }), row("b3", {}), row("d1", { kind: "markdown", changesSinceSeen: 9 })] });
    expect(shelf[0]!.map((e) => [e.id, e.changesSinceSeen])).toEqual([["b1", 4], ["b2", undefined], ["b3", undefined]]);
  });
});
