/**
 * Ownership: Unit tests for audio/video sniffing, per-kind caps, byte-range parsing, preview
 * metadata extraction, waveform validation, and the file CORS allowlist (`media.test.ts`).
 */

import { describe, expect, it } from "vitest";
import {
  MAX_ANY_UPLOAD_BYTES,
  MAX_AUDIO_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  buildArtifactCardViewModel,
  extractPreviewMetadata,
  inlineContentDisposition,
  isAllowedFileCorsOrigin,
  isValidWaveform,
  maxUploadBytesForDeclared,
  maxUploadBytesForKind,
  parseByteRange,
  parseWebOrigins,
  sniffMediaBytes,
  sniffUploadedBytes,
  type AllArtifactKind,
} from "../index";
import {
  concat,
  makeAdtsFrames,
  makeGif,
  makeId3,
  makeJpeg,
  makeMp3Frames,
  makeMp4,
  makeOggVorbis,
  makePdf,
  makePng,
  makeWav,
  makeWebpVp8x,
  MP3_FRAME_LEN,
} from "./mediaFixtures";

function sniff(bytes: Uint8Array, filename = "upload.bin", declaredMime = "application/octet-stream") {
  return sniffUploadedBytes({ bytes, filename, declaredMime });
}

/** Pads `head` with zeros to `size` bytes (the sniffer only needs the header to be valid). */
function padTo(head: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  out.set(head);
  return out;
}

