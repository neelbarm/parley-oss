// Ownership: the live port for maps, boards and lists — `convex/live.ts`, `proposals.ts`, `requests.ts` and `playground.ts` over the one
// ConvexClient. Reads are subscriptions parsed tolerantly; the owner's acts are mutations that carry the caller's `clientId` where the server
// takes one. Errors reach the screen only as the server's readable sentence. Thumbnails: the stored shape from `playground.list`
// (`artifacts.saveThumb` refuses live kinds, so there is no image to save).
import type { ConvexClient } from "convex/browser";
import type { LiveShape } from "@parley/core";
import { a, m, q, readableError, isSessionError } from "./convexApi";
import {
  batchResultSchema,
  enabledSchema,
  ledgerStateSchema,
  parseDocumentDiff,
  parseHistory,
  parseLiveObject,
  parseShapeNodes,
  proposalListRowSchema,
  proposalResultSchema,
  requestCreatedSchema,
  requestRowSchema,
  restoreResultSchema,
  shelfPageSchema,
  shelfRowSchema,
} from "../objects/schemas";
import type {
  DocumentDiff,
  LedgerState,
  LiveBatchResult,
  LiveCreateInput,
  LiveEditInput,
  LiveHistory,
  LiveKind,
  LiveObjectData,
  LiveProposalAnswer,
  LiveProposalResult,
  LiveRequestInput,
  LiveRequestRow,
  LiveRestoreResult,
  LiveShelfEntry,
  ObjectsPort,
  ProposalListRow,
} from "../objects/types";

const ref = {
  enabled: q("live:kindsEnabled"),
  setEnabled: m("live:setKindsEnabled"),
  get: q("live:get"),
  history: q("live:history"),
  create: m("live:create"),
  edit: m("live:edit"),
  markSeen: m("live:markSeen"),
  restore: m("live:restore"),
  reattach: m("live:reattach"),
  discardLoose: m("live:discardLoose"),
  resolve: m("proposals:resolve"),
  requestCreate: m("requests:create"),
  requestCancel: m("requests:cancel"),
  requestList: q("requests:listForArtifact"),
  shelf: q("playground:list"),
  markOpened: m("playground:markOpened"),
  proposalsFor: q("proposals:listForArtifact"),
  documentDiff: a("proposals:getDocumentDiff"),
  setLedger: m("ledger:setEnabled"),
} as const;

export type LiveObjectsHost = {
  client: () => ConvexClient | null;
  args: (extra?: Record<string, unknown>) => Record<string, unknown>;
  /** The session ended (an UNAUTHORIZED answer). */
  onSessionInvalid: () => void;
};

/**
 * What `proposals.resolve` is sent, built in one place: the id, the hash the owner was shown, the owner's decision and, for a per-item answer, the
 * picks. Omitted `items` means all; `[]` is a reject.
 */
export function resolveArgs(a: LiveProposalAnswer): Record<string, unknown> {
  return {
    proposalId: a.proposalId,
    contentHash: a.contentHash,
    decision: a.decision,
    ...(a.items !== undefined ? { items: a.items } : {}),
    ...(a.expectedVersion !== undefined ? { expectedVersion: a.expectedVersion } : {}),
  };
}

function toResult(raw: unknown): LiveBatchResult {
  const r = batchResultSchema.parse(raw);
  return {
    artifactId: r.artifactId,
    version: r.version,
    changed: r.changed,
    summary: r.summary,
    results: r.results,
    idMap: Object.fromEntries(r.idMap.map((e) => [e.tempId, e.id])),
    loose: r.loose,
  };
}

export class LiveObjects implements ObjectsPort {
  constructor(private readonly host: LiveObjectsHost) {}

