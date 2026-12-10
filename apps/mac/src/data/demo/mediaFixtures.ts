// Ownership: local deterministic binary fixtures (PNG, WAV, PDF, MP4) for demo mode — zero network downloads.

// ---------------------------------------------------------------------------
// PNG (640x380 clean diagram on cool neutral paper, stored DEFLATE + CRC32)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]!) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function zlibStore(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blocks = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  let p = 0;
  out[p++] = 0x78;
  out[p++] = 0x01;
  let offset = 0;
  for (let i = 0; i < blocks; i += 1) {
    const len = Math.min(maxBlock, raw.length - offset);
    const last = i === blocks - 1 ? 1 : 0;
    out[p++] = last;
    out[p++] = len & 0xff;
    out[p++] = (len >> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[p++] = nlen & 0xff;
    out[p++] = (nlen >> 8) & 0xff;
    out.set(raw.subarray(offset, offset + len), p);
    p += len;
    offset += len;
  }
  const adler = adler32(raw);
  out[p++] = (adler >>> 24) & 0xff;
  out[p++] = (adler >>> 16) & 0xff;
  out[p++] = (adler >>> 8) & 0xff;
  out[p] = adler & 0xff;
  return out;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const len = data.length;
  out[0] = (len >>> 24) & 0xff;
  out[1] = (len >>> 16) & 0xff;
  out[2] = (len >>> 8) & 0xff;
  out[3] = len & 0xff;
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + len));
  out[8 + len] = (crc >>> 24) & 0xff;
  out[9 + len] = (crc >>> 16) & 0xff;
  out[10 + len] = (crc >>> 8) & 0xff;
  out[11 + len] = crc & 0xff;
  return out;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Draws a crisp 640x380 architectural rack/shelf diagram PNG (cool grey ground, slate chassis, indicator bars). */
export function makeDemoPng(width = 640, height = 380): Uint8Array {
  const stride = 1 + width * 3;
  const raw = new Uint8Array(stride * height);

  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = y * stride + 1 + x * 3;
    raw[i] = r;
    raw[i + 1] = g;
    raw[i + 2] = b;
  };
  const fillRect = (x0: number, y0: number, w: number, h: number, r: number, g: number, b: number) => {
    for (let y = y0; y < y0 + h; y += 1) {
      for (let x = x0; x < x0 + w; x += 1) setPx(x, y, r, g, b);
    }
  };
  const strokeRect = (x0: number, y0: number, w: number, h: number, t: number, r: number, g: number, b: number) => {
    fillRect(x0, y0, w, t, r, g, b);
    fillRect(x0, y0 + h - t, w, t, r, g, b);
    fillRect(x0, y0, t, h, r, g, b);
    fillRect(x0 + w - t, y0, t, h, r, g, b);
  };

  // Cool neutral paper ground (#EEF1F4) with subtle technical grid
  fillRect(0, 0, width, height, 238, 241, 244);
  for (let gx = 40; gx < width; gx += 40) fillRect(gx, 0, 1, height, 226, 231, 236);
  for (let gy = 40; gy < height; gy += 40) fillRect(0, gy, width, 1, 226, 231, 236);

  // Upper shelf beam
  fillRect(72, 160, 496, 12, 186, 195, 204);
  // Mac mini chassis (left)
  fillRect(108, 122, 128, 38, 255, 255, 255);
  strokeRect(108, 122, 128, 38, 2, 12, 22, 32);
  fillRect(216, 140, 6, 6, 28, 58, 158);
  // Ethernet / SFTP line across shelf
  fillRect(236, 141, 148, 2, 100, 112, 123);
  // Synology DS224+ 2-bay chassis (right)
  fillRect(384, 72, 144, 88, 255, 255, 255);
  strokeRect(384, 72, 144, 88, 2, 12, 22, 32);
  fillRect(402, 88, 46, 56, 232, 237, 241);
  fillRect(458, 88, 46, 56, 232, 237, 241);
  fillRect(512, 92, 6, 14, 11, 122, 94);
  fillRect(512, 114, 6, 6, 100, 112, 123);

  // Lower floor shelf + UPS block
  fillRect(72, 290, 496, 12, 186, 195, 204);
  fillRect(118, 214, 108, 76, 247, 249, 250);
  strokeRect(118, 214, 108, 76, 2, 12, 22, 32);
  fillRect(134, 234, 76, 8, 12, 22, 32);
  fillRect(134, 252, 52, 6, 100, 112, 123);
  // Power cable to NAS
  fillRect(226, 254, 228, 2, 100, 112, 123);
  fillRect(452, 160, 2, 96, 100, 112, 123);

  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const idat = zlibStore(raw);
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return concatBytes([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", new Uint8Array(0))]);
}

// ---------------------------------------------------------------------------
// WAV (16-bit PCM mono 22050 Hz soft chime + 48 waveform peaks)
// ---------------------------------------------------------------------------

export function makeDemoWavTone(durationSec = 3.2): { bytes: Uint8Array; waveform: number[]; durationMs: number } {
  const sampleRate = 22050;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataBytes = numSamples * 2;
  const out = new Uint8Array(44 + dataBytes);
  const dv = new DataView(out.buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) out[off + i] = s.charCodeAt(i);
  };
  writeStr(0, "RIFF");
  dv.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, 1, true); // mono
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  writeStr(36, "data");
  dv.setUint32(40, dataBytes, true);

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    // Gentle two-note acoustic cadence + room hum envelope so the 48-bar waveform has clear contour.
    const env = Math.sin((Math.PI * t) / durationSec) * (0.45 + 0.55 * Math.abs(Math.sin(t * 2.6)));
    const freq = t < durationSec * 0.5 ? 293.66 : 369.99;
    const sample = Math.sin(2 * Math.PI * freq * t) * env * 0.42;
    dv.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, Math.round(sample * 32767))), true);
  }

  const waveform = Array.from({ length: 48 }, (_, idx) => {
    const start = Math.floor((idx * numSamples) / 48);
    const end = Math.max(start + 1, Math.floor(((idx + 1) * numSamples) / 48));
    let peak = 0;
    for (let i = start; i < end; i += 4) {
      peak = Math.max(peak, Math.abs(dv.getInt16(44 + i * 2, true)));
    }
    return Math.min(255, Math.max(24, Math.round((peak / 16000) * 255)));
  });

  return { bytes: out, waveform, durationMs: Math.round(durationSec * 1000) };
}

