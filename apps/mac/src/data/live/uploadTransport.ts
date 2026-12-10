// Ownership: POSTs upload bytes to the signed `/uploads/:id/:token` URL with progress (webview XHR; CORS allows tauri://localhost).
// The tokenised URL never leaves this module: errors carry a sentence, never the URL.

export type PostBytesResult = { ok: true; storageId: string } | { ok: false; status: number; code: string | null; aborted?: boolean };

/** A stalled upload ends with a sentence instead of an endless "Uploading". */
export const UPLOAD_TIMEOUT_MS = 120_000;

/** Only the Convex site we were built against may receive bytes, and only on its `/uploads/` route. */
export function isTrustedUploadUrl(uploadUrl: string, siteUrl: string): boolean {
  try {
    const u = new URL(uploadUrl);
    const site = new URL(siteUrl);
    return u.protocol === "https:" && u.origin === site.origin && u.pathname.startsWith("/uploads/") && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function postUploadBytes(
  uploadUrl: string,
  bytes: Uint8Array,
  mime: string,
  onProgress: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<PostBytesResult> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve({ ok: false, status: 0, code: null, aborted: true });
    const xhr = new XMLHttpRequest();
    xhr.open("POST", uploadUrl);
    xhr.timeout = UPLOAD_TIMEOUT_MS;
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.onabort = () => resolve({ ok: false, status: 0, code: null, aborted: true });
    xhr.setRequestHeader("Content-Type", mime);
    xhr.responseType = "text";
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded);
    };
    xhr.onload = () => {
      let body: { storageId?: unknown; code?: unknown } | null;
      try {
        body = JSON.parse(xhr.responseText) as { storageId?: unknown; code?: unknown };
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && typeof body?.storageId === "string") {
        resolve({ ok: true, storageId: body.storageId });
        return;
      }
      resolve({ ok: false, status: xhr.status, code: typeof body?.code === "string" ? body.code : null });
    };
    xhr.onerror = () => resolve({ ok: false, status: 0, code: null });
    xhr.ontimeout = () => resolve({ ok: false, status: 0, code: "TIMEOUT" });
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    xhr.send(new Blob([copy], { type: mime }));
  });
}

/** One sentence for a failed POST. */
export function uploadFailureCopy(r: { status: number; code: string | null }): string {
  if (r.code === "TIMEOUT") return "The upload took too long. Try again.";
  if (r.status === 0) return "Couldn't reach Parley. The file wasn't filed.";
  if (r.code === "UPLOAD_EXPIRED" || r.status === 410) return "The upload took too long. Try again.";
  if (r.status === 413 || r.code === "PAYLOAD_TOO_LARGE") return "That file is too large for Parley.";
  return "The file didn't upload. Try again.";
}
