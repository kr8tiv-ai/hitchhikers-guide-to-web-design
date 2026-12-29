/**
 * Approved-revision digest, separate export/build/verify records, and
 * per-prompt invalidation. Timestamps, transient ids, and unapproved
 * alternatives stay out of the digest.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadQueue } from "../queue-file.ts";
import { playwrightBrowsersCache } from "../tool-install/plan.ts";
import { fileContentHash, hashBlueprintInput } from "./blueprint-cache.ts";
import { BLUEPRINT_LAYERS_REL, readBlueprintLayers } from "./blueprint-layers.ts";
import { transitionMotionKey } from "./blueprint-motion.ts";
import { compsWaiting } from "./comps.ts";
import { designLockMatches } from "./design-lock.ts";
import { designReadyForBuild } from "./design-stages.ts";
import { listOwnerReferences } from "./owner-references.ts";
import {
  blueprintsReadyForExport,
  lockedBlueprintHashesHold,
  readBlueprints,
  sceneApprovalHolds,
  seamApprovalHolds,
} from "./scene-blueprints.ts";
import { readSectionLineup } from "./section-lineup.ts";
import { visualTargetOf } from "./site-prompts.ts";
import { resolveSiteOutputDir, siteOutputReady } from "./site-output.ts";
import { readVisualIdentity } from "./visual-identity.ts";
import { sceneReviewEvidenceHolds } from "./repair-targets.ts";

export const BUILD_REVISION_REL = ".hitchhiker/build-revision.json";
export const LAST_GOOD_OUTPUT_REL = ".hitchhiker/last-good-output";
export const CHROMIUM_INSTALL = "pnpm exec playwright install chromium";

const SPEC_MD_REL = "spec/SPEC.md";
const SPEC_DESIGN_REL = "spec/DESIGN.md";
const SPEC_STACK_REL = "spec/STACK.md";
const SPEC_LAYERS_JSON_REL = "spec/LAYERS.json";
const SPEC_LAYERS_MD_REL = "spec/LAYERS.md";
const SPEC_PROMPTS_DIR = "spec/prompts";

export interface BuildRevisionRecord {
  exported: string;
  queued: string;
  built: string;
  verified: string;
  outputDigest: string;
  outputDir: string;
  generation: number;
  taskHashes: Record<string, string>;
  builtTaskHashes: Record<string, string>;
}

export type SiteBuildStatus =
  | "missing-approvals"
  | "ready"
  | "running"
  | "paused"
  | "failed"
  | "pending-checks"
  | "built"
  | "verified"
  | "older";

export interface SiteBuildView {
  status: SiteBuildStatus;
  canBuild: boolean;
  olderRevision: boolean;
  previewLabel: string;
  missingApprovals: string[];
  verified: boolean;
  nextLabel: string;
  exported: string;
  built: string;
}

type ChromiumProbe = () => boolean;
type CandidateQaHook = (projectDir: string) => void;

let chromiumProbe: ChromiumProbe | null = null;
let candidateQaHook: CandidateQaHook | null = null;
const chromiumProbes = new Map<string, ChromiumProbe>();
const candidateQaHooks = new Map<string, CandidateQaHook>();

function projectKey(projectDir: string): string {
  return path.resolve(projectDir);
}

export function setChromiumProbe(probe: ChromiumProbe | null, projectDir?: string): void {
  if (projectDir !== undefined) {
    const key = projectKey(projectDir);
    if (probe === null) chromiumProbes.delete(key);
    else chromiumProbes.set(key, probe);
    return;
  }
  chromiumProbe = probe;
}

export function setCandidateQaHook(hook: CandidateQaHook | null, projectDir?: string): void {
  if (projectDir !== undefined) {
    const key = projectKey(projectDir);
    if (hook === null) candidateQaHooks.delete(key);
    else candidateQaHooks.set(key, hook);
    return;
  }
  candidateQaHook = hook;
}

export function runCandidateQaHook(projectDir: string): void {
  const hook = candidateQaHooks.get(projectKey(projectDir)) ?? candidateQaHook;
  hook?.(projectDir);
}

export function chromiumProbeInjected(projectDir?: string): boolean {
  if (projectDir !== undefined && chromiumProbes.has(projectKey(projectDir))) return true;
  return chromiumProbe !== null;
}

export function isBlueprintProject(projectDir: string): boolean {
  if (existsSync(path.join(projectDir, SPEC_MD_REL))) return true;
  const doc = readBlueprints(projectDir);
  if (doc.sections.some((section) => section.candidates.length > 0 || section.approved !== undefined)) return true;
  return doc.seams.some((seam) => seam.candidates.length > 0 || seam.approved !== undefined);
}

function emptyRevision(): BuildRevisionRecord {
  return {
    exported: "",
    queued: "",
    built: "",
    verified: "",
    outputDigest: "",
    outputDir: "",
    generation: 0,
    taskHashes: {},
    builtTaskHashes: {},
  };
}

export function readBuildRevision(projectDir: string): BuildRevisionRecord {
  const file = path.join(projectDir, BUILD_REVISION_REL);
  if (!existsSync(file)) return emptyRevision();
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<BuildRevisionRecord>;
    return {
      exported: typeof raw.exported === "string" ? raw.exported : "",
      queued: typeof raw.queued === "string" ? raw.queued : "",
      built: typeof raw.built === "string" ? raw.built : "",
      verified: typeof raw.verified === "string" ? raw.verified : "",
      outputDigest: typeof raw.outputDigest === "string" ? raw.outputDigest : "",
      outputDir: typeof raw.outputDir === "string" ? raw.outputDir : "",
      generation: typeof raw.generation === "number" ? raw.generation : 0,
      taskHashes: isStringMap(raw.taskHashes) ? raw.taskHashes : {},
      builtTaskHashes: isStringMap(raw.builtTaskHashes) ? raw.builtTaskHashes : {},
    };
  } catch {
    return emptyRevision();
  }
}

export function writeBuildRevision(projectDir: string, record: BuildRevisionRecord): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, BUILD_REVISION_REL), `${JSON.stringify(record, null, 2)}\n`, "utf8");
}

function isStringMap(value: unknown): value is Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((item) => typeof item === "string");
}

function stable(value: unknown): string {
  return JSON.stringify(value);
}

/** Stable digest of the approved design revision that export, build, and preview share. */
export function approvedRevisionDigest(projectDir: string): string {
  const lineup = readSectionLineup(projectDir).map((section) => ({
    id: section.id,
    title: section.title,
    purpose: section.purpose,
  }));
  const doc = readBlueprints(projectDir);
  const scenes = doc.sections
    .filter((section) => section.approved !== undefined && sceneApprovalHolds(projectDir, section))
    .map((section) => ({
      id: section.id,
      title: section.title,
      purpose: section.purpose,
      sha256: section.approved?.sha256 ?? "",
      file: section.approved?.file ?? "",
    }));
  const seams = doc.seams
    .filter((seam) => seam.approved !== undefined && seamApprovalHolds(projectDir, seam))
    .map((seam) => ({
      from: seam.from,
      to: seam.to,
      kind: seam.approved?.kind ?? "video",
      sha256: seam.approved?.sha256 ?? "",
      file: seam.approved?.file ?? "",
      prompt: seam.prompt,
      motion: seam.motion ?? null,
    }));
  const identity = readVisualIdentity(projectDir);
  const identityPart =
    identity === null
      ? null
      : {
          sha256: identity.sha256,
          sourceHeroFile: identity.sourceHeroFile,
          sourceHeroSha256: identity.sourceHeroSha256,
          palette: identity.palette,
          lighting: identity.lighting,
          materials: identity.materials,
          camera: identity.camera,
          motion: identity.motion,
          texture: identity.texture,
          contrast: identity.contrast,
        };
  const refs = listOwnerReferences(projectDir).map((ref) => ({
    file: ref.file,
    role: ref.role,
    notes: ref.notes,
    sha256: ref.sha256,
  }));
  let layers = "";
  try {
    layers = stable(readBlueprintLayers(projectDir));
  } catch {
    layers = fileContentHash(projectDir, BLUEPRINT_LAYERS_REL);
  }
  return hashBlueprintInput([
    "approved-revision-v1",
    stable(lineup),
    stable(scenes),
    stable(seams),
    stable(identityPart),
    stable(refs),
    layers,
    transitionMotionKey(doc.transitionMotion),
    doc.mode,
    fileContentHash(projectDir, "DESIGN.md"),
    fileContentHash(projectDir, ".hitchhiker/research/STACK-DECISION.md"),
    fileContentHash(projectDir, ".hitchhiker/SITE-BRIEF.md"),
  ]);
}

