/**
 * Ownership: Shared upload byte inspection (`convex/uploadInspection.ts`): SHA-256, server-side
 * sniffing with per-kind caps, and preview metadata. Used inline by `uploads.finalize` for files
 * up to 10 MB and by the Node action in `uploadInspectNode.ts` for larger audio/video.
 */

import { v, type Infer } from "convex/values";
import { agentExcerptOfBytes } from "./agentExcerpts";
import { allArtifactKindValidator } from "./schema";
import { extractPreviewMetadata, sniffUploadedBytes } from "./validation";
import { artifactLede } from "@parley/core";

export const previewMetadataValidator = v.object({
  durationMs: v.union(v.number(), v.null()),
  width: v.union(v.number(), v.null()),
  height: v.union(v.number(), v.null()),
  pageCount: v.union(v.number(), v.null()),
  waveform: v.union(v.array(v.number()), v.null()),
});

export const uploadInspectionValidator = v.union(
  v.object({
    ok: v.literal(true),
    sha256: v.string(),
    size: v.number(),
    kind: allArtifactKindValidator,
    mime: v.string(),
    untrusted: v.boolean(),
    meta: previewMetadataValidator,
    // B8: the first 240 characters of plain text, for text kinds.
    lede: v.optional(v.string()),
    // B9 review B1: the first 50 KB of a text kind, the only part an agent is served.
    excerpt: v.optional(v.object({ text: v.string(), truncated: v.boolean() })),
  }),
  v.object({
    ok: v.literal(false),
    sha256: v.union(v.string(), v.null()),
    code: v.string(),
    error: v.string(),
  }),
);
export type UploadInspection = Infer<typeof uploadInspectionValidator>;

export async function digestSha256Hex(bytes: Uint8Array): Promise<string> {
  // `crypto.subtle` wants an ArrayBuffer-backed view; copy only when handed something else.
  const view =
    bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", view);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Hashes, sniffs (per-kind caps), and extracts preview metadata from uploaded bytes. */
export async function inspectUploadBytes(input: {
  bytes: Uint8Array;
  filename: string;
  declaredMime: string;
}): Promise<UploadInspection> {
  const sha256 = await digestSha256Hex(input.bytes);
  const sniffed = sniffUploadedBytes({
    bytes: input.bytes,
    filename: input.filename,
    declaredMime: input.declaredMime,
  });
  if (!sniffed.ok) {
    return { ok: false, sha256, code: sniffed.code, error: sniffed.error };
  }
  const meta = extractPreviewMetadata({ bytes: input.bytes, kind: sniffed.kind, mime: sniffed.mime });
  return {
    ok: true,
    sha256,
    size: input.bytes.byteLength,
    kind: sniffed.kind,
    mime: sniffed.mime,
    untrusted: sniffed.untrusted,
    meta,
    ...uploadLede(sniffed.kind, input.bytes),
    ...excerptField(sniffed.kind, input.bytes),
  };
}

function excerptField(kind: string, bytes: Uint8Array): { excerpt?: { text: string; truncated: boolean } } {
  const excerpt = agentExcerptOfBytes(kind, bytes);
  return excerpt ? { excerpt } : {};
}

/** B8: the lede of an uploaded text file, read from its first 4 KB (absent for files and empty text). */
function uploadLede(kind: string, bytes: Uint8Array): { lede?: string } {
  const lede = artifactLede(kind, new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 4096)));
  return lede === null ? {} : { lede };
}
