/**
 * Scroll-driven film on the homepage. Timing math stays here.
 * Blank, stuck, and jump are observed from playback, not returned as literals.
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { resolveSiteOutputDir, siteOutputReady } from "./site-output.ts";

export interface ScrollFilmBox {
  start: number;
  end: number;
  duration: number;
}

export interface ScrollFilmFrame {
  progress: number;
  time: number;
  held: "start" | "end" | "scrub";
}

export interface ScrollFilmWrite {
  src: string;
  poster: string;
  awaitingUpload?: boolean;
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
    return { progress: 0, time: 0, held: "start" };
  }
  if (scrollY >= box.end) {
    return { progress: 1, time: duration, held: "end" };
  }
  const progress = clamp((scrollY - box.start) / span, 0, 1);
  const time = clamp(progress * duration, 0, duration);
  return { progress, time, held: "scrub" };
}

export function seamJoin(
  previous: ScrollFilmFrame,
  nextSectionTop: number,
  scrollY: number,
): { show: "film" | "next" } {
  const show = scrollY >= nextSectionTop && previous.held === "end" ? "next" : "film";
  return { show };
}

/** Built homepage when it exists. Tests may seed dist/index.html before writing the film. */
export function homepagePath(projectDir: string): string {
  if (siteOutputReady(projectDir)) return resolveSiteOutputDir(projectDir).entryAbs;
  const dist = path.join(projectDir, "dist", "index.html");
  if (existsSync(dist)) return dist;
  return resolveSiteOutputDir(projectDir).entryAbs;
}

function outputDir(projectDir: string): string {
  if (siteOutputReady(projectDir)) return resolveSiteOutputDir(projectDir).abs;
  const dist = path.join(projectDir, "dist");
  if (existsSync(path.join(dist, "index.html"))) return dist;
  return resolveSiteOutputDir(projectDir).abs;
}

export function clearScrollFilm(projectDir: string): void {
  const file = homepagePath(projectDir);
  if (!existsSync(file)) return;
  const existing = readFileSync(file, "utf8");
  if (!existing.includes("<!-- hh-scroll-film -->")) return;
  writeFileSync(file, existing.replace(/\n?<!-- hh-scroll-film -->[\s\S]*?<!-- \/hh-scroll-film -->\n?/, "\n"), "utf8");
}

export function writeScrollFilm(projectDir: string, src: string, poster: string, awaitingUpload = false): string {
  const file = homepagePath(projectDir);
  if (!existsSync(file)) return file;
  const dir = outputDir(projectDir);
  mkdirSync(dir, { recursive: true });
  const videoFile = awaitingUpload ? "" : bindChosenFile(projectDir, src, dir);
  const posterFile = bindChosenFile(projectDir, poster, dir);
  // A pending upload must not reserve several empty screens above the homepage.
  if (!videoFile && !posterFile) {
    clearScrollFilm(projectDir);
    return file;
  }
  writeFilmAssets(dir);
  const markup = scrollFilmMarkup(videoFile, posterFile, awaitingUpload);
  const existing = readFileSync(file, "utf8");
  writeFileSync(file, homepageHtml(existing, markup), "utf8");
  return file;
}

