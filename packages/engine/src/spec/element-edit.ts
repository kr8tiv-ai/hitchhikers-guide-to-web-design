/**
 * Spec 035. Owner click-to-edit on one preview element.
 * History is append-only. One Grok CLI turn edits the matching source and
 * rebuilds. Accept keeps the new bytes. Revert restores the snapshot.
 * DESIGN.md stays locked unless the owner later confirms a taste rule.
 */

import { createHash, randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { packagedModule } from "../packaged-dir.ts";
import {
  BuildRunnerMissingError,
  resolveBuildRunner,
  sectionRepairInFlight,
  sectionRepairSettled,
  setProjectWriterHold,
  siteBuildInFlight,
  siteBuildSettled,
  spawnOwnerTargetedEdit,
} from "../guide/site-build.ts";
import { approvedRevisionDigest, outputDigest, readBuildRevision, writeBuildRevision } from "./build-revision.ts";
import { offerTasteRule, readPendingTasteRule } from "./learn-taste.ts";
import { resolveSiteOutputDir, siteOutputReady } from "./site-output.ts";
import { lessonsForRepair, onAcceptedCorrection } from "./lessons.ts";
import { applyDesignGateResilience, readReviewProtocol } from "./review-protocol.ts";
import { rerunSceneReviewAfterEdit } from "./comp-gate.ts";
import { finishBuiltSite } from "./built-site.ts";

export const ELEMENT_EDITS_REL = ".hitchhiker/qa/element-edits.json";
export const ELEMENT_EDIT_SNAPSHOT_DIR = ".hitchhiker/qa/element-edit-snapshots";

export const ELEMENT_EDIT_STATUSES = [
  "requested",
  "running",
  "applied",
  "failed",
  "accepted",
  "reverted",
] as const;

export type ElementEditStatus = (typeof ELEMENT_EDIT_STATUSES)[number];

export interface ElementBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ElementEditTarget {
  route: string;
  selector: string;
  tagName: string;
  textSnippet: string;
  outerHtmlSnippet: string;
  sectionId: string;
  boundingBox: ElementBoundingBox;
}

export interface ElementEditRequest extends ElementEditTarget {
  instruction: string;
}

export interface ElementEditRecord extends ElementEditRequest {
  id: string;
  targetRevision: string;
  status: ElementEditStatus;
  createdAt: string;
  updatedAt: string;
  backupRef: string;
  priorOutputDigest: string;
  reason?: string;
  beforeSnippet?: string;
  afterSnippet?: string;
}

interface ElementEditHistoryFile {
  edits: ElementEditRecord[];
}

const TEXT_CAP = 240;
const HTML_CAP = 800;
const SKIP_DIRS = new Set(["node_modules", ".git"]);
const editJobs = new Map<string, Promise<ElementEditRecord>>();

type TargetedRepairHook = (projectDir: string, record: ElementEditRecord) => Promise<void>;
let targetedRepairHook: TargetedRepairHook | null = null;

type ElementEditGateHook = (projectDir: string, record: ElementEditRecord) => Promise<void>;
let elementEditGateHook: ElementEditGateHook | null = null;

setProjectWriterHold((projectDir) => editJobs.has(path.resolve(projectDir)));

/**
 * Tests can install a targeted repair runner here. The desk path uses
 * spawnOwnerTargetedEdit, the same Grok CLI runner as Spec 032 repairs.
 */
export function setElementEditRepairHook(hook: TargetedRepairHook | null): void {
  targetedRepairHook = hook;
}

/** Tests can replace the Spec 036 gate rerun. Null restores the real runner. */
export function setElementEditGateHook(hook: ElementEditGateHook | null): void {
  elementEditGateHook = hook;
}

export function recordElementEdit(
  projectDir: string,
  request: ElementEditRequest,
  at = new Date().toISOString(),
): ElementEditRecord {
  const recorded: ElementEditRecord = {
    id: newEditId(),
    route: clip(request.route, 240) || "/",
    selector: clip(request.selector, 400),
    tagName: clip(request.tagName, 40).toLowerCase(),
    textSnippet: clip(request.textSnippet, TEXT_CAP),
    outerHtmlSnippet: sanitizeHtml(clip(request.outerHtmlSnippet, HTML_CAP)),
    sectionId: clip(request.sectionId, 80),
    boundingBox: normalizeBox(request.boundingBox),
    instruction: clip(request.instruction, 2000),
    targetRevision: safeRevision(projectDir),
    status: "requested",
    createdAt: at,
    updatedAt: at,
    backupRef: "",
    priorOutputDigest: safeDigest(projectDir),
    beforeSnippet: clip(request.textSnippet, TEXT_CAP),
  };
  if (recorded.selector === "" || recorded.instruction === "") {
    throw new Error("Select an element and write what should change.");
  }
  const history = readElementEditHistory(projectDir);
  history.push(recorded);
  writeHistory(projectDir, history);
  return recorded;
}

export function readElementEditHistory(projectDir: string): ElementEditRecord[] {
  const file = path.join(projectDir, ELEMENT_EDITS_REL);
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as ElementEditHistoryFile | ElementEditRecord[];
    const rows = Array.isArray(raw) ? raw : Array.isArray(raw.edits) ? raw.edits : [];
    return rows.map((row, index) => normalizeRecord(row, index)).filter((row) => row !== null);
  } catch {
    return [];
  }
}

