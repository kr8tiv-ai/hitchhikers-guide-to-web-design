/**
 * Prepare four gallery sites from interview answers and taste.
 * While answers come in, Grok matches sites from the listed source galleries.
 * If Grok is unavailable, the curated pool supplies the four.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { think, type ThinkRequest, type ThinkResult } from "../ai/think.ts";
import { packagedPackage } from "../packaged-dir.ts";
import type { GalleryEntry } from "./schemas.ts";
import { loadFacts, loadGallery } from "./suggest.ts";
import { readTaste } from "./taste-finding.ts";
import {
  cardDescription,
  dealTailored,
  emptyTailored,
  pickTailoredFour,
  readTailored,
  writeTailored,
  type TailoredAnswer,
  type TailoredState,
} from "./tailored-gallery.ts";

export const GALLERY_MATCH_REL = ".hitchhiker/gallery-match.json";
export const GALLERY_FOUND_REL = ".hitchhiker/gallery-found.json";
export const GALLERY_PROJECT_PREVIEWS_REL = ".hitchhiker/gallery-previews";
/** Live search needs longer than the 120s default. One failed search retries from the catalog. */
export const GALLERY_MATCH_TIMEOUT_MS = 300_000;
/** A preview under this size is blank or still on a preloader. */
export const GALLERY_PREVIEW_MIN_BYTES = 10_000;

const SOURCE_GALLERIES = new Set([
  "Awwwards",
  "Recent (formerly Godly)",
  "Godly",
  "GSAP Showcase",
  "aura.build",
  "Siteinspire",
  "Minimal Gallery",
  "Land-book",
  "Lapa Ninja",
  "Httpster",
  "CSS Design Awards",
  "The FWA",
  "Mobbin",
  "Refero",
  "Codrops",
]);

export type GalleryThink = <T>(req: ThinkRequest<T>, deps?: { projectDir?: string }) => Promise<ThinkResult<T>>;
export type GalleryPreviewCapture = (url: string, dest: string) => Promise<boolean>;

interface SearchedSite {
  id?: string;
  name: string;
  url: string;
  source?: string;
  sourceName?: string;
  industry?: string;
  why?: string;
}

interface GalleryMatchRecord {
  fingerprint: string;
  source: "grok" | "curated";
  ids: string[];
  urls: string[];
}

let galleryThink: GalleryThink | null = null;
let galleryCapture: GalleryPreviewCapture | null = null;
const inflight = new Map<string, Promise<void>>();
const again = new Set<string>();

export function setGalleryMatchThink(next: GalleryThink | null): void {
  galleryThink = next;
}

export function setGalleryPreviewCapture(next: GalleryPreviewCapture | null): void {
  galleryCapture = next;
}

export function answersFromProject(projectDir: string): TailoredAnswer[] {
  return loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
}

export function galleryPackForMatch(): GalleryEntry[] {
  const fromEnv = process.env.HH_GALLERY_FILE;
  const file =
    fromEnv !== undefined && fromEnv.trim() !== ""
      ? fromEnv
      : path.join(packagedPackage("knowledge"), "galleries", "curated.json");
  try {
    return existsSync(file) ? loadGallery(file) : [];
  } catch {
    return [];
  }
}

export function sourceGalleryPool(pack: readonly GalleryEntry[]): GalleryEntry[] {
  const listed = pack.filter((entry) => entry.verified !== false && isSourceGallery(entry) && previewReady(entry));
  if (listed.length >= 4) return listed;
  return pack.filter((entry) => entry.verified !== false && previewReady(entry));
}

