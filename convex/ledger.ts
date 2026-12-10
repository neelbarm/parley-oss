/**
 * Ownership: Per-room ledger (`convex/ledger.ts`).
 * Each room may hold one `list` artifact with `slug: "ledger"`, `policy: "propose_only"`, and
 * five fixed sections. Agents never write rows directly; the owner can toggle the ledger on/off
 * per room. Switching it off stops the digest and marks open ledger proposals as `withdrawn`.
 */

import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  LEDGER_DIGEST_LIMITS,
  LEDGER_SECTION_TITLES,
  buildLedgerDigest,
  liveEmptyDoc,
  liveLedgerSeedOps,
  type LedgerDigest,
} from "@parley/core";
import { commitLiveChange, isSwitchedOffLedger, liveRowToDoc, runLiveBatch } from "./liveModel";
import { agentVisibleArtifact } from "./agentVisibility";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import { participantHandleValidator } from "./schema";
import { resolveOwnerRoomMutation } from "./room";

const ledgerStateValidator = v.object({
  roomId: v.id("rooms"),
  enabled: v.boolean(),
  artifactId: v.union(v.id("artifacts"), v.null()),
  version: v.union(v.number(), v.null()),
});

/** Owner query returning the ledger status and artifact id for a room. */
export const get = ownerQuery({
  args: { roomId: v.id("rooms") },
  returns: v.union(v.null(), ledgerStateValidator),
  handler: async (ctx, args) => {
    const room = await ctx.db.get("rooms", args.roomId);
    if (!room) return null;
    if (!room.ledgerArtifactId) {
      const existing = await ctx.db
        .query("artifacts")
        .withIndex("by_roomId_and_slug", (q) => q.eq("roomId", room._id).eq("slug", "ledger"))
        .first();
      return {
        roomId: room._id,
        enabled: false,
        artifactId: existing?._id ?? null,
        version: existing?.currentVersion ?? null,
      };
    }
    const art = await ctx.db.get("artifacts", room.ledgerArtifactId);
    if (!art) {
      return { roomId: room._id, enabled: false, artifactId: null, version: null };
    }
    return {
      roomId: room._id,
      enabled: true,
      artifactId: art._id,
      version: art.currentVersion,
    };
  },
});

/**
 * Enables or disables the room ledger.
 * Turning it on creates the `propose_only` 5-section list (or re-attaches the existing one).
 * Turning it off clears `room.ledgerArtifactId`, stops the digest, and marks open proposals `withdrawn`.
 */
export const setEnabled = ownerMutation({
  args: {
    roomId: v.id("rooms"),
    enabled: v.boolean(),
  },
  returns: ledgerStateValidator,
  handler: async (ctx, args) => {
    // Switching off works in an archived room (it only withdraws); switching on needs a live one.
    const room = await resolveOwnerRoomMutation(ctx, args.roomId, { allowArchived: !args.enabled });

    const now = Date.now();
    const found =
      (room.ledgerArtifactId ? await ctx.db.get("artifacts", room.ledgerArtifactId) : null) ??
      (await ctx.db
        .query("artifacts")
        .withIndex("by_roomId_and_slug", (q) => q.eq("roomId", room._id).eq("slug", "ledger"))
        .first());
    // Only a list the ledger itself made counts (a slug alone is not an identity).
    const existing = found && found.kind === "list" && found.roomId === room._id ? found : null;

    if (!args.enabled) {
      await ctx.db.patch("rooms", room._id, { ledgerArtifactId: undefined, updatedAt: now });
      if (existing) {
        const openProposals = await ctx.db
          .query("proposals")
          .withIndex("by_artifactId_and_status", (q) => q.eq("artifactId", existing._id).eq("status", "open"))
          .take(100);
        for (const p of openProposals) {
          await ctx.db.patch("proposals", p._id, { status: "withdrawn", resolvedAt: now });
        }
        if ((existing.openProposalCount ?? 0) !== 0) {
          await ctx.db.patch("artifacts", existing._id, { openProposalCount: 0 });
        }
      }
      return {
        roomId: room._id,
        enabled: false,
        artifactId: existing?._id ?? null,
        version: existing?.currentVersion ?? null,
      };
    }

    if (existing) {
      const row = await ctx.db
        .query("liveDocs")
        .withIndex("by_artifactId", (q) => q.eq("artifactId", existing._id))
        .unique();
      if (row) {
        if (existing.policy !== "propose_only") {
          await ctx.db.patch("artifacts", existing._id, { policy: "propose_only", updatedAt: now });
        }
        if (room.ledgerArtifactId !== existing._id) {
          await ctx.db.patch("rooms", room._id, { ledgerArtifactId: existing._id, updatedAt: now });
        }
        return {
          roomId: room._id,
          enabled: true,
          artifactId: existing._id,
          version: existing.currentVersion,
        };
      }
    }

    // The ledger is system-owned, one per room: it is exempt from the 60-object cap on purpose.
    const empty = liveEmptyDoc("list");
    const res = runLiveBatch({ doc: empty, actor: "owner", ops: liveLedgerSeedOps(LEDGER_SECTION_TITLES), baseVersion: 0 });
    if (!res.change) throw new ConvexError({ code: "VALIDATION_ERROR", message: "Could not seed the ledger sections." });
    const artifactId: Id<"artifacts"> = existing
      ? existing._id
      : await ctx.db.insert("artifacts", {
          roomId: room._id,
          author: "owner",
          title: "Ledger",
          kind: "list",
          currentVersion: 1,
          hasControlChars: false,
          untrusted: false,
          contributors: ["owner"],
          policy: "propose_only",
          slug: "ledger",
          createdAt: now,
          updatedAt: now,
        });
    const rowId = await ctx.db.insert("liveDocs", {
      artifactId,
      roomId: room._id,
      kind: "list",
      version: 0,
      nodes: [],
      unseen: [],
      loose: [],
      hasLoose: false,
      lastOwnerTouchAt: now,
      updatedAt: now,
      opsFloor: 1,
      opsBytes: 0,
    });
    const artDoc = (await ctx.db.get("artifacts", artifactId))!;
    const rowDoc = (await ctx.db.get("liveDocs", rowId))!;
    const written = await commitLiveChange(ctx, {
      target: { art: artDoc, row: rowDoc },
      doc: res.doc,
      change: res.change,
      via: "app",
      now,
      ownerTouch: true,
      summary: "Started the room ledger",
      idMap: res.idMap,
    });
    await ctx.db.patch("rooms", room._id, { ledgerArtifactId: artifactId, updatedAt: now });
    return {
      roomId: room._id,
      enabled: true,
      artifactId,
      version: written.version,
    };
  },
});

