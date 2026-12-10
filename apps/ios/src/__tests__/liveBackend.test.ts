// Ownership: Live objects below the screen: the pure move and pick rules, the words, the demo backend (core's own engine over a store: every
// act, the replay of a retry, Loose, proposals with per-item picks, history and Restore, requests) and the live adapter against a stub client
// (the arguments each call sends, the server's sentence on a refusal). No screen is drawn here.
import type { LiveAgentOp } from "@parley/core";
import { getFunctionName } from "convex/server";
import { createDemoLive } from "../data/live/demo";
import { createLiveObjects, liveError, viewFromServer } from "../data/live/live";
import { LiveError, type LiveBackend, type LiveObjectView } from "../data/live/types";
import { applyPick, dockParent, dropTarget, opDrop, opIndent, opMoveTo, opOutdent, opShift, opShiftColumn, placesFor } from "../live/model";
import { newLiveClientId, noticeOf, proposalItems, waitingSentence } from "../live/words";

function watch(b: LiveBackend, id: string): LiveObjectView {
  let v: LiveObjectView | null = null;
  b.watchObject(id, (x) => (v = x))();
  return v!;
}
const nodeId = (v: LiveObjectView, text: string) => v.doc.nodes.find((n) => n.text === text)!.id;

describe("the demo backend runs core's engine", () => {
  const demo = () => createDemoLive({ seed: "all", enabled: true });

  it("seeds three real objects: rings, a Loose pair, a proposal against the owner's words, a request waiting", () => {
    const b = demo();
    const map = watch(b, "demo-live-1");
    expect(map.artifact.title).toBe("Lisbon in March");
    expect(map.doc.unseen.length).toBeGreaterThan(0);
    expect(map.doc.loose).toHaveLength(2);
    expect(map.looseSentences).toEqual(["Duet added 2 under a branch you removed."]);
    expect(map.proposals).toHaveLength(1);
    expect(map.proposals[0]!.author).toBe("muse");
    const board = watch(b, "demo-live-2");
    expect(board.proposals).toHaveLength(1);
    expect(b.demo!.shelf().map((e) => e.kind).sort()).toEqual(["board", "list", "map"]);
  });

  it("Labs off refuses create and nothing else; existing objects still edit", async () => {
    const b = createDemoLive({ seed: "all", enabled: false });
    await expect(b.create({ kind: "map", title: "New", clientId: "c1" })).rejects.toMatchObject({ code: "LIVE_KINDS_OFF" });
    const map = watch(b, "demo-live-1");
    const r = await b.edit("demo-live-1", map.doc.version, [{ op: "add", temp_id: "a", parent_id: null, text: "Still works" }], "c2");
    expect(r.changed).toBe(true);
    await b.setEnabled(true);
    const made = await b.create({ kind: "board", title: "Fresh", clientId: "c3" });
    expect(watch(b, made.artifactId).doc.kind).toBe("board");
  });

  it("a retried create makes one object, and a retried edit lands once with the same ids", async () => {
    const b = demo();
    const a = await b.create({ kind: "list", title: "Errands", clientId: "same" });
    const again = await b.create({ kind: "list", title: "Errands", clientId: "same" });
    expect(again.artifactId).toBe(a.artifactId);
    expect(b.demo!.shelf().filter((e) => e.title === "Errands")).toHaveLength(1);
    const v = watch(b, a.artifactId);
    const ops = [{ op: "add" as const, temp_id: "t", parent_id: null, text: "Post office", section: true }];
    const one = await b.edit(a.artifactId, v.doc.version, ops, "e1");
    const two = await b.edit(a.artifactId, v.doc.version, ops, "e1");
    expect(two.version).toBe(one.version);
    expect(two.changed).toBe(true);
    expect(two.results).toEqual([]);
    expect(two.idMap).toEqual(one.idMap);
    expect(watch(b, a.artifactId).doc.nodes.filter((n) => n.text === "Post office")).toHaveLength(1);
  });

  it("the owner's edit does not clear rings; selecting clears one ring; Mark seen clears all and is a touch", async () => {
    const b = demo();
    const v0 = watch(b, "demo-live-1");
    const ringed = v0.doc.unseen.filter((id) => !v0.doc.loose.some((l) => l.nodeId === id));
    await b.edit("demo-live-1", v0.doc.version, [{ op: "add", temp_id: "a", parent_id: null, text: "Mine" }], "x1");
    expect(watch(b, "demo-live-1").doc.unseen).toEqual(v0.doc.unseen);
    await b.markSeen("demo-live-1", [ringed[0]!]);
    expect(watch(b, "demo-live-1").doc.unseen).not.toContain(ringed[0]);
    await b.markSeen("demo-live-1");
    expect(watch(b, "demo-live-1").doc.unseen).toEqual([]);
  });

  it("re-attach and discard Loose write one version in the owner's name; Restore undoes a discard", async () => {
    const b = demo();
    const v = watch(b, "demo-live-1");
    const [first, second] = v.doc.loose.map((l) => l.nodeId);
    const costs = nodeId(v, "Costs");
    const r = await b.reattach("demo-live-1", [first!], costs, "r1");
    expect(r.summary).toMatch(/^You re-attached Duet's 1 under Costs\.?$/);
    const mid = watch(b, "demo-live-1");
    expect(mid.doc.loose.map((l) => l.nodeId)).toEqual([second]);
    expect(mid.doc.nodes.find((n) => n.id === first)!.parentId).toBe(costs);
    await expect(b.reattach("demo-live-1", [first!], costs, "r2")).rejects.toMatchObject({ code: "NOT_LOOSE" });
    const d = await b.discardLoose("demo-live-1", undefined, "d1");
    expect(watch(b, "demo-live-1").doc.loose).toEqual([]);
    const back = await b.restore("demo-live-1", d.version - 1, "u1");
    expect(back.restoredFrom).toBe(d.version - 1);
    expect(watch(b, "demo-live-1").doc.loose.map((l) => l.nodeId)).toEqual([second]);
  });

  it("history gives ops for the kept versions; restore of a version below the floor is refused", async () => {
    const b = demo();
    const h = await b.history("demo-live-3");
    expect(h.changes[0]!.version).toBe(watch(b, "demo-live-3").doc.version);
    expect(h.changes.every((c) => c.ops !== null)).toBe(true);
    expect(h.oldestScrubVersion).toBe(0);
    await expect(b.restore("demo-live-3", 99, "z")).rejects.toBeInstanceOf(LiveError);
  });

  it("a proposal resolves once: the hash the owner was shown, per-item picks, then it is closed", async () => {
    const b = demo();
    const board = watch(b, "demo-live-2");
    const p = board.proposals[0]!;
    await expect(b.resolveProposal(p.id, "not-the-hash", "accept")).rejects.toMatchObject({ code: "HASH_MISMATCH" });
    const r = await b.resolveProposal(p.id, p.contentHash, "accept", [0]);
    expect(r.status).toBe("accepted");
    expect(r.summary).toMatch(/Instinct reworded 1 card, accepted by you/);
    const after = watch(b, "demo-live-2");
    expect(after.doc.nodes.find((n) => n.id === nodeId(board, "Give notice on the old flat"))!.text).toMatch(/^Give notice by registered post/);
    expect(after.doc.nodes.some((n) => n.text.startsWith("Give notice by registered post"))).toBe(true);
    expect(after.proposals).toEqual([]);
    await expect(b.resolveProposal(p.id, p.contentHash, "accept")).rejects.toMatchObject({ code: "PROPOSAL_CLOSED" });
  });

  it("rejecting writes no version; an empty pick list is a reject", async () => {
    const b = demo();
    const v = watch(b, "demo-live-1");
    const p = v.proposals[0]!;
    const r = await b.resolveProposal(p.id, p.contentHash, "accept", []);
    expect(r.status).toBe("rejected");
    expect(r.version).toBeNull();
    expect(watch(b, "demo-live-1").doc.version).toBe(v.doc.version);
  });

  it("Accept keeps the proposer's credit and the reworded node keeps its author's paper", async () => {
    const b = demo();
    const v = watch(b, "demo-live-1");
    const id = nodeId(v, "Alfama, hill side");
    await b.resolveProposal(v.proposals[0]!.id, v.proposals[0]!.contentHash, "accept");
    const n = watch(b, "demo-live-1").doc.nodes.find((x) => x.id === id)!;
    expect(n.text).toBe("Alfama, hill side, with a lift");
    expect(n.author).toBe("owner");
    expect(n.textBy).toBe("muse");
  });

  it("requests: one open per target, kind and node; Dots and Host are refused with the fallback; Cancel closes; the agent's batch fulfils", async () => {
    const b = demo();
    const v = watch(b, "demo-live-3");
    const sec = nodeId(v, "In the bag");
    const one = await b.createRequest({ artifactId: "demo-live-3", target: "muse", kind: "expand", nodeId: sec });
    const two = await b.createRequest({ artifactId: "demo-live-3", target: "muse", kind: "expand", nodeId: sec });
    expect(two.requestId).toBe(one.requestId);
    expect(two.created).toBe(false);
    await expect(b.createRequest({ artifactId: "demo-live-3", target: "dots", kind: "expand" })).rejects.toMatchObject({ code: "CANNOT_EDIT" });
    let rows: { status: string }[] = [];
    b.watchRequests("demo-live-3", (r) => (rows = r))();
    expect(rows.map((r) => r.status)).toEqual(["open"]);
    b.demo!.agentBatch("demo-live-3", "muse", [{ op: "add", temp_id: "n", parent_id: sec, text: "Sun cream" }]);
    b.watchRequests("demo-live-3", (r) => (rows = r))();
    expect(rows[0]!.status).toBe("fulfilled");
    const again = await b.createRequest({ artifactId: "demo-live-3", target: "instinct", kind: "critique" });
    await b.cancelRequest(again.requestId);
    b.watchRequests("demo-live-3", (r) => (rows = r))();
    expect(rows.find((r) => r.status === "cancelled")).toBeTruthy();
  });

  it("an add under a branch the owner removed goes to Loose in the demo too (the same engine)", () => {
    const b = createDemoLive({ seed: "none", enabled: true });
    return b.create({ kind: "map", title: "T", clientId: "c" }).then(async (made) => {
      const id = made.artifactId;
      const r = await b.edit(id, 1, [{ op: "add", temp_id: "a", parent_id: null, text: "Branch" }], "e1");
      const branch = r.idMap[0]!.id;
      await b.edit(id, 2, [{ op: "remove", id: branch }], "e2");
      b.demo!.agentBatch(id, "duet", [{ op: "add", temp_id: "k", parent_id: branch, text: "Late add" }]);
      expect(watch(b, id).doc.loose).toHaveLength(1);
      await expect(
        b.edit(id, 3, [{ op: "add", temp_id: "z", parent_id: "9.9", text: "Guessed" }], "e3").then((x) => x.results[0]!.code),
      ).resolves.toBe("UNKNOWN_PARENT");
    });
  });
});

describe("the pure move rules (one core op each)", () => {
  const view = () => watch(createDemoLive({ seed: "all", enabled: true }), "demo-live-1");
  it("shift, indent and outdent among siblings", () => {
    const v = view();
    const food = nodeId(v, "Food");
    const stay = nodeId(v, "Where to stay");
    expect(opShift(v.doc, food, -1)).toEqual({ op: "move", id: food, parent_id: null, after_id: null });
    expect(opShift(v.doc, stay, -1)).toBeNull();
    expect(opShift(v.doc, stay, 1)).toEqual({ op: "move", id: stay, parent_id: null, after_id: food });
    expect(opIndent(v.doc, food)).toEqual({ op: "move", id: food, parent_id: stay });
    expect(opIndent(v.doc, stay)).toBeNull();
    const alfama = nodeId(v, "Alfama, hill side");
    expect(opOutdent(v.doc, alfama)).toEqual({ op: "move", id: alfama, parent_id: null, after_id: stay });
    expect(opOutdent(v.doc, stay)).toBeNull();
  });
  it("a card moves to a neighbouring column at the same place, or last", () => {
    const b = watch(createDemoLive({ seed: "all", enabled: true }), "demo-live-2");
    const van = nodeId(b, "Book the van for the 20th");
    const todo = nodeId(b, "To do");
    const doing = nodeId(b, "Doing");
    const op = opShiftColumn(b.doc, van, 1);
    expect(op).toMatchObject({ op: "move", id: van, parent_id: doing });
    expect(opShiftColumn(b.doc, nodeId(b, "Sell the old sofa"), 1)).toBeNull();
    expect(opMoveTo(van, todo, "top")).toEqual({ op: "move", id: van, parent_id: todo, after_id: null });
    expect(opMoveTo(van, todo, "bottom")).toEqual({ op: "move", id: van, parent_id: todo });
  });
  it("the places list leaves out the node and what is under it, and says how many are inside", () => {
    const v = view();
    const stay = nodeId(v, "Where to stay");
    const places = placesFor(v.doc, stay);
    expect(places.map((p) => p.label)).not.toContain("Where to stay");
    expect(places.map((p) => p.label)).not.toContain("Alfama, hill side");
    expect(places[0]).toMatchObject({ id: null, label: "the top level" });
    expect(placesFor(v.doc).find((p) => p.label === "Where to stay")!.childCount).toBeGreaterThan(0);
  });
  it("the dock adds under the selection (map), in the column in view (board), in the selected row's section (list)", () => {
    const m = view();
    expect(dockParent(m.doc, nodeId(m, "Food"), null)).toBe(nodeId(m, "Food"));
    expect(dockParent(m.doc, null, null)).toBeNull();
    const b = watch(createDemoLive({ seed: "all", enabled: true }), "demo-live-2");
    expect(dockParent(b.doc, null, nodeId(b, "Doing"))).toBe(nodeId(b, "Doing"));
    const l = watch(createDemoLive({ seed: "all", enabled: true }), "demo-live-3");
    expect(dockParent(l.doc, nodeId(l, "Rain jacket"), null)).toBe(nodeId(l, "In the bag"));
    expect(dockParent(l.doc, null, null)).toBe(nodeId(l, "In the bag"));
  });
});

describe("per-item picks (D2 ruling 1)", () => {
  const ops: LiveAgentOp[] = [
    { op: "add", temp_id: "a", parent_id: null, text: "Parent" },
    { op: "add", temp_id: "b", parent_id: "a", text: "Child" },
    { op: "edit", id: "1.1", text: "Other" },
  ];
  it("accepting a child takes its parent add with it; leaving the parent out leaves the child out", () => {
    expect([...applyPick(ops, new Set(), 1, true)].sort()).toEqual([0, 1]);
    expect([...applyPick(ops, new Set([0, 1, 2]), 0, false)]).toEqual([2]);
    expect([...applyPick(ops, new Set([0, 1]), 2, true)].sort()).toEqual([0, 1, 2]);
  });
});

describe("the words", () => {
  it("the notice row counts what the owner has not seen, and says Loose apart", () => {
    const v = watch(createDemoLive({ seed: "all", enabled: true }), "demo-live-1");
    // Without the server's `sinceSeen` (an older server) the notice counts rings, as before.
    const n = noticeOf({ doc: v.doc }, Date.parse("2026-12-09T21:10:00"))!;
    expect(n.text).toMatch(/^\d+ changes since .+\. 2 are loose\.$/);
    expect(n.authors.length).toBeGreaterThan(0);
    const seen = { doc: { ...v.doc, unseen: [] } };
    expect(noticeOf(seen, null)!.text).toBe("2 are loose.");
    expect(noticeOf({ doc: { ...v.doc, unseen: [], loose: [] } }, null)).toBeNull();
  });
  it("proposal items read as lines; a part of another node's add is named", () => {
    const v = watch(createDemoLive({ seed: "all", enabled: true }), "demo-live-1");
    const items = proposalItems(v.proposals[0]!.ops, v.doc);
    expect(items).toHaveLength(1);
    expect(items[0]!.line).toBe("Reword to “Alfama, hill side, with a lift”");
    expect(proposalItems("not json", v.doc)).toEqual([]);
    expect(proposalItems(JSON.stringify([{ op: "remove", id: "x" }, { op: "add", temp_id: "t", parent_id: null, text: "N" }]), v.doc).map((i) => i.line)).toEqual(["Remove this", "Add “N”"]);
  });
  it("the waiting sentence states the agent's usual interval only when it is known, and never claims there is none", () => {
    const base = { target: "duet", kind: "expand" as const, createdAt: Date.parse("2026-12-09T21:12:00"), status: "open" };
    expect(waitingSentence({ ...base, usualGapMs: 20 * 60_000 }, null)).toMatch(/^Asked Duet to expand this at .+\. It usually checks in about every 20 minutes\.$/);
    expect(waitingSentence({ ...base, usualGapMs: null }, null)).toMatch(/^Asked Duet to expand this at [^.]+\.$/);
    expect(waitingSentence({ ...base }, null)).not.toMatch(/checks in|often enough/);
    expect(waitingSentence({ ...base, status: "expired", usualGapMs: null }, null)).toBe("Duet did not pick this up.");
  });
  it("a clientId fits the server's 80 characters and differs per press", () => {
    const a = newLiveClientId("a-very-long-operation-name-that-goes-on");
    expect(a.length).toBeLessThanOrEqual(80);
    expect(newLiveClientId("x")).not.toBe(newLiveClientId("x"));
  });
});

describe("the live adapter against a stub client", () => {
  // The stub records WHICH Convex function each call reached (by its real name) and the exact arguments.
  const calls: { fn: string; kind: "query" | "mutation"; args: Record<string, unknown> }[] = [];
  const result = { artifactId: "a1", version: 3, changed: true, summary: "s", results: [], idMap: [], loose: [] };
  const client = {
    query: jest.fn(async (ref: never, args: Record<string, unknown>) => (calls.push({ fn: getFunctionName(ref), kind: "query", args }), { changes: [], oldestScrubVersion: 0, isDone: true })),
    mutation: jest.fn(async (ref: never, args: Record<string, unknown>) => (calls.push({ fn: getFunctionName(ref), kind: "mutation", args }), result)),
    watchQuery: jest.fn((ref: never, args: Record<string, unknown>) => (calls.push({ fn: getFunctionName(ref), kind: "query", args }), { localQueryResult: () => undefined, onUpdate: () => () => undefined })),
  };
  const b = createLiveObjects(client as never, "TOKEN");
  const T = "TOKEN";
  beforeEach(() => {
    calls.length = 0;
    client.mutation.mockClear();
  });

  it("every act reaches its own function with exactly its arguments (and nothing extra, which Convex would reject)", async () => {
    await b.edit("a1", 2, [{ op: "remove", id: "1.0" }], "cid-edit");
    await b.reattach("a1", ["1.2"], null, "cid-re");
    await b.discardLoose("a1", undefined, "cid-di");
    await b.discardLoose("a1", ["1.3"], "cid-di2");
    await b.restore("a1", 4, "cid-rs");
    await b.markSeen("a1");
    await b.markSeen("a1", ["1.1"]);
    await b.markOpened("a1");
    await b.create({ kind: "map", title: "T", clientId: "cid-cr", ops: [{ op: "add", temp_id: "m1", parent_id: null, text: "x", author: "muse" }], originMessageId: "msg1", roomId: "r9" });
    await b.create({ kind: "list", title: "L", clientId: "cid-cr2" });
    await b.askAbout({ roomId: "r1", artifactId: "a1", nodeId: "1.0", text: "Why?", clientId: "cid-ask" });
    await b.askAbout({ roomId: "r1", artifactId: "a1", nodeId: null, text: "All?", clientId: "cid-ask2" });
    await b.setEnabled(true);
    await b.history("a1");
    await b.history("a1", 7);
    expect(calls.map((c) => [c.kind, c.fn, c.args])).toEqual([
      ["mutation", "live:edit", { sessionToken: T, artifactId: "a1", baseVersion: 2, ops: [{ op: "remove", id: "1.0" }], clientId: "cid-edit" }],
      ["mutation", "live:reattach", { sessionToken: T, artifactId: "a1", nodeIds: ["1.2"], parentId: null, clientId: "cid-re" }],
      ["mutation", "live:discardLoose", { sessionToken: T, artifactId: "a1", clientId: "cid-di" }],
      ["mutation", "live:discardLoose", { sessionToken: T, artifactId: "a1", nodeIds: ["1.3"], clientId: "cid-di2" }],
      ["mutation", "live:restore", { sessionToken: T, artifactId: "a1", version: 4, clientId: "cid-rs" }],
      ["mutation", "live:markSeen", { sessionToken: T, artifactId: "a1" }],
      ["mutation", "live:markSeen", { sessionToken: T, artifactId: "a1", nodeIds: ["1.1"] }],
      ["mutation", "playground:markOpened", { sessionToken: T, artifactId: "a1" }],
      ["mutation", "live:create", { sessionToken: T, clientId: "cid-cr", kind: "map", title: "T", roomId: "r9", ops: [{ op: "add", temp_id: "m1", parent_id: null, text: "x", author: "muse" }], originMessageId: "msg1" }],
      ["mutation", "live:create", { sessionToken: T, clientId: "cid-cr2", kind: "list", title: "L" }],
      ["mutation", "messages:send", { sessionToken: T, roomId: "r1", text: "Why?", clientId: "cid-ask", via: "app", aboutArtifactId: "a1", aboutNodeId: "1.0" }],
      ["mutation", "messages:send", { sessionToken: T, roomId: "r1", text: "All?", clientId: "cid-ask2", via: "app", aboutArtifactId: "a1" }],
      ["mutation", "live:setKindsEnabled", { sessionToken: T, enabled: true }],
      ["query", "live:history", { sessionToken: T, artifactId: "a1" }],
      ["query", "live:history", { sessionToken: T, artifactId: "a1", beforeVersion: 7 }],
    ]);
  });

  it("a proposal is resolved with the hash the owner was shown and exactly the owner's picks; requests send what they target", async () => {
    await b.resolveProposal("p1", "HASH", "accept", [0, 2]);
    await b.resolveProposal("p1", "HASH", "reject");
    await b.createRequest({ artifactId: "a1", target: "duet", kind: "expand", nodeId: "1.0" });
    await b.createRequest({ artifactId: "a1", target: "muse", kind: "critique" });
    await b.cancelRequest("rq1");
    expect(calls.map((c) => [c.fn, c.args])).toEqual([
      ["proposals:resolve", { sessionToken: T, proposalId: "p1", contentHash: "HASH", decision: "accept", items: [0, 2] }],
      ["proposals:resolve", { sessionToken: T, proposalId: "p1", contentHash: "HASH", decision: "reject" }],
      ["requests:create", { sessionToken: T, artifactId: "a1", target: "duet", kind: "expand", nodeId: "1.0" }],
      ["requests:create", { sessionToken: T, artifactId: "a1", target: "muse", kind: "critique" }],
      ["requests:cancel", { sessionToken: T, requestId: "rq1" }],
    ]);
  });

  it("the subscriptions watch the right queries with the session", () => {
    b.watchEnabled(() => undefined);
    b.watchObject("a1", () => undefined);
    b.watchRequests("a1", () => undefined);
    expect(calls.map((c) => [c.fn, c.args])).toEqual([
      ["live:kindsEnabled", { sessionToken: T }],
      ["live:get", { sessionToken: T, artifactId: "a1" }],
      ["requests:listForArtifact", { sessionToken: T, artifactId: "a1" }],
    ]);
  });

  it("a refusal keeps the server's sentence and code; a transport failure has no code and no raw text", async () => {
    client.mutation.mockRejectedValueOnce({ data: { code: "INVALID_TEXT", message: "Plain words only." }, cause: "secret-token" });
    await expect(b.edit("a1", 1, [], "c")).rejects.toMatchObject({ message: "Plain words only.", code: "INVALID_TEXT" });
    client.mutation.mockRejectedValueOnce({ data: { code: "NOT_LOOSE", message: "That is not loose any more." } });
    await expect(b.reattach("a1", ["x"], null, "c")).rejects.toMatchObject({ message: "That is not loose any more.", code: "NOT_LOOSE" });
    client.mutation.mockRejectedValueOnce(new Error("socket hang up with TOKEN inside"));
    const e = await b.edit("a1", 1, [], "c").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(LiveError);
    expect((e as LiveError).code).toBeNull();
    expect((e as LiveError).message).not.toMatch(/TOKEN|socket/);
    expect((e as LiveError & { cause?: unknown }).cause).toBeUndefined();
    expect(liveError({ data: { message: "m", code: "C" } })).toMatchObject({ code: "C" });
  });

  it("the object's doc takes its kind from the artifact", () => {
    const v = viewFromServer({ artifact: { id: "a1", roomId: "r", kind: "board" }, doc: { version: 1, nodes: [], unseen: [], loose: [] }, looseSentences: [], changes: [], oldestScrubVersion: 0, proposals: [{ id: "p", author: "muse" }] });
    expect(v.doc.kind).toBe("board");
  });
});

describe("a drop is the same move op as the keys and menus", () => {
  const boxes = [
    { id: "a", y: 0, h: 40 },
    { id: "b", y: 40, h: 40 },
    { id: "c", y: 80, h: 40 },
  ];
  it("the upper third is before, the lower third after, the middle into; past the ends it lands first or last", () => {
    expect(dropTarget(boxes, "x", 5, true)).toEqual({ id: "a", where: "before" });
    expect(dropTarget(boxes, "x", 55, true)).toEqual({ id: "b", where: "into" });
    expect(dropTarget(boxes, "x", 75, true)).toEqual({ id: "b", where: "after" });
    expect(dropTarget(boxes, "x", -30, true)).toEqual({ id: "a", where: "before" });
    expect(dropTarget(boxes, "x", 400, true)).toEqual({ id: "c", where: "after" });
    // Without "into" (a card or a row) the middle is the nearer edge.
    expect(dropTarget(boxes, "x", 55, false)).toEqual({ id: "b", where: "before" });
    // The lifted row is never its own target.
    expect(dropTarget(boxes, "b", 55, true)!.id).not.toBe("b");
    expect(dropTarget([], "x", 5, true)).toBeNull();
  });
  it("opDrop: before and after are a sibling move, into is a child move, itself and its own subtree are refused, no change sends nothing", () => {
    const v = watch(createDemoLive({ seed: "all", enabled: true }), "demo-live-1");
    const stay = nodeId(v, "Where to stay");
    const food = nodeId(v, "Food");
    const costs = nodeId(v, "Costs");
    const alfama = nodeId(v, "Alfama, hill side");
    expect(opDrop(v.doc, costs, { id: stay, where: "before" })).toEqual({ op: "move", id: costs, parent_id: null, after_id: null });
    expect(opDrop(v.doc, stay, { id: costs, where: "after" })).toEqual({ op: "move", id: stay, parent_id: null, after_id: costs });
    expect(opDrop(v.doc, costs, { id: food, where: "into" })).toEqual({ op: "move", id: costs, parent_id: food });
    expect(opDrop(v.doc, stay, { id: alfama, where: "into" })).toBeNull();
    expect(opDrop(v.doc, stay, { id: stay, where: "after" })).toBeNull();
    expect(opDrop(v.doc, stay, { id: food, where: "before" })).toBeNull();
    expect(opDrop(v.doc, food, { id: stay, where: "after" })).toBeNull();
    expect(opDrop(v.doc, alfama, { id: costs, where: "after" })).toEqual({ op: "move", id: alfama, parent_id: null, after_id: costs });
  });
});
