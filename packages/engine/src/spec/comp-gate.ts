/**
 * Compare gate. A page or section prompt is not done until the built page
 * matches its approved sketches, or the queue pauses for the owner.
 * The 245l screenshot loop is not in this tree, so this gate is its own close step.
 * Playwright stays in qa. This module loads it only when a view is actually shot.
 * Prompts with no page, and pages with no approved sketch, skip with a logged reason.
 */

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { validateJson, type JsonSchema } from "../ai/schema-validate.ts";
import { think } from "../ai/think.ts";
import { loadConfig, type CompareConfig } from "../config.ts";
import { packagedModule } from "../packaged-dir.ts";
import { lastFinishedPrompt, loadQueue, saveQueue, type QueueFile, type QueuePause } from "../queue-file.ts";
import {
  approvedCompViews,
  approvedSectionClips,
  compRoutesForSection,
  compSlug,
  type ApprovedCompView,
  type CompView,
} from "./comps.ts";
import { reviewHeroFreshEyes, type HeroReview } from "./hero-review.ts";
import { listPrimaryPages } from "./page-renders.ts";
import { readBlueprints, sceneApprovalHolds, seamApprovalHolds } from "./scene-blueprints.ts";
import { visualTargetOf } from "./site-prompts.ts";
import { readVisualIdentity, type VisualIdentity } from "./visual-identity.ts";
import { resolveSiteOutputDir, siteOutputReady } from "./site-output.ts";
import {
  approvedRevisionDigest,
  chromiumInstalled,
  isBlueprintProject,
  outputDigest,
} from "./build-revision.ts";
import {
  readSceneReviewReport,
  repairTargetsFromChecks,
  sceneReviewEvidenceHolds,
  sceneReviewHolds,
  type SceneReviewReport,
} from "./repair-targets.ts";
import { lessonsForRepair } from "./lessons.ts";
import { ensureSceneSpecs } from "./scene-spec.ts";
import { applyDesignGateResilience } from "./review-protocol.ts";

const DESK_PORT = 4175;
const SHOOT_MS = 20_000;
const COMPARE_MS = 30_000;
const PREVIEW_MS = 15_000;
const CLOSE_MS = 5_000;
const PROMPT_ID = /^[a-z0-9-]+$/;
const SKIP_NO_PAGE = "Skipped the compare. This prompt does not own a page.";
const SKIP_NO_SKETCH = "Skipped the compare. This page has no approved sketch.";
const SKIP_NO_ROUTE = "Skipped the compare. This section is not on a page.";
const PAUSE_MISMATCH = "The built page does not match the approved sketch.";
const PAUSE_INFRA = "The compare could not finish, so the queue is paused.";
const PAUSE_REASON = "comp-mismatch";
const LONG_HEIGHT = 2880;
const BLUEPRINT_DESKTOP = { width: 1440, height: 900 };
const BLUEPRINT_MOBILE = { width: 390, height: 844 };
const BLUEPRINT_REPORT_DIR = ".hitchhiker/qa";

export const COMP_DIMENSIONS = [
  "composition",
  "spacing",
  "typography",
  "lighting",
  "color",
  "motion",
  "responsiveness",
] as const;

export type CompDimension = (typeof COMP_DIMENSIONS)[number];

export const COMPARE_CHECK_STATUSES = ["pending", "pass", "fail", "skipped", "not-applicable"] as const;

export type CompareCheckStatus = (typeof COMPARE_CHECK_STATUSES)[number];

export type CompDimensionStatus = CompareCheckStatus | "skip";

export interface CompareCheck {
  required: boolean;
  applicable: boolean;
  revision: string;
  outputDigest: string;
  route: string;
  sectionId?: string;
  seam?: string;
  viewport: string;
  dimension: CompDimension;
  status: CompareCheckStatus;
  reason: string;
  evidence: string;
}

const FAULT_SCHEMA: JsonSchema = {
  type: "object",
  required: ["faults"],
  properties: {
    faults: {
      type: "array",
      items: {
        type: "object",
        required: ["view", "area", "fault", "expected", "fix", "blocking"],
        properties: {
          view: { type: "string" },
          area: { type: "string" },
          fault: { type: "string" },
          expected: { type: "string" },
          fix: { type: "string" },
          blocking: { type: "boolean" },
          dimension: { type: "string" },
          sectionId: { type: "string" },
        },
      },
    },
  },
};

export interface CompFault {
  view: string;
  area: string;
  fault: string;
  expected: string;
  fix: string;
  blocking: boolean;
  dimension?: CompDimension;
  sectionId?: string;
  route?: string;
  measured?: string;
  evidence?: string;
  ruleId?: string;
}

export interface CompFixTurn {
  text: string;
  faults: CompFault[];
  compPaths: string[];
  composites: string[];
  round: number;
  sectionId?: string;
  dimensions?: CompDimension[];
}

export interface BlueprintCompareReport {
  promptId: string;
  clean: boolean;
  ready?: boolean;
  repairRounds: number;
  revision?: string;
  outputDigest?: string;
  dimensions: Record<CompDimension, CompDimensionStatus>;
  checks?: CompareCheck[];
  faults: CompFault[];
  composites: string[];
  identity: VisualIdentity | null;
  ownerReview: string;
  warnings?: string[];
}

export interface CompCompareResult {
  layout: number;
  palette: number;
  edge: number[];
  width: number;
  height: number;
  shotWidth: number;
  leftInk: number;
  rightInk: number;
  identityDelta?: number;
}

export interface CompShootRequest {
  url: string;
  route: string;
  view: CompView;
  viewport: { width: number; height: number };
  fullPage: boolean;
  out: string;
  timeoutMs: number;
  sectionId?: string;
}

export interface CompCompareRequest {
  shot: string;
  comp: string;
  view: string;
  out: string;
  identityPalette?: readonly string[];
}

export interface CompThinkRequest {
  view: string;
  comp: string;
  shot: string;
  composite: string;
  identity?: VisualIdentity | null;
  sectionId?: string;
}

export interface CompMotionRequest {
  url: string;
  route: string;
  sectionId?: string;
  toSectionId?: string;
  seconds: number;
  band?: { y: number; height: number };
  longHeight: number;
  outDir: string;
  timeoutMs: number;
}

export interface CompPreviewSession {
  url: string;
  port: number;
  close: () => Promise<void>;
}

export interface CompGateDeps {
  log?: (line: string) => void;
  shoot?: (req: CompShootRequest) => Promise<{ width: number; height: number }>;
  compare?: (req: CompCompareRequest) => Promise<CompCompareResult>;
  think?: (req: CompThinkRequest) => Promise<{ faults: CompFault[] }>;
  preview?: (projectDir: string) => Promise<CompPreviewSession>;
  recordMotion?: (req: CompMotionRequest) => Promise<{ video: string }>;
  ffmpeg?: () => Promise<boolean>;
  extractFrames?: (video: string, outDir: string, count: number, loop?: boolean) => Promise<string[]>;
  contactSheet?: (frames: string[], out: string) => Promise<void>;
  rerun?: (turn: CompFixTurn) => Promise<void>;
  now?: () => Date;
  inspectText?: (req: { url: string; sectionId?: string }) => Promise<{ hasLiveText: boolean; bakedOnly: boolean }>;
  heroReview?: (req: { shot: string; headline: string; brand: string }) => Promise<HeroReview>;
}

export interface CompViewReport {
  view: string;
  layout: number;
  palette: number;
  edge: number[];
  composite: string;
  comp: string;
  shot: string;
  width: number;
  height: number;
}

export interface CompGateResult {
  status: "clean" | "paused" | "skipped";
  reason: string;
  roundsUsed: number;
  composites: string[];
  faults: CompFault[];
}

interface RoundShot {
  reports: CompViewReport[];
  faults: CompFault[];
  composites: string[];
  compPaths: string[];
}

interface BrowserDeps {
  shoot: (req: CompShootRequest) => Promise<{ width: number; height: number }>;
  compare: (req: CompCompareRequest) => Promise<CompCompareResult>;
  preview: (projectDir: string) => Promise<CompPreviewSession>;
  recordMotion: (req: CompMotionRequest) => Promise<{ video: string }>;
  inspectText: (req: { url: string; timeoutMs: number; sectionId?: string }) => Promise<{
    hasLiveText: boolean;
    bakedOnly: boolean;
  }>;
  ffmpeg: () => Promise<boolean>;
  extractFrames: (video: string, outDir: string, count: number, loop?: boolean) => Promise<string[]>;
  begin?: () => Promise<void>;
  end?: () => Promise<void>;
  contactSheet: (frames: string[], out: string) => Promise<void>;
}

function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(label));
      },
    );
  });
}

function note(deps: CompGateDeps, line: string): void {
  deps.log?.(line.endsWith("\n") ? line : `${line}\n`);
}