  private watch(refx: (typeof ref)[keyof typeof ref], extra: Record<string, unknown>, on: (raw: unknown) => void): () => void {
    const client = this.host.client();
    if (!client || typeof client.onUpdate !== "function") return () => undefined;
    return client.onUpdate(
      refx as typeof ref.enabled,
      this.host.args(extra),
      on,
      (err) => {
        if (isSessionError(err)) this.host.onSessionInvalid();
      },
    );
  }

  private async mutate(refx: (typeof ref)[keyof typeof ref], extra: Record<string, unknown>): Promise<unknown> {
    const client = this.host.client();
    if (!client) throw new Error("Can't reach Parley right now.");
    try {
      return await client.mutation(refx as typeof ref.setEnabled, this.host.args(extra));
    } catch (err) {
      if (isSessionError(err)) this.host.onSessionInvalid();
      throw new Error(readableError(err), { cause: err });
    }
  }

  private async act(refx: (typeof ref)[keyof typeof ref], extra: Record<string, unknown>): Promise<unknown> {
    const client = this.host.client();
    if (!client) throw new Error("Can't reach Parley right now.");
    try {
      return await client.action(refx as unknown as Parameters<ConvexClient["action"]>[0], this.host.args(extra));
    } catch (err) {
      if (isSessionError(err)) this.host.onSessionInvalid();
      throw new Error(readableError(err), { cause: err });
    }
  }

  private async read(refx: (typeof ref)[keyof typeof ref], extra: Record<string, unknown>): Promise<unknown> {
    const client = this.host.client();
    if (!client) throw new Error("Can't reach Parley right now.");
    try {
      return await client.query(refx as typeof ref.enabled, this.host.args(extra));
    } catch (err) {
      if (isSessionError(err)) this.host.onSessionInvalid();
      throw new Error(readableError(err), { cause: err });
    }
  }

  watchEnabled(cb: (on: boolean) => void): () => void {
    return this.watch(ref.enabled, {}, (raw) => {
      const p = enabledSchema.safeParse(raw);
      if (p.success) cb(p.data.enabled);
    });
  }

  async setEnabled(on: boolean): Promise<void> {
    await this.mutate(ref.setEnabled, { enabled: on });
  }

  watchObject(artifactId: string, cb: (data: LiveObjectData | null) => void): () => void {
    return this.watch(ref.get, { artifactId }, (raw) => {
      if (raw === null) return cb(null);
      const parsed = parseLiveObject(raw);
      if (parsed) cb(parsed);
    });
  }

  watchRequests(artifactId: string, cb: (rows: LiveRequestRow[]) => void): () => void {
    return this.watch(ref.requestList, { artifactId }, (raw) => {
      if (!Array.isArray(raw)) return;
      cb(
        raw.flatMap((r) => {
          const p = requestRowSchema.safeParse(r);
          return p.success ? [p.data as LiveRequestRow] : [];
        }),
      );
    });
  }

  watchShelf(cb: (entries: LiveShelfEntry[]) => void): () => void {
    return this.watch(ref.shelf, { limit: 50 }, (raw) => {
      const page = shelfPageSchema.safeParse(raw);
      if (!page.success) return;
      const out: LiveShelfEntry[] = [];
      for (const row of [...page.data.table, ...page.data.page]) {
        const p = shelfRowSchema.safeParse(row);
        if (!p.success) continue;
        const k = p.data.kind;
        if (k !== "map" && k !== "board" && k !== "list") {
          // Any other kind matters here only while someone's suggestions wait on it (B10); it has no shape to draw.
          if (p.data.openProposals > 0) {
            out.push({
              id: p.data.id,
              kind: "document",
              shape: null,
              changedSinceSeen: false,
              openProposals: p.data.openProposals,
              lastChangeSummary: null,
              lastChangeBy: null,
              lastChangeAt: null,
              ownerSeenAt: null,
            });
          }
          continue;
        }
        const live = p.data.thumb.live;
        const shape: LiveShape | null = live
          ? { version: live.version, items: live.items, containers: live.containers, loose: live.loose, unseen: live.unseen, nodes: parseShapeNodes(live.nodes) }
          : null;
        out.push({
          id: p.data.id,
          kind: k as LiveKind,
          shape,
          changedSinceSeen: p.data.changedSinceSeen,
          openProposals: p.data.openProposals,
          lastChangeSummary: p.data.lastChangeSummary,
          lastChangeBy: p.data.lastChangeBy,
          lastChangeAt: p.data.lastChangeAt,
          ownerSeenAt: p.data.ownerSeenAt,
          ...(p.data.changesSinceSeen > 0 ? { changesSinceSeen: p.data.changesSinceSeen } : {}),
        });
      }
      cb(out);
    });
  }

