// Ownership: maps any artifact kind (including unknown future kinds) to its thread preview category, labels, and sizes.
import type { ArtifactKind } from "../../../data/types";

export type PreviewCategory =
  | "image"
  | "audio"
  | "video"
  | "pdf"
  | "office"
  | "csv"
  | "code"
  | "markdown"
  | "link"
  | "html"
  | "blocks"
  | "file";

const PREVIEW_CATEGORY_BY_KIND: Record<string, PreviewCategory> = {
  image: "image",
  audio: "audio",
  video: "video",
  pdf: "pdf",
  office: "office",
  csv: "csv",
  code: "code",
  json: "code",
  markdown: "markdown",
  link: "link",
  html: "html",
  app: "html",
  svg: "html",
  blocks: "blocks",
};

/** Maps any artifact kind (including unknown future strings) to a safe preview category. Never throws. */
export function previewCategoryForKind(kind: ArtifactKind): PreviewCategory {
  return Object.prototype.hasOwnProperty.call(PREVIEW_CATEGORY_BY_KIND, kind)
    ? PREVIEW_CATEGORY_BY_KIND[kind]!
    : "file";
}

const BINARY_CATEGORIES = new Set<PreviewCategory>(["image", "audio", "video", "pdf", "office", "file"]);

export function isBinaryPreviewCategory(cat: PreviewCategory): boolean {
  return BINARY_CATEGORIES.has(cat);
}

/** Formats a byte count cleanly for card footers ("240 KB", "3.2 MB"). */
export function formatPreviewBytes(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Computes a reserved aspect-ratio box style from stored media dimensions so nothing shifts on load. */
export function reservedAspectStyle(
  width: number | null | undefined,
  height: number | null | undefined,
  maxHeight = 280,
): { aspectRatio: string; maxHeight: string } {
  if (width && height && width > 0 && height > 0) {
    // Clamp ultra-tall/ultra-wide ratios reasonably while preserving natural framing.
    const ratio = Math.max(0.45, Math.min(2.6, width / height));
    return { aspectRatio: `${ratio}`, maxHeight: `${maxHeight}px` };
  }
  return { aspectRatio: "16 / 10", maxHeight: `${maxHeight}px` };
}

const CODE_LANG_NAMES: Record<string, string> = {
  sh: "Bash",
  bash: "Bash",
  zsh: "Zsh",
  ts: "TypeScript",
  tsx: "TSX",
  js: "JavaScript",
  jsx: "JSX",
  py: "Python",
  rs: "Rust",
  swift: "Swift",
  json: "JSON",
  yml: "YAML",
  yaml: "YAML",
  sql: "SQL",
  css: "CSS",
};

export function codeLanguageLabel(kind: ArtifactKind, title: string): string {
  if (kind === "json") return "JSON";
  const ext = title.split(".").pop()?.toLowerCase() ?? "";
  return CODE_LANG_NAMES[ext] ?? "Code";
}

export function officeKindSentence(title: string, bytes: number | null | undefined): string {
  const ext = title.split(".").pop()?.toLowerCase() ?? "";
  const noun =
    ext === "docx" || ext === "doc" || ext === "odt"
      ? "Word document"
      : ext === "xlsx" || ext === "xls" || ext === "ods"
        ? "Spreadsheet"
        : ext === "pptx" || ext === "ppt" || ext === "odp"
          ? "Presentation"
          : "Office file";
  const size = formatPreviewBytes(bytes);
  return size ? `${noun}, ${size}.` : `${noun}.`;
}