function promptTarget(projectDir: string, promptId: string): { route?: string; sectionId?: string } | null {
  let text = "";
  try {
    text = readFileSync(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`), "utf8");
  } catch {
    return null;
  }
  const body = text.replace(/\r\n/g, "\n");
  const title = /^# (.+)$/m.exec(body)?.[1]?.trim() ?? "";
  const task = /^## Task[ \t]*\n([\s\S]*?)(?=^## )/m.exec(body)?.[1] ?? "";
  const line = /^Requirements:[ \t]*(.+)$/m.exec(task)?.[1] ?? "";
  const requirements = line
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
  const route = /^Route:[ \t]*(\S+)[ \t]*$/m.exec(task)?.[1];
  if (title === "" && requirements.length === 0) return null;
  return visualTargetOf({ title, requirements, ...(route === undefined ? {} : { route }) });
}

function resolvePage(
  projectDir: string,
  promptId: string,
  page: string | { route: string; sectionId?: string } | null,
): { route?: string; sectionId?: string } | null {
  if (typeof page === "string") return page.trim() === "" ? null : { route: page.trim() };
  if (page !== null) {
    const route = page.route.trim();
    const sectionId = page.sectionId?.trim() ?? "";
    if (route !== "" && sectionId !== "") return { route, sectionId };
    if (route !== "") return { route };
    if (sectionId !== "") return { sectionId };
    return null;
  }
  return promptTarget(projectDir, promptId);
}

function routeForTarget(projectDir: string, target: { route?: string; sectionId?: string }): string | null {
  if (target.route !== undefined && target.route !== "") return target.route;
  const sectionId = target.sectionId;
  if (sectionId === undefined || sectionId === "") return null;
  const fromComps = compRoutesForSection(projectDir, sectionId);
  if (fromComps.length === 1) return fromComps[0] ?? null;
  const listed = listPrimaryPages(projectDir).filter((item) => item.sections.includes(sectionId));
  if (listed.length > 0) return listed[0]?.route ?? null;
  return null;
}

function compareDir(promptId: string): string {
  return `qa/compare/${promptId}`;
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

function metricFaults(
  view: string,
  metrics: CompCompareResult,
  floors: CompareConfig,
  sectionId?: string,
): CompFault[] {
  const faults: CompFault[] = [];
  const tag = sectionId === undefined || sectionId === "" ? {} : { sectionId };
  if (metrics.layout < floors.layoutMin) {
    faults.push({
      view,
      area: "page",
      fault: "The layout does not match the sketch.",
      expected: `Layout similarity at least ${floors.layoutMin}. This shot scored ${metrics.layout.toFixed(2)}.`,
      fix: "Match the approved sketch.",
      blocking: true,
      dimension: view === "mobile" ? "responsiveness" : "composition",
      ...tag,
    });
  }
  if (metrics.palette > floors.paletteMax) {
    faults.push({
      view,
      area: "colour",
      fault: "The colours do not match the sketch.",
      expected: `Palette distance at most ${floors.paletteMax}. This shot scored ${metrics.palette.toFixed(1)}.`,
      fix: "Match the approved sketch.",
      blocking: true,
      dimension: "color",
      ...tag,
    });
  }
  if (metrics.identityDelta !== undefined && metrics.identityDelta > floors.paletteMax) {
    faults.push({
      view,
      area: "identity",
      fault: "The colours do not match the visual identity palette.",
      expected: `Identity palette distance at most ${floors.paletteMax}. This shot scored ${metrics.identityDelta.toFixed(1)}.`,
      fix: "Match the locked visual identity palette.",
      blocking: true,
      dimension: "color",
      ...tag,
    });
  }
  const edge = mean(metrics.edge);
  if (edge > floors.edgeMax) {
    faults.push({
      view,
      area: "bands",
      fault: "The bands do not match the sketch.",
      expected: `Edge difference at most ${floors.edgeMax}. This shot scored ${edge.toFixed(2)}.`,
      fix: "Match the approved sketch.",
      blocking: true,
      dimension: "spacing",
      ...tag,
    });
  }
  return faults;
}

function readFaults(value: unknown): CompFault[] {
  const errors = validateJson(value, FAULT_SCHEMA);
  if (errors.length > 0) throw new Error("The compare review was not usable.");
  if (typeof value !== "object" || value === null) throw new Error("The compare review was not usable.");
  const rows = (value as { faults?: unknown }).faults;
  if (!Array.isArray(rows)) throw new Error("The compare review was not usable.");
  const faults: CompFault[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) throw new Error("The compare review was not usable.");
    const item = row as Record<string, unknown>;
    if (
      typeof item.view !== "string" ||
      typeof item.area !== "string" ||
      typeof item.fault !== "string" ||
      typeof item.expected !== "string" ||
      typeof item.fix !== "string" ||
      typeof item.blocking !== "boolean"
    ) {
      throw new Error("The compare review was not usable.");
    }
    const fault: CompFault = {
      view: item.view,
      area: item.area,
      fault: item.fault,
      expected: item.expected,
      fix: item.fix,
      blocking: item.blocking,
      dimension: asDimension(item.dimension) ?? inferDimension(item.view, item.area),
    };
    if (typeof item.sectionId === "string" && item.sectionId.trim() !== "") fault.sectionId = item.sectionId.trim();
    faults.push(fault);
  }
  return faults;
}

function fixText(
  faults: readonly CompFault[],
  compPaths: readonly string[],
  composites: readonly string[] = [],
  sectionId?: string,
): string {
  const lines = ["Comp compare failed."];
  const failing = faults.filter((fault) => fault.blocking);
  const sections = [...new Set(failing.map((fault) => fault.sectionId).filter((id): id is string => id !== undefined && id !== ""))];
  const target = sectionId ?? (sections.length === 1 ? sections[0] : "");
  if (target !== undefined && target !== "") {
    lines.push(`Repair only section ${target}. Leave passing sections unchanged.`);
  }
  const dimensions = [
    ...new Set(failing.map((fault) => fault.dimension).filter((item): item is CompDimension => item !== undefined)),
  ];
  if (dimensions.length > 0) lines.push(`Failing dimensions: ${dimensions.join(", ")}.`);
  for (const fault of failing) {
    const dim = fault.dimension === undefined ? "" : ` [${fault.dimension}]`;
    lines.push(`${fault.view} ${fault.area}${dim}: ${fault.fault} Expected: ${fault.expected} Fix: ${fault.fix}`);
  }
  for (const file of composites) lines.push(`Composite: ${file}`);
  for (const file of compPaths) lines.push(`Sketch: ${file}`);
  return lines.join("\n");
}

function faultsFromSceneReview(report: SceneReviewReport): CompFault[] {
  return repairTargetsFromChecks(report.checks)
    .filter((target) => target.blocking || target.ruleId !== "")
    .map((target) => {
      const fault: CompFault = {
        view: target.view,
        area: target.area,
        fault: target.fault,
        expected: target.expected,
        fix: target.fix,
        blocking: target.blocking,
        route: target.route,
        measured: target.measured,
        evidence: target.evidence,
        ruleId: target.ruleId,
      };
      if (target.dimension !== undefined) fault.dimension = target.dimension;
      if (target.sectionId !== undefined) fault.sectionId = target.sectionId;
      return fault;
    });
}

async function runProductionSceneReview(
  projectDir: string,
  url: string,
  route: string,
  ffmpeg?: () => Promise<boolean>,
): Promise<{ faults: CompFault[]; skipped: boolean; reason: string }> {
  ensureSceneSpecs(projectDir, { revision: approvedRevisionDigest(projectDir) || "current" });
  const revisionNow = approvedRevisionDigest(projectDir) || "current";
  const digestNow = outputDigest(projectDir);
  const existing = readSceneReviewReport(projectDir);
  const routeChecks = existing?.checks.filter((item) => item.route === route) ?? [];
  if (
    existing !== null &&
    existing.revision === revisionNow &&
    existing.outputDigest === digestNow &&
    routeChecks.length > 0 &&
    sceneReviewHolds({ ...existing, checks: routeChecks })
  ) {
    return runProductionDesignGates(projectDir, route);
  }
  const href = pathToFileURL(packagedModule("qa", "src/scene-review.ts")).href;
  const qa = (await import(href)) as {
    runSceneReview(req: {
      projectDir: string;
      url: string;
      route: string;
      revision: string;
      outputDigest: string;
      ffmpeg?: () => Promise<boolean>;
    }): Promise<SceneReviewReport>;
  };
  const revision = approvedRevisionDigest(projectDir) || "current";
  const digest = outputDigest(projectDir);
  const report = await qa.runSceneReview({
    projectDir,
    url,
    route,
    revision,
    outputDigest: digest,
    ...(ffmpeg === undefined ? {} : { ffmpeg }),
  });
  const faults = faultsFromSceneReview(report).filter((fault) => fault.blocking || fault.ruleId !== undefined);
  const skipped = report.checks.some((check) => check.required && check.status === "skipped");
  const reason = report.checks.find((check) => check.status === "skipped")?.reason ?? "";
  const design = await runProductionDesignGates(projectDir, route);
  return {
    faults: [...faults, ...design.faults],
    skipped: skipped || design.skipped,
    reason: reason !== "" ? reason : design.reason,
  };
}

interface DesignGateCheckFile {
  ruleId?: string;
  status?: string;
  level?: string;
  required?: boolean;
  reason?: string;
  route?: string;
  sectionId?: string;
  viewport?: string;
  evidence?: string;
}

function designDimension(ruleId: string): CompDimension {
  if (ruleId.startsWith("type") || ruleId.includes("typography")) return "typography";
  if (ruleId.startsWith("viewport") || ruleId.startsWith("scroll") || ruleId.startsWith("layout")) return "responsiveness";
  return "composition";
}

const DESIGN_GATES_REL = path.join(".hitchhiker", "qa", "SITE-DESIGN-GATES.json");

function designFileDigest(projectDir: string): string {
  const file = path.join(projectDir, "DESIGN.md");
  if (!existsSync(file)) return "";
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function faultsFromDesignChecks(
  checks: readonly DesignGateCheckFile[],
  route: string,
): { faults: CompFault[]; skipped: boolean; reason: string } {
  const faults: CompFault[] = [];
  for (const check of checks) {
    if (check.status !== "fail" && check.status !== "skipped" && check.status !== "warn") continue;
    if (check.status === "skipped" && check.required === false) continue;
    const ruleId = check.ruleId ?? "design.runner";
    const fault: CompFault = {
      view: check.viewport ?? "1440x900",
      area: check.sectionId ?? "page",
      fault: check.reason?.trim() || ruleId,
      expected: "The viewport, scroll, resilience, link, performance, and type gates hold.",
      fix: "Repair the named viewport or resilience miss on this route.",
      blocking: check.level !== "warn" && (check.status === "fail" || (check.required !== false && check.status === "skipped")),
      route: check.route ?? route,
      measured: check.status ?? "",
      evidence: check.evidence ?? "",
      ruleId,
      sectionId: check.sectionId ?? "page",
    };
    fault.dimension = designDimension(ruleId);
    faults.push(fault);
  }
  const skipped = checks.some((check) => check.required !== false && check.status === "skipped");
  const reason = checks.find((check) => check.status === "skipped")?.reason ?? "";
  return { faults, skipped, reason };
}

function readReusableDesignGates(projectDir: string, route: string): DesignGateCheckFile[] | null {
  const digest = outputDigest(projectDir);
  if (digest === "") return null;
  const file = path.join(projectDir, DESIGN_GATES_REL);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as {
      route?: string | null;
      outputDigest?: string;
      designDigest?: string;
      editId?: string | null;
      checks?: DesignGateCheckFile[];
    };
    if (normalizeCompareRoute(parsed.route ?? "") !== normalizeCompareRoute(route)) return null;
    if (parsed.outputDigest !== digest) return null;
    if ((parsed.designDigest ?? "") !== designFileDigest(projectDir)) return null;
    if (parsed.editId !== undefined && parsed.editId !== null && parsed.editId !== "") return null;
    const checks = Array.isArray(parsed.checks) ? parsed.checks : [];
    if (checks.length === 0) return null;
    if (checks.some((check) => check.ruleId === "design.runner" && check.status === "skipped")) return null;
    return checks;
  } catch {
    return null;
  }
}

function stampDesignGateDigests(projectDir: string): void {
  const file = path.join(projectDir, DESIGN_GATES_REL);
  if (!existsSync(file)) return;
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  parsed.outputDigest = outputDigest(projectDir);
  parsed.designDigest = designFileDigest(projectDir);
  writeFileSync(file, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
}

export async function runProductionDesignGates(
  projectDir: string,
  route: string,
): Promise<{ faults: CompFault[]; skipped: boolean; reason: string }> {
  const htmlPath = routeHtmlFile(projectDir, route);
  if (!existsSync(htmlPath)) {
    return { faults: [], skipped: true, reason: `No exported HTML was found for ${route}.` };
  }
  const cached = readReusableDesignGates(projectDir, route);
  if (cached !== null) {
    applyDesignGateResilience(projectDir);
    return faultsFromDesignChecks(cached, route);
  }
  const html = readFileSync(htmlPath, "utf8");
  const designPath = path.join(projectDir, "DESIGN.md");
  const designMd = existsSync(designPath) ? readFileSync(designPath, "utf8") : undefined;
  const output = resolveSiteOutputDir(projectDir);
  let held: { browser: unknown; owned: boolean } | null = null;
  let release: ((browser: unknown, owned: boolean) => Promise<void>) | null = null;
  try {
    try {
      const compare = (await import(pathToFileURL(packagedModule("qa", "src/comp-compare.ts")).href)) as {
        borrowCompareBrowser(): Promise<{ browser: unknown; owned: boolean }>;
        releaseCompareBrowser(browser: unknown, owned: boolean): Promise<void>;
      };
      held = await compare.borrowCompareBrowser();
      release = (browser, owned) => compare.releaseCompareBrowser(browser, owned);
    } catch {
      held = null;
      release = null;
    }
    const loaded = (await import(pathToFileURL(packagedModule("qa", "src/site-design-gates.ts")).href)) as {
      runSiteDesignGates(request: {
        html: string;
        root: string;
        designMd?: string;
        route?: string;
        outputDir?: string;
        browser?: unknown;
      }): Promise<{ hold: boolean; checks: DesignGateCheckFile[] }>;
    };
    const report = await loaded.runSiteDesignGates({
      html,
      root: projectDir,
      route,
      outputDir: output.abs,
      ...(designMd === undefined ? {} : { designMd }),
      ...(held === null ? {} : { browser: held.browser }),
    });
    stampDesignGateDigests(projectDir);
    applyDesignGateResilience(projectDir);
    return faultsFromDesignChecks(report.checks, route);
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : "The design gates could not run.";
    applyDesignGateResilience(projectDir);
    return { faults: [], skipped: true, reason };
  } finally {
    if (held !== null && release !== null) await release(held.browser, held.owned);
  }
}

/**
 * Spec 036b. An accepted Spec 035 element edit is a revision round, so the
 * scene-review gates rerun for that route when the project has approved scenes
 * or comps and Chromium is available. Plain pages with no visual target skip.
 */
export async function rerunSceneReviewAfterEdit(projectDir: string, route: string): Promise<void> {
  if (!siteOutputReady(projectDir)) return;
  const routeHint = route.trim() === "" ? "/" : route.trim();
  const hasTarget = isBlueprintProject(projectDir) || approvedCompViews(projectDir, routeHint).length > 0;
  if (!hasTarget) return;
  if (!chromiumInstalled(projectDir)) return;
  const browser = await loadBrowserDeps();
  if (browser.begin !== undefined) await browser.begin();
  let session: CompPreviewSession | null = null;
  try {
    session = await withTimeout(browser.preview(projectDir), PREVIEW_MS, "Preview timed out.");
    const url = pageUrl(session.url, routeHint);
    await runProductionSceneReview(projectDir, url, routeHint);
  } finally {
    if (session !== null) await shutPreview(session);
    if (browser.end !== undefined) await browser.end();
  }
}

function withLessons(projectDir: string, text: string, faults: readonly CompFault[]): string {
  const first = faults[0];
  const lesson = lessonsForRepair(projectDir, {
    ...(first?.ruleId === undefined ? {} : { ruleId: first.ruleId }),
    ...(first?.sectionId === undefined ? {} : { sectionKind: first.sectionId }),
  });
  return lesson === "" ? text : `${text}\n${lesson}`;
}

function asDimension(value: unknown): CompDimension | undefined {
  return typeof value === "string" && (COMP_DIMENSIONS as readonly string[]).includes(value)
    ? (value as CompDimension)
    : undefined;
}

function inferDimension(view: string, area: string): CompDimension {
  const folded = `${view} ${area}`.toLowerCase();
  if (view === "motion" || folded.includes("motion")) return "motion";
  if (view === "mobile" || folded.includes("responsive")) return "responsiveness";
  if (folded.includes("colour") || folded.includes("color") || folded.includes("palette") || folded.includes("identity")) {
    return "color";
  }
  if (folded.includes("type") || folded.includes("text") || folded.includes("word")) return "typography";
  if (folded.includes("light")) return "lighting";
  if (folded.includes("band") || folded.includes("spac")) return "spacing";
  return "composition";
}

function isSlopCopyFault(fault: CompFault): boolean {
  const text = `${fault.fault} ${fault.expected} ${fault.fix}`;
  return /eyebrow|kicker|glassmorphism|violet halo|purple halo|fake browser|icon tile/i.test(text);
}

function dropComplianceFaults(faults: readonly CompFault[]): CompFault[] {
  return faults.filter((fault) => !isSlopCopyFault(fault));
}

function writeReports(
  projectDir: string,
  promptId: string,
  route: string,
  roundsUsed: number,
  clean: boolean,
  skipped: string,
  floors: CompareConfig,
  reports: readonly CompViewReport[],
  faults: readonly CompFault[],
): void {
  const dir = path.join(projectDir, compareDir(promptId));
  mkdirSync(dir, { recursive: true });
  const body = {
    promptId,
    route,
    roundsUsed,
    clean,
    ...(skipped === "" ? {} : { skipped: true, reason: skipped }),
    floors,
    views: reports,
  };
  writeFileSync(path.join(dir, "metrics.json"), `${JSON.stringify(body, null, 2)}\n`, "utf8");
  const lines =
    skipped !== ""
      ? [skipped]
      : faults.length === 0
        ? ["No blocking faults."]
        : faults.map((fault) => {
            const mark = fault.blocking ? "Blocking" : "Note";
            return `${mark}. ${fault.view} ${fault.area}: ${fault.fault} Expected: ${fault.expected} Fix: ${fault.fix}`;
          });
  writeFileSync(path.join(dir, "faults.md"), `${lines.join("\n")}\n`, "utf8");
}

async function pauseQueue(
  projectDir: string,
  promptId: string,
  composites: readonly string[],
  deps: CompGateDeps,
): Promise<void> {
  const existing = await loadQueue(projectDir);
  const items = (existing?.items ?? []).map((item) =>
    item.id === promptId ? { ...item, status: "paused" as const } : { ...item },
  );
  if (!items.some((item) => item.id === promptId) && PROMPT_ID.test(promptId)) {
    items.push({ id: promptId, kind: "build", status: "paused" });
  }
  const at = (deps.now ?? (() => new Date()))().toISOString();
  const pause: QueuePause = { at, after: lastFinishedPrompt(items), reason: PAUSE_REASON };
  if (composites.length > 0) pause.composites = [...composites];
  const next: QueueFile = { items, pause };
  await saveQueue(projectDir, next);
}

function pageUrl(base: string, route: string): string {
  const origin = new URL(base);
  const target = route.startsWith("/") ? route : `/${route}`;
  return new URL(target, origin).toString();
}

async function shutPreview(session: CompPreviewSession): Promise<void> {
  await withTimeout(session.close(), CLOSE_MS, "Preview close timed out.").catch(() => undefined);
}

/** Capture the served homepage for the chat reviewer using the same preview as the compare gate. */
export async function captureChatViews(projectDir: string, deps: CompGateDeps, files: readonly [string, string]): Promise<void> {
  const preview = deps.preview ?? (await loadBrowserDeps()).preview;
  const shoot = deps.shoot ?? (await loadBrowserDeps()).shoot;
  const session = await preview(projectDir);
  try {
    for (const view of ["desktop", "mobile"] as const) {
      const viewport = view === "desktop" ? { width: 1440, height: 900 } : { width: 375, height: 812 };
      const out = files[view === "desktop" ? 0 : 1];
      await shoot({ url: session.url, route: "/", view, viewport, fullPage: true, out, timeoutMs: 30_000 });
      if (!existsSync(out) || readFileSync(out).length === 0) throw new Error("No screenshot was saved.");
    }
  } finally {
    await shutPreview(session);
  }
}

let browserDeps: Promise<BrowserDeps> | null = null;

function loadBrowserDeps(): Promise<BrowserDeps> {
  if (browserDeps === null) browserDeps = importBrowserDeps();
  return browserDeps;
}

async function importBrowserDeps(): Promise<BrowserDeps> {
  const qa = (await import(pathToFileURL(packagedModule("qa", "src/comp-compare.ts")).href)) as {
    shootBuiltView(req: {
      url: string;
      viewport: { width: number; height: number };
      fullPage: boolean;
      out: string;
      timeoutMs: number;
      sectionId?: string;
    }): Promise<{ width: number; height: number; file: string }>;
    compareToComp(req: CompCompareRequest): Promise<CompCompareResult>;
    inspectLiveText(req: { url: string; timeoutMs: number; sectionId?: string }): Promise<{
      hasLiveText: boolean;
      bakedOnly: boolean;
    }>;
    recordSectionMotion(req: {
      url: string;
      seconds: number;
      band?: { y: number; height: number };
      sectionId?: string;
      toSectionId?: string;
      longHeight: number;
      outDir: string;
      timeoutMs: number;
    }): Promise<{ video: string }>;
    ffmpegOnPath(): Promise<boolean>;
    extractFrames(video: string, outDir: string, count: number, options?: { loop?: boolean }): Promise<string[]>;
    writeMotionSheet(frames: string[], out: string, label?: string): Promise<void>;
    beginCompareRun(): Promise<void>;
    endCompareRun(): Promise<void>;
  };
  const deploy = (await import(pathToFileURL(packagedModule("deploy", "src/preview.ts")).href)) as {
    openPreview(req: { projectDir: string; outputDir: string; writeZip?: boolean }): Promise<CompPreviewSession>;
  };
  return {
    shoot: async (req) => {
      const shot = await qa.shootBuiltView({
        url: req.url,
        viewport: req.viewport,
        fullPage: req.fullPage,
        out: req.out,
        timeoutMs: req.timeoutMs,
        ...(req.sectionId === undefined ? {} : { sectionId: req.sectionId }),
      });
      return { width: shot.width, height: shot.height };
    },
    compare: (req) =>
      qa.compareToComp({
        shot: req.shot,
        comp: req.comp,
        view: req.view,
        out: req.out,
        ...(req.identityPalette === undefined ? {} : { identityPalette: req.identityPalette }),
      }),
    preview: (projectDir) => {
      const resolved = resolveSiteOutputDir(projectDir);
      const candidate = path.join(projectDir, ".hitchhiker", "qa", "compare-candidate");
      rmSync(candidate, { recursive: true, force: true });
      mkdirSync(candidate, { recursive: true });
      if (existsSync(resolved.abs)) cpSync(resolved.abs, candidate, { recursive: true });
      return deploy.openPreview({
        projectDir,
        outputDir: candidate,
        writeZip: false,
      });
    },
    inspectText: (req) =>
      qa.inspectLiveText({
        url: req.url,
        timeoutMs: req.timeoutMs,
        ...(req.sectionId === undefined ? {} : { sectionId: req.sectionId }),
      }),
    recordMotion: (req) =>
      qa.recordSectionMotion({
        url: req.url,
        seconds: req.seconds,
        ...(req.band === undefined ? {} : { band: req.band }),
        ...(req.sectionId === undefined ? {} : { sectionId: req.sectionId }),
        ...(req.toSectionId === undefined ? {} : { toSectionId: req.toSectionId }),
        longHeight: req.longHeight,
        outDir: req.outDir,
        timeoutMs: req.timeoutMs,
      }),
    ffmpeg: () => qa.ffmpegOnPath(),
    extractFrames: (video, outDir, count, loop) => qa.extractFrames(video, outDir, count, loop === true ? { loop: true } : {}),
    contactSheet: (frames, out) => qa.writeMotionSheet(frames, out, "COMP then BUILD"),
    begin: () => qa.beginCompareRun(),
    end: () => qa.endCompareRun(),
  };
}

async function productionThink(projectDir: string, req: CompThinkRequest): Promise<{ faults: CompFault[] }> {
  const result = await think(
    {
      task: req.view === "motion" ? "comp-motion" : "comp-compare",
      schema: FAULT_SCHEMA,
      input: JSON.stringify({
        view: req.view,
        comp: req.comp,
        shot: req.shot,
        sectionId: req.sectionId ?? "",
        identity: req.identity ?? null,
        dimensions: COMP_DIMENSIONS,
        note: "Copy the locked blueprint composition: mass, spacing, focal point, and alignment. Do not copy or require AI slop tells such as eyebrows, glassmorphism, violet halos, or fake browser windows. Omitting those tells is not a fault. Words stay live HTML. Name the area, the dimension, what is wrong, what the blueprint shows, and the fix.",
      }),
      images: [req.comp, req.shot],
      effort: "high",
    },
    { projectDir },
  );
  return { faults: readFaults(result.value) };
}

async function shootRound(
  projectDir: string,
  promptId: string,
  route: string,
  views: readonly ApprovedCompView[],
  url: string,
  floors: CompareConfig,
  deps: CompGateDeps,
  browser: BrowserDeps,
): Promise<RoundShot> {
  const reports: CompViewReport[] = [];
  const faults: CompFault[] = [];
  const composites: string[] = [];
  const compPaths: string[] = [];
  const shoot = deps.shoot ?? browser.shoot;
  const compare = deps.compare ?? browser.compare;
  const review = deps.think ?? ((req: CompThinkRequest) => productionThink(projectDir, req));
  for (const view of views) {
    const shotRel = `${compareDir(promptId)}/${view.view}-shot.png`;
    const compositeRel = `${compareDir(promptId)}/${view.view}.jpg`;
    const shotAbs = path.join(projectDir, shotRel);
    const compositeAbs = path.join(projectDir, compositeRel);
    mkdirSync(path.dirname(shotAbs), { recursive: true });
    await withTimeout(
      shoot({
        url,
        route,
        view: view.view,
        viewport: { width: view.viewport[0], height: view.viewport[1] },
        fullPage: view.fullPage,
        out: shotAbs,
        timeoutMs: SHOOT_MS,
      }),
      SHOOT_MS + 2_000,
      "The page shot timed out.",
    );
    const metrics = await withTimeout(
      compare({
        shot: shotAbs,
        comp: path.join(projectDir, view.file),
        view: view.view,
        out: compositeAbs,
      }),
      COMPARE_MS,
      "The compare timed out.",
    );
    if (!Number.isFinite(metrics.layout) || !Number.isFinite(metrics.palette)) {
      throw new Error("The compare did not return scores.");
    }
    reports.push({
      view: view.view,
      layout: metrics.layout,
      palette: metrics.palette,
      edge: metrics.edge,
      composite: compositeRel,
      comp: view.file,
      shot: shotRel,
      width: metrics.width,
      height: metrics.height,
    });
    composites.push(compositeRel);
    compPaths.push(view.file);
    faults.push(...metricFaults(view.view, metrics, floors));
    const reviewed = await withTimeout(
      review({ view: view.view, comp: path.join(projectDir, view.file), shot: shotAbs, composite: compositeAbs }),
      COMPARE_MS,
      "The compare review timed out.",
    );
    faults.push(...dropComplianceFaults(readFaults(reviewed)));
  }
  return { reports, faults, composites, compPaths };
}

interface LockedSceneTarget {
  sectionId: string;
  title: string;
  file: string;
}

interface LockedSeamTarget {
  from: string;
  to: string;
  file: string;
  kind: "video" | "handover";
}

function normalizeCompareRoute(route: string | undefined): string {
  const raw = (route ?? "").trim();
  if (raw === "" || raw === "/") return "/";
  const withSlash = raw.startsWith("/") ? raw : `/${raw}`;
  return withSlash.length > 1 && withSlash.endsWith("/") ? withSlash.slice(0, -1) : withSlash;
}

function homeBlueprintRoute(route: string): boolean {
  return normalizeCompareRoute(route) === "/";
}

function lockedScenes(projectDir: string, sectionId?: string, route = "/"): LockedSceneTarget[] {
  if (!homeBlueprintRoute(route)) return [];
  const doc = readBlueprints(projectDir);
  const rows: LockedSceneTarget[] = [];
  for (const section of doc.sections) {
    if (sectionId !== undefined && sectionId !== "" && section.id !== sectionId) continue;
    if (!sceneApprovalHolds(projectDir, section) || section.approved === undefined) continue;
    rows.push({ sectionId: section.id, title: section.title, file: section.approved.file.replace(/\\/g, "/") });
  }
  return rows;
}

function lockedSeams(projectDir: string, sectionId?: string, route = "/"): LockedSeamTarget[] {
  if (!homeBlueprintRoute(route)) return [];
  const doc = readBlueprints(projectDir);
  const rows: LockedSeamTarget[] = [];
  for (const seam of doc.seams) {
    if (sectionId !== undefined && sectionId !== "" && seam.from !== sectionId && seam.to !== sectionId) continue;
    if (!seamApprovalHolds(projectDir, seam) || seam.approved === undefined) continue;
    rows.push({
      from: seam.from,
      to: seam.to,
      file: seam.approved.file.replace(/\\/g, "/"),
      kind: seam.approved.kind,
    });
  }
  return rows;
}

function explicitCompareRoute(
  pageTarget: { route?: string; sectionId?: string } | null,
  blueprintTarget: { route?: string; sectionId?: string; seam?: string } | null,
): string | undefined {
  const raw = pageTarget?.route ?? blueprintTarget?.route;
  if (raw === undefined || raw.trim() === "") return undefined;
  return normalizeCompareRoute(raw);
}

function mergeCompareTarget(
  pageTarget: { route?: string; sectionId?: string } | null,
  blueprintTarget: { route?: string; sectionId?: string; seam?: string } | null,
): { route?: string; sectionId?: string; seam?: string } | null {
  const route = explicitCompareRoute(pageTarget, blueprintTarget);
  if (
    blueprintTarget?.sectionId !== undefined &&
    blueprintTarget.sectionId !== "" &&
    (route === undefined || homeBlueprintRoute(route))
  ) {
    return {
      route: route ?? "/",
      sectionId: blueprintTarget.sectionId,
      ...(blueprintTarget.seam === undefined ? {} : { seam: blueprintTarget.seam }),
    };
  }
  if (pageTarget !== null) return route === undefined ? { ...pageTarget } : { ...pageTarget, route };
  if (blueprintTarget !== null) return route === undefined ? { ...blueprintTarget } : { ...blueprintTarget, route };
  return null;
}

async function inspectSectionText(
  projectDir: string,
  url: string,
  sectionId: string,
  deps: CompGateDeps,
  browser: BrowserDeps,
  route = "/",
): Promise<{ hasLiveText: boolean; bakedOnly: boolean }> {
  if (deps.inspectText !== undefined) return deps.inspectText({ url, sectionId });
  if (deps.shoot === undefined) {
    return withTimeout(
      browser.inspectText({ url, timeoutMs: SHOOT_MS, sectionId }),
      SHOOT_MS + 2_000,
      "The live text check timed out.",
    );
  }
  return liveHtmlText(projectDir, sectionId, route);
}

function blueprintPromptTarget(projectDir: string, promptId: string): { route?: string; sectionId?: string; seam?: string } | null {
  let text = "";
  try {
    text = readFileSync(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`), "utf8");
  } catch {
    try {
      text = readFileSync(path.join(projectDir, "spec", "prompts", `${promptId}.md`), "utf8");
    } catch {
      return null;
    }
  }
  const scene = /Scene blueprint:\s+(\S+)/.exec(text)?.[1] ?? "";
  const sceneId = /reference\/scenes\/([a-z0-9-]+)\//.exec(scene)?.[1];
  if (sceneId !== undefined) return { route: "/", sectionId: sceneId };
  const seam = /Build the scroll transition between these two locked scenes/.test(text);
  if (seam) {
    const title = /^#\s+\d+\s+([a-z0-9-]+)\s+to\s+([a-z0-9-]+)/m.exec(text);
    if (title?.[1] !== undefined) return { route: "/", sectionId: title[1], seam: `${title[1]}-${title[2] ?? ""}` };
  }
  const heading = /^#\s+(?:\d+\s+)?(.+)$/m.exec(text)?.[1]?.trim() ?? "";
  const match = readBlueprints(projectDir).sections.find(
    (section) => section.id === heading.toLowerCase() || section.title === heading,
  );
  if (match !== undefined) return { route: "/", sectionId: match.id };
  return null;
}

