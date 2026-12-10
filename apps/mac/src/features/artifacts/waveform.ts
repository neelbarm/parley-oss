// Ownership: client-side 48-bar waveform peak computation (0-255, normalized to loudest bucket) for compressed/uncompressed audio.
import { WAVEFORM_PEAK_COUNT } from "@parley/core";

/** Computes `WAVEFORM_PEAK_COUNT` (48) peaks normalized to 0..255 across all channels of an `AudioBuffer`. */
export function peaksFromAudioBuffer(buffer: AudioBuffer, barCount = WAVEFORM_PEAK_COUNT): number[] {
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    channels.push(buffer.getChannelData(c));
  }
  const length = buffer.length;
  if (length === 0 || channels.length === 0) return new Array<number>(barCount).fill(0);

  const raw = new Float64Array(barCount);
  let globalMax = 0;
  for (let b = 0; b < barCount; b += 1) {
    const start = Math.floor((b * length) / barCount);
    const end = Math.max(start + 1, Math.floor(((b + 1) * length) / barCount));
    const step = Math.max(1, Math.floor((end - start) / 256));
    let peak = 0;
    for (let i = start; i < end; i += step) {
      for (let c = 0; c < channels.length; c += 1) {
        const s = Math.abs(channels[c]![i] ?? 0);
        if (s > peak) peak = s;
      }
    }
    raw[b] = peak;
    if (peak > globalMax) globalMax = peak;
  }

  if (globalMax <= 0) return new Array<number>(barCount).fill(0);
  const out = new Array<number>(barCount);
  for (let b = 0; b < barCount; b += 1) {
    out[b] = Math.min(255, Math.max(0, Math.round((raw[b]! / globalMax) * 255)));
  }
  return out;
}

/**
 * Decodes audio bytes and returns 48 integer peaks (0..255), or null when decoding is unavailable/fails.
 * Decodes in a 1-channel, 8 kHz `OfflineAudioContext`: the decoded PCM is resampled to that rate, so a 26-minute file
 * is about 50 MB of float samples instead of 0.5 GB at 44.1/48 kHz stereo. The bytes' own buffer is handed over
 * (decodeAudioData detaches it) instead of copied, unless the view is a window onto a larger buffer.
 */
export async function decodeAudioWaveform(bytes: Uint8Array): Promise<number[] | null> {
  const Offline =
    typeof window !== "undefined"
      ? (window.OfflineAudioContext ??
        (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext)
      : undefined;
  if (!Offline) return null;
  try {
    const ctx = new Offline(1, 1, 8000);
    const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && Object.prototype.toString.call(bytes.buffer) === "[object ArrayBuffer]";
    const buf = whole ? (bytes.buffer as ArrayBuffer) : bytes.slice().buffer;
    const decoded = await ctx.decodeAudioData(buf);
    return peaksFromAudioBuffer(decoded);
  } catch {
    return null;
  }
}

/**
 * A placeholder waveform until real peaks exist, seeded from the file's id so the same file always draws the same shape
 * (and two files draw different ones). Values 0..255 with a gentle rise and a long tail, like speech or a chime.
 */
export function seededPeaks(seed: string, barCount = WAVEFORM_PEAK_COUNT): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0;
  const rand = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out: number[] = [];
  let prev = 0.6;
  for (let b = 0; b < barCount; b += 1) {
    const x = b / Math.max(1, barCount - 1);
    const envelope = Math.min(1, 0.55 + x * 4) * (1 - 0.65 * x);
    prev = prev * 0.45 + rand() * 0.55;
    out.push(Math.max(18, Math.min(255, Math.round((0.35 + 0.65 * prev) * envelope * 255))));
  }
  return out;
}

/** Resamples peaks to `count` bars by linear interpolation (the card draws more, thinner bars than there are peaks). */
export function resamplePeaks(peaks: readonly number[], count: number): number[] {
  if (peaks.length === 0) return new Array<number>(count).fill(0);
  if (peaks.length === count) return [...peaks];
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const pos = (i / Math.max(1, count - 1)) * (peaks.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(peaks.length - 1, lo + 1);
    out.push(peaks[lo]! + (peaks[hi]! - peaks[lo]!) * (pos - lo));
  }
  return out;
}
