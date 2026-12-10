// Ownership: the PDF card body — page 1 at card width, at most 220 high; pdf.js with its bundled worker.
import { useEffect, useRef, useState } from "react";
import { useBackend } from "../../../data/RoomContext";
import { CardNote } from "../Card";
import { loadPdfDocument, renderPdfPageToCanvas } from "../pdfRender";

export function PdfPreview({
  versionId,
  title,
  onPageCount,
}: {
  versionId: string | null;
  title: string;
  onPageCount?: (count: number) => void;
}) {
  const backend = useBackend();
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === "undefined");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (inView || !hostRef.current || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          obs.disconnect();
        }
      },
      { rootMargin: "240px" },
    );
    obs.observe(hostRef.current);
    return () => obs.disconnect();
  }, [inView]);

  useEffect(() => {
    if (!inView || !versionId) return;
    let alive = true;
    const ac = new AbortController();
    let loadedHandle: { destroy: () => Promise<void> } | null = null;
    let render: { cancel: () => void } | null = null;
    setReady(false);
    setError(false);

    backend
      .getVersionBytes(versionId, { signal: ac.signal })
      .then(async ({ bytes }) => {
        if (!alive) return;
        const loaded = await loadPdfDocument(bytes);
        loadedHandle = loaded;
        if (!alive) {
          await loaded.destroy();
          return;
        }
        onPageCount?.(loaded.doc.numPages);
        if (canvasRef.current) {
          const r = renderPdfPageToCanvas(loaded.doc, 1, canvasRef.current, 560);
          render = r;
          await r.promise;
        }
        if (alive) setReady(true);
      })
      .catch(() => {
        if (alive && !ac.signal.aborted) setError(true);
      });

    return () => {
      alive = false;
      ac.abort();
      render?.cancel();
      if (loadedHandle) void loadedHandle.destroy().catch(() => undefined);
    };
  }, [inView, versionId, backend, onPageCount, attempt]);

  if (error) {
    return <CardNote tone="error" onRetry={() => { setError(false); setAttempt((n) => n + 1); }} />;
  }

  return (
    <div ref={hostRef} className="preview-media-box preview-pdf-box" data-loading={!ready}>
      <canvas ref={canvasRef} className={`preview-pdf-canvas ${ready ? "is-ready" : ""}`} aria-label={`${title}, page 1`} />
      {!ready ? <span className="preview-placeholder" aria-label="Loading PDF preview" /> : null}
    </div>
  );
}
