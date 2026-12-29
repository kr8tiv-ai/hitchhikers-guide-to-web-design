/**
 * Spec 036b Part 11. Accepted corrections become regression lessons.
 * Lessons never write DESIGN.md. Taste rules stay owner-confirmed.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GUIDE_LESSONS } from "./guide-lessons.ts";

export const LESSONS_JSON_REL = ".hitchhiker/lessons/lessons.json";
export const LESSONS_MD_REL = "docs/LESSONS-LEARNED.md";
export const LESSONS_PROMPT_CAP = 3;

export interface LessonRecord {
  id: string;
  route: string;
  sectionId: string;
  ruleId: string;
  sectionKind: string;
  note: string;
  hard: boolean;
  forwardClip: string;
  reverseClip: string;
  beforeEvidence: string;
  afterEvidence: string;
  at: string;
}

export interface AcceptCorrectionRequest {
  route: string;
  sectionId: string;
  ruleId: string;
  sectionKind: string;
  note: string;
  hard: boolean;
  forwardClip: string;
  reverseClip: string;
  beforeEvidence: string;
  afterEvidence: string;
}

export interface LessonCheck {
  route: string;
  sectionId: string;
  ruleId: string;
  status: string;
}

export interface LessonHit {
  lessonId: string;
  ruleId: string;
  blocking: boolean;
  reason: string;
}

function posix(rel: string): string {
  return rel.replaceAll("\\", "/");
}

function copyInto(projectDir: string, lessonId: string, rel: string, name: string): string {
  if (rel.trim() === "") return "";
  const source = path.join(projectDir, rel);
  const destRel = posix(path.join(".hitchhiker", "lessons", lessonId, name));
  const dest = path.join(projectDir, destRel);
  mkdirSync(path.dirname(dest), { recursive: true });
  if (existsSync(source)) copyFileSync(source, dest);
  return destRel;
}

export function readLessons(projectDir: string): LessonRecord[] {
  const file = path.join(projectDir, LESSONS_JSON_REL);
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { lessons?: LessonRecord[] };
    return Array.isArray(raw.lessons) ? raw.lessons : [];
  } catch {
    return [];
  }
}

function writeMarkdown(projectDir: string, lessons: readonly LessonRecord[]): void {
  const lines = ["# Lessons learned", "", "Accepted corrections. Taste rules stay in DESIGN.md only after the owner confirms them.", ""];
  for (const lesson of lessons) {
    lines.push(`## ${lesson.sectionId} ${lesson.ruleId}`, "", lesson.note, "");
    lines.push(`- Route: ${lesson.route}`);
    lines.push(`- Forward: ${lesson.forwardClip}`);
    lines.push(`- Reverse: ${lesson.reverseClip}`);
    lines.push("");
  }
  const file = path.join(projectDir, LESSONS_MD_REL);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${lines.join("\n")}\n`, "utf8");
}

export async function acceptCorrection(projectDir: string, request: AcceptCorrectionRequest): Promise<LessonRecord> {
  const note = request.note.trim();
  if (note === "" || !note.includes(".")) throw new Error("Write one sentence saying what was wrong and what fixed it.");
  const existing = readLessons(projectDir);
  const id = `lesson-${existing.length + 1}`;
  const ext = (rel: string, fallback: string): string => {
    const found = path.extname(rel);
    return found === "" ? fallback : found;
  };
  const saved: LessonRecord = {
    id,
    route: request.route,
    sectionId: request.sectionId,
    ruleId: request.ruleId,
    sectionKind: request.sectionKind,
    note,
    hard: request.hard,
    forwardClip: copyInto(projectDir, id, request.forwardClip, `forward${ext(request.forwardClip, ".webm")}`),
    reverseClip: copyInto(projectDir, id, request.reverseClip, `reverse${ext(request.reverseClip, ".webm")}`),
    beforeEvidence: copyInto(projectDir, id, request.beforeEvidence, `before${ext(request.beforeEvidence, ".png")}`),
    afterEvidence: copyInto(projectDir, id, request.afterEvidence, `after${ext(request.afterEvidence, ".png")}`),
    at: new Date().toISOString(),
  };
  const lessons = [...existing, saved];
  const json = path.join(projectDir, LESSONS_JSON_REL);
  mkdirSync(path.dirname(json), { recursive: true });
  writeFileSync(json, `${JSON.stringify({ lessons }, null, 2)}\n`, "utf8");
  writeMarkdown(projectDir, lessons);
  return saved;
}

export function lessonsForRepair(
  projectDir: string,
  match: { ruleId?: string; sectionKind?: string },
): string {
  const project = readLessons(projectDir).filter((lesson) => {
    const rule = match.ruleId === undefined || match.ruleId === "" || lesson.ruleId === match.ruleId;
    const kind =
      match.sectionKind === undefined ||
      match.sectionKind === "" ||
      lesson.sectionKind === match.sectionKind ||
      lesson.sectionKind === "*";
    return rule || kind;
  });
  const guide = GUIDE_LESSONS.filter((lesson) => {
    const rule = match.ruleId === undefined || match.ruleId === "" || lesson.ruleId === match.ruleId;
    return rule;
  });
  const lines: string[] = [];
  for (const lesson of project.slice(-LESSONS_PROMPT_CAP)) {
    lines.push(`Lesson ${lesson.ruleId}: ${lesson.note}`);
  }
  if (lines.length < LESSONS_PROMPT_CAP) {
    for (const lesson of guide) {
      if (lines.length >= LESSONS_PROMPT_CAP) break;
      if (lines.some((line) => line.includes(lesson.note))) continue;
      lines.push(`Lesson ${lesson.ruleId}: ${lesson.note}`);
    }
  }
  return lines.join("\n");
}

export function recheckLessons(projectDir: string, checks: readonly LessonCheck[]): LessonHit[] {
  const lessons = readLessons(projectDir);
  const hits: LessonHit[] = [];
  for (const lesson of lessons) {
    const returned = checks.find(
      (check) =>
        check.route === lesson.route &&
        check.sectionId === lesson.sectionId &&
        check.ruleId === lesson.ruleId &&
        check.status === "fail",
    );
    if (returned === undefined) continue;
    hits.push({
      lessonId: lesson.id,
      ruleId: lesson.ruleId,
      blocking: lesson.hard,
      reason: `A previously fixed defect returned: ${lesson.note}`,
    });
  }
  return hits;
}

/** Spec 032 and Spec 035 call this after the owner accepts a repair or element edit. */
export async function onAcceptedCorrection(projectDir: string, request: AcceptCorrectionRequest): Promise<LessonRecord> {
  return acceptCorrection(projectDir, request);
}
