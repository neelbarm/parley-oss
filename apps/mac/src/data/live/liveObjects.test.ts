// Ownership: the Convex live port against a stub client — WHICH function each act calls and with exactly which arguments (review fix
// M-S6). The stub records `getFunctionName(ref)` and the args; every assertion is `toEqual`, so a swapped function or an extra key
// (which Convex would reject) fails here. Server answers are shaped as the validators in `convex/live.ts` return them.
import type { ConvexClient } from "convex/browser";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { describe, expect, it, vi } from "vitest";
import { LiveObjects, resolveArgs } from "./liveObjects";

type Call = { kind: "mutation" | "query" | "onUpdate"; fn: string; args: Record<string, unknown> };

function rig(answer: (fn: string) => unknown = () => null) {
  const calls: Call[] = [];
  const updates: Array<{ fn: string; on: (v: unknown) => void; err: (e: unknown) => void }> = [];
  const client = {
    mutation: async (ref: never, args: Record<string, unknown>) => {
      const fn = getFunctionName(ref);
      calls.push({ kind: "mutation", fn, args });
      return answer(fn);
    },
    query: async (ref: never, args: Record<string, unknown>) => {
      const fn = getFunctionName(ref);
      calls.push({ kind: "query", fn, args });
      return answer(fn);
    },
    onUpdate: (ref: never, args: Record<string, unknown>, on: (v: unknown) => void, err: (e: unknown) => void) => {
      const fn = getFunctionName(ref);
      calls.push({ kind: "onUpdate", fn, args });
      updates.push({ fn, on, err });
      return () => undefined;
    },
  } as unknown as ConvexClient;
  const onSessionInvalid = vi.fn();
  // The host adds the device session to every call, as `LiveBackend.args` does.
  const port = new LiveObjects({ client: () => client, args: (extra) => ({ sessionToken: "tok", ...(extra ?? {}) }), onSessionInvalid });
  return { port, calls, updates, onSessionInvalid, last: () => calls[calls.length - 1]! };
}

const batch = { artifactId: "a1", version: 4, changed: true, summary: "Added one", results: [{ index: 0, op: "add", route: "direct", id: "n9", tempId: "t1" }], idMap: [{ tempId: "t1", id: "n9" }], loose: [] };
const T = "tok";