const REQUIRED_EXPORT_FILES = [SPEC_MD_REL, SPEC_DESIGN_REL, SPEC_STACK_REL, SPEC_LAYERS_JSON_REL, SPEC_LAYERS_MD_REL] as const;

export function exportFilesHold(projectDir: string): boolean {
  for (const rel of REQUIRED_EXPORT_FILES) {
    if (!existsSync(path.join(projectDir, rel))) return false;
  }
  const prompts = path.join(projectDir, SPEC_PROMPTS_DIR);
  let names: string[] = [];
  try {
    names = readdirSync(prompts).filter((name) => name.endsWith(".md"));
  } catch {
    return false;
  }
  if (names.length === 0) return false;
  const docForPrompts = readBlueprints(projectDir);
  for (const section of docForPrompts.sections) {
    if (!names.some((name) => name.endsWith(`-${section.id}.md`))) return false;
  }
  for (const seam of docForPrompts.seams) {
    if (!names.some((name) => name.endsWith(`-${seam.from}-to-${seam.to}.md`))) return false;
  }
  if (!lockedBlueprintHashesHold(projectDir)) return false;
  let spec = "";
  try {
    spec = readFileSync(path.join(projectDir, SPEC_MD_REL), "utf8");
  } catch {
    return false;
  }
  const doc = readBlueprints(projectDir);
  for (const section of doc.sections) {
    if (!sceneApprovalHolds(projectDir, section) || section.approved === undefined) return false;
    if (!spec.includes(section.approved.sha256)) return false;
  }
  for (const seam of doc.seams) {
    if (!seamApprovalHolds(projectDir, seam) || seam.approved === undefined) return false;
    if (!spec.includes(seam.approved.sha256)) return false;
  }
  const record = readBuildRevision(projectDir);
  if (record.exported === "") return true;
  return record.exported === approvedRevisionDigest(projectDir);
}

