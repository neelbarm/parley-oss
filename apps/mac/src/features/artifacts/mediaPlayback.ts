// Ownership: global one-at-a-time media playback coordinator (audio keeps playing across scroll virtualization; 401 re-mint
// through `mintSignedUrl({fresh})`; save-once waveform, skipped for big files).
import type { ParticipantHandle } from "@parley/core";
import { useSyncExternalStore } from "react";
import { Store } from "../../data/store";
import type { RoomBackend } from "../../data/types";
import { decodeAudioWaveform } from "./waveform";

export type MediaPlaybackTarget = {
  artifactId: string;
  versionId: string;
  title: string;
  author: ParticipantHandle;
  durationSec: number;
  hasWaveform: boolean;
  /** Stored size; above `WAVEFORM_MAX_BYTES` the client never downloads the file to draw a waveform. */
  sizeBytes?: number | null;
  onWaveformSaved?: (peaks: number[]) => void;
};

/** V4 §9.6a computes peaks once on upload; the client fallback only handles files small enough to decode cheaply. */
export const WAVEFORM_MAX_BYTES = 15 * 1024 * 1024;

export type ActiveMediaState = {
  artifactId: string;
  versionId: string;
  kind: "audio" | "video";
  title: string;
  author: ParticipantHandle;
  playing: boolean;
  currentTime: number;
  duration: number;
  loading: boolean;
  error: string | null;
};

export type MediaPlaybackSnapshot = {
  active: ActiveMediaState | null;
  visibleCardIds: string[];
};

class MediaPlaybackController {
  private readonly store = new Store<MediaPlaybackSnapshot>({ active: null, visibleCardIds: [] });
  private audioEl: HTMLAudioElement | null = null;
  /** Every mounted video player. The thread and the viewer can both show one artifact, so this is keyed by element. */
  private videoEls = new Set<HTMLVideoElement>();
  private activeVideoEl: HTMLVideoElement | null = null;
  /** Seek to apply once the re-minted source has metadata (set earlier, WebKit drops it). */
  private pendingResume: { versionId: string; at: number; play: boolean } | null = null;
  private backendRef: RoomBackend | null = null;
  private retriedAuthForVersion = new Set<string>();
  private waveformAttemptedVersions = new Set<string>();
  private currentTarget: MediaPlaybackTarget | null = null;
  private lastKnownSrcVersion: string | null = null;

  getState = (): MediaPlaybackSnapshot => this.store.get();
  subscribe = (listener: () => void) => this.store.subscribe(listener);

  private ensureAudioElement(): HTMLAudioElement | null {
    if (this.audioEl) return this.audioEl;
    if (typeof Audio === "undefined") return null;
    const el = new Audio();
    el.preload = "metadata";

    el.addEventListener("loadedmetadata", () => {
      const a = this.store.get().active;
      if (!a || a.kind !== "audio") return;
      const resume = this.pendingResume;
      if (resume && resume.versionId === a.versionId) {
        this.pendingResume = null;
        try {
          el.currentTime = resume.at;
        } catch {
          /* not seekable yet */
        }
        if (resume.play) void el.play().catch(() => undefined);
      }
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : a.duration;
      this.store.update((s) => (s.active ? { ...s, active: { ...s.active, duration: dur, loading: false } } : s));
    });

    el.addEventListener("timeupdate", () => {
      const a = this.store.get().active;
      if (!a || a.kind !== "audio") return;
      this.store.update((s) => (s.active ? { ...s, active: { ...s.active, currentTime: el.currentTime } } : s));
    });

    el.addEventListener("play", () => {
      const a = this.store.get().active;
      if (!a || a.kind !== "audio") return;
      this.pauseAllVideos();
      this.store.update((s) => (s.active ? { ...s, active: { ...s.active, playing: true, loading: false, error: null } } : s));
    });

    // Playing again after a re-mint: a later expiry in the same track may re-mint once more.
    el.addEventListener("playing", () => {
      const a = this.store.get().active;
      if (a?.kind === "audio") this.retriedAuthForVersion.delete(a.versionId);
    });

    el.addEventListener("pause", () => {
      const a = this.store.get().active;
      if (!a || a.kind !== "audio") return;
      this.store.update((s) => (s.active ? { ...s, active: { ...s.active, playing: false } } : s));
    });

    el.addEventListener("ended", () => {
      const a = this.store.get().active;
      if (!a || a.kind !== "audio") return;
      this.store.update((s) => (s.active ? { ...s, active: { ...s.active, playing: false, currentTime: 0 } } : s));
    });

    el.addEventListener("error", () => {
      void this.handleAudioError();
    });

    this.audioEl = el;
    return el;
  }

