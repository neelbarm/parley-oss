// Ownership: B10 on the Convex live port — WHICH function each new call uses and with exactly which arguments, and how the server's
// shapes are read: `proposals.listForArtifact`, the `getDocumentDiff` action, `proposals.resolve` with `expectedVersion`, and
// `ledger.setEnabled`. Server answers are shaped as the validators in `convex/proposals.ts` and `convex/ledger.ts` return them.
import type { ConvexClient } from "convex/browser";
import { getFunctionName } from "convex/server";
import { describe, expect, it, vi } from "vitest";
import { LiveObjects, resolveArgs } from "./liveObjects";

type Call = { kind: "mutation" | "query" | "action" | "onUpdate"; fn: string; args: Record<string, unknown> };

function rig(answer: (fn: string) => unknown = () => null) {
  const calls: Call[] = [];
  const updates: Array<{ fn: string; on: (v: unknown) => void }> = [];
  const mk = (kind: Call["kind"]) => async (ref: never, args: Record<string, unknown>) => {
    const fn = getFunctionName(ref);
    calls.push({ kind, fn, args });
    return answer(fn);
  };
  const client = {
    mutation: mk("mutation"),
    query: mk("query"),
    action: mk("action"),
    onUpdate: (ref: never, args: Record<string, unknown>, on: (v: unknown) => void) => {
      const fn = getFunctionName(ref);
      calls.push({ kind: "onUpdate", fn, args });
      updates.push({ fn, on });
      return () => undefined;
    },
  } as unknown as ConvexClient;
  const port = new LiveObjects({ client: () => client, args: (extra) => ({ sessionToken: "tok", ...(extra ?? {}) }), onSessionInvalid: vi.fn() });
  return { port, calls, updates, last: () => calls[calls.length - 1]! };
}

const diff = {
  proposalId: "p1",
  artifactId: "a1",
  kind: "markdown",
  author: "muse",
  status: "open",
  baseVersion: 3,
  currentVersion: 4,
  contentHash: "h-1",
  note: "Tightened the plan",
  createdAt: 1,
  expiresAt: 2,
  baseAvailable: true,
  rebased: true,
  coarse: false,
  items: [{ index: 0, op: "replace", unitKind: "paragraph", currentIndex: 1, proposedIndex: 1, before: "b", after: "a", beforeText: "Old", afterText: "New", base: "Old", conflict: false, conflictReason: null }],
  conflicts: [],
};

describe("B10 calls", () => {
  it("proposals.resolve sends expectedVersion with picks, and omits it when not given", () => {
    expect(resolveArgs({ proposalId: "p1", contentHash: "h", decision: "accept", items: [2], expectedVersion: 4 })).toEqual({ proposalId: "p1", contentHash: "h", decision: "accept", items: [2], expectedVersion: 4 });
    expect(resolveArgs({ proposalId: "p1", contentHash: "h", decision: "accept" })).toEqual({ proposalId: "p1", contentHash: "h", decision: "accept" });
  });

  it("proposals.getDocumentDiff is an action, and its items are read as the server shapes them", async () => {
    const r = rig(() => diff);
    const out = await r.port.documentDiff("p1");
    expect(r.last()).toEqual({ kind: "action", fn: "proposals:getDocumentDiff", args: { sessionToken: "tok", proposalId: "p1" } });
    expect(out).toMatchObject({ proposalId: "p1", currentVersion: 4, contentHash: "h-1", rebased: true, coarse: false });
    expect(out!.items).toEqual([{ index: 0, op: "replace", unitKind: "paragraph", beforeText: "Old", afterText: "New", conflict: false, conflictReason: null }]);
  });

  it("a null diff (blob gone, or not a document proposal) is null; a malformed one is an error, never a smaller diff", async () => {
    expect(await rig(() => null).port.documentDiff("p1")).toBeNull();
    // Accept all sends no picks, so the server applies every item: one the screen could not read would be written unseen.
    await expect(rig(() => ({ nonsense: true })).port.documentDiff("p1")).rejects.toThrow();
    await expect(rig(() => ({ ...diff, items: [...diff.items, { index: 1, op: "rewrite" }] })).port.documentDiff("p1")).rejects.toThrow();
  });

  it("proposals.listForArtifact is watched with its status, and rows are read tolerantly", () => {
    const r = rig();
    const got: unknown[] = [];
    r.port.watchProposals("a1", "open", (rows) => got.push(rows));
    expect(r.last()).toEqual({ kind: "onUpdate", fn: "proposals:listForArtifact", args: { sessionToken: "tok", artifactId: "a1", status: "open" } });
    r.updates[0]!.on([
      { proposalId: "p1", artifactId: "a1", author: "muse", baseVersion: 3, kind: "content", contentHash: "h", note: null, status: "open", acceptedItems: null, createdAt: 1, resolvedAt: null, expiresAt: 9 },
      { junk: 1 },
    ]);
    expect(got).toHaveLength(1);
    expect((got[0] as Array<{ proposalId: string }>).map((x) => x.proposalId)).toEqual(["p1"]);
  });

  it("ledger.setEnabled: room and flag, and the state it answers", async () => {
    const r = rig(() => ({ roomId: "room-1", enabled: true, artifactId: "l1", version: 1 }));
    const out = await r.port.setLedger("room-1", true);
    expect(r.last()).toEqual({ kind: "mutation", fn: "ledger:setEnabled", args: { sessionToken: "tok", roomId: "room-1", enabled: true } });
    expect(out).toEqual({ roomId: "room-1", enabled: true, artifactId: "l1", version: 1 });
  });
});
