#!/usr/bin/env python3
"""Draw the README badge row as local SVG files.

GitHub proxies third-party badge hosts through camo. When that proxy times
out, the README shows blank images. These files live in the repo, in the
Don't Panic palette, so the row still renders.
"""

from __future__ import annotations

from pathlib import Path
from xml.sax.saxutils import escape

from PIL import ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "assets" / "badges"

HEIGHT = 28
PAD_X = 12
FONT_SIZE = 11
LETTER = 0.6

FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

BADGES = [
    ("license", "license", "MIT", "#F2EBDD", "#121110"),
    ("grok", "built for", "Grok 4.7", "#F2EBDD", "#121110"),
    ("spec", "spec-driven", "GSD style", "#F2EBDD", "#121110"),
    ("status", "status", "alpha", "#FF5A1F", "#FFFFFF"),
    ("crew", "built by", "the AI it describes", "#FF5A1F", "#FFFFFF"),
    ("roadmap", "roadmap", "where we are", "#F2EBDD", "#121110"),
]


def text_width(font: ImageFont.FreeTypeFont, text: str) -> float:
    box = font.getbbox(text)
    extra = LETTER * max(len(text) - 1, 0)
    return float(box[2] - box[0]) + extra


def badge_svg(label: str, value: str, value_fill: str, value_text: str) -> str:
    label_u = label.upper()
    value_u = value.upper()
    label_font = ImageFont.truetype(FONT_REG, FONT_SIZE)
    value_font = ImageFont.truetype(FONT_BOLD, FONT_SIZE)
    left = round(PAD_X * 2 + text_width(label_font, label_u))
    right = round(PAD_X * 2 + text_width(value_font, value_u))
    width = left + right
    title = escape(f"{label}: {value}")
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{HEIGHT}" role="img" aria-label="{title}">
  <title>{title}</title>
  <rect width="{width}" height="{HEIGHT}" fill="#121110"/>
  <rect x="{left}" width="{right}" height="{HEIGHT}" fill="{value_fill}"/>
  <text x="{left / 2:.1f}" y="18.5" text-anchor="middle" fill="#F2EBDD" font-family="Verdana,DejaVu Sans,Geneva,sans-serif" font-size="{FONT_SIZE}" letter-spacing="{LETTER}">{escape(label_u)}</text>
  <text x="{left + right / 2:.1f}" y="18.5" text-anchor="middle" fill="{value_text}" font-family="Verdana,DejaVu Sans,Geneva,sans-serif" font-size="{FONT_SIZE}" font-weight="700" letter-spacing="{LETTER}">{escape(value_u)}</text>
</svg>
"""


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.png"):
        old.unlink()
    for slug, label, value, fill, text in BADGES:
        path = OUT / f"{slug}.svg"
        path.write_text(badge_svg(label, value, fill, text), encoding="utf8")
        print(f"wrote {path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
