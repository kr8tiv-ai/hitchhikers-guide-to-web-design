/**
 * Four hand-picked gallery sites from the curated pool.
 * Interview answers, taste traits, and Love / Not for me reactions
 * change the next four. Too few matches fall back to a diverse set.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { GalleryEntry } from "./schemas.ts";

export const TAILORED_REL = ".hitchhiker/tailored-gallery.json";
export const TAILORED_SIZE = 4;

export type TailoredReaction = "love" | "not-for-me";

export interface TailoredAnswer {
  id: string;
  value?: string;
  text?: string;
}

export interface TailoredReactionRow {
  url: string;
  reaction: TailoredReaction;
}

export interface TailoredState {
  round: number;
  shown: string[];
  reactions: TailoredReactionRow[];
  skipped: boolean;
  continued: boolean;
  picks: string[];
}

export interface TailoredCard {
  entry: GalleryEntry;
  title: string;
  description: string;
  previewId: string;
  href: string;
}

export function emptyTailored(): TailoredState {
  return { round: 0, shown: [], reactions: [], skipped: false, continued: false, picks: [] };
}

export function readTailored(projectDir: string): TailoredState {
  const file = path.join(projectDir, TAILORED_REL);
  if (!existsSync(file)) return emptyTailored();
  try {
    return parseTailored(JSON.parse(readFileSync(file, "utf8"))) ?? emptyTailored();
  } catch {
    return emptyTailored();
  }
}

export function writeTailored(projectDir: string, state: TailoredState): TailoredState {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, TAILORED_REL), `${JSON.stringify(state, null, 2)}\n`, "utf8");
  return state;
}

export function galleryPreviewRel(id: string): string {
  return `galleries/previews/${id}.jpg`;
}

export function pickTailoredFour(
  pack: readonly GalleryEntry[],
  input: {
    answers?: readonly TailoredAnswer[];
    traits?: readonly string[];
    reactions?: readonly TailoredReactionRow[];
    seen?: readonly string[];
  } = {},
): GalleryEntry[] {
  const seen = new Set(input.seen ?? []);
  const reactions = input.reactions ?? [];
  const loved = new Set(reactions.filter((row) => row.reaction === "love").map((row) => row.url));
  const rejected = new Set(reactions.filter((row) => row.reaction === "not-for-me").map((row) => row.url));
  const lovedTraits = traitsFrom(pack, loved);
  const rejectedTraits = traitsFrom(pack, rejected);
  const query = queryFromAnswers(input.answers ?? [], input.traits ?? []);
  const open = pack.filter((entry) => !seen.has(entry.url) && !rejected.has(entry.url));
  const scored = open
    .map((entry) => ({ entry, score: scoreEntry(entry, query, lovedTraits, rejectedTraits) }))
    .sort((left, right) => right.score - left.score || left.entry.name.localeCompare(right.entry.name));
  const matched = scored.filter((row) => row.score > 0).map((row) => row.entry);
  const pool = matched.length >= TAILORED_SIZE ? matched : diverseFallback(open.length > 0 ? open : pack, seen);
  const picked: GalleryEntry[] = [];
  const families = new Set<string>();
  for (const entry of pool) {
    if (picked.length >= TAILORED_SIZE) break;
    const family = entry.family ?? entry.styleWorld;
    if (families.has(family) && picked.length < TAILORED_SIZE - 1 && pool.length > TAILORED_SIZE) continue;
    picked.push(entry);
    families.add(family);
  }
  for (const entry of pool) {
    if (picked.length >= TAILORED_SIZE) break;
    if (!picked.includes(entry)) picked.push(entry);
  }
  return picked.slice(0, TAILORED_SIZE);
}

export function tailoredCards(entries: readonly GalleryEntry[]): TailoredCard[] {
  return entries.map((entry) => {
    const title = entry.name;
    const description = cardDescription(entry);
    return {
      entry,
      title,
      description,
      previewId: entry.id ?? slug(entry.name),
      href: entry.url,
    };
  });
}

export function dealTailored(
  state: TailoredState,
  pack: readonly GalleryEntry[],
  input: {
    answers?: readonly TailoredAnswer[];
    traits?: readonly string[];
  } = {},
): { state: TailoredState; cards: GalleryEntry[] } {
  if (state.skipped || state.continued) return { state, cards: [] };
  const cards = pickTailoredFour(pack, {
    ...(input.answers === undefined ? {} : { answers: input.answers }),
    ...(input.traits === undefined ? {} : { traits: input.traits }),
    reactions: state.reactions,
    seen: state.shown,
  });
  const shown = [...state.shown];
  for (const card of cards) {
    if (!shown.includes(card.url)) shown.push(card.url);
  }
  return {
    state: { ...state, round: state.round + 1, shown },
    cards,
  };
}

export function recordTailoredReaction(state: TailoredState, url: string, reaction: TailoredReaction): TailoredState {
  const reactions = state.reactions.filter((row) => row.url !== url);
  reactions.push({ url, reaction });
  return { ...state, reactions };
}

export function skipTailored(state: TailoredState): TailoredState {
  return { ...state, skipped: true, continued: false };
}

export function continueTailored(state: TailoredState): TailoredState {
  const loved = state.reactions.filter((row) => row.reaction === "love").map((row) => row.url);
  return { ...state, continued: true, picks: loved };
}

export function rejectedTailored(state: TailoredState): string[] {
  return state.reactions.filter((row) => row.reaction === "not-for-me").map((row) => row.url);
}

function queryFromAnswers(answers: readonly TailoredAnswer[], traits: readonly string[]): {
  text: string;
  industry: string;
  style: string;
} {
  const text = answers
    .map((answer) => `${answer.value ?? ""} ${answer.text ?? ""}`)
    .join(" ")
    .toLowerCase();
  let industry = "";
  if (/\b(?:farm|farmland|land|real estate|property|costa rica)\b/.test(text)) industry = "real estate";
  else if (/\b(?:shop|store|ecommerce|e-commerce)\b/.test(text)) industry = "e-commerce";
  else if (/\b(?:saas|software|app)\b/.test(text)) industry = "saas";
  else if (/\b(?:hotel|travel|resort)\b/.test(text)) industry = "restaurant-hotel";
  else if (/\b(?:fashion|beauty)\b/.test(text)) industry = "fashion";
  let style = "";
  if (traits.includes("bold") || /\bbold\b/.test(text)) style = "playful";
  else if (traits.includes("type") || /\beditorial\b/.test(text)) style = "editorial";
  else if (traits.includes("dark")) style = "minimal-luxury";
  else if (traits.includes("calm") || traits.includes("natural") || /\bcalm\b/.test(text)) style = "minimal-luxury";
  return { text: `${text} ${traits.join(" ")}`.trim(), industry, style };
}

function scoreEntry(
  entry: GalleryEntry,
  query: { text: string; industry: string; style: string },
  lovedTraits: ReadonlySet<string>,
  rejectedTraits: ReadonlySet<string>,
): number {
  let score = 0;
  if (query.industry !== "" && entry.industry === query.industry) score += 8;
  if (query.style !== "" && entry.styleWorld === query.style) score += 4;
  const hay = haystack(entry);
  for (const word of query.text.split(/\s+/).filter((item) => item.length > 3)) {
    if (hay.includes(word)) score += 1;
  }
  for (const trait of lovedTraits) {
    if (hay.includes(trait)) score += 3;
  }
  for (const trait of rejectedTraits) {
    if (hay.includes(trait)) score -= 4;
  }
  if (query.text.includes("calm") && (entry.motionLevel ?? 5) <= 4) score += 2;
  if (query.text.includes("motion") && (entry.motionLevel ?? 5) >= 6) score += 2;
  if (query.text.includes("dark") && (entry.styleTags ?? []).includes("dark")) score += 3;
  if (query.text.includes("light") && (entry.styleTags ?? []).includes("light")) score += 3;
  return score;
}

function diverseFallback(pack: readonly GalleryEntry[], seen: ReadonlySet<string>): GalleryEntry[] {
  const open = pack.filter((entry) => !seen.has(entry.url));
  const byFamily = new Map<string, GalleryEntry[]>();
  for (const entry of open) {
    const family = entry.family ?? "open";
    const list = byFamily.get(family) ?? [];
    list.push(entry);
    byFamily.set(family, list);
  }
  const picked: GalleryEntry[] = [];
  for (const list of byFamily.values()) {
    const first = list[0];
    if (first !== undefined) picked.push(first);
    if (picked.length >= TAILORED_SIZE * 2) break;
  }
  for (const entry of open) {
    if (picked.length >= TAILORED_SIZE * 2) break;
    if (!picked.includes(entry)) picked.push(entry);
  }
  return picked;
}

function traitsFrom(pack: readonly GalleryEntry[], urls: ReadonlySet<string>): Set<string> {
  const traits = new Set<string>();
  for (const entry of pack) {
    if (!urls.has(entry.url)) continue;
    if (entry.family) traits.add(entry.family);
    if (entry.styleWorld) traits.add(entry.styleWorld);
    if (entry.industry) traits.add(entry.industry);
    for (const tag of entry.styleTags ?? []) traits.add(tag);
  }
  return traits;
}

function haystack(entry: GalleryEntry): string {
  return [
    entry.name,
    entry.industry,
    entry.styleWorld,
    entry.family ?? "",
    entry.why ?? "",
    entry.noted,
    ...(entry.styleTags ?? []),
  ]
    .join(" ")
    .toLowerCase();
}

function cardDescription(entry: GalleryEntry): string {
  const why = (entry.why ?? "").trim();
  if (why !== "" && why.toLowerCase() !== entry.name.toLowerCase()) return why;
  const noted = entry.noted.trim();
  if (noted !== "" && noted.toLowerCase() !== entry.name.toLowerCase()) return noted;
  return `${entry.name} uses a ${entry.family ?? entry.styleWorld} layout.`;
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "site";
}

function parseTailored(value: unknown): TailoredState | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.round !== "number" || !Array.isArray(record.shown) || !Array.isArray(record.reactions)) return null;
  return {
    round: record.round,
    shown: record.shown.filter((item): item is string => typeof item === "string"),
    reactions: record.reactions.flatMap((item) => {
      if (typeof item !== "object" || item === null) return [];
      const row = item as Record<string, unknown>;
      if (typeof row.url !== "string") return [];
      if (row.reaction !== "love" && row.reaction !== "not-for-me") return [];
      return [{ url: row.url, reaction: row.reaction }];
    }),
    skipped: record.skipped === true,
    continued: record.continued === true,
    picks: Array.isArray(record.picks) ? record.picks.filter((item): item is string => typeof item === "string") : [],
  };
}