export function readElementEdit(projectDir: string, id: string): ElementEditRecord | null {
  const wanted = id.trim();
  if (wanted === "") return readElementEditHistory(projectDir).at(-1) ?? null;
  return readElementEditHistory(projectDir).find((row) => row.id === wanted) ?? null;
}

/** Latest edit that still needs Accept, Revert, or Retry. */
export function readPendingElementEdit(projectDir: string): ElementEditRecord | null {
  const latest = readElementEditHistory(projectDir).at(-1) ?? null;
  if (latest === null) return null;
  if (latest.status === "applied" || latest.status === "failed") return latest;
  return null;
}

/** Desk and preview must not rewrite the built site while an edit is running or waiting for review. */
export function elementEditHoldsSite(projectDir: string): boolean {
  if (editJobs.has(path.resolve(projectDir))) return true;
  const latest = readElementEditHistory(projectDir).at(-1) ?? null;
  if (latest === null) return false;
  return latest.status === "requested" || latest.status === "running" || latest.status === "applied" || latest.status === "failed";
}

export function updateElementEdit(
  projectDir: string,
  id: string,
  patch: Partial<ElementEditRecord>,
): ElementEditRecord {
  const history = readElementEditHistory(projectDir);
  const index = history.findIndex((row) => row.id === id);
  if (index < 0) throw new Error("That element edit is not on file.");
  const current = history[index];
  if (current === undefined) throw new Error("That element edit is not on file.");
  const next: ElementEditRecord = {
    ...current,
    ...patch,
    id: current.id,
    updatedAt: patch.updatedAt ?? new Date().toISOString(),
  };
  history[index] = next;
  writeHistory(projectDir, history);
  return next;
}

export function startElementEdit(projectDir: string, editId: string): Promise<ElementEditRecord> {
  const key = path.resolve(projectDir);
  if (editJobs.has(key)) return Promise.reject(new Error("An element edit is already running. Wait for it to finish."));
  const job = runElementEditJob(projectDir, editId);
  editJobs.set(key, job);
  void job.finally(() => {
    if (editJobs.get(key) === job) editJobs.delete(key);
  }).catch(() => undefined);
  return job;
}

export function elementEditSettled(projectDir: string): Promise<void> {
  const job = editJobs.get(path.resolve(projectDir));
  return job === undefined ? Promise.resolve() : job.then(() => undefined);
}

export async function runElementEdit(projectDir: string, editId: string): Promise<ElementEditRecord> {
  return startElementEdit(projectDir, editId);
}

export async function acceptElementEdit(projectDir: string, editId: string): Promise<ElementEditRecord> {
  const current = readElementEdit(projectDir, editId);
  if (current === null) throw new Error("That element edit is not on file.");
  if (current.status !== "applied") throw new Error("Accept an edit after the before-and-after review.");
  const record = readBuildRevision(projectDir);
  writeBuildRevision(projectDir, {
    ...record,
    built: record.built === "" ? safeRevision(projectDir) : record.built,
    outputDigest: safeDigest(projectDir),
    outputDir: siteOutputReady(projectDir) ? resolveSiteOutputDir(projectDir).rel : record.outputDir,
    generation: record.generation + 1,
  });
  await saveAcceptedElementLesson(projectDir, current);
  try {
    await rerunSceneReviewAfterEdit(projectDir, current.route);
  } catch {
    // The accepted bytes stay. A later compare reports any scene-review miss.
  }
  const accepted = updateElementEdit(projectDir, current.id, { status: "accepted", reason: "" });
  await rerunDesignGatesForEdit(projectDir, accepted);
  applyDesignGateResilience(projectDir);
  finishBuiltSite(projectDir);
  const finished = readBuildRevision(projectDir);
  writeBuildRevision(projectDir, {
    ...finished,
    outputDigest: safeDigest(projectDir),
    outputDir: siteOutputReady(projectDir) ? resolveSiteOutputDir(projectDir).rel : finished.outputDir,
  });
  writeAfterManifest(projectDir, current.id);
  return accepted;
}

