/**
 * Prepare four gallery sites from interview answers and taste.
 * Offline runs score the curated pool. A live run may ask Grok to pick ids.
 */

import { think } from "../ai/think.ts";
import type { GalleryEntry } from "./schemas.ts";
import { loadFacts } from "./suggest.ts";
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

export function answersFromProject(projectDir: string): TailoredAnswer[] {
  return loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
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
  const picks = pickTailoredFour(pack, { answers, traits: taste.traits });
  const state = readTailored(projectDir);
  if (state.round === 0) {
    writeTailored(projectDir, {
      ...emptyTailored(),
      round: 1,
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
  if (process.env.HH_LIVE === undefined || process.env.HH_LIVE === "") return null;
  const catalog = pack.slice(0, 80).map((entry) => ({
    id: entry.id ?? entry.name,
    name: entry.name,
    industry: entry.industry,
    style: entry.styleWorld,
    why: entry.why ?? entry.noted,
  }));
  try {
    const result = await think<{ ids: string[] }>(
      {
        task: "gallery-match",
        effort: "xhigh",
        input: JSON.stringify({ answers, traits, catalog }),
        schema: {
          type: "object",
          required: ["ids"],
          properties: { ids: { type: "array", items: { type: "string" } } },
        },
      },
      { projectDir },
    );
    const ids = Array.isArray(result.value.ids) ? result.value.ids : [];
    const picked = ids
      .map((id) => pack.find((entry) => (entry.id ?? entry.name) === id))
      .filter((entry): entry is GalleryEntry => entry !== undefined);
    return picked.length === 4 ? picked : null;
  } catch {
    return null;
  }
}