describe("every act calls its own Convex function with exactly its arguments", () => {
  it("live.create: room, kind, title, ops, origin message and clientId; omitted keys stay omitted", async () => {
    const r = rig(() => batch);
    const ops = [{ op: "add", temp_id: "s1", parent_id: null, text: "Ramen", author: "muse" }] as never;
    const out = await r.port.create({ roomId: "room-1", kind: "map", title: "Kyoto", ops, originMessageId: "m1", clientId: "c1" });
    expect(r.last()).toEqual({ kind: "mutation", fn: "live:create", args: { sessionToken: T, roomId: "room-1", kind: "map", title: "Kyoto", ops, originMessageId: "m1", clientId: "c1" } });
    expect(out.idMap).toEqual({ t1: "n9" });
    await r.port.create({ kind: "board", title: "Flat", clientId: "c2" });
    expect(r.last().args).toEqual({ sessionToken: T, kind: "board", title: "Flat", clientId: "c2" });
  });

  it("live.edit: artifact, base version, ops and clientId", async () => {
    const r = rig(() => batch);
    const ops = [{ op: "edit", id: "n1", text: "Hello" }] as never;
    await r.port.edit({ artifactId: "a1", baseVersion: 3, ops, clientId: "c3" });
    expect(r.last()).toEqual({ kind: "mutation", fn: "live:edit", args: { sessionToken: T, artifactId: "a1", baseVersion: 3, ops, clientId: "c3" } });
  });

  it("live.markSeen: with node ids, and for all rings with none", async () => {
    const r = rig();
    await r.port.markSeen("a1", ["n1", "n2"]);
    expect(r.last()).toEqual({ kind: "mutation", fn: "live:markSeen", args: { sessionToken: T, artifactId: "a1", nodeIds: ["n1", "n2"] } });
    await r.port.markSeen("a1");
    expect(r.last()).toEqual({ kind: "mutation", fn: "live:markSeen", args: { sessionToken: T, artifactId: "a1" } });
  });

  it("playground.markOpened, live.restore, live.reattach, live.discardLoose", async () => {
    const r = rig((fn) => (fn === "live:restore" ? { artifactId: "a1", version: 6, restoredFrom: 3, summary: "Restored" } : batch));
    await r.port.markOpened("a1");
    expect(r.last()).toEqual({ kind: "mutation", fn: "playground:markOpened", args: { sessionToken: T, artifactId: "a1" } });
    const res = await r.port.restore({ artifactId: "a1", version: 3, clientId: "c4" });
    expect(r.last()).toEqual({ kind: "mutation", fn: "live:restore", args: { sessionToken: T, artifactId: "a1", version: 3, clientId: "c4" } });
    expect(res.restoredFrom).toBe(3);
    await r.port.reattach({ artifactId: "a1", nodeIds: ["n5"], parentId: null, clientId: "c5" });
    expect(r.last()).toEqual({ kind: "mutation", fn: "live:reattach", args: { sessionToken: T, artifactId: "a1", nodeIds: ["n5"], parentId: null, clientId: "c5" } });
    await r.port.discardLoose({ artifactId: "a1", nodeIds: ["n5"], clientId: "c6" });
    expect(r.last()).toEqual({ kind: "mutation", fn: "live:discardLoose", args: { sessionToken: T, artifactId: "a1", nodeIds: ["n5"], clientId: "c6" } });
    await r.port.discardLoose({ artifactId: "a1", clientId: "c7" });
    expect(r.last().args).toEqual({ sessionToken: T, artifactId: "a1", clientId: "c7" });
  });

  it("live.history is a query, with beforeVersion only when asked for", async () => {
    const r = rig(() => ({ changes: [], oldestScrubVersion: 1, isDone: true }));
    await r.port.history("a1");
    expect(r.last()).toEqual({ kind: "query", fn: "live:history", args: { sessionToken: T, artifactId: "a1" } });
    await r.port.history("a1", 7);
    expect(r.last().args).toEqual({ sessionToken: T, artifactId: "a1", beforeVersion: 7 });
  });

  it("proposals.resolve: all omits items, picks send the sorted indexes, a reject sends none", async () => {
    const r = rig(() => ({ status: "accepted", version: 5, acceptedItems: [0, 2], summary: "Added 2" }));
    await r.port.resolveProposal({ proposalId: "p1", contentHash: "h", decision: "accept" });
    expect(r.last()).toEqual({ kind: "mutation", fn: "proposals:resolve", args: { sessionToken: T, proposalId: "p1", contentHash: "h", decision: "accept" } });
    await r.port.resolveProposal({ proposalId: "p1", contentHash: "h", decision: "accept", items: [0, 2] });
    expect(r.last().args).toEqual({ sessionToken: T, proposalId: "p1", contentHash: "h", decision: "accept", items: [0, 2] });
    await r.port.resolveProposal({ proposalId: "p1", contentHash: "h", decision: "reject" });
    expect(r.last().args).toEqual({ sessionToken: T, proposalId: "p1", contentHash: "h", decision: "reject" });
    expect(resolveArgs({ proposalId: "p", contentHash: "h", decision: "accept", items: [] })).toEqual({ proposalId: "p", contentHash: "h", decision: "accept", items: [] });
  });

  it("requests.create and requests.cancel", async () => {
    const r = rig((fn) => (fn === "requests:create" ? { requestId: "r1", created: true, expiresAt: 99 } : null));
    const made = await r.port.createRequest({ artifactId: "a1", target: "muse", kind: "expand", nodeId: "n1" });
    expect(r.last()).toEqual({ kind: "mutation", fn: "requests:create", args: { sessionToken: T, artifactId: "a1", target: "muse", kind: "expand", nodeId: "n1" } });
    expect(made.requestId).toBe("r1");
    await r.port.cancelRequest("r1");
    expect(r.last()).toEqual({ kind: "mutation", fn: "requests:cancel", args: { sessionToken: T, requestId: "r1" } });
  });

  it("the switch: live.setKindsEnabled", async () => {
    const r = rig();
    await r.port.setEnabled(true);
    expect(r.last()).toEqual({ kind: "mutation", fn: "live:setKindsEnabled", args: { sessionToken: T, enabled: true } });
  });
});

