// Ownership: PDF preview on the web build — the first page drawn by pdf.js (lazy chunk, range-loaded) into the media box,
// top-aligned and cut at 280. Page count lives in the footer from the stored metadata, so a failed draw still says it.
import type { VersionPreview } from "@parley/core";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { View } from "react-native";
import { useOnScreen } from "../../lib/useOnScreen";
import { openPdf, renderPage } from "../../media/pdf";
import { MediaBox, PDF_MAX_HEIGHT, PreviewError, useFileUrl } from "./media";

export function PdfPreview({ versionId, title }: { versionId: string | null; preview: VersionPreview | null | undefined; title: string }) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const host = useRef<HTMLDivElement | null>(null);
  const onScreen = useOnScreen(ref);
  const { url, failed, renew } = useFileUrl(versionId, onScreen);
  const [state, setState] = useState<"idle" | "drawn" | "error">("idle");
  const tried = useRef(0);

  useEffect(() => {
    if (!url || state === "drawn" || !host.current) return;
    let cancelled = false;
    let destroy: (() => void) | null = null;
    let cancelRender: (() => void) | null = null;
    void (async () => {
      try {
        const pdf = await openPdf(url);
        destroy = pdf.destroy;
        if (cancelled || !host.current) return;
        const canvas = document.createElement("canvas");
        canvas.setAttribute("aria-hidden", "true");
        canvas.style.display = "block";
        const job = renderPage(pdf.doc as never, 1, canvas, host.current.clientWidth || 300);
        cancelRender = job.cancel;
        await job.promise;
        if (cancelled || !host.current) return;
        host.current.replaceChildren(canvas);
        setState("drawn");
      } catch {
        if (cancelled) return;
        // One re-mint (the link may have expired), then one sentence.
        tried.current += 1;
        if (tried.current === 1) renew();
        else setState("error");
      } finally {
        destroy?.();
      }
    })();
    return () => {
      cancelled = true;
      cancelRender?.();
    };
  }, [url, state, renew]);

  if (failed || state === "error") return <PreviewError />;
  return (
    <View ref={ref}>
      <MediaBox w={612} h={842} max={PDF_MAX_HEIGHT} testID="preview-pdf" style={{ backgroundColor: "#fff" }}>
        <div ref={host} role="img" aria-label={`First page of ${title}`} style={{ width: "100%", height: "100%", overflow: "hidden", background: "#fff" }} />
      </MediaBox>
    </View>
  );
}
