/**
 * Ownership: Magic-byte audio/video sniffing, per-kind upload caps, HTTP byte-range parsing, and
 * cheap preview metadata extraction (duration, dimensions, page count, WAV waveform) from raw
 * uploaded bytes (`packages/core/src/media.ts`). Pure: no I/O, never trusts client MIME or names.
 */

import {
  MAX_AUDIO_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  WAVEFORM_PEAK_COUNT,
  type AllArtifactKind,
} from "./constants";

// ---------------------------------------------------------------------------------------------
// Per-kind caps
// ---------------------------------------------------------------------------------------------

/** Per-file byte cap for a sniffed kind: audio 25 MB, video 50 MB, everything else 10 MB. */
export function maxUploadBytesForKind(kind: AllArtifactKind): number {
  if (kind === "audio") return MAX_AUDIO_UPLOAD_BYTES;
  if (kind === "video") return MAX_VIDEO_UPLOAD_BYTES;
  return MAX_UPLOAD_BYTES;
}

const AUDIO_EXTENSIONS = new Set(["mp3", "m4a", "aac", "wav", "wave", "ogg", "oga", "opus"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "m4v", "mov", "qt", "ogv"]);

/**
 * Upper bound accepted when an upload is created, before any bytes exist. Uses the declared
 * MIME / filename only to pick the ceiling; the sniffed kind's cap is enforced again at finalize.
 */
export function maxUploadBytesForDeclared(filename: string, declaredMime: string): number {
  const mime = declaredMime.toLowerCase().split(";")[0]?.trim() ?? "";
  const base = filename.split("/").pop()?.split("\\").pop() ?? "";
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
  if (mime.startsWith("video/") || VIDEO_EXTENSIONS.has(ext)) return MAX_VIDEO_UPLOAD_BYTES;
  if (mime.startsWith("audio/") || AUDIO_EXTENSIONS.has(ext)) return MAX_AUDIO_UPLOAD_BYTES;
  return MAX_UPLOAD_BYTES;
}

// ---------------------------------------------------------------------------------------------
// Byte helpers
// ---------------------------------------------------------------------------------------------