describe("audio/video sniffing", () => {
  it("MP3 with an ID3 tag", () => {
    expect(sniff(concat(makeId3(), makeMp3Frames(3)), "song.mp3")).toMatchObject({ ok: true, kind: "audio", mime: "audio/mpeg" });
  });
  it("bare MP3 frames (validated header + second frame)", () => {
    expect(sniff(makeMp3Frames(3))).toMatchObject({ ok: true, kind: "audio", mime: "audio/mpeg" });
  });
  it("AAC ADTS frames, with and without ID3", () => {
    expect(sniff(makeAdtsFrames(4), "a.aac")).toMatchObject({ ok: true, kind: "audio", mime: "audio/aac" });
    expect(sniff(concat(makeId3(), makeAdtsFrames(4)))).toMatchObject({ ok: true, kind: "audio", mime: "audio/aac" });
  });
  it("WAV (RIFF/WAVE with fmt + data)", () => {
    expect(sniff(makeWav([0, 1000, -1000, 0]))).toMatchObject({ ok: true, kind: "audio", mime: "audio/wav" });
  });
  it("OGG Vorbis", () => {
    expect(sniff(makeOggVorbis(2))).toMatchObject({ ok: true, kind: "audio", mime: "audio/ogg" });
  });
  it("OGG needs a real first page: version 0, BOS, and a known codec packet", () => {
    const ogg = makeOggVorbis(1);
    expect(sniffMediaBytes(ogg)).toMatchObject({ ok: true, kind: "audio", mime: "audio/ogg" });
    // `OggS\0` + HTML / junk is not media.
    expect(sniffMediaBytes(concat("OggS", [0], "<html><script>alert(1)</script></html>"))).toBeNull();
    expect(sniffMediaBytes(concat("OggS", [0, 0], new Uint8Array(40)))).toBeNull();
    const noBos = ogg.slice();
    noBos[5] = 0;
    expect(sniffMediaBytes(noBos)).toBeNull();
    const badVersion = ogg.slice();
    badVersion[4] = 1;
    expect(sniffMediaBytes(badVersion)).toBeNull();
    const unknownCodec = ogg.slice();
    unknownCodec[28] = 0x58;
    expect(sniffMediaBytes(unknownCodec)).toBeNull();
    // Opus and FLAC first packets are accepted.
    for (const packet of ["OpusHead", "\u007fFLAC"]) {
      const page = concat("OggS", [0, 2], new Uint8Array(8), new Uint8Array(4), new Uint8Array(4), new Uint8Array(4), [1, 19], packet, new Uint8Array(11));
      expect(sniffMediaBytes(page), packet).toMatchObject({ ok: true, kind: "audio", mime: "audio/ogg" });
    }
  });
  it("refuses media carrying HTML/script markup in the first or last 64 KB", () => {
    const html = "<html><script>alert(1)</script></html>";
    const wav = makeWav([1, 2, 3, 4]);
    expect(sniff(concat(wav, html), "a.wav")).toMatchObject({ ok: false, code: "UNSUPPORTED_FILE_TYPE" });
    expect(sniff(concat(makeMp3Frames(3), "<svg onload=x>"), "a.mp3")).toMatchObject({ ok: false });
    expect(sniff(makeMp4({ major: "isom", mdatBytes: 64, moovAtEnd: true, tracks: [{ handler: "vide", width: 8, height: 8 }] }).slice(), "a.mp4").ok).toBe(true);
    const tail = concat(makeMp4({ major: "isom", tracks: [{ handler: "vide", width: 8, height: 8 }] }), new Uint8Array(200_000), "<IFRAME src=x>");
    expect(sniff(tail, "a.mp4")).toMatchObject({ ok: false });
    // Markup only in the unscanned middle of a big file is left alone (and clean files pass).
    const middle = new Uint8Array(300_000);
    middle.set(new TextEncoder().encode("<script>"), 150_000);
    const ok = concat(makeMp4({ major: "isom", tracks: [{ handler: "vide", width: 8, height: 8 }] }), middle);
    expect(sniff(ok, "a.mp4")).toMatchObject({ ok: true, kind: "video" });
    expect(sniff(wav, "a.wav")).toMatchObject({ ok: true, kind: "audio" });
  });
  it("M4A by brand, by sound-only handler, and MP4/MOV video", () => {
    expect(sniff(makeMp4({ major: "M4A ", compat: ["M4A ", "mp42", "isom"] }))).toMatchObject({ ok: true, kind: "audio", mime: "audio/mp4" });
    expect(sniff(makeMp4({ major: "mp42", tracks: [{ handler: "soun" }] }))).toMatchObject({ ok: true, kind: "audio", mime: "audio/mp4" });
    expect(sniff(makeMp4({ major: "isom", tracks: [{ handler: "vide", width: 640, height: 360 }, { handler: "soun" }] }))).toMatchObject({ ok: true, kind: "video", mime: "video/mp4" });
    expect(sniff(makeMp4({ major: "qt  ", tracks: [{ handler: "vide", width: 1920, height: 1080 }] }))).toMatchObject({ ok: true, kind: "video", mime: "video/quicktime" });
  });
  it("ambiguous ftyp (no moov, generic brand) is video; M4A brand without moov is audio", () => {
    expect(sniff(makeMp4({ major: "isom" }))).toMatchObject({ ok: true, kind: "video", mime: "video/mp4" });
    expect(sniff(makeMp4({ major: "mp42", moovAtEnd: true, mdatBytes: 64, tracks: [{ handler: "soun" }] }))).toMatchObject({ kind: "audio" });
  });
  it("refuses HEIF/AVIF image containers explicitly", () => {
    expect(sniff(makeMp4({ major: "heic", compat: ["mif1", "heic"] }))).toMatchObject({ ok: false, code: "UNSUPPORTED_FILE_TYPE" });
    expect(sniff(makeMp4({ major: "avif", compat: ["avif", "mif1"] }))).toMatchObject({ ok: false, code: "UNSUPPORTED_FILE_TYPE" });
  });
  it("refuses truncated and garbage media", () => {
    const cases: Array<[string, Uint8Array]> = [
      ["2-byte frame sync", Uint8Array.from([0xff, 0xfb])],
      ["MP3 header then a bad second frame", concat(makeMp3Frames(1), [0xff, 0x00, 0x00, 0x00], new Uint8Array(8))],
      ["reserved MPEG version bits", padTo(Uint8Array.from([0xff, 0xeb, 0x90, 0x64]), 900)],
      ["free/bad bitrate", padTo(Uint8Array.from([0xff, 0xfb, 0xf0, 0x64]), 900)],
      ["all 0xFF garbage", new Uint8Array(2048).fill(0xff)],
      ["ID3 tag claiming more than the file", makeId3(20).subarray(0, 15)],
      ["ID3 tag with no frames", concat(makeId3(20), new Uint8Array(40).fill(0x41))],
      ["RIFF without WAVE fmt", concat("RIFF", [0, 0, 0, 0], "WAVE")],
      ["RIFF stub", concat("RIFF")],
      ["ftyp with a bogus size", concat([0, 0, 0, 4], "ftypisom")],
      ["random binary", Uint8Array.from({ length: 512 }, (_, i) => (i * 7919 + 13) & 0xff).map((v, i) => (i === 0 ? 0x01 : v))],
    ];
    for (const [label, bytes] of cases) {
      const res = sniff(bytes);
      expect(res.ok && (res.kind === "audio" || res.kind === "video"), label).toBe(false);
    }
  });
  it("does not misread images as media", () => {
    expect(sniff(makeJpeg(10, 10))).toMatchObject({ kind: "image", mime: "image/jpeg" });
    expect(sniff(makeWebpVp8x(10, 10))).toMatchObject({ kind: "image", mime: "image/webp" });
  });
});

