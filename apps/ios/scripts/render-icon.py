#!/usr/bin/env python3
"""Ownership: Renders the v4 app icon and splash marks from their committed SVGs (apps/ios/assets/*.svg).

Run from the repo root:  python3 apps/ios/scripts/render-icon.py
Needs Google Chrome (headless, for SVG rendering) and Pillow. No network.
- public/icon-192.png, icon-512.png, apple-touch-icon.png (180): the hosted web app's icons, resized from icon.png.
- icon.png: 1024 x 1024, RGB with no alpha channel (App Store requirement).
- splash-icon.png / splash-icon-dark.png: 400 x 400 with a transparent ground (expo-splash-screen).
"""
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
ASSETS = Path(__file__).resolve().parent.parent / "assets"
PUBLIC = Path(__file__).resolve().parent.parent / "public"
WEB_ICONS = [("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)]  # hosted web app (public/)
JOBS = [("icon", 1024, False), ("splash-icon", 400, True), ("splash-icon-dark", 400, True)]


def render(name: str, size: int, transparent: bool, tmp: Path) -> Path:
    svg = (ASSETS / f"{name}.svg").read_text()
    page = tmp / f"{name}.html"
    page.write_text(f"<!doctype html><html><head><style>html,body{{margin:0;background:transparent}}svg{{display:block}}</style></head><body>{svg}</body></html>")
    out = tmp / f"{name}.png"
    args = [CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
            f"--window-size={size},{size}", f"--user-data-dir={tmp / 'prof'}", f"--screenshot={out}"]
    if transparent:
        args.append("--default-background-color=00000000")
    subprocess.run(args + [page.as_uri()], check=True, capture_output=True)
    return out


def main() -> None:
    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d)
        for name, size, transparent in JOBS:
            img = Image.open(render(name, size, transparent, tmp)).crop((0, 0, size, size))
            img = img.convert("RGBA") if transparent else img.convert("RGB")
            img.save(ASSETS / f"{name}.png", optimize=True)
            print(f"wrote {name}.png {img.size} {img.mode}")
            if name == "icon":
                PUBLIC.mkdir(exist_ok=True)
                for fname, px in WEB_ICONS:
                    img.resize((px, px), Image.LANCZOS).save(PUBLIC / fname, optimize=True)
                    print(f"wrote public/{fname} {px}x{px}")


if __name__ == "__main__":
    main()
