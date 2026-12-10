// Ownership: the type an image blob is created with — sniffed from the bytes and limited to png/jpeg/gif/webp. The
// server's Content-Type is only a hint (and only when it is on the list): an `<img>` is safe either way, but nothing
// else gets to decide what a blob URL claims to be.
const ALLOWED = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

function sniff(b: Uint8Array): string | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    return "image/webp";
  }
  return null;
}

export function imageBlobType(bytes: Uint8Array, headerType: string | null | undefined): string {
  const sniffed = sniff(bytes);
  if (sniffed) return sniffed;
  const hinted = (headerType ?? "").split(";")[0]!.trim().toLowerCase();
  // A recognised raster signature always wins; an SVG or HTML body never becomes an image type.
  const looksLikeMarkup = bytes.length > 0 && /^\s*</.test(new TextDecoder().decode(bytes.subarray(0, 64)));
  return ALLOWED.has(hinted) && !looksLikeMarkup ? hinted : "application/octet-stream";
}

/** An object URL for image bytes with an allowlisted type. */
export function imageObjectUrl(bytes: Uint8Array, headerType: string | null | undefined): string {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return URL.createObjectURL(new Blob([copy], { type: imageBlobType(bytes, headerType) }));
}