export function prepareTailoredGallery(
  projectDir: string,
  pack: readonly GalleryEntry[],
  answers: readonly TailoredAnswer[] = answersFromProject(projectDir),
): { state: TailoredState; cards: GalleryEntry[] } {
  const taste = readTaste(projectDir);
  const saved = readTailored(projectDir);
  const merged = packWithFound(projectDir, pack);
  if (saved.round > 0 && saved.picks.length > 0 && !saved.continued && !saved.skipped) {
    const cards = saved.picks
      .map((url) => merged.find((entry) => entry.url === url))
      .filter((entry): entry is GalleryEntry => entry !== undefined);
    if (cards.length === 4) return { state: saved, cards };
  }
  const ready = readyGalleryPicks(projectDir, merged, answers, taste.traits);
  if (ready.length === 4 && saved.reactions.length === 0 && !saved.continued && !saved.skipped) {
    const state = writeTailored(projectDir, {
      ...emptyTailored(),
      round: 1,
      shown: ready.map((entry) => entry.url),
      picks: ready.map((entry) => entry.url),
    });
    return { state, cards: ready };
  }
  const dealt = dealTailored(saved.round === 0 ? emptyTailored() : saved, merged, {
    answers,
    traits: taste.traits,
  });
  writeTailored(projectDir, dealt.state);
  return dealt;
}

export function refreshGalleryMatch(
  projectDir: string,
  pack: readonly GalleryEntry[],
  answers: readonly TailoredAnswer[],
): GalleryEntry[] {
  const taste = readTaste(projectDir);
  const merged = packWithFound(projectDir, pack);
  const picks = readyGalleryPicks(projectDir, merged, answers, taste.traits);
  const state = readTailored(projectDir);
  const canReplace = !state.continued && !state.skipped && state.reactions.length === 0;
  if (canReplace && picks.length === 4) {
    writeTailored(projectDir, {
      ...emptyTailored(),
      round: Math.max(1, state.round),
      shown: picks.map((entry) => entry.url),
      picks: picks.map((entry) => entry.url),
    });
  }
  return picks;
}

export async function matchGalleryWithGrok(
  projectDir: string,
  pack: readonly GalleryEntry[],
  answers: readonly TailoredAnswer[],
  traits: readonly string[],
): Promise<GalleryEntry[] | null> {
  if (!grokMatchAllowed()) return null;
  const pool = sourceGalleryPool(pack);
  const catalog = pool.map((entry) => ({
    id: entry.id ?? entry.name,
    name: entry.name,
    industry: entry.industry,
    style: entry.styleWorld,
  }));
  const ask = galleryThink ?? think;
  const schema = {
    type: "object" as const,
    properties: {
      ids: { type: "array" as const, items: { type: "string" as const } },
      sites: {
        type: "array" as const,
        items: {
          type: "object" as const,
          required: ["name", "url"],
          properties: {
            id: { type: "string" as const },
            name: { type: "string" as const },
            url: { type: "string" as const },
            source: { type: "string" as const },
            sourceName: { type: "string" as const },
            industry: { type: "string" as const },
            why: { type: "string" as const },
          },
        },
      },
    },
  };
  const searchedAsk =
    "Use one or two web searches only. Look for sites that match this business. Prefer the industry first, then style and mood. Return four catalog ids when they fit. Also return any new sites you find, with name, url, source gallery, industry, and a one-line description. Stay on the user subscription. Do not use a paid API.";
  const catalogAsk =
    "Do not search the web. Pick four catalog ids that match this business. Prefer the industry first, then style and mood. Stay on the user subscription. Do not use a paid API.";
  const run = async (search: boolean) =>
    ask<{ ids?: string[]; sites?: SearchedSite[] }>(
      {
        task: "gallery-match",
        effort: "medium",
        maxTurns: 8,
        timeoutMs: GALLERY_MATCH_TIMEOUT_MS,
        webSearch: search,
        input: JSON.stringify({
          answers,
          traits,
          catalog,
          search,
          subscription: "cli",
          paidApi: false,
          ask: search ? searchedAsk : catalogAsk,
        }),
        schema,
      },
      { projectDir },
    );
  try {
    let result: Awaited<ReturnType<typeof run>>;
    try {
      result = await run(true);
    } catch {
      result = await run(false);
    }
    const searched = await adoptSearchedSites(projectDir, pack, result.value.sites ?? []);
    const ids = Array.isArray(result.value.ids) ? result.value.ids : [];
    const picked: GalleryEntry[] = [];
    const descriptions = new Set<string>();
    const take = (entry: GalleryEntry | undefined): void => {
      if (entry === undefined || picked.includes(entry) || picked.length === 4) return;
      const description = cardDescription(entry).trim().toLowerCase();
      if (descriptions.has(description)) return;
      picked.push(entry);
      descriptions.add(description);
    };
    for (const site of searched) take(site);
    const lookup = [...pool, ...pack, ...searched];
    for (const id of ids) {
      take(lookup.find((row) => (row.id ?? row.name) === id));
    }
    if (picked.length < 4) {
      for (const entry of pickTailoredFour(packWithFound(projectDir, pack), { answers, traits })) take(entry);
    }
    return picked.length === 4 ? picked : null;
  } catch {
    return null;
  }
}

