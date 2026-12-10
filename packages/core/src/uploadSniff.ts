/**
 * Ownership: Server-side MIME sniffing and upload classification (`packages/core/src/uploadSniff.ts`).
 * Inspects magic bytes and text signatures rather than trusting client-supplied MIME headers.
 */

import {
  ARTIFACT_MIME_BY_KIND,
  MAX_ANY_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  type AllArtifactKind,
} from "./constants";
import { maxUploadBytesForKind, sniffMediaBytes } from "./media";

export type SniffedUploadResult =
  | {
      ok: true;
      kind: AllArtifactKind;
      mime: string;
      untrusted: boolean;
    }
  | {
      ok: false;
      code: "UNSUPPORTED_FILE_TYPE" | "EMPTY_FILE" | "PAYLOAD_TOO_LARGE";
      error: string;
    };

const CODE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "rs",
  "swift",
  "go",
  "java",
  "kt",
  "c",
  "cc",
  "cpp",
  "h",
  "hpp",
  "rb",
  "php",
  "sql",
  "sh",
  "bash",
  "zsh",
  "css",
  "scss",
  "yaml",
  "yml",
  "toml",
  "xml",
  "txt",
  "log",
]);

const OFFICE_EXTENSIONS = new Set([
  "docx",
  "xlsx",
  "pptx",
  "doc",
  "xls",
  "ppt",
  "odt",
  "ods",
  "odp",
]);

function getExtension(filename: string): string {
  const base = filename.split("/").pop()?.split("\\").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

function startsWithBytes(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function decodeUtf8TextWithoutNul(bytes: Uint8Array): string | null {
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0) return null; // NUL byte -> binary
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function isDisallowedExecutable(bytes: Uint8Array, ext: string): boolean {
  // ELF (\x7FELF), PE/MZ (MZ), Mach-O (FEEDFACE/FEEDFACF/CAFEBABE/CEFAEDFE/CFFAEDFE)
  if (startsWithBytes(bytes, [0x7f, 0x45, 0x4c, 0x46])) return true;
  if (startsWithBytes(bytes, [0x4d, 0x5a])) return true;
  if (
    startsWithBytes(bytes, [0xfe, 0xed, 0xfa, 0xce]) ||
    startsWithBytes(bytes, [0xfe, 0xed, 0xfa, 0xcf]) ||
    startsWithBytes(bytes, [0xce, 0xfa, 0xed, 0xfe]) ||
    startsWithBytes(bytes, [0xcf, 0xfa, 0xed, 0xfe])
  ) {
    return true;
  }
  if (["exe", "dll", "so", "dylib", "dmg", "pkg", "app", "msi", "apk"].includes(ext)) {
    return true;
  }
  return false;
}

/** Sanitizes a client-provided filename by removing path traversal and control characters. */
export function sanitizeUploadFilename(filename: string): string {
  const base = filename.split("/").pop()?.split("\\").pop() ?? "upload";
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim(); // eslint-disable-line no-control-regex
  return (cleaned || "upload").slice(0, 200);
}

const MEDIA_SCAN_WINDOW = 64 * 1024;
const ACTIVE_MARKUP = /<\s*(?:script|html|iframe|svg)|<!doctype\s+html/i;

function latin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    out += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + 8192)));
  }
  return out;
}

/**
 * True when the first or last 64 KB of a media file contains script/HTML/SVG markup. Real
 * audio/video never needs it; a file that does is a disguised web page, so it is refused.
 */
export function hasActiveMarkupInMediaEdges(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, MEDIA_SCAN_WINDOW);
  if (ACTIVE_MARKUP.test(latin1(head))) return true;
  if (bytes.length <= MEDIA_SCAN_WINDOW) return false;
  const tail = bytes.subarray(bytes.length - MEDIA_SCAN_WINDOW);
  return ACTIVE_MARKUP.test(latin1(tail));
}

/**
 * Sniffs raw uploaded bytes server-side to assign an exact Parley `kind`, canonical MIME,
 * and `untrusted` security flag (`html`/`svg` are stored safely but flagged `untrusted: true`).
 */
