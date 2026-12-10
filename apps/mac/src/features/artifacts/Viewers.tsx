// Ownership: the viewers — code (full file, numbered, never wrapped, added lines tinted), JSON, a table with a sticky
// header, the image on the ground, the PDF reader on surface 2, and the calm states for kinds that open elsewhere.
import { describeArguments } from "@parley/core";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { ArtifactKind } from "../../data/types";
import { useBackend } from "../../data/RoomContext";
import { uiActions } from "../../app/uiStore";
import { Icon } from "../../ui/icons";
import { DocHero } from "../report/DocHero";
import { CardNote } from "./Card";
import { CodeLines, codeText, splitLines } from "./CodeLines";
import { kindLabel } from "./kinds";
import { isRenderCancelled, loadPdfDocument, renderPdfPageToCanvas } from "./pdfRender";
import { formatPreviewBytes, officeKindSentence } from "./previews/kindMap";
import { imageObjectUrl } from "./previews/imageType";

/** The full file: line numbers, horizontal scroll, never wrapped; `added` tints lines new since the previous version. */
export function CodeView({ text, title, added }: { text: string; title: string; added?: ReadonlySet<number> | undefined }) {
  const lines = useMemo(() => splitLines(text), [text]);
  return <CodeLines lines={lines} added={added} className="is-viewer" label={title} />;
}

/**
 * JSON is never raw by default: key and value lines from core's `describeArguments` inside one outlined tile, key in
 * ink 3, value in ink 1, nested keys joined with a comma, lists numbered. "As written" shows the mono source. Text that is not JSON
 * (or is JSON with nothing in it) stays the source view.
 */
