// Ownership: Pure artifact text for cards and the viewer: the one-line lede, up to three preview rows, the caps footer
// label ("memo, second draft") and which kinds iPhone renders. No "·" chains (DESIGN-V4 rule 12).
import { blocksArtifactSchema, extractChecklistProgress, type ArtifactKind, type BlocksArtifact, type VersionPreview } from "@parley/core";
import { formatBytes } from "../lib/format";

/** Kinds the viewer draws from their text (pages, drawings and unknown kinds never; stored files have their own viewers). */
export const RENDERED_KINDS: readonly ArtifactKind[] = ["blocks", "markdown", "code", "json", "csv", "link"];

/** Stored binary files: fetched only through the app's signed `/files/signed/…` links, never as text. */
export const FILE_KINDS: readonly ArtifactKind[] = ["image", "audio", "video", "pdf", "office"];

export function isFileKind(kind: ArtifactKind): boolean {
  return FILE_KINDS.includes(kind);
}

const TEXT_KINDS: readonly ArtifactKind[] = ["blocks", "markdown", "code", "json", "csv", "link", "html", "app", "svg"];

/** Stored files, and kinds this build doesn't know that arrive with stored-file metadata, get the size footer. */
export function usesFileFooter(kind: ArtifactKind, preview: VersionPreview | null | undefined): boolean {
  return isFileKind(kind) || (!TEXT_KINDS.includes(kind) && Boolean(preview && preview.bytes > 0));
}

/** Which preview a card draws (DESIGN-V4 §9.6a). Anything unknown is a plain file card with one sentence. */
export type PreviewKind = "blocks" | "image" | "audio" | "video" | "pdf" | "csv" | "code" | "markdown" | "link" | "sentence";

export function previewKindFor(kind: ArtifactKind): PreviewKind {
  switch (kind) {
    case "blocks":
    case "image":
    case "audio":
    case "video":
    case "pdf":
    case "csv":
    case "markdown":
    case "link":
      return kind as PreviewKind;
    case "code":
    case "json":
      return "code";
    default:
      return "sentence";
  }
}

/** "Spreadsheet", "Word document", "Presentation" from the sniffed type. */
export function officeWord(mime: string | null | undefined): string {
  const m = (mime ?? "").toLowerCase();
  if (m.includes("spreadsheet") || m.includes("excel")) return "Spreadsheet";
  if (m.includes("presentation") || m.includes("powerpoint")) return "Presentation";
  if (m.includes("word") || m.includes("opendocument.text")) return "Word document";
  return "Document";
}

/** The one sentence a card shows for a kind it draws nothing of (V4 §9.6a): pages, drawings, documents, unknown files. */
export function fileSentence(kind: ArtifactKind, preview: VersionPreview | null | undefined): string {
  const size = preview ? formatBytes(preview.bytes) : "";
  switch (kind) {
    case "html":
    case "app":
      return "Web page, opens on your Mac with scripts off.";
    case "svg":
      return "Drawing, opens on your Mac.";
    case "office":
      return size ? `${officeWord(preview?.mime)}, ${size}.` : `${officeWord(preview?.mime)}.`;
    default:
      return size ? `File, ${size}.` : "A file this app doesn't show.";
  }
}

/**
 * The caps footer for a stored file: kind, draft past the first, pages for a PDF, then the size ("audio, 3.2 MB",
 * "pdf, 12 pages, 1.7 MB", "image, second draft, 240 KB"). Provenance ("filed by you") is added by the card.
 */
export function fileFooter(kind: ArtifactKind, version: number, preview: VersionPreview | null | undefined): string {
  const parts = [kind === "office" ? officeWord(preview?.mime).toLowerCase() : kindWord(kind, null)];
  if (version > 1) parts.push(draftLabel(version));
  if (kind === "pdf" && preview?.pageCount) parts.push(`${preview.pageCount} ${preview.pageCount === 1 ? "page" : "pages"}`);
  // Documents and unknown kinds already say their size in the card's one sentence; the footer doesn't repeat it.
  if (preview && preview.bytes > 0 && previewKindFor(kind) !== "sentence") parts.push(formatBytes(preview.bytes));
  return parts.join(", ");
}

export function isRenderedKind(kind: ArtifactKind): boolean {
  return RENDERED_KINDS.includes(kind);
}

export type UnsupportedKindCopy = {
  /** One-line card preview. */
  card: string;
  /** Viewer heading. */
  title: string;
  /** Viewer body: calm, says what to do instead. */
  body: string;
  /** True when the artifact is text the owner can copy as source. */
  copySource: boolean;
};