  private async handleAudioError(): Promise<void> {
    const active = this.store.get().active;
    const backend = this.backendRef;
    const target = this.currentTarget;
    if (!active || active.kind !== "audio" || !backend || !target) return;

    // Re-mint a fresh signed URL once per expiry (401 mid-play or on seek) and resume where it was once metadata loads.
    if (!this.retriedAuthForVersion.has(active.versionId)) {
      this.retriedAuthForVersion.add(active.versionId);
      const resumeAt = active.currentTime;
      const wasPlaying = active.playing;
      try {
        const refreshed = await backend.mintSignedUrl(active.versionId, { fresh: true });
        if (refreshed?.signedUrl && this.audioEl && this.store.get().active?.versionId === active.versionId) {
          this.pendingResume = { versionId: active.versionId, at: resumeAt, play: wasPlaying };
          this.audioEl.src = refreshed.signedUrl;
          return;
        }
      } catch {
        /* fall through to error state */
      }
    }

    this.store.update((s) =>
      s.active && s.active.versionId === active.versionId
        ? { ...s, active: { ...s.active, playing: false, loading: false, error: "Couldn't play this audio." } }
        : s,
    );
  }

  private pauseAllVideos(except?: HTMLVideoElement): void {
    for (const video of this.videoEls) {
      if (video !== except && !video.paused) video.pause();
    }
  }

  /** Registers a mounted player; the returned function unregisters it (and, if it was playing, marks playback stopped). */
  registerVideoElement(el: HTMLVideoElement, artifactId: string): () => void {
    this.videoEls.add(el);
    return () => {
      this.videoEls.delete(el);
      if (this.activeVideoEl === el) {
        this.activeVideoEl = null;
        this.notifyVideoPause(artifactId);
      }
    };
  }

  notifyVideoPlay(meta: { artifactId: string; versionId: string; title: string; author: ParticipantHandle; durationSec: number }, el?: HTMLVideoElement): void {
    if (el) this.activeVideoEl = el;
    if (this.audioEl && !this.audioEl.paused) this.audioEl.pause();
    this.pauseAllVideos(el);
    this.store.update((s) => ({
      ...s,
      active: {
        artifactId: meta.artifactId,
        versionId: meta.versionId,
        kind: "video",
        title: meta.title,
        author: meta.author,
        playing: true,
        currentTime: 0,
        duration: meta.durationSec,
        loading: false,
        error: null,
      },
    }));
  }

  notifyVideoPause(artifactId: string, el?: HTMLVideoElement): void {
    // Another copy of the same video taking over pauses this one; that pause must not mark the new one stopped.
    if (el && this.activeVideoEl && el !== this.activeVideoEl) return;
    const a = this.store.get().active;
    if (!a || a.kind !== "video" || a.artifactId !== artifactId) return;
    this.store.update((s) => (s.active ? { ...s, active: { ...s.active, playing: false } } : s));
  }

  setCardVisible(artifactId: string, visible: boolean): void {
    this.store.update((s) => {
      const has = s.visibleCardIds.includes(artifactId);
      if (visible && !has) return { ...s, visibleCardIds: [...s.visibleCardIds, artifactId] };
      if (!visible && has) return { ...s, visibleCardIds: s.visibleCardIds.filter((id) => id !== artifactId) };
      return s;
    });
  }

