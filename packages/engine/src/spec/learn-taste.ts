/**
 * Owner correction-to-rule loop.
 * Adapted from Emil Kowalski's learn-taste skill (MIT).
 * A rule is written only after the owner confirms. The recorded change is
 * what the owner actually typed. Any guessed rationale is marked inferred.
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { approvedRevisionDigest, outputDigest } from "./build-revision.ts";
import { designLockMatches, relockDesignAfterOwnerCorrection } from "./design-lock.ts";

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
export const SECTION_REPAIR_HISTORY_REL = ".hitchhiker/qa/section-repairs.json";

export const SECTION_REPAIR_STATUSES = [
  "requested",
  "running",
  "repaired",
  "failed",
  "accepted",
  "reverted",
] as const;

export type SectionRepairStatus = (typeof SECTION_REPAIR_STATUSES)[number];

export interface SectionRepairEvidence {
  desktopShot: string;
  mobileShot: string;
  dimensions: Record<string, string>;
  outputDigest: string;
}

export interface SectionRepairRequest {
  id: string;
  sectionId: string;
  dimension: string;
  note: string;
  at: string;
  revision: string;
  outputDigest: string;
  status: SectionRepairStatus;
  promptId?: string;
  reason?: string;
  before?: SectionRepairEvidence;
  after?: SectionRepairEvidence;
  priorPause?: { at: string; after: string; reason?: string; composites?: string[] } | null;
  priorOutputDigest?: string;
}

interface RepairHistoryFile {
  requests: SectionRepairRequest[];
}

/** Record a targeted owner correction for one section. Passing sections stay untouched. */
export function recordSectionRepair(
  projectDir: string,
  request: { sectionId: string; dimension: string; note: string },
  at = new Date().toISOString(),
): SectionRepairRequest {
  const recorded: SectionRepairRequest = {
    id: newRepairId(),
    sectionId: request.sectionId.trim(),
    dimension: request.dimension.trim(),
    note: request.note.trim(),
    at,
    revision: safeRevision(projectDir),
    outputDigest: safeOutputDigest(projectDir),
    status: "requested",
  };
  if (recorded.sectionId === "" || recorded.note === "") {
    throw new Error("Name the section and write the correction.");
  }
  const history = readSectionRepairHistory(projectDir);
  history.push(recorded);
  writeRepairHistory(projectDir, history);
  writeLatestRepair(projectDir, recorded);
  offerTasteRule(
    projectDir,
    {
      sectionId: recorded.sectionId,
      dimension: recorded.dimension,
      note: recorded.note,
    },
    at,
  );
  return recorded;
}

export function readSectionRepairHistory(projectDir: string): SectionRepairRequest[] {
  const file = path.join(projectDir, SECTION_REPAIR_HISTORY_REL);
  if (existsSync(file)) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as RepairHistoryFile | SectionRepairRequest[];
      const rows = Array.isArray(raw) ? raw : Array.isArray(raw.requests) ? raw.requests : [];
      return rows.map((row, index) => normalizeRepair(row, index)).filter((row) => row !== null);
    } catch {
      return migrateLatestRepair(projectDir);
    }
  }
  return migrateLatestRepair(projectDir);
}

export function readSectionRepairLatest(projectDir: string): SectionRepairRequest | null {
  const file = path.join(projectDir, SECTION_REPAIR_REL);
  if (existsSync(file)) {
    try {
      const parsed = normalizeRepair(JSON.parse(readFileSync(file, "utf8")) as unknown, 0);
      if (parsed !== null) return parsed;
    } catch {
      // Fall through to history.
    }
  }
  const history = readSectionRepairHistory(projectDir);
  return history.at(-1) ?? null;
}

export function readSectionRepair(projectDir: string, id: string): SectionRepairRequest | null {
  const wanted = id.trim();
  if (wanted === "") return readSectionRepairLatest(projectDir);
  return readSectionRepairHistory(projectDir).find((row) => row.id === wanted) ?? null;
}

export function updateSectionRepair(
  projectDir: string,
  id: string,
  patch: Partial<SectionRepairRequest>,
): SectionRepairRequest {
  const history = readSectionRepairHistory(projectDir);
  const index = history.findIndex((row) => row.id === id);
  if (index < 0) throw new Error("That repair request is not on file.");
  const current = history[index];
  if (current === undefined) throw new Error("That repair request is not on file.");
  const next: SectionRepairRequest = { ...current, ...patch, id: current.id };
  history[index] = next;
  writeRepairHistory(projectDir, history);
  const latest = history.at(-1);
  if (latest !== undefined) writeLatestRepair(projectDir, latest);
  return next;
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
 * When the lock matched before the write, DESIGN.md is re-locked in the
 * same step and the lock records that the change came from a confirmed
 * owner correction. When the lock did not match, the lock stays as it was.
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
  const lockMatched = designLockMatches(projectDir);
  const designPath = path.join(projectDir, "DESIGN.md");
  const current = existsSync(designPath) ? readFileSync(designPath, "utf8") : "# Design\n";
  const next = appendDont(current, line);
  writeFileSync(designPath, next.endsWith("\n") ? next : `${next}\n`, "utf8");
  writeFileSync(path.join(projectDir, LEARN_TASTE_PENDING_REL), `${JSON.stringify({ saved: true, line }, null, 2)}\n`, "utf8");
  if (lockMatched) relockDesignAfterOwnerCorrection(projectDir);
  return line;
}

