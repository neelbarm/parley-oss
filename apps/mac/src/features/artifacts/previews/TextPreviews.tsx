// Ownership: inline card bodies for tables, Markdown, links, web pages and Office files. Code lives in CodeLines.
import { useMemo } from "react";
import type { ArtifactKind } from "../../../data/types";
import { parseCsv } from "../Viewers";
import { officeKindSentence } from "./kindMap";

/** Lines in the file, counted without parsing (quoted newlines make it approximate, which is fine for a row count). */
function countLines(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) n += 1;
  return text.length > 0 && text.charCodeAt(text.length - 1) !== 10 ? n + 1 : n;
}

/** Data rows in a CSV (the header row not counted), without parsing the file. */
export function csvRowCount(text: string | null): number {
  return text ? Math.max(0, countLines(text) - 1) : 0;
}

const CSV_PREVIEW_ROWS = 5;
const CSV_PREVIEW_COLS = 4;

/** Up to five rows; the header in caption 500 ink 3, cells tabular, the first column ink 1. Reads 6 lines. */
export function CsvMiniPreview({ text }: { text: string | null }) {
  const { head, body } = useMemo(() => {
    if (!text) return { head: [] as string[], body: [] as string[][] };
    const all = parseCsv(text, CSV_PREVIEW_ROWS + 1);
    const [h = [], ...rest] = all;
    const cols = Math.min(CSV_PREVIEW_COLS, h.length);
    return { head: h.slice(0, cols), body: rest.slice(0, CSV_PREVIEW_ROWS).map((r) => r.slice(0, cols)) };
  }, [text]);

  if (head.length === 0) return null;
  const numeric = head.map((_, j) => body.length > 0 && body.every((r) => /^[+-]?[\d.,]+%?$/.test(r[j] ?? "")));

  return (
    <table className="preview-csv-table">
      <thead>
        <tr>
          {head.map((h, i) => (
            <th key={i} scope="col" className={numeric[i] ? "num" : ""}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map((r, i) => (
          <tr key={i}>
            {head.map((_, j) => (
              <td key={j} className={numeric[j] ? "num tabular" : "tabular"}>
                {r[j] ?? ""}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Markdown reduced to its words: links keep their text and lose their target, emphasis and code marks drop. */
export function markdownToPlainLine(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<((?:https?|mailto):[^>]+)>/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/, "")
    .replace(/^\s{0,3}>\s?/, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, "")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/(^|\W)[*_](\S(?:.*?\S)?)[*_](?=\W|$)/g, "$1$2")
    .trim();
}

/**
 * The first three lines of a markdown document as plain text. It sits inside the card's open button, so it holds no
 * links or other controls (a link there opened both the link confirm and the viewer).
 */
export function MarkdownCardPreview({ text }: { text: string | null }) {
  const lines = useMemo(() => {
    if (!text) return [];
    const all = text
      .replace(/\r\n/g, "\n")
      .split("\n")
      .filter((l) => l.trim().length > 0 && !/^\s*(```|~~~)/.test(l));
    // Drop a leading heading: the card already shows the title.
    const body = all[0] && /^\s{0,3}#\s/.test(all[0]) ? all.slice(1) : all;
    return body.slice(0, 3).map(markdownToPlainLine).filter((l) => l.length > 0);
  }, [text]);

  if (lines.length === 0) return null;
  return (
    <span className="preview-md-lines preview-md">
      {lines.map((l, i) => (
        <span key={i} className="preview-md-line">
          {l}
        </span>
      ))}
    </span>
  );
}

export function LinkHostMeta({ url }: { url: string | null }) {
  if (!url) return null;
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    host = "";
  }
  if (!host) return null;
  return <span className="preview-link-host">{host}</span>;
}

export function UntrustedHtmlSentence({ kind }: { kind: ArtifactKind }) {
  const text =
    kind === "app"
      ? "Mini app, opens with scripts off."
      : kind === "svg"
        ? "Drawing, opens with scripts off."
        : "Web page, opens with scripts off.";
  return <span className="preview-sentence">{text}</span>;
}

export function OfficePreview({
  title,
  bytes,
  extractedText,
}: {
  title: string;
  bytes: number | null | undefined;
  extractedText?: string | null;
}) {
  if (extractedText && extractedText.trim().length > 0) {
    return <span className="preview-sentence is-clamp3">{extractedText.trim()}</span>;
  }
  return <span className="preview-sentence">{officeKindSentence(title, bytes)}</span>;
}
