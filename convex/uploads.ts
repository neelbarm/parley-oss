/**
 * Ownership: Owner share-in & file upload pipeline (`convex/uploads.ts`).
 * `uploads:create` issues a 15-min signed upload URL (`POST /uploads/:uploadId/:token`) that
 * binds `storageId` at upload time; `uploads:finalize` verifies bound storage, size + SHA-256,
 * sniffs MIME server-side, restricts re-versioning to owner-filed artifacts of the same kind,
 * enforces the 500 MB room storage limit, and `cleanupExpiredUploads` reclaims abandoned blobs.
 */

import { ConvexError, v } from "convex/values";
import { AGENT_CONTENT_MAX_BYTES, AGENT_TEXT_KINDS, cutUtf8, deleteAgentExcerpt, writeAgentExcerpt } from "./agentExcerpts";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import { ownerAction, ownerMutation } from "./ownerGuard";
import {
  getMainRoom,
  insertRoomMessage,
  resolveOwnerRoomMutation,
} from "./room";
import { allArtifactKindValidator, participantHandleValidator } from "./schema";
import { documentVersionPatch } from "./playgroundModel";
import {
  ensureFileSigningSecret,
  getSiteBaseUrl,
  signScopedToken,
} from "./signedTokens";
import {
  checkAccountStorageHeadroom,
  deleteStorageIfUnreferenced,
  recordRoomStorageDelta,
} from "./storageAccounting";
import {
  inspectUploadBytes,
  previewMetadataValidator,
  type UploadInspection,
} from "./uploadInspection";
import {
  ARTIFACT_MIME_BY_KIND,
  MAX_ANY_UPLOAD_BYTES,
  MAX_ARTIFACT_TITLE_CHARS,
  MAX_ARTIFACT_VERSIONS_KEPT,
  MAX_UPLOAD_BYTES,
  UPLOAD_FINALIZE_GRACE_MS,
  UPLOAD_URL_TTL_MS,
  hasControlOrBidiChars,
  httpsUrlSchema,
  maxUploadBytesForDeclared,
  ownerUploadCreateInputSchema,
  sanitizeUploadFilename,
  sha256Hex,
} from "./validation";


/** Issues a single-use 15-min signed upload URL and binds expected size, sha256, and attribution. */
export const create = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    filename: v.string(),
    mime: v.string(),
    size: v.number(),
    sha256: v.string(),
    attributedTo: participantHandleValidator,
  },
  returns: v.object({
    uploadId: v.id("uploads"),
    uploadUrl: v.string(),
    expiresAt: v.number(),
    maxBytes: v.number(),
  }),
  handler: async (ctx, args) => {
    const parsed = ownerUploadCreateInputSchema.safeParse({
      filename: args.filename,
      mime: args.mime,
      size: args.size,
      sha256: args.sha256,
      attributedTo: args.attributedTo,
    });
    if (!parsed.success) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message:
          "Invalid upload metadata (50 MB max for video, 25 MB audio, 10 MB other; 64-hex sha256 required)",
      });
    }
    const maxBytes = maxUploadBytesForDeclared(parsed.data.filename, parsed.data.mime);
    if (parsed.data.size > maxBytes) {
      throw new ConvexError({
        code: "PAYLOAD_TOO_LARGE",
        message: `File exceeds the ${maxBytes} bytes limit for its type`,
      });
    }

    const now = Date.now();
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const headroom = await checkAccountStorageHeadroom(ctx, parsed.data.size);
    if (!headroom.ok) {
      throw new ConvexError({
        code: "STORAGE_LIMIT_EXCEEDED",
        message: "Account 500 MB storage limit reached",
      });
    }

    const filename = sanitizeUploadFilename(parsed.data.filename);
    const expiresAt = now + UPLOAD_URL_TTL_MS;

    const uploadId = await ctx.db.insert("uploads", {
      roomId: room._id,
      attributedTo: parsed.data.attributedTo,
      filedBy: "owner",
      filename,
      declaredMime: parsed.data.mime,
      size: parsed.data.size,
      sha256: parsed.data.sha256.toLowerCase(),
      expiresAt,
      createdAt: now,
    });

    const secretHex = await ensureFileSigningSecret(ctx);
    const uploadToken = await signScopedToken(
      secretHex,
      "upload",
      uploadId,
      expiresAt,
    );
    const uploadUrl = `${getSiteBaseUrl()}/uploads/${uploadId}/${uploadToken}`;

    return {
      uploadId,
      uploadUrl,
      expiresAt,
      maxBytes,
    };
  },
});

