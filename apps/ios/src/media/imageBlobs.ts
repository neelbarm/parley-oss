// Ownership: The web build's image cache (review web wave 1 #6). Signed file links answer `no-store` and every card remount
// would download the picture again (scrolling back, switching rooms, closing the viewer), which counts against the free
// plan's file bandwidth. Images up to 2 MB are fetched once per version into a blob URL and shared by the card, the viewer
// and later remounts; the least recently used unused ones are revoked past 40 entries or 24 MB. Anything else (a bigger
// file, no CORS, not an image) falls back to the signed URL itself. DOM-free: the platform's fetch and blob URLs are passed in.

export const IMAGE_BLOB_MAX_BYTES = 2 * 1024 * 1024;
export const IMAGE_BLOB_MAX_ENTRIES = 40;
export const IMAGE_BLOB_MAX_TOTAL_BYTES = 24 * 1024 * 1024;

export type ImageBlobDeps = {
  fetch: (url: string, init: { credentials: "omit"; signal: AbortSignal }) => Promise<{ ok: boolean; headers: { get: (k: string) => string | null }; blob: () => Promise<Blob> }>;
  createObjectURL: (b: Blob) => string;
  revokeObjectURL: (u: string) => void;
};

type Entry = { url: string; bytes: number; users: number };

export type ImageBlobCache = {
  /** The blob URL for a version already fetched (touches it as recently used), or null. */
  peek: (versionId: string) => string | null;
  /** Fetches (once per version) and holds the blob; null means "use the signed URL". Pair with `release`. */
  acquire: (versionId: string, signedUrl: string, knownBytes?: number | null) => Promise<string | null>;
  /** Marks the blob held while a picture shows it (never revoked while held). */
  hold: (versionId: string) => void;
  release: (versionId: string) => void;
  /** Sign-out: every blob URL revoked. */
  clear: () => void;
  size: () => { entries: number; bytes: number };
};

export function createImageBlobCache(deps: ImageBlobDeps, limits = { entries: IMAGE_BLOB_MAX_ENTRIES, bytes: IMAGE_BLOB_MAX_TOTAL_BYTES }): ImageBlobCache {
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, Promise<string | null>>();
  let generation = 0;

  const touch = (id: string, e: Entry) => {
    entries.delete(id);
    entries.set(id, e);
  };
  const total = () => [...entries.values()].reduce((s, e) => s + e.bytes, 0);
  const evict = () => {
    let bytes = total();
    for (const [id, e] of [...entries]) {
      if (entries.size <= limits.entries && bytes <= limits.bytes) break;
      if (e.users > 0) continue;
      entries.delete(id);
      bytes -= e.bytes;
      deps.revokeObjectURL(e.url);
    }
  };

  const load = async (versionId: string, signedUrl: string): Promise<string | null> => {
    const gen = generation;
    const ctrl = new AbortController();
    try {
      const res = await deps.fetch(signedUrl, { credentials: "omit", signal: ctrl.signal });
      const declared = Number(res.headers.get("content-length") ?? "");
      if (!res.ok || (Number.isFinite(declared) && declared > IMAGE_BLOB_MAX_BYTES)) {
        ctrl.abort();
        return null;
      }
      const blob = await res.blob();
      if (blob.size === 0 || blob.size > IMAGE_BLOB_MAX_BYTES || !blob.type.startsWith("image/")) return null;
      if (gen !== generation) return null;
      const url = deps.createObjectURL(blob);
      entries.set(versionId, { url, bytes: blob.size, users: 0 });
      evict();
      return entries.has(versionId) ? url : null;
    } catch {
      return null;
    }
  };

  return {
    peek: (versionId) => {
      const e = entries.get(versionId);
      if (!e) return null;
      touch(versionId, e);
      return e.url;
    },
    acquire: (versionId, signedUrl, knownBytes) => {
      const hit = entries.get(versionId);
      if (hit) {
        touch(versionId, hit);
        return Promise.resolve(hit.url);
      }
      if (knownBytes != null && knownBytes > IMAGE_BLOB_MAX_BYTES) return Promise.resolve(null);
      const running = inflight.get(versionId);
      if (running) return running;
      const p = load(versionId, signedUrl).finally(() => inflight.delete(versionId));
      inflight.set(versionId, p);
      return p;
    },
    hold: (versionId) => {
      const e = entries.get(versionId);
      if (e) e.users += 1;
    },
    release: (versionId) => {
      const e = entries.get(versionId);
      if (!e) return;
      e.users = Math.max(0, e.users - 1);
      evict();
    },
    clear: () => {
      generation += 1;
      for (const e of entries.values()) deps.revokeObjectURL(e.url);
      entries.clear();
      inflight.clear();
    },
    size: () => ({ entries: entries.size, bytes: total() }),
  };
}
