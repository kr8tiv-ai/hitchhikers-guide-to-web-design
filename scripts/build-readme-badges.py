#!/usr/bin/env python3
"""Draw the README badge row as local PNG files.

GitHub proxies third-party badge hosts through camo. When that proxy times
out, the README shows blank images. These files live in the repo, in the
Don't Panic palette, so the row still renders.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "assets" / "badges"

INK = (0x12, 0x11, 0x10, 255)
CREAM = (0xF2, 0xEB, 0xDD, 255)
RUST = (0xFF, 0x5A, 0x1F, 255)
CREAM_TEXT = (0xF2, 0xEB, 0xDD, 255)
INK_TEXT = (0x12, 0x11, 0x10, 255)
WHITE = (255, 255, 255, 255)

SCALE = 2
HEIGHT = 28 * SCALE
PAD_X = 12 * SCALE
RADIUS = 4 * SCALE
FONT_SIZE = 12 * SCALE

FONT_REG = "/usr/share/fonts/truetype/macos/Inter-SemiBold.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/macos/Inter-Bold.ttf"


def load_font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def text_width(font: ImageFont.FreeTypeFont, text: str) -> int:
    box = font.getbbox(text)
    return int(box[2] - box[0])


def rounded_mask(size: tuple[int, int], radius: int) -> Image.Image:
    mask = Image.new("L", size, 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius=radius, fill=255)
    return mask


def draw_badge(
    label: str,
    value: str,
    value_fill: tuple[int, int, int, int],
    value_text: tuple[int, int, int, int],
) -> Image.Image:
    label_font = load_font(FONT_REG, FONT_SIZE)
    value_font = load_font(FONT_BOLD, FONT_SIZE)
    label_w = text_width(label_font, label.upper())
    value_w = text_width(value_font, value.upper())
    left = PAD_X * 2 + label_w
    right = PAD_X * 2 + value_w
    width = left + right
    image = Image.new("RGBA", (width, HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, left, HEIGHT), fill=INK)
    draw.rectangle((left, 0, width, HEIGHT), fill=value_fill)

    def paint(
        text: str,
        font: ImageFont.FreeTypeFont,
        fill: tuple[int, int, int, int],
        box_left: int,
        box_width: int,
    ) -> None:
        bbox = font.getbbox(text)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        x = box_left + (box_width - tw) / 2 - bbox[0]
        y = (HEIGHT - th) / 2 - bbox[1]
        draw.text((x, y), text, font=font, fill=fill)

    paint(label.upper(), label_font, CREAM_TEXT, 0, left)
    paint(value.upper(), value_font, value_text, left, right)
    image.putalpha(rounded_mask((width, HEIGHT), RADIUS))
    return image


BADGES = [
    ("license", "license", "MIT", CREAM, INK_TEXT),
    ("grok", "built for", "Grok 4.7", CREAM, INK_TEXT),
    ("spec", "spec-driven", "GSD style", CREAM, INK_TEXT),
    ("status", "status", "alpha", RUST, WHITE),
    ("ci", "CI", "GitHub Actions", CREAM, INK_TEXT),
    ("crew", "built by", "the AI it describes", RUST, WHITE),
]


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for slug, label, value, fill, text in BADGES:
        png = draw_badge(label, value, fill, text)
        png_path = OUT / f"{slug}.png"
        png.save(png_path, format="PNG", optimize=True)
        print(f"wrote {png_path.relative_to(ROOT)} ({png.size[0]}x{png.size[1]})")


if __name__ == "__main__":
    main()
