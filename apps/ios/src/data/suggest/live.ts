// Ownership: Suggested edits and the ledger over the shared Convex client: `proposals.listForArtifact` (open ones, a subscription only while a
// document is open), `proposals.getDocumentDiff` (an action), `proposals.resolve` with `expectedVersion`, `artifacts.revert` for Undo, and
// `ledger.get` / `ledger.setEnabled`. A refusal is rethrown as the server's own sentence plus its code, never with `cause`.
import type { ConvexReactClient } from "convex/react";
import { api } from "../convexApi";
import { liveError } from "../live/live";
import type { DocDiff, DocProposalRow, DocResolve, LedgerState, SuggestBackend, Unsub } from "./types";

type Client = Pick<ConvexReactClient, "query" | "mutation" | "action" | "watchQuery">;

async function guard<T>(p: () => Promise<T>): Promise<T> {
  try {
    return await p();
  } catch (err) {
    throw liveError(err);
  }
}

const ledgerOf = (s: { roomId: unknown; enabled: boolean; artifactId: unknown; version: number | null }): LedgerState => ({ roomId: String(s.roomId), enabled: s.enabled, artifactId: s.artifactId === null ? null : String(s.artifactId), version: s.version });

export function createLiveSuggest(client: Client, sessionToken: string, now: () => number = Date.now): SuggestBackend {
  const watch = <R>(query: unknown, args: unknown, cb: (v: R) => void): Unsub => {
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
  return {
    mode: "live",
    markOpened: async (artifactId) => {
      try {
        await client.mutation(api.playground.markOpened, { sessionToken, artifactId: artifactId as never });
      } catch {
        // Seen-ness is a courtesy: a failed stamp never blocks reading.
      }
    },
    watchOpen: (artifactId, cb) =>
      watch<Array<Record<string, unknown>>>(api.proposals.listForArtifact, { sessionToken, artifactId: artifactId as never, status: "open" }, (rows) =>
        cb(
          rows
            .filter((p) => p.kind === "content" && p.status === "open" && (p.expiresAt as number) > now())
            .map((p): DocProposalRow => ({ id: String(p.proposalId), artifactId: String(p.artifactId), author: p.author as DocProposalRow["author"], baseVersion: p.baseVersion as number, contentHash: p.contentHash as string, note: (p.note as string | null) ?? null, createdAt: p.createdAt as number, expiresAt: p.expiresAt as number }))
            .sort((a, b) => a.createdAt - b.createdAt),
        ),
      ),
    diff: (proposalId) =>
      guard(async () => {
        const d = await client.action(api.proposals.getDocumentDiff, { sessionToken, proposalId: proposalId as never });
        return d === null ? null : ({ ...d, proposalId: String(d.proposalId), artifactId: String(d.artifactId) } as DocDiff);
      }),
    resolve: ({ proposalId, contentHash, decision, items, expectedVersion }) =>
      guard(async () => (await client.mutation(api.proposals.resolve, { sessionToken, proposalId: proposalId as never, contentHash, decision, ...(items ? { items } : {}), ...(expectedVersion !== undefined ? { expectedVersion } : {}) })) as DocResolve),
    undo: (roomId, artifactId) => guard(async () => ({ ...(await client.mutation(api.artifacts.revert, { sessionToken, roomId: roomId as never, artifactId: artifactId as never })) })),
    watchLedger: (roomId, cb) => watch<ReturnType<typeof ledgerOf> | null>(api.ledger.get, { sessionToken, roomId: roomId as never }, (s) => cb(s ? ledgerOf(s) : null)),
    setLedger: (roomId, enabled) => guard(async () => ledgerOf(await client.mutation(api.ledger.setEnabled, { sessionToken, roomId: roomId as never, enabled }))),
  };
}
