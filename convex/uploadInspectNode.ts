"use node";

/**
 * Ownership: Node-runtime inspection of large uploads (`convex/uploadInspectNode.ts`).
 * Audio/video up to 50 MB do not fit the default runtime's 64 MiB memory, so `uploads.finalize`
 * hands anything over 10 MB here (512 MiB). Returns only small metadata, never the bytes.
 */

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { inspectUploadBytes, uploadInspectionValidator, type UploadInspection } from "./uploadInspection";

export const inspectStoredUpload = internalAction({
  args: {
    storageId: v.id("_storage"),
    filename: v.string(),
    declaredMime: v.string(),
  },
  returns: uploadInspectionValidator,
  handler: async (ctx, args): Promise<UploadInspection> => {
    const blob = await ctx.storage.get(args.storageId);
    if (!blob) {
      return { ok: false, sha256: null, code: "NOT_FOUND", error: "Uploaded file missing from storage" };
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return await inspectUploadBytes({ bytes, filename: args.filename, declaredMime: args.declaredMime });
  },
});
