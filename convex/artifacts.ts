/**
 * Ownership: Session-checked Owner API for listing/getting artifacts, pins (<= 4),
 * checklist ticks (persisting across versions), and internal version file lookup (`convex/artifacts.ts`).
 */

import { ConvexError, v } from "convex/values";
import { deleteAgentExcerpt, writeAgentExcerpt } from "./agentExcerpts";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { ownerAction, ownerMutation, ownerQuery } from "./ownerGuard";
import { ensureRoomAndParticipants, getGlobalSettings, getRoomSettings, resolveOwnerRoomMutation, resolveOwnerRoomQuery } from "./room";
import { allArtifactKindValidator, artifactPolicyValidator, participantHandleValidator } from "./schema";
import {
  getFileSigningSecret,
  getSiteBaseUrl,
  signScopedToken,
} from "./signedTokens";
import {
  checkAccountStorageHeadroom,
  deleteStorageIfUnreferenced,
  recordRoomStorageDelta,
} from "./storageAccounting";
import { PLAYGROUND_LIMITS, THUMB_KINDS, sniffThumbBytes } from "@parley/core";
import { documentVersionPatch } from "./playgroundModel";
import {
  ARTIFACT_MIME_BY_KIND,
  MAX_ARTIFACT_VERSIONS_KEPT,
  MAX_PINS,
  signedFileTtlMs,
  clampInteger,
  hasControlOrBidiChars,
  isValidWaveform,
} from "./validation";

/** Per-version preview metadata (additive): sizes, durations, dimensions, page count, waveform. */
const versionPreviewValidator = v.object({
  bytes: v.number(),
  mime: v.string(),
  durationMs: v.union(v.number(), v.null()),
  width: v.union(v.number(), v.null()),
  height: v.union(v.number(), v.null()),
  pageCount: v.union(v.number(), v.null()),
  waveform: v.union(v.array(v.number()), v.null()),
});

const artifactSummaryValidator = v.object({
  id: v.id("artifacts"),
  roomId: v.id("rooms"),
  author: participantHandleValidator,
  title: v.string(),
  kind: allArtifactKindValidator,
  currentVersion: v.number(),
  filedBy: v.union(participantHandleValidator, v.null()),
  ticks: v.record(v.string(), v.boolean()),
  slug: v.union(v.string(), v.null()),
  pinOrder: v.union(v.number(), v.null()),
  hasControlChars: v.boolean(),
  createdAt: v.number(),
  updatedAt: v.number(),
  /** Kept from agents ("Keep from agents"), so a card can show the mark without an access read per object. */
  ownerOnly: v.optional(v.boolean()),
  /** TB4: set on a task's result card (Parley's, author stored as the owner); the task it folds. Absent on every other artifact. */
  resultCardOf: v.optional(v.id("tasks")),
  /** Preview metadata of the current version (null when that version row is missing). */
  preview: v.optional(v.union(versionPreviewValidator, v.null())),
});

const artifactVersionMetaValidator = v.object({
  id: v.id("artifactVersions"),
  artifactId: v.id("artifacts"),
  n: v.number(),
  kind: allArtifactKindValidator,
  title: v.string(),
  mime: v.string(),
  size: v.number(),
  sha256: v.string(),
  madeBy: participantHandleValidator,
  url: v.union(v.string(), v.null()),
  hasStorage: v.boolean(),
  hasControlChars: v.boolean(),
  createdAt: v.number(),
  preview: v.optional(versionPreviewValidator),
});

function serializeVersionPreview(ver: Doc<"artifactVersions">) {
  return {
    bytes: ver.size ?? ver.sizeBytes ?? 0,
    mime: ver.mime ?? ARTIFACT_MIME_BY_KIND[ver.kind],
    durationMs: ver.durationMs ?? null,
    width: ver.width ?? null,
    height: ver.height ?? null,
    pageCount: ver.pageCount ?? null,
    waveform: ver.waveform ?? null,
  };
}

async function getCurrentVersionPreview(ctx: QueryCtx, art: Doc<"artifacts">) {
  const ver = await ctx.db
    .query("artifactVersions")
    .withIndex("by_artifactId_and_n", (q) =>
      q.eq("artifactId", art._id).eq("n", art.currentVersion),
    )
    .first();
  return ver ? serializeVersionPreview(ver) : null;
}

function serializeArtifact(
  art: Doc<"artifacts">,
  pinOrder: number | null,
  preview: ReturnType<typeof serializeVersionPreview> | null = null,
) {
  return {
    id: art._id,
    roomId: art.roomId,
    author: art.author,
    title: art.title,
    kind: art.kind,
    currentVersion: art.currentVersion,
    filedBy: art.filedBy ?? null,
    ticks: art.ticks ?? {},
    slug: art.slug ?? null,
    pinOrder,
    hasControlChars: art.hasControlChars ?? hasControlOrBidiChars(art.title),
    createdAt: art.createdAt,
    updatedAt: art.updatedAt,
    ownerOnly: art.ownerOnly === true,
    ...(art.resultCardOf !== undefined ? { resultCardOf: art.resultCardOf } : {}),
    preview,
  };
}

