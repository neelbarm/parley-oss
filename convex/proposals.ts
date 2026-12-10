/**
 * Ownership: Owner resolution of proposals (`convex/proposals.ts`).
 * B8 resolves `ops` proposals on maps, boards and lists; B9 stores them from
 * agent batches; B10 adds `content` proposals on documents, owner diff/list views, and 7-day
 * blob cleanup after resolution.
 *
 * What the owner saw is what is applied: the stored proposal is immutable, `contentHash` must match it,
 * and the server applies the stored ops or content itself. Per-item picks are held on the owner's device;
 * one call carries them and writes one version credited to the proposer ("…, accepted by you").
 */

import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { z } from "zod";
import {
  ARTIFACT_MIME_BY_KIND,
  MAX_ARTIFACT_VERSIONS_KEPT,
  PARTICIPANT_DEFAULTS,
  composeDocument,
  diffDocument,
  liveAcceptProposal,
  liveAgentOpSchema,
  liveNodeId,
  validateArtifactContent,
  type InlineArtifactKind,
} from "@parley/core";
import { AGENT_TEXT_KINDS, agentExcerptOf, deleteAgentExcerpt, writeAgentExcerpt } from "./agentExcerpts";
import { commitLiveChange, isSwitchedOffLedger, liveRowToDoc, loadLiveTarget, touchLiveObject } from "./liveModel";
import { liveOpResultValidator } from "./live";
import { ownerAction, ownerMutation, ownerQuery } from "./ownerGuard";
import { documentVersionPatch, ledeField } from "./playgroundModel";
import { agentHandleValidator, allArtifactKindValidator, proposalKindValidator, proposalStatusValidator } from "./schema";
import { checkAccountStorageHeadroom, deleteStorageIfUnreferenced, recordRoomStorageDelta } from "./storageAccounting";
import { constantTimeEqual, hasControlOrBidiChars, sha256Hex } from "./validation";

const storedOpsSchema = z.array(liveAgentOpSchema).min(1).max(20);

/** Open proposals expire after 14 days. */
export const PROPOSAL_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/** Resolved proposal blobs stay 7 days after resolution before cron cleanup. */
export const PROPOSAL_BLOB_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** Open-item caps: one open proposal per agent per artifact, five per agent. */
export const PROPOSAL_LIMITS = { openPerArtifact: 1, openPerAgent: 5 } as const;

/** Keeps `artifacts.openProposalCount` (B9 review S4): +1 when a proposal opens, -1 when one closes. */
export async function bumpOpenProposalCount(ctx: MutationCtx, artifactId: Id<"artifacts">, delta: 1 | -1): Promise<void> {
  const art = await ctx.db.get("artifacts", artifactId);
  if (!art) return;
  await ctx.db.patch("artifacts", artifactId, { openProposalCount: Math.max(0, (art.openProposalCount ?? 0) + delta) });
}

/** The hash a proposal is stored and resolved with: SHA-256 of its exact stored ops JSON. */
export async function proposalOpsHash(opsJson: string): Promise<string> {
  return await sha256Hex(opsJson);
}

/** SHA-256 of a stored content proposal's exact canonical text. */
export async function proposalContentHash(content: string): Promise<string> {
  return await sha256Hex(content);
}

async function readVersionText(ctx: MutationCtx, ver: Doc<"artifactVersions"> | null): Promise<string | null> {
  if (!ver) return null;
  if (ver.content !== undefined) return ver.content;
  if (!ver.storageId) return null;
  const blob = await ctx.storage.get(ver.storageId);
  return blob ? await blob.text() : null;
}

async function evictExcessArtifactVersions(ctx: MutationCtx, artifactId: Id<"artifacts">, roomId: Id<"rooms">): Promise<void> {
  const allVersions = await ctx.db
    .query("artifactVersions")
    .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", artifactId))
    .order("asc")
    .take(MAX_ARTIFACT_VERSIONS_KEPT + 10);

  if (allVersions.length <= MAX_ARTIFACT_VERSIONS_KEPT) return;
  const toEvict = allVersions.slice(0, allVersions.length - MAX_ARTIFACT_VERSIONS_KEPT);
  for (const oldVer of toEvict) {
    await ctx.db.delete("artifactVersions", oldVer._id);
    await deleteAgentExcerpt(ctx, oldVer._id);
    if (oldVer.storageId) {
      await deleteStorageIfUnreferenced(ctx, oldVer.storageId, roomId);
    }
    if (oldVer.thumbStorageId) {
      await deleteStorageIfUnreferenced(ctx, oldVer.thumbStorageId, roomId);
    }
  }
}

