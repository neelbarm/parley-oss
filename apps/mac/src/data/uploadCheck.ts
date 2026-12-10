// Ownership: client-side upload checks shared by demo and live — per-kind caps (audio 25 MB, video 50 MB, other 10 MB), core byte sniff, SHA-256.
import {
  MAX_ANY_UPLOAD_BYTES,
  MAX_AUDIO_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  maxUploadBytesForDeclared,
  sanitizeUploadFilename,
  sniffUploadedBytes,
  type AllArtifactKind,
} from "@parley/core";

export type PreparedUpload = {
  filename: string;
  bytes: Uint8Array;
  size: number;
  mime: string;
  kind: AllArtifactKind;
  sha256: string;
};

/** A refusal the owner sees as one calm sentence. */
export class UploadRefused extends Error {}

const MB = 1024 * 1024;

export async function sha256Hex(bytes: Uint8Array | string): Promise<string> {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** The size check runs before any byte is read, so a huge file never lands in memory. */
export function checkUploadSize(size: number, filename = "", declaredMime = ""): string | null {
  if (size <= 0) return "That file is empty.";
  const cap = maxUploadBytesForDeclared(filename, declaredMime);
  if (size > cap) return `That file is ${(size / MB).toFixed(1)} MB. Parley takes files of that kind up to ${cap / MB} MB.`;
  return null;
}

const SNIFF_COPY: Record<string, string> = {
  UNSUPPORTED_FILE_TYPE: "Parley can't take that kind of file. Try a PDF, image, audio, video, text or Office file.",
  EMPTY_FILE: "That file is empty.",
};

function payloadTooLargeCopy(errorText: string): string {
  if (errorText.includes(String(MAX_AUDIO_UPLOAD_BYTES))) return `Parley takes audio up to ${MAX_AUDIO_UPLOAD_BYTES / MB} MB.`;
  if (errorText.includes(String(MAX_VIDEO_UPLOAD_BYTES))) return `Parley takes video up to ${MAX_VIDEO_UPLOAD_BYTES / MB} MB.`;
  return `Parley takes files up to ${MAX_UPLOAD_BYTES / MB} MB.`;
}

/** Reads, sniffs and hashes a file. Throws `UploadRefused` with one sentence when Parley won't take it. */
export async function prepareUpload(file: Pick<File, "name" | "size" | "type" | "arrayBuffer">): Promise<PreparedUpload> {
  const sizeError = checkUploadSize(file.size, file.name, file.type);
  if (sizeError) throw new UploadRefused(sizeError);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new UploadRefused("Couldn't read that file.");
  }
  if (bytes.byteLength <= 0) throw new UploadRefused("That file is empty.");
  if (bytes.byteLength > MAX_ANY_UPLOAD_BYTES) {
    throw new UploadRefused(`That file is ${(bytes.byteLength / MB).toFixed(1)} MB. Parley takes files up to ${MAX_ANY_UPLOAD_BYTES / MB} MB.`);
  }
  const filename = sanitizeUploadFilename(file.name || "Pasted file");
  const sniffed = sniffUploadedBytes({ bytes, filename, declaredMime: file.type });
  if (!sniffed.ok) {
    if (sniffed.code === "PAYLOAD_TOO_LARGE") throw new UploadRefused(payloadTooLargeCopy(sniffed.error));
    throw new UploadRefused(SNIFF_COPY[sniffed.code] ?? "Parley can't take that file.");
  }
  return { filename, bytes, size: bytes.byteLength, mime: sniffed.mime, kind: sniffed.kind, sha256: await sha256Hex(bytes) };
}
