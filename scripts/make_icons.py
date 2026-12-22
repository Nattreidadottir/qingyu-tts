#!/usr/bin/env python3
"""Generate app / tray icons for QingYu TTS (no external assets required)."""
import os
import shutil
import subprocess
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
os.makedirs(ASSETS, exist_ok=True)


def gradient_square(size, c1=(104, 132, 255), c2=(147, 102, 255), radius_ratio=0.225):
    grad = Image.new("RGB", (size, size))
    px = grad.load()
    denom = 2 * (size - 1)
    for y in range(size):
        for x in range(size):
            t = (x + y) / denom
            px[x, y] = (
                int(c1[0] + (c2[0] - c1[0]) * t),
                int(c1[1] + (c2[1] - c1[1]) * t),
                int(c1[2] + (c2[2] - c1[2]) * t),
            )
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, size - 1, size - 1], radius=int(size * radius_ratio), fill=255
    )
    img.paste(grad, (0, 0), mask)
    return img


def draw_bars(img, bars, color=(255, 255, 255, 255)):
    size = img.size[0]
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    total = sum(w for w, _ in bars) + (len(bars) - 1) * 0  # positions computed by caller
    x = (size - total) / 2
    cy = size / 2
    for w, h in bars:
        top = cy - h / 2
        d.rounded_rectangle([x, top, x + w, top + h], radius=min(w, h) / 2, fill=color)
        x += w + bars[0][0] * 0.58
    img.alpha_composite(layer)


def make_master(size=1024):
    img = gradient_square(size, radius_ratio=0.23)
    # soft top highlight
    hl = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(hl)
    d.ellipse([-size * 0.25, -size * 0.72, size * 1.25, size * 0.42], fill=(255, 255, 255, 26))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * 0.23), fill=255)
    clipped = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    clipped.paste(hl, (0, 0), mask)
    img.alpha_composite(clipped)

    unit = size / 1024.0
    bar_w = 76 * unit
    gap = 46 * unit
    heights = [232, 402, 610, 402, 232]
    # place bars manually
    total = bar_w * 5 + gap * 4
    x = (size - total) / 2
    cy = size / 2 + 6 * unit
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for h in heights:
        hh = h * unit
        top = cy - hh / 2
        d.rounded_rectangle([x, top, x + bar_w, top + hh], radius=bar_w / 2, fill=(255, 255, 255, 255))
        x += bar_w + gap
    img.alpha_composite(layer)
    # tiny accent dot after bars
    return img


def make_tray_template():
    """Monochrome template image (alpha only) for the macOS menu bar."""
    size = 44
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    widths = [4, 4, 4, 4, 4]
    gap = 3.6
    heights = [10, 18, 30, 18, 10]
    total = sum(widths) + gap * (len(widths) - 1)
    x = (size - total) / 2
    cy = size / 2
    for w, h in zip(widths, heights):
        d.rounded_rectangle([x, cy - h / 2, x + w, cy + h / 2], radius=w / 2, fill=(0, 0, 0, 255))
        x += w + gap
    img.save(os.path.join(ASSETS, "trayTemplate@2x.png"))
    img.resize((22, 22), Image.LANCZOS).save(os.path.join(ASSETS, "trayTemplate.png"))


def main():
    master = make_master(1024)
    master.resize((512, 512), Image.LANCZOS).save(os.path.join(ASSETS, "icon.png"))
    master.resize((256, 256), Image.LANCZOS).save(os.path.join(ASSETS, "icon-256.png"))
    master.save(os.path.join(ASSETS, "icon.ico"), sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256)])

    # Windows / generic tray icon
    master.resize((32, 32), Image.LANCZOS).save(os.path.join(ASSETS, "tray.png"))
    master.resize((64, 64), Image.LANCZOS).save(os.path.join(ASSETS, "tray@2x.png"))

    # macOS .icns via iconutil
    iconset = os.path.join(ASSETS, "AppIcon.iconset")
    if os.path.isdir(iconset):
        shutil.rmtree(iconset)
    os.makedirs(iconset)
    specs = [
        ("icon_16x16.png", 16),
        ("icon_16x16@2x.png", 32),
        ("icon_32x32.png", 32),
        ("icon_32x32@2x.png", 64),
        ("icon_128x128.png", 128),
        ("icon_128x128@2x.png", 256),
        ("icon_256x256.png", 256),
        ("icon_256x256@2x.png", 512),
        ("icon_512x512.png", 512),
        ("icon_512x512@2x.png", 1024),
    ]
    for name, sz in specs:
        master.resize((sz, sz), Image.LANCZOS).save(os.path.join(iconset, name))
    if shutil.which("iconutil"):
        subprocess.run(
            ["iconutil", "-c", "icns", iconset, "-o", os.path.join(ASSETS, "icon.icns")],
            check=True,
        )
        shutil.rmtree(iconset)
        print("generated icon.icns")
    make_tray_template()
    for f in ["icon.png", "icon.ico", "tray.png", "trayTemplate.png", "trayTemplate@2x.png"]:
        p = os.path.join(ASSETS, f)
        print(f, os.path.getsize(p), "bytes")


if __name__ == "__main__":
    main()