export function JsonView({ text, added }: { text: string; added?: ReadonlySet<number> | undefined }) {
  const pretty = useMemo(() => codeText("json", text), [text]);
  const lines = useMemo(() => {
    try {
      return describeArguments(JSON.parse(text));
    } catch {
      return [];
    }
  }, [text]);
  const [written, setWritten] = useState(false);
  if (lines.length === 0) return <CodeView text={pretty} title="data.json" added={added} />;
  return (
    <div className="json-view">
      <p className="rd-arr json-arr">
        <span>Arranged by Parley from the data.</span>
        <button type="button" className="rd-toggle" onClick={() => setWritten((w) => !w)}>
          {written ? "Arranged" : "As written"}
        </button>
      </p>
      {written ? (
        <CodeView text={pretty} title="data.json" added={added} />
      ) : (
        <dl className="json-lines">
          {lines.map((l, i) => (
            <div key={i} className="json-line">
              <dt>{l.label}</dt>
              <dd className={l.mono ? "t-code" : undefined}>{l.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/**
 * RFC-4180-ish CSV parse (quotes, escaped quotes, commas, newlines). With `maxRows` it stops reading once that many
 * rows are complete, so a card preview never walks a 10 MB file.
 */
export function parseCsv(text: string, maxRows = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    if (rows.length >= maxRows) return rows.filter((r) => r.some((c) => c.trim() !== ""));
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** A cell that is a number or an amount ("1,180", "$12.50", "40%", "€3k"): a column of only these is right-aligned. */
const NUMERIC_CELL = /^[+-]?[$£€₹]?[\d.,]+\s?(%|k|m|GB|TB|MB)?$/i;

export function CsvView({ text, hero }: { text: string; hero?: { author: string; where: string; title: string } }) {
  const rows = useMemo(() => parseCsv(text).slice(0, 501), [text]);
  const [head, ...body] = rows;
  if (!head) return <p className="pane-note">This table is empty.</p>;
  const numeric = head.map((_, j) => body.length > 0 && body.every((r) => NUMERIC_CELL.test((r[j] ?? "").trim())));
  return (
    <div className="csv-view">
      {hero ? (
        <DocHero
          author={hero.author}
          where={hero.where}
          title={hero.title}
          chips={[
            { label: "Rows", amount: { figure: String(body.length) } },
            { label: "Columns", amount: { figure: String(head.length) } },
          ]}
        />
      ) : null}
    <div className="viewer-table-wrap">
      <table className="viewer-table">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col" className={numeric[i] ? "num" : ""}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((r, i) => (
            <tr key={i}>
              {head.map((_, j) => (
                <td key={j} className={numeric[j] ? "num tabular" : "tabular"}>{r[j] ?? ""}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </div>
  );
}

export function LaterVersionState({ kind, url }: { kind: ArtifactKind; url: string | null }) {
  if (kind === "link" && url) {
    const host = safeHost(url);
    return (
      <div className="pane-state">
        <p className="pane-note">{host ? `${host} opens in your browser, never inside Parley.` : "Opens in your browser, never inside Parley."}</p>
        <p className="pane-state-url">{url}</p>
        <button type="button" className="btn-primary" onClick={() => uiActions.confirmLink(url)}>
          <Icon name="external-link" size={14} />
          Open in browser
        </button>
      </div>
    );
  }
  return (
    <div className="pane-state">
      <p className="pane-note">
        {kind === "html" || kind === "app" || kind === "svg"
          ? "Scripts are off. Isolated preview ships next; it's safely stored meanwhile."
          : `${kindLabel(kind)} preview opens in a later version. It's safely stored in the room.`}
      </p>
    </div>
  );
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

export function ImageViewer({
  versionId,
  title,
  width,
  height,
  bytes,
}: {
  versionId: string | null;
  title: string;
  width: number | null | undefined;
  height: number | null | undefined;
  bytes: number | null | undefined;
}) {
  const backend = useBackend();
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!versionId) return;
    let alive = true;
    let created: string | null = null;
    const ac = new AbortController();
    setObjectUrl(null);
    setError(false);

    backend
      .getVersionBytes(versionId, { signal: ac.signal })
      .then(({ bytes: raw, mime }) => {
        if (!alive) return;
        if (typeof URL.createObjectURL === "function") {
          created = imageObjectUrl(raw, mime);
          setObjectUrl(created);
        } else {
          setError(true);
        }
      })
      .catch(() => {
        if (alive && !ac.signal.aborted) setError(true);
      });

    return () => {
      alive = false;
      ac.abort();
      if (created && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(created);
    };
  }, [versionId, backend]);

  const dims = width && height ? `${width} × ${height}` : "";
  const size = formatPreviewBytes(bytes);
  const meta = [dims, size].filter(Boolean).join(", ");

  if (error) return <CardNote tone="error" />;

  return (
    <div className="viewer-media-stack">
      <div className="viewer-image-frame" data-loading={!objectUrl}>
        {objectUrl ? (
          <img className="viewer-image" src={objectUrl} alt={title} />
        ) : (
          <span className="viewer-placeholder" aria-busy="true" aria-label="Loading image" />
        )}
      </div>
      {meta ? <p className="viewer-meta tabular">{meta}</p> : null}
    </div>
  );
}

export function PdfReaderViewer({
  versionId,
  title,
  initialPageCount,
  bytes,
}: {
  versionId: string | null;
  title: string;
  initialPageCount: number | null | undefined;
  bytes: number | null | undefined;
}) {
  const backend = useBackend();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [numPages, setNumPages] = useState(initialPageCount ?? 1);
  const [rendering, setRendering] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!versionId) return;
    let alive = true;
    const ac = new AbortController();
    let loadedHandle: { destroy: () => Promise<void> } | null = null;
    setDoc(null);
    setPage(1);
    setError(false);
    setRendering(true);

    backend
      .getVersionBytes(versionId, { signal: ac.signal })
      .then(async ({ bytes: raw }) => {
        if (!alive) return;
        const loaded = await loadPdfDocument(raw);
        loadedHandle = loaded;
        if (!alive) {
          await loaded.destroy();
          return;
        }
        setDoc(loaded.doc);
        setNumPages(loaded.doc.numPages);
      })
      .catch(() => {
        if (alive && !ac.signal.aborted) {
          setError(true);
          setRendering(false);
        }
      });

    return () => {
      alive = false;
      ac.abort();
      if (loadedHandle) void loadedHandle.destroy().catch(() => undefined);
    };
  }, [versionId, backend]);

  // One render per canvas at a time: a page turn cancels the running render before the next starts (pdf.js throws
  // on two), and the cancellation it reports is not an error.
  useEffect(() => {
    if (!doc || !canvasRef.current) return;
    let alive = true;
    setRendering(true);
    const task = renderPdfPageToCanvas(doc, page, canvasRef.current, 680);
    task.promise
      .then(() => {
        if (alive) setRendering(false);
      })
      .catch((err: unknown) => {
        if (!alive || isRenderCancelled(err)) return;
        setError(true);
        setRendering(false);
      });
    return () => {
      alive = false;
      task.cancel();
    };
  }, [doc, page]);

  if (error) return <CardNote tone="error" />;

  const size = formatPreviewBytes(bytes);

  return (
    <div className="viewer-pdf">
      <div className="viewer-pdf-frame" data-loading={rendering}>
        <canvas ref={canvasRef} className="viewer-pdf-canvas" aria-label={`${title}, page ${page} of ${numPages}`} />
      </div>
      <div className="viewer-pdf-toolbar">
        <span className="viewer-meta tabular">
          Page {page} of {numPages}
          {size ? `, ${size}` : ""}
        </span>
        {numPages > 1 ? (
          <span className="viewer-pdf-nav">
            <button type="button" className="icon-btn" aria-label="Previous" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              <Icon name="chevron-left" size={16} />
            </button>
            <button type="button" className="icon-btn" aria-label="Next" disabled={page >= numPages} onClick={() => setPage((p) => Math.min(numPages, p + 1))}>
              <Icon name="chevron-right" size={16} />
            </button>
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function OfficeViewer({ title, bytes }: { title: string; bytes: number | null | undefined }) {
  return (
    <div className="pane-state">
      <p className="pane-note">{officeKindSentence(title, bytes)} Preview isn't supported yet; it's safely stored in the room.</p>
    </div>
  );
}