async function resolveContentProposal(
  ctx: MutationCtx,
  p: Doc<"proposals">,
  reject: boolean,
  items: readonly number[] | undefined,
  now: number,
  expectedVersion: number | undefined,
) {
  const art = await ctx.db.get("artifacts", p.artifactId);
  if (!art) throw new ConvexError({ code: "NOT_FOUND", message: "Artifact not found" });
  const room = await ctx.db.get("rooms", art.roomId);
  if (!room) throw new ConvexError({ code: "NOT_FOUND", message: "Room not found" });
  if (!AGENT_TEXT_KINDS.has(art.kind)) {
    throw new ConvexError({ code: "NOT_SUPPORTED", message: "This artifact kind does not support content proposals." });
  }
  if (!reject && room.archivedAt !== undefined) {
    throw new ConvexError({ code: "ROOM_ARCHIVED", message: "This room is archived and read-only." });
  }
  // B10 review: picks are positions in a diff against the head the owner saw, so a pick needs that version.
  // Accept-all and reject carry no positions and need none.
  if (!reject && items !== undefined && expectedVersion === undefined) {
    throw new ConvexError({
      code: "VALIDATION_ERROR",
      message: "Picking items on a document needs expectedVersion: the currentVersion the diff showed.",
    });
  }
  if (!reject && expectedVersion !== undefined && expectedVersion !== art.currentVersion) {
    throw new ConvexError({
      code: "VERSION_CHANGED",
      message: `This document changed since you looked (you saw version ${expectedVersion}, it is now ${art.currentVersion}). Reload the suggestion and pick again.`,
    });
  }

  if (reject) {
    await ctx.db.patch("proposals", p._id, { status: "rejected", resolvedAt: now });
    await bumpOpenProposalCount(ctx, p.artifactId, -1);
    await ctx.db.patch("artifacts", art._id, { lastOwnerTouchAt: now });
    return { status: "rejected" as const, version: null, acceptedItems: [], summary: null, results: [] };
  }

  if (!p.contentStorageId) {
    throw new ConvexError({ code: "NOT_FOUND", message: "Proposal content blob is no longer available." });
  }
  const proposedBlob = await ctx.storage.get(p.contentStorageId);
  if (!proposedBlob) {
    await ctx.db.patch("proposals", p._id, { status: "stale", resolvedAt: now, acceptedItems: [] });
    await bumpOpenProposalCount(ctx, p.artifactId, -1);
    await ctx.db.patch("artifacts", art._id, { lastOwnerTouchAt: now });
    return { status: "stale" as const, version: null, acceptedItems: [], summary: null, results: [] };
  }
  const proposedRaw = await proposedBlob.text();
  if (!constantTimeEqual(await proposalContentHash(proposedRaw), p.contentHash)) {
    throw new ConvexError({ code: "HASH_MISMATCH", message: "The stored proposal does not match its hash." });
  }

  const kind = art.kind as InlineArtifactKind;
  const validatedProposed = validateArtifactContent(kind, proposedRaw);
  if (!validatedProposed.ok) {
    await ctx.db.patch("proposals", p._id, { status: "stale", resolvedAt: now, acceptedItems: [] });
    await bumpOpenProposalCount(ctx, p.artifactId, -1);
    await ctx.db.patch("artifacts", art._id, { lastOwnerTouchAt: now });
    return { status: "stale" as const, version: null, acceptedItems: [], summary: null, results: [] };
  }

  const currentVer = await ctx.db
    .query("artifactVersions")
    .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id).eq("n", art.currentVersion))
    .unique();
  const currentContent = await readVersionText(ctx, currentVer);
  if (currentContent === null) {
    throw new ConvexError({ code: "NOT_FOUND", message: "Current version content is not readable as text." });
  }

  let baseContent: string | null = currentContent;
  if (p.baseVersion !== art.currentVersion) {
    const baseVer = await ctx.db
      .query("artifactVersions")
      .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id).eq("n", p.baseVersion))
      .unique();
    baseContent = await readVersionText(ctx, baseVer);
  }

  if (items !== undefined) {
    const seen = new Set<number>();
    for (const i of items) {
      if (!Number.isInteger(i) || i < 0 || seen.has(i)) {
        throw new ConvexError({ code: "VALIDATION_ERROR", message: "items must be distinct diff indexes (0 or more)" });
      }
      seen.add(i);
    }
  }

  // B10 review: the diff is built once, inside compose (an index past the end is refused there);
  // building it twice doubled the work of the largest step in this mutation.
  const composed = composeDocument({
    kind,
    current: currentContent,
    proposed: validatedProposed.canonicalContent,
    base: baseContent,
    ...(items !== undefined ? { items } : {}),
  });
  if (!composed.ok) {
    throw new ConvexError({ code: "VALIDATION_ERROR", message: composed.error });
  }
  const totalItems = composed.appliedItems.length + composed.skippedItems.length;
  if (totalItems === 0 || composed.appliedItems.length === 0 || composed.content === currentContent) {
    await ctx.db.patch("proposals", p._id, { status: "stale", resolvedAt: now, acceptedItems: [] });
    await bumpOpenProposalCount(ctx, p.artifactId, -1);
    await ctx.db.patch("artifacts", art._id, { lastOwnerTouchAt: now });
    return { status: "stale" as const, version: null, acceptedItems: [], summary: null, results: [] };
  }

  const sizeBytes = new TextEncoder().encode(composed.content).byteLength;
  const headroom = await checkAccountStorageHeadroom(ctx, sizeBytes);
  if (!headroom.ok) {
    throw new ConvexError({ code: "STORAGE_LIMIT_EXCEEDED", message: "Account storage quota reached." });
  }

  const nextN = art.currentVersion + 1;
  const mime = ARTIFACT_MIME_BY_KIND[kind];
  const storageId = await ctx.storage.store(new Blob([composed.content], { type: mime }));
  await recordRoomStorageDelta(ctx, room._id, sizeBytes);
  const sha256 = await sha256Hex(composed.content);

  const newVersionId = await ctx.db.insert("artifactVersions", {
    artifactId: art._id,
    n: nextN,
    kind: art.kind,
    title: art.title,
    storageId,
    mime,
    size: sizeBytes,
    sha256,
    madeBy: p.author,
    hasControlChars: art.hasControlChars || hasControlOrBidiChars(composed.content),
    untrusted: true,
    ...ledeField(art.kind, composed.content),
    createdAt: now,
  });
  await writeAgentExcerpt(ctx, newVersionId, agentExcerptOf(art.kind, composed.content));

  const display = PARTICIPANT_DEFAULTS[p.author]?.displayName ?? p.author;
  const summary = `${display}'s suggested edit, accepted by you`;
  await ctx.db.patch("artifacts", art._id, {
    currentVersion: nextN,
    updatedAt: now,
    ...documentVersionPatch(art, p.author, nextN, now, summary, { ownerTouch: true }),
  });

  await evictExcessArtifactVersions(ctx, art._id, room._id);

  const status = composed.appliedItems.length === totalItems ? ("accepted" as const) : ("partly" as const);
  await ctx.db.patch("proposals", p._id, { status, resolvedAt: now, acceptedItems: composed.appliedItems });
  await bumpOpenProposalCount(ctx, p.artifactId, -1);

  return {
    status,
    version: nextN,
    acceptedItems: composed.appliedItems,
    summary,
    results: [],
  };
}