function routeHtmlFile(projectDir: string, route: string): string {
  const resolved = resolveSiteOutputDir(projectDir);
  const normalized = normalizeCompareRoute(route);
  if (normalized === "/") return resolved.entryAbs;
  const slug = normalized.replace(/^\//, "");
  const nested = path.join(resolved.abs, slug, "index.html");
  if (existsSync(nested)) return nested;
  const flat = path.join(resolved.abs, `${slug}.html`);
  if (existsSync(flat)) return flat;
  return nested;
}

function liveHtmlText(projectDir: string, sectionId: string, route = "/"): { hasLiveText: boolean; bakedOnly: boolean } {
  const file = routeHtmlFile(projectDir, route);
  if (!existsSync(file)) return { hasLiveText: false, bakedOnly: false };
  const html = readFileSync(file, "utf8");
  const matches = [
    ...html.matchAll(
      new RegExp(`<(?:section|div|main)[^>]*(?:id|data-section)=["']${sectionId}["'][^>]*>([\\s\\S]*?)</(?:section|div|main)>`, "gi"),
    ),
  ];
  if (matches.length !== 1) return { hasLiveText: false, bakedOnly: false };
  const section = matches[0]?.[1] ?? "";
  const text = section
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const baked = /<img\b[^>]*(?:alt|aria-label)\s*=\s*["'][^"']{8,}["']/i.test(section) && text.length < 8;
  return { hasLiveText: text.length >= 2, bakedOnly: baked };
}

function currentRevision(projectDir: string): string {
  return isBlueprintProject(projectDir) ? approvedRevisionDigest(projectDir) : "";
}

function currentOutputDigest(projectDir: string): string {
  return outputDigest(projectDir);
}

function expectedBlueprintChecks(
  projectDir: string,
  route: string,
  scenes: readonly LockedSceneTarget[],
  seams: readonly LockedSeamTarget[],
  floors: CompareConfig,
): CompareCheck[] {
  const revision = currentRevision(projectDir);
  const digest = currentOutputDigest(projectDir);
  const checks: CompareCheck[] = [];
  const blank = {
    revision,
    outputDigest: digest,
    route: normalizeCompareRoute(route),
    status: "pending" as const,
    reason: "",
    evidence: "",
  };
  for (const scene of scenes) {
    for (const dimension of ["composition", "spacing", "typography", "lighting", "color"] as const) {
      checks.push({
        ...blank,
        required: true,
        applicable: true,
        sectionId: scene.sectionId,
        viewport: "1440x900",
        dimension,
      });
    }
    checks.push({
      ...blank,
      required: true,
      applicable: true,
      sectionId: scene.sectionId,
      viewport: "390x844",
      dimension: "responsiveness",
    });
  }
  const video = seams.filter((seam) => seam.kind === "video");
  if (video.length === 0) {
    checks.push({
      ...blank,
      required: false,
      applicable: false,
      viewport: "1280x720",
      dimension: "motion",
      status: "not-applicable",
      reason: "No locked video clip. The clip comparison does not apply.",
    });
  } else {
    for (const seam of video) {
      checks.push({
        ...blank,
        required: floors.motionBlocking,
        applicable: true,
        sectionId: seam.from,
        seam: `${seam.from}-${seam.to}`,
        viewport: "1280x720",
        dimension: "motion",
      });
    }
  }
  return checks;
}

function stampCheckIdentity(projectDir: string, checks: CompareCheck[]): void {
  const revision = currentRevision(projectDir);
  const digest = currentOutputDigest(projectDir);
  for (const check of checks) {
    check.revision = revision;
    check.outputDigest = digest;
  }
}

function markChecks(
  checks: CompareCheck[],
  match: (check: CompareCheck) => boolean,
  status: CompareCheckStatus,
  reason: string,
  evidence = "",
): void {
  for (const check of checks) {
    if (!match(check)) continue;
    check.status = status;
    check.reason = reason;
    if (evidence !== "") check.evidence = evidence;
  }
}

function dimensionBoardFromChecks(
  checks: readonly CompareCheck[],
  faults: readonly CompFault[],
): Record<CompDimension, CompDimensionStatus> {
  const board = {
    composition: "pending",
    spacing: "pending",
    typography: "pending",
    lighting: "pending",
    color: "pending",
    motion: "pending",
    responsiveness: "pending",
  } as Record<CompDimension, CompDimensionStatus>;
  for (const dimension of COMP_DIMENSIONS) {
    const rows = checks.filter((check) => check.dimension === dimension);
    if (rows.length === 0) {
      board[dimension] = "pending";
      continue;
    }
    if (rows.some((check) => check.status === "fail")) board[dimension] = "fail";
    else if (rows.some((check) => check.status === "pending")) board[dimension] = "pending";
    else if (rows.some((check) => check.status === "skipped")) board[dimension] = "skipped";
    else if (rows.every((check) => check.status === "not-applicable")) board[dimension] = "not-applicable";
    else board[dimension] = "pass";
  }
  for (const fault of faults) {
    if (!fault.blocking) continue;
    const dimension = fault.dimension ?? inferDimension(fault.view, fault.area);
    board[dimension] = "fail";
  }
  return board;
}

function checksReady(checks: readonly CompareCheck[]): boolean {
  return checks.every((check) => {
    if (!check.required) return check.status !== "fail" && check.status !== "pending";
    if (!check.applicable) return check.status === "not-applicable" || check.status === "pass";
    return check.status === "pass";
  });
}

function ownerReviewSummary(
  faults: readonly CompFault[],
  composites: readonly string[],
  checks: readonly CompareCheck[] = [],
): string {
  const blocked = faults.filter((fault) => fault.blocking);
  const skipped = checks.filter((check) => check.status === "skipped");
  const pending = checks.filter((check) => check.status === "pending" || (check.required && check.status !== "pass" && check.status !== "not-applicable"));
  if (blocked.length === 0 && skipped.length === 0 && pending.length === 0 && (checks.length === 0 || checksReady(checks))) {
    return "The built sections match the locked blueprints.";
  }
  const dimensions = [...new Set(blocked.map((fault) => fault.dimension ?? inferDimension(fault.view, fault.area)))];
  const sections = [...new Set(blocked.map((fault) => fault.sectionId).filter((id): id is string => id !== undefined && id !== ""))];
  const skipReasons = [...new Set(skipped.map((check) => check.reason).filter((reason) => reason !== ""))];
  return [
    blocked.length === 0 ? "The visual checks are not complete." : "The built page does not match the locked blueprint.",
    sections.length === 0 ? "" : `Sections: ${sections.join(", ")}.`,
    dimensions.length === 0 ? "" : `Failing dimensions: ${dimensions.join(", ")}.`,
    skipReasons.join(" "),
    blocked.map((fault) => fault.fault).join(" "),
    checks
      .filter((check) => check.status === "fail" && check.reason !== "")
      .map((check) => check.reason)
      .join(" "),
    pending.length === 0 ? "" : "Required checks are still waiting.",
    composites.length === 0 ? "" : `Composites: ${composites.join(", ")}.`,
    blocked.length === 0 ? "" : "Review the side-by-side pictures and send a targeted correction.",
  ]
    .filter((line) => line !== "")
    .join(" ");
}

export function compareEvidenceHolds(projectDir: string, revision: string, digest: string): boolean {
  const dir = path.join(projectDir, BLUEPRINT_REPORT_DIR);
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
    let report: BlueprintCompareReport;
    try {
      report = JSON.parse(readFileSync(path.join(dir, name), "utf8")) as BlueprintCompareReport;
    } catch {
      return false;
    }
    if (!Array.isArray(report.checks) || report.checks.length === 0) return false;
    const reportRevision = report.revision ?? "";
    if (reportRevision !== "" && reportRevision !== revision) continue;
    if (reportRevision !== revision) return false;
    if (report.outputDigest !== undefined && report.outputDigest !== "" && digest !== "" && report.outputDigest !== digest) {
      return false;
    }
    for (const check of report.checks) {
      if (check.revision !== "" && check.revision !== revision) return false;
      if (check.outputDigest !== "" && digest !== "" && check.outputDigest !== digest) return false;
      if ((check.status as string) === "skip") continue;
      if (check.required && check.applicable && check.status !== "pass") return false;
      if (check.required && !check.applicable && check.status !== "not-applicable" && check.status !== "pass") return false;
      if (check.status === "fail" || check.status === "pending") return false;
    }
    if (report.ready === false) return false;
    current += 1;
  }
  if (current === 0) return false;
  return sceneReviewEvidenceHolds(projectDir, revision, digest);
}

