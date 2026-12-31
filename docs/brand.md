# Desk mark

The mark is a black H on gallery white, drawn on a 64 by 64 grid. The geometry is original. It does not copy a book cover, a film frame, or a publisher logo. The Don't Panic letters beside the mark are the existing outlined wordmark.

Palette, taken from the desk tokens:

| Role | Light | Dark |
| --- | --- | --- |
| Paper | #f6f6f4 | #121417 |
| Ink | #17191c | #f4f5f6 |
| Mark | #111418 | #d5d8dc |

Contrast, computed the WCAG way:

- Ink on gallery white clears 4.5:1 for body text.
- The black mark on gallery white clears 4.5:1.
- Dark ink on dark paper clears 4.5:1. The light mark on dark paper clears 4.5:1.
- Theme color is the mark. Against the page it stays above the 3:1 bar for a large mark.

Clear space is one quarter of the mark: 16 units on the 64 grid, when the mark sits on another field. On an icon tile the paper is the field. Maskable icons keep that tile inside the central 80 percent, on a full-bleed gallery-white ground.

Regenerate the PNG files, the ICO, the lockup, and the social card with `pnpm --filter @hitchhiker/app run brand-assets`. The script reads the SVG mark and the outlined wordmark. Icon tiles are screenshots in the repo's Chromium. The lockup and the social card are drawn from those outlines, including Literata's glyph outlines, so a second run keeps the same PNG bytes on Windows, macOS, and Linux. It does not call an external service.
