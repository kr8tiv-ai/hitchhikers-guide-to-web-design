/**
 * Owner correction-to-rule loop.
 * Adapted from Emil Kowalski's learn-taste skill (MIT).
 * A rule is written only after the owner confirms. The recorded change is
 * what the owner actually typed. Any guessed rationale is marked inferred.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const LEARN_TASTE_PENDING_REL = ".hitchhiker/qa/learn-taste-pending.json";

export interface TasteCorrection {
  sectionId: string;
  dimension: string;
  note: string;
  inferred?: string;
}

export interface PendingTasteRule {
  correction: TasteCorrection;
  offeredAt: string;
}

export const SECTION_REPAIR_REL = ".hitchhiker/qa/section-repair.json";

export interface SectionRepairRequest {
  sectionId: string;
  dimension: string;
  note: string;
  at: string;
}

/** Record a targeted owner correction for one section. Passing sections stay untouched. */
export function recordSectionRepair(
  projectDir: string,
  request: { sectionId: string; dimension: string; note: string },
  at = new Date().toISOString(),
): SectionRepairRequest {
  const recorded: SectionRepairRequest = {
    sectionId: request.sectionId.trim(),
    dimension: request.dimension.trim(),
    note: request.note.trim(),
    at,
  };
  if (recorded.sectionId === "" || recorded.note === "") {
    throw new Error("Name the section and write the correction.");
  }
  const file = path.join(projectDir, SECTION_REPAIR_REL);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(recorded, null, 2)}\n`, "utf8");
  offerTasteRule(projectDir, {
    sectionId: recorded.sectionId,
    dimension: recorded.dimension,
    note: recorded.note,
  }, at);
  return recorded;
}

export function offerTasteRule(projectDir: string, correction: TasteCorrection, at = new Date().toISOString()): PendingTasteRule {
  const pending: PendingTasteRule = {
    correction: {
      sectionId: correction.sectionId.trim(),
      dimension: correction.dimension.trim(),
      note: correction.note.trim(),
      ...(correction.inferred === undefined || correction.inferred.trim() === ""
        ? {}
        : { inferred: correction.inferred.trim() }),
    },
    offeredAt: at,
  };
  const file = path.join(projectDir, LEARN_TASTE_PENDING_REL);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(pending, null, 2)}\n`, "utf8");
  return pending;
}

export function readPendingTasteRule(projectDir: string): PendingTasteRule | null {
  const file = path.join(projectDir, LEARN_TASTE_PENDING_REL);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as PendingTasteRule;
    if (typeof raw?.correction?.note !== "string" || raw.correction.note.trim() === "") return null;
    return raw;
  } catch {
    return null;
  }
}

/**
 * Write the confirmed correction into DESIGN.md.
 * confirmed must be true. The note is stored as the owner wrote it.
 */
export function confirmTasteRule(projectDir: string, confirmed: boolean): string {
  if (!confirmed) throw new Error("Confirm the DESIGN.md rule before it is saved.");
  const pending = readPendingTasteRule(projectDir);
  if (pending === null) throw new Error("There is no correction waiting to become a rule.");
  const note = pending.correction.note;
  const dimension = pending.correction.dimension === "" ? "layout" : pending.correction.dimension;
  const section = pending.correction.sectionId === "" ? "page" : pending.correction.sectionId;
  const inferred =
    pending.correction.inferred === undefined
      ? ""
      : ` Inferred rationale: ${pending.correction.inferred}`;
  const line = `- Owner correction (${section}, ${dimension}): ${note}.${inferred}`;
  const designPath = path.join(projectDir, "DESIGN.md");
  const current = existsSync(designPath) ? readFileSync(designPath, "utf8") : "# Design\n";
  const next = appendDont(current, line);
  writeFileSync(designPath, next.endsWith("\n") ? next : `${next}\n`, "utf8");
  writeFileSync(path.join(projectDir, LEARN_TASTE_PENDING_REL), `${JSON.stringify({ saved: true, line }, null, 2)}\n`, "utf8");
  return line;
}

function appendDont(design: string, line: string): string {
  const heading = /^## Do's and Don'ts[ \t]*$/m;
  if (!heading.test(design)) {
    return `${design.trimEnd()}\n\n## Do's and Don'ts\n\n${line}\n`;
  }
  return design.replace(heading, (match) => `${match}\n\n${line}`);
}