export function readBlueprintCompareReport(projectDir: string, promptId: string): BlueprintCompareReport | null {
  const file = path.join(projectDir, BLUEPRINT_REPORT_DIR, `blueprint-compare-${promptId}.json`);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as BlueprintCompareReport;
  } catch {
    return null;
  }
}

function writeBlueprintReport(
  projectDir: string,
  promptId: string,
  repairRounds: number,
  clean: boolean,
  faults: readonly CompFault[],
  composites: readonly string[],
  identity: VisualIdentity | null,
  checks: readonly CompareCheck[] = [],
): BlueprintCompareReport {
  stampCheckIdentity(projectDir, checks as CompareCheck[]);
  const ready = clean && (checks.length === 0 || checksReady(checks));
  const warnings = [
    ...new Set(
      checks
        .filter((check) => check.status === "skipped" || check.status === "pending" || check.status === "not-applicable")
        .map((check) => check.reason)
        .filter((reason) => reason !== ""),
    ),
  ];
  const report: BlueprintCompareReport = {
    promptId,
    clean: ready,
    ready,
    repairRounds,
    revision: currentRevision(projectDir),
    outputDigest: currentOutputDigest(projectDir),
    dimensions: checks.length === 0 ? dimensionBoardFromChecks([], faults) : dimensionBoardFromChecks(checks, faults),
    checks: [...checks],
    faults: [...faults],
    composites: [...composites],
    identity,
    ownerReview: ownerReviewSummary(faults, composites, checks),
    ...(warnings.length === 0 ? {} : { warnings }),
  };
  const dir = path.join(projectDir, BLUEPRINT_REPORT_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `blueprint-compare-${promptId}.json`), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return report;
}

