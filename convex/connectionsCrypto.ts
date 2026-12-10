/**
 * Ownership: AES-256-GCM sealing for connection secrets (`convex/connectionsCrypto.ts`).
 * Key = base64 of exactly 32 bytes in `CONNECTIONS_ENCRYPTION_KEY`. Missing or malformed key →
 * every seal/open throws and callers fail closed; plaintext is never stored. Fresh 96-bit IV per
 * seal; ciphertext is bound to a purpose string (AAD) so rows can't be swapped.
 */

import { ConvexError } from "convex/values";
import { CONNECTIONS_KEY_MISSING_TEXT } from "@parley/core";
import { env } from "./_generated/server";

const PREFIX = "v1";

function decodeBase64(b64: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(b64.trim());
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

function readRawKey(): Uint8Array<ArrayBuffer> | null {
  const raw = (env as { CONNECTIONS_ENCRYPTION_KEY?: string }).CONNECTIONS_ENCRYPTION_KEY;
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  const bytes = decodeBase64(raw);
  return bytes && bytes.length === 32 ? bytes : null;
}

/** True only when the env key decodes to exactly 32 bytes. Safe in queries and mutations. */
export function connectionsKeyConfigured(): boolean {
  return readRawKey() !== null;
}

export function keyMissingError(): ConvexError<{ code: string; message: string }> {
  return new ConvexError({
    code: "CONNECTIONS_KEY_MISSING",
    message: CONNECTIONS_KEY_MISSING_TEXT,
  });
}

async function importKey(): Promise<CryptoKey> {
  const raw = readRawKey();
  if (!raw) throw keyMissingError();
  return await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function sealSecret(plaintext: string, purpose: string): Promise<string> {
  const key = await importKey();
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(purpose) },
    key,
    new TextEncoder().encode(plaintext),
  );
  return `${PREFIX}:${encodeBase64(iv)}:${encodeBase64(new Uint8Array(ct))}`;
}

export async function openSecret(sealed: string, purpose: string): Promise<string> {
  const key = await importKey();
  const [prefix, ivB64, ctB64] = sealed.split(":");
  const iv = ivB64 ? decodeBase64(ivB64) : null;
  const ct = ctB64 ? decodeBase64(ctB64) : null;
  if (prefix !== PREFIX || !iv || !ct) {
    throw new ConvexError({ code: "SECRET_UNREADABLE", message: "Stored secret is unreadable" });
  }
  try {
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(purpose) },
      key,
      ct,
    );
    return new TextDecoder().decode(pt);
  } catch {
    throw new ConvexError({
      code: "SECRET_UNREADABLE",
      message: "Stored secret can't be opened (was CONNECTIONS_ENCRYPTION_KEY changed?)",
    });
  }
}

export function connectorSecretPurpose(connectorId: string): string {
  return `parley:connector-secret:${connectorId}`;
}

export function oauthStatePurpose(connectorId: string): string {
  return `parley:oauth-state:${connectorId}`;
}
