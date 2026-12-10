/**
 * Ownership: CORS allowlist for owner file routes (`/files/*`, `/files/signed/*`, `/uploads/*`)
 * (`packages/core/src/fileCors.ts`). The Tauri origin is always allowed, localhost dev origins only
 * outside production, and exact https web origins from `PARLEY_WEB_ORIGINS` in every environment.
 */

export const PROD_FILE_CORS_ORIGINS: ReadonlySet<string> = new Set(["tauri://localhost"]);

export const DEV_FILE_CORS_ORIGINS: ReadonlySet<string> = new Set([
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:1420",
  "http://127.0.0.1:1420",
  "http://localhost:8081",
  "http://127.0.0.1:8081",
  "http://localhost:19006",
  "http://127.0.0.1:19006",
]);

const MAX_WEB_ORIGINS = 20;

/**
 * Parses `PARLEY_WEB_ORIGINS`: comma-separated exact origins such as `https://parley-abc.vercel.app`.
 * Each entry is trimmed; only `https:` origins with no wildcard, credentials, path, query, or
 * fragment survive (a lone trailing `/` is tolerated). Invalid entries are dropped, not fatal.
 */
export function parseWebOrigins(raw: string | null | undefined): string[] {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  const out: string[] = [];
  for (const piece of raw.split(",")) {
    const entry = piece.trim();
    if (!entry || entry.includes("*") || entry.length > 255) continue;
    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      continue;
    }
    if (url.protocol !== "https:") continue;
    if (url.username || url.password || url.search || url.hash) continue;
    if (url.pathname !== "/" || entry.includes("?") || entry.includes("#")) continue;
    if (!url.hostname) continue;
    const origin = url.origin;
    if (!out.includes(origin)) out.push(origin);
    if (out.length >= MAX_WEB_ORIGINS) break;
  }
  return out;
}

/** True when a request `Origin` may read owner file / upload routes. Exact string match only. */
export function isAllowedFileCorsOrigin(
  origin: string | null | undefined,
  opts: { isProd: boolean; webOrigins: readonly string[] },
): boolean {
  if (typeof origin !== "string" || origin === "") return false;
  if (PROD_FILE_CORS_ORIGINS.has(origin)) return true;
  if (opts.webOrigins.includes(origin)) return true;
  if (opts.isProd) return false;
  return DEV_FILE_CORS_ORIGINS.has(origin);
}