async function shootBlueprintRound(
  projectDir: string,
  promptId: string,
  route: string,
  scenes: readonly LockedSceneTarget[],
  url: string,
  floors: CompareConfig,
  identity: VisualIdentity | null,
  deps: CompGateDeps,
  browser: BrowserDeps,
): Promise<RoundShot> {
  const reports: CompViewReport[] = [];
  const faults: CompFault[] = [];
  const composites: string[] = [];
  const compPaths: string[] = [];
  const shoot = deps.shoot ?? browser.shoot;
  const compare = deps.compare ?? browser.compare;
  const review = deps.think ?? ((req: CompThinkRequest) => productionThink(projectDir, req));
  const views: Array<{ view: CompView; viewport: { width: number; height: number } }> = [
    { view: "desktop", viewport: BLUEPRINT_DESKTOP },
    { view: "mobile", viewport: BLUEPRINT_MOBILE },
  ];
  for (const scene of scenes) {
    for (const view of views) {
      const shotRel = `${compareDir(promptId)}/${scene.sectionId}-${view.view}-shot.png`;
      const compositeRel = `${compareDir(promptId)}/${scene.sectionId}-${view.view}.jpg`;
      const shotAbs = path.join(projectDir, shotRel);
      const compositeAbs = path.join(projectDir, compositeRel);
      mkdirSync(path.dirname(shotAbs), { recursive: true });
      await withTimeout(
        shoot({
          url,
          route,
          view: view.view,
          viewport: view.viewport,
          fullPage: false,
          out: shotAbs,
          timeoutMs: SHOOT_MS,
          sectionId: scene.sectionId,
        }),
        SHOOT_MS + 2_000,
        "The page shot timed out.",
      );
      const metrics = await withTimeout(
        compare({
          shot: shotAbs,
          comp: path.join(projectDir, scene.file),
          view: view.view,
          out: compositeAbs,
          ...(identity === null ? {} : { identityPalette: identity.palette }),
        }),
        COMPARE_MS,
        "The compare timed out.",
      );
      if (!Number.isFinite(metrics.layout) || !Number.isFinite(metrics.palette)) {
        throw new Error("The compare did not return scores.");
      }
      reports.push({
        view: `${scene.sectionId}-${view.view}`,
        layout: metrics.layout,
        palette: metrics.palette,
        edge: metrics.edge,
        composite: compositeRel,
        comp: scene.file,
        shot: shotRel,
        width: metrics.width,
        height: metrics.height,
      });
      composites.push(compositeRel);
      compPaths.push(scene.file);
      faults.push(...metricFaults(view.view, metrics, floors, scene.sectionId));
      const reviewed = await withTimeout(
        review({
          view: view.view,
          comp: path.join(projectDir, scene.file),
          shot: shotAbs,
          composite: compositeAbs,
          identity,
          sectionId: scene.sectionId,
        }),
        COMPARE_MS,
        "The compare review timed out.",
      );
      for (const fault of dropComplianceFaults(readFaults(reviewed))) {
        faults.push({ ...fault, sectionId: scene.sectionId, dimension: fault.dimension ?? inferDimension(fault.view, fault.area) });
      }
    }
    const live = await inspectSectionText(projectDir, url, scene.sectionId, deps, browser, route);
    if (!live.hasLiveText || live.bakedOnly) {
      faults.push({
        view: "desktop",
        area: scene.sectionId,
        fault: "The section has no live HTML text.",
        expected: "Words stay in the page, not baked into an image.",
        fix: "Put the headline and body in live HTML.",
        blocking: true,
        dimension: "typography",
        sectionId: scene.sectionId,
      });
    }
  }
  return { reports, faults, composites, compPaths };
}