function serializeVersionMeta(ver: Doc<"artifactVersions">) {
  return {
    id: ver._id,
    artifactId: ver.artifactId,
    n: ver.n,
    kind: ver.kind,
    title: ver.title,
    mime: ver.mime ?? ARTIFACT_MIME_BY_KIND[ver.kind],
    size: ver.size ?? ver.sizeBytes ?? 0,
    sha256: ver.sha256,
    madeBy: ver.madeBy,
    url: ver.url ?? null,
    hasStorage: ver.storageId !== undefined || ver.content !== undefined,
    hasControlChars:
      ver.hasControlChars ?? hasControlOrBidiChars(ver.title),
    createdAt: ver.createdAt,
    preview: serializeVersionPreview(ver),
  };
}

export const list = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
    kind: v.optional(allArtifactKindValidator),
    author: v.optional(participantHandleValidator),
    limit: v.optional(v.number()),
  },
  returns: v.array(artifactSummaryValidator),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    if (!room) return [];

    const limit = clampInteger(args.limit, { min: 1, max: 100, fallback: 50 });
    const pins = await ctx.db
      .query("pins")
      .withIndex("by_roomId_and_order", (q) => q.eq("roomId", room._id))
      .take(MAX_PINS);
    const pinMap = new Map(pins.map((p) => [p.artifactId, p.order]));

    const rows =
      args.kind !== undefined
        ? await ctx.db
            .query("artifacts")
            .withIndex("by_roomId_and_kind", (q) =>
              q.eq("roomId", room._id).eq("kind", args.kind!),
            )
            .order("desc")
            .take(limit)
        : await ctx.db
            .query("artifacts")
            .withIndex("by_roomId_and_updatedAt", (q) =>
              q.eq("roomId", room._id),
            )
            .order("desc")
            .take(limit);

    const filtered =
      args.author !== undefined
        ? rows.filter((r) => r.author === args.author)
        : rows;

    return await Promise.all(
      filtered.map(async (art) =>
        serializeArtifact(
          art,
          pinMap.get(art._id) ?? null,
          await getCurrentVersionPreview(ctx, art),
        ),
      ),
    );
  },
});

export const get = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
    artifactId: v.id("artifacts"),
  },
  returns: v.union(
    v.null(),
    v.object({
      artifact: artifactSummaryValidator,
      versions: v.array(artifactVersionMetaValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    if (!room) return null;

    const art = await ctx.db.get("artifacts", args.artifactId);
    if (!art || art.roomId !== room._id) {
      return null;
    }

    const pin = await ctx.db
      .query("pins")
      .withIndex("by_roomId_and_artifactId", (q) =>
        q.eq("roomId", room._id).eq("artifactId", art._id),
      )
      .unique();

    const versions = await ctx.db
      .query("artifactVersions")
      .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id))
      .order("desc")
      .take(10);

    const current = versions.find((ver) => ver.n === art.currentVersion);
    return {
      artifact: serializeArtifact(
        art,
        pin?.order ?? null,
        current ? serializeVersionPreview(current) : await getCurrentVersionPreview(ctx, art),
      ),
      versions: versions.map(serializeVersionMeta),
    };
  },
});

export const getBySlug = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
    slug: v.string(),
  },
  returns: v.union(
    v.null(),
    v.object({
      artifact: artifactSummaryValidator,
      versions: v.array(artifactVersionMetaValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    if (!room) return null;

    const art = await ctx.db
      .query("artifacts")
      .withIndex("by_roomId_and_slug", (q) =>
        q.eq("roomId", room._id).eq("slug", args.slug),
      )
      .unique();
    if (!art) return null;

    const pin = await ctx.db
      .query("pins")
      .withIndex("by_roomId_and_artifactId", (q) =>
        q.eq("roomId", room._id).eq("artifactId", art._id),
      )
      .unique();

    const versions = await ctx.db
      .query("artifactVersions")
      .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id))
      .order("desc")
      .take(10);

    const current = versions.find((ver) => ver.n === art.currentVersion);
    return {
      artifact: serializeArtifact(
        art,
        pin?.order ?? null,
        current ? serializeVersionPreview(current) : await getCurrentVersionPreview(ctx, art),
      ),
      versions: versions.map(serializeVersionMeta),
    };
  },
});

export const listPins = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
  },
  returns: v.array(artifactSummaryValidator),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    if (!room) return [];

    const pins = await ctx.db
      .query("pins")
      .withIndex("by_roomId_and_order", (q) => q.eq("roomId", room._id))
      .order("asc")
      .take(MAX_PINS);

    const out = [];
    for (const p of pins) {
      const art = await ctx.db.get("artifacts", p.artifactId);
      if (art && art.roomId === room._id) {
        out.push(serializeArtifact(art, p.order, await getCurrentVersionPreview(ctx, art)));
      }
    }
    return out;
  },
});