export function recordExportedRevision(projectDir: string): BuildRevisionRecord {
  const current = readBuildRevision(projectDir);
  const digest = approvedRevisionDigest(projectDir);
  const next = { ...current, exported: digest };
  writeBuildRevision(projectDir, next);
  return next;
}

export function outputDigest(projectDir: string): string {
  const resolved = resolveSiteOutputDir(projectDir);
  if (!siteOutputReady(projectDir)) return "";
  const hash = createHash("sha256");
  const walk = (dir: string, prefix: string): void => {
    let names: string[] = [];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const abs = path.join(dir, name);
      const rel = prefix === "" ? name : `${prefix}/${name}`;
      let info;
      try {
        info = statSync(abs);
      } catch {
        continue;
      }
      if (info.isDirectory()) {
        walk(abs, rel);
        continue;
      }
      if (!info.isFile()) continue;
      hash.update(rel);
      hash.update("\0");
      hash.update(readFileSync(abs));
      hash.update("\0");
    }
  };
  walk(resolved.abs, "");
  return hash.digest("hex");
}

interface PromptFacts {
  id: string;
  text: string;
  route?: string;
  sectionId?: string;
  seam?: { from: string; to: string };
  sections: string[];
  visual: boolean;
  assembly: boolean;
}

function readPromptText(projectDir: string, promptId: string): string {
  try {
    return readFileSync(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`), "utf8");
  } catch {
    return "";
  }
}

function promptFacts(projectDir: string, promptId: string, text = readPromptText(projectDir, promptId)): PromptFacts {
  const title = /^title:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? "";
  const route = /^Route:\s*(\S+)/m.exec(text)?.[1];
  const requirements = (/^Requirements:\s*(.+)$/m.exec(text)?.[1] ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
  const target = visualTargetOf({ title, requirements, ...(route === undefined ? {} : { route }) });
  const sections: string[] = [];
  const scene = /reference\/scenes\/([a-z0-9-]+)\//.exec(text)?.[1];
  if (scene !== undefined) sections.push(scene);
  if (target?.sectionId !== undefined) sections.push(target.sectionId);
  const seamTitle = /(?:^|\n)#\s+(?:\d+\s+)?([a-z0-9-]+)\s+to\s+([a-z0-9-]+)/m.exec(text);
  const seam =
    seamTitle?.[1] !== undefined && seamTitle[2] !== undefined ? { from: seamTitle[1], to: seamTitle[2] } : undefined;
  if (seam !== undefined) {
    sections.push(seam.from, seam.to);
  }
  const unique = [...new Set(sections)];
  const visual = unique.length > 0 || target !== null || /Scene blueprint:/.test(text);
  const assembly =
    target?.route !== undefined ||
    /once-over|assemble|qa|review the built|sweep/i.test(title) ||
    (visual && unique.length === 0);
  return {
    id: promptId,
    text,
    ...(target?.route === undefined ? {} : { route: target.route }),
    ...(target?.sectionId === undefined ? {} : { sectionId: target.sectionId }),
    ...(seam === undefined ? {} : { seam }),
    sections: unique,
    visual,
    assembly,
  };
}

function sectionInput(projectDir: string, sectionId: string): string {
  const lineup = readSectionLineup(projectDir).find((section) => section.id === sectionId);
  const doc = readBlueprints(projectDir);
  const scene = doc.sections.find((section) => section.id === sectionId);
  return stable({
    id: sectionId,
    title: lineup?.title ?? scene?.title ?? "",
    purpose: lineup?.purpose ?? scene?.purpose ?? "",
    sha256: scene?.approved?.sha256 ?? "",
  });
}

function seamInput(projectDir: string, from: string, to: string): string {
  const seam = readBlueprints(projectDir).seams.find((item) => item.from === from && item.to === to);
  return stable({
    from,
    to,
    sha256: seam?.approved?.sha256 ?? "",
    kind: seam?.approved?.kind ?? "",
    prompt: seam?.prompt ?? "",
    motion: seam?.motion ?? null,
  });
}

function identityInput(projectDir: string): string {
  const identity = readVisualIdentity(projectDir);
  if (identity === null) return "";
  return stable({
    sha256: identity.sha256,
    hero: identity.sourceHeroSha256,
    palette: identity.palette,
    lighting: identity.lighting,
    materials: identity.materials,
    camera: identity.camera,
    motion: identity.motion,
    texture: identity.texture,
    contrast: identity.contrast,
  });
}

function globalInput(projectDir: string): string {
  return hashBlueprintInput([
    identityInput(projectDir),
    fileContentHash(projectDir, "DESIGN.md"),
    fileContentHash(projectDir, ".hitchhiker/research/STACK-DECISION.md"),
    fileContentHash(projectDir, BLUEPRINT_LAYERS_REL),
    stable(readSectionLineup(projectDir).map((section) => section.id)),
    transitionMotionKey(readBlueprints(projectDir).transitionMotion),
  ]);
}

function refsInput(projectDir: string): string {
  return stable(
    listOwnerReferences(projectDir).map((ref) => ({
      file: ref.file,
      role: ref.role,
      notes: ref.notes,
      sha256: ref.sha256,
    })),
  );
}

/** Hash only the inputs that affect one numbered prompt. */
export function computeTaskInputHash(projectDir: string, promptId: string, text?: string): string {
  const facts = promptFacts(projectDir, promptId, text);
  if (!facts.visual && facts.sections.length === 0 && facts.route === undefined) {
    return hashBlueprintInput([
      "setup",
      promptId,
      fileContentHash(projectDir, "DESIGN.md"),
      fileContentHash(projectDir, ".hitchhiker/research/STACK-DECISION.md"),
      fileContentHash(projectDir, ".hitchhiker/SITE-BRIEF.md"),
    ]);
  }
  if (facts.assembly || facts.route !== undefined) {
    const lineup = readSectionLineup(projectDir);
    return hashBlueprintInput([
      "assembly",
      promptId,
      globalInput(projectDir),
      stable(lineup.map((section) => sectionInput(projectDir, section.id))),
      stable(readBlueprints(projectDir).seams.map((seam) => seamInput(projectDir, seam.from, seam.to))),
      refsInput(projectDir),
    ]);
  }
  if (facts.seam !== undefined) {
    return hashBlueprintInput([
      "seam",
      facts.seam.from,
      facts.seam.to,
      sectionInput(projectDir, facts.seam.from),
      sectionInput(projectDir, facts.seam.to),
      seamInput(projectDir, facts.seam.from, facts.seam.to),
      globalInput(projectDir),
    ]);
  }
  const local = facts.sections.map((id) => sectionInput(projectDir, id));
  return hashBlueprintInput(["section", promptId, globalInput(projectDir), stable(local), refsInput(projectDir)]);
}

export function currentTaskHashes(projectDir: string): Record<string, string> {
  const dir = path.join(projectDir, ".hitchhiker", "prompts");
  const hashes: Record<string, string> = {};
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return hashes;
  }
  for (const name of names.sort()) {
    const id = /^(\d{3})\.md$/.exec(name)?.[1];
    if (id === undefined) continue;
    hashes[id] = computeTaskInputHash(projectDir, id);
  }
  return hashes;
}

/**
 * Tasks whose inputs changed since the last successful build.
 * A middle-section edit hits that section, adjacent seams, and assembly/QA.
 * Global identity or hero changes hit dependent work. Unchanged setup stays.
 */
export function invalidatedBuildTasks(projectDir: string): string[] {
  const record = readBuildRevision(projectDir);
  const current = currentTaskHashes(projectDir);
  const previous = Object.keys(record.builtTaskHashes).length > 0 ? record.builtTaskHashes : record.taskHashes;
  const digest = approvedRevisionDigest(projectDir);
  if (record.built !== "" && record.built === digest && siteOutputReady(projectDir)) return [];
  const ids = Object.keys(current).sort();
  if (record.built === "" || Object.keys(previous).length === 0) return ids;
  const changed: string[] = [];
  for (const id of ids) {
    if (previous[id] !== current[id]) changed.push(id);
  }
  return changed;
}

export function chromiumInstalled(projectDir?: string): boolean {
  if (projectDir !== undefined) {
    const scoped = chromiumProbes.get(projectKey(projectDir));
    if (scoped !== undefined) return scoped();
  }
  if (chromiumProbe !== null) return chromiumProbe();
  return probeChromiumCache();
}

function probeChromiumCache(): boolean {
  const cache = playwrightBrowsersCache(process.platform, process.env);
  let entries: string[] = [];
  try {
    entries = readdirSync(cache);
  } catch {
    return false;
  }
  const relatives =
    process.platform === "win32"
      ? ["chrome-win64/chrome.exe", "chrome-win/chrome.exe"]
      : process.platform === "darwin"
        ? ["chrome-mac/Chromium.app/Contents/MacOS/Chromium", "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium"]
        : ["chrome-linux64/chrome", "chrome-linux/chrome"];
  for (const entry of entries) {
    if (!entry.startsWith("chromium-") || entry.includes("headless")) continue;
    for (const relative of relatives) {
      if (existsSync(path.join(cache, entry, ...relative.split("/")))) return true;
    }
  }
  return false;
}

export function missingBuildApprovals(projectDir: string, brief = readBrief(projectDir)): string[] {
  const missing: string[] = [];
  if (!designLockMatches(projectDir)) missing.push("Lock DESIGN.md before the build.");
  if (isBlueprintProject(projectDir) && readSectionLineup(projectDir).length > 0 && !blueprintsReadyForExport(projectDir)) {
    missing.push("Approve every scene and every seam before the build.");
  }
  const gate = designReadyForBuild(projectDir, brief);
  if (!gate.ok && gate.reason.trim() !== "") missing.push(gate.reason);
  for (const item of compsWaiting(projectDir)) {
    const title = item.title.trim() === "" ? "This page" : item.title;
    const line = `Approve the ${item.label} sketch for ${title} (${item.route}) before the build.`;
    if (!missing.includes(line)) missing.push(line);
  }
  return missing;
}

function readBrief(projectDir: string): string {
  try {
    return readFileSync(path.join(projectDir, ".hitchhiker", "SITE-BRIEF.md"), "utf8");
  } catch {
    return "";
  }
}

function queueStatus(projectDir: string): SiteBuildStatus | null {
  try {
    if (!existsSync(path.join(projectDir, ".hitchhiker", "queue.json"))) return null;
    const queueRaw = JSON.parse(readFileSync(path.join(projectDir, ".hitchhiker", "queue.json"), "utf8")) as {
      pause?: unknown;
      items?: Array<{ status?: string }>;
    };
    if (queueRaw.pause !== undefined) return "paused";
    if (queueRaw.items?.some((item) => item.status === "running")) return "running";
    if (queueRaw.items?.some((item) => item.status === "failed")) return "failed";
  } catch {
    return null;
  }
  return null;
}

export function compareEvidenceHolds(projectDir: string, revision: string, digest: string): boolean {
  const dir = path.join(projectDir, ".hitchhiker", "qa");
  if (!existsSync(dir)) return false;
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((name) => /^blueprint-compare-.+\.json$/.test(name));
  } catch {
    return false;
  }
  if (names.length === 0) return false;
  let current = 0;
  for (const name of names) {
    let report: {
      revision?: string;
      outputDigest?: string;
      ready?: boolean;
      checks?: Array<{
        required?: boolean;
        applicable?: boolean;
        revision?: string;
        outputDigest?: string;
        status?: string;
      }>;
    };
    try {
      report = JSON.parse(readFileSync(path.join(dir, name), "utf8")) as typeof report;
    } catch {
      return false;
    }
    if (!Array.isArray(report.checks) || report.checks.length === 0) return false;
    const reportRevision = typeof report.revision === "string" ? report.revision : "";
    if (reportRevision !== "" && reportRevision !== revision) continue;
    if (reportRevision === "" || reportRevision !== revision) return false;
    if (
      typeof report.outputDigest === "string" &&
      report.outputDigest !== "" &&
      digest !== "" &&
      report.outputDigest !== digest
    ) {
      return false;
    }
    if (report.ready === false) return false;
    for (const check of report.checks) {
      if (typeof check.revision === "string" && check.revision !== "" && check.revision !== revision) return false;
      if (
        typeof check.outputDigest === "string" &&
        check.outputDigest !== "" &&
        digest !== "" &&
        check.outputDigest !== digest
      ) {
        return false;
      }
      if (check.status === "fail" || check.status === "pending") return false;
      if (check.required === true && check.applicable !== false && check.status !== "pass") return false;
    }
    current += 1;
  }
  if (current === 0) return false;
  return sceneReviewEvidenceHolds(projectDir, revision, digest);
}

export function readSiteBuildView(projectDir: string): SiteBuildView {
  const record = readBuildRevision(projectDir);
  const digest = isBlueprintProject(projectDir) ? approvedRevisionDigest(projectDir) : "";
  const missing = missingBuildApprovals(projectDir);
  const output = siteOutputReady(projectDir);
  const older = output && digest !== "" && (record.built === "" || record.built !== digest);
  let status: SiteBuildStatus = "ready";
  if (missing.length > 0) status = "missing-approvals";
  const queued = queueStatus(projectDir);
  if (queued !== null) status = queued;
  const evidence =
    !isBlueprintProject(projectDir) ||
    compareEvidenceHolds(projectDir, digest, record.outputDigest || outputDigest(projectDir));
  const verified =
    missing.length === 0 &&
    queued === null &&
    output &&
    record.verified !== "" &&
    record.verified === digest &&
    record.built === digest &&
    exportFilesHold(projectDir) &&
    evidence;
  if (verified) status = "verified";
  else if (queued === null && older) status = "older";
  else if (queued === null && output && record.built !== "" && (record.verified === "" || !evidence)) status = "pending-checks";
  else if (queued === null && output && record.built === digest) status = "built";
  const canBuild = missing.length === 0 && status !== "running";
  let nextLabel = "Build";
  if (verified) nextLabel = "Open live preview";
  else if (older || (output && record.built !== "" && record.built !== digest)) nextLabel = "Rebuild";
  else if (!output) nextLabel = "Build";
  const previewLabel = older
    ? "Showing an older revision until the new build finishes."
    : verified
      ? `Previewing revision ${digest.slice(0, 12)}`
      : output
        ? `Previewing revision ${(record.built || digest).slice(0, 12)}`
        : "";
  return {
    status,
    canBuild,
    olderRevision: older === true,
    previewLabel,
    missingApprovals: missing,
    verified,
    nextLabel,
    exported: record.exported,
    built: record.built,
  };
}

export async function queueIsPaused(projectDir: string): Promise<boolean> {
  const queue = await loadQueue(projectDir);
  return queue?.pause !== undefined;
}
