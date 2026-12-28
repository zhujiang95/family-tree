# -*- coding: utf-8 -*-
"""Generate the "Memo Todo" module logo (clipboard checklist + sticky note).

Composition: pine-green rounded base (consistent with host logo family), a big
cream clipboard card with a sun-yellow clip, three muted todo lines and a bold
deep-green check, plus a sun-yellow sticky note at the top-right corner.
Draws at 4x supersample then downsamples for anti-aliasing.
Outputs: assets/logo/memo-todo-512.png (512) and assets/icons/memo-todo.png (96).
"""
import os
from PIL import Image, ImageDraw

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(BASE))  # mini-family project root
SS = 4                    # supersample factor
CANVAS = 512 * SS

# palette (same family as host logo A, pine-green variant)
PINE = (62, 129, 96)      # #3E8160 pine green (base / check)
PINE_DEEP = (46, 100, 73) # #2E6449 deep green (check mark)
SUN = (255, 197, 61)      # #FFC53D warm yellow (clip / sticky note)
CREAM = (243, 248, 234)   # #F3F8EA cream (clipboard card)
LINE_G = (168, 200, 176)  # #A8C8B0 muted green (todo lines)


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
    d.rounded_rectangle([16 * SS, 16 * SS, 496 * SS, 496 * SS], radius=112 * SS, fill=PINE)
    # sticky note (top-right, drawn first so clipboard overlaps it)
    d.rounded_rectangle([344 * SS, 60 * SS, 466 * SS, 182 * SS], radius=30 * SS, fill=SUN)
    # clipboard card
    d.rounded_rectangle([128 * SS, 118 * SS, 384 * SS, 424 * SS], radius=36 * SS, fill=CREAM)
    # clip on top
    d.rounded_rectangle([216 * SS, 88 * SS, 296 * SS, 142 * SS], radius=18 * SS, fill=SUN)
    # todo lines (third one shorter = still to write)
    round_line(d, (166, 196), (346, 196), 15, LINE_G)
    round_line(d, (166, 250), (346, 250), 15, LINE_G)
    round_line(d, (166, 304), (286, 304), 15, LINE_G)
    # bold check at the bottom of the card
    round_line(d, (168, 352), (216, 398), 24, PINE_DEEP)
    round_line(d, (216, 398), (330, 308), 24, PINE_DEEP)
    return img


def main():
    big = draw_logo()
    img512 = big.resize((512, 512), Image.LANCZOS)
    img512.convert("RGB").save(os.path.join(BASE, "memo-todo-512.png"), quality=92)
    print("saved memo-todo-512.png (512x512)")
    icons = os.path.join(ROOT, "assets", "icons")
    os.makedirs(icons, exist_ok=True)
    img512.resize((96, 96), Image.LANCZOS).convert("RGBA").save(
        os.path.join(icons, "memo-todo.png"))
    print("saved assets/icons/memo-todo.png (96x96)")


if __name__ == "__main__":
    main()