export const pin = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    artifactId: v.id("artifacts"),
  },
  returns: v.object({
    pinned: v.boolean(),
    order: v.number(),
  }),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);

    const art = await ctx.db.get("artifacts", args.artifactId);
    if (!art || art.roomId !== room._id) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Artifact not found in room",
      });
    }

    const existing = await ctx.db
      .query("pins")
      .withIndex("by_roomId_and_artifactId", (q) =>
        q.eq("roomId", room._id).eq("artifactId", args.artifactId),
      )
      .unique();
    if (existing) {
      return { pinned: true, order: existing.order };
    }

    const allPins = await ctx.db
      .query("pins")
      .withIndex("by_roomId_and_order", (q) => q.eq("roomId", room._id))
      .order("asc")
      .take(MAX_PINS + 1);

    if (allPins.length >= MAX_PINS) {
      throw new ConvexError({
        code: "MAX_PINS_REACHED",
        message: `At most ${MAX_PINS} artifacts can be pinned at once`,
      });
    }

    const order = allPins.length;
    await ctx.db.insert("pins", {
      roomId: room._id,
      artifactId: args.artifactId,
      order,
      createdAt: Date.now(),
    });
    return { pinned: true, order };
  },
});

export const unpin = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    artifactId: v.id("artifacts"),
  },
  returns: v.object({
    unpinned: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);

    const existing = await ctx.db
      .query("pins")
      .withIndex("by_roomId_and_artifactId", (q) =>
        q.eq("roomId", room._id).eq("artifactId", args.artifactId),
      )
      .unique();

    if (!existing) {
      return { unpinned: false };
    }

    await ctx.db.delete("pins", existing._id);

    const remaining = await ctx.db
      .query("pins")
      .withIndex("by_roomId_and_order", (q) => q.eq("roomId", room._id))
      .order("asc")
      .take(MAX_PINS + 1);

    for (let i = 0; i < remaining.length; i += 1) {
      const p = remaining[i]!;
      if (p.order !== i) {
        await ctx.db.patch("pins", p._id, { order: i });
      }
    }

    return { unpinned: true };
  },
});

/**
 * "Keep from agents" (O2): while on, no agent path lists, reads, edits or is told
 * about the artifact (it answers exactly as a missing id). An open proposal stays answerable by
 * the owner (D2 ruling 2); nothing new can arrive. Works on every kind.
 */
export const setKeepFromAgents = ownerMutation({
  args: { artifactId: v.id("artifacts"), keep: v.boolean() },
  returns: v.object({ keepFromAgents: v.boolean() }),
  handler: async (ctx, args) => {
    const art = await ctx.db.get("artifacts", args.artifactId);
    if (!art) throw new ConvexError({ code: "NOT_FOUND", message: "Artifact not found" });
    if ((art.ownerOnly === true) !== args.keep) {
      await ctx.db.patch("artifacts", art._id, { ownerOnly: args.keep ? true : undefined });
    }
    return { keepFromAgents: args.keep };
  },
});

/** Whether agents may list and read artifacts at all (`list_artifacts`, `get_artifact`). Default off. */
export const agentReadsEnabled = ownerQuery({
  args: {},
  returns: v.object({ enabled: v.boolean() }),
  handler: async (ctx) => ({ enabled: (await getGlobalSettings(ctx))?.agentArtifactReadsEnabled === true }),
});

/** Turns agent artifact reads on or off for every agent (the scope stays; this switch is the gate). */
export const setAgentReadsEnabled = ownerMutation({
  args: { enabled: v.boolean() },
  returns: v.object({ enabled: v.boolean() }),
  handler: async (ctx, args) => {
    const main = await ensureRoomAndParticipants(ctx);
    const settings = await getRoomSettings(ctx, main._id);
    if (!settings) throw new ConvexError({ code: "NOT_FOUND", message: "Settings row missing" });
    await ctx.db.patch("settings", settings._id, { agentArtifactReadsEnabled: args.enabled, updatedAt: Date.now() });
    return { enabled: args.enabled };
  },
});

/** Whether an artifact is kept from agents, and its agent policy (documents included; `live.get` has both too). */
export const agentAccess = ownerQuery({
  args: { artifactId: v.id("artifacts") },
  returns: v.union(
    v.null(),
    v.object({ keepFromAgents: v.boolean(), policy: artifactPolicyValidator }),
  ),
  handler: async (ctx, args) => {
    const art = await ctx.db.get("artifacts", args.artifactId);
    if (!art) return null;
    return { keepFromAgents: art.ownerOnly === true, policy: art.policy ?? "open" };
  },
});

