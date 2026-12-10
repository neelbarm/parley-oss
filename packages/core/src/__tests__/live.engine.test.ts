/**
 * Ownership: Property and unit tests for the live engine: apply/invert, rebase, Loose, routing,
 * caps, proposals, scrub and restore (B7).
 */

import { describe, expect, it } from "vitest";
import {
  LIVE_CAPS,
  liveAcceptProposal,
  liveApplyChange,
  liveCanonicalDoc,
  liveChangeSummary,
  liveDocWithinCaps,
  liveEdit,
  liveEmptyDoc,
  liveInvertChange,
  liveLedgerSeedOps,
  LEDGER_SECTION_TITLES,
  liveMarkSeen,
  liveRestore,
  liveScrubTo,
  type LiveChange,
  type LiveDoc,
  type LiveNode,
  type LiveOp,
} from "../live";
import { AUTHORS, ids, int, pick, randomDoc, randomOps, rng, shapeOf, text } from "./liveFixtures";

const KINDS = ["map", "board", "list"] as const;

function node(id: string, parentId: string | null, author: LiveNode["author"], extra: Partial<LiveNode> = {}): LiveNode {
  return { id, parentId, order: 0, text: id, author, createdV: 1, ...extra };
}

function doc(kind: LiveDoc["kind"], nodes: LiveNode[], version = 3): LiveDoc {
  return liveCanonicalDoc({ kind, version, nodes, unseen: [], loose: [] });
}

/** A trip map: Food (Muse, with Muse's Tapas and Duet's Fish), Costs (owner). */
function tripMap(): LiveDoc {
  return doc("map", [
    node("food", null, "muse", { order: 0, text: "Food" }),
    node("tapas", "food", "muse", { order: 0, text: "Tapas" }),
    node("fish", "food", "duet", { order: 1, text: "Fish" }),
    node("costs", null, "owner", { order: 1, text: "Costs" }),
  ]);
}

describe("live engine: apply then invert returns the start (property)", () => {
  it("holds for 600 random batches over maps, boards and lists, by every actor", () => {
    let applied = 0;
    for (let seed = 1; seed <= 600; seed += 1) {
      const r = rng(seed);
      const kind = KINDS[seed % 3]!;
      const start = randomDoc(r, kind);
      const actor = pick(r, AUTHORS);
      const ops = randomOps(r, start, actor, actor === "owner" ? 30 : 20);
      const res = liveEdit({ doc: start, actor, ops, newId: ids(`b${seed}`), baseVersion: int(r, 0, start.version) });
      expect(liveDocWithinCaps(res.doc)).toBe(true);
      // An op reported as applied really changed the head: a re-attached or discarded node leaves Loose.
      const wasLoose = new Set(start.loose.map((l) => l.nodeId));
      for (const x of res.results) {
        if (x.route !== "direct" || !x.id || !wasLoose.has(x.id)) continue;
        if (x.op === "move" || x.op === "remove") {
          expect(res.change).not.toBeNull();
          expect(res.doc.loose.some((l) => l.nodeId === x.id)).toBe(false);
        }
      }
      if (!res.change) {
        expect(res.doc).toEqual(liveCanonicalDoc(start));
        continue;
      }
      applied += 1;
      expect(res.doc.version).toBe(start.version + 1);
      // The stored change reproduces the head from the start, and its inverse gives the start back.
      expect(liveApplyChange(liveCanonicalDoc(start), res.change)).toEqual(res.doc);
      expect(liveApplyChange(res.doc, liveInvertChange(res.change))).toEqual(liveCanonicalDoc(start));
      // The change survives a JSON round trip (it is stored as JSON in liveChanges.ops).
      const stored = JSON.parse(JSON.stringify(res.change)) as LiveChange;
      expect(liveApplyChange(res.doc, liveInvertChange(stored))).toEqual(liveCanonicalDoc(start));
    }
    expect(applied).toBeGreaterThan(300);
  });

  it("scrubs back through a chain of versions and restores one as a new version", () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const r = rng(1000 + seed);
      const kind = KINDS[seed % 3]!;
      let head = liveCanonicalDoc(randomDoc(r, kind, 30));
      const snapshots = new Map<number, LiveDoc>([[head.version, head]]);
      const changes: LiveChange[] = [];
      for (let step = 0; step < 12; step += 1) {
        const actor = pick(r, AUTHORS);
        const res = liveEdit({ doc: head, actor, ops: randomOps(r, head, actor), newId: ids(`s${seed}-${step}`) });
        if (!res.change) continue;
        head = res.doc;
        changes.push(res.change);
        snapshots.set(head.version, head);
      }
      for (const [v, snap] of snapshots) expect(liveScrubTo(head, changes, v)).toEqual(snap);
      const oldest = Math.min(...snapshots.keys());
      expect(liveScrubTo(head, changes, oldest - 1)).toBeNull();
      const target = snapshots.get(oldest)!;
      const restored = liveRestore(head, target);
      expect(restored.doc.version).toBe(head.version + 1);
      expect(restored.doc.nodes).toEqual(target.nodes);
      expect(restored.doc.loose).toEqual(target.loose);
      expect(liveApplyChange(restored.doc, liveInvertChange(restored.change))).toEqual(head);
      expect(liveChangeSummary(kind, restored.change)).toBe(`You restored version ${oldest}.`);
    }
  });
});

