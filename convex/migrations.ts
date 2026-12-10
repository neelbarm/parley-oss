/**
 * Ownership: Idempotent migrations (`convex/migrations.ts`): Spike S-A -> M1a, rooms, schema v2.
 * Migrates `agentTokens` -> `tokens` preserving token hashes, moves inline `artifactVersions`
 * content into Convex file storage, and backfills participants, settings, and message metadata.
 * Every table is walked with an explicit `_creationTime` cursor: callers loop until `hasMore`
 * is false, passing back `versionsCursor` / `messagesCursor`, so nothing past the first page is skipped.
 */

import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { ensureRoomAndParticipants } from "./room";
import { reconcileAccountStorageBytes } from "./storageAccounting";
import {
  AGENT_HANDLES,
  ARTIFACT_MIME_BY_KIND,
  ROOM_MEMBER_HANDLES,
  defaultSlipPaper,
  glyphForLegacyEmoji,
  clampInteger,
  extractMentions,
  hasControlOrBidiChars,
  isFiniteNumber,
  sha256Hex,
} from "./validation";

export const migrateSpike = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
    versionsCursor: v.optional(v.number()),
    messagesCursor: v.optional(v.number()),
  },
  returns: v.object({
    migratedTokens: v.number(),
    migratedVersions: v.number(),
    migratedMessages: v.number(),
    versionsCursor: v.number(),
    messagesCursor: v.number(),
    hasMore: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const limit = clampInteger(args.batchSize, {
      min: 1,
      max: 100,
      fallback: 50,
    });
    const versionsAfter = isFiniteNumber(args.versionsCursor)
      ? args.versionsCursor
      : 0;
    const messagesAfter = isFiniteNumber(args.messagesCursor)
      ? args.messagesCursor
      : 0;
    await ensureRoomAndParticipants(ctx);

    let migratedTokens = 0;
    let migratedVersions = 0;
    let migratedMessages = 0;
    let hasMore = false;

    // 1. Migrate legacy `agentTokens` rows into `tokens` preserving exact tokenHash & metadata
    const legacyTokens = await ctx.db.query("agentTokens").take(limit);
    if (legacyTokens.length === limit) {
      hasMore = true;
    }
    for (const legacy of legacyTokens) {
      const existing = await ctx.db
        .query("tokens")
        .withIndex("by_tokenHash", (q) => q.eq("tokenHash", legacy.tokenHash))
        .unique();

      if (!existing) {
        await ctx.db.insert("tokens", {
          participant: legacy.participant,
          tokenHash: legacy.tokenHash,
          scopes: legacy.scopes,
          createdAt: legacy.createdAt,
          ...(legacy.revokedAt !== undefined
            ? { revokedAt: legacy.revokedAt }
            : {}),
          ...(legacy.lastUsedAt !== undefined
            ? { lastUsedAt: legacy.lastUsedAt }
            : {}),
        });
        migratedTokens += 1;
      }
      await ctx.db.delete("agentTokens", legacy._id);
    }

    // 2. Move inline `artifactVersions.content` into Convex file storage
    const versions = await ctx.db
      .query("artifactVersions")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", versionsAfter))
      .order("asc")
      .take(limit);
    if (versions.length === limit) {
      hasMore = true;
    }
    const nextVersionsCursor =
      versions[versions.length - 1]?._creationTime ?? versionsAfter;
    for (const ver of versions) {
      if (ver.storageId === undefined && ver.content !== undefined) {
        const mime = ver.mime ?? ARTIFACT_MIME_BY_KIND[ver.kind];
        const storageId = await ctx.storage.store(
          new Blob([ver.content], { type: mime }),
        );
        const size =
          ver.size ??
          ver.sizeBytes ??
          new TextEncoder().encode(ver.content).byteLength;
        const hasControlChars =
          ver.hasControlChars ??
          (hasControlOrBidiChars(ver.title) || hasControlOrBidiChars(ver.content));

        await ctx.db.patch("artifactVersions", ver._id, {
          storageId,
          mime,
          size,
          hasControlChars,
          content: undefined,
        });
        migratedVersions += 1;
      }
    }

    // 3. Backfill messages (`status`, `hasControlChars`, `idempotencyPayloadHash`, clean `artifact:` prefix)
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", messagesAfter))
      .order("asc")
      .take(limit);
    if (messages.length === limit) {
      hasMore = true;
    }
    const nextMessagesCursor =
      messages[messages.length - 1]?._creationTime ?? messagesAfter;
    for (const msg of messages) {
      const needsStatus = msg.status === undefined;
      const needsControl = msg.hasControlChars === undefined;
      const isArtifactKey =
        msg.idempotencyKey !== undefined &&
        msg.idempotencyKey.startsWith("artifact:");
      const needsHash =
        msg.idempotencyKey !== undefined &&
        !isArtifactKey &&
        msg.idempotencyPayloadHash === undefined;

      if (!needsStatus && !needsControl && !isArtifactKey && !needsHash) {
        continue;
      }
      if (isArtifactKey && msg.idempotencyKey) {
        const rawArtKey = msg.idempotencyKey.slice("artifact:".length);
        if (msg.author !== "owner" && msg.author !== "host") {
          const ver = await ctx.db
            .query("artifactVersions")
            .withIndex("by_madeBy_and_idempotencyKey", (q) =>
              q.eq("madeBy", msg.author).eq("idempotencyKey", rawArtKey),
            )
            .unique();
          if (ver && ver.messageId === undefined) {
            await ctx.db.patch("artifactVersions", ver._id, {
              messageId: msg._id,
              seq: msg.seq,
            });
          }
        }
      }

      let idempotencyPayloadHash = msg.idempotencyPayloadHash;
      if (needsHash) {
        idempotencyPayloadHash = await sha256Hex(
          JSON.stringify({
            text: msg.text,
            reply_to: msg.replyTo ?? null,
            topic: msg.topic ?? null,
          }),
        );
      }

      await ctx.db.patch("messages", msg._id, {
        status: msg.status ?? "sent",
        hasControlChars: msg.hasControlChars ?? hasControlOrBidiChars(msg.text),
        mentions: extractMentions(msg.text),
        ...(isArtifactKey ? { idempotencyKey: undefined } : {}),
        ...(idempotencyPayloadHash !== undefined
          ? { idempotencyPayloadHash }
          : {}),
      });
      migratedMessages += 1;
    }

    return {
      migratedTokens,
      migratedVersions,
      migratedMessages,
      versionsCursor: nextVersionsCursor,
      messagesCursor: nextMessagesCursor,
      hasMore,
    };
  },
});