describe("per-kind size caps", () => {
  it("audio 25 MB, video 50 MB, everything else 10 MB", () => {
    expect(maxUploadBytesForKind("audio")).toBe(25 * 1024 * 1024);
    expect(maxUploadBytesForKind("video")).toBe(50 * 1024 * 1024);
    expect(maxUploadBytesForKind("pdf")).toBe(10 * 1024 * 1024);
    expect(MAX_ANY_UPLOAD_BYTES).toBe(MAX_VIDEO_UPLOAD_BYTES);
  });
  it("sniff enforces the cap of the sniffed kind", () => {
    const mp3 = makeMp3Frames(2);
    expect(sniff(padTo(mp3, MAX_AUDIO_UPLOAD_BYTES))).toMatchObject({ ok: true, kind: "audio" });
    expect(sniff(padTo(mp3, MAX_AUDIO_UPLOAD_BYTES + 1))).toMatchObject({ ok: false, code: "PAYLOAD_TOO_LARGE" });
    const mp4 = makeMp4({ major: "isom" });
    expect(sniff(padTo(mp4, MAX_VIDEO_UPLOAD_BYTES))).toMatchObject({ ok: true, kind: "video" });
    expect(sniff(padTo(mp4, MAX_VIDEO_UPLOAD_BYTES + 1))).toMatchObject({ ok: false, code: "PAYLOAD_TOO_LARGE" });
    expect(sniff(padTo(makePng(1, 1), MAX_UPLOAD_BYTES + 1))).toMatchObject({ ok: false, code: "PAYLOAD_TOO_LARGE" });
    expect(sniff(padTo(makePng(1, 1), MAX_UPLOAD_BYTES))).toMatchObject({ ok: true, kind: "image" });
  });
  it("declared ceiling picks by MIME or extension", () => {
    expect(maxUploadBytesForDeclared("clip.mov", "application/octet-stream")).toBe(MAX_VIDEO_UPLOAD_BYTES);
    expect(maxUploadBytesForDeclared("x", "video/mp4")).toBe(MAX_VIDEO_UPLOAD_BYTES);
    expect(maxUploadBytesForDeclared("memo.m4a", "")).toBe(MAX_AUDIO_UPLOAD_BYTES);
    expect(maxUploadBytesForDeclared("x", "audio/mpeg; foo")).toBe(MAX_AUDIO_UPLOAD_BYTES);
    expect(maxUploadBytesForDeclared("notes.md", "text/markdown")).toBe(MAX_UPLOAD_BYTES);
  });
});

