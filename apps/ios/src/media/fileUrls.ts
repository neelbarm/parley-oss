// Ownership: Signed file URLs, minted on demand and kept until shortly before they expire (5 min for files, 60 min for
// audio and video: `signedFileTtlMs` from core). Concurrent asks for one version share one mint; `fresh` always mints
// again (a 401 mid-play). Only the app's own `/files/…` links are ever handed out.
import { signedFileTtlMs } from "@parley/core";

/** Re-mint this long before the server's expiry, so a URL is never handed out with seconds left. */
export const URL_EXPIRY_MARGIN_MS = 60_000;

export type MintedUrl = { url: string | null; kind: string };

export type UrlCache = {
  get: (versionId: string, opts?: { fresh?: boolean }) => Promise<string | null>;
  forget: (versionId: string) => void;
};

export function createUrlCache(mint: (versionId: string) => Promise<MintedUrl | null>, now: () => number = Date.now): UrlCache {
  const held = new Map<string, { url: string | null; expiresAt: number }>();
  const inflight = new Map<string, Promise<string | null>>();
  return {
    get: (versionId, opts) => {
      const hit = held.get(versionId);
      if (!opts?.fresh && hit && hit.expiresAt > now()) return Promise.resolve(hit.url);
      const running = inflight.get(versionId);
      if (running && !opts?.fresh) return running;
      const p = mint(versionId)
        .then((res) => {
          const url = res?.url ?? null;
          if (res) held.set(versionId, { url, expiresAt: now() + signedFileTtlMs(res.kind) - URL_EXPIRY_MARGIN_MS });
          return url;
        })
        .finally(() => {
          if (inflight.get(versionId) === p) inflight.delete(versionId);
        });
      inflight.set(versionId, p);
      return p;
    },
    forget: (versionId) => void held.delete(versionId),
  };
}

/** True for the app's own file routes on its Convex site (or a bundled demo asset); anything else is refused. */
export function isOwnFileUrl(url: string, siteUrl: string | null): boolean {
  if (url.startsWith("/") && !url.startsWith("//")) return true;
  if (!siteUrl) return false;
  try {
    const u = new URL(url);
    const site = new URL(siteUrl);
    return u.origin === site.origin && u.pathname.startsWith("/files/");
  } catch {
    return false;
  }
}
