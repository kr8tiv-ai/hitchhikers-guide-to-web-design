/**
 * Changing an earlier answer marks later dependent answers for review
 * and leaves a one-sentence note.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const REVIEW_NOTE = "A later answer may need a look because this one changed.";

const DEPENDENTS: Readonly<Record<string, readonly string[]>> = {
  "Q-01": ["Q-04", "Q-04a"],
  "Q-02": ["Q-03", "Q-05", "Q-06", "Q-07", "Q-09", "Q-10"],
  "Q-03": ["Q-15"],
  "Q-04": ["Q-13", "Q-17", "Q-19", "Q-23"],
  "Q-05": ["Q-06", "Q-07", "Q-09"],
  "Q-06": ["Q-08", "Q-09"],
  "Q-07": ["Q-09", "Q-10", "Q-20"],
  "Q-09": ["Q-11"],
  "Q-10": ["Q-09"],
  "Q-11": ["Q-11a", "Q-09"],
  "Q-12": ["Q-12a"],
  "Q-13": ["Q-23"],
  "Q-14": ["Q-15", "Q-16", "Q-18"],
  "Q-15": ["Q-16"],
  "Q-16": ["Q-17"],
  "Q-21": ["Q-22"],
  "Q-22": ["Q-22a"],
};

export interface AnswerReview {
  changedId: string;
  ids: string[];
  note: string;
}

function reviewPath(projectDir: string): string {
  return path.join(projectDir, ".hitchhiker", "answer-review.json");
}

export function dependentIds(changedId: string): string[] {
  return [...(DEPENDENTS[changedId] ?? [])];
}

export function markDependentsForReview(projectDir: string, changedId: string, _nextValue: string): AnswerReview {
  const ids = dependentIds(changedId);
  const review: AnswerReview = { changedId, ids, note: REVIEW_NOTE };
  const dir = path.join(projectDir, ".hitchhiker");
  mkdirSync(dir, { recursive: true });
  writeFileSync(reviewPath(projectDir), `${JSON.stringify(review, null, 2)}\n`, "utf8");
  return review;
}

export function readAnswerReview(projectDir: string): AnswerReview | null {
  const file = reviewPath(projectDir);
  if (!existsSync(file)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.changedId !== "string" || !Array.isArray(record.ids) || typeof record.note !== "string") {
      return null;
    }
    return {
      changedId: record.changedId,
      ids: record.ids.filter((id): id is string => typeof id === "string"),
      note: record.note,
    };
  } catch {
    return null;
  }
}