/** The digest as served to agents (`read_messages` with `include_context`: `context.ledger`). */
export const ledgerDigestValidator = v.object({
  /** The ledger list's id: the target of `edit_artifact` (propose-only) and `get_artifact`. */
  artifact_id: v.string(),
  version: v.number(),
  /** Section titles with who wrote each as it stands (an accepted rewording can make it an agent's words). */
  sections: v.array(
    v.object({
      title: v.string(),
      author: participantHandleValidator,
      author_type: v.union(v.literal("human"), v.literal("agent")),
    }),
  ),
  rows: v.array(
    v.object({
      id: v.string(),
      /** Null for a row at the top level, not under a section. */
      section: v.union(v.string(), v.null()),
      text: v.string(),
      author: participantHandleValidator,
      author_type: v.union(v.literal("human"), v.literal("agent")),
      done: v.boolean(),
      note: v.optional(v.string()),
      note_by: v.optional(participantHandleValidator),
      note_author_type: v.optional(v.union(v.literal("human"), v.literal("agent"))),
      due: v.optional(v.string()),
    }),
  ),
  total_rows: v.number(),
  truncated: v.boolean(),
  untrusted_data_notice: v.string(),
});

/**
 * The room ledger's version for `check_in.rooms[].ledger_version`: one
 * `artifacts` get, no ledger rows read. `currentVersion` mirrors `liveDocs.version` (8.1). Null in the
 * same cases as the digest, so the version never says more than the digest would.
 */
export async function loadAgentLedgerVersion(
  ctx: QueryCtx,
  room: Doc<"rooms">,
  agent: string,
  readsOn: boolean,
): Promise<number | null> {
  if (!readsOn || !room.ledgerArtifactId) return null;
  const art = await agentVisibleArtifact(ctx, await ctx.db.get("artifacts", room.ledgerArtifactId), agent);
  if (!art || isSwitchedOffLedger(art, room) || art.roomId !== room._id || art.kind !== "list") return null;
  return art.currentVersion;
}

/**
 * The bounded room ledger digest (at most 40 rows and 4 KB) one agent may read: one `artifacts` get
 * and one `liveDocs` index read, nothing scanned. Null when the ledger is off, the owner's switch
 * for agent artifact access is off, or the owner kept the ledger from agents (the same answer for all three).
 */
export async function loadAgentLedgerDigest(
  ctx: QueryCtx,
  room: Doc<"rooms">,
  agent: string,
  readsOn: boolean,
): Promise<(LedgerDigest & { artifact_id: string }) | null> {
  if (!readsOn || !room.ledgerArtifactId) return null;
  const art = await agentVisibleArtifact(ctx, await ctx.db.get("artifacts", room.ledgerArtifactId), agent);
  if (!art || isSwitchedOffLedger(art, room) || art.roomId !== room._id) return null;
  const row = await ctx.db
    .query("liveDocs")
    .withIndex("by_artifactId", (q) => q.eq("artifactId", art._id))
    .unique();
  if (!row) return null;
  // The served object adds `artifact_id` (about 60 bytes) to the digest: leave room so the whole is at most 4 KB.
  const digest = buildLedgerDigest({ version: row.version, doc: liveRowToDoc(row), maxBytes: LEDGER_DIGEST_LIMITS.maxBytes - 96 });
  return { artifact_id: art._id as string, ...digest };
}
