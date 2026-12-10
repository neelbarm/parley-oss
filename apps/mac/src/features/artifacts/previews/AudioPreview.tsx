// Ownership: the audio player — a 32 px play disc in primary, a waveform of 2 px bars (played ink 1, the rest
// ink 3) that seeks, tabular time in the viewer. The waveform is a placeholder seeded from the file id until real peaks exist.
import { WAVEFORM_PEAK_COUNT, type ParticipantHandle } from "@parley/core";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useBackend } from "../../../data/RoomContext";
import { Icon } from "../../../ui/icons";
import { formatMediaTime, mediaPlayback, useMediaPlayback } from "../mediaPlayback";
import { resamplePeaks, seededPeaks } from "../waveform";

function PlayGlyph({ playing }: { playing: boolean }) {
  return playing ? <Icon name="pause" size={14} filled /> : <Icon name="play" size={14} filled className="play-glyph" />;
}

/** Bars drawn: the card has room for more than the 48 stored peaks, so they are resampled. */
const CARD_BARS = 72;
const VIEWER_BARS = 96;

export function AudioPreview({
  artifactId,
  versionId,
  title,
  author,
  durationMs,
  waveform,
  sizeBytes,
  compact = true,
}: {
  artifactId: string;
  versionId: string | null;
  title: string;
  author: ParticipantHandle;
  durationMs: number | null | undefined;
  waveform: number[] | null | undefined;
  sizeBytes?: number | null | undefined;
  compact?: boolean;
}) {
  const backend = useBackend();
  const rootRef = useRef<HTMLDivElement>(null);
  const waveRef = useRef<HTMLDivElement>(null);
  const [localWaveform, setLocalWaveform] = useState<number[] | null>(waveform ?? null);

  useEffect(() => {
    if (waveform && waveform.length === WAVEFORM_PEAK_COUNT) setLocalWaveform(waveform);
  }, [waveform]);

  // Report whether this card is visible in the viewport for the dock's "Now playing" line.
  useEffect(() => {
    if (!compact || !rootRef.current || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        mediaPlayback.setCardVisible(artifactId, visible);
      },
      { threshold: 0.05 },
    );
    obs.observe(rootRef.current);
    return () => {
      obs.disconnect();
      mediaPlayback.setCardVisible(artifactId, false);
    };
  }, [artifactId, compact]);

  const active = useMediaPlayback((s) => (s.active?.artifactId === artifactId && s.active.kind === "audio" ? s.active : null));
  const initialDuration = durationMs && durationMs > 0 ? durationMs / 1000 : 0;
  const totalSec = active && active.duration > 0 ? active.duration : initialDuration;
  const elapsedSec = active ? active.currentTime : 0;
  const playing = active?.playing ?? false;
  const progress = totalSec > 0 ? Math.max(0, Math.min(1, elapsedSec / totalSec)) : 0;
  const peaks = localWaveform && localWaveform.length === WAVEFORM_PEAK_COUNT ? localWaveform : null;
  const bars = useMemo(() => resamplePeaks(peaks ?? seededPeaks(artifactId), compact ? CARD_BARS : VIEWER_BARS), [peaks, artifactId, compact]);

  const toggle = () => {
    if (!versionId) return;
    void mediaPlayback.toggleAudio(backend, {
      artifactId,
      versionId,
      title,
      author,
      durationSec: totalSec,
      hasWaveform: Boolean(localWaveform && localWaveform.length === WAVEFORM_PEAK_COUNT),
      sizeBytes: sizeBytes ?? null,
      onWaveformSaved: setLocalWaveform,
    });
  };

  const seekFromClientX = (clientX: number) => {
    const el = waveRef.current;
    if (!el || totalSec <= 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    if (!active && versionId) {
      void mediaPlayback
        .toggleAudio(backend, {
          artifactId,
          versionId,
          title,
          author,
          durationSec: totalSec,
          hasWaveform: Boolean(localWaveform && localWaveform.length === WAVEFORM_PEAK_COUNT),
          sizeBytes: sizeBytes ?? null,
          onWaveformSaved: setLocalWaveform,
        })
        .then(() => mediaPlayback.seek(artifactId, ratio * totalSec));
      return;
    }
    mediaPlayback.seek(artifactId, ratio * totalSec);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* synthetic or inactive pointerId cannot be captured */
    }
    seekFromClientX(e.clientX);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.buttons & 1) === 0) return;
    seekFromClientX(e.clientX);
  };

  const onSliderKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      toggle();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      e.stopPropagation();
      mediaPlayback.seekBy(artifactId, -5);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      mediaPlayback.seekBy(artifactId, 5);
    }
  };

  return (
    <div ref={rootRef} className={`audio-player ${compact ? "is-compact" : "is-viewer"}`}>
      <button
        type="button"
        className="audio-play-btn"
        disabled={!versionId}
        onClick={toggle}
        aria-label={playing ? `Pause ${title}` : `Play ${title}`}
      >
        <PlayGlyph playing={playing} />
      </button>
      <div
        ref={waveRef}
        className="audio-wave"
        role="slider"
        tabIndex={0}
        aria-label={`Seek ${title}`}
        aria-valuemin={0}
        aria-valuemax={Math.round(totalSec)}
        aria-valuenow={Math.round(elapsedSec)}
        aria-valuetext={`${formatMediaTime(elapsedSec)} of ${formatMediaTime(totalSec)}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onKeyDown={onSliderKeyDown}
      >
        {bars.map((peak, idx) => {
          const pct = Math.max(8, Math.round((peak / 255) * 100));
          const isPlayed = progress > 0 && idx < Math.max(1, Math.round(progress * bars.length));
          return <span key={idx} className={`audio-bar ${isPlayed ? "is-played" : ""}`} style={{ height: `${pct}%` }} aria-hidden="true" />;
        })}
      </div>
      {compact ? null : (
        <span className="audio-time tabular">
          {formatMediaTime(elapsedSec)} / {formatMediaTime(totalSec)}
        </span>
      )}
      {active?.error ? <span className="audio-err">{active.error}</span> : null}
    </div>
  );
}
