/**
 * Spec 036b Part 12. Four-pass review protocol for each revision.
 * Pass 3 is answered by a person. The engine does not grade it.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const REVIEW_PROTOCOL_REL = ".hitchhiker/qa/review-protocol.json";

export type ReviewPassStatus = "pending" | "pass" | "fail" | "skipped" | "not-applicable";

export interface ReviewPass {
  status: ReviewPassStatus;
  reason: string;
}

export interface ReviewRecordings {
  forward: string;
  reverse: string;
}

export interface ReviewProtocol {
  revision: string;
  motionRequired: boolean;
  recordings: ReviewRecordings;
  passes: {
    movement: ReviewPass;
    composition: ReviewPass;
    comprehension: ReviewPass;
    resilience: ReviewPass;
  };
  comprehensionAnswers?: {
    does: string;
    tryFree: string;
    click: string;
  };
  reviewed?: boolean;
}

export function writeReviewProtocol(projectDir: string, protocol: ReviewProtocol): ReviewProtocol {
  const file = path.join(projectDir, REVIEW_PROTOCOL_REL);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(protocol, null, 2)}\n`, "utf8");
  return protocol;
}

export function readReviewProtocol(projectDir: string): ReviewProtocol | null {
  const file = path.join(projectDir, REVIEW_PROTOCOL_REL);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ReviewProtocol;
  } catch {
    return null;
  }
}

export function saveComprehensionAnswers(
  projectDir: string,
  answers: { does: string; tryFree: string; click: string },
): ReviewProtocol | null {
  const current = readReviewProtocol(projectDir);
  if (current === null) return null;
  const next: ReviewProtocol = {
    ...current,
    comprehensionAnswers: answers,
    passes: {
      ...current.passes,
      comprehension: { status: "pass", reason: "The owner answered the five-second questions." },
    },
  };
  return writeReviewProtocol(projectDir, next);
}

export function markRevisionReviewed(projectDir: string): { ok: boolean; reason: string } {
  const current = readReviewProtocol(projectDir);
  if (current === null) return { ok: false, reason: "No review protocol is stored for this revision." };
  if (current.motionRequired && (current.recordings.forward === "" || current.recordings.reverse === "")) {
    return { ok: false, reason: "Motion is required and no forward and reverse recording exists." };
  }
  writeReviewProtocol(projectDir, { ...current, reviewed: true });
  return { ok: true, reason: "" };
}

export function defaultReviewProtocol(revision: string, motionRequired: boolean): ReviewProtocol {
  return {
    revision,
    motionRequired,
    recordings: { forward: "", reverse: "" },
    passes: {
      movement: { status: "pending", reason: "Confirm the movement reads before polish." },
      composition: { status: "pending", reason: "Compare the built scene with the approved reference." },
      comprehension: { status: "pending", reason: "Answer the five-second questions." },
      resilience: { status: "pending", reason: "Run the viewport, scroll, resilience, link, performance, and type gates." },
    },
  };
}

interface DesignGateCheck {
  ruleId?: string;
  status?: string;
  level?: string;
  required?: boolean;
  reason?: string;
}

interface DesignGateReportFile {
  hold?: boolean;
  checks?: DesignGateCheck[];
}

/** Pass 4 reads the Spec 036a site-design report. A required skip is not a pass. */
export function resiliencePassFromDesignReport(report: DesignGateReportFile | null): ReviewPass {
  if (report === null || !Array.isArray(report.checks) || report.checks.length === 0) {
    return { status: "pending", reason: "Run the viewport, scroll, resilience, link, performance, and type gates." };
  }
  const skipped = report.checks.find((check) => check.required !== false && check.status === "skipped");
  if (skipped !== undefined) {
    return {
      status: "skipped",
      reason: skipped.reason?.trim() || "A required viewport or resilience check was skipped.",
    };
  }
  const failed = report.checks.find(
    (check) => check.status === "fail" && check.level !== "warn" && check.required !== false,
  );
  if (failed !== undefined || report.hold === false) {
    return {
      status: "fail",
      reason: failed?.reason?.trim() || "The viewport and resilience gates did not hold.",
    };
  }
  return { status: "pass", reason: "Viewport, scroll, resilience, link, performance, and type gates hold." };
}

export function applyDesignGateResilience(projectDir: string): ReviewProtocol | null {
  const current = readReviewProtocol(projectDir);
  if (current === null) return null;
  const file = path.join(projectDir, ".hitchhiker", "qa", "SITE-DESIGN-GATES.json");
  let report: DesignGateReportFile | null = null;
  if (existsSync(file)) {
    try {
      report = JSON.parse(readFileSync(file, "utf8")) as DesignGateReportFile;
    } catch {
      report = null;
    }
  }
  return writeReviewProtocol(projectDir, {
    ...current,
    passes: { ...current.passes, resilience: resiliencePassFromDesignReport(report) },
  });
}