/**
 * Starts a match and returns before it finishes.
 * A later answer while one match is running is kept and run once after.
 */
export function scheduleGalleryMatch(projectDir: string, reason: "answer" | "taste" | "correction" = "answer"): void {
  if (!backgroundMatchAllowed()) return;
  if (galleryStepClosed(projectDir)) return;
  if (!businessDescribed(projectDir)) return;
  const key = path.resolve(projectDir);
  if (inflight.has(key)) {
    if (reason !== "answer") again.add(key);
    return;
  }
  if (!claimGallerySearch(projectDir, reason)) return;
  const job = runScheduledMatch(key).finally(() => {
    inflight.delete(key);
    if (again.delete(key)) scheduleGalleryMatch(key, "taste");
  });
  inflight.set(key, job);
}

export async function awaitGalleryMatch(projectDir: string): Promise<void> {
  const key = path.resolve(projectDir);
  const pending = inflight.get(key);
  if (pending !== undefined) await pending;
}

/**
 * Returns the best four already on disk. A missing Grok match starts in the
 * background. This never waits on an xhigh call.
 */
export function showGalleryMatchNow(
  projectDir: string,
  pack: readonly GalleryEntry[] = galleryPackForMatch(),
): GalleryEntry[] {
  const answers = answersFromProject(projectDir);
  const picks = refreshGalleryMatch(projectDir, pack, answers);
  if (!galleryStepClosed(projectDir) && !matchIsCurrent(projectDir)) scheduleGalleryMatch(projectDir);
  return picks;
}

export function galleryMatchPending(projectDir: string): boolean {
  if (galleryStepClosed(projectDir)) return false;
  if (inflight.has(path.resolve(projectDir))) return true;
  return liveGalleryMatchAllowed() && !matchIsCurrent(projectDir);
}

export function galleryMatchStatus(projectDir: string): {
  pending: boolean;
  source: "grok" | "curated" | "none";
  urls: string[];
} {
  const saved = readGalleryMatch(projectDir);
  const answers = answersFromProject(projectDir);
  const traits = readTaste(projectDir).traits;
  const current = saved !== null && saved.fingerprint === matchFingerprint(answers, traits) && saved.urls.length === 4;
  return {
    pending: galleryMatchPending(projectDir),
    source: current ? saved.source : "none",
    urls: current ? saved.urls : [],
  };
}

/** Kept for callers that want the current four without waiting on Grok. */
export async function ensureGalleryMatchReady(
  projectDir: string,
  pack: readonly GalleryEntry[] = galleryPackForMatch(),
): Promise<GalleryEntry[]> {
  return showGalleryMatchNow(projectDir, pack);
}

export function liveGalleryMatchAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  if (galleryThink !== null) return true;
  if (env.HH_CASSETTE === "replay") return false;
  if (env.HH_PLAYWRIGHT === "1") return false;
  if (env.TEST_WORKER_INDEX !== undefined && env.TEST_WORKER_INDEX !== "") return false;
  if (env.NODE_TEST_CONTEXT !== undefined && env.NODE_TEST_CONTEXT !== "") return false;
  return true;
}

function grokMatchAllowed(): boolean {
  return liveGalleryMatchAllowed();
}

function backgroundMatchAllowed(): boolean {
  return true;
}

function galleryStepClosed(projectDir: string): boolean {
  const state = readTailored(projectDir);
  return state.continued || state.skipped;
}

function businessDescribed(projectDir: string): boolean {
  return answersFromProject(projectDir).some((answer) => answer.id === "Q-02" && (answer.value ?? answer.text ?? "").trim() !== "");
}

