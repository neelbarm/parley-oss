// Ownership: Live objects over the shared Convex client: the owner's `live.*`, `proposals.resolve`, `requests.*`, `playground.markOpened`
// and `messages.send` (Ask about it). Reads are subscriptions (`onUpdate`), so a batch an agent lands reaches an open object at once.
// Every call carries the session only. A refusal is rethrown as the server's own sentence plus its code, never with `cause`: a transport
// error can quote what was sent.
import type { ConvexReactClient } from "convex/react";
import type { LiveOwnerOp } from "@parley/core";
import { api } from "../convexApi";
import { LiveError, type LiveBackend, type LiveBatch, type LiveObjectView, type LiveRequestRow, type Unsub } from "./types";

type Client = Pick<ConvexReactClient, "query" | "mutation" | "watchQuery">;

function readData(err: unknown): { message: string | null; code: string | null } {
  if (err && typeof err === "object" && "data" in err) {
    const data = (err as { data?: unknown }).data;
    if (data && typeof data === "object") {
      const d = data as { message?: unknown; code?: unknown };
      return { message: typeof d.message === "string" ? d.message : null, code: typeof d.code === "string" ? d.code : null };
    }
  }
  return { message: null, code: null };
}

export const LIVE_FALLBACK = "That did not work. Check the connection and try again.";

export function liveError(err: unknown): LiveError {
  const { message, code } = readData(err);
  return new LiveError(message ?? LIVE_FALLBACK, code);
}

async function guard<T>(p: () => Promise<T>): Promise<T> {
  try {
    return await p();
  } catch (err) {
    throw liveError(err);
  }
}

/** `live.get`'s doc has no kind of its own; the artifact has. */
export function viewFromServer(v: Record<string, unknown>): LiveObjectView {
  const x = v as unknown as Omit<LiveObjectView, "doc"> & { doc: Omit<LiveObjectView["doc"], "kind"> };
  const artifact = { ...x.artifact, id: String(x.artifact.id), roomId: String(x.artifact.roomId) };
  return { ...x, artifact, doc: { ...x.doc, kind: artifact.kind } as LiveObjectView["doc"], proposals: x.proposals.map((p) => ({ ...p, id: String(p.id) })) };
}

function batchOf(r: LiveBatch): LiveBatch {
  return { ...r, artifactId: String(r.artifactId) };
}

export function createLiveObjects(client: Client, sessionToken: string): LiveBackend {
  const live = <A, R>(query: unknown, args: A, cb: (v: R) => void): Unsub => {
    // The generated reference types are per query; the call sites below are checked by the return mapping.
    const w = client.watchQuery(query as never, args as never);
    const push = () => {
      try {
        const v = w.localQueryResult() as unknown;
        if (v !== undefined) cb(v as R);
      } catch {
        // A failed read leaves the last value on screen; the error boundary owns auth failures.
      }
    };
    const unsub = w.onUpdate(push);
    push();
    return () => unsub();
  };
  const aid = (id: string) => id as never;

  return {
    mode: "live",
    watchEnabled: (cb) => live<object, { enabled: boolean }>(api.live.kindsEnabled, { sessionToken }, (v) => cb(v.enabled)),
    setEnabled: (on) => guard(async () => (await client.mutation(api.live.setKindsEnabled, { sessionToken, enabled: on })).enabled),
    watchObject: (id, cb) => live<object, Record<string, unknown> | null>(api.live.get, { sessionToken, artifactId: aid(id) }, (v) => cb(v ? viewFromServer(v) : null)),
    watchRequests: (id, cb) =>
      live<object, LiveRequestRow[]>(api.requests.listForArtifact, { sessionToken, artifactId: aid(id) }, (rows) => cb(rows.map((r) => ({ ...r, requestId: String(r.requestId) })))),
    create: (i) =>
      guard(async () =>
        batchOf(
          (await client.mutation(api.live.create, {
            sessionToken,
            clientId: i.clientId,
            kind: i.kind,
            title: i.title,
            ...(i.roomId ? { roomId: i.roomId as never } : {}),
            ...(i.ops ? { ops: i.ops as never } : {}),
            ...(i.originMessageId ? { originMessageId: i.originMessageId as never } : {}),
          })) as LiveBatch,
        ),
      ),
    edit: (id, baseVersion, ops: LiveOwnerOp[], clientId) =>
      guard(async () => batchOf((await client.mutation(api.live.edit, { sessionToken, artifactId: aid(id), baseVersion, ops: ops as never, clientId })) as LiveBatch)),
    markOpened: async (id) => {
      // Best effort: a failed stamp only leaves the object on the table a little longer.
      await client.mutation(api.playground.markOpened, { sessionToken, artifactId: aid(id) }).catch(() => undefined);
    },
    markSeen: (id, nodeIds) => guard(async () => void (await client.mutation(api.live.markSeen, { sessionToken, artifactId: aid(id), ...(nodeIds ? { nodeIds } : {}) }))),
    reattach: (id, nodeIds, parentId, clientId) => guard(async () => batchOf((await client.mutation(api.live.reattach, { sessionToken, artifactId: aid(id), nodeIds, parentId, clientId })) as LiveBatch)),
    discardLoose: (id, nodeIds, clientId) => guard(async () => batchOf((await client.mutation(api.live.discardLoose, { sessionToken, artifactId: aid(id), ...(nodeIds ? { nodeIds } : {}), clientId })) as LiveBatch)),
    restore: (id, version, clientId) => guard(async () => ({ ...(await client.mutation(api.live.restore, { sessionToken, artifactId: aid(id), version, clientId })), artifactId: id })),
    history: (id, beforeVersion) => guard(async () => (await client.query(api.live.history, { sessionToken, artifactId: aid(id), ...(beforeVersion !== undefined ? { beforeVersion } : {}) })) as never),
    resolveProposal: (proposalId, contentHash, decision, items) =>
      guard(async () => (await client.mutation(api.proposals.resolve, { sessionToken, proposalId: proposalId as never, contentHash, decision, ...(items ? { items } : {}) })) as never),
    createRequest: ({ artifactId, target, kind, nodeId }) =>
      guard(async () => {
        const r = await client.mutation(api.requests.create, { sessionToken, artifactId: aid(artifactId), target: target as never, kind, ...(nodeId ? { nodeId } : {}) });
        return { requestId: String(r.requestId), created: r.created, expiresAt: r.expiresAt };
      }),
    cancelRequest: (requestId) => guard(async () => void (await client.mutation(api.requests.cancel, { sessionToken, requestId: requestId as never }))),
    askAbout: ({ roomId, artifactId, nodeId, text, clientId }) =>
      guard(
        async () =>
          void (await client.mutation(api.messages.send, {
            sessionToken,
            roomId: roomId as never,
            text,
            clientId,
            via: "app",
            aboutArtifactId: aid(artifactId),
            ...(nodeId ? { aboutNodeId: nodeId } : {}),
          })),
      ),
  };
}