async function saveAcceptedElementLesson(projectDir: string, record: ElementEditRecord): Promise<void> {
  const protocol = readReviewProtocol(projectDir);
  const instruction = record.instruction.trim();
  const sentence = instruction.includes(".")
    ? instruction
    : `${instruction === "" ? `The ${record.sectionId === "" ? "page" : record.sectionId} element was edited` : instruction}.`;
  const sectionId = record.sectionId.trim() === "" ? "page" : record.sectionId.trim();
  await onAcceptedCorrection(projectDir, {
    route: record.route.trim() === "" ? "/" : record.route.trim(),
    sectionId,
    ruleId: "element",
    sectionKind: sectionId,
    note: sentence,
    hard: true,
    forwardClip: protocol?.recordings.forward ?? "",
    reverseClip: protocol?.recordings.reverse ?? "",
    beforeEvidence: "",
    afterEvidence: "",
  });
}

export async function revertElementEdit(projectDir: string, editId: string): Promise<ElementEditRecord> {
  const current = readElementEdit(projectDir, editId);
  if (current === null) throw new Error("That element edit is not on file.");
  if (current.status !== "applied" && current.status !== "failed" && current.status !== "accepted") {
    throw new Error("Revert an edit after it has run.");
  }
  restoreSnapshot(projectDir, current, true);
  finishBuiltSite(projectDir);
  const record = readBuildRevision(projectDir);
  writeBuildRevision(projectDir, {
    ...record,
    outputDigest: current.priorOutputDigest !== "" ? current.priorOutputDigest : safeDigest(projectDir),
  });
  return updateElementEdit(projectDir, current.id, { status: "reverted", reason: "" });
}

async function runElementEditJob(projectDir: string, editId: string): Promise<ElementEditRecord> {
  const current = readElementEdit(projectDir, editId);
  if (current === null) throw new Error("That element edit is not on file.");
  if (current.status !== "requested" && current.status !== "failed") {
    throw new Error("That element edit is already underway or finished.");
  }
  if (siteBuildInFlight(projectDir)) await siteBuildSettled(projectDir);
  if (sectionRepairInFlight(projectDir)) await sectionRepairSettled(projectDir);
  const spawnFn = resolveBuildRunner(projectDir);
  if (spawnFn === null) throw new BuildRunnerMissingError();
  const backupRef = snapshotProject(projectDir, current.id);
  updateElementEdit(projectDir, current.id, {
    status: "running",
    backupRef,
    priorOutputDigest: safeDigest(projectDir),
    reason: "",
  });
  try {
    const promptPath = writeEditPrompt(projectDir, current);
    if (targetedRepairHook !== null) {
      await targetedRepairHook(projectDir, current);
    } else {
      await spawnOwnerTargetedEdit(projectDir, promptPath, "035");
    }
    const afterSnippet = readOutputSnippet(projectDir, current);
    const before = (current.beforeSnippet ?? current.textSnippet).replace(/\s+/g, " ").trim();
    const after = afterSnippet.replace(/\s+/g, " ").trim();
    if (before !== "" && after === before) {
      try {
        restoreSnapshot(projectDir, { ...current, backupRef }, false);
      } catch {
        // The failed edit still reports even if restore misses a file.
      }
      return updateElementEdit(projectDir, current.id, {
        status: "failed",
        afterSnippet,
        reason: "The selected content did not change.",
        backupRef,
      });
    }
    if (readPendingTasteRule(projectDir) === null) {
      offerTasteRule(projectDir, {
        sectionId: current.sectionId === "" ? "page" : current.sectionId,
        dimension: "element",
        note: current.instruction,
      });
    }
    finishBuiltSite(projectDir);
    writeAfterManifest(projectDir, current.id);
    return updateElementEdit(projectDir, current.id, {
      status: "applied",
      afterSnippet,
      reason: "",
    });
  } catch (error: unknown) {
    const reason = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : "The element edit did not finish.";
    try {
      restoreSnapshot(projectDir, { ...current, backupRef }, false);
    } catch {
      // The failed edit still reports even if restore misses a file.
    }
    return updateElementEdit(projectDir, current.id, { status: "failed", reason, backupRef });
  }
}

