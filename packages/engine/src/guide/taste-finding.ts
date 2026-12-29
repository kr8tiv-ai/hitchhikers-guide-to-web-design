/**
 * Taste finding. Four rounds of two looks. Each choice writes taste traits
 * that the gallery match and the branding kit read.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const TASTE_REL = ".hitchhiker/taste.json";
export const TASTE_ROUNDS = 4;

export type TasteChoice = "left" | "right" | "both" | "neither" | "skip";

export interface TasteSide {
  id: string;
  label: string;
  caption: string;
  kind: "still" | "video";
  previewId: string;
  traits: string[];
}

export interface TasteRound {
  index: number;
  prompt: string;
  left: TasteSide;
  right: TasteSide;
}

export interface TastePick {
  round: number;
  choice: TasteChoice;
  note: string;
}

export interface TasteState {
  round: number;
  picks: TastePick[];
  traits: string[];
  skipped: boolean;
  done: boolean;
  assumed: boolean;
}

const ROUNDS: readonly TasteRound[] = [
  {
    index: 1,
    prompt: "Do you like this one or this one?",
    left: {
      id: "calm-nature",
      label: "A · Quiet and spacious",
      caption: "Soft light, lots of open space, calm type",
      kind: "still",
      previewId: "olson-kundig",
      traits: ["calm", "natural", "spacious", "light"],
    },
    right: {
      id: "bold-lively",
      label: "B · Bold and lively",
      caption: "Strong color, big type, more movement",
      kind: "video",
      previewId: "poolsuite",
      traits: ["bold", "lively", "color", "motion"],
    },
  },
  {
    index: 2,
    prompt: "Do you like this one or this one?",
    left: {
      id: "bright-airy",
      label: "A · Bright and airy",
      caption: "Paper white, open margins, quiet contrast",
      kind: "still",
      previewId: "kinfolk",
      traits: ["light", "airy", "paper"],
    },
    right: {
      id: "dark-moody",
      label: "B · Dark and moody",
      caption: "Deep ground, one bright accent, night light",
      kind: "still",
      previewId: "lando-norris",
      traits: ["dark", "moody", "contrast"],
    },
  },
  {
    index: 3,
    prompt: "Do you like this one or this one?",
    left: {
      id: "photo-led",
      label: "A · Photo led",
      caption: "A full picture carries the first screen",
      kind: "still",
      previewId: "synchronized-studio",
      traits: ["photo", "landscape", "full-bleed"],
    },
    right: {
      id: "type-led",
      label: "B · Type led",
      caption: "The headline is the picture",
      kind: "still",
      previewId: "pangram-pangram",
      traits: ["type", "editorial", "serif"],
    },
  },
  {
    index: 4,
    prompt: "Do you like this one or this one?",
    left: {
      id: "still-page",
      label: "A · Still and quiet",
      caption: "The page holds still after it appears",
      kind: "still",
      previewId: "aeon",
      traits: ["still", "calm-motion"],
    },
    right: {
      id: "moving-page",
      label: "B · Slow movement",
      caption: "Pictures drift and the page keeps a gentle pace",
      kind: "video",
      previewId: "lusion",
      traits: ["motion", "scroll", "drift"],
    },
  },
];

export function tasteRounds(): TasteRound[] {
  return ROUNDS.map((round) => ({
    ...round,
    left: { ...round.left, traits: [...round.left.traits] },
    right: { ...round.right, traits: [...round.right.traits] },
  }));
}

export function emptyTaste(): TasteState {
  return { round: 1, picks: [], traits: [], skipped: false, done: false, assumed: false };
}

export function readTaste(projectDir: string): TasteState {
  const file = path.join(projectDir, TASTE_REL);
  if (!existsSync(file)) return emptyTaste();
  try {
    return parseTaste(JSON.parse(readFileSync(file, "utf8"))) ?? emptyTaste();
  } catch {
    return emptyTaste();
  }
}

export function writeTaste(projectDir: string, state: TasteState): TasteState {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, TASTE_REL), `${JSON.stringify(state, null, 2)}\n`, "utf8");
  return state;
}

export function currentTasteRound(state: TasteState): TasteRound | null {
  if (state.done || state.skipped) return null;
  return tasteRounds().find((round) => round.index === state.round) ?? null;
}

export function applyTasteChoice(state: TasteState, choice: TasteChoice, note = ""): TasteState {
  if (state.done) return state;
  if (choice === "skip") {
    return {
      round: TASTE_ROUNDS,
      picks: [...state.picks, { round: state.round, choice, note: note.trim() }],
      traits: state.traits.length > 0 ? state.traits : ["calm", "natural", "spacious"],
      skipped: true,
      done: true,
      assumed: state.traits.length === 0,
    };
  }
  const round = currentTasteRound(state);
  if (round === null) return state;
  const traits = new Set(state.traits);
  if (choice === "left") for (const trait of round.left.traits) traits.add(trait);
  if (choice === "right") for (const trait of round.right.traits) traits.add(trait);
  if (choice === "both") {
    for (const trait of round.left.traits) traits.add(trait);
    for (const trait of round.right.traits) traits.add(trait);
  }
  const picks = [...state.picks, { round: state.round, choice, note: note.trim() }];
  const nextRound = state.round + 1;
  const done = nextRound > TASTE_ROUNDS;
  return {
    round: done ? TASTE_ROUNDS : nextRound,
    picks,
    traits: [...traits],
    skipped: false,
    done,
    assumed: false,
  };
}

export function tasteSummary(state: TasteState): string {
  if (state.traits.length === 0) return "Taste is not set yet.";
  return state.traits.slice(0, 4).join(", ");
}

function parseTaste(value: unknown): TasteState | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.round !== "number") return null;
  if (!Array.isArray(record.picks) || !Array.isArray(record.traits)) return null;
  return {
    round: record.round,
    picks: record.picks.filter(isPick),
    traits: record.traits.filter((item): item is string => typeof item === "string"),
    skipped: record.skipped === true,
    done: record.done === true,
    assumed: record.assumed === true,
  };
}

function isPick(value: unknown): value is TastePick {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.round === "number" && typeof record.choice === "string";
}