export const tickChecklistItem = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    artifactId: v.id("artifacts"),
    itemId: v.string(),
    done: v.boolean(),
  },
  returns: v.object({
    artifactId: v.id("artifacts"),
    ticks: v.record(v.string(), v.boolean()),
  }),
  handler: async (ctx, args) => {
    const trimmedId = args.itemId.trim();
    if (
      trimmedId.length === 0 ||
      trimmedId.length > 80 ||
      trimmedId.startsWith("$") ||
      trimmedId.startsWith("_")
    ) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Invalid checklist itemId",
      });
    }

    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const art = await ctx.db.get("artifacts", args.artifactId);
    if (!art || art.roomId !== room._id) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Artifact not found in room",
      });
    }

    const nextTicks = {
      ...(art.ticks ?? {}),
      [trimmedId]: args.done,
    };
    await ctx.db.patch("artifacts", art._id, {
      ticks: nextTicks,
      updatedAt: Date.now(),
    });

    return {
      artifactId: art._id,
      ticks: nextTicks,
    };
  },
});

/**
 * Saves a client-computed waveform (48 ints, 0-255) on an audio version that has none yet.
 * Owner only, write-once: a second save (or a server-computed WAV waveform) is left untouched.
 */
export const saveWaveform = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    versionId: v.id("artifactVersions"),
    peaks: v.array(v.number()),
  },
  returns: v.object({ saved: v.boolean() }),
  handler: async (ctx, args) => {
    if (!isValidWaveform(args.peaks)) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "peaks must be exactly 48 integers between 0 and 255",
      });
    }
    const room = await resolveOwnerRoomMutation(ctx, args.roomId, { allowArchived: true });
    const ver = await ctx.db.get("artifactVersions", args.versionId);
    const art = ver ? await ctx.db.get("artifacts", ver.artifactId) : null;
    if (!ver || !art || art.roomId !== room._id) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Artifact version not found in room" });
    }
    if (ver.kind !== "audio") {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Waveforms can only be saved on audio versions",
      });
    }
    if (ver.waveform !== undefined) {
      return { saved: false };
    }
    await ctx.db.patch("artifactVersions", ver._id, { waveform: args.peaks });
    return { saved: true };
  },
});

/** One-step undo to the previous artifact version (creates version N+1 with the prior content). */
export const revert = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    artifactId: v.id("artifacts"),
  },
  returns: v.object({
    artifactId: v.id("artifacts"),
    currentVersion: v.number(),
    revertedFromVersion: v.number(),
    restoredVersion: v.number(),
  }),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const art = await ctx.db.get("artifacts", args.artifactId);
    if (!art || art.roomId !== room._id) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Artifact not found in room",
      });
    }

    if (art.kind === "map" || art.kind === "board" || art.kind === "list") {
      throw new ConvexError({
        code: "CANNOT_REVERT",
        message: "Maps, boards and lists use live.restore (Restore this), not revert",
      });
    }

    const recent = await ctx.db
      .query("artifactVersions")
      .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id))
      .order("desc")
      .take(2);

    if (recent.length < 2) {
      throw new ConvexError({
        code: "CANNOT_REVERT",
        message: "No previous version available to revert to",
      });
    }

    const currentVer = recent[0]!;
    const prevVer = recent[1]!;
    const nextN = art.currentVersion + 1;
    const now = Date.now();

    await ctx.db.patch("artifacts", art._id, {
      title: prevVer.title,
      kind: prevVer.kind,
      currentVersion: nextN,
      hasControlChars: prevVer.hasControlChars,
      untrusted: prevVer.untrusted,
      updatedAt: now,
    });

    const revertedVersionId = await ctx.db.insert("artifactVersions", {
      artifactId: art._id,
      n: nextN,
      kind: prevVer.kind,
      title: prevVer.title,
      ...(prevVer.storageId !== undefined ? { storageId: prevVer.storageId } : {}),
      ...(prevVer.url !== undefined ? { url: prevVer.url } : {}),
      ...(prevVer.mime !== undefined ? { mime: prevVer.mime } : {}),
      ...(prevVer.size !== undefined ? { size: prevVer.size } : {}),
      ...(prevVer.sizeBytes !== undefined ? { sizeBytes: prevVer.sizeBytes } : {}),
      ...(prevVer.content !== undefined ? { content: prevVer.content } : {}),
      ...(prevVer.durationMs !== undefined ? { durationMs: prevVer.durationMs } : {}),
      ...(prevVer.width !== undefined ? { width: prevVer.width } : {}),
      ...(prevVer.height !== undefined ? { height: prevVer.height } : {}),
      ...(prevVer.pageCount !== undefined ? { pageCount: prevVer.pageCount } : {}),
      ...(prevVer.waveform !== undefined ? { waveform: prevVer.waveform } : {}),
      sha256: prevVer.sha256,
      madeBy: "owner",
      hasControlChars: prevVer.hasControlChars,
      untrusted: prevVer.untrusted,
      ...(prevVer.lede !== undefined ? { lede: prevVer.lede } : {}),
      ...(prevVer.thumbStorageId !== undefined
        ? { thumbStorageId: prevVer.thumbStorageId, thumbBytes: prevVer.thumbBytes ?? 0 }
        : {}),
      createdAt: now,
    });
    // B9 review B1: the restored text's excerpt comes with it (one bounded row, never the file).
    const prevExcerpt = await ctx.db
      .query("agentExcerpts")
      .withIndex("by_versionId", (q) => q.eq("versionId", prevVer._id))
      .unique();
    if (prevExcerpt) await writeAgentExcerpt(ctx, revertedVersionId, { text: prevExcerpt.text, truncated: prevExcerpt.truncated });
    await ctx.db.patch(
      "artifacts",
      art._id,
      documentVersionPatch(art, "owner", nextN, now, `You restored version ${prevVer.n}.`),
    );

    // Enforce max 10 retained versions
    const allVersions = await ctx.db
      .query("artifactVersions")
      .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id))
      .order("asc")
      .take(MAX_ARTIFACT_VERSIONS_KEPT + 10);

    if (allVersions.length > MAX_ARTIFACT_VERSIONS_KEPT) {
      for (const oldVer of allVersions.slice(0, allVersions.length - MAX_ARTIFACT_VERSIONS_KEPT)) {
        await ctx.db.delete("artifactVersions", oldVer._id);
        await deleteAgentExcerpt(ctx, oldVer._id);
        if (oldVer.storageId) {
          await deleteStorageIfUnreferenced(ctx, oldVer.storageId, room._id);
        }
        // B8: its thumbnail goes too, unless another version (a revert) still points at it.
        if (oldVer.thumbStorageId) {
          await deleteStorageIfUnreferenced(ctx, oldVer.thumbStorageId, room._id);
        }
      }
    }

    return {
      artifactId: art._id,
      currentVersion: nextN,
      revertedFromVersion: currentVer.n,
      restoredVersion: prevVer.n,
    };
  },
});

