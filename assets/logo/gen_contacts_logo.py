# -*- coding: utf-8 -*-
"""Generate the "Contacts" module logo (business card + two person silhouettes + add badge).

Composition: warm amber-brown rounded base (consistent with belonging-mgr family),
a cream business card, two overlapping person silhouettes (deep-brown front,
muted-tan back), a short card title line, and a cream/coral "add contact" badge
at the top-right.
Draws at 4x supersample then downsamples for anti-aliasing.
Outputs: assets/logo/contacts-512.png (512) and assets/icons/contacts.png (96).
"""
import os
from PIL import Image, ImageDraw

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(BASE))  # mini-family project root
SS = 4                    # supersample factor
CANVAS = 512 * SS

# palette (warm amber-brown family, matching belonging-mgr)
AMBER = (198, 138, 61)    # #C68A3D base
BROWN_DEEP = (146, 95, 38)  # #925F26 front person / title line
CREAM = (252, 246, 231)   # #FCF6E7 business card
CORAL = (214, 92, 92)     # #D65C5C add badge
LINE_G = (222, 195, 152)  # #DEC398 back person / muted lines


def circle(d, cx, cy, r, fill):
    d.ellipse([(cx - r) * SS, (cy - r) * SS, (cx + r) * SS, (cy + r) * SS], fill=fill)


def round_line(d, p1, p2, width, fill):
    """Line with round caps at 1x coordinate scale."""
    d.line([p1[0] * SS, p1[1] * SS, p2[0] * SS, p2[1] * SS], fill=fill, width=width * SS)
    r = width / 2.0
    circle(d, p1[0], p1[1], r, fill)
    circle(d, p2[0], p2[1], r, fill)


def person(d, cx, cy, s, fill):
    """Head circle + rounded shoulder pill at 1x scale (s = shoulder half-width)."""
    circle(d, cx, cy - s * 1.05, s * 0.62, fill)
    d.rounded_rectangle(
        [(cx - s) * SS, cy * SS, (cx + s) * SS, (cy + s * 1.05) * SS],
        radius=int(s * 0.85) * SS, fill=fill)


def draw_logo():
    img = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # rounded square base
    d.rounded_rectangle([16 * SS, 16 * SS, 496 * SS, 496 * SS], radius=112 * SS, fill=AMBER)
    # business card
    d.rounded_rectangle([104 * SS, 156 * SS, 408 * SS, 432 * SS], radius=36 * SS, fill=CREAM)
    # card title line (muted)
    round_line(d, (140, 200), (288, 200), 14, LINE_G)
    # back person (muted, offset right)
    person(d, 322, 306, 52, LINE_G)
    # front person (deep brown, overlapping)
    person(d, 240, 318, 60, BROWN_DEEP)
    # add-contact badge at top-right
    circle(d, 400, 108, 56, CREAM)
    circle(d, 400, 108, 40, CORAL)
    round_line(d, (382, 108), (418, 108), 14, CREAM)
    round_line(d, (400, 90), (400, 126), 14, CREAM)
    return img


def main():
    big = draw_logo()
    img512 = big.resize((512, 512), Image.LANCZOS)
    img512.convert("RGB").save(os.path.join(BASE, "contacts-512.png"), quality=92)
    print("saved contacts-512.png (512x512)")
    icons = os.path.join(ROOT, "assets", "icons")
    os.makedirs(icons, exist_ok=True)
    img512.resize((96, 96), Image.LANCZOS).convert("RGBA").save(
        os.path.join(icons, "contacts.png"))
    print("saved assets/icons/contacts.png (96x96)")


if __name__ == "__main__":
    main()
