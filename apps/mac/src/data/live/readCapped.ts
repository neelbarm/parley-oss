// Ownership: reads a Response body as text while enforcing a byte cap during the stream (never after buffering it all).

export const MAX_PREVIEW_BYTES = 1024 * 1024;

export class FileTooLargeError extends Error {
  constructor() {
    super("This file is too large to preview.");
    this.name = "FileTooLargeError";
  }
}

export async function readTextCapped(res: Response, maxBytes = MAX_PREVIEW_BYTES): Promise<string> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new FileTooLargeError();
  }
  if (!res.body) {
    const text = await res.text();
    if (new TextEncoder().encode(text).length > maxBytes) throw new FileTooLargeError();
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new FileTooLargeError();
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}