const signedUrlResultValidator = v.union(
  v.null(),
  v.object({
    versionId: v.id("artifactVersions"),
    artifactId: v.id("artifacts"),
    n: v.number(),
    kind: allArtifactKindValidator,
    title: v.string(),
    mime: v.string(),
    size: v.number(),
    sha256: v.string(),
    signedUrl: v.union(v.string(), v.null()),
    url: v.union(v.string(), v.null()),
    inlineContent: v.union(v.string(), v.null()),
    untrusted: v.boolean(),
  }),
);

/** One builder for the query and the mutation: the signed URL's expiry is minted from `now`. */
async function buildSignedUrl(
  ctx: QueryCtx,
  args: { roomId?: Id<"rooms">; versionId: Id<"artifactVersions"> },
  room: Doc<"rooms"> | null,
  now: number,
) {
  if (!room) return null;

  const ver = await ctx.db.get("artifactVersions", args.versionId);
  if (!ver) return null;
  const art = await ctx.db.get("artifacts", ver.artifactId);
  if (!art || art.roomId !== room._id) return null;

  const untrusted =
    ver.untrusted ??
    (ver.kind === "html" || ver.kind === "app" || ver.kind === "svg");

  let signedUrl: string | null = null;
  if (ver.storageId && !untrusted) {
    const secretHex = await getFileSigningSecret(ctx);
    if (secretHex) {
      const token = await signScopedToken(
        secretHex,
        "file",
        ver._id,
        now + signedFileTtlMs(ver.kind),
      );
      signedUrl = `${getSiteBaseUrl()}/files/signed/${token}`;
    } else {
      signedUrl = `${getSiteBaseUrl()}/files/${ver._id}`;
    }
  }

  return {
    versionId: ver._id,
    artifactId: ver.artifactId,
    n: ver.n,
    kind: ver.kind,
    title: ver.title,
    mime: ver.mime ?? ARTIFACT_MIME_BY_KIND[ver.kind],
    size: ver.size ?? ver.sizeBytes ?? 0,
    sha256: ver.sha256,
    signedUrl,
    url: ver.url ?? null,
    inlineContent: ver.content ?? null,
    untrusted,
  };
}

/**
 * Owner query returning a short-lived (<= 5 min, or 60 min for audio/video; single-version) signed `/files/signed/:token` URL
 * (or `/files/:versionId` owner-session path if signing key is uninitialized), NEVER `storage.getUrl`
 * and NEVER for untrusted `html`/`app`/`svg`.
 * Kept for compatibility: a subscribed or cached query can hand back a URL minted earlier, so a
 * client re-minting after a 401 should call `mintSignedUrl` instead.
 */