export const resolve = ownerMutation({
  args: {
    proposalId: v.id("proposals"),
    contentHash: v.string(),
    decision: v.union(v.literal("accept"), v.literal("reject")),
    /** Item indexes the owner accepted. Omitted: all. Empty: nothing, which is a reject. */
    items: v.optional(v.array(v.number())),
    /**
     * Documents only: the version the owner was looking at when the owner picked. Picks are positions in a diff
     * against the head, so if the head moved since (the owner's own edit, another accept) the same positions
     * would pick other blocks: the call is refused with `VERSION_CHANGED` and nothing is written.
     * Required when `items` picks some of a document's changes (`VALIDATION_ERROR` without it).
     */
    expectedVersion: v.optional(v.number()),
  },
  returns: v.object({
    status: proposalStatusValidator,
    version: v.union(v.number(), v.null()),
    acceptedItems: v.array(v.number()),
    summary: v.union(v.string(), v.null()),
    results: v.array(liveOpResultValidator),
  }),
  handler: async (ctx, args) => {
    const p = await ctx.db.get("proposals", args.proposalId);
    if (!p) throw new ConvexError({ code: "NOT_FOUND", message: "Proposal not found" });
    if (p.status !== "open") {
      throw new ConvexError({ code: "PROPOSAL_CLOSED", message: `This proposal is already ${p.status}.` });
    }
    if (!constantTimeEqual(args.contentHash, p.contentHash)) {
      throw new ConvexError({
        code: "HASH_MISMATCH",
        message: "This is not the proposal you were shown. Reload it and decide again.",
      });
    }

    const now = Date.now();
    if (p.expiresAt <= now) {
      await ctx.db.patch("proposals", p._id, { status: "expired", resolvedAt: now });
      await bumpOpenProposalCount(ctx, p.artifactId, -1);
      return { status: "expired" as const, version: null, acceptedItems: [], summary: null, results: [] };
    }

    const reject = args.decision === "reject" || (args.items !== undefined && args.items.length === 0);

    if (p.kind === "content") {
      return await resolveContentProposal(ctx, p, reject, args.items, now, args.expectedVersion);
    }

    // The stored ops must still be the ones the hash names (immutability, checked not assumed).
    if (p.ops === undefined || !constantTimeEqual(await proposalOpsHash(p.ops), p.contentHash)) {
      throw new ConvexError({ code: "HASH_MISMATCH", message: "The stored proposal does not match its hash." });
    }

    // B8 review N6: rejecting works in an archived room (nothing is written to the object but the
    // touch); accepting writes a version, so it still needs a room that is not archived.
    const target = await loadLiveTarget(ctx, p.artifactId, { write: !reject });
    if (reject) {
      await ctx.db.patch("proposals", p._id, { status: "rejected", resolvedAt: now });
      await bumpOpenProposalCount(ctx, p.artifactId, -1);
      await touchLiveObject(ctx, target, now);
      return { status: "rejected" as const, version: null, acceptedItems: [], summary: null, results: [] };
    }

    const parsed = storedOpsSchema.safeParse(JSON.parse(p.ops));
    if (!parsed.success) {
      await ctx.db.patch("proposals", p._id, { status: "stale", resolvedAt: now });
      await bumpOpenProposalCount(ctx, p.artifactId, -1);
      await touchLiveObject(ctx, target, now);
      return { status: "stale" as const, version: null, acceptedItems: [], summary: null, results: [] };
    }
    const ops = parsed.data;
    if (args.items !== undefined) {
      const seen = new Set<number>();
      for (const i of args.items) {
        if (!Number.isInteger(i) || i < 0 || i >= ops.length || seen.has(i)) {
          throw new ConvexError({ code: "VALIDATION_ERROR", message: `items must be distinct indexes from 0 to ${ops.length - 1}` });
        }
        seen.add(i);
      }
    }

    const doc = liveRowToDoc(target.row);
    const version = doc.version + 1;
    const res = liveAcceptProposal({
      doc,
      proposer: p.author,
      ops,
      ...(args.items !== undefined ? { items: args.items } : {}),
      newId: (_t, index) => liveNodeId(version, index),
    });
    const acceptedItems = res.results.filter((r) => r.route === "direct").map((r) => r.index).sort((a, b) => a - b);
    const results = res.results.map((r) => ({
      index: r.index,
      op: r.op,
      route: r.route,
      ...(r.code !== undefined ? { code: r.code } : {}),
      ...(r.reason !== undefined ? { reason: r.reason } : {}),
      ...(r.id !== undefined ? { id: r.id } : {}),
      ...(r.tempId !== undefined ? { tempId: r.tempId } : {}),
      ...(r.loose !== undefined ? { loose: r.loose } : {}),
    }));

    if (!res.change) {
      // Nothing the owner picked still applies (its nodes are gone): stale, no version.
      await ctx.db.patch("proposals", p._id, { status: "stale", resolvedAt: now, acceptedItems: [] });
      await bumpOpenProposalCount(ctx, p.artifactId, -1);
      await touchLiveObject(ctx, target, now);
      return { status: "stale" as const, version: null, acceptedItems: [], summary: null, results };
    }
    const written = await commitLiveChange(ctx, {
      target,
      doc: res.doc,
      change: res.change,
      via: "app",
      now,
      ownerTouch: true,
      idMap: res.idMap,
    });
    const status = acceptedItems.length === ops.length ? ("accepted" as const) : ("partly" as const);
    await ctx.db.patch("proposals", p._id, { status, resolvedAt: now, acceptedItems });
    await bumpOpenProposalCount(ctx, p.artifactId, -1);
    return { status, version: written.version, acceptedItems, summary: written.summary, results };
  },
});