/** Calm copy for kinds Parley never draws on iPhone: agent pages are never run, drawings never drawn, unknown kinds wait. */
export function unsupportedKindCopy(kind: ArtifactKind): UnsupportedKindCopy {
  switch (kind) {
    case "html":
    case "app":
      return {
        card: fileSentence(kind, null),
        title: "Not shown on iPhone",
        body: "Parley doesn't run pages from agents. Copy the source or open it on your Mac.",
        copySource: true,
      };
    case "svg":
      return {
        card: fileSentence(kind, null),
        title: "Not shown on iPhone",
        body: "Parley doesn't draw files from agents. Copy the source or open it on your Mac.",
        copySource: true,
      };
    default:
      return {
        card: fileSentence(kind, null),
        title: "Not shown on iPhone",
        body: "Parley doesn't show this kind of file on iPhone. Open it on your Mac.",
        copySource: false,
      };
  }
}

/** True when the card or viewer needs the version's UTF-8 text body from `/files/:versionId`. */
export function needsTextContent(kind: ArtifactKind): boolean {
  return (isRenderedKind(kind) && kind !== "link") || unsupportedKindCopy(kind).copySource;
}

export function parseBlocks(content: string | undefined): BlocksArtifact | null {
  if (!content) return null;
  try {
    const res = blocksArtifactSchema.safeParse(JSON.parse(content));
    return res.success ? res.data : null;
  } catch {
    return null;
  }
}

/** Parses CSV with quoted fields and escaped quotes; caps rows for display. */
export function parseCsv(text: string, maxRows = 500): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (rows.length >= maxRows) return rows;
    } else field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim().length));
}

function firstLine(s: string): string {
  return s.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
}