export const getSignedUrl = ownerQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
    versionId: v.id("artifactVersions"),
  },
  returns: signedUrlResultValidator,
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    return await buildSignedUrl(ctx, args, room, Date.now());
  },
});

/**
 * Follow-up (a): the same result as `getSignedUrl`, minted fresh on every call. A mutation is
 * never served from a query cache, so a re-mint after a 401 always carries a new expiry. It reads
 * and checks exactly what the query does and writes nothing.
 */
export const mintSignedUrl = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    versionId: v.id("artifactVersions"),
  },
  returns: signedUrlResultValidator,
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    return await buildSignedUrl(ctx, args, room, Date.now());
  },
});

const artifactListAllItemValidator = v.object({
  ...artifactSummaryValidator.fields,
  pinned: v.boolean(),
  roomName: v.string(),
  roomSlug: v.string(),
});

/**
 * Follow-up (c): Playground's list across every room the owner has, newest change first, paginated.
 * Reads one `updatedAt`-ordered index: `by_roomId_and_updatedAt` with `roomId`, else
 * `by_kind_and_updatedAt` with `kind`, else `by_author_and_updatedAt` with `agent`, else
 * `by_updatedAt`; any other filter applies to the page. Left out (decided): artifacts in archived
 * rooms (the owner archived the room, so its things leave Playground with it) and artifacts whose origin
 * message the owner hid. Filtered pages can be shorter than `limit`; keep paging with `cursor` until
 * `isDone`. Each summary carries `pinned` (pinned in its room) and the room's name.
 */
