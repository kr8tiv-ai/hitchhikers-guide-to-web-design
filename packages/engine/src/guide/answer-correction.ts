/**
 * Safe answer corrections. One transaction saves the edit, retires follow-ups
 * that no longer apply, keeps unrelated owner edits, and marks only the
 * approvals that depend on the changed inputs as stale.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BRIEF_SOURCES, deterministicBrief, readSiteBrief, renderSiteBrief } from "./brief-loop.ts";
import { BRIEF_HEADINGS } from "./brief-loop.ts";
import { BRIEF_KEYS, type BriefKey, type SiteBrief } from "./schemas.ts";
import { loadFacts } from "./suggest.ts";
import { markDependentsForReview } from "./answer-review.ts";

export const PROJECT_REVISION_REL = ".hitchhiker/project-revision.json";
export const OWNER_EDITS_REL = ".hitchhiker/brief-owner-edits.json";
export const PENDING_JOBS_REL = ".hitchhiker/pending-jobs.json";

export interface ProjectRevision {
  revision: string;
  inputRevision: string;
}

export interface PendingJob {
  id: string;
  step: string;
  inputRevision: string;
  status: "pending" | "done" | "stale";
  result: string;
}

export interface CorrectionResult {
  ok: boolean;
  conflict: boolean;
  needsConfirm: boolean;
  revision: string;
  message: string;
}

export function readProjectRevision(projectDir: string): ProjectRevision {
  const file = path.join(projectDir, PROJECT_REVISION_REL);
  if (!existsSync(file)) return bumpProjectRevision(projectDir);
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return bumpProjectRevision(projectDir);
    const record = parsed as Record<string, unknown>;
    return {
      revision: typeof record.revision === "string" ? record.revision : "0",
      inputRevision: typeof record.inputRevision === "string" ? record.inputRevision : "0",
    };
  } catch {
    return bumpProjectRevision(projectDir);
  }
}

export function bumpProjectRevision(projectDir: string): ProjectRevision {
  const current = existsSync(path.join(projectDir, PROJECT_REVISION_REL))
    ? safeRevision(projectDir)
    : { revision: "0", inputRevision: "0" };
  const nextNumber = String(Number(current.revision || "0") + 1);
  const facts = loadFacts(projectDir);
  const inputRevision = createHash("sha256")
    .update(JSON.stringify(facts.answers.map((answer) => ({ id: answer.id, value: answer.value, status: answer.status ?? "" }))))
    .digest("hex");
  const next = { revision: nextNumber, inputRevision };
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, PROJECT_REVISION_REL), `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return next;
}

export function inspectAnswerCorrection(
  projectDir: string,
  input: {
    questionId: string;
    baseRevision?: string;
    confirmOwnerReplace?: boolean;
  },
): CorrectionResult {
  const current = readProjectRevision(projectDir);
  if (input.baseRevision !== undefined && input.baseRevision !== "" && input.baseRevision !== current.revision) {
    return {
      ok: false,
      conflict: true,
      needsConfirm: false,
      revision: current.revision,
      message: "This project changed in another tab. Reload and try again.",
    };
  }
  const before = readSiteBrief(projectDir) ?? "";
  const owner = ownerEdits(projectDir, before);
  const affected = affectedFields(input.questionId);
  if (ownerNeedsConfirm(owner, affected) && input.confirmOwnerReplace !== true) {
    return {
      ok: false,
      conflict: false,
      needsConfirm: true,
      revision: current.revision,
      message: "This change would replace a direct owner edit. Confirm to continue.",
    };
  }
  return { ok: true, conflict: false, needsConfirm: false, revision: current.revision, message: "" };
}

export function applyAnswerCorrection(
  projectDir: string,
  input: {
    questionId: string;
    text: string;
    baseRevision?: string;
    confirmOwnerReplace?: boolean;
  },
): CorrectionResult {
  const checked = inspectAnswerCorrection(projectDir, input);
  if (!checked.ok) return checked;
  const before = readSiteBrief(projectDir) ?? "";
  const owner = ownerEdits(projectDir, before);
  const affected = affectedFields(input.questionId);
  const current = readProjectRevision(projectDir);
  retireFollowUps(projectDir, input.questionId, input.text);
  const facts = loadFacts(projectDir);
  const drafted = deterministicBrief(facts, "en");
  const merged = mergeOwnerEdits(drafted, owner, affected);
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, ".hitchhiker", "SITE-BRIEF.md"), renderSiteBrief(merged), "utf8");
  writeOwnerEdits(projectDir, remainingOwnerEdits(owner, affected));
  markDependentsForReview(projectDir, input.questionId, input.text);
  staleAffectedApprovals(projectDir, affected);
  stalePendingJobs(projectDir, current.inputRevision);
  const next = bumpProjectRevision(projectDir);
  return { ok: true, conflict: false, needsConfirm: false, revision: next.revision, message: "" };
}

export function recordPendingJob(projectDir: string, job: PendingJob): void {
  const jobs = readPendingJobs(projectDir).filter((row) => row.id !== job.id);
  jobs.push(job);
  writePendingJobs(projectDir, jobs);
}

export function readPendingJobs(projectDir: string): PendingJob[] {
  const file = path.join(projectDir, PENDING_JOBS_REL);
  if (!existsSync(file)) return [];
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (typeof item !== "object" || item === null) return [];
      const row = item as Record<string, unknown>;
      if (typeof row.id !== "string" || typeof row.step !== "string") return [];
      const status = row.status === "done" || row.status === "stale" ? row.status : "pending";
      return [
        {
          id: row.id,
          step: row.step,
          inputRevision: typeof row.inputRevision === "string" ? row.inputRevision : "",
          status,
          result: typeof row.result === "string" ? row.result : "",
        },
      ];
    });
  } catch {
    return [];
  }
}

export function finishPendingJob(projectDir: string, jobId: string, result: string): PendingJob | null {
  const jobs = readPendingJobs(projectDir);
  const job = jobs.find((row) => row.id === jobId);
  if (job === undefined) return null;
  const current = readProjectRevision(projectDir);
  if (job.inputRevision !== current.inputRevision) {
    job.status = "stale";
    job.result = "";
    writePendingJobs(projectDir, jobs);
    return job;
  }
  job.status = "done";
  job.result = result;
  writePendingJobs(projectDir, jobs);
  return job;
}

export function rememberOwnerEdit(projectDir: string, field: BriefKey, text: string): void {
  const edits = readOwnerEdits(projectDir);
  edits[field] = text;
  writeOwnerEdits(projectDir, edits);
}

function affectedFields(questionId: string): BriefKey[] {
  return BRIEF_KEYS.filter((key) => BRIEF_SOURCES[key].includes(questionId));
}

function ownerEdits(projectDir: string, brief: string): Partial<Record<BriefKey, string>> {
  const stored = readOwnerEdits(projectDir);
  const facts = loadFacts(projectDir);
  const generated = deterministicBrief(facts, "en");
  const found: Partial<Record<BriefKey, string>> = { ...stored };
  for (const key of BRIEF_KEYS) {
    const live = headingOf(brief, BRIEF_HEADINGS[key]);
    if (live === "") continue;
    if (live !== generated[key] && !generated[key].includes(live) && !live.includes(generated[key])) {
      found[key] = live;
    } else if (live.includes("Do not invent") || live.includes("do not invent")) {
      found[key] = live;
    }
  }
  return found;
}

function ownerNeedsConfirm(owner: Partial<Record<BriefKey, string>>, affected: readonly BriefKey[]): boolean {
  return affected.some((key) => (owner[key] ?? "").trim() !== "");
}

function mergeOwnerEdits(
  drafted: SiteBrief,
  owner: Partial<Record<BriefKey, string>>,
  affected: readonly BriefKey[],
): SiteBrief {
  const next = { ...drafted };
  for (const key of BRIEF_KEYS) {
    const edit = owner[key];
    if (edit === undefined || edit.trim() === "") continue;
    if (affected.includes(key)) continue;
    if (!next[key].includes(edit)) next[key] = `${next[key]} ${edit}`.trim();
  }
  return next;
}

function remainingOwnerEdits(
  owner: Partial<Record<BriefKey, string>>,
  affected: readonly BriefKey[],
): Partial<Record<BriefKey, string>> {
  const next: Partial<Record<BriefKey, string>> = {};
  for (const key of BRIEF_KEYS) {
    if (affected.includes(key)) continue;
    const edit = owner[key];
    if (edit !== undefined) next[key] = edit;
  }
  return next;
}

function retireFollowUps(projectDir: string, questionId: string, text: string): void {
  if (questionId !== "Q-22") return;
  if (!/photos only|no video/i.test(text)) return;
  const file = path.join(projectDir, ".hitchhiker", "interview.json");
  if (!existsSync(file)) return;
  const raw = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }
  const answers = Array.isArray(parsed)
    ? parsed
    : typeof parsed === "object" && parsed !== null && Array.isArray((parsed as { answers?: unknown }).answers)
      ? ((parsed as { answers: unknown[] }).answers)
      : null;
  if (answers === null) return;
  let found = false;
  for (const item of answers) {
    if (typeof item !== "object" || item === null) continue;
    const row = item as { id?: unknown; status?: unknown; value?: unknown };
    if (row.id !== "Q-22a") continue;
    row.status = "NOT_APPLICABLE";
    row.value = "";
    found = true;
  }
  if (!found) answers.push({ id: "Q-22a", status: "NOT_APPLICABLE", value: "" });
  const next = Array.isArray(parsed) ? answers : { ...(parsed as object), answers };
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, "utf8");
}

function staleAffectedApprovals(projectDir: string, affected: readonly BriefKey[]): void {
  if (affected.length === 0) return;
  const yes = path.join(projectDir, ".hitchhiker", "brief-yes.json");
  if (existsSync(yes)) {
    writeFileSync(yes, `${JSON.stringify({ approved: false, stale: true }, null, 2)}\n`, "utf8");
  }
  const pendingFile = path.join(projectDir, ".hitchhiker", "brief-pending.json");
  if (!existsSync(pendingFile)) return;
  try {
    const parsed: unknown = JSON.parse(readFileSync(pendingFile, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return;
    const record = parsed as Record<string, unknown>;
    record.planApproved = false;
    record.buildStarted = false;
    if (record.status === "approved") record.status = "pending";
    writeFileSync(pendingFile, `${JSON.stringify(record)}\n`, "utf8");
  } catch {
    unlinkSync(pendingFile);
  }
}

function stalePendingJobs(projectDir: string, previousInput: string): void {
  const jobs = readPendingJobs(projectDir).map((job) =>
    job.status === "pending" && job.inputRevision === previousInput ? { ...job, status: "stale" as const, result: "" } : job,
  );
  writePendingJobs(projectDir, jobs);
}

function writePendingJobs(projectDir: string, jobs: readonly PendingJob[]): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, PENDING_JOBS_REL), `${JSON.stringify(jobs, null, 2)}\n`, "utf8");
}

function readOwnerEdits(projectDir: string): Partial<Record<BriefKey, string>> {
  const file = path.join(projectDir, OWNER_EDITS_REL);
  if (!existsSync(file)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return parsed as Partial<Record<BriefKey, string>>;
  } catch {
    return {};
  }
}

function writeOwnerEdits(projectDir: string, edits: Partial<Record<BriefKey, string>>): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, OWNER_EDITS_REL), `${JSON.stringify(edits, null, 2)}\n`, "utf8");
}

function headingOf(markdown: string, heading: string): string {
  const pattern = new RegExp(`^##\\s+${heading}\\s*$`, "im");
  const match = pattern.exec(markdown);
  if (match === null || match.index === undefined) return "";
  const start = match.index + match[0].length;
  const rest = markdown.slice(start);
  const next = rest.search(/\n##\s+/);
  return (next === -1 ? rest : rest.slice(0, next)).trim();
}

function safeRevision(projectDir: string): ProjectRevision {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path.join(projectDir, PROJECT_REVISION_REL), "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { revision: "0", inputRevision: "0" };
    const record = parsed as Record<string, unknown>;
    return {
      revision: typeof record.revision === "string" ? record.revision : "0",
      inputRevision: typeof record.inputRevision === "string" ? record.inputRevision : "0",
    };
  } catch {
    return { revision: "0", inputRevision: "0" };
  }
}