export const getUploadRecord = internalQuery({
  args: { uploadId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      id: v.id("uploads"),
      roomId: v.id("rooms"),
      mainRoomId: v.union(v.id("rooms"), v.null()),
      attributedTo: participantHandleValidator,
      filename: v.string(),
      declaredMime: v.string(),
      size: v.number(),
      sha256: v.string(),
      expiresAt: v.number(),
      usedAt: v.union(v.number(), v.null()),
      storageId: v.union(v.id("_storage"), v.null()),
      storageSize: v.union(v.number(), v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    const normalized = ctx.db.normalizeId("uploads", args.uploadId);
    if (!normalized) return null;
    const [row, main] = await Promise.all([
      ctx.db.get("uploads", normalized),
      getMainRoom(ctx),
    ]);
    if (!row) return null;
    const storageMeta = row.storageId
      ? await ctx.db.system.get("_storage", row.storageId)
      : null;
    return {
      id: row._id,
      roomId: row.roomId,
      mainRoomId: main?._id ?? null,
      attributedTo: row.attributedTo,
      filename: row.filename,
      declaredMime: row.declaredMime,
      size: row.size,
      sha256: row.sha256,
      expiresAt: row.expiresAt,
      usedAt: row.usedAt ?? null,
      storageId: row.storageId ?? null,
      storageSize: storageMeta?.size ?? null,
    };
  },
});

export const bindUploadStorage = internalMutation({
  args: {
    uploadId: v.id("uploads"),
    storageId: v.id("_storage"),
    size: v.number(),
  },
  returns: v.union(
    v.object({ ok: v.literal(true) }),
    v.object({
      ok: v.literal(false),
      status: v.number(),
      code: v.string(),
      error: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const upload = await ctx.db.get("uploads", args.uploadId);
    if (!upload) {
      return {
        ok: false as const,
        status: 404,
        code: "NOT_FOUND",
        error: "Upload not found",
      };
    }
    if (upload.usedAt !== undefined) {
      return {
        ok: false as const,
        status: 409,
        code: "UPLOAD_ALREADY_USED",
        error: "Upload has already been finalized",
      };
    }
    if (now >= upload.expiresAt) {
      return {
        ok: false as const,
        status: 410,
        code: "UPLOAD_EXPIRED",
        error: "Upload URL has expired",
      };
    }
    if (upload.storageId !== undefined) {
      return {
        ok: false as const,
        status: 409,
        code: "UPLOAD_ALREADY_BOUND",
        error: "Upload URL has already received a file",
      };
    }

    const room = await ctx.db.get("rooms", upload.roomId);
    if (!room) {
      return {
        ok: false as const,
        status: 404,
        code: "NOT_FOUND",
        error: "Room not found",
      };
    }
    if (room.archivedAt !== undefined) {
      return {
        ok: false as const,
        status: 409,
        code: "ROOM_ARCHIVED",
        error: "Room is archived",
      };
    }
    const headroom = await checkAccountStorageHeadroom(ctx, args.size);
    if (!headroom.ok) {
      return {
        ok: false as const,
        status: 413,
        code: "STORAGE_LIMIT_EXCEEDED",
        error: "Account 500 MB storage limit reached",
      };
    }

    await ctx.db.patch("uploads", upload._id, {
      storageId: args.storageId,
    });
    await recordRoomStorageDelta(ctx, upload.roomId, args.size);
    return { ok: true as const };
  },
});

export const deleteUploadStorageIfUnreferenced = internalMutation({
  args: {
    storageId: v.id("_storage"),
    roomId: v.optional(v.id("rooms")),
    uploadId: v.optional(v.id("uploads")),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const deleted = await deleteStorageIfUnreferenced(
      ctx,
      args.storageId,
      args.roomId,
      args.uploadId,
    );
    if (args.uploadId) {
      const upload = await ctx.db.get("uploads", args.uploadId);
      if (upload && upload.storageId === args.storageId) {
        await ctx.db.patch("uploads", upload._id, { storageId: undefined });
      }
    }
    return deleted;
  },
});

/**
 * Deletes a blob whose bind to an upload was refused. That blob was never counted in the room
 * or account totals, so this deliberately makes NO accounting change (passing a room id here
 * once subtracted its size from the counters and let repeated refused POSTs undo the 500 MB cap).
 */
export const deleteUnboundBlob = internalMutation({
  args: { storageId: v.id("_storage") },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    return await deleteStorageIfUnreferenced(ctx, args.storageId);
  },
});

export const checkTargetArtifactForReversion = internalQuery({
  args: {
    roomId: v.id("rooms"),
    artifactId: v.id("artifacts"),
    kind: allArtifactKindValidator,
  },
  returns: v.union(
    v.object({ ok: v.literal(true) }),
    v.object({
      ok: v.literal(false),
      code: v.string(),
      message: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const existing = await ctx.db.get("artifacts", args.artifactId);
    if (!existing || existing.roomId !== args.roomId) {
      return {
        ok: false as const,
        code: "NOT_FOUND",
        message: "Target artifact not found",
      };
    }
    if (existing.filedBy !== "owner") {
      return {
        ok: false as const,
        code: "FORBIDDEN",
        message: "Uploads may only re-version owner-filed artifacts",
      };
    }
    if (existing.slug === "today") {
      return {
        ok: false as const,
        code: "FORBIDDEN",
        message: "Cannot re-version the Today brief via uploads",
      };
    }
    if (existing.kind !== args.kind) {
      return {
        ok: false as const,
        code: "ARTIFACT_KIND_MISMATCH",
        message: `Artifact kind mismatch: expected "${existing.kind}", got "${args.kind}"`,
      };
    }
    return { ok: true as const };
  },
});

/** Optional preview fields for an `artifactVersions` row (absent values are omitted, not null). */
function previewFields(meta: UploadInspectionMeta | undefined) {
  if (!meta) return {};
  return {
    ...(meta.durationMs !== null ? { durationMs: meta.durationMs } : {}),
    ...(meta.width !== null ? { width: meta.width } : {}),
    ...(meta.height !== null ? { height: meta.height } : {}),
    ...(meta.pageCount !== null ? { pageCount: meta.pageCount } : {}),
    ...(meta.waveform !== null ? { waveform: meta.waveform } : {}),
  };
}
type UploadInspectionMeta = Extract<UploadInspection, { ok: true }>["meta"];

export const commitFinalizedUpload = internalMutation({
  args: {
    uploadId: v.id("uploads"),
    kind: allArtifactKindValidator,
    mime: v.string(),
    size: v.number(),
    sha256: v.string(),
    untrusted: v.boolean(),
    title: v.string(),
    storageId: v.optional(v.id("_storage")),
    url: v.optional(v.string()),
    artifactId: v.optional(v.id("artifacts")),
    meta: v.optional(previewMetadataValidator),
    /** B8: the lede of a text file (from the inspection). */
    lede: v.optional(v.string()),
    /** B9 review B1: the first 50 KB of a text file, what agents are served. */
    excerpt: v.optional(v.object({ text: v.string(), truncated: v.boolean() })),
    /** When the finalize action began; lets a slow inspection commit within the grace window. */
    startedAt: v.optional(v.number()),
  },
  returns: v.object({
    artifactId: v.id("artifacts"),
    version: v.number(),
    kind: allArtifactKindValidator,
    mime: v.string(),
    size: v.number(),
    sha256: v.string(),
    untrusted: v.boolean(),
    messageId: v.id("messages"),
    seq: v.number(),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const upload = await ctx.db.get("uploads", args.uploadId);
    if (!upload) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Upload not found" });
    }
    if (upload.usedAt !== undefined) {
      throw new ConvexError({
        code: "UPLOAD_ALREADY_USED",
        message: "Upload URL has already been finalized",
      });
    }
    const withinGrace =
      args.startedAt !== undefined &&
      args.startedAt < upload.expiresAt &&
      now < upload.expiresAt + UPLOAD_FINALIZE_GRACE_MS;
    if (now >= upload.expiresAt && !withinGrace) {
      throw new ConvexError({
        code: "UPLOAD_EXPIRED",
        message: "Upload URL has expired",
      });
    }
    if (args.storageId !== undefined && upload.storageId !== args.storageId) {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: "storageId does not match the storage bound to this upload",
      });
    }

    const room = await resolveOwnerRoomMutation(ctx, upload.roomId);

    const cleanTitle = args.title.trim().slice(0, MAX_ARTIFACT_TITLE_CHARS) || upload.filename;
    const titleHasControl = hasControlOrBidiChars(cleanTitle);

    let targetArtifactId: Id<"artifacts">;
    let versionNumber: number;

    if (args.artifactId !== undefined) {
      const existing = await ctx.db.get("artifacts", args.artifactId);
      if (!existing || existing.roomId !== room._id) {
        throw new ConvexError({
          code: "NOT_FOUND",
          message: "Target artifact not found",
        });
      }
      if (existing.filedBy !== "owner") {
        throw new ConvexError({
          code: "FORBIDDEN",
          message: "Uploads may only re-version owner-filed artifacts",
        });
      }
      if (existing.slug === "today") {
        throw new ConvexError({
          code: "FORBIDDEN",
          message: "Cannot re-version the Today brief via uploads",
        });
      }
      if (existing.kind !== args.kind) {
        throw new ConvexError({
          code: "ARTIFACT_KIND_MISMATCH",
          message: `Artifact kind mismatch: expected "${existing.kind}", got "${args.kind}"`,
        });
      }
      targetArtifactId = existing._id;
      versionNumber = existing.currentVersion + 1;
      await ctx.db.patch("artifacts", targetArtifactId, {
        title: cleanTitle,
        currentVersion: versionNumber,
        hasControlChars: titleHasControl,
        untrusted: args.untrusted,
        updatedAt: now,
      });
    } else {
      versionNumber = 1;
      targetArtifactId = await ctx.db.insert("artifacts", {
        roomId: room._id,
        author: upload.attributedTo,
        title: cleanTitle,
        kind: args.kind,
        currentVersion: 1,
        filedBy: "owner",
        hasControlChars: titleHasControl,
        untrusted: args.untrusted,
        createdAt: now,
        updatedAt: now,
      });
    }

    const msgRes = await insertRoomMessage(ctx, {
      room,
      author: "owner",
      authorType: "human",
      text: `Filed "${cleanTitle}" (${args.kind}, v${versionNumber}) from @${upload.attributedTo}`,
      artifactId: targetArtifactId,
      artifactVersion: versionNumber,
      via: "app",
      hop: 0,
      createdAt: now,
    });

    const uploadedVersionId = await ctx.db.insert("artifactVersions", {
      artifactId: targetArtifactId,
      n: versionNumber,
      kind: args.kind,
      title: cleanTitle,
      ...(args.storageId !== undefined ? { storageId: args.storageId } : {}),
      ...(args.url !== undefined ? { url: args.url } : {}),
      mime: args.mime,
      size: args.size,
      sha256: args.sha256,
      madeBy: "owner",
      messageId: msgRes.messageId,
      seq: msgRes.seq,
      hasControlChars: titleHasControl,
      untrusted: args.untrusted,
      ...previewFields(args.meta),
      ...(args.lede !== undefined ? { lede: args.lede.slice(0, 240) } : {}),
      createdAt: now,
    });
    if (args.excerpt !== undefined && AGENT_TEXT_KINDS.has(args.kind)) {
      const cut = cutUtf8(args.excerpt.text, AGENT_CONTENT_MAX_BYTES);
      await writeAgentExcerpt(ctx, uploadedVersionId, { text: cut.text, truncated: args.excerpt.truncated || cut.truncated });
    }
    // B8: Playground's card fields. The owner filed it, so it is not news to the owner.
    const filed = await ctx.db.get("artifacts", targetArtifactId);
    if (filed) {
      await ctx.db.patch("artifacts", targetArtifactId, documentVersionPatch(filed, "owner", versionNumber, now));
    }

    await ctx.db.patch("uploads", upload._id, {
      usedAt: now,
      sniffedMime: args.mime,
      kind: args.kind,
      ...(args.storageId !== undefined ? { storageId: args.storageId } : {}),
      artifactId: targetArtifactId,
    });

    // Retain at most 10 versions; never delete storage referenced elsewhere.
    const versions = await ctx.db
      .query("artifactVersions")
      .withIndex("by_artifactId_and_n", (q) =>
        q.eq("artifactId", targetArtifactId),
      )
      .order("asc")
      .take(MAX_ARTIFACT_VERSIONS_KEPT + 10);
    if (versions.length > MAX_ARTIFACT_VERSIONS_KEPT) {
      for (const oldVer of versions.slice(0, versions.length - MAX_ARTIFACT_VERSIONS_KEPT)) {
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
      artifactId: targetArtifactId,
      version: versionNumber,
      kind: args.kind,
      mime: args.mime,
      size: args.size,
      sha256: args.sha256,
      untrusted: args.untrusted,
      messageId: msgRes.messageId,
      seq: msgRes.seq,
    };
  },
});

/**
 * Verifies bound uploaded file bytes (per-kind cap: audio 25 MB, video 50 MB, else 10 MB;
 * SHA-256 match; server-side MIME sniffing; preview metadata)
 * or validates a share-in `https://` link (never fetched server-side) and creates the artifact.
 */
export const finalize = ownerAction({
  args: {
    roomId: v.optional(v.id("rooms")),
    uploadId: v.id("uploads"),
    storageId: v.optional(v.id("_storage")),
    url: v.optional(v.string()),
    title: v.optional(v.string()),
    artifactId: v.optional(v.id("artifacts")),
  },
  returns: v.object({
    artifactId: v.id("artifacts"),
    version: v.number(),
    kind: allArtifactKindValidator,
    mime: v.string(),
    size: v.number(),
    sha256: v.string(),
    untrusted: v.boolean(),
    messageId: v.id("messages"),
    seq: v.number(),
  }),
  handler: async (ctx, args): Promise<{
    artifactId: Id<"artifacts">;
    version: number;
    kind: Doc<"artifacts">["kind"];
    mime: string;
    size: number;
    sha256: string;
    untrusted: boolean;
    messageId: Id<"messages">;
    seq: number;
  }> => {
    const upload: {
      id: Id<"uploads">;
      roomId: Id<"rooms">;
      mainRoomId: Id<"rooms"> | null;
      attributedTo: Doc<"participants">["handle"];
      filename: string;
      declaredMime: string;
      size: number;
      sha256: string;
      expiresAt: number;
      usedAt: number | null;
      storageId: Id<"_storage"> | null;
      storageSize: number | null;
    } | null = await ctx.runQuery(internal.uploads.getUploadRecord, {
      uploadId: args.uploadId,
    });
    if (!upload) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Upload not found" });
    }
    if (args.roomId !== undefined) {
      if (upload.roomId !== args.roomId) {
        throw new ConvexError({ code: "NOT_FOUND", message: "Upload not found in room" });
      }
    } else if (upload.mainRoomId === null || upload.roomId !== upload.mainRoomId) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Upload not found in room" });
    }
    if (upload.usedAt !== null) {
      throw new ConvexError({
        code: "UPLOAD_ALREADY_USED",
        message: "Upload has already been finalized",
      });
    }
    const startedAt = Date.now();
    if (startedAt >= upload.expiresAt) {
      throw new ConvexError({
        code: "UPLOAD_EXPIRED",
        message: "Upload has expired",
      });
    }

    if (args.url !== undefined) {
      if (args.storageId !== undefined) {
        throw new ConvexError({
          code: "VALIDATION_ERROR",
          message: "Cannot pass both url and storageId",
        });
      }
      const parsedUrl = httpsUrlSchema.safeParse(args.url.trim());
      if (!parsedUrl.success) {
        throw new ConvexError({
          code: "VALIDATION_ERROR",
          message: "Link uploads must use a valid https:// URL",
        });
      }
      if (args.artifactId !== undefined) {
        const targetCheck: { ok: true } | { ok: false; code: string; message: string } =
          await ctx.runQuery(internal.uploads.checkTargetArtifactForReversion, {
            roomId: upload.roomId,
            artifactId: args.artifactId,
            kind: "link",
          });
        if (!targetCheck.ok) {
          throw new ConvexError({
            code: targetCheck.code,
            message: targetCheck.message,
          });
        }
      }
      const cleanUrl = parsedUrl.data;
      const urlBytes = new TextEncoder().encode(cleanUrl).byteLength;
      const urlSha = await sha256Hex(cleanUrl);
      return await ctx.runMutation(internal.uploads.commitFinalizedUpload, {
        uploadId: args.uploadId,
        kind: "link",
        mime: ARTIFACT_MIME_BY_KIND.link,
        size: urlBytes,
        sha256: urlSha,
        untrusted: false,
        title: args.title ?? upload.filename,
        url: cleanUrl,
        ...(args.artifactId !== undefined ? { artifactId: args.artifactId } : {}),
      });
    }

    // Only accept the storageId bound to this upload at upload time; NEVER delete caller-supplied IDs.
    if (!upload.storageId) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "No file has been uploaded to this upload URL yet",
      });
    }
    if (args.storageId !== undefined && args.storageId !== upload.storageId) {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: "storageId does not match the storage bound to this upload",
      });
    }
    const boundStorageId = upload.storageId;

    const deleteBound = async () => {
      await ctx.runMutation(internal.uploads.deleteUploadStorageIfUnreferenced, {
        storageId: boundStorageId,
        roomId: upload.roomId,
        uploadId: upload.id,
      });
    };

    // Size comes from `_storage` metadata so a large file is never loaded in this runtime.
    const storedSize = upload.storageSize;
    if (storedSize === null) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Uploaded file missing from storage",
      });
    }
    if (storedSize <= 0 || storedSize > MAX_ANY_UPLOAD_BYTES) {
      await deleteBound();
      throw new ConvexError({
        code: "PAYLOAD_TOO_LARGE",
        message: `File size must be between 1 byte and ${MAX_ANY_UPLOAD_BYTES} bytes`,
      });
    }
    if (storedSize !== upload.size) {
      await deleteBound();
      throw new ConvexError({
        code: "SIZE_MISMATCH",
        message: "Uploaded file size does not match declared size",
      });
    }

    let inspection: UploadInspection;
    if (storedSize <= MAX_UPLOAD_BYTES) {
      const blob = await ctx.storage.get(boundStorageId);
      if (!blob) {
        throw new ConvexError({
          code: "NOT_FOUND",
          message: "Uploaded file missing from storage",
        });
      }
      inspection = await inspectUploadBytes({
        bytes: new Uint8Array(await blob.arrayBuffer()),
        filename: upload.filename,
        declaredMime: upload.declaredMime,
      });
    } else {
      // Audio/video over 10 MB: hash, sniff and extract metadata in the Node runtime (512 MiB).
      inspection = await ctx.runAction(internal.uploadInspectNode.inspectStoredUpload, {
        storageId: boundStorageId,
        filename: upload.filename,
        declaredMime: upload.declaredMime,
      });
    }

    if (inspection.sha256 !== null && inspection.sha256 !== upload.sha256) {
      await deleteBound();
      throw new ConvexError({
        code: "SHA256_MISMATCH",
        message: "Uploaded file digest does not match declared sha256",
      });
    }
    if (!inspection.ok) {
      if (inspection.code !== "NOT_FOUND") {
        await deleteBound();
      }
      throw new ConvexError({
        code: inspection.code,
        message: inspection.error,
      });
    }
    const sniffed = inspection;

    if (args.artifactId !== undefined) {
      const targetCheck: { ok: true } | { ok: false; code: string; message: string } =
        await ctx.runQuery(internal.uploads.checkTargetArtifactForReversion, {
          roomId: upload.roomId,
          artifactId: args.artifactId,
          kind: sniffed.kind,
        });
      if (!targetCheck.ok) {
        throw new ConvexError({
          code: targetCheck.code,
          message: targetCheck.message,
        });
      }
    }

    return await ctx.runMutation(internal.uploads.commitFinalizedUpload, {
      uploadId: args.uploadId,
      kind: sniffed.kind,
      mime: sniffed.mime,
      size: storedSize,
      sha256: sniffed.sha256,
      untrusted: sniffed.untrusted,
      title: args.title ?? upload.filename,
      storageId: boundStorageId,
      meta: sniffed.meta,
      ...(sniffed.lede !== undefined ? { lede: sniffed.lede } : {}),
      ...(sniffed.excerpt !== undefined ? { excerpt: sniffed.excerpt } : {}),
      startedAt,
      ...(args.artifactId !== undefined ? { artifactId: args.artifactId } : {}),
    });
  },
});

