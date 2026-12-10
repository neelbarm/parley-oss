/**
 * Ownership: Tiny synthetic media fixtures (WAV, MP3, ADTS, OGG, MP4/M4A/MOV, PNG, JPEG, GIF,
 * WebP, PDF) for sniffing and metadata tests (`packages/core/src/__tests__/mediaFixtures.ts`).
 */

export function concat(...parts: Array<Uint8Array | number[] | string>): Uint8Array<ArrayBuffer> {
  const arrays = parts.map((p) =>
    typeof p === "string"
      ? Uint8Array.from(Array.from(p, (c) => c.charCodeAt(0) & 0xff))
      : p instanceof Uint8Array
        ? p
        : Uint8Array.from(p),
  );
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrays) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const be16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const le16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];

/** 16-bit mono PCM WAV; `samples` in -32768..32767. */
export function makeWav(samples: readonly number[], sampleRate = 8000): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(samples.length * 2);
  samples.forEach((s, i) => {
    const v = s < 0 ? s + 0x10000 : s;
    data[i * 2] = v & 0xff;
    data[i * 2 + 1] = (v >> 8) & 0xff;
  });
  const fmt = concat("fmt ", le32(16), le16(1), le16(1), le32(sampleRate), le32(sampleRate * 2), le16(2), le16(16));
  const dataChunk = concat("data", le32(data.length), data);
  return concat("RIFF", le32(4 + fmt.length + dataChunk.length), "WAVE", fmt, dataChunk);
}

/** MPEG-1 Layer III, 128 kbps, 44.1 kHz, joint stereo: 417-byte frames. */
export const MP3_FRAME_LEN = 417;
export function makeMp3Frames(count: number, opts: { xingFrames?: number } = {}): Uint8Array<ArrayBuffer> {
  const frames: Uint8Array[] = [];
  for (let i = 0; i < count; i += 1) {
    const f = new Uint8Array(MP3_FRAME_LEN);
    f.set([0xff, 0xfb, 0x90, 0x64]);
    if (i === 0 && opts.xingFrames !== undefined) {
      f.set(concat("Xing", be32(1), be32(opts.xingFrames)), 4 + 32);
    }
    frames.push(f);
  }
  return concat(...frames);
}

export function makeId3(bodySize = 20): Uint8Array<ArrayBuffer> {
  const s = bodySize;
  return concat("ID3", [4, 0, 0], [(s >> 21) & 0x7f, (s >> 14) & 0x7f, (s >> 7) & 0x7f, s & 0x7f], new Uint8Array(s));
}

/** AAC-LC ADTS, 44.1 kHz stereo, 100-byte frames. */
export function makeAdtsFrames(count: number, frameLen = 100): Uint8Array<ArrayBuffer> {
  const frames: Uint8Array[] = [];
  for (let i = 0; i < count; i += 1) {
    const f = new Uint8Array(frameLen);
    f.set([0xff, 0xf1, 0x50, 0x80 | ((frameLen >> 11) & 3), (frameLen >> 3) & 0xff, ((frameLen & 7) << 5) | 0x1f, 0xfc]);
    frames.push(f);
  }
  return concat(...frames);
}

function oggPage(headerType: number, granule: number, packet: Uint8Array): Uint8Array<ArrayBuffer> {
  return concat("OggS", [0, headerType], le32(granule), le32(0), le32(1), le32(0), le32(0), [1, packet.length], packet);
}
/** Vorbis OGG: id header page + a final page at `seconds` of 44.1 kHz audio. */
export function makeOggVorbis(seconds: number): Uint8Array<ArrayBuffer> {
  const id = concat("\u0001vorbis", le32(0), [1], le32(44100), new Uint8Array(13));
  return concat(oggPage(2, 0, id), oggPage(4, Math.round(seconds * 44100), new Uint8Array(10)));
}

function box(type: string, ...content: Array<Uint8Array | number[] | string>): Uint8Array<ArrayBuffer> {
  const body = concat(...content);
  return concat(be32(8 + body.length), type, body);
}
function mvhd(timescale: number, duration: number): Uint8Array<ArrayBuffer> {
  return box("mvhd", [0, 0, 0, 0], be32(0), be32(0), be32(timescale), be32(duration), new Uint8Array(80));
}
function trak(handler: string, width = 0, height = 0, rotate90 = false): Uint8Array<ArrayBuffer> {
  const head = new Uint8Array(72);
  if (rotate90) head.set([...be32(0), ...be32(0x10000), 0, 0, 0, 0, ...be32(0xffff0000)], 36); // a=0, b=1, c=-1
  const tkhd = box("tkhd", [0, 0, 0, 3], head, be32(width * 65536), be32(height * 65536));
  const hdlr = box("hdlr", [0, 0, 0, 0], be32(0), handler, new Uint8Array(12), [0]);
  return box("trak", tkhd, box("mdia", hdlr));
}
/** ISO BMFF file: ftyp(major, compat) + optional moov (before or after an mdat). */
export function makeMp4(opts: {
  major: string;
  compat?: string[];
  tracks?: Array<{ handler: string; width?: number; height?: number; rotate90?: boolean }>;
  timescale?: number;
  duration?: number;
  moovAtEnd?: boolean;
  mdatBytes?: number;
}): Uint8Array<ArrayBuffer> {
  const ftyp = box("ftyp", opts.major, be32(0x200), ...(opts.compat ?? [opts.major]));
  const mdat = box("mdat", new Uint8Array(opts.mdatBytes ?? 32));
  if (!opts.tracks) return concat(ftyp, mdat);
  const moov = box(
    "moov",
    mvhd(opts.timescale ?? 1000, opts.duration ?? 0),
    ...opts.tracks.map((t) => trak(t.handler, t.width ?? 0, t.height ?? 0, t.rotate90 ?? false)),
  );
  return opts.moovAtEnd ? concat(ftyp, mdat, moov) : concat(ftyp, moov, mdat);
}

export function makePng(width: number, height: number): Uint8Array<ArrayBuffer> {
  return concat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), "IHDR", be32(width), be32(height), [8, 2, 0, 0, 0], be32(0), be32(0), "IEND", be32(0));
}

export function makeJpeg(width: number, height: number): Uint8Array<ArrayBuffer> {
  return concat(
    [0xff, 0xd8],
    [0xff, 0xe0], be16(16), "JFIF", [0, 1, 1, 0], be16(1), be16(1), [0, 0],
    [0xff, 0xc0], be16(17), [8], be16(height), be16(width), [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1],
    [0xff, 0xd9],
  );
}

export function makeGif(width: number, height: number): Uint8Array<ArrayBuffer> {
  return concat("GIF89a", le16(width), le16(height), [0, 0, 0], ";");
}

export function makeWebpVp8x(width: number, height: number): Uint8Array<ArrayBuffer> {
  const w = width - 1;
  const h = height - 1;
  const chunk = concat("VP8X", le32(10), [0, 0, 0, 0], [w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff], [h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff]);
  return concat("RIFF", le32(4 + chunk.length), "WEBP", chunk);
}

export function makePdf(pages: number): Uint8Array<ArrayBuffer> {
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(" ");
  let body = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pages} >>\nendobj\n`;
  for (let i = 0; i < pages; i += 1) {
    body += `${3 + i} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n`;
  }
  body += "trailer\n<< /Root 1 0 R >>\n%%EOF\n";
  return concat(body);
}