describe("live engine: rebase", () => {
  /** Two top-level branches; batches touch only their own branch's subtree. */
  function twoBranchDoc(r: () => number): LiveDoc {
    const nodes: LiveNode[] = [node("X", null, "owner", { order: 0 }), node("Y", null, "owner", { order: 1 })];
    for (const root of ["X", "Y"]) {
      const inBranch = [root];
      const count = int(r, 0, 12);
      for (let i = 0; i < count; i += 1) {
        const parent = pick(r, inBranch);
        const id = `${root}${i}`;
        nodes.push(node(id, parent, pick(r, ["muse", "duet", "owner"] as const), { order: int(r, 0, 5), text: text(r) }));
        inBranch.push(id);
      }
    }
    return doc("map", nodes, 5);
  }

  function branchOps(r: () => number, d: LiveDoc, root: string, actor: "muse" | "duet"): LiveOp[] {
    const inBranch = d.nodes.filter((n) => n.id === root || n.id.startsWith(root)).map((n) => n.id);
    const own = d.nodes.filter((n) => n.id.startsWith(root) && n.id !== root && n.author === actor).map((n) => n.id);
    const ops: LiveOp[] = [];
    const temps: string[] = [];
    for (let i = 0; i < int(r, 1, 8); i += 1) {
      const roll = r();
      if (roll < 0.5 || own.length === 0) {
        const parent = temps.length > 0 && r() < 0.3 ? pick(r, temps) : pick(r, inBranch);
        const temp = `${actor}${i}`;
        temps.push(temp);
        ops.push({ op: "add", temp_id: temp, parent_id: parent, text: text(r) });
      } else if (roll < 0.75) {
        ops.push({ op: "edit", id: pick(r, own), text: text(r) });
      } else if (roll < 0.9) {
        ops.push({ op: "move", id: pick(r, own), parent_id: pick(r, inBranch) });
      } else {
        ops.push({ op: "remove", id: pick(r, own) });
      }
    }
    return ops;
  }

  it("a batch rebased over an unrelated batch gives the same tree in either order (property)", () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const r = rng(5000 + seed);
      const start = twoBranchDoc(r);
      const a = branchOps(r, start, "X", "muse");
      const b = branchOps(r, start, "Y", "duet");
      const base = start.version;
      const ab1 = liveEdit({ doc: start, actor: "muse", ops: a, newId: ids("A"), baseVersion: base });
      const ab2 = liveEdit({ doc: ab1.doc, actor: "duet", ops: b, newId: ids("B"), baseVersion: base });
      const ba1 = liveEdit({ doc: start, actor: "duet", ops: b, newId: ids("B"), baseVersion: base });
      const ba2 = liveEdit({ doc: ba1.doc, actor: "muse", ops: a, newId: ids("A"), baseVersion: base });
      // Same tree, same rings, same Loose; only createdV/editedV differ by order of application.
      expect(shapeOf(ab2.doc)).toEqual(shapeOf(ba2.doc));
      expect(ab1.results.map((x) => x.route)).toEqual(ba2.results.map((x) => x.route));
      expect(ab2.results.map((x) => x.route)).toEqual(ba1.results.map((x) => x.route));
    }
  });

  it("an add whose parent still exists lands wherever the parent now sits", () => {
    const start = tripMap();
    const moved = liveEdit({ doc: start, actor: "owner", ops: [{ op: "move", id: "tapas", parent_id: "costs" }], newId: ids("o") });
    const res = liveEdit({
      doc: moved.doc,
      actor: "muse",
      baseVersion: start.version,
      ops: [{ op: "add", temp_id: "a", parent_id: "tapas", text: "Croquetas" }],
      newId: ids("m"),
    });
    const added = res.doc.nodes.find((n) => n.id === "m-a")!;
    expect(added.parentId).toBe("tapas");
    expect(res.doc.nodes.find((n) => n.id === "tapas")!.parentId).toBe("costs");
    expect(res.loose).toEqual([]);
  });

  it("an edit, move or remove of a node that is gone is refused GONE", () => {
    const start = tripMap();
    const removed = liveEdit({ doc: start, actor: "owner", ops: [{ op: "remove", id: "tapas" }], newId: ids("o") });
    const res = liveEdit({
      doc: removed.doc,
      actor: "muse",
      baseVersion: start.version,
      ops: [
        { op: "edit", id: "tapas", text: "Tapas bars" },
        { op: "move", id: "tapas", parent_id: null },
        { op: "remove", id: "tapas" },
      ],
      newId: ids("m"),
    });
    expect(res.results.map((x) => [x.route, x.code])).toEqual([
      ["refused", "GONE"],
      ["refused", "GONE"],
      ["refused", "GONE"],
    ]);
    expect(res.change).toBeNull();
  });
});