// ---------------------------------------------------------------------------
// PDF (3-page PDF 1.4 with clean text + rules, Helvetica built-in font)
// ---------------------------------------------------------------------------

export function makeDemoPdf(): { bytes: Uint8Array; pageCount: number } {
  const enc = new TextEncoder();
  const pageContents = [
    [
      "0.12 0.14 0.18 rg 0.85 0.86 0.89 RG 0.8 w",
      "54 714 504 0.6 re f",
      "BT",
      "/F1 18 Tf 54 734 Td (Synology DS224+ Setup Guide) Tj",
      "ET",
      "BT",
      "/F1 10 Tf 0.42 0.44 0.49 rg 54 696 Td (DSM 7.2 · RESTIC OVER SFTP · MAC LAUNCHAGENT) Tj",
      "ET",
      "BT",
      "0.12 0.14 0.18 rg",
      "/F1 11 Tf 54 666 Td (1. Enable SFTP on port 22 under Control Panel > File Services.) Tj",
      "0 -20 Td (2. Create backup user with read/write quota on /volume1/restic.) Tj",
      "0 -20 Td (3. Schedule extended SMART check Sundays at 04:00.) Tj",
      "0 -20 Td (4. Verify LaunchAgent runs at 03:00 and logs to ~/Library/Logs.) Tj",
      "ET",
      "0.96 0.965 0.98 rg 54 440 504 128 re f",
      "0.84 0.86 0.90 RG 0.8 w 54 440 504 128 re S",
      "54 536 m 558 536 l S 54 504 m 558 504 l S 54 472 m 558 472 l S",
      "210 440 m 210 568 l S 390 440 m 390 568 l S",
      "BT",
      "0.12 0.14 0.18 rg",
      "/F1 10 Tf 68 548 Td (TASK) Tj 224 548 Td (SCHEDULE) Tj 404 548 Td (TARGET) Tj",
      "/F1 10.5 Tf 68 516 Td (restic backup) Tj 224 516 Td (Daily 03:00) Tj 404 516 Td (/volume1/restic) Tj",
      "68 484 Td (SMART check) Tj 224 484 Td (Sunday 04:00) Tj 404 484 Td (Drive 1 & Drive 2) Tj",
      "68 452 Td (restic prune) Tj 224 452 Td (Sunday 05:00) Tj 404 452 Td (7d / 5w / 12m) Tj",
      "ET",
      "BT",
      "0.35 0.37 0.42 rg",
      "/F1 10.5 Tf 54 404 Td (Network & Acoustic Placement Notes) Tj",
      "/F1 10 Tf 0 -18 Td (- Keep dual gigabit ports on separate VLANs; label nas-1 and nas-2.) Tj",
      "0 -16 Td (- Move chassis off the desk onto the lower shelf to reduce ambient noise ~6 dB.) Tj",
      "0 -16 Td (- Plug UPS data cable into USB port 1 for automatic safe shutdown after 90 s.) Tj",
      "ET",
      "0.85 0.86 0.89 RG 54 270 504 52 re S",
      "BT",
      "0.12 0.14 0.18 rg",
      "/F1 10.5 Tf 68 302 Td (Emergency Recovery Command) Tj",
      "/F1 9.5 Tf 0 -18 Td (restic -r sftp:nas.local:/volume1/restic restore latest --target /tmp/restore-check) Tj",
      "ET",
    ].join("\n"),
    [
      "BT",
      "/F1 16 Tf 54 730 Td (Retention & Prune Policy) Tj",
      "/F1 11 Tf 0 -26 Td (Keep 7 daily, 5 weekly, 12 monthly snapshots.) Tj",
      "0 -18 Td (Run restic forget --prune weekly on Sunday at 05:00.) Tj",
      "ET",
    ].join("\n"),
    [
      "BT",
      "/F1 16 Tf 54 730 Td (Restore Drill Verification) Tj",
      "/F1 11 Tf 0 -26 Td (Restore ~/Notes to /tmp/restore-check and verify checksums.) Tj",
      "ET",
    ].join("\n"),
  ];

  // Objects: 1=Catalog, 2=Pages, 3=Font, 4..6=Pages, 7..9=Content streams
  const objects: string[] = [];
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push("2 0 obj\n<< /Type /Pages /Kids [4 0 R 5 0 R 6 0 R] /Count 3 >>\nendobj\n");
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
  for (let i = 0; i < 3; i += 1) {
    const pageObj = 4 + i;
    const streamObj = 7 + i;
    objects.push(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamObj} 0 R >>\nendobj\n`,
    );
  }
  for (let i = 0; i < 3; i += 1) {
    const streamObj = 7 + i;
    const body = pageContents[i]!;
    objects.push(`${streamObj} 0 obj\n<< /Length ${enc.encode(body).length} >>\nstream\n${body}\nendstream\nendobj\n`);
  }

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(enc.encode(pdf).length);
    pdf += obj;
  }
  const xrefAt = enc.encode(pdf).length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]!).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return { bytes: enc.encode(pdf), pageCount: 3 };
}

// ---------------------------------------------------------------------------
// Minimal valid ISO BMFF MP4 (H.264 Baseline I_PCM 320x208, 2.0 s)
// ---------------------------------------------------------------------------

function be32(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}
function str4(s: string): Uint8Array {
  return new Uint8Array([s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3)]);
}
function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const inner = concatBytes(payload);
  return concatBytes([be32(8 + inner.length), str4(type), inner]);
}

class BitWriter {
  private bytes: number[] = [];
  private cur = 0;
  private bits = 0;

  writeBits(val: number, count: number): void {
    for (let i = count - 1; i >= 0; i -= 1) {
      this.cur = (this.cur << 1) | ((val >>> i) & 1);
      this.bits += 1;
      if (this.bits === 8) {
        this.bytes.push(this.cur);
        this.cur = 0;
        this.bits = 0;
      }
    }
  }
  writeUE(val: number): void {
    const code = val + 1;
    const len = 32 - Math.clz32(code);
    this.writeBits(0, len - 1);
    this.writeBits(code, len);
  }
  writeSE(val: number): void {
    this.writeUE(val <= 0 ? -2 * val : 2 * val - 1);
  }
  byteAlign(): void {
    if (this.bits > 0) {
      this.cur <<= 8 - this.bits;
      this.bytes.push(this.cur);
      this.cur = 0;
      this.bits = 0;
    }
  }
  finishRbsp(): Uint8Array {
    this.writeBits(1, 1); // rbsp_stop_one_bit
    this.byteAlign();
    // Insert emulation prevention bytes (0x03) after 00 00 when followed by 00..03
    const out: number[] = [];
    let zeros = 0;
    for (const b of this.bytes) {
      if (zeros >= 2 && b <= 3) {
        out.push(3);
        zeros = 0;
      }
      out.push(b);
      zeros = b === 0 ? zeros + 1 : 0;
    }
    return new Uint8Array(out);
  }
}

function buildH264Sps(width: number, height: number): Uint8Array {
  const w = new BitWriter();
  w.writeBits(66, 8); // Baseline profile_idc
  w.writeBits(0xc0, 8); // constraint flags
  w.writeBits(21, 8); // level 2.1
  w.writeUE(0); // seq_parameter_set_id
  w.writeUE(0); // log2_max_frame_num_minus4
  w.writeUE(2); // pic_order_cnt_type = 2
  w.writeUE(1); // max_num_ref_frames
  w.writeBits(0, 1); // gaps_in_frame_num_value_allowed_flag
  w.writeUE(width / 16 - 1);
  w.writeUE(height / 16 - 1);
  w.writeBits(1, 1); // frame_mbs_only_flag
  w.writeBits(0, 1); // direct_8x8_inference_flag
  w.writeBits(0, 1); // frame_cropping_flag
  w.writeBits(0, 1); // vui_parameters_present_flag
  return concatBytes([new Uint8Array([0x67]), w.finishRbsp()]);
}

function buildH264Pps(): Uint8Array {
  const w = new BitWriter();
  w.writeUE(0); // pps_id
  w.writeUE(0); // sps_id
  w.writeBits(0, 1); // entropy_coding_mode_flag (CAVLC)
  w.writeBits(0, 1); // bottom_field_pic_order_in_frame_present_flag
  w.writeUE(0); // num_slice_groups_minus1
  w.writeUE(0);
  w.writeUE(0);
  w.writeBits(0, 1); // weighted_pred_flag
  w.writeBits(0, 2); // weighted_bipred_idc
  w.writeSE(0); // pic_init_qp_minus26
  w.writeSE(0);
  w.writeSE(0);
  w.writeBits(0, 1); // deblocking_filter_control_present_flag
  w.writeBits(0, 1); // constrained_intra_pred_flag
  w.writeBits(0, 1); // redundant_pic_cnt_present_flag
  return concatBytes([new Uint8Array([0x68]), w.finishRbsp()]);
}

function buildH264IdrFrame(width: number, height: number): Uint8Array {
  const w = new BitWriter();
  w.writeUE(0); // first_mb_in_slice
  w.writeUE(7); // slice_type = 7 (I slice, all I)
  w.writeUE(0); // pic_parameter_set_id
  w.writeBits(0, 4); // frame_num (4 bits)
  w.writeUE(0); // idr_pic_id
  w.writeBits(0, 1); // no_output_of_prior_pics_flag
  w.writeBits(0, 1); // long_term_reference_flag
  w.writeSE(0); // slice_qp_delta

  const mbW = width / 16;
  const mbH = height / 16;
  for (let my = 0; my < mbH; my += 1) {
    for (let mx = 0; mx < mbW; mx += 1) {
      w.writeUE(25); // mb_type = I_PCM
      w.byteAlign();
      // Draw a crisp chassis rectangle + status indicator inside YUV 4:2:0 pixels.
      const inChassis = mx >= 4 && mx <= mbW - 5 && my >= 2 && my <= mbH - 3;
      const isLed = mx === mbW - 6 && my === 3;
      const yVal = isLed ? 190 : inChassis ? 236 : 42;
      const uVal = isLed ? 105 : 128;
      const vVal = isLed ? 85 : 128;
      for (let i = 0; i < 256; i += 1) w.writeBits(yVal, 8);
      for (let i = 0; i < 64; i += 1) w.writeBits(uVal, 8);
      for (let i = 0; i < 64; i += 1) w.writeBits(vVal, 8);
    }
  }
  const nalu = concatBytes([new Uint8Array([0x65]), w.finishRbsp()]);
  return concatBytes([be32(nalu.length), nalu]);
}

/** Builds a valid 320x208 2.0-second H.264/MP4 file (`ftyp` + `moov` + `mdat`). */
export function makeDemoMp4(): { bytes: Uint8Array; width: number; height: number; durationMs: number } {
  const width = 320;
  const height = 208;
  const durationMs = 2000;
  const timescale = 1000;

  const sps = buildH264Sps(width, height);
  const pps = buildH264Pps();
  const sample = buildH264IdrFrame(width, height);

  const avcc = box(
    "avcC",
    new Uint8Array([1, sps[1]!, sps[2]!, sps[3]!, 0xff, 0xe1]),
    new Uint8Array([(sps.length >>> 8) & 0xff, sps.length & 0xff]),
    sps,
    new Uint8Array([1, (pps.length >>> 8) & 0xff, pps.length & 0xff]),
    pps,
  );

  const avc1 = box(
    "avc1",
    new Uint8Array(6),
    new Uint8Array([0, 1]), // data_reference_index = 1
    new Uint8Array(16),
    new Uint8Array([(width >>> 8) & 0xff, width & 0xff, (height >>> 8) & 0xff, height & 0xff]),
    new Uint8Array([0x00, 0x48, 0x00, 0x00, 0x00, 0x48, 0x00, 0x00]), // 72 dpi
    new Uint8Array(4),
    new Uint8Array([0, 1]), // frame_count
    new Uint8Array(32), // compressorname
    new Uint8Array([0x00, 0x18, 0xff, 0xff]), // depth=24
    avcc,
  );

  const stsd = box("stsd", new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]), avc1);
  const stts = box("stts", new Uint8Array(4), be32(1), be32(1), be32(durationMs));
  const stsc = box("stsc", new Uint8Array(4), be32(1), be32(1), be32(1), be32(1));
  const stsz = box("stsz", new Uint8Array(4), be32(0), be32(1), be32(sample.length));
  const stss = box("stss", new Uint8Array(4), be32(1), be32(1));
  const stcoOffsetPlaceholder = new Uint8Array(12); // version+flags, count=1, offset=0 (patched below)
  stcoOffsetPlaceholder.set(be32(1), 4);
  const stco = box("stco", stcoOffsetPlaceholder);

  const stbl = box("stbl", stsd, stts, stsc, stsz, stss, stco);
  const vmhd = box("vmhd", new Uint8Array([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]));
  const urlBox = box("url ", new Uint8Array([0, 0, 0, 1]));
  const dref = box("dref", new Uint8Array(4), be32(1), urlBox);
  const dinf = box("dinf", dref);
  const minf = box("minf", vmhd, dinf, stbl);

  const mdhd = box(
    "mdhd",
    new Uint8Array(12), // v0 + times
    be32(timescale),
    be32(durationMs),
    new Uint8Array([0x55, 0xc4, 0, 0]),
  );
  const hdlr = box("hdlr", new Uint8Array(8), str4("vide"), new Uint8Array(12), new TextEncoder().encode("VideoHandler\0"));
  const mdia = box("mdia", mdhd, hdlr, minf);

  const tkhd = box(
    "tkhd",
    new Uint8Array([0, 0, 0, 7]), // enabled | in_movie | in_preview
    new Uint8Array(8), // creation/mod
    be32(1), // track id
    new Uint8Array(4),
    be32(durationMs),
    new Uint8Array(16), // reserved + layer + alt + vol + reserved
    be32(0x00010000), be32(0), be32(0),
    be32(0), be32(0x00010000), be32(0),
    be32(0), be32(0), be32(0x40000000),
    be32(width << 16),
    be32(height << 16),
  );
  const trak = box("trak", tkhd, mdia);

  const mvhd = box(
    "mvhd",
    new Uint8Array(12),
    be32(timescale),
    be32(durationMs),
    be32(0x00010000),
    new Uint8Array([0x01, 0x00]),
    new Uint8Array(10),
    be32(0x00010000), be32(0), be32(0),
    be32(0), be32(0x00010000), be32(0),
    be32(0), be32(0), be32(0x40000000),
    new Uint8Array(24),
    be32(2), // next_track_ID
  );
  const moov = box("moov", mvhd, trak);
  const ftyp = box("ftyp", str4("isom"), be32(0x200), str4("isom"), str4("iso2"), str4("avc1"), str4("mp41"));
  const mdat = box("mdat", sample);
  const full = concatBytes([ftyp, moov, mdat]);

  // Patch stco chunk offset (8 bytes past mdat box header)
  const mdatDataOffset = ftyp.length + moov.length + 8;
  for (let i = 0; i < full.length - 16; i += 1) {
    if (full[i] === 0x73 && full[i + 1] === 0x74 && full[i + 2] === 0x63 && full[i + 3] === 0x6f) {
      // stco box header found -> offset is at i + 12
      full.set(be32(mdatDataOffset), i + 12);
      break;
    }
  }

  return { bytes: full, width, height, durationMs };
}
