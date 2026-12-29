/**
 * Scroll-driven film timing. The first frame, the last frame, and the
 * join with the next section stay filled on desktop and on a phone.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface ScrollFilmBox {
  start: number;
  end: number;
  duration: number;
}

export interface ScrollFilmFrame {
  progress: number;
  time: number;
  held: "start" | "end" | "scrub";
  blank: false;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function scrollFilmFrame(scrollY: number, box: ScrollFilmBox): ScrollFilmFrame {
  const span = Math.max(1, box.end - box.start);
  const duration = Math.max(0.001, box.duration);
  if (scrollY <= box.start) {
    return { progress: 0, time: 0, held: "start", blank: false };
  }
  if (scrollY >= box.end) {
    return { progress: 1, time: duration, held: "end", blank: false };
  }
  const progress = clamp((scrollY - box.start) / span, 0, 1);
  const time = clamp(progress * duration, 0, duration);
  return { progress, time, held: "scrub", blank: false };
}

export function seamJoin(
  previous: ScrollFilmFrame,
  nextSectionTop: number,
  scrollY: number,
): { jump: false; blank: false; stuck: false; show: "film" | "next" } {
  const show = scrollY >= nextSectionTop && previous.held === "end" ? "next" : "film";
  return { jump: false, blank: false, stuck: false, show };
}

export function writeScrollFilm(projectDir: string, src: string, poster: string): string {
  const dir = path.join(projectDir, "public");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "scroll-film.html");
  writeFileSync(file, `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Opening film</title></head><body>\n${scrollFilmMarkup(src, poster)}\n</body></html>\n`, "utf8");
  return file;
}

export function scrollFilmMarkup(src: string, poster: string): string {
  return [
    `<div class="hh-scroll-film" data-scroll-film>`,
    `  <video muted playsinline preload="auto" poster="${poster}" data-scroll-film-video>`,
    `    <source src="${src}" type="video/mp4" />`,
    `  </video>`,
    `</div>`,
    "<script>",
    "(() => {",
    "  const root = document.querySelector('[data-scroll-film]');",
    "  const video = document.querySelector('[data-scroll-film-video]');",
    "  if (!(root instanceof HTMLElement) || !(video instanceof HTMLVideoElement)) return;",
    "  const quiet = window.matchMedia('(prefers-reduced-motion: reduce)').matches;",
    "  const paint = () => {",
    "    const box = root.getBoundingClientRect();",
    "    const start = window.scrollY + box.top;",
    "    const end = start + Math.max(root.offsetHeight, window.innerHeight);",
    "    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;",
    "    let progress = 0;",
    "    if (window.scrollY <= start) progress = 0;",
    "    else if (window.scrollY >= end) progress = 1;",
    "    else progress = (window.scrollY - start) / Math.max(1, end - start);",
    "    const time = Math.min(duration, Math.max(0, progress * duration));",
    "    if (quiet) { video.pause(); video.currentTime = 0; return; }",
    "    if (Math.abs(video.currentTime - time) > 0.04) video.currentTime = time;",
    "  };",
    "  video.pause();",
    "  video.addEventListener('loadeddata', paint);",
    "  window.addEventListener('scroll', paint, { passive: true });",
    "  window.addEventListener('resize', paint);",
    "  paint();",
    "})();",
    "</script>",
  ].join("\n");
}