async function rerunDesignGatesForEdit(projectDir: string, record: ElementEditRecord): Promise<void> {
  if (elementEditGateHook !== null) {
    await elementEditGateHook(projectDir, record);
    return;
  }
  const report = path.join(projectDir, ".hitchhiker", "qa", "SITE-DESIGN-GATES.json");
  try {
    if (!siteOutputReady(projectDir)) {
      writeSkippedGateReport(projectDir, record, "The exported site is not ready, so the design gates were skipped.");
      return;
    }
    const output = resolveSiteOutputDir(projectDir);
    const htmlPath = routeHtmlPath(output.abs, record.route);
    if (htmlPath === null) {
      writeSkippedGateReport(projectDir, record, `No exported HTML was found for ${record.route}.`);
      return;
    }
    const html = readFileSync(htmlPath, "utf8");
    const designPath = path.join(projectDir, "DESIGN.md");
    const designMd = existsSync(designPath) ? readFileSync(designPath, "utf8") : undefined;
    const loaded = (await import(pathToFileURL(packagedModule("qa", "src/site-design-gates.ts")).href)) as {
      runSiteDesignGates(request: {
        html: string;
        root: string;
        designMd?: string;
        route?: string;
        sectionId?: string;
        editId?: string;
        outputDir?: string;
      }): Promise<unknown>;
    };
    await loaded.runSiteDesignGates({
      html,
      root: projectDir,
      route: record.route,
      sectionId: record.sectionId,
      editId: record.id,
      outputDir: output.abs,
      ...(designMd === undefined ? {} : { designMd }),
    });
  } catch (error: unknown) {
    const reason = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : "The design gates could not run.";
    if (!existsSync(report)) writeSkippedGateReport(projectDir, record, reason);
  }
}

function routeHtmlPath(outputAbs: string, route: string): string | null {
  const clean = route.trim() === "" || route.trim() === "/" ? "" : route.trim().replace(/^\/+/, "").replace(/\/+$/, "");
  const candidates =
    clean === ""
      ? [path.join(outputAbs, "index.html")]
      : [path.join(outputAbs, `${clean}.html`), path.join(outputAbs, clean, "index.html")];
  for (const file of candidates) {
    if (existsSync(file)) return file;
  }
  return null;
}

