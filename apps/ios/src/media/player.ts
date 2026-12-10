// Ownership: The app's one Playback (created on first use) and the hooks cards, the viewer and the dock read it through.
// A card reads only its own track's view, so a playing track's time updates (about 4 a second) redraw that card alone.
import { useRef, useSyncExternalStore } from "react";
import { createAudioEngine } from "./audioEngine";
import { Playback, rangeProbe, type PlaybackSnapshot, type PlaybackStatus } from "./playback";

let instance: Playback | null = null;

export function playback(): Playback {
  instance ??= new Playback({ engine: createAudioEngine(), probe: (url) => rangeProbe(url) });
  return instance;
}

export function usePlayback(): PlaybackSnapshot {
  const p = playback();
  return useSyncExternalStore(p.subscribe, p.getSnapshot, p.getSnapshot);
}

/** What one card needs from the store: all primitives, the same object while nothing about this version changed. */
export type TrackView = { mine: boolean; status: PlaybackStatus; positionMs: number; durationMs: number | null; error: string | null };

const NOT_MINE: TrackView = { mine: false, status: "idle", positionMs: 0, durationMs: null, error: null };

export function trackViewOf(s: PlaybackSnapshot, versionId: string | null): TrackView {
  if (!versionId || s.track?.versionId !== versionId) return NOT_MINE;
  return { mine: true, status: s.status, positionMs: s.positionMs, durationMs: s.durationMs, error: s.error };
}

function sameView(a: TrackView, b: TrackView): boolean {
  return a.mine === b.mine && a.status === b.status && a.positionMs === b.positionMs && a.durationMs === b.durationMs && a.error === b.error;
}

/** This version's playback view; other tracks' updates leave it (and the card) alone. */
export function useTrackView(versionId: string | null): TrackView {
  const p = playback();
  const last = useRef<TrackView>(NOT_MINE);
  const get = () => {
    const next = trackViewOf(p.getSnapshot(), versionId);
    if (!sameView(next, last.current)) last.current = next;
    return last.current;
  };
  return useSyncExternalStore(p.subscribe, get, get);
}

/** Stops and forgets whatever is playing (audio and any video that claimed it). Never builds an engine just to stop it. */
export function stopPlayback(): void {
  instance?.stopAll();
}
