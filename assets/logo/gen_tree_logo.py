# -*- coding: utf-8 -*-
"""Generate the "Family Tree" module logo (home + tree concept).

Composition: red rounded base (consistent with host logo A), a big tree with
3 family-head dots inside the crown, and a small house beside the trunk.
Draws at 4x supersample then downsamples for anti-aliasing.
Outputs: assets/logo/family-tree-512.png (512) and assets/icons/family-tree.png (96).
"""
import os
from PIL import Image, ImageDraw

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(BASE))  # mini-family project root
SS = 4                    # supersample factor
CANVAS = 512 * SS

# palette (same family as host logo A)
ZHU = (196, 85, 47)       # #C4552F zhu red (base)
SUN = (255, 197, 61)      # #FFC53D warm yellow (door)
CREAM = (255, 244, 224)   # #FFF4E0 cream (house/tree trunk/family heads)
LEAF = (143, 190, 118)    # #8FBE76 crown main green
LEAF_D = (110, 158, 88)   # #6E9E58 crown side green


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
    # tree crown: main blob + two side blobs
    circle(d, 205, 190, 105, LEAF)
    circle(d, 112, 238, 60, LEAF_D)
    circle(d, 305, 228, 66, LEAF_D)
    # family heads inside the crown (dad, mom, kid) - cream dots
    circle(d, 180, 172, 24, CREAM)
    circle(d, 250, 172, 24, CREAM)
    circle(d, 215, 214, 17, CREAM)
    # trunk + branches
    round_line(d, (205, 280), (205, 418), 26, CREAM)
    round_line(d, (205, 330), (152, 300), 14, CREAM)
    round_line(d, (205, 352), (256, 320), 14, CREAM)
    # ground line
    round_line(d, (96, 424), (430, 424), 16, CREAM)
    # house: roof + body + door
    round_line(d, (326, 334), (382, 300), 18, CREAM)
    round_line(d, (382, 300), (438, 334), 18, CREAM)
    d.rounded_rectangle([340 * SS, 342 * SS, 424 * SS, 418 * SS], radius=12 * SS, fill=CREAM)
    d.rounded_rectangle([368 * SS, 374 * SS, 396 * SS, 418 * SS], radius=6 * SS, fill=SUN)
    return img


def main():
    big = draw_logo()
    img512 = big.resize((512, 512), Image.LANCZOS)
    img512.convert("RGB").save(os.path.join(BASE, "family-tree-512.png"), quality=92)
    print("saved family-tree-512.png (512x512)")
    icons = os.path.join(ROOT, "assets", "icons")
    os.makedirs(icons, exist_ok=True)
    img512.resize((96, 96), Image.LANCZOS).convert("RGBA").save(
        os.path.join(icons, "family-tree.png"))
    print("saved assets/icons/family-tree.png (96x96)")


if __name__ == "__main__":
    main()
