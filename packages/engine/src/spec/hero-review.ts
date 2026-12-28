/**
 * Fresh-eyes review of the first screen before later sections are built.
 * Adapted from Hallmark (Nutlope / Together AI, MIT).
 * The pass looks at the hero alone and returns ship or fix, with at most
 * five concrete findings.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { think } from "../ai/think.ts";
import { validateJson, type JsonSchema } from "../ai/schema-validate.ts";

export const HERO_REVIEW_REL = ".hitchhiker/qa/hero-review.json";

export interface HeroReviewFinding {
  check: "headline" | "signature" | "layout";
  detail: string;
}

export interface HeroReview {
  verdict: "ship" | "fix";
  findings: HeroReviewFinding[];
}

export interface HeroReviewRequest {
  projectDir: string;
  shot: string;
  headline: string;
  brand: string;
}

const HERO_SCHEMA: JsonSchema = {
  type: "object",
  required: ["verdict", "findings"],
  properties: {
    verdict: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        required: ["check", "detail"],
        properties: {
          check: { type: "string" },
          detail: { type: "string" },
        },
      },
    },
  },
};

export function readHeroReview(value: unknown): HeroReview {
  const errors = validateJson(value, HERO_SCHEMA);
  if (errors.length > 0) throw new Error("The hero review was not usable.");
  if (typeof value !== "object" || value === null) throw new Error("The hero review was not usable.");
  const record = value as { verdict?: unknown; findings?: unknown };
  const verdict = record.verdict === "ship" || record.verdict === "fix" ? record.verdict : null;
  if (verdict === null || !Array.isArray(record.findings)) throw new Error("The hero review was not usable.");
  const findings: HeroReviewFinding[] = [];
  for (const row of record.findings.slice(0, 5)) {
    if (typeof row !== "object" || row === null) continue;
    const item = row as { check?: unknown; detail?: unknown };
    const check = item.check === "headline" || item.check === "signature" || item.check === "layout" ? item.check : null;
    if (check === null || typeof item.detail !== "string" || item.detail.trim() === "") continue;
    findings.push({ check, detail: item.detail.trim() });
  }
  return { verdict: findings.length > 0 && verdict === "ship" ? "fix" : verdict, findings };
}

export function writeHeroReview(projectDir: string, review: HeroReview): void {
  const file = path.join(projectDir, HERO_REVIEW_REL);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(review, null, 2)}\n`, "utf8");
}

/** Isolated first-screen review. Later sections wait until this ships. */
export async function reviewHeroFreshEyes(
  req: HeroReviewRequest,
  fake?: (req: HeroReviewRequest) => Promise<HeroReview>,
): Promise<HeroReview> {
  if (fake !== undefined) {
    const review = readHeroReview(await fake(req));
    writeHeroReview(req.projectDir, review);
    return review;
  }
  const result = await think(
    {
      task: "hero-review",
      schema: HERO_SCHEMA,
      input: JSON.stringify({
        headline: req.headline,
        brand: req.brand,
        checks: [
          "The headline says something only this brand could say.",
          "The brand signature is visible.",
          "The layout does not read as a generic template.",
        ],
        note: "Review the first screen alone. Return ship or fix and at most five concrete findings.",
      }),
      images: req.shot === "" ? [] : [req.shot],
      effort: "high",
    },
    { projectDir: req.projectDir },
  );
  const review = readHeroReview(result.value);
  writeHeroReview(req.projectDir, review);
  return review;
}