describe("live engine: Loose", () => {
  it("an add under a removed parent goes to Loose, and its chained child travels with it", () => {
    const start = tripMap();
    const removed = liveEdit({ doc: start, actor: "owner", ops: [{ op: "remove", id: "food" }], newId: ids("o") });
    expect(removed.doc.nodes.map((n) => n.id)).toEqual(["costs"]);
    const res = liveEdit({
      doc: removed.doc,
      actor: "muse",
      baseVersion: start.version,
      ops: [
        { op: "add", temp_id: "a", parent_id: "tapas", text: "Croquetas" },
        { op: "add", temp_id: "b", parent_id: "a", text: "Bar Alfama" },
        { op: "add", temp_id: "c", parent_id: "costs", text: "Flights" },
      ],
      newId: ids("m"),
    });
    expect(res.loose).toEqual(["m-a"]);
    expect(res.results.map((x) => x.loose ?? false)).toEqual([true, false, false]);
    const a = res.doc.nodes.find((n) => n.id === "m-a")!;
    expect(a.parentId).toBeNull();
    expect(res.doc.nodes.find((n) => n.id === "m-b")!.parentId).toBe("m-a");
    expect(res.doc.loose).toEqual([{ nodeId: "m-a", reason: "parent_removed", version: res.doc.version }]);
    expect(res.doc.unseen.sort()).toEqual(["m-a", "m-b", "m-c"]);
    expect(liveChangeSummary("map", res.change!)).toBe("Muse added 3: two under a branch you removed, one under Costs.");
  });

  it("every add under any node of a removed branch goes to Loose (property)", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const r = rng(9000 + seed);
      const kind = KINDS[seed % 3]!;
      const start = liveCanonicalDoc(randomDoc(r, kind, 40));
      const looseNow = new Set(start.loose.map((l) => l.nodeId));
      const parents = start.nodes.filter(
        (n) => !looseNow.has(n.id) && (kind === "map" ? true : kind === "board" ? n.parentId === null : n.done === undefined),
      );
      if (parents.length === 0) continue;
      const victim = pick(r, parents);
      const removed = liveEdit({ doc: start, actor: "owner", ops: [{ op: "remove", id: victim.id }], newId: ids("o") });
      const goneIds = start.nodes.filter((n) => !removed.doc.nodes.some((m) => m.id === n.id)).map((n) => n.id);
      const targets = kind === "map" ? goneIds : [victim.id];
      const ops: LiveOp[] = targets.slice(0, 12).map((id, i) => ({ op: "add", temp_id: `t${i}`, parent_id: id, text: text(r) }));
      const res = liveEdit({ doc: removed.doc, actor: "duet", ops, baseVersion: start.version, newId: ids("d") });
      expect(res.loose.length).toBe(ops.length);
      expect(res.doc.loose.map((l) => l.nodeId).filter((id) => !removed.doc.loose.some((l) => l.nodeId === id))).toEqual(res.loose);
      expect(liveDocWithinCaps(res.doc)).toBe(true);
    }
  });

  it("re-attach (owner move) and discard (owner remove) clear Loose with the owner's sentences", () => {
    let d = tripMap();
    d = liveEdit({ doc: d, actor: "owner", ops: [{ op: "remove", id: "food" }], newId: ids("o") }).doc;
    d = liveEdit({
      doc: d,
      actor: "muse",
      ops: [
        { op: "add", temp_id: "a", parent_id: "food", text: "Croquetas" },
        { op: "add", temp_id: "b", parent_id: "food", text: "Sardines" },
        { op: "add", temp_id: "c", parent_id: "food", text: "Pastel" },
      ],
      newId: ids("m"),
    }).doc;
    expect(d.loose).toHaveLength(3);
    // An agent cannot re-attach.
    const agentMove = liveEdit({ doc: d, actor: "muse", ops: [{ op: "move", id: "m-a", parent_id: "costs" }], newId: ids("x") });
    expect(agentMove.results[0]).toMatchObject({ route: "refused", code: "LOOSE" });
    const re = liveEdit({
      doc: d,
      actor: "owner",
      ops: [
        { op: "move", id: "m-a", parent_id: "costs" },
        { op: "move", id: "m-b", parent_id: "costs" },
      ],
      newId: ids("o2"),
    });
    expect(re.doc.loose.map((l) => l.nodeId)).toEqual(["m-c"]);
    expect(re.doc.nodes.find((n) => n.id === "m-a")).toMatchObject({ parentId: "costs", author: "muse" });
    expect(liveChangeSummary("map", re.change!)).toBe("You re-attached Muse's 2 under Costs.");
    const discard = liveEdit({ doc: re.doc, actor: "owner", ops: [{ op: "remove", id: "m-c" }], newId: ids("o3") });
    expect(discard.doc.loose).toEqual([]);
    expect(liveChangeSummary("map", discard.change!)).toBe("You discarded 1 loose.");
    // Mark seen never clears Loose.
    expect(liveMarkSeen(d).loose).toHaveLength(3);
  });

  it("re-attaching the only loose node to the top level is a version, even though its parentId stays null", () => {
    const start = liveCanonicalDoc({
      kind: "map",
      version: 4,
      nodes: [{ id: "m-a", parentId: null, order: 0, text: "Croquetas", author: "muse", createdV: 4 }],
      unseen: ["m-a"],
      loose: [{ nodeId: "m-a", reason: "parent_removed", version: 4 }],
    });
    const res = liveEdit({ doc: start, actor: "owner", ops: [{ op: "move", id: "m-a", parent_id: null }], newId: ids("o") });
    expect(res.change).not.toBeNull();
    expect(res.doc.version).toBe(5);
    expect(res.doc.loose).toEqual([]);
    expect(res.doc.nodes).toEqual(start.nodes);
    expect(liveChangeSummary("map", res.change!)).toBe("You re-attached Muse's 1 at the top level.");
    expect(liveApplyChange(res.doc, liveInvertChange(res.change!))).toEqual(start);
  });

  it("with wasEverInDoc, a parent id that never existed is refused instead of going to Loose", () => {
    const res = liveEdit({
      doc: tripMap(),
      actor: "muse",
      ops: [{ op: "add", temp_id: "a", parent_id: "made-up", text: "x" }],
      newId: ids("m"),
      wasEverInDoc: () => false,
    });
    expect(res.results[0]).toMatchObject({ route: "refused", code: "UNKNOWN_PARENT" });
  });
});

