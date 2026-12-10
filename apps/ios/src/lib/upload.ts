// Ownership: Share a file or photo into the room — client-side limits that mirror the server (10 MB, audio 25 MB, video
// 50 MB, the same MIME sniff, no executables), then create → POST bytes → finalize with injected deps so the flow is
// testable. Every refusal is one calm sentence; nothing here reads a file until the owner has picked it.
import { MAX_AUDIO_UPLOAD_BYTES, MAX_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES, maxUploadBytesForDeclared, sniffUploadedBytes } from "@parley/core";

export type PickedFile = { uri: string; name: string; mime: string; size: number | null };

/** One calm sentence, safe to show as is. */
export class ShareError extends Error {}

export const SHARE_ERRORS = {
  tooBig: "That file is over 10 MB, which is the most Parley can share.",
  tooBigAudio: "That audio is over 25 MB, which is the most Parley can share.",
  tooBigVideo: "That video is over 50 MB, which is the most Parley can share.",
  empty: "That file is empty.",
  type: "Parley can't share that kind of file.",
  failed: "Couldn't share that file. Check the connection and try again.",
  demo: "Sharing files works in a live room, not the demo.",
  offline: "You're offline. Try again when you're back.",
  cancelled: "Stopped. Nothing was shared.",
} as const;

/** The owner pressed Cancel before the file was handed to the room. */
export class ShareCancelled extends ShareError {}

const BLOCKED_EXT = new Set(["exe", "dll", "so", "dylib", "dmg", "pkg", "app", "msi", "apk", "ipa", "bat", "cmd", "com", "scr"]);
const ALLOWED_EXT = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "pdf",
  "mp3", "m4a", "aac", "wav", "ogg", "oga", "opus", "mp4", "m4v", "mov", "docx", "xlsx", "pptx", "doc", "xls", "ppt", "odt", "ods", "odp",
  "md", "markdown", "txt", "log", "json", "csv", "html", "htm", "svg", "xml", "yaml", "yml", "toml", "css", "scss", "sql",
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rs", "swift", "go", "java", "kt", "c", "cc", "cpp", "h", "hpp", "rb", "php", "sh", "bash", "zsh",
]);
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml", "application/pdf", "application/json"]);

export const MAX_SHARE_BYTES = MAX_UPLOAD_BYTES;

/** The sentence for a file over its cap (the cap follows the declared type, as on the server). */
export function tooBigSentence(cap: number): string {
  if (cap >= MAX_VIDEO_UPLOAD_BYTES) return SHARE_ERRORS.tooBigVideo;
  if (cap >= MAX_AUDIO_UPLOAD_BYTES) return SHARE_ERRORS.tooBigAudio;
  return SHARE_ERRORS.tooBig;
}

function extOf(name: string): string {
  const base = name.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot <= 0 || dot === base.length - 1 ? "" : base.slice(dot + 1).toLowerCase();
}

/** Checks the picker's own report (name, type, size) before a single byte is read. Returns the sentence to show, or null. */
export function precheckPicked(file: Pick<PickedFile, "name" | "mime" | "size">): string | null {
  if (file.size !== null && file.size <= 0) return SHARE_ERRORS.empty;
  const cap = maxUploadBytesForDeclared(file.name, file.mime);
  if (file.size !== null && file.size > cap) return tooBigSentence(cap);
  const ext = extOf(file.name);
  if (BLOCKED_EXT.has(ext)) return SHARE_ERRORS.type;
  const mime = file.mime.toLowerCase().split(";")[0]!.trim();
  const known =
    ALLOWED_EXT.has(ext) ||
    ALLOWED_MIME.has(mime) ||
    mime.startsWith("text/") ||
    mime.startsWith("audio/") ||
    mime.startsWith("video/") ||
    mime.includes("officedocument") ||
    mime.includes("opendocument");
  return known ? null : SHARE_ERRORS.type;
}

export type ShareDeps = {
  readBytes: (uri: string) => Promise<Uint8Array>;
  sha256: (bytes: Uint8Array) => Promise<string>;
  create: (a: { filename: string; mime: string; size: number; sha256: string }) => Promise<{ uploadId: string; uploadUrl: string }>;
  post: (url: string, bytes: Uint8Array, mime: string, signal?: AbortSignal) => Promise<string>;
  finalize: (a: { uploadId: string; storageId: string }) => Promise<void>;
};

export type ShareOptions = {
  /** Cancel stops the share at the next step; once the room has been told (finalize), it is shared and cancel is moot. */
  signal?: AbortSignal;
  /** False means nothing is sent: the share fails at once instead of queueing to run later. */
  online?: () => boolean;
};

/** Runs the whole share. Throws `ShareError` with the sentence to show; any other failure becomes the connection sentence. */
export async function shareFile(file: PickedFile, deps: ShareDeps, opts: ShareOptions = {}): Promise<void> {
  const early = precheckPicked(file);
  if (early) throw new ShareError(early);
  const offline = () => opts.online !== undefined && !opts.online();
  const stopped = () => {
    if (opts.signal?.aborted) throw new ShareCancelled(SHARE_ERRORS.cancelled);
  };
  try {
    if (offline()) throw new ShareError(SHARE_ERRORS.offline);
    const bytes = await deps.readBytes(file.uri);
    stopped();
    if (bytes.byteLength === 0) throw new ShareError(SHARE_ERRORS.empty);
    const cap = maxUploadBytesForDeclared(file.name, file.mime);
    if (bytes.byteLength > cap) throw new ShareError(tooBigSentence(cap));
    // The same sniff the server runs (with each kind's own cap), so a file it would refuse is refused here first.
    const sniff = sniffUploadedBytes({ bytes, filename: file.name, declaredMime: file.mime });
    if (!sniff.ok) throw new ShareError(sniff.code === "PAYLOAD_TOO_LARGE" ? tooBigSentence(cap) : sniff.code === "EMPTY_FILE" ? SHARE_ERRORS.empty : SHARE_ERRORS.type);
    const sha256 = await deps.sha256(bytes);
    stopped();
    // A create made offline would wait for the connection and run later, so the check comes right before it.
    if (offline()) throw new ShareError(SHARE_ERRORS.offline);
    const { uploadId, uploadUrl } = await deps.create({ filename: file.name, mime: file.mime || sniff.mime, size: bytes.byteLength, sha256 });
    stopped();
    const storageId = await deps.post(uploadUrl, bytes, file.mime || sniff.mime, opts.signal);
    stopped();
    if (offline()) throw new ShareError(SHARE_ERRORS.offline);
    await deps.finalize({ uploadId, storageId });
  } catch (err) {
    if (err instanceof ShareError) throw err;
    if (opts.signal?.aborted) throw new ShareCancelled(SHARE_ERRORS.cancelled);
    throw new ShareError(SHARE_ERRORS.failed);
  }
}