  async toggleAudio(backend: RoomBackend, target: MediaPlaybackTarget): Promise<void> {
    this.backendRef = backend;
    const current = this.store.get().active;
    const el = this.ensureAudioElement();

    if (current && current.kind === "audio" && current.artifactId === target.artifactId) {
      if (current.playing) {
        el?.pause();
        this.store.update((s) => (s.active ? { ...s, active: { ...s.active, playing: false } } : s));
        return;
      }
      this.pauseAllVideos();
      this.store.update((s) => (s.active ? { ...s, active: { ...s.active, playing: true, error: null } } : s));
      if (el) {
        try {
          await el.play();
        } catch {
          /* handled by error listener or autoplay environment */
        }
      }
      return;
    }

    // Switching tracks: stop previous audio/video cleanly (one at a time).
    if (el && (!el.paused || (current?.kind === "audio" && current.playing))) el.pause();
    this.pauseAllVideos();
    this.currentTarget = target;
    this.retriedAuthForVersion.delete(target.versionId);
    this.pendingResume = null;

    this.store.update((s) => ({
      ...s,
      active: {
        artifactId: target.artifactId,
        versionId: target.versionId,
        kind: "audio",
        title: target.title,
        author: target.author,
        playing: false,
        currentTime: 0,
        duration: target.durationSec,
        loading: true,
        error: null,
      },
    }));

    try {
      const signed = await backend.mintSignedUrl(target.versionId);
      if (this.currentTarget?.versionId !== target.versionId) return;
      if (!signed?.signedUrl) {
        this.store.update((s) =>
          s.active?.versionId === target.versionId
            ? { ...s, active: { ...s.active, loading: false, playing: false, error: "Couldn't load the audio." } }
            : s,
        );
        return;
      }

      if (el) {
        if (this.lastKnownSrcVersion !== target.versionId || el.src !== signed.signedUrl) {
          el.src = signed.signedUrl;
          this.lastKnownSrcVersion = target.versionId;
        }
        this.store.update((s) =>
          s.active?.versionId === target.versionId ? { ...s, active: { ...s.active, playing: true, loading: false } } : s,
        );
        try {
          await el.play();
        } catch {
          /* in jsdom / tests without media decoder, state remains clean or error handler runs */
        }
      } else {
        this.store.update((s) =>
          s.active?.versionId === target.versionId ? { ...s, active: { ...s.active, playing: true, loading: false } } : s,
        );
      }

      // Compute & save waveform once on first play when missing from server metadata (small files only).
      // Unknown size still goes ahead: the download itself is capped at the same limit.
      const small = !(typeof target.sizeBytes === "number" && target.sizeBytes > WAVEFORM_MAX_BYTES);
      if (!target.hasWaveform && small && !this.waveformAttemptedVersions.has(target.versionId)) {
        this.waveformAttemptedVersions.add(target.versionId);
        void this.computeAndSaveWaveform(backend, target);
      }
    } catch {
      if (this.currentTarget?.versionId !== target.versionId) return;
      this.store.update((s) =>
        s.active?.versionId === target.versionId
          ? { ...s, active: { ...s.active, playing: false, loading: false, error: "Couldn't load the audio." } }
          : s,
      );
    }
  }

  private async computeAndSaveWaveform(backend: RoomBackend, target: MediaPlaybackTarget): Promise<void> {
    try {
      const { bytes } = await backend.getVersionBytes(target.versionId, { maxBytes: WAVEFORM_MAX_BYTES });
      const peaks = await decodeAudioWaveform(bytes);
      if (!peaks) return;
      await backend.saveWaveform(target.versionId, peaks);
      target.onWaveformSaved?.(peaks);
    } catch {
      /* non-fatal: player still works without persisted waveform */
    }
  }

  pause(): void {
    const active = this.store.get().active;
    if (!active) return;
    if (active.kind === "audio") {
      this.audioEl?.pause();
    } else {
      this.pauseAllVideos();
    }
    this.store.update((s) => (s.active ? { ...s, active: { ...s.active, playing: false } } : s));
  }

  seek(artifactId: string, timeSec: number): void {
    const active = this.store.get().active;
    if (!active || active.artifactId !== artifactId) return;
    const clamped = Math.max(0, Math.min(active.duration || 0, timeSec));
    if (active.kind === "audio" && this.audioEl) {
      try {
        this.audioEl.currentTime = clamped;
      } catch {
        /* ignore if metadata not loaded */
      }
    }
    this.store.update((s) => (s.active?.artifactId === artifactId ? { ...s, active: { ...s.active, currentTime: clamped } } : s));
  }

  seekBy(artifactId: string, deltaSec: number): void {
    const active = this.store.get().active;
    if (!active || active.artifactId !== artifactId) return;
    this.seek(artifactId, active.currentTime + deltaSec);
  }

  /** Stops all playback and clears test/demo state. */
  reset(): void {
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.removeAttribute("src");
    }
    this.pauseAllVideos();
    this.videoEls.clear();
    this.activeVideoEl = null;
    this.pendingResume = null;
    this.retriedAuthForVersion.clear();
    this.waveformAttemptedVersions.clear();
    this.currentTarget = null;
    this.lastKnownSrcVersion = null;
    this.store.update(() => ({ active: null, visibleCardIds: [] }));
  }
}

export const mediaPlayback = new MediaPlaybackController();

export function useMediaPlayback<T>(sel: (s: MediaPlaybackSnapshot) => T): T {
  return useSyncExternalStore(mediaPlayback.subscribe, () => sel(mediaPlayback.getState()), () => sel(mediaPlayback.getState()));
}

/** Formats seconds as `m:ss` (e.g. `0:42`, `3:18`). */
export function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}
