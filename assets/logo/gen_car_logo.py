# -*- coding: utf-8 -*-
"""Generate the "Car Care" module logo (side-view car on red base).

Composition: red rounded base (consistent with host logo A), cream side-view
car with sun-yellow windows, wheel arches and cream wheels with red hubs,
a warm headlight and a cream road line.
Draws at 4x supersample then downsamples for anti-aliasing.
Outputs: assets/logo/car-care-512.png (512) and assets/icons/car-care.png (96).
"""
import os
from PIL import Image, ImageDraw

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(BASE))  # mini-family project root
SS = 4                    # supersample factor
CANVAS = 512 * SS

# palette (same family as host logo A)
ZHU = (196, 85, 47)       # #C4552F zhu red (base / wheel arches)
SUN = (255, 197, 61)      # #FFC53D warm yellow (windows / headlight)
CREAM = (255, 244, 224)   # #FFF4E0 cream (car body / wheels / road)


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
    # road line
    round_line(d, (88, 420), (440, 420), 16, CREAM)
    # car body: lower slab + cabin
    d.rounded_rectangle([84 * SS, 236 * SS, 444 * SS, 336 * SS], radius=44 * SS, fill=CREAM)
    d.rounded_rectangle([140 * SS, 164 * SS, 356 * SS, 276 * SS], radius=36 * SS, fill=CREAM)
    # windows (sun yellow) split by a body-color pillar
    d.rounded_rectangle([166 * SS, 192 * SS, 242 * SS, 252 * SS], radius=14 * SS, fill=SUN)
    d.rounded_rectangle([262 * SS, 192 * SS, 332 * SS, 252 * SS], radius=14 * SS, fill=SUN)
    # wheel arches (base color) then wheels
    circle(d, 168, 344, 62, ZHU)
    circle(d, 368, 344, 62, ZHU)
    circle(d, 168, 344, 46, CREAM)
    circle(d, 368, 344, 46, CREAM)
    circle(d, 168, 344, 20, ZHU)
    circle(d, 368, 344, 20, ZHU)
    # headlight
    circle(d, 424, 262, 15, SUN)
    return img


def main():
    big = draw_logo()
    img512 = big.resize((512, 512), Image.LANCZOS)
    img512.convert("RGB").save(os.path.join(BASE, "car-care-512.png"), quality=92)
    print("saved car-care-512.png (512x512)")
    icons = os.path.join(ROOT, "assets", "icons")
    os.makedirs(icons, exist_ok=True)
    img512.resize((96, 96), Image.LANCZOS).convert("RGBA").save(
        os.path.join(icons, "car-care.png"))
    print("saved assets/icons/car-care.png (96x96)")


if __name__ == "__main__":
    main()