const GALLERY_SEARCH_REL = ".hitchhiker/gallery-search.json";

function claimGallerySearch(projectDir: string, reason: "answer" | "taste" | "correction"): boolean {
  const file = path.join(projectDir, GALLERY_SEARCH_REL);
  let started = 0;
  let rerun = false;
  if (existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        const row = parsed as { started?: unknown; rerun?: unknown };
        started = typeof row.started === "number" ? row.started : 0;
        rerun = row.rerun === true;
      }
    } catch {
      started = 0;
    }
  }
  if (started === 0) {
    writeGallerySearch(projectDir, { started: 1, rerun: false });
    return true;
  }
  const tasteDone = readTaste(projectDir).done;
  if (!rerun && (reason === "correction" || reason === "taste" || tasteDone)) {
    writeGallerySearch(projectDir, { started: started + 1, rerun: true });
    return true;
  }
  return false;
}

function writeGallerySearch(projectDir: string, record: { started: number; rerun: boolean }): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, GALLERY_SEARCH_REL), `${JSON.stringify(record, null, 2)}\n`, "utf8");
}

function matchIsCurrent(projectDir: string): boolean {
  const saved = readGalleryMatch(projectDir);
  if (saved === null || saved.urls.length !== 4) return false;
  return saved.fingerprint === matchFingerprint(answersFromProject(projectDir), readTaste(projectDir).traits);
}

async function runScheduledMatch(projectDir: string): Promise<void> {
  if (!existsSync(projectDir) || galleryStepClosed(projectDir)) return;
  try {
    const pack = galleryPackForMatch();
    await runGalleryMatch(projectDir, pack, answersFromProject(projectDir), readTaste(projectDir).traits);
  } catch {
    // A missing pack or a closed project leaves the curated gallery in place.
  }
}

async function runGalleryMatch(
  projectDir: string,
  pack: readonly GalleryEntry[],
  answers: readonly TailoredAnswer[],
  traits: readonly string[],
): Promise<void> {
  if (galleryStepClosed(projectDir)) return;
  const grok = await matchGalleryWithGrok(projectDir, pack, answers, traits);
  if (galleryStepClosed(projectDir)) return;
  const merged = packWithFound(projectDir, pack);
  const picks = grok ?? pickTailoredFour(merged, { answers, traits }).filter((entry) => previewReady(entry, projectDir));
  const four = picks.length === 4 ? picks : pickTailoredFour(merged, { answers, traits }).slice(0, 4);
  writeGalleryMatch(projectDir, {
    fingerprint: matchFingerprint(answers, traits),
    source: grok === null ? "curated" : "grok",
    ids: four.map((entry) => entry.id ?? entry.name),
    urls: four.map((entry) => entry.url),
  });
  refreshGalleryMatch(projectDir, merged, answers);
}

function readyGalleryPicks(
  projectDir: string,
  pack: readonly GalleryEntry[],
  answers: readonly TailoredAnswer[],
  traits: readonly string[],
): GalleryEntry[] {
  const saved = readGalleryMatch(projectDir);
  if (saved !== null && saved.fingerprint === matchFingerprint(answers, traits)) {
    const cards = saved.urls
      .map((url) => pack.find((entry) => entry.url === url))
      .filter((entry): entry is GalleryEntry => entry !== undefined);
    if (cards.length === 4) return cards;
  }
  return pickTailoredFour(pack, { answers, traits });
}

function readGalleryMatch(projectDir: string): GalleryMatchRecord | null {
  const file = path.join(projectDir, GALLERY_MATCH_REL);
  if (!existsSync(file)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const row = parsed as Record<string, unknown>;
    if (typeof row.fingerprint !== "string") return null;
    if (row.source !== "grok" && row.source !== "curated") return null;
    if (!Array.isArray(row.ids) || !Array.isArray(row.urls)) return null;
    return {
      fingerprint: row.fingerprint,
      source: row.source,
      ids: row.ids.filter((id): id is string => typeof id === "string"),
      urls: row.urls.filter((url): url is string => typeof url === "string"),
    };
  } catch {
    return null;
  }
}

