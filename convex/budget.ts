/**
 * Ownership: Read-only budget counters (`convex/budget.ts`) for `scripts/budget-report.mjs`
 *. Returns numbers only: row counts, approximate document bytes and storage
 * totals. Never returns ids, text or any other content. Internal; run with `npx convex run`.
 */

import { v } from "convex/values";
import type { TableNames } from "./_generated/dataModel";
import { internalQuery } from "./_generated/server";
import schema from "./schema";
import { getAccountStorageBytes } from "./storageAccounting";
import { countActiveTasks } from "./taskTurns";
import { DESK_KEYS, SCHEMA_V2_LIMITS } from "./validation";

/** Every table in the schema, in a stable order. */
export const BUDGET_TABLES = Object.keys(schema.tables).sort() as TableNames[];

/** A page reads at most this many documents and about this many bytes, well under Convex's per-query read limits. */
const MAX_DOCS_PER_CALL = 500;
const MAX_BYTES_PER_CALL = 4 * 1024 * 1024;
/** `_storage` rows are small and fixed-size, so a larger page is safe. */
const MAX_STORAGE_ROWS_PER_CALL = 4000;

/**
 * Walks the tables in `BUDGET_TABLES` order by creation time, reading at most `maxDocs` documents,
 * and about `maxBytes` of them (never more than 500 documents or 4 MB a page), and returns partial counts.
 * Call again with `next` until it is null, summing per table. A full report reads the whole database.
 */
export const countTables = internalQuery({
  args: {
    tableIndex: v.optional(v.number()),
    afterCreationTime: v.optional(v.number()),
    maxDocs: v.optional(v.number()),
    maxBytes: v.optional(v.number()),
  },
  returns: v.object({
    rows: v.array(v.object({ table: v.string(), count: v.number(), approxBytes: v.number() })),
    next: v.union(
      v.null(),
      v.object({ tableIndex: v.number(), afterCreationTime: v.number() }),
    ),
  }),
  handler: async (ctx, args) => {
    let budget = Math.min(Math.max(Math.floor(args.maxDocs ?? MAX_DOCS_PER_CALL), 1), MAX_DOCS_PER_CALL);
    let bytesLeft = Math.min(Math.max(Math.floor(args.maxBytes ?? MAX_BYTES_PER_CALL), 1), MAX_BYTES_PER_CALL);
    let tableIndex = Math.max(Math.floor(args.tableIndex ?? 0), 0);
    let after = args.afterCreationTime ?? -1;
    const rows: Array<{ table: string; count: number; approxBytes: number }> = [];

    while (tableIndex < BUDGET_TABLES.length && budget > 0 && bytesLeft > 0) {
      const table = BUDGET_TABLES[tableIndex]!;
      const docs = await ctx.db
        .query(table)
        .withIndex("by_creation_time", (q) => q.gt("_creationTime", after))
        .order("asc")
        .take(budget);
      let approxBytes = 0;
      let counted = 0;
      for (const doc of docs) {
        // Always count at least one document so a page makes progress; stop once the byte budget is spent.
        if (counted > 0 && bytesLeft <= 0) break;
        const size = JSON.stringify(doc).length;
        approxBytes += size;
        bytesLeft -= size;
        counted += 1;
      }
      rows.push({ table, count: counted, approxBytes });
      budget -= counted;
      if (counted > 0 && (budget === 0 || bytesLeft <= 0 || counted < docs.length)) {
        return { rows, next: { tableIndex, afterCreationTime: docs[counted - 1]!._creationTime } };
      }
      tableIndex += 1;
      after = -1;
    }
    return {
      rows,
      next: tableIndex < BUDGET_TABLES.length ? { tableIndex, afterCreationTime: -1 } : null,
    };
  },
});

/** One page of `_storage` totals (count and bytes). */
export const storageTotals = internalQuery({
  args: { afterCreationTime: v.optional(v.number()) },
  returns: v.object({
    count: v.number(),
    bytes: v.number(),
    nextCreationTime: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, args) => {
    const rows = await ctx.db.system
      .query("_storage")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", args.afterCreationTime ?? -1))
      .order("asc")
      .take(MAX_STORAGE_ROWS_PER_CALL);
    let bytes = 0;
    for (const row of rows) bytes += row.size;
    return {
      count: rows.length,
      bytes,
      nextCreationTime: rows.length === MAX_STORAGE_ROWS_PER_CALL ? rows[rows.length - 1]!._creationTime : null,
    };
  },
});

/** Budget facts that need an index rather than a full count. */
export const facts = internalQuery({
  args: {},
  returns: v.object({
    accountCounterBytes: v.number(),
    deskPosts: v.array(v.object({ desk: v.string(), count: v.number() })),
    deskPostsKept: v.number(),
    // Tasks TB2: running, waiting on the owner or in review (by index, at most 3 reads of 4 rows).
    activeTasks: v.number(),
  }),
  handler: async (ctx) => {
    const deskPosts = [];
    for (const desk of DESK_KEYS) {
      const rows = await ctx.db
        .query("deskPosts")
        .withIndex("by_desk_and_createdAt", (q) => q.eq("desk", desk))
        .take(1000);
      deskPosts.push({ desk, count: rows.length });
    }
    return {
      accountCounterBytes: await getAccountStorageBytes(ctx),
      deskPosts,
      deskPostsKept: SCHEMA_V2_LIMITS.deskPostsKept,
      activeTasks: await countActiveTasks(ctx),
    };
  },
});
