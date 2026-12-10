// Ownership: the video card body and viewer — a 16:9 poster with one 44 px dark translucent play disc (no blur),
// inline playback on tap with a 32 px bar under the frame (play, a 2 px scrubber with a 10 px thumb, tabular time), one at a time. Nothing is minted until the card is near the viewport. The poster is the video itself, muted and
// seeked to 0.1 s by a media fragment (a canvas grab of a cross-origin video is tainted and throws).
import type { ParticipantHandle } from "@parley/core";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Icon } from "../../../ui/icons";
import { useBackend } from "../../../data/RoomContext";
import { CardNote } from "../Card";
import { formatMediaTime, mediaPlayback } from "../mediaPlayback";
import { reservedAspectStyle } from "./kindMap";

/** True once the element has been near the viewport (always true where IntersectionObserver is missing). */
function useNearViewport<T extends Element>(ref: React.RefObject<T | null>, enabled = true): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (near || !enabled || !ref.current || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          obs.disconnect();
        }
      },
      { rootMargin: "240px" },
    );
    obs.observe(ref.current);
    return () => obs.disconnect();
  }, [near, enabled, ref]);
  return near;
}

export function VideoPreview({
  artifactId,
  versionId,
  title,
  author,
  width,
  height,
  durationMs,
  viewer = false,
}: {
  artifactId: string;
  versionId: string | null;
  title: string;
  author: ParticipantHandle;
  width: number | null | undefined;
  height: number | null | undefined;
  durationMs: number | null | undefined;
  viewer?: boolean;
}) {
  const backend = useBackend();
  const hostRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const near = useNearViewport(hostRef);
  const [started, setStarted] = useState(viewer);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /** One fresh re-mint per expiry: cleared when the new source plays. */
  const retriedRef = useRef(false);
  /** Where to resume once the re-minted source has metadata. */
  const resumeRef = useRef<{ at: number; play: boolean } | null>(null);

  const durationSec = durationMs && durationMs > 0 ? durationMs / 1000 : 0;
  const boxStyle = viewer ? reservedAspectStyle(width, height, 420) : { aspectRatio: "16 / 9" };
  const meta = { artifactId, versionId: versionId ?? "", title, author, durationSec };

  // Register the player element (by element: the thread and the viewer can show the same video at once).
  useEffect(() => {
    const el = videoRef.current;
    if (!started || !el || !signedUrl) return;
    return mediaPlayback.registerVideoElement(el, artifactId);
  }, [artifactId, started, signedUrl]);

  useEffect(() => {
    if (!versionId || !near) return;
    let alive = true;
    backend
      .mintSignedUrl(versionId)
      .then((res) => {
        if (alive) setSignedUrl(res?.signedUrl ?? null);
      })
      .catch(() => {
        if (alive) setError(true);
      });
    return () => {
      alive = false;
    };
  }, [versionId, backend, near, attempt]);

  const startPlayback = async () => {
    if (!versionId) return;
    setError(false);
    let url = signedUrl;
    if (!url) {
      try {
        url = (await backend.mintSignedUrl(versionId))?.signedUrl ?? null;
        setSignedUrl(url);
      } catch {
        setError(true);
        return;
      }
    }
    if (!url) {
      setError(true);
      return;
    }
    setStarted(true);
    requestAnimationFrame(() => {
      const el = videoRef.current;
      if (!el) return;
      el.muted = false;
      void el.play().catch(() => undefined);
    });
  };

  const onMediaError = () => {
    const el = videoRef.current;
    if (retriedRef.current || !versionId || !el) {
      setError(true);
      return;
    }
    retriedRef.current = true;
    resumeRef.current = { at: el.currentTime || 0, play: !el.paused || mediaPlayback.getState().active?.artifactId === artifactId };
    void backend
      .mintSignedUrl(versionId, { fresh: true })
      .then((res) => {
        if (res?.signedUrl) setSignedUrl(res.signedUrl);
        else setError(true);
      })
      .catch(() => setError(true));
  };

  if (error) {
    return <CardNote tone="error" onRetry={() => { setError(false); setAttempt((n) => n + 1); }} />;
  }

  if (started && signedUrl) {
    return (
      <div ref={hostRef} className="preview-media-box preview-video-box" style={boxStyle}>
        <video
          ref={videoRef}
          className="preview-video"
          src={signedUrl}
          playsInline
          preload="metadata"
          aria-label={title}
          onPlay={(e) => mediaPlayback.notifyVideoPlay(meta, e.currentTarget)}
          onPause={(e) => mediaPlayback.notifyVideoPause(artifactId, e.currentTarget)}
          onPlaying={() => {
            retriedRef.current = false;
          }}
          onLoadedMetadata={(e) => {
            const resume = resumeRef.current;
            if (!resume) return;
            resumeRef.current = null;
            const el = e.currentTarget;
            try {
              el.currentTime = resume.at;
            } catch {
              /* not seekable yet */
            }
            if (resume.play) void el.play().catch(() => undefined);
          }}
          onError={onMediaError}
        />
        <VideoBar videoRef={videoRef} title={title} />
      </div>
    );
  }

  return (
    <div ref={hostRef} className="preview-media-box preview-video-poster" style={boxStyle}>
      {signedUrl ? (
        <video
          className="preview-video-poster preview-image"
          src={`${signedUrl}#t=0.1`}
          muted
          playsInline
          preload="metadata"
          tabIndex={-1}
          aria-hidden="true"
          disablePictureInPicture
        />
      ) : (
        <span className="preview-placeholder" aria-hidden="true" />
      )}
      <button type="button" className="video-play-btn" onClick={() => void startPlayback()} aria-label={`Play ${title}`}>
        <Icon name="play" size={18} filled className="play-glyph" />
      </button>
    </div>
  );
}

/** The 32 px bar under a playing frame: play or pause, a 2 px scrubber with a 10 px thumb, elapsed and total. */
function VideoBar({ videoRef, title }: { videoRef: RefObject<HTMLVideoElement | null>; title: string }) {
  const [t, setT] = useState({ at: 0, dur: 0, playing: false });
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const read = () => setT({ at: el.currentTime || 0, dur: Number.isFinite(el.duration) ? el.duration : 0, playing: !el.paused });
    const events = ["timeupdate", "play", "pause", "loadedmetadata", "durationchange", "ended"] as const;
    for (const ev of events) el.addEventListener(ev, read);
    read();
    return () => {
      for (const ev of events) el.removeEventListener(ev, read);
    };
  }, [videoRef]);
  const toggle = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => undefined);
    else el.pause();
  };
  return (
    <div className="video-bar">
      <button type="button" className="icon-btn icon-btn-compact" onClick={toggle} aria-label={t.playing ? `Pause ${title}` : `Play ${title}`}>
        <Icon name={t.playing ? "pause" : "play"} size={14} filled />
      </button>
      <input
        type="range"
        className="video-scrub"
        min={0}
        max={t.dur || 0}
        step={0.1}
        value={Math.min(t.at, t.dur || 0)}
        aria-label={`Seek ${title}`}
        aria-valuetext={`${formatMediaTime(t.at)} of ${formatMediaTime(t.dur)}`}
        style={{ ["--p" as string]: t.dur > 0 ? `${(t.at / t.dur) * 100}%` : "0%" }}
        onChange={(e) => {
          const el = videoRef.current;
          if (el) el.currentTime = Number(e.target.value);
        }}
      />
      <span className="video-time tabular">
        {formatMediaTime(t.at)} / {formatMediaTime(t.dur)}
      </span>
    </div>
  );
}
