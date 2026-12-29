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
  dealTailored,
  emptyTailored,
  pickTailoredFour,
  readTailored,
  writeTailored,
  type TailoredAnswer,
  type TailoredState,
} from "./tailored-gallery.ts";

export const GALLERY_MATCH_REL = ".hitchhiker/gallery-match.json";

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

interface GalleryMatchRecord {
  fingerprint: string;
  source: "grok" | "curated";
  ids: string[];
  urls: string[];
}

let galleryThink: GalleryThink | null = null;
const inflight = new Map<string, Promise<void>>();
const again = new Set<string>();

export function setGalleryMatchThink(next: GalleryThink | null): void {
  galleryThink = next;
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
  if (saved.round > 0 && saved.picks.length > 0 && !saved.continued && !saved.skipped) {
    const cards = saved.picks
      .map((url) => pack.find((entry) => entry.url === url))
      .filter((entry): entry is GalleryEntry => entry !== undefined);
    if (cards.length === 4) return { state: saved, cards };
  }
  const ready = readyGalleryPicks(projectDir, pack, answers, taste.traits);
  if (ready.length === 4 && saved.reactions.length === 0 && !saved.continued && !saved.skipped) {
    const state = writeTailored(projectDir, {
      ...emptyTailored(),
      round: 1,
      shown: ready.map((entry) => entry.url),
      picks: ready.map((entry) => entry.url),
    });
    return { state, cards: ready };
  }
  const dealt = dealTailored(saved.round === 0 ? emptyTailored() : saved, pack, {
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
  const picks = readyGalleryPicks(projectDir, pack, answers, taste.traits);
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
    source: entry.source,
    sourceName: entry.sourceName ?? entry.source,
    industry: entry.industry,
    style: entry.styleWorld,
    why: entry.why ?? entry.noted,
  }));
  const ask = galleryThink ?? think;
  try {
    const result = await ask<{ ids: string[] }>(
      {
        task: "gallery-match",
        effort: "xhigh",
        input: JSON.stringify({
          answers,
          traits,
          galleries: ["Godly", "Recent (formerly Godly)", ...SOURCE_GALLERIES],
          catalog,
          ask: "Pick four sites from these source galleries that match the vibe the person described. Return their ids.",
        }),
        schema: {
          type: "object",
          required: ["ids"],
          properties: { ids: { type: "array", items: { type: "string" } } },
        },
      },
      { projectDir },
    );
    const ids = Array.isArray(result.value.ids) ? result.value.ids : [];
    const picked: GalleryEntry[] = [];
    for (const id of ids) {
      const entry = pool.find((row) => (row.id ?? row.name) === id);
      if (entry !== undefined && !picked.includes(entry)) picked.push(entry);
      if (picked.length === 4) break;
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
export function scheduleGalleryMatch(projectDir: string): void {
  if (!backgroundMatchAllowed()) return;
  const key = path.resolve(projectDir);
  if (inflight.has(key)) {
    again.add(key);
    return;
  }
  const job = runScheduledMatch(key).finally(() => {
    inflight.delete(key);
    if (again.delete(key)) scheduleGalleryMatch(key);
  });
  inflight.set(key, job);
}

export async function awaitGalleryMatch(projectDir: string): Promise<void> {
  const key = path.resolve(projectDir);
  const pending = inflight.get(key);
  if (pending !== undefined) await pending;
}

export async function ensureGalleryMatchReady(
  projectDir: string,
  pack: readonly GalleryEntry[] = galleryPackForMatch(),
): Promise<GalleryEntry[]> {
  await awaitGalleryMatch(projectDir);
  const answers = answersFromProject(projectDir);
  const traits = readTaste(projectDir).traits;
  const fingerprint = matchFingerprint(answers, traits);
  const saved = readGalleryMatch(projectDir);
  if (saved === null || saved.fingerprint !== fingerprint || saved.urls.length !== 4) {
    await runGalleryMatch(projectDir, pack, answers, traits);
  }
  return refreshGalleryMatch(projectDir, pack, answers);
}

function grokMatchAllowed(): boolean {
  if (galleryThink !== null) return true;
  const live = process.env.HH_LIVE;
  if (live !== undefined && live !== "") return true;
  if (process.env.NODE_TEST_CONTEXT !== undefined && process.env.NODE_TEST_CONTEXT !== "") return false;
  return true;
}

function backgroundMatchAllowed(): boolean {
  if (galleryThink !== null) return true;
  const live = process.env.HH_LIVE;
  if (live !== undefined && live !== "") return true;
  if (process.env.NODE_TEST_CONTEXT !== undefined && process.env.NODE_TEST_CONTEXT !== "") return false;
  return true;
}

async function runScheduledMatch(projectDir: string): Promise<void> {
  if (!existsSync(projectDir)) return;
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
  const grok = await matchGalleryWithGrok(projectDir, pack, answers, traits);
  const picks = grok ?? pickTailoredFour(pack, { answers, traits }).filter((entry) => previewReady(entry));
  const four = picks.length === 4 ? picks : pickTailoredFour(pack, { answers, traits }).slice(0, 4);
  writeGalleryMatch(projectDir, {
    fingerprint: matchFingerprint(answers, traits),
    source: grok === null ? "curated" : "grok",
    ids: four.map((entry) => entry.id ?? entry.name),
    urls: four.map((entry) => entry.url),
  });
  refreshGalleryMatch(projectDir, pack, answers);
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

function previewReady(entry: GalleryEntry): boolean {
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
  return candidates.some((file) => existsSync(file));
}

function previewId(entry: GalleryEntry): string {
  if (entry.id !== undefined && entry.id.trim() !== "") return entry.id.trim();
  return entry.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "site";
}
