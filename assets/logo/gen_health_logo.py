# -*- coding: utf-8 -*-
"""Generate the "Health Center" module logo (report card + heartbeat + stethoscope ring).

Composition: warm amber-brown rounded base (consistent with belonging-mgr family),
a cream report card, an amber heartbeat line, a small red dot marking an abnormal
point, and a deep-brown stethoscope ring at the top-right.
Draws at 4x supersample then downsamples for anti-aliasing.
Outputs: assets/logo/health-center-512.png (512) and assets/icons/health-center.png (96).
"""
import os
from PIL import Image, ImageDraw

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(BASE))  # mini-family project root
SS = 4                    # supersample factor
CANVAS = 512 * SS

# palette (warm amber-brown family, matching belonging-mgr)
AMBER = (198, 138, 61)    # #C68A3D base
BROWN_DEEP = (146, 95, 38)  # #925F26 heartbeat / ring
CREAM = (252, 246, 231)   # #FCF6E7 report card
RED_SOFT = (214, 92, 92)  # #D65C5C abnormal dot
LINE_G = (222, 195, 152)  # #DEC398 muted text lines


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
    d.rounded_rectangle([16 * SS, 16 * SS, 496 * SS, 496 * SS], radius=112 * SS, fill=AMBER)
    # report card
    d.rounded_rectangle([104 * SS, 128 * SS, 408 * SS, 424 * SS], radius=36 * SS, fill=CREAM)
    # muted text lines (report fields)
    round_line(d, (148, 168), (300, 168), 14, LINE_G)
    round_line(d, (148, 214), (360, 214), 14, LINE_G)
    # heartbeat polyline across the card
    hb = [(144, 292), (196, 292), (220, 244), (252, 336), (278, 268), (300, 292), (368, 292)]
    for i in range(len(hb) - 1):
        round_line(d, hb[i], hb[i + 1], 20, BROWN_DEEP)
    # abnormal point on the spike
    circle(d, 252, 336, 18, RED_SOFT)
    # stethoscope ring at top-right
    circle(d, 386, 108, 52, CREAM)
    circle(d, 386, 108, 34, AMBER)
    circle(d, 386, 108, 34, BROWN_DEEP)
    return img


def main():
    big = draw_logo()
    img512 = big.resize((512, 512), Image.LANCZOS)
    img512.convert("RGB").save(os.path.join(BASE, "health-center-512.png"), quality=92)
    print("saved health-center-512.png (512x512)")
    icons = os.path.join(ROOT, "assets", "icons")
    os.makedirs(icons, exist_ok=True)
    img512.resize((96, 96), Image.LANCZOS).convert("RGBA").save(
        os.path.join(icons, "health-center.png"))
    print("saved assets/icons/health-center.png (96x96)")


if __name__ == "__main__":
    main()