function writeGalleryMatch(projectDir: string, record: GalleryMatchRecord): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, GALLERY_MATCH_REL), `${JSON.stringify(record, null, 2)}\n`, "utf8");
}

function matchFingerprint(answers: readonly TailoredAnswer[], traits: readonly string[]): string {
  const rows = answers
    .map((answer) => ({ id: answer.id, value: answer.value ?? answer.text ?? "" }))
    .sort((left, right) => left.id.localeCompare(right.id));
  return createHash("sha256").update(JSON.stringify({ answers: rows, traits })).digest("hex");
}

function isSourceGallery(entry: GalleryEntry): boolean {
  if (entry.source === "godly" || entry.source === "recent" || entry.source === "awwwards") return true;
  if (entry.source === "gsap-showcase" || entry.source === "aura") return true;
  const name = entry.sourceName ?? "";
  return SOURCE_GALLERIES.has(name);
}

function previewReady(entry: GalleryEntry, projectDir?: string): boolean {
  const id = previewId(entry);
  const candidates = [
    path.join(packagedPackage("knowledge"), "galleries", "previews", `${id}.jpg`),
  ];
  const fromEnv = process.env.HH_GALLERY_PREVIEWS;
  if (fromEnv !== undefined && fromEnv.trim() !== "") candidates.unshift(path.join(fromEnv, `${id}.jpg`));
  const pack = process.env.HH_GALLERY_FILE;
  if (pack !== undefined && pack.trim() !== "") {
    candidates.unshift(path.join(path.dirname(pack), "previews", `${id}.jpg`));
  }
  if (projectDir !== undefined) {
    candidates.unshift(path.join(projectDir, GALLERY_PROJECT_PREVIEWS_REL, `${id}.jpg`));
  }
  return candidates.some((file) => previewFileReady(file));
}

export function previewFileReady(file: string): boolean {
  if (!existsSync(file)) return false;
  try {
    return readFileSync(file).byteLength >= GALLERY_PREVIEW_MIN_BYTES;
  } catch {
    return false;
  }
}

function packWithFound(projectDir: string, pack: readonly GalleryEntry[]): GalleryEntry[] {
  const found = readFoundSites(projectDir);
  if (found.length === 0) return [...pack];
  const urls = new Set(pack.map((entry) => entry.url));
  return [...pack, ...found.filter((entry) => !urls.has(entry.url))];
}

function readFoundSites(projectDir: string): GalleryEntry[] {
  const file = path.join(projectDir, GALLERY_FOUND_REL);
  if (!existsSync(file)) return [];
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (item === null || typeof item !== "object" || Array.isArray(item)) return [];
      const row = item as Record<string, unknown>;
      if (typeof row.name !== "string" || typeof row.url !== "string") return [];
      return [foundEntry(row)];
    });
  } catch {
    return [];
  }
}

function writeFoundSites(projectDir: string, entries: readonly GalleryEntry[]): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, GALLERY_FOUND_REL), `${JSON.stringify(entries, null, 2)}\n`, "utf8");
}

async function adoptSearchedSites(
  projectDir: string,
  pack: readonly GalleryEntry[],
  sites: readonly SearchedSite[],
): Promise<GalleryEntry[]> {
  const adopted: GalleryEntry[] = [];
  const found = readFoundSites(projectDir);
  let capturedCount = 0;
  for (const site of sites) {
    if (capturedCount >= 4) break;
    if (typeof site.url !== "string" || !site.url.startsWith("https://")) continue;
    if (typeof site.name !== "string" || site.name.trim() === "") continue;
    const existing =
      pack.find((entry) => entry.url === site.url) ??
      found.find((entry) => entry.url === site.url) ??
      adopted.find((entry) => entry.url === site.url);
    const entry = existing ?? foundEntry(site);
    const id = previewId(entry);
    const dest = path.join(projectDir, GALLERY_PROJECT_PREVIEWS_REL, `${id}.jpg`);
    if (!previewReady(entry, projectDir)) {
      mkdirSync(path.dirname(dest), { recursive: true });
      const captured = await capturePreview(site.url, dest);
      capturedCount += 1;
      if (!captured || !previewFileReady(dest)) continue;
    }
    if (!previewReady(entry, projectDir)) continue;
    adopted.push(entry);
    if (existing === undefined && !found.some((row) => row.url === entry.url)) found.push(entry);
  }
  if (found.length > 0) writeFoundSites(projectDir, found);
  return adopted;
}