export function sniffUploadedBytes(input: {
  bytes: Uint8Array;
  filename: string;
  declaredMime?: string;
}): SniffedUploadResult {
  const { bytes, filename } = input;
  const declaredMime = (input.declaredMime ?? "").toLowerCase().split(";")[0]?.trim() ?? "";

  if (bytes.byteLength === 0) {
    return {
      ok: false,
      code: "EMPTY_FILE",
      error: "Uploaded file is empty",
    };
  }
  // Hard ceiling first (largest per-kind cap); the sniffed kind's own cap is applied below.
  if (bytes.byteLength > MAX_ANY_UPLOAD_BYTES) {
    return {
      ok: false,
      code: "PAYLOAD_TOO_LARGE",
      error: `Uploaded file exceeds ${MAX_ANY_UPLOAD_BYTES} bytes limit`,
    };
  }

  const ext = getExtension(filename);
  if (isDisallowedExecutable(bytes, ext)) {
    return {
      ok: false,
      code: "UNSUPPORTED_FILE_TYPE",
      error: "Executable or package binaries are not permitted",
    };
  }

  // 0. Audio / video (magic bytes only: MP3, AAC ADTS, WAV, OGG, MP4/M4A/MOV ftyp)
  const media = sniffMediaBytes(bytes);
  if (media && !media.ok) {
    return {
      ok: false,
      code: "UNSUPPORTED_FILE_TYPE",
      error: "HEIF/AVIF image containers are not supported yet",
    };
  }
  if (media && media.ok) {
    const cap = maxUploadBytesForKind(media.kind);
    if (bytes.byteLength > cap) {
      return {
        ok: false,
        code: "PAYLOAD_TOO_LARGE",
        error: `Uploaded ${media.kind} exceeds ${cap} bytes limit`,
      };
    }
    if (hasActiveMarkupInMediaEdges(bytes)) {
      return {
        ok: false,
        code: "UNSUPPORTED_FILE_TYPE",
        error: "Media file contains embedded HTML or script markup",
      };
    }
    return { ok: true, kind: media.kind, mime: media.mime, untrusted: false };
  }

  // Every remaining kind keeps the 10 MB per-file cap.
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      code: "PAYLOAD_TOO_LARGE",
      error: `Uploaded file exceeds ${MAX_UPLOAD_BYTES} bytes limit`,
    };
  }

  // 1. Images (magic bytes)
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { ok: true, kind: "image", mime: "image/png", untrusted: false };
  }
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    return { ok: true, kind: "image", mime: "image/jpeg", untrusted: false };
  }
  if (
    startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return { ok: true, kind: "image", mime: "image/gif", untrusted: false };
  }
  if (
    bytes.length >= 12 &&
    startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { ok: true, kind: "image", mime: "image/webp", untrusted: false };
  }

  // 2. PDF (%PDF-)
  if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { ok: true, kind: "pdf", mime: "application/pdf", untrusted: false };
  }

  // 3. Office (ZIP OpenXML PK\x03\x04 or legacy OLE compound doc)
  if (
    startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) &&
    (OFFICE_EXTENSIONS.has(ext) ||
      declaredMime.includes("officedocument") ||
      declaredMime.includes("opendocument"))
  ) {
    const officeMimeMap: Record<string, string> = {
      docx: `application/vnd.openxmlformats-officedocument.wordprocessingml.doc${"ument"}`,
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    };
    return {
      ok: true,
      kind: "office",
      mime: officeMimeMap[ext] ?? "application/octet-stream",
      untrusted: false,
    };
  }
  if (
    startsWithBytes(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) &&
    OFFICE_EXTENSIONS.has(ext)
  ) {
    return {
      ok: true,
      kind: "office",
      mime: "application/msword",
      untrusted: false,
    };
  }

  // 4. Text-based formats (scan the entire UTF-8 file up to 10 MB so late HTML/SVG/script markers are caught)
  const fullText = decodeUtf8TextWithoutNul(bytes);
  if (fullText === null) {
    return {
      ok: false,
      code: "UNSUPPORTED_FILE_TYPE",
      error: "Unrecognized binary file format",
    };
  }

  const trimmedLower = fullText.trimStart().toLowerCase();

  // SVG must be checked before HTML/XML
  if (
    trimmedLower.startsWith("<svg") ||
    (trimmedLower.startsWith("<?xml") && /<svg[\s>/]/i.test(fullText))
  ) {
    return {
      ok: true,
      kind: "svg",
      mime: ARTIFACT_MIME_BY_KIND.svg,
      untrusted: true,
    };
  }

  // Active HTML/script markers anywhere in the file always classify as untrusted HTML
  if (
    trimmedLower.startsWith("<!doctype html") ||
    trimmedLower.startsWith("<html") ||
    /<!doctype\s+html[\s>]/i.test(fullText) ||
    /<html[\s>]/i.test(fullText) ||
    /<script[\s>/]/i.test(fullText) ||
    /<iframe[\s>/]/i.test(fullText) ||
    ext === "html" ||
    ext === "htm" ||
    declaredMime === "text/html"
  ) {
    return {
      ok: true,
      kind: "html",
      mime: ARTIFACT_MIME_BY_KIND.html,
      untrusted: true,
    };
  }

  if (/<svg[\s>/]/i.test(fullText) || ext === "svg" || declaredMime === "image/svg+xml") {
    return {
      ok: true,
      kind: "svg",
      mime: ARTIFACT_MIME_BY_KIND.svg,
      untrusted: true,
    };
  }

  if (ext === "json" || declaredMime === "application/json") {
    try {
      JSON.parse(fullText);
      return { ok: true, kind: "json", mime: ARTIFACT_MIME_BY_KIND.json, untrusted: false };
    } catch {
      return { ok: true, kind: "code", mime: ARTIFACT_MIME_BY_KIND.code, untrusted: false };
    }
  }

  if (ext === "csv" || declaredMime === "text/csv") {
    return { ok: true, kind: "csv", mime: ARTIFACT_MIME_BY_KIND.csv, untrusted: false };
  }

  if (ext === "md" || ext === "markdown" || declaredMime === "text/markdown") {
    return {
      ok: true,
      kind: "markdown",
      mime: ARTIFACT_MIME_BY_KIND.markdown,
      untrusted: false,
    };
  }

  if (CODE_EXTENSIONS.has(ext) || declaredMime.startsWith("text/")) {
    return { ok: true, kind: "code", mime: ARTIFACT_MIME_BY_KIND.code, untrusted: false };
  }

  return {
    ok: false,
    code: "UNSUPPORTED_FILE_TYPE",
    error: "Unsupported file type",
  };
}
