// Ownership: the demo port runs the real engine — fixtures carry rings, Loose, proposals and history; the owner's batches rebase and retry once.
import { describe, expect, it } from "vitest";
import { DemoObjects } from "./demoObjects";

function fresh() {
  const d = new DemoObjects();
  const seeds = d.seed(Date.now());
  return { d, seeds, byKind: (k: string) => seeds.find((s) => s.kind === k)! };
}

describe("DemoObjects fixtures", () => {
  it("seeds a map, a board and a list with history, rings, Loose, proposals and a waiting request", async () => {
    const { d, byKind } = fresh();
    const map = d.peek(byKind("map").id);
    expect(map.doc.version).toBeGreaterThanOrEqual(12);
    expect(map.doc.unseen.length).toBeGreaterThan(3);
    expect(map.doc.loose.length).toBe(2);
    expect(map.looseSentences[0]).toMatch(/Instinct added 2/);
    expect(map.proposals.map((p) => p.author).sort()).toEqual(["duet", "instinct"]);
    const board = d.peek(byKind("board").id);
    expect(board.doc.loose.length).toBe(1);
    expect(board.proposals).toHaveLength(1);
    const list = d.peek(byKind("list").id);
    expect(list.doc.unseen.length).toBeGreaterThanOrEqual(3);
    expect(list.proposals).toHaveLength(1);
    let rows: unknown[] = [];
    d.watchRequests(byKind("map").id, (r) => (rows = r));
    expect(rows).toHaveLength(1);
  });

  it("the owner's batch lands, a retried clientId answers with the first result, and the version moves once", async () => {
    const { d, byKind } = fresh();
    await d.setEnabled(true);
    const id = byKind("list").id;
    const head = d.peek(id).doc.version;
    const ops = [{ op: "add" as const, temp_id: "t1", parent_id: null, text: "Buy stamps" }];
    const a = await d.edit({ artifactId: id, baseVersion: head, ops, clientId: "c1" });
    const b = await d.edit({ artifactId: id, baseVersion: head, ops, clientId: "c1" });
    expect(a.version).toBe(head + 1);
    expect(b).toEqual(a);
    expect(d.peek(id).doc.version).toBe(head + 1);
    expect(Object.keys(a.idMap)).toEqual(["t1"]);
  });

  it("restore writes a new version whose content is the old one", async () => {
    const { d, byKind } = fresh();
    const id = byKind("map").id;
    const before = d.peek(id);
    const head = before.doc.version;
    const r = await d.restore({ artifactId: id, version: head - 3, clientId: "r1" });
    expect(r.version).toBe(head + 1);
    expect(r.restoredFrom).toBe(head - 3);
    const hist = await d.history(id);
    expect(hist.changes[0]!.version).toBe(head + 1);
    expect(hist.changes[0]!.summary).toBe(`You restored version ${head - 3}.`);
  });

  it("accepting picked items writes only those; a wrong hash is refused", async () => {
    const { d, byKind } = fresh();
    const id = byKind("map").id;
    const p = d.peek(id).proposals.find((x) => x.author === "instinct")!;
    await expect(d.resolveProposal({ proposalId: p.id, contentHash: "nope", decision: "accept" })).rejects.toThrow(/not the proposal you were shown/);
    const out = await d.resolveProposal({ proposalId: p.id, contentHash: p.contentHash, decision: "accept", items: [0] });
    expect(out.status).toBe("accepted");
    expect(d.peek(id).proposals.map((x) => x.author)).toEqual(["duet"]);
    await expect(d.resolveProposal({ proposalId: p.id, contentHash: p.contentHash, decision: "accept" })).rejects.toThrow(/already/);
  });

  it("kinds are refused while the switch is off", async () => {
    const { d } = fresh();
    await expect(d.create({ kind: "map", title: "x", clientId: "k" })).rejects.toThrow(/switched off/);
    await d.setEnabled(true);
    const r = await d.create({ kind: "map", title: "x", clientId: "k" });
    expect((await d.create({ kind: "map", title: "x", clientId: "k" })).artifactId).toBe(r.artifactId);
  });
});
