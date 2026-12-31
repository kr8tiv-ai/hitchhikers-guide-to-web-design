/**
 * Finish the real built site after the queue writes it.
 * Film, listings, and the chosen motion style land in the output folder.
 * An earlier answer change marks a rebuild. It does not replace the homepage.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { writeAccountsSite } from "../accounts/site.ts";
import { loadFacts } from "../guide/suggest.ts";
import { readSiteBrief } from "../guide/brief-loop.ts";
import { resolveProjectMedia } from "./media-plan.ts";
import { resolveSiteOutputDir, siteOutputReady } from "./site-output.ts";
import { clearScrollFilm, writeScrollFilm } from "./scroll-film.ts";

export const SITE_REBUILD_REL = ".hitchhiker/site-rebuild.json";

export interface SiteRebuildMark {
  needed: boolean;
  reason: string;
}

type OpeningFilmGenerator = (projectDir: string) => Promise<void>;

let openingFilmGenerator: OpeningFilmGenerator | null = null;
const finishingSites = new Map<string, Promise<boolean>>();

export function setOpeningFilmGenerator(generator: OpeningFilmGenerator | null): void {
  openingFilmGenerator = generator;
}

export function markSiteNeedsRebuild(projectDir: string, reason = "An earlier answer changed. Rebuild the site."): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  const mark: SiteRebuildMark = { needed: true, reason };
  writeFileSync(path.join(projectDir, SITE_REBUILD_REL), `${JSON.stringify(mark, null, 2)}\n`, "utf8");
}

export function clearSiteRebuildMark(projectDir: string): void {
  const file = path.join(projectDir, SITE_REBUILD_REL);
  if (!existsSync(file)) return;
  writeFileSync(file, `${JSON.stringify({ needed: false, reason: "" }, null, 2)}\n`, "utf8");
}

export function siteNeedsRebuild(projectDir: string): SiteRebuildMark {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path.join(projectDir, SITE_REBUILD_REL), "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { needed: false, reason: "" };
    const record = parsed as Record<string, unknown>;
    return {
      needed: record.needed === true,
      reason: typeof record.reason === "string" ? record.reason : "",
    };
  } catch {
    return { needed: false, reason: "" };
  }
}

/** Apply film, listings, and motion onto the built homepage. Does nothing until that homepage exists. */
export function finishBuiltSite(projectDir: string): boolean {
  if (!siteOutputReady(projectDir)) return false;
  const facts = loadFacts(projectDir);
  const brief = readSiteBrief(projectDir) ?? "";
  writeAccountsSite(projectDir, facts.answers, brief);
  applyHomepageFilm(projectDir, facts.answers, brief);
  applyMotionStyle(projectDir, facts.answers, brief);
  linkListingsFromHome(projectDir);
  return true;
}

// A build and a backend connection can finish the same site concurrently.
// Share the film request and the final write until both settle.
export async function finishBuiltSiteWithFilm(projectDir: string, successfulFullBuild = false): Promise<boolean> {
  const key = path.resolve(projectDir);
  let job = finishingSites.get(key);
  if (!job) {
    job = finishWithOpeningFilm(projectDir).finally(() => finishingSites.delete(key));
    finishingSites.set(key, job);
  }
  const finished = await job;
  if (finished && successfulFullBuild) clearSiteRebuildMark(projectDir);
  return finished;
}

async function finishWithOpeningFilm(projectDir: string): Promise<boolean> {
  if (!siteOutputReady(projectDir)) return false;
  const facts = loadFacts(projectDir);
  const brief = readSiteBrief(projectDir) ?? "";
  const { resolved } = resolveProjectMedia(projectDir, facts.answers, brief);
  if (resolved.kind === "imagine" && openingFilmGenerator !== null) {
    const generated = path.join(projectDir, ".hitchhiker", "assets", "generated", "hero-film.mp4");
    const source = path.join(projectDir, "src", "assets", "generated", "hero-film.mp4");
    if (!existsSync(generated) && !existsSync(source)) {
      await openingFilmGenerator(projectDir);
    }
  }
  return finishBuiltSite(projectDir);
}

function applyHomepageFilm(
  projectDir: string,
  answers: ReadonlyArray<{ id: string; value: string }>,
  brief: string,
): void {
  const { resolved } = resolveProjectMedia(projectDir, answers, brief);
  if (resolved.kind === "still") {
    clearScrollFilm(projectDir);
    return;
  }
  if (resolved.kind === "awaiting-upload") {
    writeScrollFilm(projectDir, "", "hero-film.jpg", false);
    return;
  }
  if (resolved.kind === "video") {
    writeScrollFilm(projectDir, resolved.asset, "hero-film.jpg");
    return;
  }
  writeScrollFilm(projectDir, "hero-film.mp4", "hero-film.jpg");
}

function applyMotionStyle(
  projectDir: string,
  answers: ReadonlyArray<{ id: string; value: string }>,
  brief: string,
): void {
  const { plan } = resolveProjectMedia(projectDir, answers, brief);
  const output = resolveSiteOutputDir(projectDir);
  const css = motionCss(plan.motion);
  writeFileSync(path.join(output.abs, "hh-motion.css"), css, "utf8");
  const html = readFileSync(output.entryAbs, "utf8");
  let next = html;
  if (!next.includes("hh-motion.css")) {
    next = next.includes("</head>")
      ? next.replace("</head>", `  <link rel="stylesheet" href="hh-motion.css" />\n</head>`)
      : `<link rel="stylesheet" href="hh-motion.css" />\n${next}`;
  }
  if (/<body\b/i.test(next)) {
    next = next.replace(/<body([^>]*)>/i, (_match, attrs: string) => {
      const cleaned = attrs.replace(/\sdata-motion="[^"]*"/g, "");
      return `<body${cleaned} data-motion="${plan.motion}">`;
    });
  }
  writeFileSync(output.entryAbs, next, "utf8");
}

function motionCss(style: string): string {
  if (style === "Still") {
    return `html, body { scroll-behavior: auto; }\n[data-motion="Still"] * { animation: none !important; transition: none !important; }\n`;
  }
  if (style === "Gentle fade") {
    return `[data-motion="Gentle fade"] main > section, [data-motion="Gentle fade"] section { animation: hh-fade 0.8s ease both; }\n@keyframes hh-fade { from { opacity: 0; } to { opacity: 1; } }\n`;
  }
  if (style === "Slow drift") {
    return `[data-motion="Slow drift"] img { animation: hh-drift 14s ease-in-out infinite alternate; }\n@keyframes hh-drift { from { transform: translateX(0); } to { transform: translateX(12px); } }\n`;
  }
  return `[data-motion="Cinematic"] header, [data-motion="Cinematic"] [data-scroll-film] { min-height: 100vh; }\n[data-motion="Cinematic"] h1 { font-size: clamp(2.4rem, 6vw, 4.5rem); letter-spacing: -0.03em; }\n`;
}

function linkListingsFromHome(projectDir: string): void {
  const output = resolveSiteOutputDir(projectDir);
  const listings = path.join(output.abs, "listings.html");
  if (!existsSync(listings) || !existsSync(output.entryAbs)) return;
  const html = readFileSync(output.entryAbs, "utf8");
  if (html.includes('href="listings.html"')) return;
  const link = `<p data-listings-link><a href="listings.html">Find listings</a></p>`;
  const next = html.includes("</body>") ? html.replace("</body>", `${link}\n</body>`) : `${html}\n${link}\n`;
  writeFileSync(output.entryAbs, next, "utf8");
}
