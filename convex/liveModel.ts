/**
 * Ownership: Shared write and read helpers for live objects (map, board, list) in Convex
 * (`convex/liveModel.ts`). One commit path for every version (owner batches, restores, accepted
 * proposals, and B9's agent batches): head, change row, ops compaction, `artifacts` fields.
 */

import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { ensureRoomAndParticipants, getGlobalSettings, getRoomSettings } from "./room";
import {
  PLAYGROUND_LIMITS,
  addSinceSeen,
  liveChangeSummary,
  liveChangeTally,
  liveEdit,
  liveIdCouldHaveExisted,
  liveRemovedIdsAfter,
  liveNodeId,
  liveShape,
  type LiveChange,
  type LiveDoc,
  type LiveEditResult,
  type LiveOp,
  type LivePolicy,
  type ParticipantHandle,
} from "@parley/core";

export const LIVE_KINDS = ["map", "board", "list"] as const;
export type LiveKind = (typeof LIVE_KINDS)[number];

export function isLiveKind(kind: string): kind is LiveKind {
  return (LIVE_KINDS as readonly string[]).includes(kind);
}

/** `settings.liveKindsEnabled`, default off. */
export async function liveKindsEnabled(ctx: QueryCtx): Promise<boolean> {
  return (await getGlobalSettings(ctx))?.liveKindsEnabled === true;
}

export async function setLiveKindsEnabled(ctx: MutationCtx, enabled: boolean): Promise<boolean> {
  const main = await ensureRoomAndParticipants(ctx);
  const settings = await getRoomSettings(ctx, main._id);
  if (!settings) throw new Error("Settings row missing after room bootstrap");
  await ctx.db.patch("settings", settings._id, { liveKindsEnabled: enabled, updatedAt: Date.now() });
  return enabled;
}

/** True when `art` is a room ledger currently switched off by room settings (D2 ruling 5). */
export function isSwitchedOffLedger(art: Pick<Doc<"artifacts">, "_id" | "slug">, room: Pick<Doc<"rooms">, "ledgerArtifactId"> | null): boolean {
  return art.slug === "ledger" && room?.ledgerArtifactId !== art._id;
}

/**
 * The policy a batch is routed under. The room ledger is propose-only whatever its stored field says
 * (D2 ruling 5): the slug is its identity, so no stored value can open it to agents.
 */
export function effectiveArtifactPolicy(art: Pick<Doc<"artifacts">, "slug" | "policy">): "open" | "propose_only" {
  return art.slug === "ledger" ? "propose_only" : (art.policy ?? "open");
}

export function liveRowToDoc(row: Doc<"liveDocs">): LiveDoc {
  return {
    kind: row.kind,
    version: row.version,
    nodes: row.nodes,
    unseen: row.unseen,
    loose: row.loose.map((l) => ({ nodeId: l.nodeId, reason: l.reason, version: l.version })),
  };
}

export async function getLiveRow(ctx: QueryCtx, artifactId: Id<"artifacts">): Promise<Doc<"liveDocs"> | null> {
  return await ctx.db
    .query("liveDocs")
    .withIndex("by_artifactId", (q) => q.eq("artifactId", artifactId))
    .unique();
}

export type LiveTarget = { art: Doc<"artifacts">; room: Doc<"rooms">; row: Doc<"liveDocs"> };

/**
 * The live object behind an artifact id, for an owner function. Writes refuse an archived room.
 * `NOT_LIVE` for documents and files: nothing here touches them.
 */
export async function loadLiveTarget(
  ctx: QueryCtx,
  artifactId: Id<"artifacts">,
  opts: { write: boolean },
): Promise<LiveTarget> {
  const art = await ctx.db.get("artifacts", artifactId);
  if (!art) throw new ConvexError({ code: "NOT_FOUND", message: "Artifact not found" });
  if (!isLiveKind(art.kind)) {
    throw new ConvexError({ code: "NOT_LIVE", message: "This artifact is not a map, board or list" });
  }
  const room = await ctx.db.get("rooms", art.roomId);
  if (!room) throw new ConvexError({ code: "NOT_FOUND", message: "Room not found" });
  if (opts.write && room.archivedAt !== undefined) {
    throw new ConvexError({ code: "ROOM_ARCHIVED", message: "Room is archived" });
  }
  const row = await getLiveRow(ctx, art._id);
  if (!row) throw new ConvexError({ code: "NOT_FOUND", message: "Live object content not found" });
  return { art, room, row };
}

/** Runs a batch through the core engine with server ids and the made-up-parent check. */
export function runLiveBatch(input: {
  doc: LiveDoc;
  actor: ParticipantHandle;
  ops: readonly LiveOp[];
  baseVersion: number;
  policy?: LivePolicy;
  /** `liveDocs.removedIds`: the only unknown parents that send an add to Loose (B8 review N14). */
  removedIds?: readonly string[];
}): LiveEditResult {
  const removed = new Set(input.removedIds ?? []);
  const version = input.doc.version + 1;
  return liveEdit({
    doc: input.doc,
    actor: input.actor,
    ops: input.ops,
    baseVersion: input.baseVersion,
    ...(input.policy ? { policy: input.policy } : {}),
    newId: (_tempId, index) => liveNodeId(version, index),
    wasEverInDoc: (id) => removed.has(id) && liveIdCouldHaveExisted(id, input.doc.version),
  });
}