function skipMotionChecks(checks: CompareCheck[], reason: string): void {
  markChecks(checks, (check) => check.dimension === "motion" && check.applicable, "skipped", reason);
}

async function reviewBlueprintMotion(
  projectDir: string,
  promptId: string,
  route: string,
  sectionId: string | undefined,
  url: string,
  floors: CompareConfig,
  identity: VisualIdentity | null,
  deps: CompGateDeps,
  browser: BrowserDeps,
  checks: CompareCheck[],
): Promise<{ faults: CompFault[]; sheets: string[]; skipped: boolean; reason: string }> {
  const seams = lockedSeams(projectDir, sectionId, route).filter((seam) => seam.kind === "video");
  if (seams.length === 0) {
    markChecks(
      checks,
      (check) => check.dimension === "motion",
      "not-applicable",
      "No locked video clip. The clip comparison does not apply.",
    );
    return { faults: [], sheets: [], skipped: false, reason: "" };
  }
  const ffmpeg = deps.ffmpeg ?? browser.ffmpeg;
  if (!(await ffmpeg())) {
    const reason = "motion unverified: ffmpeg missing";
    note(deps, "Skipped the motion compare. ffmpeg is not on PATH.");
    skipMotionChecks(checks, reason);
    return { faults: [], sheets: [], skipped: true, reason };
  }
  const record = deps.recordMotion ?? browser.recordMotion;
  if (deps.recordMotion === undefined && deps.shoot !== undefined) {
    const reason = "motion unverified: recording is not connected";
    note(deps, "Skipped the motion compare. Recording is not connected.");
    skipMotionChecks(checks, reason);
    return { faults: [], sheets: [], skipped: true, reason };
  }
  const extract = deps.extractFrames ?? browser.extractFrames;
  const sheet = deps.contactSheet ?? browser.contactSheet;
  const review = deps.think ?? ((req: CompThinkRequest) => productionThink(projectDir, req));
  const seconds = Math.min(10, loadConfig(projectDir).design.motionRefs.seconds);
  const faults: CompFault[] = [];
  const sheets: string[] = [];
  let skipped = false;
  let skipReason = "";
  for (const seam of seams) {
    const seamId = `${seam.from}-${seam.to}`;
    const outDir = path.join(projectDir, compareDir(promptId), seamId, "record");
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    try {
      const recorded = await withTimeout(
        record({
          url,
          route,
          sectionId: seam.from,
          toSectionId: seam.to,
          seconds,
          longHeight: LONG_HEIGHT,
          outDir,
          timeoutMs: seconds * 1000 + 15_000,
        }),
        seconds * 1000 + 20_000,
        "The motion recording timed out.",
      );
      const built = await extract(recorded.video, path.join(outDir, "built"), 12, false);
      const sketched = await extract(path.join(projectDir, seam.file), path.join(outDir, "sketch"), 12, false);
      if (built.length === 0 || sketched.length === 0) {
        throw new Error("The motion frames could not be read.");
      }
      const sheetRel = `${compareDir(promptId)}/${seamId}/motion.jpg`;
      const sheetAbs = path.join(projectDir, sheetRel);
      await sheet([...sketched, ...built], sheetAbs);
      sheets.push(sheetRel);
      const reviewed = await withTimeout(
        review({
          view: "motion",
          comp: path.join(projectDir, seam.file),
          shot: sheetAbs,
          composite: sheetAbs,
          identity,
          sectionId: seam.from,
        }),
        COMPARE_MS,
        "The compare review timed out.",
      );
      const seamFaults: CompFault[] = [];
      for (const fault of dropComplianceFaults(readFaults(reviewed))) {
        seamFaults.push({
          ...fault,
          view: "motion",
          dimension: "motion",
          sectionId: seam.from,
          blocking: floors.motionBlocking && fault.blocking,
        });
      }
      faults.push(...seamFaults);
      const failed = seamFaults.some((fault) => fault.blocking);
      markChecks(
        checks,
        (check) => check.seam === seamId,
        failed ? "fail" : "pass",
        failed ? "The locked clip does not match the built motion." : "",
        sheetRel,
      );
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : "The clip could not be read.";
      note(deps, reason);
      markChecks(checks, (check) => check.seam === seamId, "skipped", `motion unverified: ${reason}`);
      skipped = true;
      skipReason = skipReason === "" ? `motion unverified: ${reason}` : skipReason;
    }
  }
  return { faults, sheets, skipped, reason: skipReason };
}

