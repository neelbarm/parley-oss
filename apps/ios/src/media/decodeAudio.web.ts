// Ownership: Web waveform source — fetches the signed file once (CSP connect-src names the Convex site; needs the
// hosted origin in PARLEY_WEB_ORIGINS for CORS) and decodes it with Web Audio. Any failure means "no waveform yet".
import { peaksFromChannels, WAVEFORM_DECODE_RATE } from "./waveform";

export async function decodeAudioPeaks(url: string): Promise<number[] | null> {
  const Ctx = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
  if (!Ctx) return null;
  const res = await fetch(url, { credentials: "omit" });
  if (!res.ok) return null;
  const bytes = await res.arrayBuffer();
  // A low context rate makes decodeAudioData resample down, which bounds the decoded size (peaks don't need more).
  let ctx: OfflineAudioContext;
  try {
    ctx = new Ctx(1, 1, WAVEFORM_DECODE_RATE);
  } catch {
    ctx = new Ctx(1, 1, 22050);
  }
  const audio = await ctx.decodeAudioData(bytes);
  const channels: Float32Array[] = [];
  for (let c = 0; c < audio.numberOfChannels; c += 1) channels.push(audio.getChannelData(c));
  return peaksFromChannels(channels);
}
