/**
 * Ownership: Playground's one query and its "the owner opened it" mutation (`convex/playground.ts`).
 * `list` pages every room's objects newest first by one `updatedAt` index (the same choice of
 * index as `artifacts.listAll`), never reading `liveDocs` or file content. Each item carries what a
 * thumbnail needs: the lede of a text kind, preview metadata and a saved thumbnail for files, and
 * the stored shape (at most 24 nodes) of a map, board or list. On the first page only, `table`
 * holds the objects someone else changed since the owner last opened them (core `onTheTable`, at most 3).
 */

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { changedSinceSeen, onTheTable, PLAYGROUND_LIMITS, playgroundChangeCount } from "@parley/core";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import {
  allArtifactKindValidator,
  liveShapeValidator,
  participantHandleValidator,
  sinceSeenValidator,
} from "./schema";
import { ConvexError } from "convex/values";
import { ARTIFACT_MIME_BY_KIND, clampInteger } from "./validation";
import { isLiveKind, ownerSeenPatch } from "./liveModel";

const previewValidator = v.object({
  bytes: v.number(),
  mime: v.string(),
  durationMs: v.union(v.number(), v.null()),
  width: v.union(v.number(), v.null()),
  height: v.union(v.number(), v.null()),
  pageCount: v.union(v.number(), v.null()),
  waveform: v.union(v.array(v.number()), v.null()),
});

const playgroundItemValidator = v.object({
  id: v.id("artifacts"),
  roomId: v.id("rooms"),
  roomName: v.string(),
  roomSlug: v.string(),
  kind: allArtifactKindValidator,
  title: v.string(),
  author: participantHandleValidator,
  contributors: v.array(participantHandleValidator),
  currentVersion: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
  lastChangeAt: v.union(v.number(), v.null()),
  lastChangeBy: v.union(participantHandleValidator, v.null()),
  lastChangeSummary: v.union(v.string(), v.null()),
  ownerSeenAt: v.union(v.number(), v.null()),
  changedSinceSeen: v.boolean(),
  sinceSeen: v.array(sinceSeenValidator),
  /** Others' changes since the owner looked, summed from `sinceSeen` (the shelf's "N new"); the owner's own never count. */
  changesSinceSeen: v.number(),
  openProposals: v.number(),
  pinned: v.boolean(),
  ownerOnly: v.boolean(),
  /** TB4: set on a task's result card (Parley's); absent otherwise. */
  resultCardOf: v.optional(v.id("tasks")),
  thumb: v.object({
    /** Text kinds: the first 240 characters (null for versions written before B8). */
    lede: v.union(v.string(), v.null()),
    /** Files: the current version's preview metadata. */
    preview: v.union(previewValidator, v.null()),
    /** The current version, for `artifacts.mintThumbUrls` when `hasImage`. */
    versionId: v.union(v.id("artifactVersions"), v.null()),
    hasImage: v.boolean(),
    /** Maps, boards and lists: the stored shape. */
    live: v.union(liveShapeValidator, v.null()),
  }),
});

type Item = typeof playgroundItemValidator.type;

