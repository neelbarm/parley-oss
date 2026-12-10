// Ownership: signed whole-file fetch with one fresh re-mint on 401 and a streaming byte cap. Media seeking uses the
// element's own Range requests, so there is no range path here.
import { MAX_ANY_UPLOAD_BYTES } from "@parley/core";

async function readBytesCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const lenHeader = res.headers.get("Content-Length");
  if (lenHeader) {
    const n = Number(lenHeader);
    if (Number.isFinite(n) && n > maxBytes) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error("File is larger than Parley allows.");
    }
  }
  const reader = res.body?.getReader();
  if (!reader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) throw new Error("File is larger than Parley allows.");
    return buf;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error("File is larger than Parley allows.");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export type FetchSignedBytesDeps = {
  getUrl: (forceRefresh: boolean) => Promise<string | null>;
  fetchImpl: (url: string, init: RequestInit) => Promise<Response>;
  maxBytes?: number;
};

/** Fetches a signed URL. On HTTP 401 (expired signed URL), re-mints once via `getUrl(true)` (fresh) and retries. */
export async function fetchSignedBytes(
  deps: FetchSignedBytesDeps,
  opts?: { signal?: AbortSignal },
): Promise<{ bytes: Uint8Array; mime: string; status: number; totalBytes?: number }> {
  const maxBytes = deps.maxBytes ?? MAX_ANY_UPLOAD_BYTES;

  const attempt = async (forceRefresh: boolean): Promise<Response> => {
    const url = await deps.getUrl(forceRefresh);
    if (!url) throw new Error("File URL unavailable.");
    const init: RequestInit = {
      cache: "no-store",
      referrerPolicy: "no-referrer",
      ...(opts?.signal ? { signal: opts.signal } : {}),
    };
    return await deps.fetchImpl(url, init);
  };

  let res = await attempt(false);
  if (res.status === 401) {
    await res.body?.cancel().catch(() => undefined);
    res = await attempt(true);
  }

  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`Couldn't load file (HTTP ${res.status}).`);
  }

  const mime = res.headers.get("Content-Type") ?? "application/octet-stream";
  const bytes = await readBytesCapped(res, maxBytes);
  return { bytes, mime, status: res.status, totalBytes: bytes.byteLength };
}