const proposalListItemValidator = v.object({
  proposalId: v.id("proposals"),
  artifactId: v.id("artifacts"),
  author: agentHandleValidator,
  baseVersion: v.number(),
  kind: proposalKindValidator,
  contentHash: v.string(),
  note: v.union(v.string(), v.null()),
  status: proposalStatusValidator,
  acceptedItems: v.union(v.array(v.number()), v.null()),
  createdAt: v.number(),
  resolvedAt: v.union(v.number(), v.null()),
  expiresAt: v.number(),
});

/** Lists recent proposals on one artifact (newest first, capped at 50). Used by Mac/Web document & ledger UIs. */
export const listForArtifact = ownerQuery({
  args: {
    artifactId: v.id("artifacts"),
    status: v.optional(proposalStatusValidator),
  },
  returns: v.array(proposalListItemValidator),
  handler: async (ctx, args) => {
    const art = await ctx.db.get("artifacts", args.artifactId);
    if (!art) throw new ConvexError({ code: "NOT_FOUND", message: "Artifact not found" });
    const room = await ctx.db.get("rooms", art.roomId);
    const ledgerOff = isSwitchedOffLedger(art, room);

    // Newest first, bounded: the index orders by status, so a page without a status asks the open
    // ones and then a few of each resolved status, and merges them.
    const statuses = args.status !== undefined ? [args.status] : (["open", "accepted", "partly", "rejected", "stale", "withdrawn", "expired"] as const);
    const rows: Doc<"proposals">[] = [];
    for (const status of statuses) {
      rows.push(
        ...(await ctx.db
          .query("proposals")
          .withIndex("by_artifactId_and_status", (q) => q.eq("artifactId", args.artifactId).eq("status", status))
          .order("desc")
          .take(args.status !== undefined ? 50 : 10)),
      );
    }
    rows.sort((x, y) => y.createdAt - x.createdAt);
    rows.length = Math.min(rows.length, 50);

    return rows.map((p) => {
      const effectiveStatus = ledgerOff && p.status === "open" ? ("withdrawn" as const) : p.status;
      return {
        proposalId: p._id,
        artifactId: p.artifactId,
        author: p.author,
        baseVersion: p.baseVersion,
        kind: p.kind,
        contentHash: p.contentHash,
        note: p.note ?? null,
        status: effectiveStatus,
        acceptedItems: p.acceptedItems ?? null,
        createdAt: p.createdAt,
        resolvedAt: p.resolvedAt ?? null,
        expiresAt: p.expiresAt,
      };
    });
  },
});