function foundEntry(site: SearchedSite | Record<string, unknown>): GalleryEntry {
  const name = String(site.name ?? "Found site");
  const url = String(site.url ?? "");
  const id =
    typeof site.id === "string" && site.id.trim() !== ""
      ? site.id.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
      : previewId({ name, url, industry: "other", styleWorld: "editorial", motionLevel: 3, source: "other", award: "none", noted: "Look at a found site." });
  const why =
    typeof site.why === "string" && site.why.trim() !== ""
      ? site.why.trim()
      : `${name} was found on a listed gallery and matches the business the person described.`;
  return {
    id,
    name,
    url,
    source: "other",
    sourceName: typeof site.sourceName === "string" ? site.sourceName : "Direct pick",
    industry: typeof site.industry === "string" && site.industry.trim() !== "" ? site.industry.trim() : "other",
    styleWorld: "editorial",
    motionLevel: 3,
    award: "none",
    noted: `Look at ${name} as a site found for this business.`,
    why,
    verified: true,
  };
}

const CAPTURE_TIMEOUT_MS = 25_000;

async function capturePreview(url: string, dest: string): Promise<boolean> {
  if (galleryCapture !== null) return galleryCapture(url, dest);
  if (!liveGalleryMatchAllowed()) return false;
  const first = await withCaptureTimeout(captureWithPlaywright(url, dest, {}));
  if (first) return true;
  return withCaptureTimeout(captureWithPlaywright(url, dest, fallbackLaunch()));
}

async function withCaptureTimeout(work: Promise<boolean>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), CAPTURE_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function fallbackLaunch(): { channel?: string; executablePath?: string } {
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        ]
      : process.platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
        : [
            "/usr/local/bin/google-chrome",
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
            "/usr/bin/microsoft-edge",
          ];
  const executablePath = candidates.find((file) => existsSync(file));
  if (executablePath !== undefined) return { executablePath };
  if (process.platform === "win32") return { channel: "msedge" };
  return { channel: "chrome" };
}

interface PlaywrightChromium {
  chromium: {
    launch: (opts: { headless: boolean; channel?: string; executablePath?: string }) => Promise<{
      newContext: (opts: { viewport: { width: number; height: number } }) => Promise<{
        newPage: () => Promise<{
          goto: (url: string, opts: { waitUntil: string; timeout: number }) => Promise<unknown>;
          waitForTimeout: (ms: number) => Promise<void>;
          screenshot: (opts: { path: string; type: string; quality: number; fullPage: boolean }) => Promise<unknown>;
          close: () => Promise<void>;
        }>;
      }>;
      close: () => Promise<void>;
    }>;
  };
}

async function loadPlaywright(): Promise<PlaywrightChromium | null> {
  for (const specifier of ["playwright", "@playwright/test"]) {
    try {
      const loaded = (await import(specifier)) as { chromium?: unknown };
      if (loaded.chromium !== undefined) return loaded as PlaywrightChromium;
    } catch {
      // Try the next installed Playwright entry.
    }
  }
  return null;
}

async function captureWithPlaywright(
  url: string,
  dest: string,
  launch: { channel?: string; executablePath?: string },
): Promise<boolean> {
  const loaded = await loadPlaywright();
  if (loaded === null) return false;
  const browser = await loaded.chromium.launch({ headless: true, ...launch });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const shot = (async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
      await page.waitForTimeout(4000);
      await page.screenshot({ path: dest, type: "jpeg", quality: 52, fullPage: false });
      await page.close();
      return previewFileReady(dest);
    })();
    return await Promise.race([
      shot,
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), CAPTURE_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    await browser.close().catch(() => undefined);
  }
}

function previewId(entry: GalleryEntry): string {
  if (entry.id !== undefined && entry.id.trim() !== "") return entry.id.trim();
  return entry.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "site";
}