  async create(input: LiveCreateInput): Promise<LiveBatchResult> {
    const { roomId, ops, originMessageId, ...rest } = input;
    return toResult(
      await this.mutate(ref.create, {
        ...rest,
        ...(roomId !== undefined ? { roomId } : {}),
        ...(ops !== undefined ? { ops } : {}),
        ...(originMessageId !== undefined ? { originMessageId } : {}),
      }),
    );
  }

  async edit(input: LiveEditInput): Promise<LiveBatchResult> {
    return toResult(await this.mutate(ref.edit, { artifactId: input.artifactId, baseVersion: input.baseVersion, ops: input.ops, clientId: input.clientId }));
  }

  async markSeen(artifactId: string, nodeIds?: string[]): Promise<void> {
    await this.mutate(ref.markSeen, { artifactId, ...(nodeIds !== undefined ? { nodeIds } : {}) });
  }

  async markOpened(artifactId: string): Promise<void> {
    await this.mutate(ref.markOpened, { artifactId });
  }

  async restore(input: { artifactId: string; version: number; clientId: string }): Promise<LiveRestoreResult> {
    return restoreResultSchema.parse(await this.mutate(ref.restore, input));
  }

  async reattach(input: { artifactId: string; nodeIds: string[]; parentId: string | null; clientId: string }): Promise<LiveBatchResult> {
    return toResult(await this.mutate(ref.reattach, input));
  }

  async discardLoose(input: { artifactId: string; nodeIds?: string[]; clientId: string }): Promise<LiveBatchResult> {
    return toResult(await this.mutate(ref.discardLoose, input));
  }

  async history(artifactId: string, beforeVersion?: number): Promise<LiveHistory> {
    return parseHistory(await this.read(ref.history, { artifactId, ...(beforeVersion !== undefined ? { beforeVersion } : {}) }));
  }

  async resolveProposal(answer: LiveProposalAnswer): Promise<LiveProposalResult> {
    return proposalResultSchema.parse(await this.mutate(ref.resolve, resolveArgs(answer))) as LiveProposalResult;
  }

  async createRequest(input: LiveRequestInput): Promise<{ requestId: string; created: boolean; expiresAt: number }> {
    return requestCreatedSchema.parse(await this.mutate(ref.requestCreate, { ...input }));
  }

  async cancelRequest(requestId: string): Promise<void> {
    await this.mutate(ref.requestCancel, { requestId });
  }

  watchProposals(artifactId: string, status: "open" | "withdrawn", cb: (rows: ProposalListRow[]) => void): () => void {
    return this.watch(ref.proposalsFor, { artifactId, status }, (raw) => {
      if (!Array.isArray(raw)) return;
      cb(
        raw.flatMap((r) => {
          const p = proposalListRowSchema.safeParse(r);
          return p.success ? [p.data as ProposalListRow] : [];
        }),
      );
    });
  }

  async documentDiff(proposalId: string): Promise<DocumentDiff | null> {
    return parseDocumentDiff(await this.act(ref.documentDiff, { proposalId }));
  }

  async setLedger(roomId: string, enabled: boolean): Promise<LedgerState> {
    return ledgerStateSchema.parse(await this.mutate(ref.setLedger, { roomId, enabled })) as LedgerState;
  }
}