async function reviewMotion(
  projectDir: string,
  promptId: string,
  route: string,
  sectionId: string | undefined,
  url: string,
  views: readonly ApprovedCompView[],
  floors: CompareConfig,
  deps: CompGateDeps,
  browser: BrowserDeps,
): Promise<{ faults: CompFault[]; sheets: string[] }> {
  const clips = approvedSectionClips(projectDir, route, sectionId);
  if (clips.length === 0) return { faults: [], sheets: [] };
  const record = deps.recordMotion ?? browser.recordMotion;
  if (deps.recordMotion === undefined && deps.shoot !== undefined) {
    note(deps, "Skipped the motion compare. Recording is not connected.");
    return { faults: [], sheets: [] };
  }
  const ffmpeg = deps.ffmpeg ?? browser.ffmpeg;
  const hasFfmpeg = await ffmpeg();
  if (!hasFfmpeg) {
    note(deps, "Skipped the motion compare. ffmpeg is not on PATH.");
    return { faults: [], sheets: [] };
  }
  const extract = deps.extractFrames ?? browser.extractFrames;
  const sheet = deps.contactSheet ?? browser.contactSheet;
  const review = deps.think ?? ((req: CompThinkRequest) => productionThink(projectDir, req));
  const long = views.find((view) => view.view === "desktop-long");
  const longHeight = long?.viewport[1] ?? LONG_HEIGHT;
  const motion = loadConfig(projectDir).design.motionRefs;
  const seconds = motion.seconds;
  const recordedSeconds = Math.min(10, seconds);
  if (seconds > recordedSeconds) {
    note(deps, "The motion compare is partial. The recording stops at 10 seconds.");
  }
  const loop = motion.mode === "loop";
  const faults: CompFault[] = [];
  const sheets: string[] = [];
  const limited = clips.slice(0, 3);
  for (const clip of limited) {
    const outDir = path.join(projectDir, compareDir(promptId), compSlug(route), clip.sectionId, "record");
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    const recorded = await withTimeout(
      record({
        url,
        route,
        ...(sectionId === undefined ? {} : { sectionId }),
        seconds: recordedSeconds,
        ...(clip.band === undefined ? {} : { band: { y: clip.band.y, height: clip.band.height } }),
        longHeight,
        outDir,
        timeoutMs: recordedSeconds * 1000 + 15_000,
      }),
      recordedSeconds * 1000 + 20_000,
      "The motion recording timed out.",
    );
    const built = await extract(recorded.video, path.join(outDir, "built"), 12, loop);
    const sketched = await extract(path.join(projectDir, clip.file), path.join(outDir, "sketch"), 12, loop);
    const sheetRel = `${compareDir(promptId)}/${compSlug(route)}/${clip.sectionId}/motion.jpg`;
    const sheetAbs = path.join(projectDir, sheetRel);
    await sheet([...sketched, ...built], sheetAbs);
    sheets.push(sheetRel);
    const reviewed = await withTimeout(
      review({ view: "motion", comp: path.join(projectDir, clip.file), shot: sheetAbs, composite: sheetAbs }),
      COMPARE_MS,
      "The compare review timed out.",
    );
    for (const fault of readFaults(reviewed)) {
      faults.push({
        ...fault,
        view: "motion",
        blocking: floors.motionBlocking && fault.blocking,
      });
    }
  }
  return { faults, sheets };
}

function blocking(faults: readonly CompFault[]): CompFault[] {
  return faults.filter((fault) => fault.blocking);
}

/**
 * Shoot each approved view, score it, and ask for one vision review.
 * A blocking miss is one fix turn, then a reshoot, up to design.compare.rounds.
 * Out of rounds, the queue pauses. A prompt with no page skips.
 */
export async function runCompGate(
  projectDir: string,
  promptId: string,
  page: string | { route: string; sectionId?: string } | null,
  deps: CompGateDeps = {},
): Promise<CompGateResult> {
  if (!PROMPT_ID.test(promptId)) throw new Error("Name the prompt.");
  const floors = loadConfig(projectDir).design.compare;
  const blueprintTarget = blueprintPromptTarget(projectDir, promptId);
  const pageTarget = resolvePage(projectDir, promptId, page);
  const target = mergeCompareTarget(pageTarget, blueprintTarget);
  if (target === null) {
    note(deps, SKIP_NO_PAGE);
    writeReports(projectDir, promptId, "", 0, false, SKIP_NO_PAGE, floors, [], []);
    return { status: "skipped", reason: SKIP_NO_PAGE, roundsUsed: 0, composites: [], faults: [] };
  }
  const routeHint = normalizeCompareRoute(
    target.route !== undefined && target.route !== ""
      ? target.route
      : (routeForTarget(projectDir, target) ?? "/"),
  );
  const scenes = lockedScenes(projectDir, target.sectionId, routeHint);
  if (scenes.length > 0) {
    return runBlueprintGate(projectDir, promptId, { ...target, route: routeHint }, scenes, floors, deps);
  }
  const route = routeForTarget(projectDir, { ...target, route: target.route ?? routeHint });
  if (route === null) {
    note(deps, SKIP_NO_ROUTE);
    writeReports(projectDir, promptId, "", 0, false, SKIP_NO_ROUTE, floors, [], []);
    return { status: "skipped", reason: SKIP_NO_ROUTE, roundsUsed: 0, composites: [], faults: [] };
  }
  const views = approvedCompViews(projectDir, route);
  if (views.length === 0) {
    note(deps, SKIP_NO_SKETCH);
    writeReports(projectDir, promptId, route, 0, false, SKIP_NO_SKETCH, floors, [], []);
    return { status: "skipped", reason: SKIP_NO_SKETCH, roundsUsed: 0, composites: [], faults: [] };
  }

  const needsBrowser = deps.shoot === undefined || deps.compare === undefined;
  const browser = needsBrowser ? await loadBrowserDeps() : emptyBrowser();
  let session: CompPreviewSession | null = null;
  const pauseInfra = async (): Promise<CompGateResult> => {
    const composites = compositePaths(projectDir, promptId);
    try {
      await pauseQueue(projectDir, promptId, composites, deps);
    } catch {
      // A later pause write is what the desk reads when this one fails.
    }
    note(deps, PAUSE_INFRA);
    return { status: "paused", reason: PAUSE_INFRA, roundsUsed: 0, composites, faults: [] };
  };
  try {
    if (needsBrowser && browser.begin !== undefined) await browser.begin();
    try {
      if (deps.preview !== undefined) {
        session = await withTimeout(deps.preview(projectDir), PREVIEW_MS, "Preview timed out.");
      } else if (deps.shoot === undefined) {
        session = await withTimeout(browser.preview(projectDir), PREVIEW_MS, "Preview timed out.");
      }
      if (session !== null && session.port === DESK_PORT) {
        throw new Error("Refusing the desk port 4175. The compare uses the site preview.");
      }
    } catch (error: unknown) {
      note(deps, error instanceof Error ? error.message : PAUSE_INFRA);
      return pauseInfra();
    }
    const url = session === null ? "http://127.0.0.1/" : pageUrl(session.url, route);
    let reports: CompViewReport[] = [];
    let faults: CompFault[] = [];
    let composites: string[] = [];
    let roundsUsed = 0;
    for (let attempt = 1; attempt <= floors.rounds; attempt += 1) {
      roundsUsed = attempt;
      let shot: RoundShot;
      try {
        shot = await shootRound(projectDir, promptId, route, views, url, floors, deps, browser);
      } catch (error: unknown) {
        note(deps, error instanceof Error ? error.message : PAUSE_INFRA);
        return pauseInfra();
      }
      reports = shot.reports;
      faults = shot.faults;
      composites = shot.composites;
      if (blocking(faults).length === 0) {
        try {
          const motion = await reviewMotion(
            projectDir,
            promptId,
            route,
            target.sectionId,
            url,
            views,
            floors,
            deps,
            browser,
          );
          faults = [...faults, ...motion.faults];
          if (motion.sheets.length > 0) composites = [...composites, ...motion.sheets];
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : "The motion compare did not finish.";
          note(deps, message);
          if (floors.motionBlocking) return pauseInfra();
          note(deps, "Skipped the motion compare. The clip could not be read.");
        }
      }
      if (needsBrowser && blocking(faults).length === 0) {
        try {
          const review = await runProductionSceneReview(projectDir, url, route, deps.ffmpeg);
          faults = [...faults, ...review.faults];
          if (review.skipped) {
            writeReports(projectDir, promptId, route, roundsUsed, false, review.reason, floors, reports, faults);
            await pauseQueue(projectDir, promptId, composites, deps);
            note(deps, review.reason);
            return { status: "paused", reason: review.reason, roundsUsed, composites, faults };
          }
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : "Scene review did not finish.";
          note(deps, message);
          return pauseInfra();
        }
      }
      const blocked = blocking(faults);
      if (blocked.length === 0) {
        writeReports(projectDir, promptId, route, roundsUsed, true, "", floors, reports, faults);
        return { status: "clean", reason: "", roundsUsed, composites, faults };
      }
      writeReports(projectDir, promptId, route, roundsUsed, false, "", floors, reports, faults);
      if (attempt === floors.rounds || deps.rerun === undefined) {
        await pauseQueue(projectDir, promptId, composites, deps);
        note(deps, PAUSE_MISMATCH);
        return { status: "paused", reason: PAUSE_MISMATCH, roundsUsed, composites, faults };
      }
      note(deps, "Comp compare failed. Sending the page back for a fix.");
      await deps.rerun({
        text: withLessons(projectDir, fixText(blocked, shot.compPaths, composites), blocked),
        faults: blocked,
        compPaths: [...shot.compPaths],
        composites: [...composites],
        round: attempt,
      });
    }
    await pauseQueue(projectDir, promptId, composites, deps);
    note(deps, PAUSE_MISMATCH);
    return { status: "paused", reason: PAUSE_MISMATCH, roundsUsed, composites, faults };
  } finally {
    if (session !== null) await shutPreview(session);
    if (needsBrowser && browser.end !== undefined) await browser.end();
  }
}

