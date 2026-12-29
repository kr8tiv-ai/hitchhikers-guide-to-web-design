/**
 * Spec 036b Part 13. Failed and warning checks become repair targets.
 * Required skipped checks never count as passes.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { CompDimension, CompFault } from "./comp-gate.ts";

export const SCENE_REVIEW_REL = ".hitchhiker/qa/scene-review.json";

export interface SceneReviewCheck {
  required: boolean;
  applicable: boolean;
  revision: string;
  outputDigest: string;
  route: string;
  sectionId: string;
  viewport: string;
  dimension: CompDimension | string;
  status: "pending" | "pass" | "fail" | "skipped" | "not-applicable" | "warn";
  reason: string;
  evidence: string;
  measured: string;
  expected: string;
  fix: string;
  blocking: boolean;
  ruleId: string;
}

export interface SceneReviewReport {
  revision: string;
  outputDigest: string;
  checks: SceneReviewCheck[];
}

export interface RepairTarget extends CompFault {
  route: string;
  measured: string;
  evidence: string;
  ruleId: string;
}

export function repairTargetsFromChecks(checks: readonly SceneReviewCheck[]): RepairTarget[] {
  const targets: RepairTarget[] = [];
  for (const check of checks) {
    if (check.status !== "fail" && check.status !== "warn" && check.status !== "skipped") continue;
    if (check.status === "skipped" && !check.required) continue;
    const dimension = (
      ["composition", "spacing", "typography", "lighting", "color", "motion", "responsiveness"] as const
    ).includes(check.dimension as CompDimension)
      ? (check.dimension as CompDimension)
      : "composition";
    targets.push({
      view: check.viewport,
      area: check.sectionId,
      fault: check.reason === "" ? check.ruleId : check.reason,
      expected: check.expected,
      fix: check.fix,
      blocking: check.blocking || (check.required && check.status === "skipped"),
      dimension,
      sectionId: check.sectionId,
      route: check.route,
      measured: check.measured,
      evidence: check.evidence,
      ruleId: check.ruleId,
    });
  }
  return targets;
}

export function readSceneReviewReport(projectDir: string): SceneReviewReport | null {
  const file = path.join(projectDir, SCENE_REVIEW_REL);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as SceneReviewReport;
  } catch {
    return null;
  }
}

export function sceneReviewEvidenceHolds(projectDir: string, revision: string, digest: string): boolean {
  const report = readSceneReviewReport(projectDir);
  if (report === null) return true;
  if (report.revision !== "" && revision !== "" && report.revision !== revision) return false;
  if (report.outputDigest !== "" && digest !== "" && report.outputDigest !== digest) return false;
  return sceneReviewHolds(report);
}

export function sceneReviewHolds(report: SceneReviewReport): boolean {
  if (report.checks.length === 0) return false;
  for (const check of report.checks) {
    if (check.revision !== "" && check.revision !== report.revision) return false;
    if (check.outputDigest !== "" && report.outputDigest !== "" && check.outputDigest !== report.outputDigest) {
      return false;
    }
    if (check.status === "fail" || check.status === "pending") return false;
    if (check.required && check.applicable && check.status !== "pass" && check.status !== "warn") return false;
    if (check.required && !check.applicable && check.status !== "not-applicable" && check.status !== "pass") {
      return false;
    }
  }
  return true;
}
