// Ownership: artifact kind → card icon / label, and which kinds render natively in this version.
import type { AllArtifactKind } from "@parley/core";
import type { ArtifactKind } from "../../data/types";
import type { IconName } from "../../ui/icons";

export const NATIVE_KINDS: ReadonlySet<ArtifactKind> = new Set([
  "blocks",
  "markdown",
  "code",
  "json",
  "csv",
  "image",
  "audio",
  "video",
  "pdf",
  "office",
]);

export function kindIcon(kind: ArtifactKind, _text?: string | null): IconName {
  switch (kind) {
    case "blocks":
      return "file-text";
    case "markdown":
    case "pdf":
      return "file-text";
    case "code":
    case "json":
      return "file-code";
    case "csv":
      return "table";
    case "link":
      return "link-2";
    case "image":
      return "image";
    case "audio":
      return "audio-lines";
    case "video":
      return "video";
    case "html":
    case "app":
    case "svg":
    case "office":
    default:
      return "file";
  }
}

const LABELS: Record<AllArtifactKind, string> = {
  blocks: "Document",
  markdown: "Note",
  code: "Code",
  json: "JSON",
  csv: "Table",
  html: "Web page",
  app: "Mini app",
  svg: "Drawing",
  image: "Image",
  pdf: "PDF",
  office: "Office file",
  link: "Link",
  audio: "AUDIO",
  video: "VIDEO",
};

export function kindLabel(kind: ArtifactKind): string {
  return Object.prototype.hasOwnProperty.call(LABELS, kind) ? LABELS[kind as AllArtifactKind] : "FILE";
}