async function runBlueprintGate(
  projectDir: string,
  promptId: string,
  target: { route?: string; sectionId?: string } | null,
  scenes: readonly LockedSceneTarget[],
  floors: CompareConfig,
  deps: CompGateDeps,
): Promise<CompGateResult> {
  const route = normalizeCompareRoute(target?.route && target.route !== "" ? target.route : "/");
  const identity = readVisualIdentity(projectDir);
  const seams = lockedSeams(projectDir, target?.sectionId, route);
  const checks = expectedBlueprintChecks(projectDir, route, scenes, seams, floors);
  writeBlueprintReport(projectDir, promptId, 0, false, [], [], identity, checks);
  if (deps.shoot === undefined && deps.compare === undefined && !chromiumInstalled(projectDir)) {
    note(deps, "Skipped the compare. Playwright Chromium is not installed.");
    markChecks(checks, () => true, "skipped", "Playwright Chromium is not installed.");
    writeBlueprintReport(projectDir, promptId, 0, false, [], [], identity, checks);
    return { status: "skipped", reason: "Playwright Chromium is not installed.", roundsUsed: 0, composites: [], faults: [] };
  }
  const needsBrowser = deps.shoot === undefined || deps.compare === undefined;
  const browser = needsBrowser ? await loadBrowserDeps() : emptyBrowser();
  let session: CompPreviewSession | null = null;
  const pauseInfra = async (): Promise<CompGateResult> => {
    const composites = compositePaths(projectDir, promptId);
    try {
      await pauseQueue(projectDir, promptId, composites, deps);
    } catch {
      // A later pause write is what the desk reads when this one fails.
    }
    note(deps, PAUSE_INFRA);
    writeBlueprintReport(projectDir, promptId, 0, false, [], composites, identity, checks);
    return { status: "paused", reason: PAUSE_INFRA, roundsUsed: 0, composites, faults: [] };
  };
  try {
    if (needsBrowser && browser.begin !== undefined) await browser.begin();
    try {
      if (deps.preview !== undefined) {
        session = await withTimeout(deps.preview(projectDir), PREVIEW_MS, "Preview timed out.");
      } else if (deps.shoot === undefined) {
        session = await withTimeout(browser.preview(projectDir), PREVIEW_MS, "Preview timed out.");
      }
      if (session !== null && session.port === DESK_PORT) {
        throw new Error("Refusing the desk port 4175. The compare uses the site preview.");
      }
    } catch (error: unknown) {
      note(deps, error instanceof Error ? error.message : PAUSE_INFRA);
      return pauseInfra();
    }
    const url = session === null ? "http://127.0.0.1/" : pageUrl(session.url, route);
    let reports: CompViewReport[] = [];
    let faults: CompFault[] = [];
    let composites: string[] = [];
    let repairRounds = 0;
    const maxRepair = floors.maxRepairRounds;
    for (;;) {
      stampCheckIdentity(projectDir, checks);
      for (const check of checks) {
        if (check.status === "not-applicable") continue;
        check.status = "pending";
        check.reason = "";
      }
      let shot: RoundShot;
      try {
        shot = await shootBlueprintRound(
          projectDir,
          promptId,
          route,
          scenes,
          url,
          floors,
          identity,
          deps,
          browser,
        );
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : PAUSE_INFRA;
        note(deps, message);
        if (/missing|duplicat|HTTP|not 200/i.test(message)) {
          const sectionId = target?.sectionId ?? scenes[0]?.sectionId;
          faults = [
            {
              view: "desktop",
              area: sectionId ?? "page",
              fault: message,
              expected: "The requested section matches exactly one visible element on this route.",
              fix: "Give the section one stable id and rebuild that section.",
              blocking: true,
              dimension: "composition",
              ...(sectionId === undefined ? {} : { sectionId }),
            },
          ];
          markChecks(checks, (check) => check.dimension !== "motion", "fail", message);
          shot = { reports: [], faults, composites: [], compPaths: [] };
        } else {
          return pauseInfra();
        }
      }
      reports = shot.reports;
      faults = shot.faults;
      composites = shot.composites;
      if (shot.reports.length > 0) {
        for (const scene of scenes) {
          const sceneFaults = faults.filter((fault) => fault.sectionId === scene.sectionId && fault.blocking);
          for (const check of checks) {
            if (check.sectionId !== scene.sectionId || check.dimension === "motion") continue;
            const failed = sceneFaults.some(
              (fault) => (fault.dimension ?? inferDimension(fault.view, fault.area)) === check.dimension,
            );
            const shotRel = `${compareDir(promptId)}/${scene.sectionId}-${check.viewport === "390x844" ? "mobile" : "desktop"}-shot.png`;
            check.status = failed ? "fail" : "pass";
            check.reason = failed ? "The built section does not match the locked blueprint." : "";
            check.evidence = existsSync(path.join(projectDir, shotRel)) ? shotRel : check.evidence;
          }
        }
      }
      if (blocking(faults).length === 0) {
        const motion = await reviewBlueprintMotion(
          projectDir,
          promptId,
          route,
          target?.sectionId,
          url,
          floors,
          identity,
          deps,
          browser,
          checks,
        );
        faults = [...faults, ...motion.faults];
        if (motion.sheets.length > 0) composites = [...composites, ...motion.sheets];
        if (motion.skipped && floors.motionBlocking) {
          writeReports(projectDir, promptId, route, 0, false, "", floors, reports, faults);
          writeBlueprintReport(projectDir, promptId, 0, false, faults, composites, identity, checks);
          await pauseQueue(projectDir, promptId, composites, deps);
          note(deps, motion.reason === "" ? "motion unverified: the clip check could not run." : motion.reason);
          return {
            status: "paused",
            reason: motion.reason === "" ? "motion unverified: the clip check could not run." : motion.reason,
            roundsUsed: 0,
            composites,
            faults,
          };
        }
      }
      const hero = scenes.find((scene) => scene.sectionId === readBlueprints(projectDir).sections[0]?.id);
      if (hero !== undefined && blocking(faults).length === 0) {
        const shotPath = path.join(projectDir, `${compareDir(promptId)}/${hero.sectionId}-desktop-shot.png`);
        try {
          const review = await reviewHeroFreshEyes(
            {
              projectDir,
              shot: existsSync(shotPath) ? shotPath : "",
              headline: hero.title,
              brand: identity?.sourceHeroFile ?? hero.title,
            },
            deps.heroReview !== undefined
              ? async (req) =>
                  deps.heroReview?.({ shot: req.shot, headline: req.headline, brand: req.brand }) ?? {
                    verdict: "ship",
                    findings: [],
                  }
              : deps.think !== undefined
                ? async () => ({ verdict: "ship" as const, findings: [] })
                : undefined,
          );
          if (review.verdict === "fix") {
            for (const finding of review.findings.slice(0, 5)) {
              faults.push({
                view: "desktop",
                area: hero.sectionId,
                fault: finding.detail,
                expected: "The first screen names this brand, shows its signature, and does not read as a template.",
                fix: finding.detail,
                blocking: true,
                dimension: finding.check === "layout" ? "composition" : "typography",
                sectionId: hero.sectionId,
              });
            }
          }
        } catch (error: unknown) {
          note(deps, error instanceof Error ? error.message : "The hero review did not finish.");
        }
      }
      if (needsBrowser && blocking(faults).length === 0) {
        try {
          const review = await runProductionSceneReview(projectDir, url, route, deps.ffmpeg);
          faults = [...faults, ...review.faults];
          if (review.skipped) {
            writeReports(projectDir, promptId, route, repairRounds, false, review.reason, floors, reports, faults);
            writeBlueprintReport(projectDir, promptId, repairRounds, false, faults, composites, identity, checks);
            await pauseQueue(projectDir, promptId, composites, deps);
            note(deps, review.reason);
            return { status: "paused", reason: review.reason, roundsUsed: repairRounds, composites, faults };
          }
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : "Scene review did not finish.";
          note(deps, message);
          return pauseInfra();
        }
      }
      const blocked = blocking(faults);
      const ready = blocked.length === 0 && checksReady(checks);
      writeReports(projectDir, promptId, route, repairRounds, ready, "", floors, reports, faults);
      writeBlueprintReport(projectDir, promptId, repairRounds, ready, faults, composites, identity, checks);
      if (ready) {
        return { status: "clean", reason: "", roundsUsed: repairRounds, composites, faults };
      }
      if (blocked.length === 0) {
        await pauseQueue(projectDir, promptId, composites, deps);
        note(deps, ownerReviewSummary(faults, composites, checks));
        return { status: "paused", reason: PAUSE_MISMATCH, roundsUsed: repairRounds, composites, faults };
      }
      if (repairRounds >= maxRepair || deps.rerun === undefined) {
        await pauseQueue(projectDir, promptId, composites, deps);
        note(deps, ownerReviewSummary(blocked, composites, checks));
        return { status: "paused", reason: PAUSE_MISMATCH, roundsUsed: repairRounds, composites, faults };
      }
      repairRounds += 1;
      const failingSection = blocked.find((fault) => fault.sectionId !== undefined)?.sectionId;
      const dimensions = [
        ...new Set(blocked.map((fault) => fault.dimension ?? inferDimension(fault.view, fault.area))),
      ];
      note(deps, "Blueprint compare failed. Sending the failing section back for a fix.");
      await deps.rerun({
        text: withLessons(projectDir, fixText(blocked, shot.compPaths, composites, failingSection), blocked),
        faults: blocked,
        compPaths: [...shot.compPaths],
        composites: [...composites],
        round: repairRounds,
        ...(failingSection === undefined ? {} : { sectionId: failingSection }),
        dimensions,
      });
    }
  } finally {
    if (session !== null) await shutPreview(session);
    if (needsBrowser && browser.end !== undefined) await browser.end();
  }
}

function compositePaths(projectDir: string, promptId: string): string[] {
  const dir = compareDir(promptId);
  const names = ["desktop.jpg", "desktop-long.jpg", "mobile.jpg", "motion.jpg"];
  const found: string[] = [];
  for (const name of names) {
    const rel = `${dir}/${name}`;
    if (existsSync(path.join(projectDir, rel))) found.push(rel);
  }
  const root = path.join(projectDir, dir);
  if (!existsSync(root)) return found;
  const walk = (folder: string, rel: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const nextRel = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(path.join(folder, entry.name), nextRel);
      else if ((entry.name === "motion.jpg" || entry.name.endsWith(".jpg")) && !found.includes(nextRel)) found.push(nextRel);
    }
  };
  walk(root, dir);
  return found;
}

function emptyBrowser(): BrowserDeps {
  const missing = async (): Promise<never> => {
    throw new Error("The compare is not connected.");
  };
  return {
    shoot: missing,
    compare: missing,
    preview: missing,
    recordMotion: missing,
    inspectText: missing,
    ffmpeg: async () => false,
    extractFrames: async () => [],
    contactSheet: async () => undefined,
  };
}