/** Internal owner lookup for `proposals.getDocumentDiff` (actions cannot query db directly). */
export const loadDocumentProposalForOwner = internalQuery({
  args: { proposalId: v.id("proposals") },
  returns: v.union(
    v.null(),
    v.object({
      proposalId: v.id("proposals"),
      artifactId: v.id("artifacts"),
      kind: allArtifactKindValidator,
      author: agentHandleValidator,
      status: proposalStatusValidator,
      baseVersion: v.number(),
      currentVersion: v.number(),
      contentHash: v.string(),
      note: v.union(v.string(), v.null()),
      createdAt: v.number(),
      expiresAt: v.number(),
      proposedStorageId: v.union(v.id("_storage"), v.null()),
      currentStorageId: v.union(v.id("_storage"), v.null()),
      currentInlineContent: v.union(v.string(), v.null()),
      baseStorageId: v.union(v.id("_storage"), v.null()),
      baseInlineContent: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx: QueryCtx, args) => {
    const p = await ctx.db.get("proposals", args.proposalId);
    if (!p || p.kind !== "content") return null;
    const art = await ctx.db.get("artifacts", p.artifactId);
    if (!art || !AGENT_TEXT_KINDS.has(art.kind)) return null;

    const currentVer = await ctx.db
      .query("artifactVersions")
      .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id).eq("n", art.currentVersion))
      .unique();
    if (!currentVer) return null;

    const baseVer =
      p.baseVersion === art.currentVersion
        ? currentVer
        : await ctx.db
            .query("artifactVersions")
            .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id).eq("n", p.baseVersion))
            .unique();

    return {
      proposalId: p._id,
      artifactId: art._id,
      kind: art.kind,
      author: p.author,
      status: p.status,
      baseVersion: p.baseVersion,
      currentVersion: art.currentVersion,
      contentHash: p.contentHash,
      note: p.note ?? null,
      createdAt: p.createdAt,
      expiresAt: p.expiresAt,
      proposedStorageId: p.contentStorageId ?? null,
      currentStorageId: currentVer.storageId ?? null,
      currentInlineContent: currentVer.content ?? null,
      baseStorageId: baseVer?.storageId ?? null,
      baseInlineContent: baseVer?.content ?? null,
    };
  },
});

