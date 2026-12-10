// Ownership: Native stand-in for the web pdf.js loader. The iPhone app draws no PDF pages yet (QuickLook comes with the
// native build): cards show the page count, and the viewer hands the file to the system ("Open in…").
export const PDF_WORKER_PATH = "";

export type PdfHandle = { doc: unknown; pages: number; destroy: () => void };

export async function openPdf(_url: string, _opts?: { whole?: boolean }): Promise<PdfHandle> {
  throw new Error("PDF pages are drawn on the web build only.");
}

export function renderPage(_doc: unknown, _n: number, _canvas: unknown, _cssWidth: number): { promise: Promise<number>; cancel: () => void } {
  return { promise: Promise.reject(new Error("PDF pages are drawn on the web build only.")), cancel: () => undefined };
}

export async function pageAspect(_doc: unknown, _n: number): Promise<number> {
  return 1.294;
}