export const listAll = ownerQuery({
  args: {
    limit: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    kind: v.optional(allArtifactKindValidator),
    agent: v.optional(participantHandleValidator),
    roomId: v.optional(v.id("rooms")),
  },
  returns: v.object({
    page: v.array(artifactListAllItemValidator),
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
          : args.agent !== undefined
            ? await ctx.db
                .query("artifacts")
                .withIndex("by_author_and_updatedAt", (q) => q.eq("author", args.agent!))
                .order("desc")
                .paginate(opts)
            : await ctx.db.query("artifacts").withIndex("by_updatedAt").order("desc").paginate(opts);

    const rooms = new Map<Id<"rooms">, Doc<"rooms"> | null>();
    const page = [];
    for (const art of result.page) {
      if (args.kind !== undefined && art.kind !== args.kind) continue;
      if (args.agent !== undefined && art.author !== args.agent) continue;
      if (!rooms.has(art.roomId)) rooms.set(art.roomId, await ctx.db.get("rooms", art.roomId));
      const room = rooms.get(art.roomId) ?? null;
      if (!room || room.archivedAt !== undefined) continue;
      if (art.originMessageId !== undefined) {
        const origin = await ctx.db.get("messages", art.originMessageId);
        if (origin !== null && origin.hiddenAt !== undefined) continue;
      }
      const pin = await ctx.db
        .query("pins")
        .withIndex("by_roomId_and_artifactId", (q) => q.eq("roomId", art.roomId).eq("artifactId", art._id))
        .first();
      page.push({
        ...serializeArtifact(art, pin?.order ?? null, await getCurrentVersionPreview(ctx, art)),
        pinned: pin !== null,
        roomName: room.name,
        roomSlug: room.slug,
      });
    }
    return { page, isDone: result.isDone, continueCursor: result.continueCursor };
  },
});

/** Internal lookup for `artifacts:getContent` action. */
export const getVersionForOwnerContent = internalQuery({
  args: {
    roomId: v.optional(v.id("rooms")),
    versionId: v.id("artifactVersions"),
  },
  returns: v.union(
    v.null(),
    v.object({
      versionId: v.id("artifactVersions"),
      artifactId: v.id("artifacts"),
      n: v.number(),
      kind: allArtifactKindValidator,
      title: v.string(),
      mime: v.string(),
      size: v.number(),
      sha256: v.string(),
      storageId: v.union(v.id("_storage"), v.null()),
      inlineContent: v.union(v.string(), v.null()),
      url: v.union(v.string(), v.null()),
      untrusted: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const room = await resolveOwnerRoomQuery(ctx, args.roomId);
    if (!room) return null;
    const ver = await ctx.db.get("artifactVersions", args.versionId);
    if (!ver) return null;
    const art = await ctx.db.get("artifacts", ver.artifactId);
    if (!art || art.roomId !== room._id) return null;
    return {
      versionId: ver._id,
      artifactId: ver.artifactId,
      n: ver.n,
      kind: ver.kind,
      title: ver.title,
      mime: ver.mime ?? ARTIFACT_MIME_BY_KIND[ver.kind],
      size: ver.size ?? ver.sizeBytes ?? 0,
      sha256: ver.sha256,
      storageId: ver.storageId ?? null,
      inlineContent: ver.content ?? null,
      url: ver.url ?? null,
      untrusted:
        ver.untrusted ??
        (ver.kind === "html" || ver.kind === "app" || ver.kind === "svg"),
    };
  },
});

const TEXT_CONTENT_KINDS = new Set([
  "blocks",
  "markdown",
  "code",
  "json",
  "csv",
  "html",
  "app",
  "svg",
  "link",
]);

/** Owner action returning text content directly (or signedUrl for binaries) without needing a proxy. */
export const getContent = ownerAction({
  args: {
    roomId: v.optional(v.id("rooms")),
    versionId: v.id("artifactVersions"),
  },
  returns: v.union(
    v.null(),
    v.object({
      versionId: v.id("artifactVersions"),
      artifactId: v.id("artifacts"),
      n: v.number(),
      kind: allArtifactKindValidator,
      title: v.string(),
      mime: v.string(),
      size: v.number(),
      sha256: v.string(),
      content: v.union(v.string(), v.null()),
      signedUrl: v.union(v.string(), v.null()),
      url: v.union(v.string(), v.null()),
      untrusted: v.boolean(),
    }),
  ),
  handler: async (ctx, args): Promise<{
    versionId: Id<"artifactVersions">;
    artifactId: Id<"artifacts">;
    n: number;
    kind: Doc<"artifacts">["kind"];
    title: string;
    mime: string;
    size: number;
    sha256: string;
    content: string | null;
    signedUrl: string | null;
    url: string | null;
    untrusted: boolean;
  } | null> => {
    const meta: {
      versionId: Id<"artifactVersions">;
      artifactId: Id<"artifacts">;
      n: number;
      kind: Doc<"artifacts">["kind"];
      title: string;
      mime: string;
      size: number;
      sha256: string;
      storageId: Id<"_storage"> | null;
      inlineContent: string | null;
      url: string | null;
      untrusted: boolean;
    } | null = await ctx.runQuery(
      internal.artifacts.getVersionForOwnerContent,
      { roomId: args.roomId, versionId: args.versionId },
    );
    if (!meta) return null;

    let content: string | null = meta.inlineContent;
    let signedUrl: string | null = null;
    if (meta.storageId) {
      if (!meta.untrusted) {
        let secretHex: string | null = await ctx.runQuery(
          internal.signedTokens.getFileSigningSecretQuery,
          {},
        );
        if (!secretHex) {
          secretHex = await ctx.runMutation(
            internal.signedTokens.ensureFileSigningSecretMutation,
            {},
          );
        }
        const token = await signScopedToken(
          secretHex,
          "file",
          meta.versionId,
          Date.now() + signedFileTtlMs(meta.kind),
        );
        signedUrl = `${getSiteBaseUrl()}/files/signed/${token}`;
      }
      if (content === null && TEXT_CONTENT_KINDS.has(meta.kind)) {
        const blob = await ctx.storage.get(meta.storageId);
        if (blob) {
          content = await blob.text();
        }
      }
    }

    return {
      versionId: meta.versionId,
      artifactId: meta.artifactId,
      n: meta.n,
      kind: meta.kind,
      title: meta.title,
      mime: meta.mime,
      size: meta.size,
      sha256: meta.sha256,
      content,
      signedUrl,
      url: meta.url,
      untrusted: meta.untrusted,
    };
  },
});

/** Internal lookup used by authenticated `GET /files/:versionId` and `GET /files/signed/:token`. */
export const getVersionForFileServing = internalQuery({
  args: { versionId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      versionId: v.id("artifactVersions"),
      title: v.string(),
      kind: allArtifactKindValidator,
      mime: v.string(),
      sha256: v.string(),
      untrusted: v.boolean(),
      storageId: v.union(v.id("_storage"), v.null()),
      inlineContent: v.union(v.string(), v.null()),
      url: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    const normalized = ctx.db.normalizeId("artifactVersions", args.versionId);
    if (!normalized) {
      return null;
    }
    const ver = await ctx.db.get("artifactVersions", normalized);
    if (!ver) {
      return null;
    }
    const artifact = await ctx.db.get("artifacts", ver.artifactId);
    return {
      versionId: ver._id,
      title: ver.title ?? artifact?.title ?? "file",
      kind: ver.kind,
      mime: ver.mime ?? ARTIFACT_MIME_BY_KIND[ver.kind],
      sha256: ver.sha256,
      untrusted:
        ver.untrusted ??
        (ver.kind === "html" || ver.kind === "app" || ver.kind === "svg"),
      storageId: ver.storageId ?? null,
      inlineContent: ver.content ?? null,
      url: ver.url ?? null,
    };
  },
});

// ---------------------------------------------------------------------------------------------
// B8 thumbnails: drawn by a client, saved once, served signed.
// ---------------------------------------------------------------------------------------------

const THUMB_KIND_SET = new Set<string>(THUMB_KINDS);

/** Internal: can this version take a thumbnail (an image, video or PDF version with none yet)? */
export const thumbTarget = internalQuery({
  args: { versionId: v.id("artifactVersions") },
  returns: v.union(v.literal("ok"), v.literal("taken"), v.literal("not_found"), v.literal("wrong_kind")),
  handler: async (ctx, args) => {
    const ver = await ctx.db.get("artifactVersions", args.versionId);
    if (!ver) return "not_found" as const;
    if (!THUMB_KIND_SET.has(ver.kind)) return "wrong_kind" as const;
    return ver.thumbStorageId !== undefined ? ("taken" as const) : ("ok" as const);
  },
});

/**
 * Internal: binds a stored thumbnail to its version, once. Re-checks everything in the write
 * transaction (a second save racing the first loses here) and counts the bytes in storage.
 */
export const attachThumb = internalMutation({
  args: { versionId: v.id("artifactVersions"), storageId: v.id("_storage"), bytes: v.number() },
  returns: v.object({ saved: v.boolean() }),
  handler: async (ctx, args) => {
    const ver = await ctx.db.get("artifactVersions", args.versionId);
    if (!ver || !THUMB_KIND_SET.has(ver.kind) || ver.thumbStorageId !== undefined) return { saved: false };
    const art = await ctx.db.get("artifacts", ver.artifactId);
    if (!art) return { saved: false };
    const headroom = await checkAccountStorageHeadroom(ctx, args.bytes);
    if (!headroom.ok) return { saved: false };
    await ctx.db.patch("artifactVersions", ver._id, { thumbStorageId: args.storageId, thumbBytes: args.bytes });
    await recordRoomStorageDelta(ctx, art.roomId, args.bytes);
    return { saved: true };
  },
});

/**
 * Saves the thumbnail a client drew for an image, video poster or PDF first page: owner only,
 * write-once, sniffed as JPEG or WebP by its bytes, at most 24 KB. A second save is `saved: false`
 * and stores nothing.
 */
export const saveThumb = ownerAction({
  args: { versionId: v.id("artifactVersions"), bytes: v.bytes() },
  returns: v.object({ saved: v.boolean() }),
  handler: async (ctx, args): Promise<{ saved: boolean }> => {
    const bytes = new Uint8Array(args.bytes);
    if (bytes.byteLength > PLAYGROUND_LIMITS.thumbBytes) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: "A thumbnail is at most 24 KB" });
    }
    const mime = sniffThumbBytes(bytes);
    if (!mime) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: "A thumbnail must be a JPEG or WebP image" });
    }
    const target: "ok" | "taken" | "not_found" | "wrong_kind" = await ctx.runQuery(internal.artifacts.thumbTarget, {
      versionId: args.versionId,
    });
    if (target === "not_found") throw new ConvexError({ code: "NOT_FOUND", message: "Artifact version not found" });
    if (target === "wrong_kind") {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: "Thumbnails are for images, videos and PDFs" });
    }
    if (target === "taken") return { saved: false };
    const storageId = await ctx.storage.store(new Blob([bytes], { type: mime }));
    const res: { saved: boolean } = await ctx.runMutation(internal.artifacts.attachThumb, {
      versionId: args.versionId,
      storageId,
      bytes: bytes.byteLength,
    });
    if (!res.saved) await ctx.storage.delete(storageId);
    return res;
  },
});

