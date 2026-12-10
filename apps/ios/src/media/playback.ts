// Ownership: One thing plays at a time (DESIGN-V4 §9.6a). A single app-wide audio engine lives outside the list, so a
// track keeps playing while its card scrolls away or is recycled, and the dock's now-playing line can drive it. Video
// players register as "external" so starting one pauses the other. A signed URL that expires mid-play (401/403) is
// re-minted and playback resumes where it was; a file that is simply broken stops with one sentence.
import type { ParticipantHandle } from "@parley/core";

export type Track = {
  versionId: string;
  artifactId: string;
  title: string;
  author: ParticipantHandle;
  durationMs: number | null;
};

export type PlaybackStatus = "idle" | "loading" | "playing" | "paused" | "error";

export type PlaybackSnapshot = {
  track: Track | null;
  status: PlaybackStatus;
  positionMs: number;
  durationMs: number | null;
  error: string | null;
  /** The playing card is on screen (the dock's now-playing line shows only when it isn't). */
  onScreen: boolean;
};

export type EngineEvents = {
  onTime: (positionMs: number, durationMs: number | null) => void;
  onPlaying: () => void;
  onPaused: () => void;
  onEnded: () => void;
  onError: () => void;
  /** The platform refused to start playing (no user gesture): show it paused, ready for a tap. */
  onBlocked: () => void;
};

/** The platform audio element: HTMLAudioElement on the web, expo-audio on iPhone. */
export type AudioEngine = {
  setHandlers: (h: EngineEvents) => void;
  /** Called inside the tap when no URL is ready yet, so a later programmatic play is still allowed (iOS Safari). */
  prime: () => void;
  load: (url: string, startMs: number, autoplay: boolean) => void;
  play: () => void;
  pause: () => void;
  seek: (ms: number) => void;
  unload: () => void;
};

/** Mints (or re-mints, `fresh`) the signed URL for a version. */
export type UrlSource = (versionId: string, fresh: boolean) => Promise<string | null>;

export type PlaybackDeps = {
  engine: AudioEngine;
  /** HTTP status of a one-byte Range probe (`Range: bytes=0-0`); null when it can't be known (no CORS, offline). */
  probe: (url: string) => Promise<number | null>;
};

export const PLAY_ERROR = "Couldn't play this file.";
/** Recoveries allowed in a row (each re-mints the URL) before giving up; playing again resets the count. */
export const MAX_RECOVERIES = 2;

/** The probe every recovery makes first: one byte, so a 206 means the link is fine and the file itself is the problem. */
export async function rangeProbe(url: string, fetcher: typeof fetch = fetch): Promise<number | null> {
  try {
    const res = await fetcher(url, { method: "GET", headers: { Range: "bytes=0-0" }, credentials: "omit", cache: "no-store" });
    return res.status;
  } catch {
    return null;
  }
}

type Listener = () => void;

export class Playback {
  private snap: PlaybackSnapshot = { track: null, status: "idle", positionMs: 0, durationMs: null, error: null, onScreen: true };
  private listeners = new Set<Listener>();
  private urlFor: UrlSource | null = null;
  private url: string | null = null;
  private recoveries = 0;
  private recovering = false;
  /** Players that claimed playback (each element its own key, so a card and the viewer's copy of one file differ). */
  private external = new Map<string, () => void>();
  private visible = new Set<string>();
  /** Where each version was left (seeking before the first play starts there). */
  private positions = new Map<string, number>();

  constructor(private deps: PlaybackDeps) {
    deps.engine.setHandlers({
      onTime: (positionMs, durationMs) => {
        if (!this.snap.track || this.recovering) return;
        this.positions.set(this.snap.track.versionId, positionMs);
        this.set({ positionMs, durationMs: durationMs ?? this.snap.durationMs });
      },
      onPlaying: () => {
        if (!this.snap.track) return;
        this.recovering = false;
        // Playing again means the last recovery worked: a long listen may outlive several links.
        this.recoveries = 0;
        this.set({ status: "playing", error: null });
      },
      onPaused: () => {
        if (!this.snap.track || this.recovering || this.snap.status === "error") return;
        this.set({ status: "paused" });
      },
      onEnded: () => {
        if (!this.snap.track) return;
        this.positions.delete(this.snap.track.versionId);
        this.set({ status: "idle", positionMs: 0 });
      },
      onError: () => void this.recover(),
      onBlocked: () => {
        if (!this.snap.track) return;
        this.recovering = false;
        this.set({ status: "paused" });
      },
    });
  }

  subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = (): PlaybackSnapshot => this.snap;