async function toItem(
  ctx: QueryCtx,
  art: Doc<"artifacts">,
  rooms: Map<Id<"rooms">, Doc<"rooms"> | null>,
): Promise<Item | null> {
  if (!rooms.has(art.roomId)) rooms.set(art.roomId, await ctx.db.get("rooms", art.roomId));
  const room = rooms.get(art.roomId) ?? null;
  if (!room || room.archivedAt !== undefined) return null;
  if (art.originMessageId !== undefined) {
    const origin = await ctx.db.get("messages", art.originMessageId);
    if (origin !== null && origin.hiddenAt !== undefined) return null;
  }
  const pin = await ctx.db
    .query("pins")
    .withIndex("by_roomId_and_artifactId", (q) => q.eq("roomId", art.roomId).eq("artifactId", art._id))
    .first();
  const open = await ctx.db
    .query("proposals")
    .withIndex("by_artifactId_and_status", (q) => q.eq("artifactId", art._id).eq("status", "open"))
    .take(10);
  const live = isLiveKind(art.kind);
  const ver = live
    ? null
    : await ctx.db
        .query("artifactVersions")
        .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id).eq("n", art.currentVersion))
        .first();
  const candidate = {
    lastChangeAt: art.lastChangeAt ?? null,
    lastChangeBy: art.lastChangeBy ?? null,
    ownerSeenAt: art.ownerSeenAt ?? null,
  };
  return {
    id: art._id,
    roomId: art.roomId,
    roomName: room.name,
    roomSlug: room.slug,
    kind: art.kind,
    title: art.title,
    author: art.author,
    contributors: art.contributors ?? [art.author],
    currentVersion: art.currentVersion,
    createdAt: art.createdAt,
    updatedAt: art.updatedAt,
    ...candidate,
    lastChangeSummary: art.lastChangeSummary ?? null,
    changedSinceSeen: changedSinceSeen(candidate),
    sinceSeen: art.sinceSeen ?? [],
    changesSinceSeen: playgroundChangeCount(art.sinceSeen),
    // B8 review N7: a proposal past its 14 days is not counted, even before the hourly sweep.
    openProposals: open.filter((p) => p.expiresAt > Date.now()).length,
    pinned: pin !== null,
    ownerOnly: art.ownerOnly === true,
    ...(art.resultCardOf !== undefined ? { resultCardOf: art.resultCardOf } : {}),
    thumb: {
      lede: ver?.lede ?? null,
      preview: ver
        ? {
            bytes: ver.size ?? ver.sizeBytes ?? 0,
            mime: ver.mime ?? ARTIFACT_MIME_BY_KIND[ver.kind],
            durationMs: ver.durationMs ?? null,
            width: ver.width ?? null,
            height: ver.height ?? null,
            pageCount: ver.pageCount ?? null,
            waveform: ver.waveform ?? null,
          }
        : null,
      versionId: ver?._id ?? null,
      hasImage: ver?.thumbStorageId !== undefined && ver?.thumbStorageId !== null,
      live: live ? (art.liveShape ?? null) : null,
    },
  };
}

/**
 * Playground across every room, newest change first, paginated. Filters:
 * `roomId`, `kind` and `agent` each pick an index (room, kind, or `updatedAt`); `agent` keeps
 * objects that agent contributed to, so filtered pages can be short.
 * Keep paging with `continueCursor` until `isDone`. Archived rooms and objects whose origin
 * message the owner hid are left out, as in `artifacts.listAll`.
 */
export const list = ownerQuery({
  args: {
    limit: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    kind: v.optional(allArtifactKindValidator),
    agent: v.optional(participantHandleValidator),
    roomId: v.optional(v.id("rooms")),
  },
  returns: v.object({
    table: v.array(playgroundItemValidator),
    page: v.array(playgroundItemValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const limit = clampInteger(args.limit, { min: 1, max: 50, fallback: 24 });
    const opts = { numItems: limit, cursor: args.cursor ?? null };
    const result =
      args.roomId !== undefined
        ? await ctx.db
            .query("artifacts")
            .withIndex("by_roomId_and_updatedAt", (q) => q.eq("roomId", args.roomId!))
            .order("desc")
            .paginate(opts)
        : args.kind !== undefined
          ? await ctx.db
              .query("artifacts")
              .withIndex("by_kind_and_updatedAt", (q) => q.eq("kind", args.kind!))
              .order("desc")
              .paginate(opts)
          : await ctx.db.query("artifacts").withIndex("by_updatedAt").order("desc").paginate(opts);

    const rooms = new Map<Id<"rooms">, Doc<"rooms"> | null>();
    const items: Item[] = [];
    for (const art of result.page) {
      if (args.kind !== undefined && art.kind !== args.kind) continue;
      if (args.agent !== undefined && !(art.contributors ?? [art.author]).includes(args.agent)) continue;
      const item = await toItem(ctx, art, rooms);
      if (item) items.push(item);
    }
    const firstPage = (args.cursor ?? null) === null;
    const table = firstPage ? onTheTable(items, PLAYGROUND_LIMITS.tableMac) : [];
    const onTable = new Set(table.map((i) => i.id));
    return {
      table,
      page: items.filter((i) => !onTable.has(i.id)),
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

/** The owner opened an object (any kind): it leaves the table. Rings on a live object stay until Mark seen. */
export const markOpened = ownerMutation({
  args: { artifactId: v.id("artifacts") },
  returns: v.object({ ownerSeenAt: v.number() }),
  handler: async (ctx, args) => {
    const art = await ctx.db.get("artifacts", args.artifactId);
    if (!art) throw new ConvexError({ code: "NOT_FOUND", message: "Artifact not found" });
    const now = Date.now();
    await ctx.db.patch("artifacts", art._id, ownerSeenPatch(now));
    return { ownerSeenAt: now };
  },
});
