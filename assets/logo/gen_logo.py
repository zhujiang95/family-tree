# -*- coding: utf-8 -*-
"""Generate all PNG/JPG icon sizes from the "Sunshine Home" logo (concept A).

Draws at 4x supersample then downsamples for anti-aliasing.
Outputs into assets/logo/ and syncs icons into time-calendar / family-tree.
"""
import os
from PIL import Image, ImageDraw

BASE = os.path.dirname(os.path.abspath(__file__))
WS = os.path.dirname(os.path.dirname(os.path.dirname(BASE)))  # workspace root
SS = 4                    # supersample factor
CANVAS = 512 * SS

# palette
ZHU = (196, 85, 47)       # #C4552F zhu red
SUN = (255, 197, 61)      # #FFC53D warm yellow
CREAM = (255, 244, 224)   # #FFF4E0 cream
KID = (232, 137, 106)     # #E8896A kid warm


def circle(d, cx, cy, r, fill):
    d.ellipse([(cx - r) * SS, (cy - r) * SS, (cx + r) * SS, (cy + r) * SS], fill=fill)


def round_line(d, p1, p2, width, fill):
    """Line with round caps at 1x coordinate scale."""
    d.line([p1[0] * SS, p1[1] * SS, p2[0] * SS, p2[1] * SS], fill=fill, width=width * SS)
    r = width / 2.0
    circle(d, p1[0], p1[1], r, fill)
    circle(d, p2[0], p2[1], r, fill)


def draw_logo():
    img = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # rounded square base
    d.rounded_rectangle([16 * SS, 16 * SS, 496 * SS, 496 * SS], radius=112 * SS, fill=ZHU)
    # sun
    circle(d, 256, 150, 74, SUN)
    # sun rays
    round_line(d, (256, 44), (256, 66), 18, SUN)
    round_line(d, (180, 70), (195, 88), 18, SUN)
    round_line(d, (332, 70), (317, 88), 18, SUN)
    # roof (round joints + caps)
    round_line(d, (116, 268), (256, 176), 30, CREAM)
    round_line(d, (256, 176), (396, 268), 30, CREAM)
    # house body
    d.rounded_rectangle([150 * SS, 288 * SS, 362 * SS, 420 * SS], radius=24 * SS, fill=CREAM)
    # family heads: dad, mom, kid
    circle(d, 205, 352, 26, ZHU)
    circle(d, 307, 352, 26, ZHU)
    circle(d, 256, 384, 18, KID)
    return img


def save(img512, size, name):
    out = img512.resize((size, size), Image.LANCZOS).convert("RGBA")
    out.save(os.path.join(BASE, name))
    print("saved %s (%dx%d)" % (name, size, size))


def main():
    big = draw_logo()
    img512 = big.resize((512, 512), Image.LANCZOS)
    img512.convert("RGB").save(os.path.join(BASE, "logo-512.png"))
    print("saved logo-512.png (512x512)")

    # android launcher densities
    for size, dpi in [(48, "mdpi"), (72, "hdpi"), (96, "xhdpi"), (144, "xxhdpi"), (192, "xxxhdpi")]:
        save(img512, size, "ic_launcher_%s.png" % dpi)

    # fpk / web icons
    save(img512, 256, "icon-256.png")
    save(img512, 64, "icon-64.png")

    # jpg source consumed by build-fpk.ps1 (New-Icon reads android/icon-src.jpg)
    big.resize((512, 512), Image.LANCZOS).convert("RGB").save(
        os.path.join(BASE, "icon-src.jpg"), quality=92)
    print("saved icon-src.jpg (512x512)")

    # sync into the two existing module projects
    targets = [
        os.path.join(WS, "time-calendar", "android"),
        os.path.join(WS, "family-tree", "android"),
    ]
    for t in targets:
        if not os.path.isdir(t):
            print("SKIP missing dir: %s" % t)
            continue
        img512.convert("RGB").save(os.path.join(t, "icon-src.jpg"), quality=92)
        for size, dpi in [(48, "mdpi"), (72, "hdpi"), (96, "xhdpi"), (144, "xxhdpi"), (192, "xxxhdpi")]:
            mdir = os.path.join(t, "res", "mipmap-" + dpi)
            if os.path.isdir(mdir):
                img512.resize((size, size), Image.LANCZOS).convert("RGBA").save(
                    os.path.join(mdir, "ic_launcher.png"))
        print("synced -> %s" % t)


if __name__ == "__main__":
    main()