  private set(patch: Partial<PlaybackSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  isCurrent(versionId: string): boolean {
    return this.snap.track?.versionId === versionId;
  }

  positionOf(versionId: string): number {
    return this.isCurrent(versionId) ? this.snap.positionMs : (this.positions.get(versionId) ?? 0);
  }

  /**
   * Play or pause `track`. `url` is the URL the card already minted (so the first play starts inside the tap);
   * without one the engine is primed in the tap and the URL is minted first.
   */
  toggle(track: Track, urlFor: UrlSource, url: string | null = null): void {
    const cur = this.snap;
    if (cur.track?.versionId === track.versionId && cur.status !== "error" && cur.status !== "idle") {
      if (cur.status === "playing" || cur.status === "loading") this.deps.engine.pause();
      else this.deps.engine.play();
      if (cur.status === "playing") this.set({ status: "paused" });
      return;
    }
    this.pauseExternal();
    this.urlFor = urlFor;
    this.recoveries = 0;
    this.recovering = false;
    const start = this.positions.get(track.versionId) ?? 0;
    this.set({ track, status: "loading", positionMs: start, durationMs: track.durationMs, error: null, onScreen: this.visible.has(track.versionId) });
    if (url) {
      this.url = url;
      this.deps.engine.load(url, start, true);
      return;
    }
    this.deps.engine.prime();
    void urlFor(track.versionId, false).then((minted) => {
      if (!this.isCurrent(track.versionId)) return;
      if (!minted) return this.fail();
      this.url = minted;
      this.deps.engine.load(minted, start, true);
    });
  }

  pause(): void {
    if (this.snap.status === "playing" || this.snap.status === "loading") {
      this.deps.engine.pause();
      this.set({ status: "paused" });
    }
  }

  /** Seek within the current track, or set where another track will start. */
  seek(versionId: string, ms: number): void {
    const clamped = Math.max(0, ms);
    this.positions.set(versionId, clamped);
    if (!this.isCurrent(versionId)) return;
    this.deps.engine.seek(clamped);
    this.set({ positionMs: clamped });
  }

  /** Stops and forgets the current track (its card left the room, or the room was left). */
  stop(): void {
    this.deps.engine.unload();
    this.url = null;
    this.set({ track: null, status: "idle", positionMs: 0, durationMs: null, error: null });
  }

  /** Leaving the room or signing out: audio unloads and a playing video pauses. */
  stopAll(): void {
    this.pauseExternal();
    if (this.snap.track || this.url) this.stop();
    this.positions.clear();
  }

  /** A video started (`key` is unique to its element): audio and every other video pause. */
  claimExternal(key: string, pause: () => void): void {
    for (const [k, p] of [...this.external]) {
      if (k === key) continue;
      this.external.delete(k);
      p();
    }
    this.external.set(key, pause);
    this.pause();
  }

  /** The element is going away: forget its own claim only. */
  releaseExternal(key: string): void {
    this.external.delete(key);
  }

  private pauseExternal() {
    const all = [...this.external.values()];
    this.external.clear();
    for (const p of all) p();
  }

  setOnScreen(versionId: string, onScreen: boolean): void {
    if (onScreen) this.visible.add(versionId);
    else this.visible.delete(versionId);
    if (this.isCurrent(versionId) && this.snap.onScreen !== onScreen) this.set({ onScreen });
  }

  private fail(text: string = PLAY_ERROR) {
    this.recovering = false;
    this.set({ status: "error", error: text });
  }

  /** A media error mid-play: probe the link; if it expired (401/403) or can't be told, re-mint and resume where it was. */
  private async recover(): Promise<void> {
    const track = this.snap.track;
    if (!track || !this.urlFor || this.recovering) return;
    if (this.recoveries >= MAX_RECOVERIES) return this.fail();
    this.recoveries += 1;
    this.recovering = true;
    const at = this.positions.get(track.versionId) ?? this.snap.positionMs;
    const wasPlaying = this.snap.status !== "paused";
    this.set({ status: "loading" });
    const status = this.url ? await this.deps.probe(this.url) : null;
    if (!this.isCurrent(track.versionId)) return;
    if (status !== null && status !== 401 && status !== 403 && status < 400) return this.fail();
    const fresh = await this.urlFor(track.versionId, true).catch(() => null);
    if (!this.isCurrent(track.versionId)) return;
    if (!fresh) return this.fail();
    this.url = fresh;
    this.positions.set(track.versionId, at);
    this.set({ positionMs: at });
    // The guard covers only the probe and the mint: a failure of the new link is a new error (counted, capped).
    this.recovering = false;
    this.deps.engine.load(fresh, at, wasPlaying);
  }
}