describe("byte ranges", () => {
  it("parses a-b, a-, -n", () => {
    expect(parseByteRange("bytes=0-99", 1000)).toEqual({ kind: "range", start: 0, end: 99 });
    expect(parseByteRange("bytes=900-", 1000)).toEqual({ kind: "range", start: 900, end: 999 });
    expect(parseByteRange("bytes=-100", 1000)).toEqual({ kind: "range", start: 900, end: 999 });
    expect(parseByteRange("bytes=-5000", 1000)).toEqual({ kind: "range", start: 0, end: 999 });
    expect(parseByteRange("bytes=10-5000", 1000)).toEqual({ kind: "range", start: 10, end: 999 });
    expect(parseByteRange(" Bytes = 1 - 2 ", 1000)).toEqual({ kind: "range", start: 1, end: 2 });
  });
  it("no header, other units, and multi-range fall back to the full body", () => {
    expect(parseByteRange(null, 10)).toEqual({ kind: "none" });
    expect(parseByteRange("items=0-1", 10)).toEqual({ kind: "none" });
    expect(parseByteRange("bytes=0-1,4-5", 10)).toEqual({ kind: "none" });
  });
  it("well-formed but unsatisfiable ranges are 416", () => {
    for (const h of ["bytes=1000-", "bytes=1000-1001", "bytes=5-2", "bytes=-0", "bytes=99999999999999999999999-"]) {
      expect(parseByteRange(h, 1000), h).toEqual({ kind: "unsatisfiable" });
    }
    expect(parseByteRange("bytes=0-0", 0)).toEqual({ kind: "unsatisfiable" });
  });
  it("malformed values are ignored (full 200) and oversize numbers clamp", () => {
    for (const h of ["bytes=-", "bytes=abc", "bytes=1-x", "garbage", "bytes=", "bytes=1-2-3"]) {
      expect(parseByteRange(h, 1000), h).toEqual({ kind: "none" });
    }
    expect(parseByteRange("bytes=5-99999999999999999999999", 1000)).toEqual({ kind: "range", start: 5, end: 999 });
    expect(parseByteRange("bytes=-99999999999999999999999", 1000)).toEqual({ kind: "range", start: 0, end: 999 });
    expect(parseByteRange("bytes=0-9007199254740993", 1000)).toEqual({ kind: "range", start: 0, end: 999 });
  });
});