/** Returns the earlier result of an owner batch with the same `clientId` (outbox retries). */
export async function findReplayedBatch(
  ctx: QueryCtx,
  artifactId: Id<"artifacts">,
  clientId: string | undefined,
): Promise<Doc<"liveChanges"> | null> {
  if (clientId === undefined) return null;
  return await ctx.db
    .query("liveChanges")
    .withIndex("by_artifactId_and_clientId", (q) => q.eq("artifactId", artifactId).eq("clientId", clientId))
    .first();
}

type ArtifactPatch = Partial<Doc<"artifacts">>;

/** The owner looked: rings stay, but the table forgets it and the turn gate counts a touch when asked. */
export function ownerSeenPatch(now: number): ArtifactPatch {
  return { ownerSeenAt: now, sinceSeen: [] };
}

function addedAuthors(change: LiveChange): ParticipantHandle[] {
  const out = new Set<ParticipantHandle>([change.author]);
  for (const p of change.patches) if (p.before === null && p.after) out.add(p.after.author);
  return [...out];
}

/**
 * Writes one version: the head, one `liveChanges` row (never deleted), compaction of older ops,
 * and the `artifacts` card fields. `summary` defaults to core's sentence for the change.
 *
 * Ops compaction: a row keeps `ops` while it is among the last 50 versions and the
 * kept ops total at most 1 MB; past either, its `ops` is cleared (the sentence stays) and
 * `opsFloor` moves up. A change bigger than the row cap keeps only its sentence and the floor
 * moves past it, so the scrubber stops there rather than stepping over a gap.
 */
export async function commitLiveChange(
  ctx: MutationCtx,
  input: {
    target: { art: Doc<"artifacts">; row: Doc<"liveDocs"> };
    doc: LiveDoc;
    change: LiveChange;
    via: Doc<"liveChanges">["via"];
    now: number;
    summary?: string;
    clientId?: string;
    idMap?: Record<string, string>;
    /** The owner's own act (edit, restore, accept): sets the owner touch and clears the table entry. */
    ownerTouch: boolean;
  },
): Promise<{ version: number; summary: string }> {
  const { art, row } = input.target;
  const { doc, change, now } = input;
  const summary = input.summary ?? liveChangeSummary(doc.kind, change);
  const opsJson = JSON.stringify(change);
  const opsBytes = new TextEncoder().encode(opsJson).byteLength;
  const fits = opsBytes <= PLAYGROUND_LIMITS.opsRowMaxBytes;
  const idMap = input.idMap ? Object.entries(input.idMap).map(([tempId, id]) => ({ tempId, id })) : [];

  await ctx.db.insert("liveChanges", {
    artifactId: art._id,
    version: change.version,
    baseVersion: change.baseVersion,
    author: change.author,
    via: input.via,
    summary,
    hasOps: fits,
    ...(fits ? { opsBytes } : {}),
    opCount: change.ops.length,
    ...(change.acceptedBy ? { acceptedBy: change.acceptedBy } : {}),
    ...(input.clientId !== undefined ? { clientId: input.clientId } : {}),
    // B9 review N12: a change too big to keep its ops never keeps its temp-id map either
    // (compaction only visits rows with ops, so it would stay forever).
    ...(idMap.length > 0 && fits ? { idMap } : {}),
    createdAt: now,
  });
  if (fits) await ctx.db.insert("liveChangeOps", { artifactId: art._id, version: change.version, ops: opsJson, opsBytes });

  // Compaction: walk the floor up until the window holds at most 50 versions and the budget.
  let floor = fits ? (row.opsFloor ?? 1) : change.version + 1;
  let kept = fits ? (row.opsBytes ?? 0) + opsBytes : 0;
  if (!fits) {
    // Everything before an oversized change is unreachable by scrubbing: clear it.
    await clearOpsFrom(ctx, art._id, row.opsFloor ?? 1, change.version - 1);
  } else {
    while (
      floor < change.version &&
      (change.version - floor + 1 > PLAYGROUND_LIMITS.scrubVersions || kept > PLAYGROUND_LIMITS.opsBudgetBytes)
    ) {
      const old = await ctx.db
        .query("liveChangeOps")
        .withIndex("by_artifactId_and_version", (q) => q.eq("artifactId", art._id).eq("version", floor))
        .unique();
      if (old) {
        kept -= old.opsBytes;
        await ctx.db.delete("liveChangeOps", old._id);
      }
      await markOpsCleared(ctx, art._id, floor);
      floor += 1;
    }
  }

  await ctx.db.patch("liveDocs", row._id, {
    version: doc.version,
    nodes: doc.nodes,
    unseen: doc.unseen,
    loose: doc.loose,
    hasLoose: doc.loose.length > 0,
    updatedAt: now,
    opsFloor: floor,
    opsBytes: Math.max(0, kept),
    removedIds: liveRemovedIdsAfter(row.removedIds ?? [], change.patches),
    unseenSince: unseenSinceAfter(row, doc.unseen, now),
    ...(input.ownerTouch ? { lastOwnerTouchAt: now } : {}),
  });

  const contributors = new Set<ParticipantHandle>(art.contributors ?? [art.author]);
  for (const a of addedAuthors(change)) contributors.add(a);
  const others = change.author !== "owner" && change.acceptedBy !== "owner";
  await ctx.db.patch("artifacts", art._id, {
    currentVersion: doc.version,
    updatedAt: now,
    lastChangeAt: now,
    lastChangeBy: change.author,
    lastChangeSummary: summary,
    contributors: [...contributors],
    liveShape: liveShape(doc),
    ...(input.ownerTouch
      ? ownerSeenPatch(now)
      : others
        ? { sinceSeen: addSinceSeen(art.sinceSeen, change.author, liveChangeTally(change)) }
        : {}),
  });
  return { version: doc.version, summary };
}

