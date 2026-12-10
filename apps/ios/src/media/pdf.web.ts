// Ownership: pdf.js for the hosted web app, loaded only when a PDF card or the PDF reader first needs it (its own chunk).
// Agent PDFs are untrusted: no XFA, no scripting (only the core API is used), no eval (v6 has none), no wasm (the CSP has
// no 'wasm-unsafe-eval', so JPX images simply don't draw). The worker is a same-origin file the export copies to
// /pdfjs/pdf.worker.min.js (CSP worker-src 'self' blob:). Range loading fetches only the bytes the first page needs.
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { pdfPixelRatio, type PageJob } from "./pdfPages";

type PdfJs = typeof import("pdfjs-dist");

export const PDF_WORKER_PATH = "/pdfjs/pdf.worker.min.js";

let lib: Promise<PdfJs> | null = null;

function loadPdfJs(): Promise<PdfJs> {
  lib ??= import("pdfjs-dist/legacy/build/pdf.mjs")
    .then((m: PdfJs) => {
      m.GlobalWorkerOptions.workerSrc = PDF_WORKER_PATH;
      return m;
    })
    .catch((err: unknown) => {
      lib = null;
      throw err;
    });
  return lib;
}

export type PdfHandle = { doc: PDFDocumentProxy; pages: number; destroy: () => void };

/**
 * Opens a PDF by URL. By default with range requests (a card's first page fetches only what it needs); `whole` fetches the
 * file in one request, so a reader that draws pages later never meets an expired link (signed files live 5 minutes).
 */
export async function openPdf(url: string, opts: { whole?: boolean } = {}): Promise<PdfHandle> {
  const pdfjs = await loadPdfJs();
  const task: PDFDocumentLoadingTask = pdfjs.getDocument({
    url,
    withCredentials: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: opts.whole === true,
    rangeChunkSize: 65536,
    useSystemFonts: true,
    isOffscreenCanvasSupported: false,
    stopAtErrors: false,
  });
  const doc = await task.promise;
  return { doc, pages: doc.numPages, destroy: () => void task.destroy() };
}

/**
 * Draws page `n` (1-based) into `canvas` at `cssWidth`, sharp up to 2x (a 3x canvas per page exhausts iPhone Safari's
 * canvas memory). Resolves the CSS height; `cancel()` stops the running render (it then rejects).
 */
export function renderPage(doc: PDFDocumentProxy, n: number, canvas: HTMLCanvasElement, cssWidth: number): PageJob<number> {
  let cancelled = false;
  let task: RenderTask | null = null;
  const promise = (async () => {
    const page = await doc.getPage(n);
    if (cancelled) throw new Error("cancelled");
    const base = page.getViewport({ scale: 1 });
    const dpr = pdfPixelRatio(typeof window !== "undefined" ? window.devicePixelRatio : 1);
    const scale = cssWidth / base.width;
    const viewport = page.getViewport({ scale: scale * dpr });
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const cssHeight = Math.round(base.height * scale);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    task = page.render({ canvas, viewport });
    try {
      await task.promise;
    } finally {
      page.cleanup();
    }
    return cssHeight;
  })();
  return {
    promise,
    cancel: () => {
      cancelled = true;
      task?.cancel();
    },
  };
}

/** Height over width of page `n` (a placeholder keeps the reader's scroll steady before and after a page draws). */
export async function pageAspect(doc: PDFDocumentProxy, n: number): Promise<number> {
  const v = (await doc.getPage(n)).getViewport({ scale: 1 });
  return v.width > 0 ? v.height / v.width : 1.294;
}
