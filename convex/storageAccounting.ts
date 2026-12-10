/**
 * Ownership: Account-wide storage accounting & safe reference-checked deletion (`convex/storageAccounting.ts`).
 * Enforces the 500 MB account-wide storage limit across all rooms and ensures blobs referenced elsewhere are never deleted.
 */

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { MAX_ACCOUNT_STORAGE_BYTES } from "./validation";

export async function getStorageByteSize(
  ctx: QueryCtx,
  storageId: Id<"_storage">,
): Promise<number> {
  const meta = await ctx.db.system.get("_storage", storageId);
  return meta?.size ?? 0;
}

export async function computeRoomStorageBytes(
  ctx: QueryCtx,
  roomId: Id<"rooms">,
): Promise<number> {
  const seenStorageIds = new Set<string>();
  let total = 0;

  const artifactsQuery = ctx.db
    .query("artifacts")
    .withIndex("by_roomId", (q) => q.eq("roomId", roomId));
  for await (const art of artifactsQuery) {
    const versionsQuery = ctx.db
      .query("artifactVersions")
      .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id));
    for await (const ver of versionsQuery) {
      if (ver.storageId && !seenStorageIds.has(ver.storageId)) {
        seenStorageIds.add(ver.storageId);
        const bytes = await getStorageByteSize(ctx, ver.storageId);
        total += bytes > 0 ? bytes : (ver.size ?? ver.sizeBytes ?? 0);
      }
      // B8 review S4: thumbnails are counted when saved, so the recompute counts them too (a
      // revert's copy shares the same blob, deduplicated here).
      if (ver.thumbStorageId && !seenStorageIds.has(ver.thumbStorageId)) {
        seenStorageIds.add(ver.thumbStorageId);
        const bytes = await getStorageByteSize(ctx, ver.thumbStorageId);
        total += bytes > 0 ? bytes : (ver.thumbBytes ?? 0);
      }
    }
  }

  const uploadsQuery = ctx.db
    .query("uploads")
    .withIndex("by_roomId_and_createdAt", (q) => q.eq("roomId", roomId));
  for await (const up of uploadsQuery) {
    if (
      up.usedAt === undefined &&
      up.storageId &&
      !seenStorageIds.has(up.storageId)
    ) {
      seenStorageIds.add(up.storageId);
      const bytes = await getStorageByteSize(ctx, up.storageId);
      total += bytes > 0 ? bytes : up.size;
    }
  }

  // Only proposals still holding a content blob (open, or resolved under 7 days ago): resolved rows
  // are kept forever, so walking all of a room's proposals would grow without bound.
  const proposalsQuery = ctx.db
    .query("proposals")
    .withIndex("by_roomId_and_hasContentBlob", (q) => q.eq("roomId", roomId).eq("hasContentBlob", true));
  for await (const p of proposalsQuery) {
    if (p.contentStorageId && !seenStorageIds.has(p.contentStorageId)) {
      seenStorageIds.add(p.contentStorageId);
      const bytes = await getStorageByteSize(ctx, p.contentStorageId);
      total += bytes;
    }
  }

  return total;
}

export async function getRoomStorageBytes(
  ctx: QueryCtx,
  room: Doc<"rooms">,
): Promise<number> {
  if (room.storageBytes !== undefined) {
    return Math.max(0, room.storageBytes);
  }
  return await computeRoomStorageBytes(ctx, room._id);
}

async function sumRoomsStorageBytes(ctx: QueryCtx): Promise<number> {
  let total = 0;
  for await (const room of ctx.db.query("rooms")) {
    total += await getRoomStorageBytes(ctx, room);
  }
  return total;
}

export async function recordRoomStorageDelta(
  ctx: MutationCtx,
  roomId: Id<"rooms">,
  deltaBytes: number,
): Promise<number> {
  const now = Date.now();
  const room = await ctx.db.get("rooms", roomId);
  if (!room) return 0;

  const accountRow = await ctx.db
    .query("accountStorage")
    .withIndex("by_key", (q) => q.eq("key", "account"))
    .unique();
  const baseAccountBytes = accountRow
    ? Math.max(0, accountRow.totalBytes)
    : await sumRoomsStorageBytes(ctx);

  const currentRoomBytes = await getRoomStorageBytes(ctx, room);
  const nextRoomBytes = Math.max(0, currentRoomBytes + deltaBytes);
  await ctx.db.patch("rooms", roomId, { storageBytes: nextRoomBytes });

  const nextAccountBytes = Math.max(0, baseAccountBytes + deltaBytes);
  if (accountRow) {
    await ctx.db.patch("accountStorage", accountRow._id, {
      totalBytes: nextAccountBytes,
      updatedAt: now,
    });
  } else {
    await ctx.db.insert("accountStorage", {
      key: "account",
      totalBytes: nextAccountBytes,
      updatedAt: now,
    });
  }
  return nextRoomBytes;
}

