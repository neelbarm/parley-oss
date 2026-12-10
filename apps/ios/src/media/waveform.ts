// Ownership: The audio card's 48-bar waveform. The server stores one for PCM WAV; compressed audio has none, so the
// first play here decodes the file once, reduces it to 48 peaks (0–255, loudest bucket = 255, like the server) and saves
// it with `artifacts.saveWaveform` (write-once there; attempted at most once per version here).
import { isValidWaveform, WAVEFORM_PEAK_COUNT } from "@parley/core";

/** Max absolute sample per bucket across channels, normalised to the loudest bucket, as integers 0–255. */
export function peaksFromChannels(channels: readonly Float32Array[], count: number = WAVEFORM_PEAK_COUNT): number[] {
  const length = channels[0]?.length ?? 0;
  const raw = new Array<number>(count).fill(0);
  if (length === 0) return raw;
  for (let b = 0; b < count; b += 1) {
    const start = Math.floor((b * length) / count);
    const end = Math.max(start + 1, Math.floor(((b + 1) * length) / count));
    let peak = 0;
    for (const ch of channels) {
      for (let i = start; i < end && i < ch.length; i += 1) {
        const v = Math.abs(ch[i]!);
        if (v > peak) peak = v;
      }
    }
    raw[b] = peak;
  }
  const loudest = Math.max(...raw);
  return raw.map((v) => (loudest > 0 ? Math.min(255, Math.max(0, Math.round((v / loudest) * 255))) : 0));
}

/** A stored waveform the card can draw, or null (draw flat bars until one exists). */
export function usableWaveform(w: readonly number[] | null | undefined): number[] | null {
  return w && isValidWaveform(w) ? [...w] : null;
}

/** Decoding is skipped above these (flat bars stay): the whole file is fetched again and decoded in memory. */
export const WAVEFORM_MAX_BYTES = 16 * 1024 * 1024;
export const WAVEFORM_MAX_DURATION_MS = 10 * 60_000;
/** Decoded at a low rate: 10 min of stereo at 8 kHz is about 38 MB of samples (at 44.1 kHz it would be about 212 MB). */
export const WAVEFORM_DECODE_RATE = 8000;

/**
 * With no stored duration the size is the only bound: 4 MB is about 17 minutes at 32 kbps (about 33 MB of 8 kHz stereo
 * samples), where 16 MB could be 70 minutes (about 270 MB).
 */
export const WAVEFORM_MAX_BYTES_UNKNOWN_DURATION = 4 * 1024 * 1024;

/** Whether this client may decode the file to draw its waveform (bounded so a long file can't exhaust iPhone memory). */
export function shouldDecodeWaveform(preview: { bytes: number; durationMs?: number | null } | null | undefined): boolean {
  if (!preview) return false;
  if (preview.bytes <= 0 || preview.bytes > WAVEFORM_MAX_BYTES) return false;
  if (preview.durationMs == null) return preview.bytes <= WAVEFORM_MAX_BYTES_UNKNOWN_DURATION;
  return preview.durationMs <= WAVEFORM_MAX_DURATION_MS;
}

export type WaveformDeps = {
  /** Decodes the file at `url` to 48 peaks; null when this platform can't (iPhone build) or the fetch fails (CORS). */
  decode: (url: string) => Promise<number[] | null>;
  save: (artifactId: string, versionId: string, peaks: number[]) => Promise<boolean>;
};

const attempted = new Set<string>();

/** Computes and saves the waveform once per version per app session. Resolves the peaks it drew (or null). */
export async function ensureWaveform(a: { artifactId: string; versionId: string; url: string }, deps: WaveformDeps): Promise<number[] | null> {
  if (attempted.has(a.versionId)) return null;
  attempted.add(a.versionId);
  try {
    const peaks = await deps.decode(a.url);
    if (!peaks || !isValidWaveform(peaks)) return null;
    await deps.save(a.artifactId, a.versionId, peaks);
    return peaks;
  } catch {
    return null;
  }
}

/** Test seam: forget which versions were attempted. */
export function resetWaveformAttempts(): void {
  attempted.clear();
}