/** The sentence row of a version whose ops just left the window: no ops, no temp-id map (B8 review N1). */
async function markOpsCleared(ctx: MutationCtx, artifactId: Id<"artifacts">, version: number): Promise<void> {
  const row = await ctx.db
    .query("liveChanges")
    .withIndex("by_artifactId_and_version", (q) => q.eq("artifactId", artifactId).eq("version", version))
    .unique();
  if (row && (row.hasOps !== false || row.idMap !== undefined || row.ops !== undefined)) {
    await ctx.db.patch("liveChanges", row._id, { hasOps: false, ops: undefined, opsBytes: undefined, idMap: undefined });
  }
}

async function clearOpsFrom(ctx: MutationCtx, artifactId: Id<"artifacts">, from: number, to: number): Promise<void> {
  if (to < from) return;
  const rows = await ctx.db
    .query("liveChangeOps")
    .withIndex("by_artifactId_and_version", (q) =>
      q.eq("artifactId", artifactId).gte("version", from).lte("version", to),
    )
    .take(PLAYGROUND_LIMITS.scrubVersions + 1);
  for (const r of rows) {
    await ctx.db.delete("liveChangeOps", r._id);
    await markOpsCleared(ctx, artifactId, r.version);
  }
}

/** Kept ops JSON for versions after `afterVersion` up to the head, oldest first (history and restore only). */
export async function readKeptOps(
  ctx: QueryCtx,
  artifactId: Id<"artifacts">,
  range: { after: number; upTo?: number },
): Promise<Doc<"liveChangeOps">[]> {
  return await ctx.db
    .query("liveChangeOps")
    .withIndex("by_artifactId_and_version", (q) => {
      const lower = q.eq("artifactId", artifactId).gt("version", range.after);
      return range.upTo !== undefined ? lower.lte("version", range.upTo) : lower;
    })
    .take(PLAYGROUND_LIMITS.scrubVersions + 1);
}

/** When the rings began: kept while some stay, set when the first one appears, gone when none are left. */
function unseenSinceAfter(row: Doc<"liveDocs">, unseenAfter: readonly string[], now: number): number | undefined {
  if (unseenAfter.length === 0) return undefined;
  return row.unseen.length > 0 ? row.unseenSince : now;
}

/** A change that only moved rings (Mark seen): the head and the thumbnail, no version. */
export async function writeRings(
  ctx: MutationCtx,
  target: { art: Doc<"artifacts">; row: Doc<"liveDocs"> },
  doc: LiveDoc,
  now: number,
  touch: boolean,
): Promise<void> {
  await ctx.db.patch("liveDocs", target.row._id, {
    unseen: doc.unseen,
    unseenSince: unseenSinceAfter(target.row, doc.unseen, now),
    ...(touch ? { lastOwnerTouchAt: now } : {}),
  });
  await ctx.db.patch("artifacts", target.art._id, {
    liveShape: liveShape(doc),
    ...(touch ? ownerSeenPatch(now) : {}),
  });
}

/** Live objects in rooms that are not archived, counted by the kind index (never reading `liveDocs`). */
export async function countLiveObjects(ctx: QueryCtx, max: number): Promise<number> {
  let n = 0;
  const rooms = new Map<Id<"rooms">, boolean>();
  for (const kind of LIVE_KINDS) {
    const rows = await ctx.db
      .query("artifacts")
      .withIndex("by_kind_and_updatedAt", (q) => q.eq("kind", kind))
      .take(max + 1);
    for (const r of rows) {
      if (!rooms.has(r.roomId)) rooms.set(r.roomId, (await ctx.db.get("rooms", r.roomId))?.archivedAt === undefined);
      if (rooms.get(r.roomId)) n += 1;
    }
  }
  return n;
}

/** An owner touch without a version (a rejected proposal): the turn gate and the table both see it. */
export async function touchLiveObject(
  ctx: MutationCtx,
  target: { art: Doc<"artifacts">; row: Doc<"liveDocs"> },
  now: number,
): Promise<void> {
  await ctx.db.patch("liveDocs", target.row._id, { lastOwnerTouchAt: now });
  await ctx.db.patch("artifacts", target.art._id, ownerSeenPatch(now));
}
