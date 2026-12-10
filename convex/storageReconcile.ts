/**
 * Ownership: One-off storage reconciliation helpers (`convex/storageReconcile.ts`). Run them yourself
 * with `npx convex run storageReconcile:<name>` (no script in this repo drives them). Finds `_storage` blobs that no artifact version and no
 * in-flight upload references (left behind by version evictions before `2f67305`), deletes them
 * on request, and recomputes the per-room and account byte counters from what is actually stored.
 * All functions are internal (run with `npx convex run`); nothing here is reachable over HTTP.
 */

import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import {
  computeRoomStorageBytes,
  deleteStorageIfUnreferenced,
  hasLiveStorageReference,
  getAccountStorageBytes,
  reconcileAccountStorageBytes,
} from "./storageAccounting";

const DEFAULT_MIN_AGE_MS = 60 * 60 * 1000;

/** Same definition of "live reference" as `deleteStorageIfUnreferenced` (audit #18: shared). */
async function isReferenced(ctx: QueryCtx, storageId: Id<"_storage">): Promise<boolean> {
  return await hasLiveStorageReference(ctx, storageId);
}

/**
 * One page of `_storage`, ordered by creation time. Blobs younger than `minAgeMs` are never
 * reported as orphans (a POST stores the blob a moment before it is bound to its upload row).
 */
export const scanStorage = internalQuery({
  args: {
    afterCreationTime: v.optional(v.number()),
    numItems: v.optional(v.number()),
    minAgeMs: v.optional(v.number()),
  },
  returns: v.object({
    scanned: v.number(),
    scannedBytes: v.number(),
    referenced: v.number(),
    referencedBytes: v.number(),
    tooNew: v.number(),
    orphans: v.array(v.object({ id: v.id("_storage"), size: v.number() })),
    nextCreationTime: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(args.numItems ?? 100, 1), 200);
    const minAge = args.minAgeMs ?? DEFAULT_MIN_AGE_MS;
    const now = Date.now();
    const rows = await ctx.db.system
      .query("_storage")
      .withIndex("by_creation_time", (q) =>
        q.gt("_creationTime", args.afterCreationTime ?? -1),
      )
      .order("asc")
      .take(limit);

    let scannedBytes = 0;
    let referenced = 0;
    let referencedBytes = 0;
    let tooNew = 0;
    const orphans: Array<{ id: Id<"_storage">; size: number }> = [];
    for (const row of rows) {
      scannedBytes += row.size;
      if (await isReferenced(ctx, row._id)) {
        referenced += 1;
        referencedBytes += row.size;
      } else if (now - row._creationTime < minAge) {
        tooNew += 1;
      } else {
        orphans.push({ id: row._id, size: row.size });
      }
    }
    return {
      scanned: rows.length,
      scannedBytes,
      referenced,
      referencedBytes,
      tooNew,
      orphans,
      nextCreationTime:
        rows.length === limit ? rows[rows.length - 1]!._creationTime : null,
    };
  },
});

/** Counter health: what the counters say versus what the rooms actually hold. Numbers only. */
export const counterSummary = internalQuery({
  args: {},
  returns: v.object({
    rooms: v.number(),
    accountCounterBytes: v.number(),
    roomCountersSumBytes: v.number(),
    recomputedBytes: v.number(),
  }),
  handler: async (ctx) => {
    let rooms = 0;
    let roomCountersSumBytes = 0;
    let recomputedBytes = 0;
    for await (const room of ctx.db.query("rooms")) {
      rooms += 1;
      roomCountersSumBytes += room.storageBytes ?? 0;
      recomputedBytes += await computeRoomStorageBytes(ctx, room._id);
    }
    return {
      rooms,
      accountCounterBytes: await getAccountStorageBytes(ctx),
      roomCountersSumBytes,
      recomputedBytes,
    };
  },
});