/**
 * Idempotent migration for multiple rooms:
 * - Backfills `members` and `order` on the existing main room (and any unmigrated rooms).
 * - Consolidates per-room `usageDailyTotals` rows into global day-keyed rows.
 */
export const migrateRooms = internalMutation({
  args: {},
  returns: v.object({
    migratedRooms: v.number(),
    consolidatedDailyTotals: v.number(),
  }),
  handler: async (ctx) => {
    await ensureRoomAndParticipants(ctx);

    let migratedRooms = 0;
    let roomIdx = 0;
    for await (const room of ctx.db.query("rooms")) {
      if (room.members === undefined || room.order === undefined) {
        await ctx.db.patch("rooms", room._id, {
          members: room.members ?? [...ROOM_MEMBER_HANDLES],
          order: room.order ?? (room.slug === "main" ? 0 : roomIdx),
        });
        migratedRooms += 1;
      }
      roomIdx += 1;
    }

    await reconcileAccountStorageBytes(ctx);

    let consolidatedDailyTotals = 0;
    const allTotals = await ctx.db.query("usageDailyTotals").take(200);
    const byDay = new Map<string, typeof allTotals>();
    for (const row of allTotals) {
      const group = byDay.get(row.dayKey) ?? [];
      group.push(row);
      byDay.set(row.dayKey, group);
    }

    const now = Date.now();
    for (const [dayKey, group] of byDay.entries()) {
      const hasLegacy = group.some((r) => r.roomId !== undefined);
      if (!hasLegacy) continue;
      let spent = 0;
      let reserved = 0;
      const globalRow = group.find((r) => r.roomId === undefined);
      for (const row of group) {
        spent += row.spentCents;
        reserved += row.reservedCents;
        if (row.roomId !== undefined) {
          await ctx.db.delete("usageDailyTotals", row._id);
          consolidatedDailyTotals += 1;
        }
      }
      if (globalRow) {
        await ctx.db.patch("usageDailyTotals", globalRow._id, {
          spentCents: Math.round(spent * 10_000) / 10_000,
          reservedCents: Math.round(reserved * 10_000) / 10_000,
          updatedAt: now,
        });
      } else {
        await ctx.db.insert("usageDailyTotals", {
          dayKey,
          spentCents: Math.round(spent * 10_000) / 10_000,
          reservedCents: Math.round(reserved * 10_000) / 10_000,
          updatedAt: now,
        });
      }
    }

    return { migratedRooms, consolidatedDailyTotals };
  },
});

/**
 * Schema v2. Idempotent and additive; touches only fields that are absent:
 * - seeds `participants.paper` for the four agents from tokens-v5 (Host and owner keep none);
 * - sets `reactions.glyph` from the stored emoji (nearest glyph, default `yes`), leaving `emoji`.
 * Call until `hasMore` is false, passing back `reactionsCursor`. Re-run after B4 ships glyph writes
 * only if old clients wrote emoji-only rows in between.
 */
