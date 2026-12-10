// Ownership: iPhone build: expo-image keeps its own memory and disk cache, so a picture's source is the signed URL itself
// and nothing is held. (The web build caches blobs: imageSrc.web.ts.)

/** A version's picture already in memory (web only). */
export function cachedImage(_versionId: string | null): string | null {
  return null;
}

/** The source to draw for `versionId` once its signed URL is known. */
export function useImageSrc(_versionId: string | null, url: string | null, _bytes: number | null | undefined): string | null {
  return url;
}

export function clearImageCache(): void {}
