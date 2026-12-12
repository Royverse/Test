#!/usr/bin/env python3
"""Compare ROY's look-dev render with his portrait, pixel for pixel.

  blender -b --factory-startup -P tools/blender/build_roy.py -- --stage head --preview /tmp/roy.png [--quick]
  python3 tools/likeness.py /tmp/roy.png <portrait.jpg> /tmp/roy_compare.png

The front render is orthographic and framed on the same pixels as the portrait (build_roy.PORTRAIT_BOX), so the sheet
shows: render | portrait | the two overlaid | three-quarter | profile, and prints the colour of the same regions in both.
Needs Pillow. The portrait itself stays out of the repo.
"""
import sys
from PIL import Image, ImageChops

BOX = (300, 40, 725, 540)
BACKDROP = (0xF4, 0xF4, 0xF6)
REGIONS = {  # portrait pixel boxes: where to compare colours
    "forehead": (500, 180, 525, 200), "cheek (lit)": (600, 345, 615, 365), "cheek (shade)": (410, 345, 430, 365),
    "nose tip": (505, 318, 520, 326), "upper lip": (500, 366, 525, 372), "lower lip": (500, 385, 525, 395),
    "chin": (500, 430, 525, 445), "hair": (500, 100, 525, 120), "iris": (447, 280, 453, 284),
}


def flat(im):
    bg = Image.new("RGBA", im.size, BACKDROP + (255,))
    return Image.alpha_composite(bg, im.convert("RGBA")).convert("RGB")


def avg(im, box):
    px = [im.getpixel((x, y)) for x in range(box[0], box[2]) for y in range(box[1], box[3])]
    return tuple(round(sum(p[i] for p in px) / len(px)) for i in range(3))


def main(render, portrait, out):
    base = render[:-4]
    front = flat(Image.open(base + "_front.png"))
    w, h = BOX[2] - BOX[0], BOX[3] - BOX[1]
    s = front.size[0] / w
    p = Image.open(portrait).convert("RGB").crop(BOX).resize(front.size, Image.LANCZOS)
    over = Image.blend(front, p, 0.5)
    diff = ImageChops.difference(front.convert("L"), p.convert("L")).point(lambda v: 255 - min(255, v * 2)).convert("RGB")
    side = [flat(Image.open(base + k)) for k in ("_34.png", "_side.png")]
    side = [im.resize((int(im.size[0] * front.size[1] / im.size[1]), front.size[1])) for im in side]
    tiles = [front, p, over, diff] + side
    sheet = Image.new("RGB", (sum(t.size[0] for t in tiles), front.size[1]), BACKDROP)
    x = 0
    for t in tiles:
        sheet.paste(t, (x, 0)); x += t.size[0]
    sheet.save(out)
    print(f"{'region':16} {'render':>16} {'portrait':>16}")
    for k, b in REGIONS.items():
        rb = tuple(int((v - o) * s) for v, o in zip(b, (BOX[0], BOX[1], BOX[0], BOX[1])))
        print(f"{k:16} {str(avg(front, rb)):>16} {str(avg(p, rb)):>16}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