function writeSkippedGateReport(projectDir: string, record: ElementEditRecord, reason: string): void {
  const file = path.join(projectDir, ".hitchhiker", "qa", "SITE-DESIGN-GATES.json");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify(
      {
        hold: false,
        route: record.route,
        sectionId: record.sectionId,
        editId: record.id,
        checks: [
          {
            id: "design-runner",
            ruleId: "design.runner",
            status: "skipped",
            level: "hard",
            required: true,
            route: record.route,
            sectionId: record.sectionId,
            reason,
          },
        ],
        metrics: null,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
}

function writeEditPrompt(projectDir: string, record: ElementEditRecord): string {
  const dir = path.join(projectDir, ".hitchhiker", "qa", "element-edits");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${record.id}.md`);
  const body = [
    "# Targeted element edit",
    "",
    "Edit only the matching component or page source for this one element, then rebuild the site output.",
    "Leave every other section, route, and file unchanged.",
    "Do not change DESIGN.md. The design lock stays in place unless the owner later confirms a taste rule.",
    "Do not call any paid API. Use the signed-in Grok CLI only.",
    "",
    `Route: ${record.route}`,
    `Selector: ${record.selector}`,
    `Tag: ${record.tagName}`,
    `Section: ${record.sectionId}`,
    `Current text: ${record.textSnippet}`,
    `Current HTML: ${record.outerHtmlSnippet}`,
    `Owner instruction: ${record.instruction}`,
    "",
    lessonsForRepair(projectDir, {
      sectionKind: record.sectionId.trim() === "" ? "page" : record.sectionId.trim(),
    }),
    "",
  ].join("\n");
  writeFileSync(file, body, "utf8");
  return file;
}

function snapshotProject(projectDir: string, editId: string): string {
  const rel = `${ELEMENT_EDIT_SNAPSHOT_DIR}/${editId}`;
  const root = path.join(projectDir, rel);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(path.join(root, "files"), { recursive: true });
  const files = listProjectFiles(projectDir);
  writeFileSync(path.join(root, "manifest.json"), `${JSON.stringify({ files }, null, 2)}\n`, "utf8");
  for (const file of files) {
    const dest = path.join(root, "files", file);
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(path.join(projectDir, file), dest);
  }
  return rel;
}

function writeAfterManifest(projectDir: string, editId: string): void {
  const root = path.join(projectDir, ELEMENT_EDIT_SNAPSHOT_DIR, editId);
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, "after.json"), `${JSON.stringify({ hashes: fileHashes(projectDir) }, null, 2)}\n`, "utf8");
}

function restoreSnapshot(projectDir: string, record: ElementEditRecord, guardIntervening: boolean): void {
  const backupRef = record.backupRef.trim();
  if (backupRef === "") throw new Error("That element edit has no snapshot to restore.");
  const root = path.join(projectDir, backupRef);
  const manifestPath = path.join(root, "manifest.json");
  if (!existsSync(manifestPath)) throw new Error("That element edit snapshot is missing.");
  const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { files?: unknown };
  const files = Array.isArray(parsed.files) ? parsed.files.filter((item): item is string => typeof item === "string") : [];
  const before = new Set(files);
  const afterPath = path.join(root, "after.json");
  const afterHashes = existsSync(afterPath) ? readHashMap(afterPath) : null;
  if (guardIntervening && afterHashes !== null && hashesDiffer(fileHashes(projectDir), afterHashes)) {
    throw new Error("Revert after other project changes would lose that later work.");
  }
  const changed = new Set<string>();
  if (afterHashes === null) {
    for (const file of files) changed.add(file);
    for (const current of listProjectFiles(projectDir)) changed.add(current);
  } else {
    for (const file of files) {
      if ((afterHashes[file] ?? "") !== shaFile(path.join(root, "files", file))) changed.add(file);
    }
    for (const file of Object.keys(afterHashes)) {
      if (!before.has(file)) changed.add(file);
    }
  }
  for (const current of listProjectFiles(projectDir)) {
    if (changed.has(current) && !before.has(current)) rmSync(path.join(projectDir, current), { force: true });
  }
  for (const file of files) {
    if (!changed.has(file)) continue;
    const src = path.join(root, "files", file);
    if (!existsSync(src)) continue;
    const dest = path.join(projectDir, file);
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(src, dest);
  }
}

function fileHashes(projectDir: string): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const file of listProjectFiles(projectDir)) hashes[file] = shaFile(path.join(projectDir, file));
  return hashes;
}

function readHashMap(file: string): Record<string, string> {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { hashes?: unknown };
    if (typeof parsed.hashes !== "object" || parsed.hashes === null || Array.isArray(parsed.hashes)) return {};
    const hashes: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed.hashes as Record<string, unknown>)) {
      if (typeof value === "string") hashes[key] = value;
    }
    return hashes;
  } catch {
    return {};
  }
}

function hashesDiffer(left: Record<string, string>, right: Record<string, string>): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if ((left[key] ?? "") !== (right[key] ?? "")) return true;
  }
  return false;
}

function shaFile(file: string): string {
  if (!existsSync(file)) return "";
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function listProjectFiles(projectDir: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, prefix: string): void => {
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const rel = prefix === "" ? name : `${prefix}/${name}`;
      if (shouldSkip(rel, name)) continue;
      const abs = path.join(dir, name);
      let info;
      try {
        info = statSync(abs);
      } catch {
        continue;
      }
      if (info.isDirectory()) walk(abs, rel);
      else if (info.isFile()) out.push(rel);
    }
  };
  walk(projectDir, "");
  return out.sort();
}

function shouldSkip(rel: string, name: string): boolean {
  if (SKIP_DIRS.has(name)) return true;
  if (rel === ELEMENT_EDITS_REL) return true;
  if (rel === ELEMENT_EDIT_SNAPSHOT_DIR || rel.startsWith(`${ELEMENT_EDIT_SNAPSHOT_DIR}/`)) return true;
  if (rel.startsWith(".hitchhiker/qa/element-edits/")) return true;
  return false;
}

function readOutputSnippet(projectDir: string, record: ElementEditRecord): string {
  if (!siteOutputReady(projectDir)) return "";
  const resolved = resolveSiteOutputDir(projectDir);
  const route = record.route === "/" ? "index.html" : `${record.route.replace(/^\/+/, "").replace(/\/+$/, "")}.html`;
  const candidates = [
    path.join(resolved.abs, route),
    path.join(resolved.abs, "index.html"),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const html = readFileSync(file, "utf8");
    if (record.selector.startsWith("#")) {
      const id = record.selector.slice(1);
      const matched = new RegExp(`id=["']${escapeRegExp(id)}["'][^>]*>([^<]*)`, "i").exec(html);
      if (matched?.[1] !== undefined) return clip(matched[1], TEXT_CAP);
    }
    const tag = record.tagName.trim().toLowerCase();
    if (/^[a-z][a-z0-9]*$/.test(tag)) {
      const matched = new RegExp(`<${tag}\\b[^>]*>([^<]*)`, "i").exec(html);
      if (matched?.[1] !== undefined) return clip(matched[1].replace(/\s+/g, " ").trim(), TEXT_CAP);
    }
    return clip(html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), TEXT_CAP);
  }
  return "";
}