/** One calm line under the card title; never more. */
export function artifactPreview(
  kind: ArtifactKind,
  content: string | undefined,
  opts: { ticks?: Record<string, boolean>; url?: string | null; preview?: VersionPreview | null } = {},
): string {
  switch (kind) {
    case "blocks": {
      const doc = parseBlocks(content);
      if (!doc) return "Loading…";
      const progress = extractChecklistProgress(content, opts.ticks);
      const lead = doc.blocks.find((b) => b.type === "callout" || b.type === "text" || b.type === "report");
      const leadText = lead && "text" in lead ? lead.text : "";
      if (progress && !leadText) return `${progress.done} of ${progress.total} done`;
      return firstLine(leadText) || (progress ? `${progress.done} of ${progress.total} done` : "Document");
    }
    case "markdown": {
      if (!content) return "Loading…";
      const body = content.split("\n").filter((l) => l.trim() && !/^#{1,6}\s/.test(l.trim()));
      return firstLine(body.join("\n").replace(/^\s*(\d+[.)]|[-*>])\s*/gm, "").replace(/[*_`]/g, ""));
    }
    case "code": {
      if (!content) return "Loading…";
      const line = content.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("#!")) ?? "";
      return line;
    }
    case "json": {
      if (!content) return "Loading…";
      try {
        const v: unknown = JSON.parse(content);
        if (Array.isArray(v)) return `JSON, ${v.length} items`;
        if (v && typeof v === "object") return `JSON, ${Object.keys(v).length} keys`;
        return "JSON value";
      } catch {
        return "JSON";
      }
    }
    case "csv": {
      if (!content) return "Loading…";
      const rows = parseCsv(content);
      const cols = rows[0]?.length ?? 0;
      return `${Math.max(0, rows.length - 1)} rows, ${cols} columns`;
    }
    case "link":
      try {
        return new URL(opts.url ?? content ?? "").host;
      } catch {
        return "Link";
      }
    case "image":
    case "audio":
    case "video":
    case "pdf":
      return "";
    case "office":
      return fileSentence(kind, opts.preview);
    default:
      return unsupportedKindCopy(kind).card;
  }
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth"];

/** "second draft" for v2; "draft 7" past five. */
export function draftLabel(n: number): string {
  return n >= 1 && n <= ORDINALS.length ? `${ORDINALS[n - 1]} draft` : `draft ${n}`;
}

/** The kind word for a card footer and viewer header, lower case (the caps style uppercases it). */
export function kindWord(kind: ArtifactKind, doc: BlocksArtifact | null, slug?: string | null): string {
  if (slug === "today") return "brief";
  switch (kind) {
    case "blocks": {
      // Named for what the document leads with: a bare checklist is a checklist, a bare table a comparison.
      const lead = doc?.blocks.find((b) => b.type !== "heading");
      if (lead?.type === "checklist") return "checklist";
      if (lead?.type === "table") return "comparison";
      if (lead?.type === "draft") return "draft reply";
      return "memo";
    }
    case "markdown":
      return "note";
    case "code":
      return "code";
    case "json":
      return "data";
    case "csv":
      return "table";
    case "link":
      return "link";
    case "html":
    case "app":
      return "web page";
    case "svg":
      return "drawing";
    case "image":
      return "image";
    case "pdf":
      return "pdf";
    case "audio":
      return "audio";
    case "video":
      return "video";
    default:
      return "file";
  }
}

/** Uppercase kind label ("AUDIO", "VIDEO", "FILE"). */
export function kindLabel(kind: ArtifactKind, doc: BlocksArtifact | null = null, slug?: string | null): string {
  return kindWord(kind, doc, slug).toUpperCase();
}

/** "memo, second draft". */
export function footerLabel(kind: ArtifactKind, version: number, doc: BlocksArtifact | null, slug?: string | null): string {
  return `${kindWord(kind, doc, slug)}, ${draftLabel(version)}`;
}

export type PreviewRow = { text: string; done?: boolean };

/** Up to three rows the card shows of itself: first checklist items, or a comparison's first column. */
export function cardPreviewRows(kind: ArtifactKind, content: string | undefined, ticks: Record<string, boolean> = {}, max = 3): PreviewRow[] {
  if (kind !== "blocks") return [];
  const doc = parseBlocks(content);
  if (!doc) return [];
  const list = doc.blocks.find((b) => b.type === "checklist");
  if (list && list.type === "checklist") {
    return list.items.slice(0, max).map((i) => ({ text: i.text, done: i.id in ticks ? Boolean(ticks[i.id]) : Boolean(i.done) }));
  }
  const table = doc.blocks.find((b) => b.type === "table");
  if (table && table.type === "table") return table.rows.slice(0, Math.min(max, 2)).map((r) => ({ text: r[0] ?? "" })).filter((r) => r.text);
  return [];
}

/** CSV card: first `rows` rows × first `cols` columns under the header, and how many rows are left out. */
export function csvMiniTable(content: string, rows = 4, cols = 4): { header: string[]; rows: string[][]; more: number } {
  const all = parseCsv(content);
  const [head, ...body] = all;
  if (!head) return { header: [], rows: [], more: 0 };
  return {
    header: head.slice(0, cols),
    rows: body.slice(0, rows).map((r) => head.slice(0, cols).map((_, i) => r[i] ?? "")),
    more: Math.max(0, body.length - rows),
  };
}

const LANGUAGE_BY_EXT: Record<string, string> = {
  sh: "bash", bash: "bash", zsh: "zsh", py: "python", ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript",
  mjs: "javascript", json: "json", swift: "swift", rs: "rust", go: "go", rb: "ruby", yml: "yaml", yaml: "yaml", toml: "toml",
  sql: "sql", css: "css", scss: "scss", kt: "kotlin", java: "java", c: "c", h: "c", cpp: "c++", php: "php", xml: "xml",
};

/** The language shown in a code card's footer: from the file name, else "json" for data, else null. */
export function codeLanguage(kind: ArtifactKind, title: string): string | null {
  const m = /\.([A-Za-z0-9+]+)$/.exec(title.trim());
  const ext = m?.[1]?.toLowerCase();
  if (ext && LANGUAGE_BY_EXT[ext]) return LANGUAGE_BY_EXT[ext]!;
  return kind === "json" ? "json" : null;
}

/** First `n` lines of a code or data card (JSON is pretty-printed first, so one long line still reads). */
export function codeLines(kind: ArtifactKind, content: string, n = 6): string[] {
  let text = content;
  if (kind === "json") {
    try {
      text = JSON.stringify(JSON.parse(content), null, 2);
    } catch {
      text = content;
    }
  }
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  while (lines.length && !lines[0]!.trim()) lines.shift();
  return lines.slice(0, n).map((l) => l.replace(/\t/g, "  "));
}

/** First `n` lines of a note as plain text: headings lose their marks (never bigger than the card title), lists their bullets. */
export function markdownLede(content: string, n = 3, title?: string): string[] {
  const out: string[] = [];
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  let fenced = false;
  for (const raw of content.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(raw)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const line = raw
      .replace(/^\s*#{1,6}\s+/, "")
      .replace(/^\s*>\s?/, "")
      .replace(/^\s*(\d+[.)]|[-*+])\s+(\[[ xX]\]\s+)?/, "")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>/g, "")
      .replace(/[*_`~]/g, "")
      .trim();
    // A first heading that repeats the card's title adds nothing.
    if (line && !(out.length === 0 && title && /^\s*#{1,6}\s/.test(raw) && same(line, title))) out.push(line);
    if (out.length >= n) break;
  }
  return out;
}
