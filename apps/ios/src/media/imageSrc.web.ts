// Ownership: Web build: a card's or the viewer's picture comes from the shared blob cache (imageBlobs.ts), so a remount
// shows it at once with no new link and no new download; a picture too big for the cache (or not served with CORS) uses
// the signed URL. The blob is held while the picture is mounted and released when it unmounts.
import { useEffect, useState } from "react";
import { createImageBlobCache, type ImageBlobCache } from "./imageBlobs";

let cache: ImageBlobCache | null = null;
function blobs(): ImageBlobCache {
  cache ??= createImageBlobCache({
    fetch: (url, init) => fetch(url, init),
    createObjectURL: (b) => URL.createObjectURL(b),
    revokeObjectURL: (u) => URL.revokeObjectURL(u),
  });
  return cache;
}

export function cachedImage(versionId: string | null): string | null {
  return versionId ? blobs().peek(versionId) : null;
}

export function useImageSrc(versionId: string | null, url: string | null, bytes: number | null | undefined): string | null {
  const [src, setSrc] = useState<string | null>(() => cachedImage(versionId));
  useEffect(() => {
    if (!versionId) return;
    let alive = true;
    let held = false;
    const hit = blobs().peek(versionId);
    if (hit) {
      blobs().hold(versionId);
      held = true;
      setSrc(hit);
    } else if (url) {
      void blobs()
        .acquire(versionId, url, bytes)
        .then((blob) => {
          if (!alive) return;
          if (blob) {
            blobs().hold(versionId);
            held = true;
          }
          setSrc(blob ?? url);
        });
    }
    return () => {
      alive = false;
      if (held) blobs().release(versionId);
    };
  }, [versionId, url, bytes]);
  return src;
}

/** Sign-out: every cached picture is let go. */
export function clearImageCache(): void {
  cache?.clear();
}
