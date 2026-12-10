/**
 * Ownership: Server-only HMAC-SHA256 short-lived token signing & verification (`convex/signedTokens.ts`)
 * for `/files/signed/:token` (<= 5 min, single versionId) and `/uploads/:uploadId/:token` (15 min).
 */

import { v } from "convex/values";
import {
  env,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { constantTimeEqual } from "./validation";

const FILE_SIGNING_SECRET_NAME = "file_signing";

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array {
  const len = Math.floor(hex.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function hmacSha256Base64Url(
  secretHex: string,
  payload: string,
): Promise<string> {
  const rawKey = hexToBytes(secretHex);
  const keyBuf = new Uint8Array(rawKey.byteLength);
  keyBuf.set(rawKey);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBuf,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const data = new TextEncoder().encode(payload);
  const sig = await crypto.subtle.sign("HMAC", key, data);
  return bytesToBase64Url(new Uint8Array(sig));
}

export function getSiteBaseUrl(): string {
  const raw = (env as { CONVEX_SITE_URL?: string }).CONVEX_SITE_URL;
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return "";
  }
  return raw.trim().replace(/\/+$/g, "");
}

export async function getFileSigningSecret(
  ctx: QueryCtx,
): Promise<string | null> {
  const row = await ctx.db
    .query("internalSecrets")
    .withIndex("by_name", (q) => q.eq("name", FILE_SIGNING_SECRET_NAME))
    .unique();
  return row?.secretHex ?? null;
}

export async function ensureFileSigningSecret(
  ctx: MutationCtx,
): Promise<string> {
  const existing = await ctx.db
    .query("internalSecrets")
    .withIndex("by_name", (q) => q.eq("name", FILE_SIGNING_SECRET_NAME))
    .unique();
  if (existing) {
    return existing.secretHex;
  }
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const secretHex = bytesToHex(bytes);
  await ctx.db.insert("internalSecrets", {
    name: FILE_SIGNING_SECRET_NAME,
    secretHex,
    createdAt: Date.now(),
  });
  return secretHex;
}

export const getFileSigningSecretQuery = internalQuery({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => {
    return await getFileSigningSecret(ctx);
  },
});

export const ensureFileSigningSecretMutation = internalMutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    return await ensureFileSigningSecret(ctx);
  },
});

/**
 * Audit #23 (operator tool: `npx convex run signedTokens:rotateFileSigningSecret`): replaces the
 * file/upload signing secret, so every signed URL and upload token issued before it stops working
 * (they last 5 minutes, 60 for audio and video). Clients re-mint on the next 401. Never returns the
 * secret.
 */
export const rotateFileSigningSecret = internalMutation({
  args: {},
  returns: v.object({ rotated: v.boolean() }),
  handler: async (ctx) => {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const secretHex = bytesToHex(bytes);
    const existing = await ctx.db
      .query("internalSecrets")
      .withIndex("by_name", (q) => q.eq("name", FILE_SIGNING_SECRET_NAME))
      .unique();
    if (existing) {
      await ctx.db.patch("internalSecrets", existing._id, { secretHex, createdAt: Date.now() });
    } else {
      await ctx.db.insert("internalSecrets", { name: FILE_SIGNING_SECRET_NAME, secretHex, createdAt: Date.now() });
    }
    return { rotated: true };
  },
});

export type TokenScopeKind = "file" | "upload" | "thumb";

/** Signs a scope-bound (`file`, `upload` or `thumb`), resource-bound, short-lived token. */
export async function signScopedToken(
  secretHex: string,
  scope: TokenScopeKind,
  resourceId: string,
  expiresAtMs: number,
): Promise<string> {
  const exp = Math.floor(expiresAtMs);
  const sig = await hmacSha256Base64Url(
    secretHex,
    `${scope}:${resourceId}:${exp}`,
  );
  return `${resourceId}.${exp}.${sig}`;
}

export type VerifyTokenResult =
  | { ok: true; resourceId: string; expiresAtMs: number }
  | { ok: false; reason: "malformed" | "expired" | "invalid" };

/** Verifies token signature, scope, single-resource binding, and bounded TTL (`<= maxTtlMs`). */
export async function verifyScopedToken(
  secretHex: string,
  scope: TokenScopeKind,
  token: string,
  nowMs: number,
  maxTtlMs: number,
): Promise<VerifyTokenResult> {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, reason: "malformed" };
  }
  const [resourceId, expStr, sig] = parts;
  if (!resourceId || !expStr || !sig || !/^\d+$/.test(expStr)) {
    return { ok: false, reason: "malformed" };
  }
  const expiresAtMs = Number(expStr);
  if (!Number.isSafeInteger(expiresAtMs)) {
    return { ok: false, reason: "malformed" };
  }
  const expectedSig = await hmacSha256Base64Url(
    secretHex,
    `${scope}:${resourceId}:${expiresAtMs}`,
  );
  if (!constantTimeEqual(sig, expectedSig)) {
    return { ok: false, reason: "invalid" };
  }
  if (nowMs >= expiresAtMs) {
    return { ok: false, reason: "expired" };
  }
  if (expiresAtMs - nowMs > maxTtlMs + 5_000) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, resourceId, expiresAtMs };
}
