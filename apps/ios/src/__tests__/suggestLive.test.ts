// Ownership: B10 UI review: the live suggestions backend sends exactly what the server reads. `proposals.resolve` gets the hash, the decision, the
// picks and `expectedVersion`; Undo is `artifacts.revert` with the document's room; the open list is `listForArtifact` with status "open" (content
// proposals only, expired ones out); the diff is the `getDocumentDiff` action; the ledger switch is `ledger.setEnabled`.
import { getFunctionName } from "convex/server";
import { createLiveSuggest } from "../data/suggest/live";

const client = { query: jest.fn(), mutation: jest.fn(), action: jest.fn(), watchQuery: jest.fn() };
const be = () => createLiveSuggest(client as never, "TOK", () => 1_000);
const callOf = (m: jest.Mock, i = 0) => [getFunctionName(m.mock.calls[i]![0]), m.mock.calls[i]![1]];

beforeEach(() => {
  for (const f of Object.values(client)) f.mockReset();
});

describe("the live suggestions backend", () => {
  it("resolve sends the hash, the decision, the picks and the version the owner was shown", async () => {
    client.mutation.mockResolvedValue({ status: "partly", version: 5, acceptedItems: [1], summary: "s", results: [] });
    await be().resolve({ proposalId: "p1", contentHash: "H", decision: "accept", items: [1], expectedVersion: 4 });
    expect(callOf(client.mutation)).toEqual(["proposals:resolve", { sessionToken: "TOK", proposalId: "p1", contentHash: "H", decision: "accept", items: [1], expectedVersion: 4 }]);
  });

  it("accept-all still carries the version; a reject carries neither picks nor version", async () => {
    client.mutation.mockResolvedValue({ status: "accepted", version: 5, acceptedItems: [], summary: null, results: [] });
    await be().resolve({ proposalId: "p1", contentHash: "H", decision: "accept", expectedVersion: 4 });
    await be().resolve({ proposalId: "p1", contentHash: "H", decision: "reject" });
    expect(callOf(client.mutation, 0)[1]).toEqual({ sessionToken: "TOK", proposalId: "p1", contentHash: "H", decision: "accept", expectedVersion: 4 });
    expect(callOf(client.mutation, 1)[1]).toEqual({ sessionToken: "TOK", proposalId: "p1", contentHash: "H", decision: "reject" });
  });

  it("Undo is artifacts.revert with the room and the document, a new version", async () => {
    client.mutation.mockResolvedValue({ artifactId: "a1", currentVersion: 6, revertedFromVersion: 5, restoredVersion: 4 });
    const r = await be().undo("r1", "a1");
    expect(callOf(client.mutation)).toEqual(["artifacts:revert", { sessionToken: "TOK", roomId: "r1", artifactId: "a1" }]);
    expect(r.currentVersion).toBe(6);
  });

  it("the diff is one getDocumentDiff action per proposal", async () => {
    client.action.mockResolvedValue(null);
    expect(await be().diff("p1")).toBeNull();
    expect(callOf(client.action)).toEqual(["proposals:getDocumentDiff", { sessionToken: "TOK", proposalId: "p1" }]);
  });

  it("the open list asks for open proposals only and keeps live content proposals, oldest first", () => {
    const rows = [
      { proposalId: "b", artifactId: "a1", author: "muse", kind: "content", status: "open", baseVersion: 3, contentHash: "h", note: null, createdAt: 20, expiresAt: 5_000 },
      { proposalId: "a", artifactId: "a1", author: "duet", kind: "content", status: "open", baseVersion: 3, contentHash: "h", note: null, createdAt: 10, expiresAt: 5_000 },
      { proposalId: "x", artifactId: "a1", author: "dots", kind: "content", status: "open", baseVersion: 3, contentHash: "h", note: null, createdAt: 5, expiresAt: 500 },
      { proposalId: "y", artifactId: "a1", author: "dots", kind: "ops", status: "open", baseVersion: 3, contentHash: "h", note: null, createdAt: 5, expiresAt: 5_000 },
    ];
    client.watchQuery.mockReturnValue({ localQueryResult: () => rows, onUpdate: () => () => undefined });
    let got: string[] = [];
    be().watchOpen("a1", (r) => (got = r.map((x) => x.id)))();
    expect(callOf(client.watchQuery)).toEqual(["proposals:listForArtifact", { sessionToken: "TOK", artifactId: "a1", status: "open" }]);
    expect(got).toEqual(["a", "b"]);
  });

  it("the ledger switch is ledger.setEnabled with the room", async () => {
    client.mutation.mockResolvedValue({ roomId: "r1", enabled: false, artifactId: null, version: null });
    const s = await be().setLedger("r1", false);
    expect(callOf(client.mutation)).toEqual(["ledger:setEnabled", { sessionToken: "TOK", roomId: "r1", enabled: false }]);
    expect(s).toEqual({ roomId: "r1", enabled: false, artifactId: null, version: null });
  });
});