describe("live engine: per-op routing (owner decision O3)", () => {
  it("an edit of a reworded own node is routed to a proposal (property over base versions)", () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const r = rng(12000 + seed);
      const start = tripMap();
      const reword = liveEdit({ doc: start, actor: "owner", ops: [{ op: "edit", id: "tapas", text: "Tapas bars" }], newId: ids("o") });
      const rewordedAt = reword.doc.version;
      expect(reword.doc.nodes.find((n) => n.id === "tapas")).toMatchObject({ author: "muse", editedBy: "owner", editedV: rewordedAt });
      const base = int(r, 0, rewordedAt + 2);
      const res = liveEdit({ doc: reword.doc, actor: "muse", baseVersion: base, ops: [{ op: "edit", id: "tapas", text: "Tapas" }], newId: ids("m") });
      if (base < rewordedAt) {
        expect(res.results[0]).toMatchObject({ route: "proposal", code: "REWORDED" });
        expect(res.proposal?.ops).toEqual([{ op: "edit", id: "tapas", text: "Tapas" }]);
        expect(res.change).toBeNull();
      } else {
        expect(res.results[0]).toMatchObject({ route: "direct" });
        expect(res.doc.unseen).toContain("tapas");
      }
    }
  });

  it("map: an agent adds anywhere and changes its own nodes directly; anything else is one proposal", () => {
    const res = liveEdit({
      doc: tripMap(),
      actor: "muse",
      ops: [
        { op: "add", temp_id: "a", parent_id: "costs", text: "Flights" },
        { op: "add", temp_id: "b", parent_id: null, text: "Day trips" },
        { op: "edit", id: "tapas", text: "Tapas bars" },
        { op: "edit", id: "fish", text: "Grilled fish" },
        { op: "edit", id: "costs", text: "Money" },
        { op: "move", id: "tapas", parent_id: "costs" },
        { op: "remove", id: "food" },
        { op: "add", temp_id: "c", parent_id: "a", text: "Lisbon to Porto" },
      ],
      newId: ids("m"),
    });
    expect(res.results.map((x) => [x.route, x.code ?? null])).toEqual([
      ["direct", null],
      ["direct", null],
      ["direct", null],
      ["proposal", "NOT_OWNED"],
      ["proposal", "NOT_OWNED"],
      ["direct", null],
      ["proposal", "OTHERS_BELOW"],
      ["direct", null],
    ]);
    expect(res.proposal?.ops).toHaveLength(3);
    expect(res.doc.version).toBe(4);
    expect(res.doc.nodes.find((n) => n.id === "m-c")!.parentId).toBe("m-a");
  });

  it("board: cards in directly, any card moved directly; columns and others' cards are proposals", () => {
    const board = doc("board", [
      node("todo", null, "owner", { order: 0, text: "To do" }),
      node("doing", null, "owner", { order: 1, text: "Doing" }),
      node("k1", "todo", "duet", { text: "Tell the bank" }),
      node("k2", "todo", "muse", { order: 1, text: "Paint" }),
    ]);
    const res = liveEdit({
      doc: board,
      actor: "muse",
      ops: [
        { op: "add", temp_id: "a", parent_id: "doing", text: "Book movers" },
        { op: "move", id: "k1", parent_id: "doing" },
        { op: "edit", id: "k2", text: "Paint colours for the hall" },
        { op: "edit", id: "k1", text: "Call the bank" },
        { op: "remove", id: "k1" },
        { op: "add", temp_id: "col", parent_id: null, text: "Done" },
        { op: "add", temp_id: "under", parent_id: "col", text: "Card in new column" },
        { op: "edit", id: "doing", text: "In progress" },
        { op: "move", id: "doing", parent_id: null, after_id: null },
        { op: "add", temp_id: "bad", parent_id: "k2", text: "card under card" },
      ],
      newId: ids("m"),
    });
    expect(res.results.map((x) => [x.route, x.code ?? null])).toEqual([
      ["direct", null],
      ["direct", null],
      ["direct", null],
      ["proposal", "NOT_OWNED"],
      ["proposal", "NOT_OWNED"],
      ["proposal", "CONTAINER"],
      ["proposal", "PARENT_PROPOSED"],
      ["proposal", "CONTAINER"],
      ["proposal", "CONTAINER"],
      ["refused", "SHAPE"],
    ]);
    // A moved card rings in its own author's hue; the mover is in the summary.
    expect(res.doc.unseen.sort()).toEqual(["k1", "k2", "m-a"]);
    expect(liveChangeSummary("board", res.change!)).toBe("Muse moved 1 card, added 1 to Doing and reworded 1.");
  });

  it("list: rows in directly, own rows ticked and edited; others' rows are proposals", () => {
    const list = doc("list", [
      node("week", null, "owner", { text: "This week" }),
      node("r1", "week", "duet", { done: false, text: "Download the plan" }),
      node("r2", "week", "muse", { order: 1, done: false, text: "Pack" }),
    ]);
    const res = liveEdit({
      doc: list,
      actor: "muse",
      ops: [
        { op: "add", temp_id: "a", parent_id: "week", text: "Charge the camera" },
        { op: "edit", id: "r2", done: true },
        { op: "edit", id: "r1", done: true },
        { op: "remove", id: "r1" },
        { op: "edit", id: "week", text: "Next week" },
        { op: "edit", id: "week", done: true },
      ],
      newId: ids("m"),
    });
    expect(res.results.map((x) => [x.route, x.code ?? null])).toEqual([
      ["direct", null],
      ["direct", null],
      ["proposal", "NOT_OWNED"],
      ["proposal", "NOT_OWNED"],
      ["proposal", "CONTAINER"],
      ["refused", "SHAPE"],
    ]);
    expect(res.doc.nodes.find((n) => n.id === "m-a")).toMatchObject({ done: false, parentId: "week" });
    expect(liveChangeSummary("list", res.change!)).toBe("Muse added 1 under This week and ticked 1.");
  });

  it("a ledger (propose_only) takes everything as a proposal; the owner changes it directly", () => {
    let ledger = liveEmptyDoc("list");
    ledger = liveEdit({ doc: ledger, actor: "owner", ops: liveLedgerSeedOps(LEDGER_SECTION_TITLES), newId: ids("L") }).doc;
    expect(ledger.nodes.map((n) => n.text).sort()).toEqual([...LEDGER_SECTION_TITLES].sort());
    const res = liveEdit({
      doc: ledger,
      actor: "instinct",
      policy: "propose_only",
      ops: [{ op: "add", temp_id: "d", parent_id: "L-section-2", text: "The long dinner is Thursday at 8" }],
      newId: ids("i"),
    });
    expect(res.results[0]).toMatchObject({ route: "proposal", code: "PROPOSE_ONLY" });
    expect(res.change).toBeNull();
    const accepted = liveAcceptProposal({ doc: ledger, proposer: "instinct", ops: res.proposal!.ops, newId: ids("acc") });
    const row = accepted.doc.nodes.find((n) => n.id === "acc-d")!;
    expect(row).toMatchObject({ author: "instinct", parentId: "L-section-2", done: false });
    expect(row.via).toBeUndefined();
    expect(accepted.doc.unseen).toEqual([]);
    expect(accepted.change).toMatchObject({ author: "instinct", acceptedBy: "owner" });
    expect(liveChangeSummary("list", accepted.change!)).toBe("Instinct added 1 under Decisions, accepted by you.");
  });

  it("Host routes as an agent; the owner may change anything", () => {
    const host = liveEdit({ doc: tripMap(), actor: "host", ops: [{ op: "edit", id: "fish", text: "Cod" }], newId: ids("h") });
    expect(host.results[0]).toMatchObject({ route: "proposal", code: "NOT_OWNED" });
    const owner = liveEdit({
      doc: tripMap(),
      actor: "owner",
      ops: [
        { op: "edit", id: "fish", text: "Cod" },
        { op: "remove", id: "food" },
      ],
      newId: ids("o"),
    });
    expect(owner.results.every((x) => x.route === "direct")).toBe(true);
    expect(owner.proposal).toBeNull();
  });

  it("accepting a reword keeps the author's paper and credits the proposer", () => {
    const res = liveEdit({ doc: tripMap(), actor: "instinct", ops: [{ op: "edit", id: "fish", text: "Grilled sardines" }], newId: ids("i") });
    const acc = liveAcceptProposal({ doc: tripMap(), proposer: "instinct", ops: res.proposal!.ops, newId: ids("acc") });
    expect(acc.doc.nodes.find((n) => n.id === "fish")).toMatchObject({ author: "duet", editedBy: "instinct", text: "Grilled sardines" });
    expect(liveChangeSummary("map", acc.change!)).toBe("Instinct reworded 1, accepted by you.");
  });

  it("accepting some items refuses an add whose parent add was left out", () => {
    const res = liveEdit({
      doc: tripMap(),
      actor: "muse",
      policy: "propose_only",
      ops: [
        { op: "add", temp_id: "a", parent_id: "costs", text: "Flights" },
        { op: "add", temp_id: "b", parent_id: "a", text: "Lisbon" },
        { op: "add", temp_id: "c", parent_id: "costs", text: "Hotels" },
      ],
      newId: ids("m"),
    });
    const acc = liveAcceptProposal({ doc: tripMap(), proposer: "muse", ops: res.proposal!.ops, items: [1, 2], newId: ids("acc") });
    // Indexes are the proposal's item indexes, for `acceptedItems`.
    expect(acc.results.map((x) => [x.index, x.route, x.code ?? null])).toEqual([
      [1, "refused", "PARENT_REFUSED"],
      [2, "direct", null],
    ]);
  });

  it("a node added from a slip is the speaker's, placed by the owner (via: owner, not ringed)", () => {
    const res = liveEdit({
      doc: tripMap(),
      actor: "owner",
      ops: [{ op: "add", temp_id: "s", parent_id: "food", text: "Try the custard tarts", author: "dots" }],
      newId: ids("o"),
    });
    expect(res.doc.nodes.find((n) => n.id === "o-s")).toMatchObject({ author: "dots", via: "owner" });
    expect(res.doc.unseen).toEqual([]);
    expect(liveChangeSummary("map", res.change!)).toBe("You added 1 from Dots under Food.");
    // An agent cannot name an author.
    const agent = liveEdit({
      doc: tripMap(),
      actor: "muse",
      ops: [{ op: "add", temp_id: "s", parent_id: "food", text: "x", author: "dots" }],
      newId: ids("m"),
    });
    expect(agent.results[0]).toMatchObject({ route: "refused", code: "SHAPE" });
  });
});