export async function getAccountStorageBytes(ctx: QueryCtx): Promise<number> {
  const accountRow = await ctx.db
    .query("accountStorage")
    .withIndex("by_key", (q) => q.eq("key", "account"))
    .unique();
  if (accountRow) {
    return Math.max(0, accountRow.totalBytes);
  }
  return await sumRoomsStorageBytes(ctx);
}

export async function reconcileAccountStorageBytes(
  ctx: MutationCtx,
): Promise<number> {
  const now = Date.now();
  const totalBytes = await sumRoomsStorageBytes(ctx);
  const accountRow = await ctx.db
    .query("accountStorage")
    .withIndex("by_key", (q) => q.eq("key", "account"))
    .unique();
  if (accountRow) {
    await ctx.db.patch("accountStorage", accountRow._id, {
      totalBytes,
      updatedAt: now,
    });
  } else {
    await ctx.db.insert("accountStorage", {
      key: "account",
      totalBytes,
      updatedAt: now,
    });
  }
  return totalBytes;
}

export async function checkAccountStorageHeadroom(
  ctx: QueryCtx,
  additionalBytes: number,
): Promise<{ ok: boolean; currentBytes: number }> {
  const currentBytes = await getAccountStorageBytes(ctx);
  return {
    ok: currentBytes + additionalBytes <= MAX_ACCOUNT_STORAGE_BYTES,
    currentBytes,
  };
}

/** Backwards-compatible wrapper that enforces the account-wide 500 MB storage cap across all rooms. */
export async function checkRoomStorageHeadroom(
  ctx: QueryCtx,
  _room: Doc<"rooms">,
  additionalBytes: number,
): Promise<{ ok: boolean; currentBytes: number }> {
  return await checkAccountStorageHeadroom(ctx, additionalBytes);
}

/**
 * Deletes a storage blob ONLY if no `artifactVersions` and no other in-flight (unfinalized) `uploads` rows reference it.
 * Decrements `room.storageBytes` when deleted.
 */
/**
 * True when anything live points at `storageId`: an artifact version's file or thumbnail, a
 * proposal's content, or an upload not yet finalized. Audit #18: the one definition every delete
 * path and the orphan sweep share (every `v.id("_storage")` field in the schema is checked).
 */
export async function hasLiveStorageReference(
  ctx: QueryCtx,
  storageId: Id<"_storage">,
  ignoreUploadId?: Id<"uploads">,
): Promise<boolean> {
  const verRefs = await ctx.db
    .query("artifactVersions")
    .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
    .take(1);
  if (verRefs.length > 0) return true;
  const thumbRefs = await ctx.db
    .query("artifactVersions")
    .withIndex("by_thumbStorageId", (q) => q.eq("thumbStorageId", storageId))
    .take(1);
  if (thumbRefs.length > 0) return true;
  const proposalRefs = await ctx.db
    .query("proposals")
    .withIndex("by_contentStorageId", (q) => q.eq("contentStorageId", storageId))
    .take(1);
  if (proposalRefs.length > 0) return true;

  const uploadRefs = await ctx.db
    .query("uploads")
    .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
    .take(5);
  for (const ref of uploadRefs) {
    // A finalized upload (`usedAt` set) is history, not a live reference: once no version points
    // at its blob, evicting the last version must free the bytes (50 MB media made this matter).
    if (ref._id !== ignoreUploadId && ref.usedAt === undefined) {
      return true;
    }
  }
  return false;
}

export async function deleteStorageIfUnreferenced(
  ctx: MutationCtx,
  storageId: Id<"_storage">,
  roomId?: Id<"rooms">,
  ignoreUploadId?: Id<"uploads">,
): Promise<boolean> {
  if (await hasLiveStorageReference(ctx, storageId, ignoreUploadId)) {
    return false;
  }

  const size = await getStorageByteSize(ctx, storageId);
  await ctx.storage.delete(storageId);
  if (roomId && size > 0) {
    await recordRoomStorageDelta(ctx, roomId, -size);
  }
  return true;
}