function appendDont(design: string, line: string): string {
  const heading = /^## Do's and Don'ts[ \t]*$/m;
  if (!heading.test(design)) {
    return `${design.trimEnd()}\n\n## Do's and Don'ts\n\n${line}\n`;
  }
  return design.replace(heading, (match) => `${match}\n\n${line}`);
}

function newRepairId(): string {
  return `repair-${randomBytes(6).toString("hex")}`;
}

function safeRevision(projectDir: string): string {
  try {
    return approvedRevisionDigest(projectDir);
  } catch {
    return "";
  }
}

function safeOutputDigest(projectDir: string): string {
  try {
    return outputDigest(projectDir);
  } catch {
    return "";
  }
}

function writeRepairHistory(projectDir: string, requests: readonly SectionRepairRequest[]): void {
  const file = path.join(projectDir, SECTION_REPAIR_HISTORY_REL);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ requests }, null, 2)}\n`, "utf8");
}

function writeLatestRepair(projectDir: string, request: SectionRepairRequest): void {
  const file = path.join(projectDir, SECTION_REPAIR_REL);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(request, null, 2)}\n`, "utf8");
}

function migrateLatestRepair(projectDir: string): SectionRepairRequest[] {
  const latest = readAliasOnly(projectDir);
  return latest === null ? [] : [latest];
}

function readAliasOnly(projectDir: string): SectionRepairRequest | null {
  const file = path.join(projectDir, SECTION_REPAIR_REL);
  if (!existsSync(file)) return null;
  try {
    return normalizeRepair(JSON.parse(readFileSync(file, "utf8")) as unknown, 0);
  } catch {
    return null;
  }
}

function normalizeRepair(raw: unknown, index: number): SectionRepairRequest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const sectionId = typeof row.sectionId === "string" ? row.sectionId.trim() : "";
  const note = typeof row.note === "string" ? row.note.trim() : "";
  if (sectionId === "" || note === "") return null;
  const status = isRepairStatus(row.status) ? row.status : "requested";
  const id =
    typeof row.id === "string" && row.id.trim() !== ""
      ? row.id.trim()
      : `repair-legacy-${index + 1}`;
  const request: SectionRepairRequest = {
    id,
    sectionId,
    dimension: typeof row.dimension === "string" ? row.dimension.trim() : "",
    note,
    at: typeof row.at === "string" && row.at.trim() !== "" ? row.at : new Date(0).toISOString(),
    revision: typeof row.revision === "string" ? row.revision : "",
    outputDigest: typeof row.outputDigest === "string" ? row.outputDigest : "",
    status,
  };
  if (typeof row.promptId === "string" && row.promptId.trim() !== "") request.promptId = row.promptId.trim();
  if (typeof row.reason === "string" && row.reason.trim() !== "") request.reason = row.reason.trim();
  const before = asEvidence(row.before);
  const after = asEvidence(row.after);
  if (before !== undefined) request.before = before;
  if (after !== undefined) request.after = after;
  if (row.priorPause === null) request.priorPause = null;
  else if (typeof row.priorPause === "object" && row.priorPause !== null) {
    const pause = row.priorPause as { at?: unknown; after?: unknown; reason?: unknown; composites?: unknown };
    if (typeof pause.at === "string" && typeof pause.after === "string") {
      request.priorPause = {
        at: pause.at,
        after: pause.after,
        ...(typeof pause.reason === "string" ? { reason: pause.reason } : {}),
        ...(Array.isArray(pause.composites)
          ? { composites: pause.composites.filter((item): item is string => typeof item === "string") }
          : {}),
      };
    }
  }
  if (typeof row.priorOutputDigest === "string") request.priorOutputDigest = row.priorOutputDigest;
  return request;
}

function asEvidence(raw: unknown): SectionRepairEvidence | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const row = raw as Record<string, unknown>;
  const dimensions: Record<string, string> = {};
  if (typeof row.dimensions === "object" && row.dimensions !== null) {
    for (const [key, value] of Object.entries(row.dimensions as Record<string, unknown>)) {
      if (typeof value === "string") dimensions[key] = value;
    }
  }
  return {
    desktopShot: typeof row.desktopShot === "string" ? row.desktopShot : "",
    mobileShot: typeof row.mobileShot === "string" ? row.mobileShot : "",
    dimensions,
    outputDigest: typeof row.outputDigest === "string" ? row.outputDigest : "",
  };
}

function isRepairStatus(value: unknown): value is SectionRepairStatus {
  return typeof value === "string" && (SECTION_REPAIR_STATUSES as readonly string[]).includes(value);
}