describe("live engine: caps", () => {
  it("refuses a batch over 20 ops or 12 adds for agents, whole", () => {
    const many: LiveOp[] = Array.from({ length: 21 }, (_, i) => ({ op: "edit", id: "tapas", text: `v${i}` }));
    const r1 = liveEdit({ doc: tripMap(), actor: "muse", ops: many, newId: ids("m") });
    expect(r1.change).toBeNull();
    expect(new Set(r1.results.map((x) => x.code))).toEqual(new Set(["TOO_MANY_OPS"]));
    const adds: LiveOp[] = Array.from({ length: 13 }, (_, i) => ({ op: "add", temp_id: `a${i}`, parent_id: null, text: `n${i}` }));
    const r2 = liveEdit({ doc: tripMap(), actor: "muse", ops: adds, newId: ids("m") });
    expect(new Set(r2.results.map((x) => x.code))).toEqual(new Set(["TOO_MANY_ADDS"]));
    const owner = liveEdit({ doc: tripMap(), actor: "owner", ops: adds, newId: ids("o") });
    expect(owner.results.every((x) => x.route === "direct")).toBe(true);
    const ownerMany: LiveOp[] = Array.from({ length: 301 }, (_, i) => ({ op: "edit", id: "tapas", text: `v${i}` }));
    const r3 = liveEdit({ doc: tripMap(), actor: "owner", ops: ownerMany, newId: ids("o") });
    expect(r3.change).toBeNull();
    expect(new Set(r3.results.map((x) => x.code))).toEqual(new Set(["TOO_MANY_OPS"]));
  });

  it("enforces text length, plain text, depth, items and containers per kind", () => {
    for (const kind of KINDS) {
      const cap = LIVE_CAPS[kind].textChars;
      const base = kind === "map" ? tripMap() : kind === "board" ? doc("board", [node("c", null, "owner")]) : liveEmptyDoc("list");
      const parent = kind === "board" ? "c" : null;
      const ok = liveEdit({ doc: base, actor: "owner", ops: [{ op: "add", temp_id: "a", parent_id: parent, text: "y".repeat(cap) }], newId: ids("o") });
      expect(ok.results[0]!.route).toBe("direct");
      const long = liveEdit({ doc: base, actor: "owner", ops: [{ op: "add", temp_id: "a", parent_id: parent, text: "y".repeat(cap + 1) }], newId: ids("o") });
      expect(long.results[0]).toMatchObject({ route: "refused", code: "TEXT_TOO_LONG" });
      const bidi = liveEdit({ doc: base, actor: "owner", ops: [{ op: "add", temp_id: "a", parent_id: parent, text: "evil‮txt" }], newId: ids("o") });
      expect(bidi.results[0]).toMatchObject({ route: "refused", code: "INVALID_TEXT" });
      const blank = liveEdit({ doc: base, actor: "owner", ops: [{ op: "add", temp_id: "a", parent_id: parent, text: " \n " }], newId: ids("o") });
      expect(blank.results[0]).toMatchObject({ route: "refused", code: "INVALID_TEXT" });
    }
    // Map depth 6.
    let chain = liveEmptyDoc("map");
    const ops: LiveOp[] = Array.from({ length: 7 }, (_, i) => ({ op: "add", temp_id: `d${i}`, parent_id: i === 0 ? null : `d${i - 1}`, text: `d${i}` }));
    const deep = liveEdit({ doc: chain, actor: "owner", ops, newId: ids("o") });
    expect(deep.results.map((x) => x.code ?? "ok")).toEqual(["ok", "ok", "ok", "ok", "ok", "ok", "CAP_DEPTH"]);
    chain = deep.doc;
    // Moving a subtree so it would end deeper than 6 is refused.
    const branch = liveEdit({
      doc: chain,
      actor: "owner",
      ops: [
        { op: "add", temp_id: "x", parent_id: null, text: "x" },
        { op: "add", temp_id: "y", parent_id: "x", text: "y" },
        { op: "move", id: "x", parent_id: "o-d4" },
        { op: "move", id: "o-d0", parent_id: "o-d5" },
      ],
      newId: ids("p"),
    });
    expect(branch.results.map((x) => x.code ?? "ok")).toEqual(["ok", "ok", "CAP_DEPTH", "CYCLE"]);
  });

  it("caps items and containers at their limits (map 300, board 8 columns and 200 cards, list 300 rows)", () => {
    const fill = (kind: LiveDoc["kind"], nodes: LiveNode[]): LiveDoc => doc(kind, nodes, 1);
    const map = fill("map", Array.from({ length: 300 }, (_, i) => node(`n${i}`, null, "owner", { order: i })));
    const m = liveEdit({ doc: map, actor: "muse", ops: [{ op: "add", temp_id: "a", parent_id: "n0", text: "one more" }], newId: ids("m") });
    expect(m.results[0]).toMatchObject({ route: "refused", code: "CAP_ITEMS" });
    const cols = Array.from({ length: 8 }, (_, i) => node(`c${i}`, null, "owner", { order: i }));
    const board = fill("board", [...cols, ...Array.from({ length: 200 }, (_, i) => node(`k${i}`, `c${i % 8}`, "muse", { order: i }))]);
    const b1 = liveEdit({ doc: board, actor: "owner", ops: [{ op: "add", temp_id: "c", parent_id: null, text: "Ninth" }], newId: ids("o") });
    expect(b1.results[0]).toMatchObject({ route: "refused", code: "CAP_CONTAINERS" });
    const b2 = liveEdit({ doc: board, actor: "muse", ops: [{ op: "add", temp_id: "k", parent_id: "c0", text: "201st" }], newId: ids("m") });
    expect(b2.results[0]).toMatchObject({ route: "refused", code: "CAP_ITEMS" });
    const list = fill("list", Array.from({ length: 300 }, (_, i) => node(`r${i}`, null, "duet", { order: i, done: false })));
    const l = liveEdit({ doc: list, actor: "duet", ops: [{ op: "add", temp_id: "r", parent_id: null, text: "301st" }], newId: ids("d") });
    expect(l.results[0]).toMatchObject({ route: "refused", code: "CAP_ITEMS" });
    // Loose nodes count toward the cap.
    const almost = fill("map", Array.from({ length: 299 }, (_, i) => node(`n${i}`, null, "owner", { order: i })));
    const twoLoose = liveEdit({
      doc: almost,
      actor: "muse",
      ops: [
        { op: "add", temp_id: "a", parent_id: "gone", text: "a" },
        { op: "add", temp_id: "b", parent_id: "gone", text: "b" },
      ],
      newId: ids("m"),
    });
    expect(twoLoose.results.map((x) => x.code ?? "ok")).toEqual(["ok", "CAP_ITEMS"]);
  });

  it("random owner and agent batches never leave a doc outside its caps (property)", () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const r = rng(20000 + seed);
      const kind = KINDS[seed % 3]!;
      let d = liveCanonicalDoc(randomDoc(r, kind, kind === "board" ? 150 : 250));
      for (let step = 0; step < 15; step += 1) {
        const actor = pick(r, AUTHORS);
        const res = liveEdit({ doc: d, actor, ops: randomOps(r, d, actor, actor === "owner" ? 60 : 20), newId: ids(`c${seed}-${step}`) });
        expect(liveDocWithinCaps(res.doc)).toBe(true);
        d = res.doc;
      }
    }
  });
});