/**
 * Signed `GET /thumbs/signed/:token` URLs (5 minutes, one version each) for the shelf, minted
 * fresh on every call. Versions with no thumbnail come back with `url: null`.
 */
export const mintThumbUrls = ownerMutation({
  args: { versionIds: v.array(v.id("artifactVersions")) },
  returns: v.array(v.object({ versionId: v.id("artifactVersions"), url: v.union(v.string(), v.null()) })),
  handler: async (ctx, args) => {
    if (args.versionIds.length > 50) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: "at most 50 versions per call" });
    }
    const secretHex = await getFileSigningSecret(ctx);
    const now = Date.now();
    const out = [];
    for (const versionId of args.versionIds) {
      const ver = await ctx.db.get("artifactVersions", versionId);
      if (!ver || ver.thumbStorageId === undefined || !secretHex) {
        out.push({ versionId, url: null });
        continue;
      }
      const token = await signScopedToken(secretHex, "thumb", ver._id, now + signedFileTtlMs("image"));
      out.push({ versionId, url: `${getSiteBaseUrl()}/thumbs/signed/${token}` });
    }
    return out;
  },
});

/** Internal lookup for `GET /thumbs/signed/:token`. */
export const getThumbForServing = internalQuery({
  args: { versionId: v.string() },
  returns: v.union(v.null(), v.object({ storageId: v.id("_storage") })),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("artifactVersions", args.versionId);
    const ver = id ? await ctx.db.get("artifactVersions", id) : null;
    return ver?.thumbStorageId ? { storageId: ver.thumbStorageId } : null;
  },
});