function u16be(b: Uint8Array, i: number): number {
  return ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
}
function u16le(b: Uint8Array, i: number): number {
  return (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
}
function u24le(b: Uint8Array, i: number): number {
  return (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8) | ((b[i + 2] ?? 0) << 16);
}
function u32be(b: Uint8Array, i: number): number {
  return (((b[i] ?? 0) << 24) >>> 0) + (((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0));
}
function u32le(b: Uint8Array, i: number): number {
  return ((b[i + 3] ?? 0) << 24 >>> 0) + (((b[i + 2] ?? 0) << 16) | ((b[i + 1] ?? 0) << 8) | (b[i] ?? 0));
}
function ascii(b: Uint8Array, i: number, n: number): string {
  let s = "";
  for (let k = 0; k < n; k += 1) s += String.fromCharCode(b[i + k] ?? 0);
  return s;
}
function startsWithAscii(b: Uint8Array, i: number, text: string): boolean {
  if (i + text.length > b.length) return false;
  for (let k = 0; k < text.length; k += 1) {
    if (b[i + k] !== text.charCodeAt(k)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// MPEG audio (MP3) and AAC ADTS frame headers
// ---------------------------------------------------------------------------------------------

type MpegFrame = {
  version: 1 | 2 | 25;
  layer: 1 | 2 | 3;
  bitrateKbps: number;
  sampleRate: number;
  samplesPerFrame: number;
  frameLength: number;
  mono: boolean;
};

const MPEG_BITRATES: Record<string, readonly number[]> = {
  "1-1": [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  "1-2": [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  "1-3": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "2-1": [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  "2-2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  "2-3": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MPEG_SAMPLE_RATES: Record<number, readonly number[]> = {
  1: [44100, 48000, 32000],
  2: [22050, 24000, 16000],
  25: [11025, 12000, 8000],
};

/** Parses a full 4-byte MPEG-1/2/2.5 Layer I/II/III frame header (not just the sync bits). */
function parseMpegFrame(b: Uint8Array, i: number): MpegFrame | null {
  if (i < 0 || i + 4 > b.length) return null;
  const b1 = b[i + 1]!;
  const b2 = b[i + 2]!;
  const b3 = b[i + 3]!;
  if (b[i] !== 0xff || (b1 & 0xe0) !== 0xe0) return null;
  const versionBits = (b1 >> 3) & 3;
  const layerBits = (b1 >> 1) & 3;
  if (versionBits === 1 || layerBits === 0) return null; // reserved version / layer (00 = ADTS)
  const version: 1 | 2 | 25 = versionBits === 3 ? 1 : versionBits === 2 ? 2 : 25;
  const layer = (4 - layerBits) as 1 | 2 | 3;
  const bitrateIdx = (b2 >> 4) & 0xf;
  const srIdx = (b2 >> 2) & 3;
  if (bitrateIdx === 0 || bitrateIdx === 0xf || srIdx === 3 || (b3 & 3) === 2) return null;
  const table = MPEG_BITRATES[`${version === 1 ? 1 : 2}-${layer}`]!;
  const bitrateKbps = table[bitrateIdx]!;
  const sampleRate = MPEG_SAMPLE_RATES[version]![srIdx]!;
  const padding = (b2 >> 1) & 1;
  const samplesPerFrame = layer === 1 ? 384 : layer === 2 ? 1152 : version === 1 ? 1152 : 576;
  const frameLength =
    layer === 1
      ? Math.floor((12 * bitrateKbps * 1000) / sampleRate + padding) * 4
      : Math.floor(((samplesPerFrame / 8) * bitrateKbps * 1000) / sampleRate) + padding;
  if (frameLength < 4) return null;
  return {
    version,
    layer,
    bitrateKbps,
    sampleRate,
    samplesPerFrame,
    frameLength,
    mono: ((b3 >> 6) & 3) === 3,
  };
}

type AdtsFrame = { sampleRate: number; frameLength: number };
const ADTS_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];

/** Parses a 7-byte AAC ADTS header: 12-bit sync, layer bits 00, valid rate and frame length. */
function parseAdtsFrame(b: Uint8Array, i: number): AdtsFrame | null {
  if (i < 0 || i + 7 > b.length) return null;
  const b1 = b[i + 1]!;
  if (b[i] !== 0xff || (b1 & 0xf6) !== 0xf0) return null;
  const srIdx = (b[i + 2]! >> 2) & 0xf;
  if (srIdx >= ADTS_SAMPLE_RATES.length) return null;
  const frameLength = ((b[i + 3]! & 3) << 11) | (b[i + 4]! << 3) | (b[i + 5]! >> 5);
  const minLen = (b1 & 1) === 1 ? 7 : 9;
  if (frameLength < minLen) return null;
  return { sampleRate: ADTS_SAMPLE_RATES[srIdx]!, frameLength };
}

/** A first frame plus, when the file is long enough, a matching second frame header. */
function looksLikeMpegStream(b: Uint8Array, i: number): MpegFrame | null {
  const first = parseMpegFrame(b, i);
  if (!first) return null;
  const nextAt = i + first.frameLength;
  if (nextAt + 4 <= b.length) {
    const second = parseMpegFrame(b, nextAt);
    if (
      !second ||
      second.version !== first.version ||
      second.layer !== first.layer ||
      second.sampleRate !== first.sampleRate
    ) {
      return null;
    }
  }
  return first;
}

function looksLikeAdtsStream(b: Uint8Array, i: number): AdtsFrame | null {
  const first = parseAdtsFrame(b, i);
  if (!first) return null;
  const nextAt = i + first.frameLength;
  if (nextAt + 7 <= b.length) {
    const second = parseAdtsFrame(b, nextAt);
    if (!second || second.sampleRate !== first.sampleRate) return null;
  }
  return first;
}

/** Size of a leading ID3v2 tag (header + body + optional footer), or 0 when absent/invalid. */
function id3v2Length(b: Uint8Array): number {
  if (b.length < 10 || !startsWithAscii(b, 0, "ID3")) return 0;
  const major = b[3]!;
  if (major < 2 || major > 4 || b[4] === 0xff) return 0;
  for (let k = 6; k < 10; k += 1) if (b[k]! & 0x80) return 0;
  const size = (b[6]! << 21) | (b[7]! << 14) | (b[8]! << 7) | b[9]!;
  const footer = (b[5]! & 0x10) !== 0 ? 10 : 0;
  return 10 + size + footer;
}

/** Skips zero padding (bounded) after an ID3 tag to the first frame byte. */
function skipPadding(b: Uint8Array, start: number): number {
  let i = start;
  const limit = Math.min(b.length, start + 4096);
  while (i < limit && b[i] === 0) i += 1;
  return i;
}

// ---------------------------------------------------------------------------------------------
// ISO BMFF (MP4 / MOV / M4A) boxes
// ---------------------------------------------------------------------------------------------

type Box = { type: string; start: number; contentStart: number; end: number };

/** Walks sibling boxes in [start, end). Stops at the first box that is malformed or runs past `end`. */
function readBoxes(b: Uint8Array, start: number, end: number, maxBoxes = 4096): Box[] {
  const out: Box[] = [];
  let p = start;
  while (p + 8 <= end && out.length < maxBoxes) {
    let size = u32be(b, p);
    const type = ascii(b, p + 4, 4);
    let header = 8;
    if (size === 1) {
      if (p + 16 > end) break;
      size = u32be(b, p + 8) * 2 ** 32 + u32be(b, p + 12);
      header = 16;
    } else if (size === 0) {
      size = end - p;
    }
    if (size < header) break;
    const boxEnd = p + size;
    out.push({ type, start: p, contentStart: p + header, end: Math.min(boxEnd, end) });
    if (boxEnd > end) break; // truncated: keep the partial box, stop walking
    p = boxEnd;
  }
  return out;
}

function findBox(boxes: readonly Box[], type: string): Box | undefined {
  return boxes.find((bx) => bx.type === type);
}

type Mp4Track = { handler: string; width: number | null; height: number | null };
type Mp4Info = {
  majorBrand: string;
  brands: string[];
  tracks: Mp4Track[];
  durationMs: number | null;
};

const IMAGE_FTYP_BRANDS = new Set([
  "heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1", "avif", "avis", "crx ",
]);
const AUDIO_FTYP_BRANDS = new Set(["M4A ", "M4B ", "M4P ", "F4A ", "F4B "]);

function parseMp4(b: Uint8Array): Mp4Info | null {
  if (b.length < 16 || !startsWithAscii(b, 4, "ftyp")) return null;
  const ftypSize = u32be(b, 0);
  if (ftypSize < 16 || ftypSize > 4096 || ftypSize > b.length) return null;
  const majorBrand = ascii(b, 8, 4);
  if (!/^[\x20-\x7e]{4}$/.test(majorBrand)) return null;
  const brands = [majorBrand];
  for (let p = 16; p + 4 <= ftypSize; p += 4) brands.push(ascii(b, p, 4));

  const top = readBoxes(b, 0, b.length, 256);
  const tracks: Mp4Track[] = [];
  let durationMs: number | null = null;
  const moov = findBox(top, "moov");
  if (moov) {
    const moovChildren = readBoxes(b, moov.contentStart, moov.end);
    const mvhd = findBox(moovChildren, "mvhd");
    if (mvhd && mvhd.contentStart + 32 <= mvhd.end) {
      const version = b[mvhd.contentStart]!;
      const c = mvhd.contentStart;
      const timescale = version === 1 ? u32be(b, c + 20) : u32be(b, c + 12);
      const duration =
        version === 1 ? u32be(b, c + 24) * 2 ** 32 + u32be(b, c + 28) : u32be(b, c + 16);
      if (timescale > 0 && duration > 0 && duration !== 0xffffffff) {
        durationMs = Math.round((duration / timescale) * 1000);
      }
    }
    for (const trak of moovChildren.filter((bx) => bx.type === "trak").slice(0, 32)) {
      const trakChildren = readBoxes(b, trak.contentStart, trak.end);
      let handler = "";
      const mdia = findBox(trakChildren, "mdia");
      if (mdia) {
        const hdlr = findBox(readBoxes(b, mdia.contentStart, mdia.end), "hdlr");
        if (hdlr && hdlr.contentStart + 12 <= hdlr.end) handler = ascii(b, hdlr.contentStart + 8, 4);
      }
      let width: number | null = null;
      let height: number | null = null;
      const tkhd = findBox(trakChildren, "tkhd");
      if (tkhd) {
        const version = b[tkhd.contentStart]!;
        const wAt = tkhd.contentStart + (version === 1 ? 88 : 76);
        if (wAt + 8 <= tkhd.end) {
          width = Math.round(u32be(b, wAt) / 65536);
          height = Math.round(u32be(b, wAt + 4) / 65536);
          // Display matrix: a == 0 and |b| == 1.0 means a 90/270 degree rotation (portrait phone video).
          const mAt = tkhd.contentStart + (version === 1 ? 52 : 40);
          const a = u32be(b, mAt) | 0;
          const bb = u32be(b, mAt + 4) | 0;
          if (a === 0 && Math.abs(bb) === 0x10000) [width, height] = [height, width];
        }
      }
      tracks.push({ handler, width, height });
    }
  }
  return { majorBrand, brands, tracks, durationMs };
}

// ---------------------------------------------------------------------------------------------
// WAV / OGG
// ---------------------------------------------------------------------------------------------

type WavInfo = {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
  bitsPerSample: number;
  dataStart: number;
  dataLength: number; // clamped to the bytes actually present
};

function parseWav(b: Uint8Array): WavInfo | null {
  if (b.length < 12 || !startsWithAscii(b, 0, "RIFF") || !startsWithAscii(b, 8, "WAVE")) return null;
  let p = 12;
  let fmt: Omit<WavInfo, "dataStart" | "dataLength"> | null = null;
  for (let guard = 0; p + 8 <= b.length && guard < 256; guard += 1) {
    const id = ascii(b, p, 4);
    const size = u32le(b, p + 4);
    const body = p + 8;
    if (id === "fmt ") {
      if (size < 16 || body + 16 > b.length) return null;
      let audioFormat = u16le(b, body);
      if (audioFormat === 0xfffe && size >= 40 && body + 26 <= b.length) {
        audioFormat = u16le(b, body + 24); // WAVE_FORMAT_EXTENSIBLE sub-format GUID's first word
      }
      fmt = {
        audioFormat,
        channels: u16le(b, body + 2),
        sampleRate: u32le(b, body + 4),
        byteRate: u32le(b, body + 8),
        blockAlign: u16le(b, body + 12),
        bitsPerSample: u16le(b, body + 14),
      };
      if (fmt.channels === 0 || fmt.sampleRate === 0 || fmt.blockAlign === 0) return null;
    } else if (id === "data") {
      if (!fmt) return null;
      return { ...fmt, dataStart: body, dataLength: Math.max(0, Math.min(size, b.length - body)) };
    }
    p = body + size + (size % 2);
  }
  return null;
}

function computeWavPeaks(b: Uint8Array, wav: WavInfo): number[] | null {
  const bytesPerSample = wav.bitsPerSample / 8;
  const isPcm = wav.audioFormat === 1 && [8, 16, 24, 32].includes(wav.bitsPerSample);
  const isFloat = wav.audioFormat === 3 && wav.bitsPerSample === 32;
  if ((!isPcm && !isFloat) || wav.blockAlign < bytesPerSample * wav.channels) return null;
  const frames = Math.floor(wav.dataLength / wav.blockAlign);
  if (frames <= 0) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const readSample = (at: number): number => {
    if (isFloat) return Math.abs(view.getFloat32(at, true));
    switch (wav.bitsPerSample) {
      case 8:
        return Math.abs((b[at]! - 128) / 128);
      case 16:
        return Math.abs(view.getInt16(at, true) / 32768);
      case 24: {
        let v = u24le(b, at);
        if (v & 0x800000) v -= 0x1000000;
        return Math.abs(v / 8388608);
      }
      default:
        return Math.abs(view.getInt32(at, true) / 2147483648);
    }
  };
  const raw: number[] = [];
  const maxProbesPerBucket = 4096;
  for (let bucket = 0; bucket < WAVEFORM_PEAK_COUNT; bucket += 1) {
    const from = Math.floor((bucket * frames) / WAVEFORM_PEAK_COUNT);
    const to = Math.max(from + 1, Math.floor(((bucket + 1) * frames) / WAVEFORM_PEAK_COUNT));
    const step = Math.max(1, Math.floor((to - from) / maxProbesPerBucket));
    let peak = 0;
    for (let f = from; f < to && f < frames; f += step) {
      const frameAt = wav.dataStart + f * wav.blockAlign;
      for (let ch = 0; ch < wav.channels; ch += 1) {
        const s = readSample(frameAt + ch * bytesPerSample);
        if (s > peak) peak = s;
      }
    }
    raw.push(Math.min(1, peak));
  }
  const max = Math.max(...raw);
  // Normalised to the loudest bucket so quiet recordings still draw a readable shape.
  return raw.map((p) => (max > 0 ? Math.round((p / max) * 255) : 0));
}

function oggDurationMs(b: Uint8Array): number | null {
  // First page's first packet identifies the codec and its sample rate.
  if (b.length < 28) return null;
  const segCount = b[26]!;
  const packetAt = 27 + segCount;
  let rate = 0;
  let preSkip = 0;
  if (startsWithAscii(b, packetAt, "\u0001vorbis") && packetAt + 16 <= b.length) {
    rate = u32le(b, packetAt + 12);
  } else if (startsWithAscii(b, packetAt, "OpusHead") && packetAt + 12 <= b.length) {
    rate = 48000;
    preSkip = u16le(b, packetAt + 10);
  }
  if (rate <= 0) return null;
  // Last page's granule position (scan back from the end, bounded).
  const floor = Math.max(0, b.length - 256 * 1024);
  for (let p = b.length - 27; p >= floor; p -= 1) {
    if (b[p] === 0x4f && startsWithAscii(b, p, "OggS")) {
      const lo = u32le(b, p + 6);
      const hi = u32le(b, p + 10);
      if (hi === 0xffffffff) continue;
      const granule = hi * 2 ** 32 + lo - preSkip;
      return granule > 0 ? Math.round((granule / rate) * 1000) : null;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Sniffing
// ---------------------------------------------------------------------------------------------

export type SniffedMedia =
  | { ok: true; kind: "audio" | "video"; mime: string }
  | { ok: false; reason: "unsupported_image_container" };

/**
 * Identifies audio/video by magic bytes only: MP3 (ID3 tag or validated MPEG frame headers),
 * AAC ADTS, WAV (RIFF/WAVE with a fmt chunk), OGG (OggS), and ISO BMFF `ftyp` containers
 * (M4A/AAC/MP4/MOV). `ftyp` is audio only when every track handler is `soun` or the brand is an
 * audio brand; anything else ambiguous is video. HEIF/AVIF image brands are refused explicitly.
 * Returns `null` when the bytes are not a recognised media container.
 */
export function sniffMediaBytes(b: Uint8Array): SniffedMedia | null {
  if (b.length < 4) return null;

  // WAV
  if (startsWithAscii(b, 0, "RIFF") && startsWithAscii(b, 8, "WAVE")) {
    return parseWav(b) ? { ok: true, kind: "audio", mime: "audio/wav" } : null;
  }

  // OGG: a real first page (version 0, BOS flag, page sequence 0, a segment table that fits)
  // whose first packet is a Vorbis, Opus, FLAC or Theora identification header. `OggS\0` plus
  // anything else is not media.
  if (startsWithAscii(b, 0, "OggS")) {
    if (b.length < 28 || b[4] !== 0 || ((b[5] ?? 0) & 0x02) === 0 || u32le(b, 18) !== 0) return null;
    const packetAt = 27 + b[26]!;
    if (startsWithAscii(b, packetAt, "\u0080theora")) {
      return { ok: true, kind: "video", mime: "video/ogg" };
    }
    if (
      startsWithAscii(b, packetAt, "\u0001vorbis") ||
      startsWithAscii(b, packetAt, "OpusHead") ||
      startsWithAscii(b, packetAt, "\u007fFLAC")
    ) {
      return { ok: true, kind: "audio", mime: "audio/ogg" };
    }
    return null;
  }

  // ISO BMFF
  if (startsWithAscii(b, 4, "ftyp")) {
    const info = parseMp4(b);
    if (!info) return null;
    if (IMAGE_FTYP_BRANDS.has(info.majorBrand)) {
      return { ok: false, reason: "unsupported_image_container" };
    }
    const handlers = new Set(info.tracks.map((t) => t.handler));
    const isAudio = handlers.has("vide")
      ? false
      : handlers.has("soun")
        ? true
        : AUDIO_FTYP_BRANDS.has(info.majorBrand);
    if (isAudio) return { ok: true, kind: "audio", mime: "audio/mp4" };
    return {
      ok: true,
      kind: "video",
      mime: info.majorBrand === "qt  " ? "video/quicktime" : "video/mp4",
    };
  }

  // ID3-tagged MP3 (or ADTS AAC behind an ID3 tag)
  const id3 = id3v2Length(b);
  if (id3 > 0) {
    if (id3 >= b.length) return null; // tag claims more bytes than the file has
    const at = skipPadding(b, id3);
    if (looksLikeMpegStream(b, at)) return { ok: true, kind: "audio", mime: "audio/mpeg" };
    if (looksLikeAdtsStream(b, at)) return { ok: true, kind: "audio", mime: "audio/aac" };
    return null;
  }

  // Bare frame streams
  if (b[0] === 0xff) {
    if (looksLikeAdtsStream(b, 0)) return { ok: true, kind: "audio", mime: "audio/aac" };
    if (looksLikeMpegStream(b, 0)) return { ok: true, kind: "audio", mime: "audio/mpeg" };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Preview metadata
// ---------------------------------------------------------------------------------------------

export type PreviewMetadata = {
  durationMs: number | null;
  width: number | null;
  height: number | null;
  pageCount: number | null;
  waveform: number[] | null;
};

const EMPTY_META: PreviewMetadata = {
  durationMs: null,
  width: null,
  height: null,
  pageCount: null,
  waveform: null,
};

function sane(n: number | null, max: number): number | null {
  return n !== null && Number.isFinite(n) && n > 0 && n <= max ? Math.round(n) : null;
}

function imageSize(b: Uint8Array, mime: string): { width: number; height: number } | null {
  if (mime === "image/png") {
    if (b.length < 24 || !startsWithAscii(b, 12, "IHDR")) return null;
    return { width: u32be(b, 16), height: u32be(b, 20) };
  }
  if (mime === "image/gif") {
    if (b.length < 10) return null;
    return { width: u16le(b, 6), height: u16le(b, 8) };
  }
  if (mime === "image/jpeg") {
    let p = 2;
    for (let guard = 0; p + 4 <= b.length && guard < 10000; guard += 1) {
      if (b[p] !== 0xff) return null;
      while (p < b.length && b[p] === 0xff) p += 1; // fill bytes
      const marker = b[p]!;
      p += 1;
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
      if (marker === 0xd9 || marker === 0xda) return null; // EOI / start of scan before SOF
      if (p + 2 > b.length) return null;
      const len = u16be(b, p);
      if (len < 2) return null;
      const isSof =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        if (p + 7 > b.length) return null;
        return { height: u16be(b, p + 3), width: u16be(b, p + 5) };
      }
      p += len;
    }
    return null;
  }
  if (mime === "image/webp") {
    if (b.length < 30) return null;
    const chunk = ascii(b, 12, 4);
    const d = 20;
    if (chunk === "VP8X") return { width: u24le(b, d + 4) + 1, height: u24le(b, d + 7) + 1 };
    if (chunk === "VP8L") {
      if (b[d] !== 0x2f) return null;
      const bits = u32le(b, d + 1);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8 ") {
      if (b[d + 3] !== 0x9d || b[d + 4] !== 0x01 || b[d + 5] !== 0x2a) return null;
      return { width: u16le(b, d + 6) & 0x3fff, height: u16le(b, d + 8) & 0x3fff };
    }
  }
  return null;
}

/** Best-effort PDF page count: `/Type /Page` objects, else the largest `/Count` on a `/Pages` node. */
export function countPdfPages(b: Uint8Array): number | null {
  let text = "";
  const chunk = 0x8000;
  for (let i = 0; i < b.length; i += chunk) {
    text += String.fromCharCode(...b.subarray(i, Math.min(b.length, i + chunk)));
  }
  const pageObjects = text.match(/\/Type\s*\/Page(?![A-Za-z0-9])/g)?.length ?? 0;
  if (pageObjects > 0) return pageObjects;
  // Bounded scan: `/Type /Pages` markers are found with indexOf, the dictionary end `>` and the
  // next `/Count` are looked up with cached forward pointers (amortised linear), the part before
  // the marker is a fixed 256-char span, and at most 4096 markers are inspected. Adversarial
  // input therefore cannot make this quadratic (a lazy regex here took seconds on 360 KB).
  const MAX_MARKERS = 4096;
  const BACK = 256;
  let best = 0;
  let from = 0;
  let nextClose = -2;
  let nextCount = -2;
  const take = (value: string) => {
    const n = Number(value);
    if (Number.isSafeInteger(n) && n > best) best = n;
  };
  for (let seen = 0; seen < MAX_MARKERS; seen += 1) {
    const at = text.indexOf("/Pages", from);
    if (at < 0) break;
    from = at + 6;
    if (/[A-Za-z0-9]/.test(text.charAt(at + 6))) continue;
    if (!/\/Type\s*$/.test(text.slice(Math.max(0, at - 40), at))) continue;
    if (nextClose !== -1 && nextClose < at) nextClose = text.indexOf(">", at);
    if (nextCount !== -1 && nextCount < at) nextCount = text.indexOf("/Count", at);
    if (nextCount >= 0 && (nextClose < 0 || nextCount < nextClose)) {
      const m = /^\s+(\d+)/.exec(text.slice(nextCount + 6, nextCount + 6 + 32));
      if (m) take(m[1]!);
    }
    let before = text.slice(Math.max(0, at - BACK), at);
    const open = before.lastIndexOf(">");
    if (open >= 0) before = before.slice(open + 1);
    for (const m of before.matchAll(/\/Count\s+(\d+)/g)) take(m[1]!);
  }
  return best > 0 ? best : null;
}

function mpegDurationMs(b: Uint8Array): number | null {
  const id3 = id3v2Length(b);
  const at = skipPadding(b, id3);
  const frame = parseMpegFrame(b, at);
  if (!frame) return null;
  const sideInfo = frame.version === 1 ? (frame.mono ? 17 : 32) : frame.mono ? 9 : 17;
  const xingAt = at + 4 + sideInfo;
  if (startsWithAscii(b, xingAt, "Xing") || startsWithAscii(b, xingAt, "Info")) {
    const flags = u32be(b, xingAt + 4);
    if (flags & 1) {
      const frames = u32be(b, xingAt + 8);
      if (frames > 0) return Math.round(((frames * frame.samplesPerFrame) / frame.sampleRate) * 1000);
    }
  }
  const vbriAt = at + 4 + 32;
  if (startsWithAscii(b, vbriAt, "VBRI")) {
    const frames = u32be(b, vbriAt + 14);
    if (frames > 0) return Math.round(((frames * frame.samplesPerFrame) / frame.sampleRate) * 1000);
  }
  // CBR estimate from the first frame's bitrate.
  const tail = b.length >= 128 && startsWithAscii(b, b.length - 128, "TAG") ? 128 : 0;
  const audioBytes = b.length - at - tail;
  if (audioBytes <= 0) return null;
  return Math.round((audioBytes * 8) / frame.bitrateKbps);
}

function adtsDurationMs(b: Uint8Array): number | null {
  let p = skipPadding(b, id3v2Length(b));
  let frames = 0;
  let rate = 0;
  for (let guard = 0; guard < 2_000_000; guard += 1) {
    const f = parseAdtsFrame(b, p);
    if (!f) break;
    rate = f.sampleRate;
    frames += 1;
    p += f.frameLength;
  }
  return frames > 0 && rate > 0 ? Math.round(((frames * 1024) / rate) * 1000) : null;
}

/**
 * Extracts cheap preview metadata from container headers. Never throws; unknown or malformed
 * input yields nulls. `waveform` is only computed for PCM/float WAV (48 peaks, 0-255).
 */
export function extractPreviewMetadata(input: {
  bytes: Uint8Array;
  kind: AllArtifactKind;
  mime: string;
}): PreviewMetadata {
  const { bytes: b, kind, mime } = input;
  const DAY_MS = 7 * 24 * 60 * 60 * 1000;
  try {
    if (kind === "image") {
      const size = imageSize(b, mime);
      return {
        ...EMPTY_META,
        width: sane(size?.width ?? null, 100_000),
        height: sane(size?.height ?? null, 100_000),
      };
    }
    if (kind === "pdf") {
      return { ...EMPTY_META, pageCount: sane(countPdfPages(b), 1_000_000) };
    }
    if (kind === "audio" || kind === "video") {
      if (mime === "audio/wav") {
        const wav = parseWav(b);
        if (!wav) return { ...EMPTY_META };
        const durationMs = wav.byteRate > 0 ? (wav.dataLength / wav.byteRate) * 1000 : null;
        return { ...EMPTY_META, durationMs: sane(durationMs, DAY_MS), waveform: computeWavPeaks(b, wav) };
      }
      if (mime === "audio/mpeg") return { ...EMPTY_META, durationMs: sane(mpegDurationMs(b), DAY_MS) };
      if (mime === "audio/aac") return { ...EMPTY_META, durationMs: sane(adtsDurationMs(b), DAY_MS) };
      if (mime === "audio/ogg" || mime === "video/ogg") {
        return { ...EMPTY_META, durationMs: sane(oggDurationMs(b), DAY_MS) };
      }
      const mp4 = parseMp4(b);
      if (mp4) {
        const video = mp4.tracks.find((t) => t.handler === "vide" && (t.width ?? 0) > 0);
        return {
          ...EMPTY_META,
          durationMs: sane(mp4.durationMs, DAY_MS),
          width: kind === "video" ? sane(video?.width ?? null, 100_000) : null,
          height: kind === "video" ? sane(video?.height ?? null, 100_000) : null,
        };
      }
    }
  } catch {
    return { ...EMPTY_META };
  }
  return { ...EMPTY_META };
}

/** Validates a client-computed waveform: exactly 48 integers in 0-255. */
export function isValidWaveform(peaks: unknown): peaks is number[] {
  return (
    Array.isArray(peaks) &&
    peaks.length === WAVEFORM_PEAK_COUNT &&
    peaks.every((p) => typeof p === "number" && Number.isInteger(p) && p >= 0 && p <= 255)
  );
}

// ---------------------------------------------------------------------------------------------
// HTTP Range
// ---------------------------------------------------------------------------------------------

export type ParsedByteRange =
  | { kind: "none" }
  | { kind: "range"; start: number; end: number }
  | { kind: "unsatisfiable" };

/**
 * Parses a single `Range: bytes=a-b | a- | -n` header against a resource of `size` bytes.
 * No header, a non-`bytes` unit, a multi-range list, or a syntactically malformed value -> `none`
 * (ignore the header and serve the full 200, per RFC 9110). Well-formed but unsatisfiable ranges
 * (`start >= size`, `-0`, `last < first`) -> `unsatisfiable` (416). An end or suffix too large to
 * be a safe integer is clamped to the end of the resource.
 */
export function parseByteRange(header: string | null | undefined, size: number): ParsedByteRange {
  if (header === null || header === undefined) return { kind: "none" };
  const m = /^\s*([A-Za-z]+)\s*=\s*(.*)$/.exec(header);
  if (!m) return { kind: "none" };
  if (m[1]!.toLowerCase() !== "bytes") return { kind: "none" };
  const spec = m[2]!.trim();
  if (spec.includes(",")) return { kind: "none" };
  const r = /^(\d*)\s*-\s*(\d*)$/.exec(spec);
  if (!r) return { kind: "none" };
  const [, a = "", z = ""] = r;
  if (a === "" && z === "") return { kind: "none" };
  if (size <= 0) return { kind: "unsatisfiable" };
  if (a === "") {
    const n = Number(z);
    if (n === 0) return { kind: "unsatisfiable" };
    if (!Number.isSafeInteger(n)) return { kind: "range", start: 0, end: size - 1 };
    return { kind: "range", start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(a);
  if (!Number.isSafeInteger(start) || start >= size) return { kind: "unsatisfiable" };
  if (z === "") return { kind: "range", start, end: size - 1 };
  const endRaw = Number(z);
  if (!Number.isSafeInteger(endRaw)) return { kind: "range", start, end: size - 1 };
  if (endRaw < start) return { kind: "unsatisfiable" };
  return { kind: "range", start, end: Math.min(endRaw, size - 1) };
}

const EXTENSION_BY_MIME: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/aac": "aac",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "video/ogg": "ogv",
  "audio/mp4": "m4a",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
  "application/json": "json",
  "application/msword": "doc",
  [`application/vnd.openxmlformats-office${"doc"}ument.spreadsheetml.sheet`]: "xlsx",
  [`application/vnd.openxmlformats-office${"doc"}ument.presentationml.presentation`]: "pptx",
  "text/markdown": "md",
  "text/plain": "txt",
  "text/csv": "csv",
  "text/html": "html",
  "text/uri-list": "uri",
};

/**
 * `Content-Disposition` for served files: always `inline`, with an ASCII-only filename built from
 * the title (anything outside A-Z a-z 0-9 _ - collapses to `-`, so a title like `x.html` can never
 * smuggle an extension) plus the extension of the SNIFFED mime, never the user's own.
 */
export function inlineContentDisposition(title: string, mime: string): string {
  const base = String(title ?? "")
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  const baseMime = mime.split(";")[0]!.trim().toLowerCase();
  let ext = EXTENSION_BY_MIME[baseMime];
  if (!ext && baseMime.includes("wordprocessingml")) ext = "docx";
  return `inline; filename="${base || "file"}.${ext ?? "bin"}"`;
}