describe("preview metadata", () => {
  it("WAV duration and 48-peak waveform", () => {
    const samples = Array.from({ length: 8000 }, (_, i) => Math.round(Math.sin(i / 5) * (i < 4000 ? 8000 : 32000)));
    const meta = extractPreviewMetadata({ bytes: makeWav(samples, 8000), kind: "audio", mime: "audio/wav" });
    expect(meta.durationMs).toBe(1000);
    expect(meta.waveform).toHaveLength(48);
    expect(isValidWaveform(meta.waveform)).toBe(true);
    expect(Math.max(...meta.waveform!)).toBe(255);
    expect(meta.waveform![0]!).toBeLessThan(meta.waveform![47]!);
  });
  it("silent WAV draws a flat waveform", () => {
    const meta = extractPreviewMetadata({ bytes: makeWav(new Array(800).fill(0)), kind: "audio", mime: "audio/wav" });
    expect(meta.waveform).toEqual(new Array(48).fill(0));
  });
  it("MP3 duration from Xing frames and from CBR estimate; compressed audio has no waveform", () => {
    const xing = extractPreviewMetadata({ bytes: concat(makeId3(), makeMp3Frames(4, { xingFrames: 100 })), kind: "audio", mime: "audio/mpeg" });
    expect(xing.durationMs).toBe(Math.round(((100 * 1152) / 44100) * 1000));
    expect(xing.waveform).toBeNull();
    const cbr = extractPreviewMetadata({ bytes: makeMp3Frames(10), kind: "audio", mime: "audio/mpeg" });
    expect(cbr.durationMs).toBe(Math.round((10 * MP3_FRAME_LEN * 8) / 128));
  });
  it("ADTS and OGG durations", () => {
    expect(extractPreviewMetadata({ bytes: makeAdtsFrames(43), kind: "audio", mime: "audio/aac" }).durationMs).toBe(Math.round(((43 * 1024) / 44100) * 1000));
    expect(extractPreviewMetadata({ bytes: makeOggVorbis(3), kind: "audio", mime: "audio/ogg" }).durationMs).toBe(3000);
  });
  it("MP4 mvhd duration and video tkhd dimensions, moov before or after mdat", () => {
    const front = makeMp4({ major: "isom", tracks: [{ handler: "vide", width: 1280, height: 720 }, { handler: "soun" }], timescale: 600, duration: 6000 });
    expect(extractPreviewMetadata({ bytes: front, kind: "video", mime: "video/mp4" })).toMatchObject({ durationMs: 10000, width: 1280, height: 720 });
    const back = makeMp4({ major: "qt  ", tracks: [{ handler: "vide", width: 640, height: 480 }], timescale: 1000, duration: 2500, moovAtEnd: true, mdatBytes: 5000 });
    expect(extractPreviewMetadata({ bytes: back, kind: "video", mime: "video/quicktime" })).toMatchObject({ durationMs: 2500, width: 640, height: 480 });
    const portrait = makeMp4({ major: "qt  ", tracks: [{ handler: "vide", width: 1920, height: 1080, rotate90: true }], timescale: 600, duration: 600 });
    expect(extractPreviewMetadata({ bytes: portrait, kind: "video", mime: "video/quicktime" })).toMatchObject({ width: 1080, height: 1920 });
    const m4a = makeMp4({ major: "M4A ", tracks: [{ handler: "soun" }], timescale: 44100, duration: 44100 * 4 });
    expect(extractPreviewMetadata({ bytes: m4a, kind: "audio", mime: "audio/mp4" })).toMatchObject({ durationMs: 4000, width: null, height: null, waveform: null });
  });
  it("image dimensions: PNG, JPEG, GIF, WebP", () => {
    expect(extractPreviewMetadata({ bytes: makePng(640, 480), kind: "image", mime: "image/png" })).toMatchObject({ width: 640, height: 480 });
    expect(extractPreviewMetadata({ bytes: makeJpeg(300, 200), kind: "image", mime: "image/jpeg" })).toMatchObject({ width: 300, height: 200 });
    expect(extractPreviewMetadata({ bytes: makeGif(16, 9), kind: "image", mime: "image/gif" })).toMatchObject({ width: 16, height: 9 });
    expect(extractPreviewMetadata({ bytes: makeWebpVp8x(1000, 2000), kind: "image", mime: "image/webp" })).toMatchObject({ width: 1000, height: 2000 });
  });
  it("PDF page count", () => {
    expect(extractPreviewMetadata({ bytes: makePdf(3), kind: "pdf", mime: "application/pdf" }).pageCount).toBe(3);
    expect(extractPreviewMetadata({ bytes: concat("%PDF-1.7\n<< /Type /Pages /Count 12 >>"), kind: "pdf", mime: "application/pdf" }).pageCount).toBe(12);
    expect(extractPreviewMetadata({ bytes: concat("%PDF-1.7\nnothing"), kind: "pdf", mime: "application/pdf" }).pageCount).toBeNull();
  });
  it("PDF page count stays fast on adversarial input and keeps real layouts", () => {
    const pages = (b: Uint8Array<ArrayBuffer>) => extractPreviewMetadata({ bytes: b, kind: "pdf", mime: "application/pdf" }).pageCount;
    const MB2 = 2 * 1024 * 1024;
    const fill = (unit: string, head = "%PDF-1.4\n") => concat(head + unit.repeat(Math.ceil(MB2 / unit.length)));
    const adversarial = [
      fill("/Count 1 "),
      fill("/Type /Pages /Count 1 "),
      fill("/Type /Pages "),
      fill("/Count 2 /Type /Pages "),
      fill("/Type       ".padEnd(64, " ")),
      fill("<< /Type /Pages ", "%PDF-1.4\n"),
    ];
    for (const bytes of adversarial) {
      // Load-tolerant: a quadratic scan over 2 MB takes many seconds-to-minutes, so a generous
      // budget still catches pathological behaviour without flaking on a busy machine. Best of
      // three runs discards one-off scheduler stalls.
      let best = Infinity;
      for (let run = 0; run < 3; run++) {
        const started = performance.now();
        pages(bytes);
        best = Math.min(best, performance.now() - started);
      }
      expect(best).toBeLessThan(2000);
    }
    // Long /Kids arrays before /Count, Count before Type, and the Catalog's own /Pages ref.
    const kids = Array.from({ length: 800 }, (_, i) => `${i + 5} 0 R`).join(" ");
    expect(pages(concat(`%PDF-1.4\n<< /Type /Catalog /Pages 2 0 R >>\n<< /Type /Pages /Kids [${kids}] /Count 800 >>`))).toBe(800);
    expect(pages(concat("%PDF-1.4\n<< /Count 9 /Type /Pages /Kids [3 0 R] >>"))).toBe(9);
    expect(pages(concat("%PDF-1.4\n<< /Type /Catalog /Pages 2 0 R >>"))).toBeNull();
  });
  it("Content-Disposition is inline, ASCII-only, and takes its extension from the sniffed mime", () => {
    expect(inlineContentDisposition("x.html", "audio/mpeg")).toBe('inline; filename="x-html.mp3"');
    expect(inlineContentDisposition('a"\r\nSet-Cookie: x', "video/mp4")).toBe('inline; filename="a-Set-Cookie-x.mp4"');
    expect(inlineContentDisposition("", "application/pdf")).toBe('inline; filename="file.pdf"');
    expect(inlineContentDisposition("Voice memo \u00e9\u{1F3A4}", "audio/mp4")).toMatch(/^inline; filename="Voice-memo-e\.?-?m4a"$|^inline; filename="Voice-memo-e-?\.m4a"$/);
    expect(inlineContentDisposition("t", "application/x-weird")).toBe('inline; filename="t.bin"');
  });
  it("malformed input yields nulls, never throws", () => {
    for (const [kind, mime] of [["audio", "audio/wav"], ["audio", "audio/mpeg"], ["video", "video/mp4"], ["image", "image/jpeg"], ["image", "image/png"]] as const) {
      expect(extractPreviewMetadata({ bytes: Uint8Array.from([0xff, 0xd8, 0xff, 1, 2]), kind, mime })).toEqual({ durationMs: null, width: null, height: null, pageCount: null, waveform: null });
    }
  });
});