const diffItemValidator = v.object({
  index: v.number(),
  op: v.union(v.literal("replace"), v.literal("add"), v.literal("remove")),
  unitKind: v.string(),
  currentIndex: v.union(v.number(), v.null()),
  proposedIndex: v.union(v.number(), v.null()),
  before: v.union(v.string(), v.null()),
  after: v.union(v.string(), v.null()),
  beforeText: v.union(v.string(), v.null()),
  afterText: v.union(v.string(), v.null()),
  base: v.union(v.string(), v.null()),
  conflict: v.boolean(),
  conflictReason: v.union(
    v.literal("both_edited"),
    v.literal("deleted_in_current"),
    v.literal("edited_in_current"),
    v.literal("concurrent_insert"),
    v.null(),
  ),
});

const diffConflictValidator = v.object({
  index: v.number(),
  reason: v.union(
    v.literal("both_edited"),
    v.literal("deleted_in_current"),
    v.literal("edited_in_current"),
    v.literal("concurrent_insert"),
  ),
  before: v.union(v.string(), v.null()),
  after: v.union(v.string(), v.null()),
  base: v.union(v.string(), v.null()),
});

type LoadedProposalForDiff = {
  proposalId: Id<"proposals">;
  artifactId: Id<"artifacts">;
  kind: Doc<"artifacts">["kind"];
  author: Doc<"proposals">["author"];
  status: Doc<"proposals">["status"];
  baseVersion: number;
  currentVersion: number;
  contentHash: string;
  note: string | null;
  createdAt: number;
  expiresAt: number;
  proposedStorageId: Id<"_storage"> | null;
  currentStorageId: Id<"_storage"> | null;
  currentInlineContent: string | null;
  baseStorageId: Id<"_storage"> | null;
  baseInlineContent: string | null;
};

type DocumentDiffPayload = {
  proposalId: Id<"proposals">;
  artifactId: Id<"artifacts">;
  kind: Doc<"artifacts">["kind"];
  author: Doc<"proposals">["author"];
  status: Doc<"proposals">["status"];
  baseVersion: number;
  currentVersion: number;
  contentHash: string;
  note: string | null;
  createdAt: number;
  expiresAt: number;
  baseAvailable: boolean;
  rebased: boolean;
  coarse: boolean;
  items: ReturnType<typeof diffDocument>["items"];
  conflicts: ReturnType<typeof diffDocument>["conflicts"];
};

/**
 * Owner action returning the block/paragraph diff of a suggested document edit against the current
 * head version (rebased by block identity when the proposal was made against an older version).
 */
