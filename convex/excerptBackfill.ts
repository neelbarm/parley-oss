/**
 * Ownership: One-off backfill of the stored agent excerpts (`convex/excerptBackfill.ts`), B9 C2.
 * Text versions written before the `agentExcerpts` table have no excerpt, so an agent read of them
 * would read the whole stored file. This walks `artifactVersions` by creation time in small batches
 * and writes the first 50 KB (cut back to a whole character) for each text version that has none and
 * has something to read: a version with no content and no stored file, or whose stored file is gone, is
 * counted (`noContent`, `missingBlob`) and left without one. Running it again skips a version that
 * already has an excerpt, so a second run writes nothing new. The walk resumes after the last
 * `_creationTime` it saw, so a version created later is picked up by a later run, and one that shares the
 * exact `_creationTime` of the last row on a page is not visited. A mutation cannot read file storage, so
 * the blob reads are an action that hands each excerpt to a mutation.
 * Run: `npx convex run excerptBackfill:run`.
 */

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation } from "./_generated/server";
import { AGENT_CONTENT_MAX_BYTES, AGENT_TEXT_KINDS, cutUtf8, cutUtf8Bytes } from "./agentExcerpts";

const PAGE = 40;

type PageResult = {
  next: number | null;
  scanned: number;
  nonText: number;
  alreadyHad: number;
  wroteInline: number;
  noContent: number;
  needsBlob: Array<{ versionId: Id<"artifactVersions">; storageId: Id<"_storage"> }>;
};

const needsBlobValidator = v.object({ versionId: v.id("artifactVersions"), storageId: v.id("_storage") });

/**
 * One page of versions after `cursor` (a `_creationTime`): inline text versions get their excerpt
 * here; stored ones are returned for the action to read.
 */
export const page = internalMutation({
  args: { cursor: v.number() },
  returns: v.object({
    next: v.union(v.number(), v.null()),
    scanned: v.number(),
    nonText: v.number(),
    alreadyHad: v.number(),
    wroteInline: v.number(),
    noContent: v.number(),
    needsBlob: v.array(needsBlobValidator),
  }),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("artifactVersions")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", args.cursor))
      .take(PAGE);
    const out = { scanned: rows.length, nonText: 0, alreadyHad: 0, wroteInline: 0, noContent: 0, needsBlob: [] as Array<{ versionId: Id<"artifactVersions">; storageId: Id<"_storage"> }> };
    for (const r of rows) {
      if (!AGENT_TEXT_KINDS.has(r.kind)) {
        out.nonText += 1;
        continue;
      }
      const had = await ctx.db.query("agentExcerpts").withIndex("by_versionId", (q) => q.eq("versionId", r._id)).unique();
      if (had) {
        out.alreadyHad += 1;
        continue;
      }
      if (r.content !== undefined) {
        const cut = cutUtf8(r.content, AGENT_CONTENT_MAX_BYTES);
        await ctx.db.insert("agentExcerpts", { versionId: r._id, text: cut.text, truncated: cut.truncated });
        out.wroteInline += 1;
      } else if (r.storageId !== undefined) {
        out.needsBlob.push({ versionId: r._id, storageId: r.storageId });
      } else {
        out.noContent += 1;
      }
    }
    return { next: rows.length === PAGE ? rows[rows.length - 1]!._creationTime : null, ...out };
  },
});

/** Stores one excerpt unless the version already has one or is gone (the check and the insert are one mutation, so a second call finds the first's row). */
export const write = internalMutation({
  args: { versionId: v.id("artifactVersions"), text: v.string(), truncated: v.boolean() },
  returns: v.union(v.literal("written"), v.literal("exists"), v.literal("gone")),
  handler: async (ctx, args) => {
    if ((await ctx.db.get("artifactVersions", args.versionId)) === null) return "gone";
    const had = await ctx.db.query("agentExcerpts").withIndex("by_versionId", (q) => q.eq("versionId", args.versionId)).unique();
    if (had) return "exists";
    await ctx.db.insert("agentExcerpts", { versionId: args.versionId, text: args.text, truncated: args.truncated });
    return "written";
  },
});

/**
 * Walks the versions after `cursor` (from the start when omitted), up to `maxPages` pages, and reports
 * what it did. `next` is where to resume; it is null only when the walk reached the end of the table.
 */
export const run = internalAction({
  args: { cursor: v.optional(v.number()), maxPages: v.optional(v.number()) },
  returns: v.object({
    scanned: v.number(),
    nonText: v.number(),
    alreadyHad: v.number(),
    wroteInline: v.number(),
    wroteBlob: v.number(),
    missingBlob: v.number(),
    noContent: v.number(),
    next: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, args) => {
    const total = { scanned: 0, nonText: 0, alreadyHad: 0, wroteInline: 0, wroteBlob: 0, missingBlob: 0, noContent: 0 };
    let cursor: number | null = args.cursor ?? 0;
    for (let i = 0; cursor !== null && i < (args.maxPages ?? 10_000); i += 1) {
      const res: PageResult = await ctx.runMutation(internal.excerptBackfill.page, { cursor });
      total.scanned += res.scanned;
      total.nonText += res.nonText;
      total.alreadyHad += res.alreadyHad;
      total.wroteInline += res.wroteInline;
      total.noContent += res.noContent;
      for (const item of res.needsBlob) {
        const blob = await ctx.storage.get(item.storageId);
        if (blob === null) {
          total.missingBlob += 1;
          continue;
        }
        // At most 50 KB plus a character's worth of bytes is read out of the blob.
        const bytes = new Uint8Array(await blob.slice(0, AGENT_CONTENT_MAX_BYTES + 4).arrayBuffer());
        const text = cutUtf8Bytes(bytes, AGENT_CONTENT_MAX_BYTES);
        const outcome = await ctx.runMutation(internal.excerptBackfill.write, { versionId: item.versionId, text, truncated: blob.size > AGENT_CONTENT_MAX_BYTES });
        if (outcome === "written") total.wroteBlob += 1;
        else if (outcome === "exists") total.alreadyHad += 1;
      }
      cursor = res.next;
    }
    return { ...total, next: cursor };
  },
});

