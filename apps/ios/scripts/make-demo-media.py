#!/usr/bin/env python3
"""
Ownership: Builds the demo room's binary fixtures in apps/ios/assets/demo/ from nothing (no downloads):
a PNG bar chart drawn pixel by pixel, a two-page PDF written by hand, and (with the local ffmpeg) a short MP3 chime
and a 4-second MP4. Run from anywhere:  python3 apps/ios/scripts/make-demo-media.py
Prints the preview metadata the demo fixtures hard-code (size, duration, width/height, pages).
"""
import os
import struct
import subprocess
import zlib

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "demo")
os.makedirs(OUT, exist_ok=True)


def png(path, w, h, pixel):
    raw = bytearray()
    for y in range(h):
        raw.append(0)
        for x in range(w):
            raw.extend(pixel(x, y))

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
    data += chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(data)


# Nightly backup sizes, one bar per night; the last bar is the outlier the agents talk about.
BARS = [42, 13, 9, 11, 14, 10, 12, 38, 11, 9, 13, 64]
W, H = 800, 480
PAD_L, PAD_R, PAD_T, PAD_B = 56, 40, 48, 56
GROUND = (243, 245, 246)
GRID = (222, 226, 229)
INK = (52, 64, 74)
HUE = (46, 111, 162)


def chart(x, y):
    plot_w = W - PAD_L - PAD_R
    plot_h = H - PAD_T - PAD_B
    if PAD_T <= y < H - PAD_B and PAD_L <= x < W - PAD_R:
        slot = plot_w / len(BARS)
        i = int((x - PAD_L) // slot)
        within = (x - PAD_L) - i * slot
        top = H - PAD_B - plot_h * BARS[i] / 70
        if 10 <= within < slot - 10 and y >= top:
            return INK if i == len(BARS) - 1 else HUE
        if (H - PAD_B - y) % (plot_h // 7) == 0:
            return GRID
    if y == H - PAD_B and PAD_L <= x < W - PAD_R:
        return INK
    return GROUND


png(os.path.join(OUT, "backup-sizes.png"), W, H, chart)


def pdf(path, pages):
    objs = []

    def add(body):
        objs.append(body)
        return len(objs)

    font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    bold = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
    pages_id = len(objs) + 1 + 2 * len(pages)
    kids = []
    for lines in pages:
        ops = ["BT", "/F2 20 Tf", "56 760 Td", f"({lines[0]}) Tj", "/F1 11.5 Tf", "0 -34 Td", "16 TL"]
        for line in lines[1:]:
            ops.append(f"({line}) Tj T*")
        ops.append("ET")
        stream = "\n".join(ops).encode("latin-1")
        content = add(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
        page = add(
            b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> /Contents %d 0 R >>"
            % (pages_id, font, bold, content)
        )
        kids.append(page)
    assert add(b"<< /Type /Pages /Kids [%s] /Count %d >>" % (b" ".join(b"%d 0 R" % k for k in kids), len(kids))) == pages_id
    catalog = add(b"<< /Type /Catalog /Pages %d 0 R >>" % pages_id)
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objs, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % i + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for o in offsets:
        out += b"%010d 00000 n \n" % o
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, catalog, xref)
    with open(path, "wb") as f:
        f.write(out)


pdf(
    os.path.join(OUT, "restore-runbook.pdf"),
    [
        [
            "Restore runbook",
            "When the NAS is fine but a file is gone:",
            "",
            "1. Find the snapshot:  restic snapshots --tag nightly",
            "2. Mount it read-only:  restic mount /Volumes/restore",
            "3. Copy the file back by hand. Never restore over the live folder.",
            "",
            "When the NAS is gone:",
            "",
            "4. Pull the offsite copy to a spare disk.",
            "5. Point restic at it and run step 1 again.",
            "6. Check three files you know by heart before trusting the rest.",
            "",
            "Time it. The last drill took 41 minutes end to end.",
        ],
        [
            "Checks after a restore",
            "Open the three newest notes and the oldest archive.",
            "Compare file counts with the last nightly run.",
            "Write the time it took at the top of this page.",
        ],
    ],
)

ffmpeg = "/opt/homebrew/bin/ffmpeg"
if os.path.exists(ffmpeg):
    # A soft four-note chime, mono 64 kbps, about 6 s: small, but long enough to scrub.
    notes = "+".join(
        f"0.32*sin(2*PI*{f}*t)*exp(-2.2*(t-{s}))*gte(t\\,{s})" for f, s in [(523.25, 0), (659.25, 0.9), (783.99, 1.8), (1046.5, 2.7)]
    )
    subprocess.run(
        [ffmpeg, "-y", "-loglevel", "error", "-f", "lavfi", "-i", f"aevalsrc='{notes}':s=44100:d=6.2", "-ac", "1", "-b:a", "64k", os.path.join(OUT, "nightly-chime.mp3")],
        check=True,
    )
    # 4 s of a slow gradient with a quiet tone; H.264 + AAC, faststart so the poster frame loads from the head.
    subprocess.run(
        [
            ffmpeg, "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", "gradients=s=640x360:d=4:r=24:c0=0x2e6fa2:c1=0xf3f5f6:c2=0x34404a:speed=0.02",
            "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=44100:duration=4",
            "-af", "volume=0.15",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "30", "-preset", "slow",
            "-c:a", "aac", "-b:a", "48k", "-movflags", "+faststart", "-shortest",
            os.path.join(OUT, "restore-drill.mp4"),
        ],
        check=True,
    )

for name in sorted(os.listdir(OUT)):
    print(name, os.path.getsize(os.path.join(OUT, name)))
