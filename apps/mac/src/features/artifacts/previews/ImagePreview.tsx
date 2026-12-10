// Ownership: the image card body — fitted to the card, at most 360 high on Mac, on surface 2 while it loads.
import { useEffect, useRef, useState } from "react";
import { useBackend } from "../../../data/RoomContext";
import { CardNote } from "../Card";
import { reservedAspectStyle } from "./kindMap";
import { imageObjectUrl } from "./imageType";

export function ImagePreview({
  versionId,
  title,
  width,
  height,
}: {
  versionId: string | null;
  title: string;
  width: number | null | undefined;
  height: number | null | undefined;
}) {
  const backend = useBackend();
  const hostRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === "undefined");
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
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
    let createdUrl: string | null = null;
    const ac = new AbortController();

    setError(false);
    setObjectUrl(null);

    backend
      .getVersionBytes(versionId, { signal: ac.signal })
      .then(({ bytes, mime }) => {
        if (!alive) return;
        if (typeof URL.createObjectURL === "function") {
          createdUrl = imageObjectUrl(bytes, mime);
          setObjectUrl(createdUrl);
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
      if (createdUrl && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(createdUrl);
    };
  }, [inView, versionId, backend, attempt]);

  const boxStyle = reservedAspectStyle(width, height, 360);

  if (error) {
    return <CardNote tone="error" onRetry={() => { setError(false); setAttempt((n) => n + 1); }} />;
  }

  return (
    <div
      ref={hostRef}
      className="preview-media-box"
      style={boxStyle}
      data-loading={!objectUrl}
      data-aspect={width && height ? `${width}x${height}` : undefined}
    >
      {objectUrl ? (
        <img className="preview-image" src={objectUrl} alt={title} loading="lazy" decoding="async" />
      ) : (
        <span className="preview-placeholder" aria-label="Loading image preview" />
      )}
    </div>
  );
}