describe("waveform validation", () => {
  it("exactly 48 ints in 0-255", () => {
    expect(isValidWaveform(new Array(48).fill(0))).toBe(true);
    expect(isValidWaveform(new Array(47).fill(0))).toBe(false);
    expect(isValidWaveform(new Array(49).fill(0))).toBe(false);
    expect(isValidWaveform([...new Array(47).fill(0), 256])).toBe(false);
    expect(isValidWaveform([...new Array(47).fill(0), -1])).toBe(false);
    expect(isValidWaveform([...new Array(47).fill(0), 1.5])).toBe(false);
    expect(isValidWaveform("x")).toBe(false);
  });
});

describe("file CORS allowlist (PARLEY_WEB_ORIGINS)", () => {
  it("parses exact https origins and drops invalid entries", () => {
    expect(
      parseWebOrigins(
        " https://parley-abc.vercel.app , http://insecure.example, https://*.vercel.app, https://ok.example/, https://x.example/path, https://u:p@y.example, https://q.example?x=1, not a url, https://parley-abc.vercel.app,,https://Mixed.Example:8443",
      ),
    ).toEqual(["https://parley-abc.vercel.app", "https://ok.example", "https://mixed.example:8443"]);
    expect(parseWebOrigins(undefined)).toEqual([]);
    expect(parseWebOrigins("")).toEqual([]);
  });
  it("allows tauri always, web origins in prod and dev, localhost only in dev", () => {
    const webOrigins = parseWebOrigins("https://parley-abc.vercel.app");
    for (const isProd of [true, false]) {
      expect(isAllowedFileCorsOrigin("tauri://localhost", { isProd, webOrigins })).toBe(true);
      expect(isAllowedFileCorsOrigin("https://parley-abc.vercel.app", { isProd, webOrigins })).toBe(true);
      expect(isAllowedFileCorsOrigin("https://parley-abc.vercel.app.evil.com", { isProd, webOrigins })).toBe(false);
      expect(isAllowedFileCorsOrigin("https://evil.vercel.app", { isProd, webOrigins })).toBe(false);
      expect(isAllowedFileCorsOrigin(null, { isProd, webOrigins })).toBe(false);
    }
    expect(isAllowedFileCorsOrigin("http://localhost:5173", { isProd: false, webOrigins })).toBe(true);
    expect(isAllowedFileCorsOrigin("http://localhost:5173", { isProd: true, webOrigins })).toBe(false);
  });
});

describe("artifact card view-model fallback", () => {
  it("audio, video and unknown kinds render as a plain file card", () => {
    const base = { id: "a1", roomId: "r1", author: "muse" as const, title: "Clip", currentVersion: 1, createdAt: 1, updatedAt: 1 };
    for (const kind of ["audio", "video", "hologram"]) {
      const vm = buildArtifactCardViewModel({ artifact: { ...base, kind: kind as AllArtifactKind }, isPinned: false });
      expect(vm.icon).toBe("file");
      expect(vm.security).toEqual({ mode: "native" });
    }
  });
});
