// Ownership: pdf.js page renderer with the local bundled worker (CSP `worker-src 'self' blob:` allows it). There is no
// main-thread fallback: importing the worker bundle on the page would move every later PDF onto the UI thread.
import * as pdfjsLib from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

let workerConfigured = false;

function configureLocalWorker(): void {
  if (workerConfigured) return;
  workerConfigured = true;
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export type LoadedPdfDocument = {
  doc: PDFDocumentProxy;
  destroy: () => Promise<void>;
};

/** Loads a PDF from raw bytes in the worker; a corrupt, locked or hostile file rejects and is not retried. */
export async function loadPdfDocument(bytes: Uint8Array): Promise<LoadedPdfDocument> {
  configureLocalWorker();
  // pdf.js transfers `data` to the worker, so it gets its own copy (the caller's bytes stay usable).
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  // pdf.js 6 dropped its eval path and the `isEvalSupported` option (and CSP has no 'unsafe-eval'); the spec still asks
  // for it off, so it is passed for any build that reads it.
  const noEval = { isEvalSupported: false } as unknown as Record<string, never>;
  const task = pdfjsLib.getDocument({
    data: copy,
    useSystemFonts: true,
    enableXfa: false,
    disableFontFace: true,
    ...noEval,
  });
  try {
    const doc = await task.promise;
    return { doc, destroy: () => task.destroy() };
  } catch (err) {
    await task.destroy().catch(() => undefined);
    throw err;
  }
}

export type PdfPageRender = {
  /** Resolves with the CSS size once drawn; rejects with `RenderingCancelledException` after `cancel()`. */
  promise: Promise<{ width: number; height: number }>;
  cancel: () => void;
};

/** True for the rejection pdf.js gives a render that was cancelled (a newer page turn took over the canvas). */
export function isRenderCancelled(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { name?: string }).name === "RenderingCancelledException");
}

/**
 * Renders a 1-based page onto a canvas scaled to fit `maxWidth`. The caller keeps the handle and cancels it before the
 * next render on the same canvas: pdf.js refuses two renders on one canvas at once.
 */
export function renderPdfPageToCanvas(
  doc: PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  maxWidth: number,
): PdfPageRender {
  let cancelled = false;
  let task: { cancel?: () => void } | null = null;
  const promise = (async () => {
    const page = await doc.getPage(pageNumber);
    if (cancelled) throw Object.assign(new Error("Rendering cancelled"), { name: "RenderingCancelledException" });
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.max(0.5, Math.min(2.5, maxWidth / Math.max(1, baseViewport.width)));
    const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const viewport = page.getViewport({ scale: scale * dpr });

    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    canvas.style.width = `${Math.round(viewport.width / dpr)}px`;
    canvas.style.height = `${Math.round(viewport.height / dpr)}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    const render = page.render({ canvasContext: ctx, canvas, viewport });
    task = render;
    await render.promise;
    return { width: Math.round(viewport.width / dpr), height: Math.round(viewport.height / dpr) };
  })();
  return {
    promise,
    cancel: () => {
      cancelled = true;
      task?.cancel?.();
    },
  };
}