describe("every subscription watches its own function", () => {
  it("kindsEnabled, get, requests.listForArtifact and playground.list (limit 50)", () => {
    const r = rig();
    r.port.watchEnabled(() => undefined);
    expect(r.last()).toEqual({ kind: "onUpdate", fn: "live:kindsEnabled", args: { sessionToken: T } });
    r.port.watchObject("a1", () => undefined);
    expect(r.last()).toEqual({ kind: "onUpdate", fn: "live:get", args: { sessionToken: T, artifactId: "a1" } });
    r.port.watchRequests("a1", () => undefined);
    expect(r.last()).toEqual({ kind: "onUpdate", fn: "requests:listForArtifact", args: { sessionToken: T, artifactId: "a1" } });
    r.port.watchShelf(() => undefined);
    expect(r.last()).toEqual({ kind: "onUpdate", fn: "playground:list", args: { sessionToken: T, limit: 50 } });
  });

  it("an UNAUTHORIZED answer ends the session; other errors do not", () => {
    const r = rig();
    r.port.watchEnabled(() => undefined);
    r.updates[0]!.err(new Error("boom"));
    expect(r.onSessionInvalid).not.toHaveBeenCalled();
    r.updates[0]!.err(new ConvexError({ code: "UNAUTHORIZED", message: "Device session is invalid or revoked" }));
    expect(r.onSessionInvalid).toHaveBeenCalledTimes(1);
  });
});

describe("what the server answers is read as the server shapes it", () => {
  it("a refusal inside a batch reaches the caller (changed false, the sentence and the code)", async () => {
    const refused = { ...batch, changed: false, summary: null, results: [{ index: 0, op: "edit", route: "refused", code: "GONE", reason: "that node was removed" }], idMap: [] };
    const r = rig(() => refused);
    const out = await r.port.edit({ artifactId: "a1", baseVersion: 3, ops: [] as never, clientId: "c" });
    expect(out.changed).toBe(false);
    expect(out.results[0]).toMatchObject({ route: "refused", code: "GONE", reason: "that node was removed" });
  });

  it("a rejected mutation becomes an Error with the server's sentence, the code kept in cause", async () => {
    const cause = new ConvexError({ code: "NOT_FOUND", message: "Origin message not found in this room" });
    const r = rig(() => {
      throw cause;
    });
    await expect(r.port.create({ kind: "map", title: "x", clientId: "c" })).rejects.toMatchObject({ message: expect.stringContaining("Origin message not found"), cause });
  });

  it("no client: the act says it cannot reach Parley and sends nothing", async () => {
    const port = new LiveObjects({ client: () => null, args: (e) => e ?? {}, onSessionInvalid: () => undefined });
    await expect(port.setEnabled(true)).rejects.toThrow("Can't reach Parley right now.");
  });

  it("a live.get answer of null is an object that is not there; a malformed one is ignored", () => {
    const r = rig();
    const seen: unknown[] = [];
    r.port.watchObject("a1", (d) => seen.push(d));
    r.updates[0]!.on(null);
    r.updates[0]!.on({ nonsense: true });
    expect(seen).toEqual([null]);
  });
});
