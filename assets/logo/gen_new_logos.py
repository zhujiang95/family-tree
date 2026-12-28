# -*- coding: utf-8 -*-
"""Generate module icons for the six new modules (v1.3.0).

Same design family as gen_memo_logo.py: rounded square base + simple cream
shapes, drawn at 4x supersample then downsampled for anti-aliasing.
Outputs: assets/logo/<mod>-512.png and assets/icons/<mod>.png (96).

Modules: family-recipe, weather-pro,
         family-finance, growth-tracker, travel-plan
"""
import os
from PIL import Image, ImageDraw

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(BASE))  # mini-family project root
SS = 4
CANVAS = 512 * SS

# shared palette
SUN = (255, 197, 61)       # #FFC53D warm yellow
CREAM = (255, 244, 224)    # #FFF4E0 cream
ORANGE = (196, 85, 47)     # host zhu red
KID = (232, 137, 106)      # #E8896A kid warm


def circle(d, cx, cy, r, fill):
    d.ellipse([(cx - r) * SS, (cy - r) * SS, (cx + r) * SS, (cy + r) * SS], fill=fill)


def round_line(d, p1, p2, width, fill):
    """Line with round caps at 1x coordinate scale."""
    d.line([p1[0] * SS, p1[1] * SS, p2[0] * SS, p2[1] * SS], fill=fill, width=width * SS)
    r = width / 2.0
    circle(d, p1[0], p1[1], r, fill)
    circle(d, p2[0], p2[1], r, fill)


def base(color):
    img = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([16 * SS, 16 * SS, 496 * SS, 496 * SS], radius=112 * SS, fill=color)
    return img, d


def draw_recipe():
    # cooking pot + steam, orange base
    img, d = base((214, 116, 57))  # warm carrot
    # steam: two wavy-ish short lines
    round_line(d, (200, 96), (200, 150), 20, SUN)
    round_line(d, (280, 80), (280, 134), 20, SUN)
    round_line(d, (240, 120), (240, 168), 20, SUN)
    # pot body (rounded, wide)
    d.rounded_rectangle([110 * SS, 240 * SS, 402 * SS, 400 * SS], radius=44 * SS, fill=CREAM)
    # pot rim
    d.rounded_rectangle([88 * SS, 196 * SS, 424 * SS, 262 * SS], radius=24 * SS, fill=CREAM)
    # handles
    round_line(d, (76, 226), (44, 226), 22, CREAM)
    round_line(d, (436, 226), (468, 226), 22, CREAM)
    # soup surface hint
    round_line(d, (150, 320), (240, 320), 18, SUN)
    return img


def draw_weather():
    # sun behind cloud, sky blue base
    img, d = base((88, 152, 195))  # soft steel blue
    circle(d, 200, 190, 82, SUN)
    # sun rays
    round_line(d, (200, 74), (200, 100), 18, SUN)
    round_line(d, (110, 130), (132, 148), 18, SUN)
    round_line(d, (290, 130), (268, 148), 18, SUN)
    # cloud: three puffs + bar
    circle(d, 210, 300, 62, CREAM)
    circle(d, 290, 280, 76, CREAM)
    circle(d, 360, 320, 58, CREAM)
    d.rounded_rectangle([150 * SS, 300 * SS, 400 * SS, 390 * SS], radius=44 * SS, fill=CREAM)
    # rain dots
    circle(d, 220, 428, 16, SUN)
    circle(d, 290, 428, 16, SUN)
    circle(d, 356, 428, 16, SUN)
    return img


def draw_finance():
    # coins stack + rising arrow, green base
    img, d = base((88, 140, 90))  # fresh green
    # coin stack: three ellipses
    for cy in (366, 330, 294):
        d.ellipse([150 * SS, (cy - 34) * SS, 362 * SS, (cy + 34) * SS], fill=SUN)
        d.ellipse([150 * SS, (cy - 34) * SS, 362 * SS, (cy - 8) * SS], fill=(255, 220, 120))
    # rising arrow: zigzag up to the right
    round_line(d, (140, 200), (216, 240), 24, CREAM)
    round_line(d, (216, 240), (292, 170), 24, CREAM)
    round_line(d, (292, 170), (372, 204), 24, CREAM)
    round_line(d, (372, 204), (396, 128), 24, CREAM)
    # arrow head
    d.polygon([(368 * SS, 108 * SS), (420 * SS, 118 * SS), (382 * SS, 160 * SS)], fill=CREAM)
    return img


def draw_growth():
    # height ruler + growing sprout/line, teal green base
    img, d = base((96, 148, 120))  # sage green
    # ruler on the left
    d.rounded_rectangle([96 * SS, 108 * SS, 168 * SS, 420 * SS], radius=24 * SS, fill=CREAM)
    for i, y in enumerate((160, 210, 260, 310, 360)):
        w = 28 if i % 2 == 0 else 18
        round_line(d, (128, y), (128 + w, y), 12, (96, 148, 120))
    # growth line: kid head rising steps
    circle(d, 236, 360, 34, KID)
    circle(d, 316, 288, 34, KID)
    circle(d, 388, 216, 34, KID)
    round_line(d, (256, 344), (300, 302), 14, SUN)
    round_line(d, (336, 274), (372, 232), 14, SUN)
    return img


def draw_travel():
    # suitcase + sun, sky teal base
    img, d = base((80, 148, 158))  # teal blue
    circle(d, 390, 130, 52, SUN)
    # suitcase body
    d.rounded_rectangle([108 * SS, 190 * SS, 360 * SS, 420 * SS], radius=40 * SS, fill=CREAM)
    # handle
    d.rounded_rectangle([192 * SS, 130 * SS, 276 * SS, 200 * SS], radius=26 * SS,
                        outline=CREAM, width=20 * SS)
    # stripes
    d.rounded_rectangle([158 * SS, 190 * SS, 188 * SS, 420 * SS], radius=0, fill=SUN)
    d.rounded_rectangle([280 * SS, 190 * SS, 310 * SS, 420 * SS], radius=0, fill=SUN)
    # wheels
    circle(d, 140, 432, 24, (60, 62, 58))
    circle(d, 328, 432, 24, (60, 62, 58))
    return img


def main():
    mods = [
        ("family-recipe", draw_recipe),
        ("weather-pro", draw_weather),
        ("family-finance", draw_finance),
        ("growth-tracker", draw_growth),
        ("travel-plan", draw_travel),
    ]
    icons = os.path.join(ROOT, "assets", "icons")
    os.makedirs(icons, exist_ok=True)
    for name, fn in mods:
        big = fn()
        img512 = big.resize((512, 512), Image.LANCZOS)
        img512.convert("RGB").save(os.path.join(BASE, name + "-512.png"), quality=92)
        img512.resize((96, 96), Image.LANCZOS).convert("RGBA").save(
            os.path.join(icons, name + ".png"))
        print("saved %s (512 + icons 96)" % name)


if __name__ == "__main__":
    main()