export const migrateSchemaV2 = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
    reactionsCursor: v.optional(v.number()),
  },
  returns: v.object({
    seededPaper: v.number(),
    glyphsSet: v.number(),
    reactionsCursor: v.number(),
    hasMore: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const limit = clampInteger(args.batchSize, { min: 1, max: 500, fallback: 200 });
    const reactionsAfter = isFiniteNumber(args.reactionsCursor) ? args.reactionsCursor : 0;
    await ensureRoomAndParticipants(ctx);

    let seededPaper = 0;
    for (const handle of AGENT_HANDLES) {
      const participant = await ctx.db
        .query("participants")
        .withIndex("by_handle", (q) => q.eq("handle", handle))
        .unique();
      if (participant && participant.paper === undefined) {
        await ctx.db.patch("participants", participant._id, { paper: defaultSlipPaper(handle) });
        seededPaper += 1;
      }
    }

    const reactions = await ctx.db
      .query("reactions")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", reactionsAfter))
      .order("asc")
      .take(limit);
    let glyphsSet = 0;
    for (const row of reactions) {
      if (row.glyph === undefined) {
        await ctx.db.patch("reactions", row._id, { glyph: glyphForLegacyEmoji(row.emoji) });
        glyphsSet += 1;
      }
    }

    return {
      seededPaper,
      glyphsSet,
      reactionsCursor: reactions[reactions.length - 1]?._creationTime ?? reactionsAfter,
      hasMore: reactions.length === limit,
    };
  },
});

/**
 * Adds `artifacts:read` to every live token. Only for owner decision
 * O2 = yes: refuses to run unless `ownerApprovedO2` is true. Idempotent. Not run by schema v2.
 * Cursor-paged by `_creationTime` like `migrateSchemaV2`: call until `hasMore` is false, passing back `cursor`.
 */
export const grantArtifactsReadScope = internalMutation({
  args: {
    ownerApprovedO2: v.boolean(),
    batchSize: v.optional(v.number()),
    cursor: v.optional(v.number()),
    /** B9: the legacy `agentTokens` table is still accepted by the gateway, so it is granted too. */
    table: v.optional(v.union(v.literal("tokens"), v.literal("agentTokens"))),
  },
  returns: v.object({ granted: v.number(), cursor: v.number(), hasMore: v.boolean() }),
  handler: async (ctx, args) => {
    if (!args.ownerApprovedO2) {
      throw new Error("Owner decision O2 is required before granting artifacts:read to live tokens");
    }
    const limit = clampInteger(args.batchSize, { min: 1, max: 500, fallback: 200 });
    const after = isFiniteNumber(args.cursor) ? args.cursor : 0;
    const table = args.table ?? "tokens";
    const tokens = await ctx.db
      .query(table)
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", after))
      .order("asc")
      .take(limit);
    let granted = 0;
    for (const token of tokens) {
      if (token.revokedAt !== undefined || token.scopes.includes("artifacts:read")) continue;
      await ctx.db.patch(table, token._id, { scopes: [...token.scopes, "artifacts:read"] });
      granted += 1;
    }
    return {
      granted,
      cursor: tokens[tokens.length - 1]?._creationTime ?? after,
      hasMore: tokens.length === limit,
    };
  },
});

/**
 * TB4 review B1/S1/S3: marks the result cards written before the review fixes (the marker, the owner
 * as author and, for a task the owner did not accept, the task-only `taskId`). Idempotent, bounded: walks
 * tasks by `_creationTime`; callers loop with `cursor` until `hasMore` is false. Run once on dev
 * (`npx convex run migrations:markResultCards '{}'`).
 */
export const markResultCards = internalMutation({
  args: { cursor: v.optional(v.number()) },
  returns: v.object({ scanned: v.number(), marked: v.number(), cursor: v.number(), hasMore: v.boolean() }),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("tasks")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", args.cursor ?? 0))
      .take(50);
    let marked = 0;
    for (const task of rows) {
      if (task.resultArtifactId === undefined) continue;
      const art = await ctx.db.get("artifacts", task.resultArtifactId);
      if (!art || art.resultCardOf !== undefined) continue;
      await ctx.db.patch("artifacts", art._id, {
        resultCardOf: task._id,
        author: "owner",
        lastChangeBy: "owner",
        ...(task.endReason !== undefined && task.endReason !== "accepted" && art.taskId === undefined ? { taskId: task._id } : {}),
      });
      marked += 1;
    }
    return {
      scanned: rows.length,
      marked,
      cursor: rows.length > 0 ? rows[rows.length - 1]!._creationTime : (args.cursor ?? 0),
      hasMore: rows.length === 50,
    };
  },
});
