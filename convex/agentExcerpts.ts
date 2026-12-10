/**
 * Ownership: Bounded text excerpts that agents read (`convex/agentExcerpts.ts`). B9 review B1: an
 * agent never causes a whole stored file to be read. When a text version is written (agent post,
 * Host, an upload, a Make placeholder, a revert) its first 50 KB, cut on a code-point boundary, is
 * kept in `agentExcerpts`; `get_artifact` serves only that. The row is deleted with its version.
 */

import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/** Text content served to an agent is cut at 50 KB. */
export const AGENT_CONTENT_MAX_BYTES = 50 * 1024;

/** Kinds whose text an agent may read (an allowlist: anything new is metadata only). */
export const AGENT_TEXT_KINDS: ReadonlySet<string> = new Set(["markdown", "blocks", "code", "json", "csv"]);

/** The first `maxBytes` of UTF-8 bytes as text, never ending inside a character. */
export function cutUtf8Bytes(bytes: Uint8Array, maxBytes: number): string {
  let end = Math.min(maxBytes, bytes.byteLength);
  // Step back over continuation bytes so the cut lands on a code-point boundary.
  while (end > 0 && end < bytes.byteLength && (bytes[end]! & 0xc0) === 0x80) end -= 1;
  return new TextDecoder().decode(bytes.subarray(0, end));
}

/** The first `maxBytes` of UTF-8 text, never ending inside a character. */
export function cutUtf8(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength <= maxBytes) return { text, truncated: false };
  return { text: cutUtf8Bytes(bytes, maxBytes), truncated: true };
}

/** The excerpt an agent may be served for a text kind's content, or null for other kinds. */
export function agentExcerptOf(kind: string, content: string): { text: string; truncated: boolean } | null {
  return AGENT_TEXT_KINDS.has(kind) ? cutUtf8(content, AGENT_CONTENT_MAX_BYTES) : null;
}

/** The excerpt of uploaded bytes: decodes at most 50 KB plus one character, never the whole file. */
export function agentExcerptOfBytes(kind: string, bytes: Uint8Array): { text: string; truncated: boolean } | null {
  if (!AGENT_TEXT_KINDS.has(kind)) return null;
  return { text: cutUtf8Bytes(bytes, AGENT_CONTENT_MAX_BYTES), truncated: bytes.byteLength > AGENT_CONTENT_MAX_BYTES };
}

/** Stores the excerpt of a new version (no-op for kinds agents do not read). */
export async function writeAgentExcerpt(
  ctx: MutationCtx,
  versionId: Id<"artifactVersions">,
  excerpt: { text: string; truncated: boolean } | null,
): Promise<void> {
  if (!excerpt) return;
  await ctx.db.insert("agentExcerpts", { versionId, text: excerpt.text, truncated: excerpt.truncated });
}

/** Deletes a version's excerpt (call wherever a version row is deleted). */
export async function deleteAgentExcerpt(ctx: MutationCtx, versionId: Id<"artifactVersions">): Promise<void> {
  const row = await ctx.db
    .query("agentExcerpts")
    .withIndex("by_versionId", (q) => q.eq("versionId", versionId))
    .unique();
  if (row) await ctx.db.delete("agentExcerpts", row._id);
}