/** Scheduled cleanup removing expired abandoned uploads (`usedAt === undefined`) and unreferenced blobs. */
export const cleanupExpiredUploads = internalMutation({
  args: {
    nowMs: v.optional(v.number()),
  },
  returns: v.object({
    deletedUploads: v.number(),
    deletedStorage: v.number(),
    // Audit #1: rows read this run (only never-finalized ones are in the index range).
    scanned: v.number(),
  }),
  handler: async (ctx, args) => {
    const now = args.nowMs ?? Date.now();
    let deletedUploads = 0;
    let deletedStorage = 0;
    let scanned = 0;
    // Audit #1: finalized rows keep `expiresAt` and are never deleted, so the range starts at
    // `usedAt = undefined`; the cron no longer re-reads every finalized upload every 15 minutes.
    const expiredQuery = ctx.db
      .query("uploads")
      .withIndex("by_usedAt_and_expiresAt", (q) =>
        q.eq("usedAt", undefined).lte("expiresAt", now - UPLOAD_FINALIZE_GRACE_MS),
      );

    for await (const row of expiredQuery) {
      scanned += 1;
      if (row.usedAt !== undefined) continue;
      if (row.storageId) {
        const removed = await deleteStorageIfUnreferenced(
          ctx,
          row.storageId,
          row.roomId,
          row._id,
        );
        if (removed) {
          deletedStorage += 1;
        }
      }
      await ctx.db.delete("uploads", row._id);
      deletedUploads += 1;
      if (deletedUploads >= 100) {
        break;
      }
    }

    return { deletedUploads, deletedStorage, scanned };
  },
});
