// Ownership: The PDF reader in the web viewer — pdf.js draws up to 60 pages one after another at the panel's width, each
// on white with the 10% outline. The file is fetched whole once (a later page never meets an expired 5-minute link), and
// pages draw only near the screen at most 2x, giving their canvas back when far away (PdfPageWindow), so a long PDF
// stays inside iPhone Safari's canvas memory. Text is not selectable (pages are pictures).
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { openPdf, pageAspect, renderPage } from "../../media/pdf";
import { PdfPageWindow } from "../../media/pdfPages";
import { useOutline } from "../previews/media";
import { Txt } from "../ui/Txt";

export const PDF_READER_MAX_PAGES = 60;

function free(canvas: HTMLCanvasElement | undefined) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

export function PdfReader({ url, title, pageCount, onFailed }: { url: string; title: string; pageCount: number | null; onFailed?: () => void }) {
  const host = useRef<HTMLDivElement | null>(null);
  const outline = useOutline();
  const outlineRef = useRef(outline);
  const failedRef = useRef(onFailed);
  failedRef.current = onFailed;
  const [state, setState] = useState<"loading" | "done" | "error">("loading");
  const [pages, setPages] = useState(pageCount ?? 0);

  useEffect(() => {
    outlineRef.current = outline;
    host.current?.querySelectorAll("canvas").forEach((c) => (c.style.boxShadow = `0 0 0 1px ${outline}`));
  }, [outline]);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | null = null;
    let win: PdfPageWindow | null = null;
    let io: IntersectionObserver | null = null;
    const canvases: HTMLCanvasElement[] = [];
    const root = host.current;
    void (async () => {
      try {
        const pdf = await openPdf(url, { whole: true });
        destroy = pdf.destroy;
        if (cancelled || !root) return;
        const doc = pdf.doc as PDFDocumentProxy;
        setPages(pdf.pages);
        const width = root.clientWidth || 340;
        const aspect = await pageAspect(doc, 1);
        if (cancelled) return;
        const count = Math.min(pdf.pages, PDF_READER_MAX_PAGES);
        const slots: HTMLDivElement[] = [];
        for (let n = 1; n <= count; n += 1) {
          const slot = document.createElement("div");
          slot.dataset.page = String(n);
          slot.style.height = `${Math.round(width * aspect)}px`;
          const canvas = document.createElement("canvas");
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `Page ${n} of ${title}`);
          canvas.style.display = "block";
          canvas.style.width = `${width}px`;
          canvas.style.height = "100%";
          canvas.style.borderRadius = "4px";
          canvas.style.boxShadow = `0 0 0 1px ${outlineRef.current}`;
          canvas.style.background = "#fff";
          slot.appendChild(canvas);
          root.appendChild(slot);
          slots.push(slot);
          canvases.push(canvas);
        }
        win = new PdfPageWindow(count, {
          draw: (n) => {
            const job = renderPage(doc as never, n, canvases[n - 1] as never, width);
            void job.promise.then(
              (h) => {
                const slot = slots[n - 1];
                if (slot) slot.style.height = `${h}px`;
              },
              () => undefined,
            );
            return job;
          },
          free: (n) => free(canvases[n - 1]),
          onError: () => {
            if (!cancelled) setState("error");
          },
        });
        if (typeof IntersectionObserver === "undefined") {
          for (let n = 1; n <= Math.min(count, 3); n += 1) win.setVisible(n, true);
        } else {
          io = new IntersectionObserver(
            (entries) => entries.forEach((e) => win?.setVisible(Number((e.target as HTMLElement).dataset.page), e.isIntersecting)),
            { rootMargin: "400px 0px" },
          );
          for (const s of slots) io.observe(s);
        }
        setState("done");
      } catch {
        if (cancelled) return;
        setState("error");
        failedRef.current?.();
      }
    })();
    return () => {
      cancelled = true;
      io?.disconnect();
      win?.close();
      canvases.forEach(free);
      root?.replaceChildren();
      destroy?.();
    };
  }, [url, title]);

  return (
    <View style={{ gap: 12 }}>
      {state === "error" ? (
        <Txt variant="body" tone="ink2">
          This PDF didn't open here. Open the file instead.
        </Txt>
      ) : null}
      <div ref={host} style={{ display: "flex", flexDirection: "column", gap: 12, width: "100%" }} />
      {state === "done" && pages > PDF_READER_MAX_PAGES ? (
        <Txt variant="caption" tone="ink3">{`Showing the first ${PDF_READER_MAX_PAGES} of ${pages} pages. Open the file for the rest.`}</Txt>
      ) : null}
    </View>
  );
}