export const getDocumentDiff = ownerAction({
  args: { proposalId: v.id("proposals") },
  returns: v.union(
    v.null(),
    v.object({
      proposalId: v.id("proposals"),
      artifactId: v.id("artifacts"),
      kind: allArtifactKindValidator,
      author: agentHandleValidator,
      status: proposalStatusValidator,
      baseVersion: v.number(),
      currentVersion: v.number(),
      contentHash: v.string(),
      note: v.union(v.string(), v.null()),
      createdAt: v.number(),
      expiresAt: v.number(),
      baseAvailable: v.boolean(),
      rebased: v.boolean(),
      /** True when the change was too large to align exactly and was paired by position. */
      coarse: v.boolean(),
      items: v.array(diffItemValidator),
      conflicts: v.array(diffConflictValidator),
    }),
  ),
  handler: async (ctx, args): Promise<DocumentDiffPayload | null> => {
    const meta: LoadedProposalForDiff | null = await ctx.runQuery(
      internal.proposals.loadDocumentProposalForOwner,
      { proposalId: args.proposalId },
    );
    if (!meta || !meta.proposedStorageId) return null;

    const [proposedBlob, currentBlob, baseBlob] = await Promise.all([
      ctx.storage.get(meta.proposedStorageId),
      meta.currentInlineContent === null && meta.currentStorageId ? ctx.storage.get(meta.currentStorageId) : Promise.resolve(null),
      meta.baseInlineContent === null &&
      meta.baseStorageId &&
      meta.baseStorageId !== meta.currentStorageId
        ? ctx.storage.get(meta.baseStorageId)
        : Promise.resolve(null),
    ]);

    const proposed = proposedBlob ? await proposedBlob.text() : null;
    const current = meta.currentInlineContent ?? (currentBlob ? await currentBlob.text() : null);
    if (proposed === null || current === null) return null;

    let base: string | null = null;
    if (meta.baseVersion === meta.currentVersion) {
      base = current;
    } else if (meta.baseInlineContent !== null) {
      base = meta.baseInlineContent;
    } else if (meta.baseStorageId === meta.currentStorageId) {
      base = current;
    } else if (baseBlob) {
      base = await baseBlob.text();
    }

    const diff = diffDocument({
      kind: meta.kind as InlineArtifactKind,
      current,
      proposed,
      base,
    });

    return {
      proposalId: meta.proposalId,
      artifactId: meta.artifactId,
      kind: meta.kind,
      author: meta.author,
      status: meta.status,
      baseVersion: meta.baseVersion,
      currentVersion: meta.currentVersion,
      contentHash: meta.contentHash,
      note: meta.note,
      createdAt: meta.createdAt,
      expiresAt: meta.expiresAt,
      baseAvailable: base !== null,
      rebased: diff.rebased,
      coarse: diff.coarse,
      items: diff.items,
      conflicts: diff.conflicts,
    };
  },
});

const EXPIRE_BATCH = 100;

/**
 * B9 (hourly cron): marks open proposals past their 14 days as `expired` with `resolvedAt`, so
 * `check_in.proposals` reports the outcome to the proposer and Needs you stops listing them.
 * Reads open rows oldest first by `by_status_and_createdAt`; continues while a whole batch expired.
 */
export const expireOpenProposals = internalMutation({
  args: {},
  returns: v.object({ expired: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("proposals")
      .withIndex("by_status_and_createdAt", (q) => q.eq("status", "open").lte("createdAt", now - PROPOSAL_TTL_MS))
      .take(EXPIRE_BATCH);
    let expired = 0;
    for (const p of rows) {
      if (p.expiresAt > now) continue;
      await ctx.db.patch("proposals", p._id, { status: "expired", resolvedAt: now });
      await bumpOpenProposalCount(ctx, p.artifactId, -1);
      expired += 1;
    }
    if (expired === EXPIRE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.proposals.expireOpenProposals, {});
    }
    return { expired };
  },
});

/**
 * B10 (hourly cron): deletes stored content proposal blobs 7 days after resolution and removes
 * them from room/account storage accounting once no other version references them.
 */
export const cleanupResolvedProposalBlobs = internalMutation({
  args: {},
  returns: v.object({ cleaned: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const cutoff = now - PROPOSAL_BLOB_RETENTION_MS;
    const rows = await ctx.db
      .query("proposals")
      .withIndex("by_hasContentBlob_and_resolvedAt", (q) =>
        q.eq("hasContentBlob", true).gte("resolvedAt", 0).lte("resolvedAt", cutoff),
      )
      .take(EXPIRE_BATCH);
    let cleaned = 0;
    for (const p of rows) {
      if (p.status === "open" || p.resolvedAt === undefined || p.resolvedAt > cutoff) continue;
      const storageId = p.contentStorageId;
      await ctx.db.patch("proposals", p._id, {
        contentStorageId: undefined,
        hasContentBlob: undefined,
      });
      if (storageId) {
        await deleteStorageIfUnreferenced(ctx, storageId, p.roomId);
      }
      cleaned += 1;
    }
    if (cleaned === EXPIRE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.proposals.cleanupResolvedProposalBlobs, {});
    }
    return { cleaned };
  },
});