function writeHistory(projectDir: string, edits: readonly ElementEditRecord[]): void {
  const file = path.join(projectDir, ELEMENT_EDITS_REL);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ edits }, null, 2)}\n`, "utf8");
}

function newEditId(): string {
  return `edit-${randomBytes(6).toString("hex")}`;
}

function clip(value: string, cap: number): string {
  return value.replace(/\s+/g, " ").trim().slice(0, cap);
}

function sanitizeHtml(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .trim();
}

function normalizeBox(box: ElementBoundingBox | undefined): ElementBoundingBox {
  return {
    x: finite(box?.x),
    y: finite(box?.y),
    width: finite(box?.width),
    height: finite(box?.height),
  };
}

function finite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function safeRevision(projectDir: string): string {
  try {
    return approvedRevisionDigest(projectDir);
  } catch {
    return readBuildRevision(projectDir).built;
  }
}

function safeDigest(projectDir: string): string {
  try {
    return outputDigest(projectDir);
  } catch {
    return "";
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeRecord(raw: unknown, index: number): ElementEditRecord | null {
  if (typeof raw !== "object" || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const selector = typeof row.selector === "string" ? row.selector.trim() : "";
  const instruction = typeof row.instruction === "string" ? row.instruction.trim() : "";
  if (selector === "" || instruction === "") return null;
  const status = isStatus(row.status) ? row.status : "requested";
  const box = typeof row.boundingBox === "object" && row.boundingBox !== null ? (row.boundingBox as ElementBoundingBox) : undefined;
  const record: ElementEditRecord = {
    id: typeof row.id === "string" && row.id.trim() !== "" ? row.id.trim() : `edit-legacy-${index + 1}`,
    route: typeof row.route === "string" && row.route.trim() !== "" ? row.route.trim() : "/",
    selector,
    tagName: typeof row.tagName === "string" ? row.tagName.trim().toLowerCase() : "",
    textSnippet: typeof row.textSnippet === "string" ? row.textSnippet : "",
    outerHtmlSnippet: typeof row.outerHtmlSnippet === "string" ? row.outerHtmlSnippet : "",
    sectionId: typeof row.sectionId === "string" ? row.sectionId : "",
    boundingBox: normalizeBox(box),
    instruction,
    targetRevision: typeof row.targetRevision === "string" ? row.targetRevision : "",
    status,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : new Date(0).toISOString(),
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : new Date(0).toISOString(),
    backupRef: typeof row.backupRef === "string" ? row.backupRef : "",
    priorOutputDigest: typeof row.priorOutputDigest === "string" ? row.priorOutputDigest : "",
  };
  if (typeof row.reason === "string" && row.reason.trim() !== "") record.reason = row.reason.trim();
  if (typeof row.beforeSnippet === "string") record.beforeSnippet = row.beforeSnippet;
  if (typeof row.afterSnippet === "string") record.afterSnippet = row.afterSnippet;
  return record;
}

function isStatus(value: unknown): value is ElementEditStatus {
  return typeof value === "string" && (ELEMENT_EDIT_STATUSES as readonly string[]).includes(value);
}