/** Deletes the given blobs only if they are still unreferenced (re-checked inside the mutation). */
export const deleteOrphans = internalMutation({
  args: { storageIds: v.array(v.id("_storage")) },
  returns: v.object({ deleted: v.number(), deletedBytes: v.number(), skipped: v.number() }),
  handler: async (ctx, args) => {
    let deleted = 0;
    let deletedBytes = 0;
    let skipped = 0;
    for (const storageId of args.storageIds.slice(0, 100)) {
      const meta = await ctx.db.system.get("_storage", storageId);
      if (!meta) {
        skipped += 1;
        continue;
      }
      // No room id: these blobs were never uncounted, and the counters are recomputed afterwards.
      const removed = await deleteStorageIfUnreferenced(ctx, storageId);
      if (removed) {
        deleted += 1;
        deletedBytes += meta.size;
      } else {
        skipped += 1;
      }
    }
    return { deleted, deletedBytes, skipped };
  },
});

/** Resets every room counter to its recomputed value, then the account counter to their sum. */
export const recomputeCounters = internalMutation({
  args: {},
  returns: v.object({ rooms: v.number(), accountBytes: v.number() }),
  handler: async (ctx) => {
    let rooms = 0;
    for await (const room of ctx.db.query("rooms")) {
      await ctx.db.patch("rooms", room._id, {
        storageBytes: await computeRoomStorageBytes(ctx, room._id),
      });
      rooms += 1;
    }
    const accountBytes = await reconcileAccountStorageBytes(ctx);
    return { rooms, accountBytes };
  },
});

/** Audit #18: the daily sweep only touches blobs at least this old. */
export const ORPHAN_SWEEP_MIN_AGE_MS = 24 * 60 * 60 * 1000;
const ORPHAN_SWEEP_PAGE = 200;
/** Audit #18: at most this many deletions per daily run (across its continuations). */
const ORPHAN_SWEEP_MAX_DELETES = 100;

/**
 * Audit #18 (daily cron): deletes blobs older than a day that nothing references (see
 * `hasLiveStorageReference`), such as a file stored by `/upload` whose bind mutation never ran.
 * Conservative: one page of 200 blobs per call, at most 100 deletions per run, each re-checked by
 * `deleteStorageIfUnreferenced`; continues from `afterCreationTime` while pages come back full and
 * budget is left. Orphans were never counted, so the room counters are untouched. `apply: false`
 * only reports one page.
 */
export const sweepOrphanBlobs = internalMutation({
  args: {
    afterCreationTime: v.optional(v.number()),
    apply: v.optional(v.boolean()),
    budget: v.optional(v.number()),
  },
  returns: v.object({
    scanned: v.number(),
    orphans: v.number(),
    orphanBytes: v.number(),
    deleted: v.number(),
    done: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const apply = args.apply !== false;
    let budget = Math.max(0, Math.min(args.budget ?? ORPHAN_SWEEP_MAX_DELETES, ORPHAN_SWEEP_MAX_DELETES));
    const cutoff = Date.now() - ORPHAN_SWEEP_MIN_AGE_MS;
    const rows = await ctx.db.system
      .query("_storage")
      .withIndex("by_creation_time", (q) =>
        q.gt("_creationTime", args.afterCreationTime ?? -1).lt("_creationTime", cutoff),
      )
      .order("asc")
      .take(ORPHAN_SWEEP_PAGE);
    let orphans = 0;
    let orphanBytes = 0;
    let deleted = 0;
    for (const row of rows) {
      if (await hasLiveStorageReference(ctx, row._id)) continue;
      orphans += 1;
      orphanBytes += row.size;
      if (!apply || budget <= 0) continue;
      if (await deleteStorageIfUnreferenced(ctx, row._id)) {
        deleted += 1;
        budget -= 1;
      }
    }
    const last = rows[rows.length - 1];
    const more = rows.length === ORPHAN_SWEEP_PAGE && last !== undefined;
    if (apply && more && budget > 0) {
      await ctx.scheduler.runAfter(0, internal.storageReconcile.sweepOrphanBlobs, {
        afterCreationTime: last._creationTime,
        apply: true,
        budget,
      });
    }
    return { scanned: rows.length, orphans, orphanBytes, deleted, done: !more };
  },
});