export function scrollFilmMarkup(src: string, poster: string, awaitingUpload = false): string {
  const missing = src === "" || awaitingUpload;
  return [
    `<link rel="stylesheet" href="scroll-film.css" />`,
    `<div class="hh-scroll-film" data-scroll-film data-scroll-film-src="${escapeAttr(src)}"${missing ? ' data-scroll-film-missing="true"' : ""}>`,
    poster !== ""
      ? `  <img data-scroll-film-poster src="${escapeAttr(poster)}" alt=""${missing ? "" : ' style="display:none"'} />`
      : "",
    missing
      ? ""
      : [
          `  <video muted playsinline preload="auto"${poster ? ` poster="${escapeAttr(poster)}"` : ""} data-scroll-film-video>`,
          `    <source src="${escapeAttr(src)}" type="video/mp4" />`,
          `  </video>`,
        ].join("\n"),
    `</div>`,
    `<script src="scroll-film.js" defer></script>`,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function writeFilmAssets(dir: string): void {
  writeFileSync(
    path.join(dir, "scroll-film.css"),
    [
      `.hh-scroll-film { position: relative; height: 280vh; background: #111; }`,
      `.hh-scroll-film video, .hh-scroll-film img { position: sticky; top: 0; width: 100%; height: 100vh; object-fit: cover; display: block; background: #111; }`,
      ``,
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    path.join(dir, "scroll-film.js"),
    `(() => {
  const root = document.querySelector("[data-scroll-film]");
  const video = document.querySelector("[data-scroll-film-video]");
  const poster = document.querySelector("[data-scroll-film-poster]");
  if (!(root instanceof HTMLElement)) return;
  const quiet = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const showPoster = () => {
    if (!(poster instanceof HTMLImageElement) || (poster.complete && !poster.naturalWidth)) {
      root.hidden = true;
      return;
    }
    root.setAttribute("data-scroll-film-fallback", "poster");
    if (video instanceof HTMLVideoElement) video.style.display = "none";
    poster.style.display = "block";
    poster.addEventListener("error", () => { root.hidden = true; }, { once: true });
  };
  if (!(video instanceof HTMLVideoElement) || video.error || video.networkState === video.NETWORK_NO_SOURCE) { showPoster(); return; }
  video.addEventListener("error", showPoster);
  const source = video.querySelector("source");
  if (source) source.addEventListener("error", showPoster);
  const paint = () => {
    const box = root.getBoundingClientRect();
    const start = window.scrollY + box.top;
    const end = start + Math.max(root.offsetHeight - window.innerHeight, 1);
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (duration <= 0) return;
    let progress = 0;
    if (window.scrollY <= start) progress = 0;
    else if (window.scrollY >= end) progress = 1;
    else progress = (window.scrollY - start) / Math.max(1, end - start);
    const time = Math.min(duration, Math.max(0, progress * duration));
    if (quiet) { video.pause(); video.currentTime = 0; return; }
    if (Math.abs(video.currentTime - time) > 0.04) video.currentTime = time;
  };
  video.pause();
  video.addEventListener("loadeddata", () => {
    video.style.display = "block";
    if (poster instanceof HTMLElement) poster.style.display = "none";
    paint();
  });
  window.addEventListener("scroll", paint, { passive: true });
  window.addEventListener("resize", paint);
  paint();
})();
`,
    "utf8",
  );
}

function homepageHtml(existing: string, markup: string): string {
  const block = `<!-- hh-scroll-film -->\n${markup}\n<!-- /hh-scroll-film -->`;
  if (existing.includes("<!-- hh-scroll-film -->")) {
    return existing.replace(/<!-- hh-scroll-film -->[\s\S]*?<!-- \/hh-scroll-film -->/, block);
  }
  if (existing.includes("<body")) {
    return existing.replace(/<body([^>]*)>/i, `<body$1>\n${block}\n`);
  }
  return existing;
}

function bindChosenFile(projectDir: string, src: string, destDir: string): string {
  if (src === "") return "";
  const base = path.basename(src);
  const dest = path.join(destDir, base);
  const found = findMediaFile(projectDir, src);
  // A rebuild can select a different clip or regenerate the same filename.
  if (found !== null) {
    const selected = statSync(found);
    if (!selected.isFile() || !selected.size) return "";
    const existing = statSync(dest, { throwIfNoEntry: false });
    if (!existing || selected.dev !== existing.dev || selected.ino !== existing.ino) {
      copyFileSync(found, dest);
    }
  }
  const file = statSync(dest, { throwIfNoEntry: false });
  return file?.isFile() && file.size > 0 ? encodeURIComponent(base) : "";
}

function findMediaFile(projectDir: string, src: string): string | null {
  const base = path.basename(src);
  const candidates = [
    path.isAbsolute(src) ? src : path.join(projectDir, src),
    path.join(projectDir, ".hitchhiker", "assets", "generated", base),
    path.join(projectDir, "src", "assets", "generated", base),
    path.join(projectDir, "public", src),
    path.join(projectDir, "public", base),
    path.join(projectDir, ".hitchhiker", "uploads", base),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return (
    findUnder(path.join(projectDir, ".hitchhiker", "uploads"), base) ??
    findUnder(path.join(projectDir, ".hitchhiker", "assets", "generated"), base) ??
    findUnder(path.join(projectDir, "src", "assets", "generated"), base)
  );
}

function findUnder(dir: string, base: string): string | null {
  if (!existsSync(dir)) return null;
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = findUnder(abs, base);
      if (nested !== null) return nested;
      continue;
    }
    if (entry.name === base) return abs;
  }
  return null;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}
