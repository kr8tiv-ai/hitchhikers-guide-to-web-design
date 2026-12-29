/**
 * Site build runner. Approve writes the prompt files and this module
 * consumes the queue one prompt at a time. Tests inject a spawn function.
 * The live spawn is installed only when a desk or CLI command asks for it.
 */
import { spawn } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { hiddenChildOptions } from "../hidden-child.ts";
import { packagedModule, packagedPackage } from "../packaged-dir.ts";
import { GrokMissingError, resolveGrokCommand } from "../ai/grok-cli.ts";
import { appendAiOutcome } from "../ai/think.ts";
import {
  BILLING_TOP_UP,
  classifyGrokFailure,
  isRawJsonLine,
  sanitizeFailureReason,
} from "../ai/grok-failure.ts";
import { buildContextPacket, renderContextPacket } from "../context/packet.ts";
import {
  auditOutsideAccess,
  buildConfinementArgs,
  outsideWarning,
  outsideWriteReason,
  relativizePromptText,
  type OutsideAccess,
} from "./site-confine.ts";
import { launchProcess } from "../process-launch.ts";
import { LockHeld } from "../lock.ts";
import {
  lastFinishedPrompt,
  loadQueue,
  resumeQueue,
  saveQueue,
  type QueueFile,
  type QueuePause,
  type QueueStatus,
} from "../queue-file.ts";
import { writeBrandKit } from "../brand/kit-from-interview.ts";
import { approvedRendererBlock } from "./approved-build-inputs.ts";
import {
  CHAT_DISALLOWED_TOOLS,
  CHAT_FILE_SCHEMA,
  CHAT_LAYOUT_TOOLS,
  afterChatBuildStep,
  chatBuildStepTitle,
  chatCloseFindings,
  chatContinuationText,
  chatCorrectionPrompt,
  chatPlanRequirements,
  chatPromptEffort,
  chatPromptImages,
  chatRepairPromptPath,
  chatSiteBuildActive,
  chatTurnCap,
  downscaleChatImage,
  finishChatSiteBuild,
  noteChatBuildProgress,
  noteChatPhotoProgress,
  parseChatFiles,
  planChatSiteBuild,
  prepareChatSiteBuild,
  readChatBuildPlan,
  refreshChatBuildPrompts,
  runChatAstroBuild,
  writeChatDesignTokens,
  writeChatFiles,
  writeChatRepairPrompt,
} from "./chat-site-build.ts";
import { CHAT_PHOTO_FAIL, chatMediaGenerationReady, prepareChatSectionMedia } from "./chat-section-media.ts";
import { readFlowBuildJob, writeFlowBuildJob } from "./approved-build-inputs.ts";
import { compsWaiting } from "../spec/comps.ts";
import { installBlueprintBuildQueue } from "../spec/blueprint-export.ts";
import { resolveSiteOutputDir, siteOutputReady } from "../spec/site-output.ts";
import { readBlueprintCompareReport, runCompGate, type CompFixTurn, type CompGateDeps } from "../spec/comp-gate.ts";
import {
  readSectionRepair,
  updateSectionRepair,
  type SectionRepairEvidence,
  type SectionRepairRequest,
} from "../spec/learn-taste.ts";
import {
  approvedRevisionDigest,
  outputDigest,
  readBuildRevision,
  chromiumInstalled,
  writeBuildRevision,
} from "../spec/build-revision.ts";
import { lessonsForRepair, onAcceptedCorrection } from "../spec/lessons.ts";
import { readReviewProtocol } from "../spec/review-protocol.ts";
import { visualTruthForPrompt, writeVisualTruth } from "../spec/visual-truth.ts";
import { RenderApprovalError, clearPageRenderRunner } from "../spec/page-renders.ts";
import { clearReferenceCaptureRunner } from "../spec/reference-shots.ts";
import { extractReferenceDesign, resolveReferenceTransport } from "../brand/reference-system.ts";
import { designDriftFindings } from "../spec/design-drift.ts";
import { constitutionBlock, VISUAL_CONSTITUTION_REL } from "../spec/visual-constitution.ts";
import { derivedSiteName, writeDesignMd, writeMotionModule } from "../spec/design-outputs.ts";
import { REFERENCE_PHASES, recordPhasePrompt } from "../spec/skills.ts";
import { generateBriefPlan, planFromBrief, type BriefAnswer } from "../spec/brief-plan.ts";
import { decideStack, writeStackDecision } from "../spec/stack-from-brief.ts";
import { styleWorldFrom } from "../spec/art-direction.ts";
import { writeSectionStillPlan } from "../spec/section-stills.ts";
import { writeAccountsSite } from "../accounts/site.ts";
import { resolveProjectMedia } from "../spec/media-plan.ts";
import { clearScrollFilm, writeScrollFilm } from "../spec/scroll-film.ts";
import {
  designLanguageFor,
  knowledgeRoot,
  sectionIdOf,
  type DesignLibrary,
  type DesignPackNote,
  type PickedDesignNote,
  type GalleryNote,
} from "../spec/design-language.ts";
import {
  PlanCoverageError,
  checkPlanCoverage,
  planCoverageMessage,
  planCoverageRows,
  type CoverageGap,
  type CoverageRow,
  type CoverageTask,
} from "../spec/plan-coverage.ts";
import { SITE_RULES, type SitePromptSkeleton, type SiteStack } from "../spec/site-prompts.ts";
import { auditSignature } from "../spec/signature-audit.ts";
import { readSignatureMoments, signaturePromptBlock } from "../spec/signature-moments.ts";
import { commitGeneratedFiles } from "../spec/commit-generated.ts";
import { refreshEnginePromptText } from "../spec/prompt-refresh.ts";
import { formatDocumentHeadFailure, promptChecksDocumentHead, scanDocumentHead } from "../spec/site-head.ts";
import {
  formatPlaceholderContactFailure,
  formatRepeatedSentenceFailure,
  scanPlaceholderContacts,
  scanRepeatedSentences,
  type SurfaceHit,
} from "../spec/site-surface.ts";
import {
  conceptSourceFiles,
  duplicateSourceCounts,
  sourceScan,
  type SourceScan,
  formatConceptImageFailure,
  formatDuplicateBlockFailure,
  formatEmptyGalleryFailure,
  formatHomeListingsFailure,
  repeatedHeading,
  repeatedSentenceSources,
  scanConceptImages,
  scanDuplicateBlocks,
  scanEmptyGalleries,
  scanHomeListings,
} from "../spec/site-structure.ts";
import { MISSING_FACT_FALLBACK } from "../spec/site-rules.ts";
import {
  collectVisibleCopyHits,
  countVisibleCopy,
  distHtmlForOwnedSource,
  formatFixBeforeFinish,
  isCompCompareCloseReason,
  isDesignDriftCloseReason,
  isSurfaceCloseReason,
  isVisitorSource,
  judgeVisibleCopy,
  parseVisibleCopyBaseline,
  promptIsSiteWideCopy,
  promptRequiresFullVisibleCopy,
  scanVisibleCopyText,
  shouldScanVisibleCopy,
  type VisibleCopyBaseline,
  type VisibleCopyHit,
} from "../spec/visible-copy.ts";
import { motionLintReason } from "../spec/motion-lint.ts";
import { variantStructureClose } from "../spec/variant-structure-gate.ts";
import { readProjectDisplayName } from "../project-file/display-name.ts";
import { loadFacts } from "./suggest.ts";
import { judgeTurnCap, turnLimitReason, type TurnCap } from "./site-turn.ts";

export const BUILD_MODEL = "grok-4.7-build-fast";
export const BUILD_EFFORT = "xhigh";
/** How often a live build looks for a running row whose process is gone. */
export const BUILD_WATCHDOG_INTERVAL_MS = 30_000;
/** A live child with no stream output for this long is settled. */
export const BUILD_IDLE_MS = 30 * 60 * 1000;
/** After a stream `end` event, wait this long for the child to exit. */
export const BUILD_EXIT_GRACE_MS = 5_000;
/**
 * Silence after a finished turn (`available_commands` then `usage`) before
 * stopping a child that never emits `end`. A background dev server can hold
 * grok open after the turn is done. The wait is at least this long.
 * Orphan `tool_call_update` lines from that server must not restart it.
 */
const TURN_TAIL_FLOOR_MS = 5_000;
/** Tail kept for `available_commands`, a signed `usage` line, and trailing updates. */
const TURN_TAIL_BUFFER_CHARS = 128_000;

const GUIDE_ENTRY_ID = "guide-entry";
const PROMPT_ID = /^\d{3}$/;
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".hitchhiker",
  ".playwright-mcp",
  ".astro",
  ".next",
  ".svelte-kit",
  ".vercel",
  ".output",
  ".pnpm-store",
  "dist",
]);
const LINE_CAP = 6;
const LINE_CHARS = 180;
const FILE_CAP = 40;

export interface BuildSpawnRequest {
  command: string;
  args: readonly string[];
  cwd: string;
  promptId: string;
  model: string;
  effort: string;
  onOutput?: (chunk: string) => void;
}

export interface BuildSpawnResult {
  code: number | null;
  stdout: string;
  stderr: string;
  errorCode: string | null;
}

export interface BuildSpawnHandle {
  pid: number;
  /** Resolves on stdio `close` or spawn error. May never resolve if the pipes stay open. */
  done: Promise<BuildSpawnResult>;
  /**
   * Resolves on child `exit`, which can arrive before `close`.
   * When omitted, `done` is the only exit signal.
   */
  exited?: Promise<number | null>;
  /** Stop a child that is still alive after the stream has ended. */
  stop?: () => void;
}

export type BuildSpawn = (request: BuildSpawnRequest) => BuildSpawnHandle;

export interface SiteBuildGateInfo {
  projectDir: string;
  promptId: string;
  files: readonly string[];
}

/** Runs after a clean exit, before the row is marked passed. Throw to fail the row. */
export type SiteBuildGate = (info: SiteBuildGateInfo) => Promise<void> | void;

export interface SiteBuildWatch {
  intervalMs: number;
  idleMs: number;
  exitGraceMs: number;
}

export interface BuildRunView {
  promptId: string;
  status: "queued" | "running" | "passed" | "failed" | "interrupted";
  model: string;
  effort: string;
  startedAt: string;
  elapsedMs: number;
  lastLines: string[];
  filesWritten: string[];
  reason: string;
  pid: number | null;
  /** What restart recovery did. Empty when this run was not recovered. */
  recovery: string;
  /** True after a billing failure. The queue does not start the next prompt. */
  paused?: boolean;
  /** Plain escalation for the drive. Empty when there is none. */
  escalation?: string;
  /** Tool calls whose path resolved outside the project. Capped, no file contents. */
  outsideAccess: OutsideAccess[];
  /** Turns reported by the stream. Null when the run did not say. */
  turns: number | null;
  /** Readable chat-flow step title. Empty on the older build path. */
  stepTitle?: string;
  /** Desk turn cap. Null when the desk set none. */
  turnCap: number | null;
  /** Final stop reason that meant a cap, or empty. */
  stopReason: string;
  /** Grok session to continue. Empty when the stream did not name one. */
  sessionId: string;
  /** True after the one unattended turn-cap retry for this prompt. */
  autoRetried: boolean;
  /** True when the row failed because of a turn cap. */
  turnLimited: boolean;
}

export interface BuildRecoveryInput {
  promptId: string;
  cleanEnd: boolean;
  outputsExist: boolean;
  rerunAlready: boolean;
}

export type BuildRecoveryDecision =
  | { action: "verify" }
  | { action: "rerun"; reason: string }
  | { action: "interrupt"; reason: string };

export type BuildContinueOutcome = "started" | "live" | "idle" | "rejected";

interface RunFile {
  promptId: string;
  status: BuildRunView["status"];
  model: string;
  effort: string;
  startedAt: string;
  elapsedMs: number;
  lastLines: string[];
  filesWritten: string[];
  reason: string;
  pid: number | null;
  recovery: string;
  /** True after an automatic restart rerun has been issued for this prompt. */
  recoveryRerun: boolean;
  paused?: boolean;
  escalation?: string;
  outsideAccess?: OutsideAccess[];
  turns?: number | null;
  turnCap?: number | null;
  stopReason?: string;
  sessionId?: string;
  autoRetried?: boolean;
  /** The next spawn continues this session. Human Retry sets it. */
  resumeNext?: boolean;
  turnLimited?: boolean;
  /** Readable chat-flow step title. Empty on the older build path. */
  stepTitle?: string;
  /** Visible-copy counts taken before this prompt's session. A retry replaces it. */
  copyBaseline?: VisibleCopyBaseline;
}

interface TurnStamp {
  turns: number | null;
  turnCap: number | null;
  stopReason: string;
  sessionId: string;
  autoRetried: boolean;
  turnLimited: boolean;
}

let runner: BuildSpawn | null = null;
const projectRunners = new Map<string, BuildSpawn | null>();
/** Env captured by installLiveBuildRunner. Stub runners are absent, so tests skip the grok lookup. */
const liveBuildEnvs = new WeakMap<BuildSpawn, NodeJS.ProcessEnv>();
type SiteBuildFailureSink = (projectDir: string, error: unknown) => void;
let siteBuildFailureSink: SiteBuildFailureSink | null = null;

export class BuildRunnerMissingError extends Error {
  constructor() {
    super("The build could not start: no build runner is installed. Run hh doctor.");
    this.name = "BuildRunnerMissingError";
  }
}

/** Desk hook for a build that rejected before or while it was running. */
export function setSiteBuildFailureSink(sink: SiteBuildFailureSink | null): void {
  siteBuildFailureSink = sink;
}

const jobs = new Map<string, Promise<void>>();
const lastJobs = new Map<string, Promise<void>>();
const repairJobs = new Map<string, Promise<SectionRepairRequest>>();
const lastRepairJobs = new Map<string, Promise<SectionRepairRequest>>();
const watchOverrides = new Map<string, SiteBuildWatch>();
const buildGates = new Map<string, SiteBuildGate>();
const sectionStillRunners = new Map<string, (projectDir: string) => Promise<void>>();
const beautyRunners = new Map<string, (projectDir: string, promptId: string) => Promise<void>>();
const compGates = new Map<string, CompGateDeps>();

interface LiveBuild {
  projectDir: string;
  promptId: string;
  pid: number | null;
  intervalMs: number;
  idleMs: number;
  lastActivity: number;
  lastScan: number;
  force: (result: BuildSpawnResult) => void;
  /** Stop the child before the row is settled. Absent when the handle has no stop. */
  stop?: () => void;
}

const liveBuilds = new Map<string, LiveBuild>();
let watchTimer: ReturnType<typeof setInterval> | null = null;
/** Serializes adopt and resume so two clicks share one spawn. */
const controlChains = new Map<string, Promise<unknown>>();
const continueJobs = new Map<string, Promise<BuildContinueOutcome>>();
const recoveries = new Map<string, Promise<void>>();

const DEFAULT_WATCH: SiteBuildWatch = {
  intervalMs: BUILD_WATCHDOG_INTERVAL_MS,
  idleMs: BUILD_IDLE_MS,
  exitGraceMs: BUILD_EXIT_GRACE_MS,
};

export function setBuildRunner(next: BuildSpawn | null): void {
  runner = next;
}

export function getBuildRunner(): BuildSpawn | null {
  return runner;
}

/** Per-project override so two desks in one process do not share a spawn. */
export function setProjectBuildRunner(projectDir: string, next: BuildSpawn | null): void {
  projectRunners.set(path.resolve(projectDir), next);
}

export function clearProjectBuildRunner(projectDir: string): void {
  projectRunners.delete(path.resolve(projectDir));
}

export function hasProjectBuildRunner(projectDir: string): boolean {
  return projectRunners.has(path.resolve(projectDir));
}

export function siteBuildWatchConfig(projectDir?: string): SiteBuildWatch {
  if (projectDir === undefined) return { ...DEFAULT_WATCH };
  return { ...(watchOverrides.get(path.resolve(projectDir)) ?? DEFAULT_WATCH) };
}

export function configureSiteBuildWatch(projectDir: string, options: Partial<SiteBuildWatch>): void {
  const key = path.resolve(projectDir);
  const prev = watchOverrides.get(key) ?? DEFAULT_WATCH;
  watchOverrides.set(key, {
    intervalMs: finiteMs(options.intervalMs, prev.intervalMs),
    idleMs: finiteMs(options.idleMs, prev.idleMs),
    exitGraceMs: finiteMs(options.exitGraceMs, prev.exitGraceMs),
  });
  rearmWatch();
}

export function setSiteBuildGate(projectDir: string, gate: SiteBuildGate | null): void {
  const key = path.resolve(projectDir);
  if (gate === null) buildGates.delete(key);
  else buildGates.set(key, gate);
}

/**
 * Desk step for section stills. It runs once, after the last art-direction
 * prompt passes, and it does not pause the queue or wait for a confirm.
 */
export function setSectionStillRunner(
  projectDir: string,
  runner: ((projectDir: string) => Promise<void>) | null,
): void {
  const key = path.resolve(projectDir);
  if (runner === null) sectionStillRunners.delete(key);
  else sectionStillRunners.set(key, runner);
}

/** Desk beauty gate. Runs after a brand or jury prompt passes. A missing runner is a no-op. */
export function setBeautyRunner(
  projectDir: string,
  runner: ((projectDir: string, promptId: string) => Promise<void>) | null,
): void {
  const key = path.resolve(projectDir);
  if (runner === null) beautyRunners.delete(key);
  else beautyRunners.set(key, runner);
}

/**
 * Tests replace the compare shooter, the review, and the preview.
 * Null clears the override. A desk build uses the real preview and Chromium.
 */
export function setCompGateDeps(projectDir: string, deps: CompGateDeps | null): void {
  const key = path.resolve(projectDir);
  if (deps === null) compGates.delete(key);
  else compGates.set(key, deps);
}

export function compGateDepsFor(projectDir: string): CompGateDeps {
  return compGates.get(path.resolve(projectDir)) ?? {};
}

/**
 * Tests point selection at a design-library directory (the folder that
 * contains `entries/`). Null uses the packaged library. A process-wide
 * seam, cleared by the test when the call returns.
 */
let designLibraryDirOverride: string | null = null;

export function setDesignLibraryDir(dir: string | null): void {
  designLibraryDirOverride = dir === null || dir.trim() === "" ? null : dir;
}

function resolveDesignLibraryDir(): string {
  return designLibraryDirOverride ?? path.join(knowledgeRoot(), "design-library");
}

export function resetSiteBuildWatch(projectDir: string): void {
  const key = path.resolve(projectDir);
  watchOverrides.delete(key);
  buildGates.delete(key);
  sectionStillRunners.delete(key);
  beautyRunners.delete(key);
  compGates.delete(key);
  clearReferenceCaptureRunner(projectDir);
  clearPageRenderRunner(projectDir);
  liveBuilds.delete(key);
  rearmWatch();
}

/**
 * Settle a running row whose child is gone or whose stream has gone quiet.
 * Pass a project directory to scan that build immediately. The interval
 * uses each build's own period so a short test interval cannot fail another build.
 */
export function runBuildWatchdog(projectDir?: string): void {
  const now = Date.now();
  const only = projectDir === undefined ? null : path.resolve(projectDir);
  for (const job of liveBuilds.values()) {
    if (only !== null && job.projectDir !== only) continue;
    if (only === null && now - job.lastScan < job.intervalMs) continue;
    job.lastScan = now;
    const dead = !pidAlive(job.pid);
    const idle = now - job.lastActivity >= job.idleMs;
    if (!dead && !idle) continue;
    try {
      job.stop?.();
    } catch {
      // A child that already exited has nothing to stop.
    }
    job.force(watchResult());
  }
  if (projectDir !== undefined) void recoverSiteBuild(projectDir);
}

/**
 * Clean `end` with `stopReason: end_turn` in a run log.
 * Split chunks are fine. Any other stop reason is not a clean end.
 */
export function logHasCleanEnd(log: string): boolean {
  return readEndReason(log) === "end_turn";
}

/** Pure recovery choice. Gates and the queue stay with the caller. */
export function decideBuildRecovery(input: BuildRecoveryInput): BuildRecoveryDecision {
  if (input.cleanEnd && input.outputsExist) return { action: "verify" };
  const reason = rerunReason(input.promptId);
  if (input.rerunAlready) return { action: "interrupt", reason };
  return { action: "rerun", reason };
}

/**
 * Desk start and the watchdog. A running row whose child is gone is
 * verified from its log or rerun once. A live in-process job is left alone.
 */
export function recoverSiteBuild(projectDir: string): Promise<void> {
  const key = path.resolve(projectDir);
  const existing = recoveries.get(key);
  if (existing) return existing;
  const job = recoverBody(projectDir);
  recoveries.set(key, job);
  void job.finally(() => {
    if (recoveries.get(key) === job) recoveries.delete(key);
  });
  return job;
}

/**
 * Continue from the first prompt that has not passed.
 * Two callers share one run. A live child makes this a no-op success.
 */
export function continueSiteBuild(projectDir: string, promptId?: string): Promise<BuildContinueOutcome> {
  const key = path.resolve(projectDir);
  if (jobs.has(key)) return Promise.resolve("live");
  const existing = continueJobs.get(key);
  if (existing) return existing;
  const job = continueBody(projectDir, promptId);
  continueJobs.set(key, job);
  void job.finally(() => {
    if (continueJobs.get(key) === job) continueJobs.delete(key);
  });
  return job;
}

/**
 * grok --help lists --max-turns with no default, so omitting it leaves the
 * run uncapped. A site build stops on a real blocker, not a turn count.
 */
export function buildSpawnArgs(
  cwd: string,
  promptPath: string,
  resumeSessionId?: string,
  options?: { effort?: string; images?: readonly string[]; maxTurns?: number; chat?: boolean },
): string[] {
  const head = ["--no-auto-update", "--no-alt-screen"];
  if (resumeSessionId !== undefined && resumeSessionId !== "") head.push("--resume", resumeSessionId);
  const effort = options?.effort !== undefined && options.effort !== "" ? options.effort : BUILD_EFFORT;
  const images = options?.images ?? [];
  const promptFile = images.length > 0 ? writeImagePromptFile(cwd, promptPath, images, options?.chat === true) : promptPath;
  const chat = options?.chat === true;
  return [
    ...head,
    "--prompt-file",
    promptFile,
    "-m",
    BUILD_MODEL,
    "--cwd",
    cwd,
    "--output-format",
    chat ? "json" : "streaming-json",
    "--effort",
    effort,
    ...(options?.maxTurns !== undefined && options.maxTurns > 0 ? ["--max-turns", String(options.maxTurns)] : []),
    ...(chat
      ? [
          "--tools",
          CHAT_LAYOUT_TOOLS,
          "--disallowed-tools",
          CHAT_DISALLOWED_TOOLS,
          "--json-schema",
          JSON.stringify(CHAT_FILE_SCHEMA),
        ]
      : []),
    ...buildConfinementArgs(cwd),
  ];
}

/** Same image content blocks grok-cli.ts writes for --prompt-json. */
function writeImagePromptFile(cwd: string, promptPath: string, images: readonly string[], chat = false): string {
  const prompt = readOptional(promptPath);
  const blocks: Array<Record<string, string>> = [{ type: "text", text: prompt }];
  for (const image of images) {
    if (!existsSync(image)) continue;
    const attached = chat ? downscaleChatImage(cwd, image) : image;
    const bytes = readFileSync(attached);
    if (bytes.byteLength > 20 * 1024 * 1024) continue;
    blocks.push({
      type: "image",
      mimeType: imageMime(attached),
      data: bytes.toString("base64"),
    });
  }
  const dir = path.join(cwd, ".hitchhiker", "tmp");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `prompt-${path.basename(promptPath, path.extname(promptPath))}.json`);
  writeFileSync(file, JSON.stringify(blocks), "utf8");
  return file;
}

function imageMime(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    case ".svg":
      return "image/svg+xml";
    default:
      return "application/octet-stream";
  }
}

function effortForPrompt(projectDir: string, promptId: string): string {
  const chat = chatPromptEffort(projectDir, promptId);
  if (chat !== "") return chat;
  const text = readOptional(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`));
  const match = /^effort:\s*(\S+)\s*$/m.exec(text);
  const effort = match?.[1]?.trim() ?? "";
  return effort === "" ? BUILD_EFFORT : effort;
}

export function installLiveBuildRunner(env: NodeJS.ProcessEnv = process.env): void {
  const spawn: BuildSpawn = (request) => {
    let command = request.command;
    try {
      command = resolveGrokCommand(env);
    } catch (error: unknown) {
      const message = error instanceof GrokMissingError ? error.message : "grok is not on PATH. Run hh doctor.";
      return {
        pid: 0,
        done: Promise.resolve({ code: 127, stdout: "", stderr: message, errorCode: "ENOENT" }),
      };
    }
    return spawnLiveBuild(command, request, env);
  };
  liveBuildEnvs.set(spawn, env);
  setBuildRunner(spawn);
}

/**
 * Refuse to mark a build started when nothing can run it.
 * A stub runner is not the live grok spawn, so it does not need grok on PATH.
 */
export function assertSiteBuildReady(projectDir: string): void {
  const spawnFn = runnerFor(projectDir);
  if (spawnFn === null) throw new BuildRunnerMissingError();
  const env = liveBuildEnvs.get(spawnFn);
  if (env === undefined) return;
  resolveGrokCommand(env);
}

/** True when this project's runner is the live Grok CLI spawn. */
export function isLiveBuildRunner(projectDir: string): boolean {
  const spawnFn = runnerFor(projectDir);
  return spawnFn !== null && liveBuildEnvs.has(spawnFn);
}

/** Fire the queue. A rejection is recorded on the desk instead of disappearing. */
export function launchSiteBuild(projectDir: string): void {
  void ensureSiteBuild(projectDir).catch((error: unknown) => {
    queueMicrotask(() => {
      try {
        siteBuildFailureSink?.(projectDir, error);
      } catch {
        // Recording the desk error must not hide the rejection.
      }
    });
  });
}

export interface LiveBuildLaunch {
  /** Injected so a test can simulate win32 without patching process.platform. */
  platform?: NodeJS.Platform;
  spawnImpl?: typeof spawn;
}

/** Drop leftover children of `<projectDir>/.hitchhiker/tmp` and keep the directory. */
function pruneProjectTmpDir(projectDir: string, keepAbs: string | null = null): void {
  const tmpDir = path.join(projectDir, ".hitchhiker", "tmp");
  const keep = keepAbs === null ? null : path.resolve(keepAbs);
  try {
    for (const entry of readdirSync(tmpDir)) {
      const abs = path.join(tmpDir, entry);
      if (keep !== null && path.resolve(abs) === keep) continue;
      try {
        rmSync(abs, { recursive: true, force: true });
      } catch (error: unknown) {
        if (!lockedRemoveError(error)) throw error;
      }
    }
  } catch (error: unknown) {
    if (!lockedRemoveError(error)) throw error;
  }
  try {
    mkdirSync(tmpDir, { recursive: true });
  } catch {
    /* ignore */
  }
}

function lockedRemoveError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  const code = error.code;
  return code === "EBUSY" || code === "EPERM" || code === "ENOENT";
}

/** A session prompt written under tmp must survive the live spawn's prune. */
function sessionFileInTmp(projectDir: string, args: readonly string[]): string | null {
  const index = args.indexOf("--prompt-file");
  const file = index === -1 ? undefined : args[index + 1];
  if (file === undefined || file === "") return null;
  const tmpDir = path.resolve(projectDir, ".hitchhiker", "tmp");
  const abs = path.resolve(file);
  const rel = path.relative(tmpDir, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return abs;
}

/**
 * The live build spawn. Tests pass platform and spawnImpl.
 * The desk calls this with neither, so it uses this process and node spawn.
 */
export function spawnLiveBuild(
  command: string,
  request: BuildSpawnRequest,
  env: NodeJS.ProcessEnv,
  launch: LiveBuildLaunch = {},
): BuildSpawnHandle {
  const tmpDir = path.join(request.cwd, ".hitchhiker", "tmp");
  pruneProjectTmpDir(request.cwd, sessionFileInTmp(request.cwd, request.args));
  const child = launchProcess(
    command,
    request.args,
    {
      cwd: request.cwd,
      env: { ...env, TMP: tmpDir, TEMP: tmpDir, TMPDIR: tmpDir },
      stdio: ["ignore", "pipe", "pipe"],
    },
    launch.platform ?? process.platform,
    launch.spawnImpl ?? spawn,
  );
  let stdout = "";
  let stderr = "";
  const take = (chunk: string, which: "out" | "err"): void => {
    const text = String(chunk);
    if (which === "out") stdout = tailText(stdout, text);
    else stderr = tailText(stderr, text);
    request.onOutput?.(text);
  };
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => take(chunk, "out"));
  child.stderr?.on("data", (chunk: string) => take(chunk, "err"));
  child.stdout?.on("error", () => undefined);
  child.stderr?.on("error", () => undefined);
  let settled = false;
  let resolveExit: (code: number | null) => void = () => undefined;
  const exited = new Promise<number | null>((resolve) => {
    resolveExit = resolve;
  });
  let exitNotified = false;
  const notifyExit = (code: number | null): void => {
    if (exitNotified) return;
    exitNotified = true;
    resolveExit(code);
  };
  const done = new Promise<BuildSpawnResult>((resolve) => {
    const finish = (result: BuildSpawnResult): void => {
      if (settled) return;
      settled = true;
      notifyExit(result.code);
      resolve(result);
    };
    child.on("error", (error: NodeJS.ErrnoException) => {
      finish({
        code: 127,
        stdout,
        stderr: tailText(stderr, error.message),
        errorCode: error.code ?? "SPAWN",
      });
    });
    // `exit` fires when the process is gone. `close` waits for stdio, which can
    // hang after grok has already ended the turn and left the queue running.
    child.on("exit", (code) => {
      notifyExit(code ?? null);
      finish({ code: code ?? null, stdout, stderr, errorCode: null });
      child.stdout?.destroy();
      child.stderr?.destroy();
    });
    child.on("close", (code) => {
      finish({ code: code ?? null, stdout, stderr, errorCode: null });
    });
  });
  return {
    pid: child.pid ?? 0,
    done,
    exited,
    stop: () => {
      if ((launch.platform ?? process.platform) === "win32" && child.pid !== undefined) {
        try {
          const killer = spawn(
            "taskkill",
            ["/pid", String(child.pid), "/T", "/F"],
            hiddenChildOptions({ stdio: "ignore" as const }),
          );
          killer.on("error", () => undefined);
          killer.unref();
        } catch {
          // The process is already gone.
        }
      }
      try {
        child.kill();
      } catch {
        // The process is already gone.
      }
    },
  };
}

function runnerFor(projectDir: string): BuildSpawn | null {
  const key = path.resolve(projectDir);
  if (projectRunners.has(key)) return projectRunners.get(key) ?? null;
  return runner;
}

/** The spawn a desk or test installed for this project, or the process runner. */
export function resolveBuildRunner(projectDir: string): BuildSpawn | null {
  return runnerFor(projectDir);
}

/** True while the shared site-build queue is writing this project. */
export function siteBuildInFlight(projectDir: string): boolean {
  return jobs.has(path.resolve(projectDir));
}

/** True while a Spec 032 section repair is writing this project. */
export function sectionRepairInFlight(projectDir: string): boolean {
  return repairJobs.has(path.resolve(projectDir));
}

type ProjectWriterHold = (projectDir: string) => boolean;
let projectWriterHold: ProjectWriterHold | null = null;

/** Spec 035 registers click-to-edit here so builds and section repairs wait their turn. */
export function setProjectWriterHold(hold: ProjectWriterHold | null): void {
  projectWriterHold = hold;
}

function projectWriterHeld(projectDir: string): boolean {
  return projectWriterHold?.(projectDir) === true;
}

/**
 * One Grok CLI turn for an owner-targeted edit. Uses the same project runner
 * as Spec 027 builds and Spec 032 section repairs.
 */
export async function spawnOwnerTargetedEdit(
  projectDir: string,
  promptPath: string,
  promptId: string,
): Promise<void> {
  const spawnFn = runnerFor(projectDir);
  if (spawnFn === null) throw new BuildRunnerMissingError();
  const handle = spawnFn({
    command: "grok",
    args: buildSpawnArgs(projectDir, promptPath),
    cwd: projectDir,
    promptId,
    model: BUILD_MODEL,
    effort: BUILD_EFFORT,
  });
  const result = await handle.done;
  if (result.code !== 0 || result.errorCode !== null) {
    throw new Error(result.stderr.trim() === "" ? "The element edit did not finish." : result.stderr.trim());
  }
}

export interface ProjectPlanCoverage {
  rows: CoverageRow[];
  ok: boolean;
  uncovered: CoverageGap[];
  message: string;
}

function chosenStack(projectDir: string, briefMarkdown: string, answers: readonly BriefAnswer[]): SiteStack {
  return writeStackDecision(projectDir, decideStack(briefMarkdown, answers)).pick;
}

/** Persist the stack record unless one is already on disk, and return the pick. */
export function recordStackDecision(projectDir: string, briefMarkdown: string): SiteStack {
  return chosenStack(projectDir, briefMarkdown, briefAnswers(projectDir));
}

function writeMediaPlanFile(projectDir: string, answers: readonly BriefAnswer[], brief = ""): void {
  const { plan, resolved } = resolveProjectMedia(projectDir, answers, brief);
  const dir = path.join(projectDir, ".hitchhiker");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "media-plan.json"), `${JSON.stringify({ ...plan, resolved }, null, 2)}\n`, "utf8");
}

function writeHomepageFilm(projectDir: string, answers: readonly BriefAnswer[], brief: string): void {
  const { resolved } = resolveProjectMedia(projectDir, answers, brief);
  if (resolved.kind === "still") {
    clearScrollFilm(projectDir);
    return;
  }
  if (resolved.kind === "awaiting-upload") {
    writeScrollFilm(projectDir, "", "hero-film.jpg", false);
    return;
  }
  if (resolved.kind === "video") {
    writeScrollFilm(projectDir, resolved.asset, "hero-film.jpg");
    return;
  }
  writeScrollFilm(projectDir, "hero-film.mp4", "hero-film.jpg");
}

function refreshBuildInputs(projectDir: string, briefMarkdown: string, answers: readonly BriefAnswer[]): void {
  const planned = planFromBrief(briefMarkdown, answers);
  writeSectionStillPlan(projectDir, briefMarkdown, answers, planned.pages);
  writeMediaPlanFile(projectDir, answers, briefMarkdown);
  writeAccountsSite(projectDir, answers, briefMarkdown);
  writeHomepageFilm(projectDir, answers, briefMarkdown);
}

function briefAnswers(projectDir: string): BriefAnswer[] {
  try {
    return loadFacts(projectDir).answers.map((answer) =>
      answer.status === undefined ? { id: answer.id, value: answer.value } : { id: answer.id, value: answer.value, status: answer.status },
    );
  } catch {
    return [];
  }
}

/** Numbered prompt files already on disk. Empty when the plan has not been written. */
export function readPromptTasks(projectDir: string): CoverageTask[] {
  const dir = path.join(projectDir, ".hitchhiker", "prompts");
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  names.sort();
  const tasks: CoverageTask[] = [];
  for (const name of names) {
    const match = /^(\d{3})\.md$/.exec(name);
    const promptId = match?.[1];
    if (match === null || promptId === undefined) continue;
    let text = "";
    try {
      text = readFileSync(path.join(dir, name), "utf8");
    } catch {
      continue;
    }
    const requirements: string[] = [];
    for (const line of text.split("\n")) {
      const req = /^Requirements:\s*(.+)$/.exec(line.trim());
      if (req === null || req[1] === undefined) continue;
      for (const id of req[1].split(",")) {
        const trimmed = id.trim();
        if (trimmed !== "") requirements.push(trimmed);
      }
    }
    tasks.push({ requirements, promptId });
  }
  return tasks;
}

/**
 * The same check the approve page and the approve handler use.
 * Existing prompt files are read as they stand. A missing plan is checked in memory and not written.
 */
export function projectPlanCoverage(projectDir: string, briefMarkdown: string): ProjectPlanCoverage {
  const answers = briefAnswers(projectDir);
  const planned = planFromBrief(briefMarkdown, answers);
  const existing = readPromptTasks(projectDir);
  // No prompt files yet: the brief is not a plan, so there is nothing to cover.
  if (existing.length === 0) return { rows: [], ok: false, uncovered: [], message: "" };
  const requirements = chatSiteBuildActive(projectDir) ? chatPlanRequirements(planChatSiteBuild(projectDir)) : planned.requirements;
  const rows = planCoverageRows(requirements, existing);
  const uncovered = rows.filter((row) => !row.covered).map((row) => ({ id: row.id, label: row.label }));
  return { rows, ok: uncovered.length === 0, uncovered, message: planCoverageMessage(uncovered) };
}

/** Write the prompt queue from the brief. Does not start the build and does not write DESIGN.md. */
export async function draftBriefPlan(projectDir: string, briefMarkdown: string): Promise<string[]> {
  if (chatSiteBuildActive(projectDir)) {
    const ids = prepareChatSiteBuild(projectDir, briefMarkdown);
    refreshBuildInputs(projectDir, briefMarkdown, briefAnswers(projectDir));
    writeChatDesignTokens(projectDir);
    await prepareChatSectionMedia(projectDir);
    refreshChatBuildPrompts(projectDir, briefMarkdown);
    writeVisualTruth(projectDir);
    return ids;
  }
  const answers = briefAnswers(projectDir);
  const stack = chosenStack(projectDir, briefMarkdown, answers);
  const existing = readPromptTasks(projectDir);
  if (existing.length > 0) {
    refreshBuildInputs(projectDir, briefMarkdown, answers);
    writeVisualTruth(projectDir);
    return existing
      .map((task) => task.promptId)
      .filter((id): id is string => typeof id === "string" && id !== "");
  }
  const planned = planFromBrief(briefMarkdown, answers);
  const { prompts } = generateBriefPlan(briefMarkdown, stack, answers);
  refreshBuildInputs(projectDir, briefMarkdown, answers);
  writeBrandKit(projectDir, answers);
  writeMotionModule(
    projectDir,
    briefMarkdown,
    answers,
    planned.pages.flatMap((page) => page.sections),
  );
  writeVisualTruth(projectDir);
  const packet = renderContextPacket(buildContextPacket(projectDir, "site-prompt"));
  const library = await attachDesignSelection(projectDir, readDesignLibrary(projectDir, briefMarkdown), briefMarkdown);
  const dir = path.join(projectDir, ".hitchhiker", "prompts");
  mkdirSync(dir, { recursive: true });
  const ids: string[] = [];
  for (const prompt of prompts) {
    writeFileSync(
      path.join(dir, `${prompt.id}.md`),
      renderPrompt(prompt, briefMarkdown, packet, projectDir, library),
      "utf8",
    );
    ids.push(prompt.id);
  }
  await writeSweepArtifacts(projectDir, briefMarkdown);
  return ids;
}

async function mergeBuildQueue(projectDir: string, ids: readonly string[]): Promise<void> {
  const queue = (await loadBuildQueue(projectDir)) ?? { items: [] };
  const kept = queue.items.filter((item) => item.id !== GUIDE_ENTRY_ID);
  const seen = new Set(kept.map((item) => item.id));
  for (const id of ids) {
    if (seen.has(id)) continue;
    kept.push({ id, kind: "build", status: "queued" });
    seen.add(id);
  }
  await saveBuildQueue(projectDir, queue.pause === undefined ? { items: kept } : { items: kept, pause: queue.pause });
}

async function replaceBuildQueue(projectDir: string, ids: readonly string[]): Promise<void> {
  const queue = (await loadBuildQueue(projectDir)) ?? { items: [] };
  const items = ids.map((id) => ({ id, kind: "build" as const, status: "queued" as const }));
  await saveBuildQueue(projectDir, queue.pause === undefined ? { items } : { items, pause: queue.pause });
}

export async function prepareSiteBuild(projectDir: string, briefMarkdown: string): Promise<string[]> {
  if (chatSiteBuildActive(projectDir)) {
    const answers = briefAnswers(projectDir);
    chosenStack(projectDir, briefMarkdown, answers);
    const ids = prepareChatSiteBuild(projectDir, briefMarkdown);
    refreshBuildInputs(projectDir, briefMarkdown, answers);
    writeChatDesignTokens(projectDir);
    await prepareChatSectionMedia(projectDir);
    refreshChatBuildPrompts(projectDir, briefMarkdown);
    writeVisualTruth(projectDir);
    await replaceBuildQueue(projectDir, ids);
    return ids;
  }
  const answers = briefAnswers(projectDir);
  const stack = chosenStack(projectDir, briefMarkdown, answers);
  const planned = planFromBrief(briefMarkdown, answers);
  const existing = readPromptTasks(projectDir);
  if (existing.length > 0) {
    const coverage = checkPlanCoverage(planned.requirements, existing);
    if (!coverage.ok) throw new PlanCoverageError(coverage.uncovered);
    refreshBuildInputs(projectDir, briefMarkdown, answers);
    writeVisualTruth(projectDir);
    const ids = existing
      .map((task) => task.promptId)
      .filter((id): id is string => typeof id === "string" && id !== "");
    await writeSweepArtifacts(projectDir, briefMarkdown);
    await mergeBuildQueue(projectDir, ids);
    installBlueprintBuildQueue(projectDir);
    return ids;
  }
  // The first prompt generation waits until every primary page has an
  // approved desktop sketch and an approved phone sketch. The long page
  // is included when design.comps.long is on. A project with no sitemap
  // has no primary pages, so this does not block it. Footer pages are
  // not gated. Later calls already have prompts and return above.
  const missing = compsWaiting(projectDir);
  if (missing.length > 0) {
    throw new RenderApprovalError(
      missing.map((item) => ({
        title: item.title,
        route: item.route,
        file: item.file,
        view: item.label,
      })),
    );
  }
  const { prompts } = generateBriefPlan(briefMarkdown, stack, answers);
  refreshBuildInputs(projectDir, briefMarkdown, answers);
  writeBrandKit(projectDir, answers);
  writeDesignMd(projectDir, briefMarkdown, answers);
  writeVisualTruth(projectDir);
  writeMotionModule(
    projectDir,
    briefMarkdown,
    answers,
    planned.pages.flatMap((page) => page.sections),
  );
  const coverage = checkPlanCoverage(planned.requirements, prompts);
  if (!coverage.ok) throw new PlanCoverageError(coverage.uncovered);
  const packet = renderContextPacket(buildContextPacket(projectDir, "site-prompt"));
  const library = await attachDesignSelection(projectDir, readDesignLibrary(projectDir, briefMarkdown), briefMarkdown);
  const dir = path.join(projectDir, ".hitchhiker", "prompts");
  mkdirSync(dir, { recursive: true });
  const ids: string[] = [];
  for (const prompt of prompts) {
    writeFileSync(
      path.join(dir, `${prompt.id}.md`),
      renderPrompt(prompt, briefMarkdown, packet, projectDir, library),
      "utf8",
    );
    ids.push(prompt.id);
  }
  await writeSweepArtifacts(projectDir, briefMarkdown);
  await mergeBuildQueue(projectDir, ids);
  installBlueprintBuildQueue(projectDir);
  return ids;
}

const REFERENCE_URL_LINE = /^Reference URL:\s*(https?:\/\/\S+)\s*$/im;

interface SectionRenderer {
  renderReferencedSections: (
    source: string,
    propsById: Readonly<Record<string, { words: string; imageCredit: string; display: string; body: string }>>,
  ) => string;
}

function isSectionRenderer(value: unknown): value is SectionRenderer {
  if (typeof value !== "object" || value === null) return false;
  const render = (value as { renderReferencedSections?: unknown }).renderReferencedSections;
  return typeof render === "function";
}

/**
 * Phase reference logs, the deterministic section library, and an optional
 * reference-URL extract. A failure here is recorded. It does not stop the queue.
 * Font licences are not read.
 */
async function writeSweepArtifacts(projectDir: string, briefMarkdown: string): Promise<void> {
  writePhaseReferenceLogs(projectDir);
  await writeLibrarySections(projectDir, briefMarkdown);
  await maybeExtractReference(projectDir, briefMarkdown);
}

function writePhaseReferenceLogs(projectDir: string): void {
  const dir = path.join(projectDir, ".hitchhiker", "reference-phases");
  mkdirSync(dir, { recursive: true });
  for (const phase of REFERENCE_PHASES) {
    const log = recordPhasePrompt(phase);
    const body = log.audit.ok ? log.text : `${log.text}\n\n${log.audit.problems.join("\n")}\n`;
    writeFileSync(path.join(dir, `${phase}.md`), body.endsWith("\n") ? body : `${body}\n`, "utf8");
  }
}

async function writeLibrarySections(projectDir: string, briefMarkdown: string): Promise<void> {
  const outDir = path.join(projectDir, ".hitchhiker", "sections");
  mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, "library.html");
  try {
    const prompts = path.join(projectDir, ".hitchhiker", "prompts");
    let source = briefMarkdown;
    try {
      for (const name of readdirSync(prompts)) {
        if (!name.endsWith(".md")) continue;
        source += `\n${readFileSync(path.join(prompts, name), "utf8")}`;
      }
    } catch {
      // A brief with no prompt files still renders the references it names.
    }
    const rendererUrl = pathToFileURL(packagedModule("templates", "src/section-render.ts"));
    const loaded: unknown = await import(rendererUrl.href);
    if (!isSectionRenderer(loaded)) throw new Error("The section renderer did not load.");
    const html = loaded.renderReferencedSections(source, {});
    writeFileSync(outFile, html.endsWith("\n") ? html : `${html}\n`, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : "The section library did not render.";
    writeFileSync(path.join(outDir, "library-error.txt"), `${message}\n`, "utf8");
  }
}

async function maybeExtractReference(projectDir: string, briefMarkdown: string): Promise<void> {
  const match = REFERENCE_URL_LINE.exec(briefMarkdown);
  const url = match?.[1];
  if (url === undefined) return;
  const noteDir = path.join(projectDir, ".hitchhiker", "brand");
  mkdirSync(noteDir, { recursive: true });
  const transport = resolveReferenceTransport();
  if (transport === null) {
    writeFileSync(path.join(noteDir, "reference-pending.txt"), `${url}\n`, "utf8");
    return;
  }
  const libraryRoot = path.join(projectDir, ".hitchhiker", "references");
  try {
    const result = await extractReferenceDesign({ url, transport, libraryRoot });
    writeFileSync(path.join(noteDir, "reference-extract.txt"), `${result.id}\n${result.tokenFile}\n`, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : "The reference extract failed.";
    writeFileSync(path.join(noteDir, "reference-extract.txt"), `failed\n${message}\n`, "utf8");
  }
}

export function ensureSiteBuild(projectDir: string): Promise<void> {
  const key = path.resolve(projectDir);
  const existing = jobs.get(key);
  if (existing) return existing;
  if (projectWriterHeld(projectDir)) {
    return Promise.reject(new Error("Wait for the element edit to finish before building."));
  }
  const spawnFn = runnerFor(projectDir);
  if (spawnFn === null) return Promise.reject(new BuildRunnerMissingError());
  const job = runJob(projectDir, spawnFn);
  jobs.set(key, job);
  lastJobs.set(key, job);
  void job.finally(() => {
    if (jobs.get(key) === job) jobs.delete(key);
  }).catch(() => undefined);
  return job;
}

export function siteBuildSettled(projectDir: string): Promise<void> {
  const key = path.resolve(projectDir);
  return jobs.get(key) ?? lastJobs.get(key) ?? Promise.resolve();
}

/**
 * A running row whose process is gone is recovered when a runner is installed.
 * With no runner, the row becomes interrupted and other running rows stay.
 * Returns true when this call changed that row or started recovery.
 */
export async function reconcileSiteBuild(projectDir: string): Promise<boolean> {
  const key = path.resolve(projectDir);
  if (jobs.has(key)) return false;
  const run = readRunFile(projectDir);
  if (run === null || run.status !== "running") return false;
  if (pidAlive(run.pid)) return false;
  if (chatSiteBuildActive(projectDir)) {
    settleDeadChatBuild(projectDir);
    await setStatus(projectDir, run.promptId, "failed");
    return true;
  }
  if (runnerFor(projectDir) !== null) {
    await recoverSiteBuild(projectDir);
    return true;
  }
  await setStatus(projectDir, run.promptId, "interrupted");
  writeRun(projectDir, {
    ...run,
    status: "interrupted",
    reason: "The build stopped before it finished.",
    pid: null,
    elapsedMs: elapsed(run),
  });
  return true;
}

export async function retrySiteBuild(projectDir: string, promptId: string): Promise<void> {
  const current = readRunFile(projectDir);
  const billing = current?.paused === true;
  const resume =
    !billing &&
    current !== null &&
    current.promptId === promptId &&
    current.turnLimited === true &&
    typeof current.sessionId === "string" &&
    current.sessionId !== "";
  await requeue(projectDir, promptId, "failed");
  if (billing) await unpausePrompts(projectDir);
  if (billing) clearBillingPause(projectDir);
  await releaseQueuePause(projectDir);
  await refreshUnpassedPrompts(projectDir, promptId);
  if (resume && current !== null) writeRun(projectDir, { ...current, resumeNext: true });
  launchSiteBuild(projectDir);
}

export async function resumeSiteBuild(projectDir: string, promptId: string): Promise<void> {
  const outcome = await continueSiteBuild(projectDir, promptId);
  if (outcome === "rejected" || outcome === "idle") throw new Error("That prompt is not waiting.");
}

/**
 * Desk start. A paused queue, a legacy queue with a paused row, or a running
 * row whose process is gone becomes a queue-wide pause after the last
 * finished prompt. Item statuses stay as they are. Nothing is started.
 */
export async function holdInterruptedQueue(projectDir: string, now: Date = new Date()): Promise<boolean> {
  const queueFile = path.join(projectDir, ".hitchhiker", "queue.json");
  try {
    if (!statSync(queueFile).isFile()) return false;
  } catch {
    return false;
  }
  const queue = await loadBuildQueue(projectDir);
  if (queue === null) return false;
  if (queue.pause !== undefined) return true;
  const legacyPaused = queue.items.some((item) => item.status === "paused");
  if (!legacyPaused && !runningIsInterrupted(projectDir, queue)) return false;
  const at = now.toISOString();
  await saveBuildQueue(projectDir, {
    items: queue.items.map((item) => ({ id: item.id, kind: item.kind, status: item.status })),
    pause: { at, after: lastFinishedPrompt(queue.items) },
  });
  return true;
}

function runningIsInterrupted(projectDir: string, queue: QueueFile): boolean {
  const running = queue.items.filter((item) => item.status === "running");
  if (running.length === 0) return false;
  const run = readRunFile(projectDir);
  const liveId = run !== null && run.status === "running" && pidAlive(run.pid) ? run.promptId : null;
  return running.some((item) => item.id !== liveId);
}

/** Clear the queue-wide pause and start the next prompt. Explicit Retry also clears it. Auto-retry does not. */
export async function resumePausedQueue(projectDir: string): Promise<void> {
  const queue = await loadBuildQueue(projectDir);
  if (queue === null) throw new Error("No queue file is on disk.");
  if (queue.pause === undefined) throw new Error("The queue is not paused.");
  await saveBuildQueue(projectDir, resumeQueue(queue));
  const outcome = await continueSiteBuild(projectDir);
  if (outcome === "rejected") throw new Error("That prompt is not waiting.");
}

/** A chat build whose process is gone is failed, so the desk can offer Build again. */
function settleDeadChatBuild(projectDir: string): void {
  if (!chatSiteBuildActive(projectDir)) return;
  if (jobs.has(path.resolve(projectDir))) return;
  const run = readRunFile(projectDir);
  if (run === null || run.status !== "running") return;
  if (pidAlive(run.pid)) return;
  const reason = "The build stopped before it finished.";
  writeRun(projectDir, {
    ...run,
    status: "failed",
    reason,
    pid: null,
    elapsedMs: elapsed(run),
  });
  markQueuePromptFailed(projectDir, run.promptId);
  noteChatBuildStopped(projectDir, reason);
}

function markQueuePromptFailed(projectDir: string, promptId: string): void {
  const file = path.join(projectDir, ".hitchhiker", "queue.json");
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || !Array.isArray((parsed as { items?: unknown }).items)) return;
    const queue = parsed as { items: Array<{ id?: unknown; status?: unknown }> };
    let changed = false;
    for (const item of queue.items) {
      if (item.id !== promptId || item.status === "failed") continue;
      item.status = "failed";
      changed = true;
    }
    if (changed) writeFileSync(file, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  } catch {
    // The desk still reads the failed run.
  }
}

function noteChatBuildStopped(projectDir: string, reason: string): void {
  const job = readFlowBuildJob(projectDir);
  writeFlowBuildJob(projectDir, {
    jobId: "",
    revision: job?.revision ?? "",
    preview: job?.preview ?? "",
    error: reason.trim() === "" ? "The site build did not finish." : reason,
  });
}

export function readBuildRun(projectDir: string): BuildRunView | null {
  settleDeadChatBuild(projectDir);
  const run = readRunFile(projectDir);
  if (run === null) return null;
  return {
    ...run,
    elapsedMs: run.status === "running" ? elapsed(run) : run.elapsedMs,
    outsideAccess: run.outsideAccess ?? [],
    turns: typeof run.turns === "number" ? run.turns : null,
    turnCap: typeof run.turnCap === "number" ? run.turnCap : null,
    stopReason: run.stopReason ?? "",
    sessionId: run.sessionId ?? "",
    autoRetried: run.autoRetried === true,
    turnLimited: run.turnLimited === true,
    stepTitle: typeof run.stepTitle === "string" ? run.stepTitle : chatBuildStepTitle(projectDir, run.promptId),
  };
}

async function prepareChatPhotosForBuild(projectDir: string): Promise<void> {
  if (!chatSiteBuildActive(projectDir)) return;
  await prepareChatSectionMedia(projectDir);
  if (!chatMediaGenerationReady(projectDir)) return;
  noteChatPhotoProgress(projectDir);
  await prepareChatSectionMedia(projectDir, { generate: true });
  const brief = readOptional(path.join(projectDir, ".hitchhiker", "SITE-BRIEF.md"));
  if (brief !== "") refreshChatBuildPrompts(projectDir, brief);
}

async function failChatPhotoStart(projectDir: string, reason: string): Promise<void> {
  const queue = await loadBuildQueue(projectDir);
  const next = queue?.items.find((item) => item.status === "queued" && PROMPT_ID.test(item.id));
  const promptId = next?.id ?? "001";
  await settleItem(projectDir, promptId, "failed", reason, [], []);
  noteChatBuildStopped(projectDir, reason);
}

async function runJob(projectDir: string, spawnFn: BuildSpawn): Promise<void> {
  const current = readRunFile(projectDir);
  if (current?.status === "running" && pidAlive(current.pid)) return;
  const { readBuildRevision } = await import("../spec/build-revision.ts");
  const startedGeneration = readBuildRevision(projectDir).generation;
  try {
    await prepareChatPhotosForBuild(projectDir);
    await refreshUnpassedPrompts(projectDir);
    await runQueue(projectDir, spawnFn);
  } catch (error: unknown) {
    const reason = error instanceof Error ? publicText(error.message) : "The build did not finish.";
    const run = readRunFile(projectDir);
    if (run?.status === "running") {
      await settleItem(
        projectDir,
        run.promptId,
        "failed",
        reason === "" ? "The build did not finish." : reason,
        run.lastLines,
        run.filesWritten,
        run.startedAt,
      );
      if (chatSiteBuildActive(projectDir)) noteChatBuildStopped(projectDir, reason);
      return;
    }
    if (chatSiteBuildActive(projectDir)) {
      await failChatPhotoStart(projectDir, reason === "" ? CHAT_PHOTO_FAIL : reason);
    }
  }
  const { finalizeApprovedBuild } = await import("./approved-build.ts");
  try {
    await finalizeApprovedBuild(projectDir, startedGeneration);
  } catch (error: unknown) {
    const reason = error instanceof Error ? publicText(error.message) : "The candidate build did not pass QA.";
    const run = readRunFile(projectDir);
    if (run !== null) {
      writeRun(projectDir, {
        ...run,
        status: "failed",
        reason: reason === "" ? "The candidate build did not pass QA." : reason,
        pid: null,
        recovery: reason === "" ? "The candidate build did not pass QA." : reason,
      });
    }
    throw error;
  }
}

interface PromptAttempt {
  startedAt: string;
  lines: string[];
  files: string[];
  rawTail: string;
  result: BuildSpawnResult;
  /** True when this spawn started while another prompt still owned the run record. */
  startedOverPrevious: boolean;
}

async function spawnPrompt(
  projectDir: string,
  spawnFn: BuildSpawn,
  promptId: string,
  promptPath: string,
  resumeSession: string,
): Promise<{ halt: true } | { halt: false; attempt: PromptAttempt }> {
  const key = path.resolve(projectDir);
  const prior = readRunFile(projectDir);
  const priorRecovery = prior?.promptId === promptId ? prior.recovery : "";
  const startedOverPrevious = prior !== null && prior.promptId !== promptId;
  const startedAt = new Date().toISOString();
  const lines: string[] = [];
  recordVisibleCopyBaseline(projectDir, promptId, startedAt);
  const before = snapshot(projectDir);
  resetBuildLog(projectDir, promptId);
  replayPromptRefreshLog(projectDir, promptId);
  const pidBox = { pid: null as number | null };
  const buffered: string[] = [];
  let rawTail = "";
  let feed: ((chunk: string) => void) | null = null;
  let sealed = false;
  let handle: BuildSpawnHandle;
  pruneProjectTmpDir(projectDir);
  const repairPath = chatRepairPromptPath(projectDir, promptId);
  const useRepair =
    chatSiteBuildActive(projectDir) && prior?.promptId === promptId && prior.recoveryRerun === true && existsSync(repairPath);
  const sessionPath = useRepair ? repairPath : writeSessionPrompt(projectDir, promptId, promptPath, priorRecovery);
  const effort = effortForPrompt(projectDir, promptId);
  const images = chatPromptImages(projectDir, promptId);
  const chat = chatSiteBuildActive(projectDir);
  noteChatBuildProgress(projectDir, promptId);
  const stepTitle = chatBuildStepTitle(projectDir, promptId);
  try {
    handle = spawnFn({
      command: "grok",
      args: buildSpawnArgs(projectDir, sessionPath, resumeSession === "" ? undefined : resumeSession, {
        effort,
        images,
        chat,
        ...(chat ? { maxTurns: chatTurnCap(projectDir, promptId) } : {}),
      }),
      cwd: projectDir,
      promptId,
      model: BUILD_MODEL,
      effort,
      onOutput: (chunk) => {
        if (sealed) return;
        appendBuildLog(projectDir, promptId, chunk);
        rawTail = tailText(rawTail, chunk);
        if (feed) feed(chunk);
        else buffered.push(chunk);
        pushLines(lines, chunk);
        try {
          writeRun(projectDir, liveRun(promptId, startedAt, lines, diffSnapshots(before, snapshot(projectDir)), pidBox.pid, effort, stepTitle));
        } catch {
          // A progress write must not skip settlement.
        }
      },
    });
    pidBox.pid = handle.pid > 0 ? handle.pid : null;
  } catch (error: unknown) {
    pruneProjectTmpDir(projectDir);
    const reason = error instanceof Error ? publicText(error.message) : "The build did not start.";
    await settleItem(projectDir, promptId, "failed", reason === "" ? "The build did not start." : reason, lines, []);
    return { halt: true };
  }
  const watch = siteBuildWatchConfig(projectDir);
  const control = trackSettlement(handle, watch.exitGraceMs);
  if (pidBox.pid !== null) {
    registerLive({
      projectDir: key,
      promptId,
      pid: pidBox.pid,
      intervalMs: watch.intervalMs,
      idleMs: watch.idleMs,
      lastActivity: Date.now(),
      lastScan: Date.now(),
      force: control.force,
      stop: () => {
        try {
          handle.stop?.();
        } catch {
          // Stopping a dead child is fine.
        }
      },
    });
  }
  feed = (chunk) => {
    control.feed(chunk);
    const job = liveBuilds.get(key);
    if (job !== undefined && job.promptId === promptId) job.lastActivity = Date.now();
  };
  for (const chunk of buffered) feed(chunk);
  if (pidBox.pid !== null) {
    try {
      await setStatus(projectDir, promptId, "running");
      writeRun(projectDir, liveRun(promptId, startedAt, lines, diffSnapshots(before, snapshot(projectDir)), pidBox.pid, effort, stepTitle));
    } catch (error: unknown) {
      control.force({
        code: 1,
        stdout: "",
        stderr: error instanceof Error ? error.message : "The build did not start.",
        errorCode: "SETTLE",
      });
      sealed = true;
      if (liveBuilds.get(key)?.promptId === promptId) unregisterLive(key);
      const reason = error instanceof Error ? publicText(error.message) : "The build did not start.";
      await settleItem(projectDir, promptId, "failed", reason === "" ? "The build did not start." : reason, lines, []);
      pruneProjectTmpDir(projectDir);
      return { halt: true };
    }
  }
  let result: BuildSpawnResult;
  try {
    // turnTimer and endTimer call handle.stop before this promise resolves.
    result = await control.done;
  } finally {
    sealed = true;
    if (liveBuilds.get(key)?.promptId === promptId) unregisterLive(key);
    pruneProjectTmpDir(projectDir);
  }
  return {
    halt: false,
    attempt: {
      startedAt,
      lines,
      files: diffSnapshots(before, snapshot(projectDir)),
      rawTail,
      result,
      startedOverPrevious,
    },
  };
}

async function runQueue(projectDir: string, spawnFn: BuildSpawn): Promise<void> {
  if (chatSiteBuildActive(projectDir)) {
    await runChatQueue(projectDir, spawnFn);
    return;
  }
  const key = path.resolve(projectDir);
  for (;;) {
    if (readRunFile(projectDir)?.paused === true) return;
    const queue = await loadBuildQueue(projectDir);
    if (queue?.pause !== undefined) return;
    const next = queue?.items.find((item) => item.status === "queued" && PROMPT_ID.test(item.id));
    if (next === undefined) return;
    const originalPath = path.join(projectDir, ".hitchhiker", "prompts", `${next.id}.md`);
    let exists = false;
    try {
      exists = statSync(originalPath).isFile();
    } catch {
      exists = false;
    }
    if (!exists) {
      await settleItem(projectDir, next.id, "failed", "The prompt file is missing.", [], []);
      return;
    }
    const prior = readRunFile(projectDir);
    const same = prior?.promptId === next.id;
    let alreadyRetried = same && prior?.autoRetried === true;
    let resumeSession = same && prior?.sessionId && (prior.resumeNext === true || prior.autoRetried === true) ? prior.sessionId : "";
    let promptPath = resumeSession !== "" ? writeContinuation(projectDir, next.id) : originalPath;
    for (;;) {
      const spawned = await spawnPrompt(projectDir, spawnFn, next.id, promptPath, resumeSession);
      if (spawned.halt) return;
      const attempt = spawned.attempt;
      const log = `${attempt.rawTail}\n${readBuildLog(projectDir, next.id)}`;
      const evidence = `${attempt.result.stdout}\n${attempt.result.stderr}\n${log}`;
      const outside = auditOutsideAccess(evidence, projectDir);
      const cap = judgeTurnCap({
        stdout: attempt.result.stdout,
        stderr: attempt.result.stderr,
        log,
        code: attempt.result.code,
        turnCap: chatSiteBuildActive(projectDir) ? chatTurnCap(projectDir, next.id) : null,
      });
      const kind = classifyGrokFailure({
        stdout: attempt.result.stdout,
        stderr: attempt.result.stderr,
        stream: evidence,
        code: attempt.result.code,
      }).kind;
      if (cap !== null && kind !== "billing") {
        const reason = turnLimitReason(cap.turns, cap.turnCap);
        appendBuildLog(projectDir, next.id, `${reason}\n`);
        const paused = (await loadBuildQueue(projectDir))?.pause !== undefined;
        if (paused || alreadyRetried) {
          await settleItem(projectDir, next.id, "failed", reason, attempt.lines, attempt.files, attempt.startedAt, outside.hits, stampFrom(cap, alreadyRetried));
          return;
        }
        alreadyRetried = true;
        writeRun(projectDir, {
          ...liveRun(next.id, attempt.startedAt, attempt.lines, attempt.files, null),
          reason,
          turns: cap.turns,
          turnCap: cap.turnCap,
          stopReason: cap.stopReason,
          sessionId: cap.sessionId,
          autoRetried: true,
          resumeNext: false,
          turnLimited: true,
        });
        if ((await loadBuildQueue(projectDir))?.pause !== undefined) {
          await settleItem(projectDir, next.id, "failed", reason, attempt.lines, attempt.files, attempt.startedAt, outside.hits, stampFrom(cap, true));
          return;
        }
        resumeSession = cap.sessionId;
        promptPath = resumeSession !== "" ? writeContinuation(projectDir, next.id) : originalPath;
        continue;
      }
      if (outside.writePath !== "") {
        await settleItem(
          projectDir,
          next.id,
          "failed",
          outsideWriteReason(outside.writePath),
          attempt.lines,
          attempt.files,
          attempt.startedAt,
          outside.hits,
        );
        return;
      }
      if (attempt.result.code === 0 && attempt.result.errorCode === null) {
        try {
          const gate = buildGates.get(key);
          if (gate !== undefined) await gate({ projectDir, promptId: next.id, files: attempt.files });
          enforcePromptClose(projectDir, next.id, attempt.files);
          if (chatSiteBuildActive(projectDir)) {
            afterChatBuildStep(projectDir, next.id);
            const queueNow = await loadBuildQueue(projectDir);
            const remaining = queueNow?.items.filter((item) => item.id !== next.id && item.status !== "passed") ?? [];
            if (remaining.length === 0) finishChatSiteBuild(projectDir, isLiveBuildRunner(projectDir));
          }
          if (!chatSiteBuildActive(projectDir)) {
            const { ensureBuiltOutput } = await import("./approved-build.ts");
            await ensureBuiltOutput(projectDir, next.id);
            // 245l's screenshot loop is not in this tree, so the compare gate is its own close step.
            const comp = await closeWithCompGate(
              projectDir,
              next.id,
              spawnFn,
              attempt.lines,
              attempt.files,
              attempt.startedAt,
              outside.hits,
            );
            if (comp !== "ok") return;
          }
          const reason = outside.readPath !== "" ? outsideWarning(outside.readPath) : "";
          await settleItem(projectDir, next.id, "passed", reason, attempt.lines, attempt.files, attempt.startedAt, outside.hits);
          if (!chatSiteBuildActive(projectDir)) {
            await maybeRunSectionStills(projectDir, next.id);
            await maybeRunBeauty(projectDir, next.id);
          }
        } catch (error: unknown) {
          const reason = error instanceof Error ? publicText(error.message) : "The build did not finish.";
          const text = reason === "" ? "The build did not finish." : reason;
          const outcome = await failOrRerunCloseFailure(
            projectDir,
            next.id,
            text,
            attempt.lines,
            attempt.files,
            attempt.startedAt,
            outside.hits,
            attempt.startedOverPrevious,
          );
          if (outcome === "rerun") break;
          return;
        }
        break;
      }
      await settleItem(
        projectDir,
        next.id,
        "failed",
        failureReason(projectDir, attempt.result, attempt.rawTail),
        attempt.lines,
        attempt.files,
        attempt.startedAt,
        outside.hits,
      );
      if (kind === "billing") {
        await pauseQueuedPrompts(projectDir);
        stampBilling(projectDir);
      }
      return;
    }
  }
}

async function runChatQueue(projectDir: string, spawnFn: BuildSpawn): Promise<void> {
  for (;;) {
    if (readRunFile(projectDir)?.paused === true) return;
    const queue = await loadBuildQueue(projectDir);
    if (queue?.pause !== undefined) return;
    const queued = queue?.items.filter((item) => item.status === "queued" && PROMPT_ID.test(item.id)) ?? [];
    const next = queued[0];
    if (next === undefined) return;
    const plan = readChatBuildPlan(projectDir);
    const step = plan?.steps.find((row) => row.id === next.id);
    if (step?.kind === "quality" && !(await chatQualityBrowserReady(projectDir))) {
      await settleItem(projectDir, next.id, "passed", "", [], []);
      const remaining = (await loadBuildQueue(projectDir))?.items.filter((item) => item.status !== "passed") ?? [];
      if (remaining.length === 0) finishChatSiteBuild(projectDir, isLiveBuildRunner(projectDir));
      continue;
    }
    if (step?.kind === "section") {
      const batch = [];
      for (const item of queued) {
        const row = plan?.steps.find((entry) => entry.id === item.id);
        if (row?.kind !== "section") break;
        batch.push(item.id);
      }
      const ok = await runChatSectionBatch(projectDir, spawnFn, batch);
      if (!ok) return;
      continue;
    }
    const ok = await runChatOneShot(projectDir, spawnFn, next.id);
    if (!ok) return;
  }
}

async function runChatSectionBatch(projectDir: string, spawnFn: BuildSpawn, ids: readonly string[]): Promise<boolean> {
  const replies = await Promise.all(ids.map((id) => spawnChatOnce(projectDir, spawnFn, id)));
  for (let index = 0; index < ids.length; index += 1) {
    const id = ids[index] ?? "";
    const reply = replies[index];
    if (reply === undefined || reply.halt) return false;
    const wrote = applyChatReply(projectDir, id, reply.stdout);
    if (!wrote.ok) {
      const corrected = await correctChatStep(projectDir, spawnFn, id, wrote.reason);
      if (!corrected) return false;
    }
  }
  afterChatBuildStep(projectDir, ids[0] ?? "002");
  let buildError = runChatAstroBuild(projectDir);
  if (buildError !== "") {
    for (const id of ids) {
      const corrected = await correctChatStep(projectDir, spawnFn, id, buildError);
      if (!corrected) return false;
    }
    afterChatBuildStep(projectDir, ids[0] ?? "002");
    buildError = runChatAstroBuild(projectDir);
    if (buildError !== "") {
      await settleItem(projectDir, ids[0] ?? "002", "failed", buildError, [], []);
      noteChatBuildStopped(projectDir, buildError);
      return false;
    }
  }
  for (const id of ids) {
    const closed = await closeChatStep(projectDir, id);
    if (!closed) return false;
  }
  return true;
}

async function runChatOneShot(projectDir: string, spawnFn: BuildSpawn, promptId: string): Promise<boolean> {
  const step = readChatBuildPlan(projectDir)?.steps.find((row) => row.id === promptId);
  if (step?.kind === "quality") {
    const shot = await renderChatQualityShot(projectDir);
    if (shot === "") {
      await settleItem(projectDir, promptId, "passed", "", [], []);
      const remaining = (await loadBuildQueue(projectDir))?.items.filter((item) => item.status !== "passed") ?? [];
      if (remaining.length === 0) finishChatSiteBuild(projectDir, isLiveBuildRunner(projectDir));
      return true;
    }
  }
  const reply = await spawnChatOnce(projectDir, spawnFn, promptId);
  if (reply.halt) return false;
  const wrote = applyChatReply(projectDir, promptId, reply.stdout);
  if (!wrote.ok) {
    const corrected = await correctChatStep(projectDir, spawnFn, promptId, wrote.reason);
    if (!corrected) return false;
  } else {
    afterChatBuildStep(projectDir, promptId);
    const buildError = runChatAstroBuild(projectDir);
    if (buildError !== "") {
      const corrected = await correctChatStep(projectDir, spawnFn, promptId, buildError);
      if (!corrected) return false;
    }
  }
  return closeChatStep(projectDir, promptId);
}

async function correctChatStep(projectDir: string, spawnFn: BuildSpawn, promptId: string, error: string): Promise<boolean> {
  const step = readChatBuildPlan(projectDir)?.steps.find((row) => row.id === promptId);
  if (step === undefined) {
    await settleItem(projectDir, promptId, "failed", error, [], []);
    noteChatBuildStopped(projectDir, error);
    return false;
  }
  const file = path.join(projectDir, ".hitchhiker", "tmp", `correct-${promptId}.md`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, chatCorrectionPrompt(projectDir, step, error), "utf8");
  const reply = await spawnChatOnce(projectDir, spawnFn, promptId, file);
  if (reply.halt) return false;
  const wrote = applyChatReply(projectDir, promptId, reply.stdout);
  if (!wrote.ok) {
    await settleItem(projectDir, promptId, "failed", wrote.reason, reply.lines, wrote.files, reply.startedAt);
    noteChatBuildStopped(projectDir, wrote.reason);
    return false;
  }
  afterChatBuildStep(projectDir, promptId);
  const buildError = runChatAstroBuild(projectDir);
  if (buildError !== "") {
    await settleItem(projectDir, promptId, "failed", buildError, reply.lines, wrote.files, reply.startedAt);
    noteChatBuildStopped(projectDir, buildError);
    return false;
  }
  return true;
}

function applyChatReply(projectDir: string, promptId: string, stdout: string): { ok: boolean; reason: string; files: string[] } {
  const step = readChatBuildPlan(projectDir)?.steps.find((row) => row.id === promptId);
  const fallback = step?.files.length === 1 ? (step.files[0] ?? "") : "";
  const parsed = parseChatFiles(stdout, fallback);
  const files = writeChatFiles(projectDir, parsed, step?.files ?? [], step?.kind ?? "section");
  if (step?.kind === "section") {
    const named = step.files[0] ?? "";
    if (named !== "" && !existsSync(path.join(projectDir, named))) {
      return { ok: false, reason: `${named} is missing.`, files };
    }
  }
  if (files.length === 0 && (step?.files.length ?? 0) > 0 && step?.kind !== "quality") {
    return { ok: false, reason: "The step returned no files.", files };
  }
  return { ok: true, reason: "", files };
}

async function closeChatStep(projectDir: string, promptId: string): Promise<boolean> {
  const step = readChatBuildPlan(projectDir)?.steps.find((row) => row.id === promptId);
  const files = step?.files.filter((rel) => existsSync(path.join(projectDir, rel))) ?? [];
  try {
    enforcePromptClose(projectDir, promptId, files);
    afterChatBuildStep(projectDir, promptId);
    const remaining = (await loadBuildQueue(projectDir))?.items.filter((item) => item.id !== promptId && item.status !== "passed") ?? [];
    if (remaining.length === 0) finishChatSiteBuild(projectDir, isLiveBuildRunner(projectDir));
    await settleItem(projectDir, promptId, "passed", "", [], files);
    return true;
  } catch (error: unknown) {
    const reason = error instanceof Error ? publicText(error.message) : "The build did not finish.";
    await settleItem(projectDir, promptId, "failed", reason === "" ? "The build did not finish." : reason, [], files);
    noteChatBuildStopped(projectDir, reason);
    return false;
  }
}

async function spawnChatOnce(
  projectDir: string,
  spawnFn: BuildSpawn,
  promptId: string,
  promptPath = path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`),
): Promise<{ halt: true } | { halt: false; stdout: string; lines: string[]; startedAt: string }> {
  if (!existsSync(promptPath)) {
    await settleItem(projectDir, promptId, "failed", "The prompt file is missing.", [], []);
    noteChatBuildStopped(projectDir, "The prompt file is missing.");
    return { halt: true };
  }
  const startedAt = new Date().toISOString();
  const lines: string[] = [];
  let stdout = "";
  const effort = effortForPrompt(projectDir, promptId);
  const images = chatPromptImages(projectDir, promptId);
  const qualityShot = path.join(projectDir, ".hitchhiker", "tmp", "quality-home.png");
  if (readChatBuildPlan(projectDir)?.steps.find((row) => row.id === promptId)?.kind === "quality" && existsSync(qualityShot)) {
    images.push(qualityShot);
  }
  const stepTitle = chatBuildStepTitle(projectDir, promptId);
  noteChatBuildProgress(projectDir, promptId);
  resetBuildLog(projectDir, promptId);
  let handle: BuildSpawnHandle;
  try {
    handle = spawnFn({
      command: "grok",
      args: buildSpawnArgs(projectDir, promptPath, undefined, {
        effort,
        images,
        chat: true,
        maxTurns: chatTurnCap(projectDir, promptId),
      }),
      cwd: projectDir,
      promptId,
      model: BUILD_MODEL,
      effort,
      onOutput: (chunk) => {
        stdout += chunk;
        appendBuildLog(projectDir, promptId, chunk);
        pushLines(lines, chunk);
      },
    });
  } catch (error: unknown) {
    const reason = error instanceof Error ? publicText(error.message) : "The build did not start.";
    await settleItem(projectDir, promptId, "failed", reason === "" ? "The build did not start." : reason, lines, []);
    noteChatBuildStopped(projectDir, reason);
    return { halt: true };
  }
  try {
    await setStatus(projectDir, promptId, "running");
    writeRun(projectDir, liveRun(promptId, startedAt, lines, [], handle.pid > 0 ? handle.pid : null, effort, stepTitle));
  } catch {
    // Settlement still records the step.
  }
  const result = await handle.done;
  if (stdout.trim() === "") stdout = result.stdout;
  if (result.code === 0 && result.errorCode === null) return { halt: false, stdout, lines, startedAt };
  const reason = failureReason(projectDir, result, stdout);
  await settleItem(projectDir, promptId, "failed", reason, lines, [], startedAt);
  noteChatBuildStopped(projectDir, reason);
  if (classifyGrokFailure({ stdout: result.stdout, stderr: result.stderr, stream: stdout, code: result.code }).kind === "billing") {
    await pauseQueuedPrompts(projectDir);
    stampBilling(projectDir);
  }
  return { halt: true };
}

async function chatQualityBrowserReady(projectDir: string): Promise<boolean> {
  if (!chromiumInstalled(projectDir)) return false;
  return (await loadPlaywright()) !== null;
}

async function renderChatQualityShot(projectDir: string): Promise<string> {
  const playwright = await loadPlaywright();
  if (playwright === null) return "";
  const dist = path.join(projectDir, "dist", "index.html");
  if (!existsSync(dist)) {
    try {
      finishChatSiteBuild(projectDir, isLiveBuildRunner(projectDir));
    } catch {
      return "";
    }
  }
  if (!existsSync(dist)) return "";
  const dest = path.join(projectDir, ".hitchhiker", "tmp", "quality-home.png");
  mkdirSync(path.dirname(dest), { recursive: true });
  try {
    const browser = await playwright.chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(pathToFileURL(dist).href, { waitUntil: "load" });
      await page.screenshot({ path: dest, fullPage: true });
    } finally {
      await browser.close();
    }
  } catch {
    return "";
  }
  return existsSync(dest) ? dest : "";
}

async function loadPlaywright(): Promise<{
  chromium: { launch: (options: { headless: boolean }) => Promise<{ newPage: (options: { viewport: { width: number; height: number } }) => Promise<{ goto: (url: string, options: { waitUntil: string }) => Promise<unknown>; screenshot: (options: { path: string; fullPage: boolean }) => Promise<unknown> }>; close: () => Promise<void> }> };
} | null> {
  const candidates = ["playwright", pathToFileURL(path.join(projectDirPlaywright(), "index.js")).href];
  for (const spec of candidates) {
    try {
      return (await import(spec)) as never;
    } catch {
      continue;
    }
  }
  return null;
}

function projectDirPlaywright(): string {
  return path.join(packagedPackage("qa"), "node_modules", "playwright");
}

async function recoverBody(projectDir: string): Promise<void> {
  try {
    if (runnerFor(projectDir) === null) return;
    const held = await loadBuildQueue(projectDir);
    if (held?.pause !== undefined) return;
    await enqueueControl(projectDir, async () => {
      if (jobs.has(path.resolve(projectDir))) return;
      const adopted = await adoptDeadRun(projectDir);
      if (adopted === "continue") launchSiteBuild(projectDir);
    });
  } catch {
    // The row stays on disk. Resume can try again.
  }
}

async function continueBody(projectDir: string, promptId?: string): Promise<BuildContinueOutcome> {
  const key = path.resolve(projectDir);
  return enqueueControl(projectDir, async () => {
    if (jobs.has(key)) return "live";
    const held = await loadBuildQueue(projectDir);
    if (held?.pause !== undefined) return promptId === undefined ? "idle" : "rejected";
    const live = readRunFile(projectDir);
    if (live?.status === "running" && pidAlive(live.pid)) return "live";
    if (runnerFor(projectDir) === null) return promptId === undefined ? "idle" : "rejected";
    if (live?.status === "running") {
      const adopted = await adoptDeadRun(projectDir);
      if (adopted === "continue") {
        launchSiteBuild(projectDir);
        return "started";
      }
    }
    const explicit = await planExplicit(projectDir, promptId);
    if (explicit === "start") {
      launchSiteBuild(projectDir);
      return "started";
    }
    return explicit;
  });
}

function enqueueControl<T>(projectDir: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(projectDir);
  const previous = controlChains.get(key) ?? Promise.resolve();
  const run = previous.then(() => fn());
  controlChains.set(
    key,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

/**
 * A running row with a dead child. Verify a clean end, or queue one rerun.
 * The compare gate may run one fix spawn. The caller starts the queue outside any nested lock.
 */
async function adoptDeadRun(projectDir: string): Promise<"continue" | "halt" | "idle"> {
  if (jobs.has(path.resolve(projectDir))) return "idle";
  const run = readRunFile(projectDir);
  if (run === null || run.status !== "running") return "idle";
  if (pidAlive(run.pid)) return "idle";
  const log = `${readBuildLog(projectDir, run.promptId)}\n${run.lastLines.join("\n")}`;
  const outside = auditOutsideAccess(log, projectDir);
  if (classifyGrokFailure({ stream: log }).kind === "billing") {
    await settleItem(projectDir, run.promptId, "failed", BILLING_TOP_UP, run.lastLines, run.filesWritten, run.startedAt, outside.hits);
    await pauseQueuedPrompts(projectDir);
    stampBilling(projectDir);
    return "halt";
  }
  const disk = mediaDiskSpaceReasonFromLog(log);
  if (disk !== null) {
    pruneProjectTmpDir(projectDir);
    await settleItem(projectDir, run.promptId, "failed", disk, run.lastLines, run.filesWritten, run.startedAt, outside.hits);
    return "halt";
  }
  const cap = judgeTurnCap({
    stdout: "",
    stderr: "",
    log,
    code: null,
    turnCap: chatSiteBuildActive(projectDir) ? chatTurnCap(projectDir, run.promptId) : null,
  });
  if (cap !== null) {
    const reason = turnLimitReason(cap.turns, cap.turnCap);
    appendBuildLog(projectDir, run.promptId, `${reason}\n`);
    const paused = (await loadBuildQueue(projectDir))?.pause !== undefined;
    if (paused || run.autoRetried === true) {
      await settleItem(
        projectDir,
        run.promptId,
        "failed",
        reason,
        run.lastLines,
        run.filesWritten,
        run.startedAt,
        outside.hits,
        stampFrom(cap, run.autoRetried === true),
      );
      return "halt";
    }
    writeRun(projectDir, {
      ...run,
      status: "running",
      reason,
      pid: null,
      elapsedMs: elapsed(run),
      turns: cap.turns,
      turnCap: cap.turnCap,
      stopReason: cap.stopReason,
      sessionId: cap.sessionId,
      autoRetried: true,
      resumeNext: cap.sessionId !== "",
      turnLimited: true,
    });
    await setStatus(projectDir, run.promptId, "queued");
    return "continue";
  }
  if (outside.writePath !== "") {
    await settleItem(
      projectDir,
      run.promptId,
      "failed",
      outsideWriteReason(outside.writePath),
      run.lastLines,
      run.filesWritten,
      run.startedAt,
      outside.hits,
    );
    return "halt";
  }
  const expected = expectedOutputFiles(projectDir, run.promptId);
  const outputsExist = expected.every((file) => outputExists(projectDir, file));
  const decision = decideBuildRecovery({
    promptId: run.promptId,
    cleanEnd: logHasCleanEnd(log),
    outputsExist,
    rerunAlready: run.recoveryRerun,
  });
  if (decision.action === "verify") {
    const files = [...new Set([...run.filesWritten, ...expected])];
    try {
      const gate = buildGates.get(path.resolve(projectDir));
      if (gate !== undefined) await gate({ projectDir, promptId: run.promptId, files });
      enforcePromptClose(projectDir, run.promptId, files);
      if (chatSiteBuildActive(projectDir)) {
        afterChatBuildStep(projectDir, run.promptId);
        const queueNow = await loadBuildQueue(projectDir);
        const remaining = queueNow?.items.filter((item) => item.id !== run.promptId && item.status !== "passed") ?? [];
        if (remaining.length === 0) finishChatSiteBuild(projectDir, isLiveBuildRunner(projectDir));
      }
      if (!chatSiteBuildActive(projectDir)) {
        const comp = await closeWithCompGate(
          projectDir,
          run.promptId,
          runnerFor(projectDir),
          run.lastLines,
          files,
          run.startedAt,
          outside.hits,
        );
        if (comp !== "ok") return "halt";
      }
      const recovered = recoveredReason(run.promptId);
      const reason = outside.readPath !== "" ? outsideWarning(outside.readPath) : recovered;
      await settleItem(projectDir, run.promptId, "passed", reason, run.lastLines, files, run.startedAt, outside.hits);
      if (!chatSiteBuildActive(projectDir)) {
        await maybeRunSectionStills(projectDir, run.promptId);
        await maybeRunBeauty(projectDir, run.promptId);
      }
      stampRecovery(projectDir, recovered, false);
      return "continue";
    } catch (error: unknown) {
      const text = error instanceof Error ? publicText(error.message) : "";
      const reason = text === "" ? "The build did not finish." : text;
      const outcome = await failOrRerunCloseFailure(
        projectDir,
        run.promptId,
        reason,
        run.lastLines,
        files,
        run.startedAt,
        outside.hits,
      );
      return outcome === "rerun" ? "continue" : "halt";
    }
  }
  if (decision.action === "interrupt") {
    await setStatus(projectDir, run.promptId, "interrupted");
    writeRun(projectDir, {
      ...run,
      status: "interrupted",
      reason: decision.reason,
      recovery: decision.reason,
      recoveryRerun: true,
      pid: null,
      elapsedMs: elapsed(run),
    });
    return "halt";
  }
  await setStatus(projectDir, run.promptId, "queued");
  writeRun(projectDir, {
    ...run,
    status: "interrupted",
    reason: decision.reason,
    recovery: decision.reason,
    recoveryRerun: true,
    pid: null,
    elapsedMs: elapsed(run),
  });
  return "continue";
}

async function planExplicit(
  projectDir: string,
  promptId: string | undefined,
): Promise<"start" | "idle" | "rejected"> {
  if (readRunFile(projectDir)?.paused === true) {
    return promptId === undefined ? "idle" : "rejected";
  }
  const queue = await loadBuildQueue(projectDir);
  if (promptId !== undefined) {
    if (!PROMPT_ID.test(promptId)) return "rejected";
    if (queue?.items.some((item) => item.id === promptId) !== true) return "rejected";
  }
  const next = queue?.items.find(
    (item) =>
      PROMPT_ID.test(item.id) &&
      (item.status === "interrupted" || item.status === "failed" || item.status === "queued" || item.status === "running"),
  );
  if (next === undefined) return promptId === undefined ? "idle" : "rejected";
  if (next.status === "interrupted") {
    noteRerun(projectDir, next.id);
    await requeue(projectDir, next.id, "interrupted");
  } else if (next.status === "failed") {
    await requeue(projectDir, next.id, "failed");
  } else if (next.status === "running") {
    noteRerun(projectDir, next.id);
    await setStatus(projectDir, next.id, "queued");
  }
  return "start";
}

function noteRerun(projectDir: string, promptId: string): void {
  const reason = rerunReason(promptId);
  const current = readRunFile(projectDir);
  const startedAt = current?.promptId === promptId ? current.startedAt : new Date().toISOString();
  writeRun(projectDir, {
    promptId,
    status: "interrupted",
    model: current?.model && current.model !== "" ? current.model : BUILD_MODEL,
    effort: current?.effort && current.effort !== "" ? current.effort : BUILD_EFFORT,
    startedAt,
    elapsedMs: current?.promptId === promptId ? elapsed(current) : 0,
    lastLines: current?.promptId === promptId ? current.lastLines : [],
    filesWritten: current?.promptId === promptId ? current.filesWritten : [],
    reason,
    pid: null,
    recovery: reason,
    recoveryRerun: current?.promptId === promptId ? current.recoveryRerun : false,
  });
}

function stampRecovery(projectDir: string, recovery: string, rerun: boolean): void {
  const run = readRunFile(projectDir);
  if (run === null) return;
  writeRun(projectDir, { ...run, recovery, recoveryRerun: rerun });
}

function recoveredReason(promptId: string): string {
  return `${promptId} recovered: output verified, passed`;
}

function rerunReason(promptId: string): string {
  return `${promptId} rerun after restart`;
}

function buildLogPath(projectDir: string, promptId: string): string {
  return path.join(projectDir, ".hitchhiker", "logs", `build-${promptId}.log`);
}

function readBuildLog(projectDir: string, promptId: string): string {
  try {
    return readFileSync(buildLogPath(projectDir, promptId), "utf8");
  } catch {
    return "";
  }
}

function resetBuildLog(projectDir: string, promptId: string): void {
  const file = buildLogPath(projectDir, promptId);
  const prev = path.join(path.dirname(file), `build-${promptId}.prev.log`);
  mkdirSync(path.dirname(file), { recursive: true });
  try {
    if (statSync(file).isFile() && statSync(file).size > 0) copyFileSync(file, prev);
  } catch {
    // The first attempt has no log yet.
  }
  writeFileSync(file, "", "utf8");
}

function continuationPath(projectDir: string, promptId: string): string {
  return path.join(projectDir, ".hitchhiker", "continue", `${promptId}.md`);
}

/** Kept outside prompts/ so plan coverage never treats it as a task. */
function writeContinuation(projectDir: string, promptId: string): string {
  const file = continuationPath(projectDir, promptId);
  mkdirSync(path.dirname(file), { recursive: true });
  const written = readRunFile(projectDir)?.filesWritten ?? [];
  const text = chatSiteBuildActive(projectDir)
    ? chatContinuationText(projectDir, promptId, written)
    : "You stopped at the turn limit. Check what exists, finish the task, and run the gate.\n";
  writeFileSync(file, text.endsWith("\n") ? text : `${text}\n`, "utf8");
  return file;
}

function stampFrom(cap: TurnCap, autoRetried: boolean): TurnStamp {
  return {
    turns: cap.turns,
    turnCap: cap.turnCap,
    stopReason: cap.stopReason,
    sessionId: cap.sessionId,
    autoRetried,
    turnLimited: true,
  };
}

function appendBuildLog(projectDir: string, promptId: string, chunk: string): void {
  try {
    const file = buildLogPath(projectDir, promptId);
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, chunk);
  } catch {
    // A log write must not skip settlement.
  }
}

function expectedOutputFiles(projectDir: string, promptId: string): string[] {
  let text = "";
  try {
    text = readFileSync(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`), "utf8");
  } catch {
    return [];
  }
  return parseExpectedFiles(text);
}

function parseExpectedFiles(markdown: string): string[] {
  const match = /^Files:\s*(.+)$/m.exec(markdown);
  if (match === null || match[1] === undefined) return [];
  const raw = match[1].trim();
  if (raw === "" || raw.toLowerCase() === "none") return [];
  const files: string[] = [];
  for (const part of raw.split(",")) {
    const rel = safeRelative(part.trim());
    if (rel !== null) files.push(rel);
  }
  return files;
}

function safeRelative(value: string): string | null {
  const norm = value.replace(/\\/g, "/").replace(/^\.\/+/, "");
  if (norm === "" || norm.startsWith("/") || /^[a-zA-Z]:/.test(norm)) return null;
  if (norm.split("/").some((part) => part === ".." || part === "")) return null;
  return norm;
}

function outputExists(projectDir: string, rel: string): boolean {
  try {
    return statSync(path.join(projectDir, rel)).isFile();
  } catch {
    return false;
  }
}

function finiteMs(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return fallback;
  return value;
}

function watchResult(): BuildSpawnResult {
  return { code: null, stdout: "", stderr: "", errorCode: "WATCH" };
}

function rearmWatch(): void {
  if (watchTimer !== null) {
    clearInterval(watchTimer);
    watchTimer = null;
  }
  if (liveBuilds.size === 0) return;
  let interval = DEFAULT_WATCH.intervalMs;
  for (const job of liveBuilds.values()) interval = Math.min(interval, job.intervalMs);
  watchTimer = setInterval(() => {
    runBuildWatchdog();
  }, Math.max(10, interval));
}

function registerLive(job: LiveBuild): void {
  liveBuilds.set(job.projectDir, job);
  rearmWatch();
}

function unregisterLive(projectDir: string): void {
  liveBuilds.delete(projectDir);
  rearmWatch();
}

interface Settlement {
  done: Promise<BuildSpawnResult>;
  force: (result: BuildSpawnResult) => void;
  feed: (chunk: string) => void;
}

/**
 * Settle on the first of child exit/close, a streaming-json `end` event,
 * or silence after a finished turn. An `end` event waits a bounded grace
 * for the exit code. A turn that already printed `available_commands` and
 * then `usage`, with no later tool call, text, or thinking, waits at least
 * TURN_TAIL_FLOOR_MS and then stops the child. Trailing `tool_call_update`
 * lines from an orphan dev server keep that wait running. An orphan
 * `pnpm dev` or `astro preview` otherwise holds grok open and the `end`
 * line never arrives. The promise resolves exactly once.
 */
function trackSettlement(handle: BuildSpawnHandle, graceMs: number): Settlement {
  let resolveOut: (result: BuildSpawnResult) => void = () => undefined;
  const done = new Promise<BuildSpawnResult>((resolve) => {
    resolveOut = resolve;
  });
  let finished = false;
  let endReason: string | null = null;
  let buffer = "";
  let sawAvailableCommands = false;
  let endTimer: ReturnType<typeof setTimeout> | null = null;
  let turnTimer: ReturnType<typeof setTimeout> | null = null;

  const finish = (result: BuildSpawnResult): void => {
    if (finished) return;
    finished = true;
    if (endTimer !== null) {
      clearTimeout(endTimer);
      endTimer = null;
    }
    if (turnTimer !== null) {
      clearTimeout(turnTimer);
      turnTimer = null;
    }
    resolveOut(result);
  };

  const snapshotResult = (code: number | null, extra?: Partial<BuildSpawnResult>): BuildSpawnResult => ({
    code,
    stdout: extra?.stdout ?? "",
    stderr: extra?.stderr ?? "",
    errorCode: extra?.errorCode ?? null,
  });

  const stopChild = (): void => {
    try {
      handle.stop?.();
    } catch {
      // Stopping a dead child is fine.
    }
  };

  const armEndTimer = (): void => {
    if (finished || endTimer !== null) return;
    endTimer = setTimeout(() => {
      endTimer = null;
      if (finished) return;
      stopChild();
      if (endReason === "end_turn") finish(snapshotResult(0));
      else finish({ code: null, stdout: "", stderr: "", errorCode: "ENDED" });
    }, graceMs);
  };

  const clearTurnTimer = (): void => {
    if (turnTimer === null) return;
    clearTimeout(turnTimer);
    turnTimer = null;
  };

  const armTurnTimer = (): void => {
    if (finished || endReason !== null || turnTimer !== null) return;
    turnTimer = setTimeout(() => {
      turnTimer = null;
      if (finished || endReason !== null) return;
      endReason = "end_turn";
      stopChild();
      finish(snapshotResult(0));
    }, Math.max(graceMs, TURN_TAIL_FLOOR_MS));
  };

  if (handle.exited !== undefined) {
    void handle.exited.then(
      (code) => {
        // Let `done` (stdio close) win when it resolves in the same turn and carries stderr.
        queueMicrotask(() => {
          finish(snapshotResult(code));
        });
      },
      (error: unknown) => {
        const message = error instanceof Error ? error.message : "The build did not finish.";
        finish({ code: 1, stdout: "", stderr: message, errorCode: "SETTLE" });
      },
    );
  }
  void handle.done.then(
    (result) => {
      finish(result);
    },
    (error: unknown) => {
      const message = error instanceof Error ? error.message : "The build did not finish.";
      finish({ code: 1, stdout: "", stderr: message, errorCode: "SETTLE" });
    },
  );

  return {
    done,
    force: finish,
    feed: (chunk) => {
      if (finished || endReason !== null) return;
      if (containsNdjsonType(chunk, "available_commands")) sawAvailableCommands = true;
      buffer = (buffer + chunk).slice(-TURN_TAIL_BUFFER_CHARS);
      if (containsNdjsonType(buffer, "available_commands")) sawAvailableCommands = true;
      const reason = readEndReason(buffer);
      if (reason !== null) {
        endReason = reason;
        clearTurnTimer();
        if (!finished) armEndTimer();
        return;
      }
      if (hasCompletedTurnTail(buffer, sawAvailableCommands)) armTurnTimer();
      else clearTurnTimer();
    },
  };
}

function readEndReason(buffer: string): string | null {
  let found: string | null = null;
  for (const line of buffer.split(/\r?\n/)) {
    const start = line.indexOf("{");
    if (start < 0) continue;
    const slice = line.slice(start).trim();
    if (!/"type"\s*:\s*"end"/.test(slice)) continue;
    try {
      const parsed = JSON.parse(slice) as { type?: unknown; stopReason?: unknown };
      if (parsed.type !== "end") continue;
      found = typeof parsed.stopReason === "string" ? parsed.stopReason : "";
    } catch {
      continue;
    }
  }
  return found;
}

function ndjsonType(line: string): string | null {
  const start = line.indexOf("{");
  if (start < 0) return null;
  const slice = line.slice(start).trim();
  if (!/"type"\s*:\s*"/.test(slice)) return null;
  try {
    const parsed = JSON.parse(slice) as { type?: unknown };
    return typeof parsed.type === "string" ? parsed.type : null;
  } catch {
    return null;
  }
}

function containsNdjsonType(text: string, type: string): boolean {
  for (const line of text.split(/\r?\n/)) {
    if (ndjsonType(line) === type) return true;
  }
  return false;
}

/**
 * True when the buffer ends on `usage` after `available_commands`, ignoring
 * trailing orphan `tool_call_update` lines. A later `tool_call`, `text`,
 * `thought`, or `thinking` line means the turn is still going.
 * A partial trailing line is ignored until it ends with a newline.
 * `sawAvailableCommands` covers a `usage` line that starts the buffer,
 * after an earlier `available_commands` line slid out of the tail.
 */
function hasCompletedTurnTail(buffer: string, sawAvailableCommands: boolean): boolean {
  const lines = buffer.split(/\r?\n/);
  if (!buffer.endsWith("\n")) lines.pop();
  let end = lines.length;
  while (end > 0 && (lines[end - 1] ?? "").trim() === "") end -= 1;
  while (end > 0 && ndjsonType(lines[end - 1] ?? "") === "tool_call_update") {
    end -= 1;
    while (end > 0 && (lines[end - 1] ?? "").trim() === "") end -= 1;
  }
  if (end === 0) return false;
  const usageIndex = end - 1;
  if (ndjsonType(lines[usageIndex] ?? "") !== "usage") return false;
  if (usageIndex === 0) return sawAvailableCommands;
  let previous = usageIndex - 1;
  while (previous >= 0 && (lines[previous] ?? "").trim() === "") previous -= 1;
  if (previous < 0) return false;
  return ndjsonType(lines[previous] ?? "") === "available_commands";
}

async function settleItem(
  projectDir: string,
  promptId: string,
  status: "passed" | "failed",
  reason: string,
  lines: readonly string[],
  files: readonly string[],
  startedAt = new Date().toISOString(),
  outside?: OutsideAccess[],
  stamp?: TurnStamp,
): Promise<void> {
  try {
    await finishItem(projectDir, promptId, status, reason, lines, files, startedAt, outside, stamp);
  } catch (error: unknown) {
    const fallback = error instanceof Error ? publicText(error.message) : "";
    const text = publicText(fallback === "" ? reason : fallback);
    try {
      await setStatus(projectDir, promptId, "failed");
    } catch {
      // The run file below is what the desk reads when the queue lock fails.
    }
    try {
      const previous = readRunFile(projectDir);
      const started = previous?.promptId === promptId ? previous.startedAt : startedAt;
      const failed: RunFile = {
        promptId,
        status: "failed",
        model: BUILD_MODEL,
        effort: BUILD_EFFORT,
        startedAt: started,
        elapsedMs: Math.max(0, Date.now() - Date.parse(started)),
        lastLines: [...lines],
        filesWritten: [...files],
        reason: text === "" ? "The build did not finish." : text,
        pid: null,
        recovery: "",
        recoveryRerun: false,
      };
      if (outside !== undefined) failed.outsideAccess = outside;
      if (stamp !== undefined) applyStamp(failed, stamp);
      writeRun(projectDir, failed);
    } catch {
      // A second disk failure leaves the watchdog to catch a still-running row.
    }
  }
}

function applyStamp(record: RunFile, stamp: TurnStamp): void {
  record.turns = stamp.turns;
  record.turnCap = stamp.turnCap;
  record.stopReason = stamp.stopReason;
  record.sessionId = stamp.sessionId;
  record.autoRetried = stamp.autoRetried;
  record.turnLimited = stamp.turnLimited;
}

function liveRun(
  promptId: string,
  startedAt: string,
  lines: readonly string[],
  files: readonly string[],
  pid: number | null,
  effort: string = BUILD_EFFORT,
  stepTitle = "",
): RunFile {
  return {
    promptId,
    status: "running",
    model: BUILD_MODEL,
    effort: effort === "" ? BUILD_EFFORT : effort,
    startedAt,
    elapsedMs: Math.max(0, Date.now() - Date.parse(startedAt)),
    lastLines: [...lines],
    filesWritten: [...files],
    reason: "",
    pid,
    recovery: "",
    recoveryRerun: false,
    ...(stepTitle === "" ? {} : { stepTitle }),
  };
}

async function finishItem(
  projectDir: string,
  promptId: string,
  status: "passed" | "failed",
  reason: string,
  lines: readonly string[],
  files: readonly string[],
  startedAt = new Date().toISOString(),
  outside?: OutsideAccess[],
  stamp?: TurnStamp,
): Promise<void> {
  await setStatus(projectDir, promptId, status);
  const previous = readRunFile(projectDir);
  const started = previous?.promptId === promptId ? previous.startedAt : startedAt;
  const record: RunFile = {
    promptId,
    status,
    model: BUILD_MODEL,
    effort: previous?.promptId === promptId && previous.effort !== "" ? previous.effort : effortForPrompt(projectDir, promptId),
    startedAt: started,
    elapsedMs: Math.max(0, Date.now() - Date.parse(started)),
    lastLines: [...lines],
    filesWritten: [...files],
    reason: publicText(reason),
    pid: null,
    recovery: "",
    recoveryRerun: false,
    ...(previous?.stepTitle ? { stepTitle: previous.stepTitle } : {}),
  };
  if (outside !== undefined) record.outsideAccess = outside;
  if (stamp !== undefined) applyStamp(record, stamp);
  writeRun(projectDir, record);
  // After the run record: the Drive page reads status then reason, so the reason must land with the status.
  await rememberPauseAfter(projectDir);
}

async function rememberPauseAfter(projectDir: string): Promise<void> {
  const queue = await loadBuildQueue(projectDir);
  if (queue?.pause === undefined) return;
  const after = lastFinishedPrompt(queue.items);
  if (after === queue.pause.after) return;
  await saveBuildQueue(projectDir, {
    items: queue.items,
    pause: {
      at: queue.pause.at,
      after,
      ...(queue.pause.reason !== undefined ? { reason: queue.pause.reason } : {}),
      ...(queue.pause.composites !== undefined ? { composites: queue.pause.composites } : {}),
    },
  });
}

async function requeue(projectDir: string, promptId: string, from: "failed" | "interrupted"): Promise<void> {
  if (!PROMPT_ID.test(promptId)) throw new Error("Name the prompt.");
  const queue = await loadBuildQueue(projectDir);
  const item = queue?.items.find((entry) => entry.id === promptId);
  if (item === undefined || item.status !== from) throw new Error("That prompt is not waiting.");
  item.status = "queued";
  await saveBuildQueue(projectDir, queue ?? { items: [] });
}

async function setStatus(projectDir: string, id: string, status: QueueStatus): Promise<void> {
  const queue = await loadBuildQueue(projectDir);
  if (queue === null) return;
  let changed = false;
  for (const item of queue.items) {
    if (item.id !== id || item.status === status) continue;
    item.status = status;
    changed = true;
  }
  if (changed) await saveBuildQueue(projectDir, queue);
}

async function loadBuildQueue(projectDir: string): Promise<QueueFile | null> {
  return retryLock(() => loadQueue(projectDir));
}

const ART_REQUIREMENT = /Requirements: [^\n]*\bREQ-ART-/;
const BEAUTY_REQUIREMENT = /Requirements: [^\n]*\bREQ-GATE-(?:BRAND|JURY)\b/;

/**
 * After the last art-direction prompt passes, run the desk stills step.
 * A missing runner is a no-op. A runner error is written for the Drive
 * and does not pause the queue.
 */
async function maybeRunBeauty(projectDir: string, promptId: string): Promise<void> {
  const runner = beautyRunners.get(path.resolve(projectDir));
  if (runner === undefined) return;
  const own = readOptional(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`));
  if (!BEAUTY_REQUIREMENT.test(own)) return;
  try {
    await runner(projectDir, promptId);
  } catch (error: unknown) {
    const reason = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : "The beauty gate did not run.";
    const dir = path.join(projectDir, ".hitchhiker");
    mkdirSync(dir, { recursive: true });
    appendFileSync(path.join(dir, "beauty.md"), `Beauty gate did not run. ${reason}\n`, "utf8");
  }
}

async function maybeRunSectionStills(projectDir: string, promptId: string): Promise<void> {
  const runner = sectionStillRunners.get(path.resolve(projectDir));
  if (runner === undefined) return;
  const own = readOptional(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`));
  if (!ART_REQUIREMENT.test(own)) return;
  const queue = await loadBuildQueue(projectDir);
  for (const item of queue?.items ?? []) {
    if (item.id === promptId || item.status !== "queued") continue;
    const text = readOptional(path.join(projectDir, ".hitchhiker", "prompts", `${item.id}.md`));
    if (ART_REQUIREMENT.test(text)) return;
  }
  const currentRun = readRunFile(projectDir);
  if (currentRun !== null) {
    writeRun(projectDir, { ...currentRun, reason: "Generating section concept stills before the next build step." });
  }
  try {
    await runner(projectDir);
  } catch (error: unknown) {
    const reason = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : "Section stills did not run.";
    const dir = path.join(projectDir, ".hitchhiker", "assets");
    mkdirSync(dir, { recursive: true });
    appendFileSync(path.join(dir, "fallback.md"), `Section stills did not run. ${reason}\n`, "utf8");
  } finally {
    if (currentRun !== null && readRunFile(projectDir)?.promptId === currentRun.promptId) {
      writeRun(projectDir, currentRun);
    }
  }
}

async function saveBuildQueue(projectDir: string, queue: QueueFile): Promise<void> {
  await retryLock(() => saveQueue(projectDir, queue));
}

async function retryLock<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      return await fn();
    } catch (error: unknown) {
      if (!(error instanceof LockHeld) || attempt === 11) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  throw new LockHeld(process.pid);
}

export function renderBuildPrompt(
  prompt: SitePromptSkeleton,
  briefMarkdown: string,
  packet: string,
  projectDir: string,
  library?: DesignLibrary,
): string {
  return renderPrompt(prompt, briefMarkdown, packet, projectDir, library);
}

function renderPrompt(
  prompt: SitePromptSkeleton,
  briefMarkdown: string,
  packet: string,
  projectDir: string,
  library: DesignLibrary = readDesignLibrary(projectDir, briefMarkdown),
): string {
  const brief = briefMarkdown.trim() === "" ? "The brief text was empty." : briefMarkdown.trim();
  const files = prompt.filesModified.length === 0 ? "none" : prompt.filesModified.join(", ");
  const truth = visualTruthForPrompt(projectDir, prompt, brief);
  const design = designLanguageFor(prompt, artDirectionLine(projectDir, briefMarkdown, prompt), library, truth);
  const moments = readSignatureMoments(projectDir);
  const signature = moments.length === 0 ? "" : signaturePromptBlock(moments, sectionIdOf(prompt));
  const rendered = [
    "---",
    `id: ${prompt.id}`,
    `title: ${prompt.title}`,
    `model: ${BUILD_MODEL}`,
    `effort: ${BUILD_EFFORT}`,
    "---",
    "",
    `# ${prompt.title}`,
    "",
    packet.trim(),
    "",
    "## Site Brief",
    "",
    brief,
    "",
    "## Approved build inputs",
    "",
    approvedRendererBlock(projectDir),
    "",
    "## Rules",
    "",
    SITE_RULES,
    "",
    "## Task",
    "",
    `Prompt ${prompt.id}. ${prompt.title}`,
    `Files: ${files}`,
    ...(prompt.route === undefined ? [] : [`Route: ${prompt.route}`]),
    ...(prompt.contentSources === undefined || prompt.contentSources.length === 0
      ? []
      : [`Content sources: ${prompt.contentSources.join(", ")}`]),
    ...(prompt.acceptance === undefined || prompt.acceptance.length === 0
      ? []
      : [`Acceptance: ${prompt.acceptance.join(" ")}`]),
    ...(prompt.requirements.length === 0 ? [] : [`Requirements: ${prompt.requirements.join(", ")}`]),
    "",
    "## Design language",
    "",
    design,
    "",
    ...(signature === "" ? [] : [signature.trimEnd(), ""]),
  ].join("\n");
  return relativizePromptText(rendered, projectDir);
}

async function releaseQueuePause(projectDir: string): Promise<void> {
  const queue = await loadBuildQueue(projectDir);
  if (queue?.pause === undefined) return;
  await saveBuildQueue(projectDir, resumeQueue(queue));
}

function designLibraryErrorFile(projectDir: string): string {
  return path.join(projectDir, ".hitchhiker", "library-error.txt");
}

/** The design-library failure text, or empty when selection did not fail. */
export function readDesignLibraryError(projectDir: string): string {
  if (projectDir.trim() === "") return "";
  return readOptional(designLibraryErrorFile(projectDir)).trim();
}

/** Desk flag. "none" when library-error.txt holds a selection failure. */
export function designLibraryArtDirection(projectDir: string): "none" | "" {
  return readDesignLibraryError(projectDir) === "" ? "" : "none";
}

function designLibraryErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") return error.message.trim();
  return "The design library did not load.";
}

/**
 * Same record writeLibrarySections uses for a section-library failure:
 * one message line in library-error.txt. This file sits beside sections/,
 * so a later section render cannot erase the selection failure.
 */
function writeDesignLibraryError(projectDir: string, message: string): void {
  const file = designLibraryErrorFile(projectDir);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${message}\n`, "utf8");
}

function clearDesignLibraryError(projectDir: string): void {
  try {
    unlinkSync(designLibraryErrorFile(projectDir));
  } catch (error: unknown) {
    const code = typeof error === "object" && error !== null && "code" in error ? (error as { code?: unknown }).code : "";
    if (code !== "ENOENT") throw error;
  }
}

async function recordDesignLibraryError(projectDir: string, error: unknown): Promise<void> {
  const message = designLibraryErrorMessage(error);
  writeDesignLibraryError(projectDir, message);
  try {
    await appendAiOutcome(projectDir, {
      task: "design-library",
      outcome: "error",
      error: message,
      model: BUILD_MODEL,
      effort: BUILD_EFFORT,
    });
  } catch {
    // The error file is already the record. A log failure must not stop the plan.
  }
}

interface DesignLibraryModule {
  loadDesignEntries: (dir: string) => Array<{
    id: string;
    title: string;
    styleWorld: string;
    promptLanguage: string;
    notes: string;
    libraries: string[];
    retired?: boolean;
    sectionTypes: string[];
  }>;
  loadDesignIndex: (dir: string) => unknown;
  selectDesignEntries: (
    input: {
      artDirection: string;
      sectionType: string;
      styleWorld: string;
      moods: string[];
      motionScore: number;
      budget3d: number;
      stack: string[];
    },
    entries: unknown[],
    options: { index?: unknown },
  ) => Array<{ title: string; promptLanguage: string; notes: string; sectionTypes: string[] }>;
}

async function loadDesignLibraryModule(): Promise<DesignLibraryModule> {
  const href = pathToFileURL(packagedModule("knowledge", "src/design-library.ts")).href;
  return (await import(href)) as DesignLibraryModule;
}

/** Load and pick. Throws when the library or the selector throws. Pack notes stay outside. */
async function pickDesignNotes(brief: string): Promise<PickedDesignNote[]> {
  const mod = await loadDesignLibraryModule();
  const dir = resolveDesignLibraryDir();
  const entries = mod.loadDesignEntries(dir).filter((entry) => entry.retired !== true);
  const index = mod.loadDesignIndex(dir);
  const moods = ["calm", "editorial", "bold", "technical", "playful", "minimal", "dark", "luxurious"].filter((mood) =>
    brief.toLowerCase().includes(mood),
  );
  const picked: PickedDesignNote[] = [];
  for (const sectionType of ["hero", "story", "gallery", "footer"]) {
    const selected = mod.selectDesignEntries(
      {
        artDirection: brief,
        sectionType,
        styleWorld: styleWorldFrom(brief),
        moods: moods.length >= 2 ? moods.slice(0, 6) : ["calm", "editorial"],
        motionScore: /bold|tech|film/i.test(brief) ? 8 : 4,
        budget3d: /webgl|shader|3d/i.test(brief) ? 1 : 0,
        stack: ["astro", "lenis", "gsap", "vanilla"],
      },
      entries,
      index === null ? {} : { index },
    );
    for (const entry of selected.slice(0, 4)) {
      const section = entry.sectionTypes.includes(sectionType) ? sectionType : (entry.sectionTypes[0] ?? sectionType);
      picked.push({
        sectionType: section,
        title: entry.title,
        promptLanguage: entry.promptLanguage,
        techniqueNote: entry.notes,
      });
    }
  }
  return picked;
}

async function attachDesignSelection(projectDir: string, library: DesignLibrary, brief: string): Promise<DesignLibrary> {
  let picked: PickedDesignNote[];
  try {
    picked = await pickDesignNotes(brief);
  } catch (error: unknown) {
    await recordDesignLibraryError(projectDir, error);
    return { ...library, artDirection: "none" };
  }
  clearDesignLibraryError(projectDir);
  return { ...library, picked, packs: freshPackNotes() };
}

function freshPackNotes(): DesignPackNote[] {
  const dir = path.join(knowledgeRoot(), "packs");
  let names: string[] = [];
  try {
    names = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
  const notes = [];
  for (const name of names) {
    let text = "";
    try {
      text = readFileSync(path.join(dir, name, "SKILL.md"), "utf8");
    } catch {
      continue;
    }
    if (!/^checked:\s*\S+/m.test(text)) continue;
    const stale = /^stale:\s*true\s*$/m.test(text);
    const body = text.split(/^---\s*$/m).slice(2).join("---").trim();
    notes.push({ name, stale, excerpt: stale ? "" : promptSafeExcerpt(body) });
  }
  notes.sort((left, right) => left.name.localeCompare(right.name));
  return notes;
}

function promptSafeExcerpt(body: string): string {
  const excerpt = body.slice(0, 280).trim();
  if (excerpt.includes("!") || excerpt.includes("{{") || excerpt.includes("/Users/") || excerpt.includes("/home/")) return "";
  if (/[A-Za-z]:[\\/]/.test(excerpt)) return "";
  return excerpt;
}

function readDesignLibrary(projectDir: string, briefMarkdown: string): DesignLibrary {
  const root = knowledgeRoot();
  return {
    goldenDir: path.join(root, "golden"),
    recipes: readOptional(path.join(root, "packs", "motion", "recipes.md")),
    gallery: readGallery(path.join(root, "galleries", "curated.json")),
    assetsMarkdown: readOptional(path.join(projectDir, ".hitchhiker", "ASSETS.md")),
    facts: factsAllowed(projectDir, briefMarkdown),
    styleText: briefMarkdown,
  };
}

function artDirectionLine(projectDir: string, brief: string, prompt: SitePromptSkeleton): string {
  const section = sectionIdOf(prompt);
  const written = readOptional(path.join(projectDir, ".hitchhiker", "ART-DIRECTION.md"));
  if (written.trim() !== "") {
    const block = markdownSection(written, section);
    if (block !== "") return block;
    const intro = written.replace(/^#[^\n]*\n/, "").trim();
    if (intro !== "") return intro.replace(/\s+/g, " ").slice(0, 500);
  }
  const vibe = markdownSection(brief, "Vibe") || markdownSection(brief, "Motion");
  if (vibe !== "") return `${section === "" ? "Section" : section}: ${vibe.replace(/\s+/g, " ").trim()}`;
  return "Follow the site brief and add one signature idea of your own.";
}

function factsAllowed(projectDir: string, brief: string): string {
  const fromBrief = markdownSection(brief, "Facts");
  const answers = briefAnswers(projectDir)
    .map((answer) => answer.value.trim())
    .filter((value) => value !== "");
  const parts = [fromBrief, ...answers].filter((part) => part.trim() !== "");
  if (parts.length === 0) return MISSING_FACT_FALLBACK;
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function markdownSection(markdown: string, heading: string): string {
  const pattern = new RegExp(`^##\\s+${heading}\\s*$`, "im");
  const match = pattern.exec(markdown);
  if (match === null || match.index === undefined) return "";
  const start = match.index + match[0].length;
  const rest = markdown.slice(start);
  const next = rest.search(/\n##\s+/);
  return (next === -1 ? rest : rest.slice(0, next)).trim();
}

function readGallery(file: string): GalleryNote[] {
  const text = readOptional(file);
  if (text.trim() === "") return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const notes: GalleryNote[] = [];
  for (const row of raw) {
    if (typeof row !== "object" || row === null) continue;
    const record = row as Record<string, unknown>;
    notes.push({
      styleWorld: typeof record.styleWorld === "string" ? record.styleWorld : "",
      name: typeof record.name === "string" ? record.name : "",
      why: typeof record.why === "string" ? record.why : "",
      borrow: typeof record.borrow === "string" ? record.borrow : "",
    });
  }
  return notes;
}

export type SignatureClose = (projectDir: string, promptId: string, promptText: string) => string;

let signatureCloseHook: SignatureClose | null = null;

/**
 * qa registers the optical signature gate here. When qa is not loaded, the
 * close uses the engine audit so a desk build still checks the contract.
 */
export function setSignatureClose(hook: SignatureClose | null): void {
  signatureCloseHook = hook;
}

/**
 * Compare the built page with the approved sketch after the other close checks.
 * A miss runs one fix spawn, then a reshoot. Out of rounds, the queue pauses.
 * A thrown fix spawn fails the prompt. A pause is not turned into a failure.
 */
async function closeWithCompGate(
  projectDir: string,
  promptId: string,
  spawnFn: BuildSpawn | null,
  lines: readonly string[],
  files: readonly string[],
  startedAt: string,
  outside?: OutsideAccess[],
): Promise<"ok" | "paused" | "failed"> {
  const injected = compGates.get(path.resolve(projectDir));
  try {
    const result = await runCompGate(projectDir, promptId, null, {
      log: (line) => appendBuildLog(projectDir, promptId, line),
      rerun: async (turn) => {
        if (spawnFn === null) throw new Error("The build did not start.");
        await spawnCompFix(projectDir, spawnFn, promptId, turn);
      },
      ...(injected ?? {}),
    });
    if (result.status !== "paused") return "ok";
    try {
      await noteCompPause(projectDir, promptId, result.reason, lines, files, startedAt);
    } catch {
      // The queue is already paused. Do not mark the prompt failed.
    }
    return "paused";
  } catch (error: unknown) {
    const queue = await loadBuildQueue(projectDir).catch(() => null);
    if (queue?.pause?.reason === "comp-mismatch") {
      try {
        await noteCompPause(
          projectDir,
          promptId,
          "The compare could not finish, so the queue is paused.",
          lines,
          files,
          startedAt,
        );
      } catch {
        // The queue is already paused. Do not mark the prompt failed.
      }
      return "paused";
    }
    const reason = error instanceof Error ? publicText(error.message) : "The build did not finish.";
    await settleItem(
      projectDir,
      promptId,
      "failed",
      reason === "" ? "The build did not finish." : reason,
      lines,
      files,
      startedAt,
      outside,
    );
    return "failed";
  }
}

/** One fix spawn. It does not run the close again, so the compare gate does not call itself. */
async function spawnCompFix(
  projectDir: string,
  spawnFn: BuildSpawn,
  promptId: string,
  turn: CompFixTurn,
): Promise<void> {
  const previous = readRunFile(projectDir);
  const same = previous?.promptId === promptId;
  const startedAt = same && previous !== null ? previous.startedAt : new Date().toISOString();
  writeRun(projectDir, {
    promptId,
    status: "running",
    model: same && previous !== null && previous.model !== "" ? previous.model : BUILD_MODEL,
    effort: same && previous !== null && previous.effort !== "" ? previous.effort : BUILD_EFFORT,
    startedAt,
    elapsedMs: same && previous !== null ? elapsed(previous) : 0,
    lastLines: same && previous !== null ? previous.lastLines : [],
    filesWritten: same && previous !== null ? previous.filesWritten : [],
    reason: publicText(turn.text),
    pid: null,
    recovery: turn.text,
    recoveryRerun: false,
  });
  const promptPath = path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`);
  const lesson = lessonsForRepair(projectDir, {
    ...(turn.sectionId === undefined ? {} : { sectionKind: turn.sectionId }),
    ...(turn.faults[0]?.ruleId === undefined ? {} : { ruleId: turn.faults[0].ruleId }),
  });
  if (lesson !== "") {
    writeRun(projectDir, {
      promptId,
      status: "running",
      model: same && previous !== null && previous.model !== "" ? previous.model : BUILD_MODEL,
      effort: same && previous !== null && previous.effort !== "" ? previous.effort : BUILD_EFFORT,
      startedAt,
      elapsedMs: same && previous !== null ? elapsed(previous) : 0,
      lastLines: same && previous !== null ? previous.lastLines : [],
      filesWritten: same && previous !== null ? previous.filesWritten : [],
      reason: publicText(`${turn.text}\n${lesson}`),
      pid: null,
      recovery: `${turn.text}\n${lesson}`,
      recoveryRerun: false,
    });
  }
  const spawned = await spawnPrompt(projectDir, spawnFn, promptId, promptPath, "");
  if (spawned.halt) throw new Error("The build did not start.");
  if (spawned.attempt.result.code !== 0 || spawned.attempt.result.errorCode !== null) {
    throw new Error("The build did not finish.");
  }
}

/**
 * Start one owner-requested section repair. The desk can show the running
 * state while this job finishes. Tests wait with sectionRepairSettled.
 */
export function startOwnerSectionRepair(projectDir: string, repairId: string): Promise<void> {
  const key = path.resolve(projectDir);
  const existing = repairJobs.get(key);
  if (existing) return Promise.reject(new Error("A section repair is already running."));
  if (jobs.has(key)) return Promise.reject(new Error("Wait for the build to finish before repairing a section."));
  if (projectWriterHeld(projectDir)) {
    return Promise.reject(new Error("Wait for the element edit to finish before repairing a section."));
  }
  const spawnFn = runnerFor(projectDir);
  if (spawnFn === null) return Promise.reject(new BuildRunnerMissingError());
  const request = readSectionRepair(projectDir, repairId);
  if (request === null) return Promise.reject(new Error("That repair request is not on file."));
  if (request.status !== "requested" && request.status !== "failed") {
    return Promise.reject(new Error("That repair is already underway or finished."));
  }
  updateSectionRepair(projectDir, request.id, { status: "running" });
  const job = runOwnerSectionRepairJob(projectDir, request.id, spawnFn);
  repairJobs.set(key, job);
  lastRepairJobs.set(key, job);
  void job.finally(() => {
    if (repairJobs.get(key) === job) repairJobs.delete(key);
  }).catch(() => undefined);
  return Promise.resolve();
}

export function sectionRepairSettled(projectDir: string): Promise<void> {
  const key = path.resolve(projectDir);
  const job = repairJobs.get(key) ?? lastRepairJobs.get(key);
  return job === undefined ? Promise.resolve() : job.then(() => undefined);
}

/** Record is already on file. Run the targeted fix, then compare that section. */
export async function runOwnerSectionRepair(projectDir: string, repairId: string): Promise<SectionRepairRequest> {
  await startOwnerSectionRepair(projectDir, repairId);
  await sectionRepairSettled(projectDir);
  const latest = readSectionRepair(projectDir, repairId);
  if (latest === null) throw new Error("That repair request is not on file.");
  return latest;
}

export async function acceptSectionRepair(projectDir: string, repairId: string): Promise<SectionRepairRequest> {
  const request = readSectionRepair(projectDir, repairId);
  if (request === null) throw new Error("That repair request is not on file.");
  if (request.status !== "repaired") throw new Error("Accept a repair after the before-and-after review.");
  restoreRepairRunFile(projectDir, request.id);
  await restoreRepairQueue(projectDir, request);
  const accepted = updateSectionRepair(projectDir, request.id, { status: "accepted" });
  await saveAcceptedRepairLesson(projectDir, accepted);
  return accepted;
}

async function saveAcceptedRepairLesson(projectDir: string, request: SectionRepairRequest): Promise<void> {
  const protocol = readReviewProtocol(projectDir);
  const note = request.note.trim();
  const sentence = note.includes(".") ? note : `${note === "" ? `The ${request.sectionId} section was repaired` : note}.`;
  const dimension = request.dimension.trim() === "" ? "composition" : request.dimension.trim();
  await onAcceptedCorrection(projectDir, {
    route: "/",
    sectionId: request.sectionId,
    ruleId: dimension,
    sectionKind: request.sectionId,
    note: sentence,
    hard: true,
    forwardClip: protocol?.recordings.forward ?? "",
    reverseClip: protocol?.recordings.reverse ?? "",
    beforeEvidence: request.before?.desktopShot ?? "",
    afterEvidence: request.after?.desktopShot ?? "",
  });
}

export async function revertSectionRepair(projectDir: string, repairId: string): Promise<SectionRepairRequest> {
  const request = readSectionRepair(projectDir, repairId);
  if (request === null) throw new Error("That repair request is not on file.");
  if (request.status !== "repaired" && request.status !== "failed" && request.status !== "accepted") {
    throw new Error("Revert a repair after it has run.");
  }
  restoreRepairSnapshot(projectDir, request);
  const record = readBuildRevision(projectDir);
  writeBuildRevision(projectDir, {
    ...record,
    outputDigest: request.priorOutputDigest && request.priorOutputDigest !== "" ? request.priorOutputDigest : outputDigest(projectDir),
  });
  await restoreRepairQueue(projectDir, request);
  return updateSectionRepair(projectDir, request.id, { status: "reverted" });
}

async function runOwnerSectionRepairJob(
  projectDir: string,
  repairId: string,
  spawnFn: BuildSpawn,
): Promise<SectionRepairRequest> {
  const request = readSectionRepair(projectDir, repairId);
  if (request === null) throw new Error("That repair request is not on file.");
  const promptId = promptIdForSection(projectDir, request.sectionId);
  if (promptId === "") {
    return updateSectionRepair(projectDir, repairId, {
      status: "failed",
      reason: "That section has no build prompt to repair.",
    });
  }
  const queueBefore = await loadQueue(projectDir);
  const priorPause = queueBefore?.pause === undefined ? null : queueBefore.pause;
  const priorOutputDigest = outputDigest(projectDir);
  updateSectionRepair(projectDir, repairId, {
    status: "running",
    promptId,
    priorPause,
    priorOutputDigest,
  });
  snapshotRepairState(projectDir, repairId, promptId);
  await holdQueueForRepair(projectDir, queueBefore);
  try {
    const before = await compareRepairSection(projectDir, promptId, request.sectionId, repairId, "before");
    updateSectionRepair(projectDir, repairId, { before });
    const dimension = request.dimension === "" ? "composition" : request.dimension;
    const turn: CompFixTurn = {
      text: [
        "Comp compare failed.",
        `Repair only section ${request.sectionId}. Leave passing sections unchanged.`,
        `Failing dimensions: ${dimension}.`,
        `Owner correction: ${request.note}`,
      ].join("\n"),
      faults: [
        {
          view: "desktop",
          area: request.sectionId,
          fault: request.note,
          expected: "The built section matches the locked blueprint.",
          fix: request.note,
          blocking: true,
          dimension: asRepairDimension(dimension),
          sectionId: request.sectionId,
        },
      ],
      compPaths: [],
      composites: [],
      round: 1,
      sectionId: request.sectionId,
      dimensions: [asRepairDimension(dimension)],
    };
    await spawnCompFix(projectDir, spawnFn, promptId, turn);
    await settleRepairSpawn(projectDir, repairId, priorPause);
    const after = await compareRepairSection(projectDir, promptId, request.sectionId, repairId, "after");
    const record = readBuildRevision(projectDir);
    writeBuildRevision(projectDir, {
      ...record,
      built: record.built === "" ? approvedRevisionDigest(projectDir) : record.built,
      outputDigest: outputDigest(projectDir),
    });
    await settleRepairSpawn(projectDir, repairId, priorPause);
    return updateSectionRepair(projectDir, repairId, { status: "repaired", after, reason: "" });
  } catch (error: unknown) {
    const reason = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : "The repair did not finish.";
    try {
      restoreRepairSnapshot(projectDir, { ...request, promptId });
    } catch {
      // The failed repair still reports even if restore misses a file.
    }
    await restoreQueueAfterRepair(projectDir, priorPause);
    restoreRepairRunFile(projectDir, repairId);
    return updateSectionRepair(projectDir, repairId, { status: "failed", reason });
  }
}

async function compareRepairSection(
  projectDir: string,
  promptId: string,
  sectionId: string,
  repairId: string,
  phase: "before" | "after",
): Promise<SectionRepairEvidence> {
  const injected = compGateDepsFor(projectDir);
  const { rerun: _rerun, ...rest } = injected;
  const desktopSrc = `qa/compare/${promptId}/${sectionId}-desktop-shot.png`;
  const mobileSrc = `qa/compare/${promptId}/${sectionId}-mobile-shot.png`;
  removeRepairShot(projectDir, desktopSrc);
  removeRepairShot(projectDir, mobileSrc);
  const result = await runCompGate(projectDir, promptId, { route: "/", sectionId }, rest);
  if (result.status === "skipped") {
    throw new Error(result.reason.trim() === "" ? "The compare did not run." : result.reason);
  }
  if (result.status === "paused" && result.reason !== "The built page does not match the approved sketch.") {
    throw new Error(result.reason.trim() === "" ? "The compare could not finish." : result.reason);
  }
  const report = readBlueprintCompareReport(projectDir, promptId);
  const desktopShot = copyRepairShot(projectDir, desktopSrc, repairId, `${phase}-desktop.png`);
  const mobileShot = copyRepairShot(projectDir, mobileSrc, repairId, `${phase}-mobile.png`);
  if (desktopShot === "" || mobileShot === "") {
    throw new Error("The compare did not capture desktop and phone pictures.");
  }
  return {
    desktopShot,
    mobileShot,
    dimensions: report?.dimensions ?? {},
    outputDigest: outputDigest(projectDir),
  };
}

function removeRepairShot(projectDir: string, srcRel: string): void {
  const src = path.join(projectDir, srcRel);
  if (existsSync(src)) rmSync(src);
}

function copyRepairShot(projectDir: string, srcRel: string, repairId: string, name: string): string {
  const src = path.join(projectDir, srcRel);
  if (!existsSync(src)) return "";
  const destRel = `qa/compare/repairs/${repairId}/${name}`;
  const dest = path.join(projectDir, destRel);
  mkdirSync(path.dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  return destRel;
}

function snapshotRepairState(projectDir: string, repairId: string, promptId: string): void {
  const root = path.join(projectDir, ".hitchhiker", "qa", "repairs", repairId);
  mkdirSync(root, { recursive: true });
  if (siteOutputReady(projectDir)) {
    const resolved = resolveSiteOutputDir(projectDir);
    const dest = path.join(root, "output");
    rmSync(dest, { recursive: true, force: true });
    cpSync(resolved.abs, dest, { recursive: true });
    writeFileSync(path.join(root, "output-dir.txt"), `${resolved.rel}\n`, "utf8");
  }
  const report = path.join(projectDir, ".hitchhiker", "qa", `blueprint-compare-${promptId}.json`);
  if (existsSync(report)) copyFileSync(report, path.join(root, `blueprint-compare-${promptId}.json`));
  const compareDir = path.join(projectDir, "qa", "compare", promptId);
  if (existsSync(compareDir)) {
    const dest = path.join(root, "compare");
    rmSync(dest, { recursive: true, force: true });
    cpSync(compareDir, dest, { recursive: true });
  }
  const revision = path.join(projectDir, ".hitchhiker", "build-revision.json");
  if (existsSync(revision)) copyFileSync(revision, path.join(root, "build-revision.json"));
  const queue = path.join(projectDir, ".hitchhiker", "queue.json");
  if (existsSync(queue)) copyFileSync(queue, path.join(root, "queue.json"));
  else writeFileSync(path.join(root, "queue-absent"), "1\n", "utf8");
  const run = runPath(projectDir);
  if (existsSync(run)) copyFileSync(run, path.join(root, "build-run.json"));
  else writeFileSync(path.join(root, "run-absent"), "1\n", "utf8");
}

function restoreRepairSnapshot(projectDir: string, request: SectionRepairRequest): void {
  const root = path.join(projectDir, ".hitchhiker", "qa", "repairs", request.id);
  const output = path.join(root, "output");
  if (existsSync(output)) {
    let rel = "dist";
    try {
      rel = readFileSync(path.join(root, "output-dir.txt"), "utf8").trim() || rel;
    } catch {
      rel = resolveSiteOutputDir(projectDir).rel;
    }
    const dest = path.join(projectDir, rel);
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(dest, { recursive: true });
    cpSync(output, dest, { recursive: true });
  }
  const promptId = request.promptId ?? "";
  if (promptId !== "") {
    const report = path.join(root, `blueprint-compare-${promptId}.json`);
    if (existsSync(report)) {
      mkdirSync(path.join(projectDir, ".hitchhiker", "qa"), { recursive: true });
      copyFileSync(report, path.join(projectDir, ".hitchhiker", "qa", `blueprint-compare-${promptId}.json`));
    }
    const compare = path.join(root, "compare");
    if (existsSync(compare)) {
      const dest = path.join(projectDir, "qa", "compare", promptId);
      rmSync(dest, { recursive: true, force: true });
      mkdirSync(path.dirname(dest), { recursive: true });
      cpSync(compare, dest, { recursive: true });
    }
  }
  const revision = path.join(root, "build-revision.json");
  if (existsSync(revision)) copyFileSync(revision, path.join(projectDir, ".hitchhiker", "build-revision.json"));
  restoreRepairQueueFile(projectDir, request.id);
  restoreRepairRunFile(projectDir, request.id);
}

function restoreRepairRunFile(projectDir: string, repairId: string): void {
  const root = path.join(projectDir, ".hitchhiker", "qa", "repairs", repairId);
  const live = runPath(projectDir);
  const snap = path.join(root, "build-run.json");
  if (existsSync(snap)) {
    mkdirSync(path.dirname(live), { recursive: true });
    copyFileSync(snap, live);
    return;
  }
  if (existsSync(path.join(root, "run-absent")) && existsSync(live)) rmSync(live);
}

async function settleRepairSpawn(
  projectDir: string,
  repairId: string,
  priorPause: QueuePause | null,
): Promise<void> {
  restoreRepairRunFile(projectDir, repairId);
  restoreRepairQueueFile(projectDir, repairId);
  await restoreQueueAfterRepair(projectDir, priorPause);
}

function restoreRepairQueueFile(projectDir: string, repairId: string): void {
  const root = path.join(projectDir, ".hitchhiker", "qa", "repairs", repairId);
  const live = path.join(projectDir, ".hitchhiker", "queue.json");
  const snap = path.join(root, "queue.json");
  if (existsSync(snap)) {
    mkdirSync(path.dirname(live), { recursive: true });
    copyFileSync(snap, live);
    return;
  }
  if (existsSync(path.join(root, "queue-absent")) && existsSync(live)) rmSync(live);
}

async function holdQueueForRepair(projectDir: string, queueBefore: QueueFile | null): Promise<void> {
  if (queueBefore === null || queueBefore.pause !== undefined) return;
  await saveQueue(projectDir, {
    items: queueBefore.items.map((item) => (item.status === "running" ? { ...item, status: "paused" as const } : { ...item })),
    pause: { at: new Date().toISOString(), after: lastFinishedPrompt(queueBefore.items), reason: "section-repair" },
  });
}

async function restoreQueueAfterRepair(
  projectDir: string,
  priorPause: QueuePause | null,
): Promise<void> {
  const current = await loadQueue(projectDir);
  if (current === null) return;
  if (priorPause !== null) {
    await saveQueue(projectDir, { items: current.items, pause: priorPause });
    return;
  }
  await saveQueue(projectDir, {
    items: current.items.map((item) => (item.status === "running" ? { ...item, status: "paused" as const } : { ...item })),
    pause: {
      at: new Date().toISOString(),
      after: lastFinishedPrompt(current.items),
      reason: "section-repair",
    },
  });
}

async function restoreRepairQueue(projectDir: string, request: SectionRepairRequest): Promise<void> {
  const root = path.join(projectDir, ".hitchhiker", "qa", "repairs", request.id);
  if (existsSync(path.join(root, "queue.json")) || existsSync(path.join(root, "queue-absent"))) {
    restoreRepairQueueFile(projectDir, request.id);
    return;
  }
  await restoreQueueAfterRepair(projectDir, request.priorPause === undefined ? null : request.priorPause);
}

function promptIdForSection(projectDir: string, sectionId: string): string {
  const dir = path.join(projectDir, ".hitchhiker", "prompts");
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((name) => /^\d{3}\.md$/.test(name)).sort();
  } catch {
    return "";
  }
  const needle = `reference/scenes/${sectionId}/`;
  for (const name of names) {
    const text = readFileSync(path.join(dir, name), "utf8");
    if (text.includes(needle) && !/Build the scroll transition/.test(text)) {
      return name.slice(0, 3);
    }
  }
  return "";
}

function asRepairDimension(value: string): NonNullable<CompFixTurn["dimensions"]>[number] {
  const allowed = ["composition", "spacing", "typography", "lighting", "color", "motion", "responsiveness"] as const;
  return (allowed as readonly string[]).includes(value) ? (value as (typeof allowed)[number]) : "composition";
}

/** Leave the prompt paused with an interrupted run, so a dead-child adopt cannot pass it. */
async function noteCompPause(
  projectDir: string,
  promptId: string,
  reason: string,
  lines: readonly string[],
  files: readonly string[],
  startedAt: string,
): Promise<void> {
  const queue = await loadBuildQueue(projectDir);
  if (queue !== null) {
    let changed = false;
    for (const item of queue.items) {
      if (item.id !== promptId || item.status === "paused") continue;
      item.status = "paused";
      changed = true;
    }
    if (changed) await saveBuildQueue(projectDir, queue);
  }
  const previous = readRunFile(projectDir);
  const same = previous?.promptId === promptId;
  const started = same && previous !== null ? previous.startedAt : startedAt;
  const text = publicText(reason);
  const sentence = text === "" ? "The built page does not match the approved sketch." : text;
  writeRun(projectDir, {
    promptId,
    status: "interrupted",
    model: BUILD_MODEL,
    effort: BUILD_EFFORT,
    startedAt: started,
    elapsedMs: Math.max(0, Date.now() - Date.parse(started)),
    lastLines: same && previous !== null ? previous.lastLines : [...lines],
    filesWritten: same && previous !== null ? previous.filesWritten : [...files],
    reason: sentence,
    pid: null,
    recovery: sentence,
    recoveryRerun: false,
  });
}

/** Save leftover project files, then fail the prompt when dist it owns still has bad visitor copy, a placeholder contact, a repeated sentence, a bad document head, a listing structure its requirements own, a hero that misses its variant structure, or a broken signature moment. */
function enforcePromptClose(projectDir: string, promptId: string, files: readonly string[]): void {
  commitGeneratedFiles(projectDir, promptId);
  if (chatSiteBuildActive(projectDir)) {
    const findings = chatCloseFindings(projectDir, promptId, files);
    if (findings.length > 0) throw new Error(`Chat check failed. ${findings.join(" ")}`);
    return;
  }
  const promptText = readOptional(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`));
  const copyReason = visibleCopyCloseReason(projectDir, promptId, promptText, files);
  const surfaceReason = surfaceCloseReason(projectDir, promptId, promptText, files);
  const headReason = documentHeadCloseReason(projectDir, promptText, files);
  const signatureReason = signatureCloseText(projectDir, promptId, promptText, files);
  const motionReason = motionLintReason(projectDir, files);
  const structure = variantStructureClose(projectDir, promptText, files);
  if (structure.log !== "") {
    appendBuildLog(projectDir, promptId, structure.log.endsWith("\n") ? structure.log : `${structure.log}\n`);
  }
  const reason = [copyReason, surfaceReason, headReason, signatureReason, motionReason, structure.reason]
    .filter((part) => part !== "")
    .join("\n");
  if (reason !== "") throw new Error(reason);
}

function signatureCloseText(
  projectDir: string,
  promptId: string,
  promptText: string,
  files: readonly string[],
): string {
  if (readSignatureMoments(projectDir).length === 0) return "";
  if (!signatureCloseApplies(projectDir, promptText, files)) return "";
  if (signatureCloseHook !== null) return signatureCloseHook(projectDir, promptId, promptText).trim();
  return auditSignature(projectDir, projectDir).failures.map((failure) => failure.message).join("\n");
}

function signatureCloseApplies(projectDir: string, promptText: string, files: readonly string[]): boolean {
  if (/once-over/i.test(promptText) || /Signature host:/i.test(promptText)) return true;
  const parts: string[] = [];
  for (const rel of files) {
    if (rel.includes("..")) continue;
    parts.push(readOptional(path.join(projectDir, rel)));
  }
  const corpus = parts.join("\n");
  if (/data-signature\s*=/.test(corpus)) return true;
  return /\b(?:pinnedTimeline|scrollCamera|frameSequence|horizontalTrack)\b/.test(corpus);
}

/**
 * QA and launch read every built page. Any other prompt fails a concept
 * caption or a repeated block when a file it owns or wrote contains that
 * markup. A repeated heading it shows once does not fail it when a later
 * prompt owns the extra copy. When the source cannot be found, the hit still
 * fails the prompt that owns the dist page. A component path owns no dist
 * page, so a prompt is not failed for a page it does not own unless its
 * component is the source. Narration stays on the visible-copy baseline.
 * Placeholder contact and a repeated sentence keep the owned-page rule.
 * They are not pattern counts. A repeated sentence names how many times it
 * appears and the src files whose template markup or data strings contain it.
 * Frontmatter logic is not a source.
 * Empty gallery and home listings are feature checks. They fail a prompt only
 * when it owns that feature on an owned dist page. A page job and an image set
 * own both. A gallery or carousel feature owns the gallery. A listing or card
 * requirement owns the home listings. A section or art prompt owns neither,
 * even when it lists the page file, unless the id itself is a listing or card.
 * Concept and duplicate ownership parse each src file once for this check.
 */
function surfaceCloseReason(projectDir: string, promptId: string, promptText: string, files: readonly string[]): string {
  const fullSite = promptRequiresFullVisibleCopy(promptText, files);
  const drift = designDriftClose(projectDir, promptText, files);
  const owned = new Set(ownedSourcePaths(promptText, files));
  const ownedDist = new Set<string>();
  for (const rel of owned) {
    for (const html of distHtmlForOwnedSource(rel)) ownedDist.add(html);
  }
  let markup = false;
  for (const rel of owned) {
    if (isVisitorSource(rel)) markup = true;
  }
  if (!fullSite && ownedDist.size === 0 && !markup) return drift;
  const dist = resolveSiteOutputDir(projectDir).abs;
  const later = filesOwnedByLaterPrompts(projectDir, promptId, promptText);
  const keep = (hits: readonly SurfaceHit[]): SurfaceHit[] =>
    fullSite ? [...hits] : hits.filter((hit) => ownedDist.has(hit.file));
  const feature = (kind: "gallery" | "listings", hits: readonly SurfaceHit[]): SurfaceHit[] => {
    if (fullSite) return [...hits];
    if (!promptOwnsStructureFeature(promptText, kind)) return [];
    return hits.filter((hit) => ownedDist.has(hit.file));
  };
  const scan = sourceScan(projectDir);
  const conceptHits = scanConceptImages(dist);
  const duplicateHits = nameDuplicateSources(scanDuplicateBlocks(dist), projectDir, scan);
  const placeholder = formatPlaceholderContactFailure(keep(scanPlaceholderContacts(dist)));
  const repeated = formatRepeatedSentenceFailure(
    nameRepeatedSources(keep(scanRepeatedSentences(dist)), projectDir, scan),
  );
  const concept = formatConceptImageFailure(
    fullSite ? conceptHits : conceptHits.filter((hit) => ownsConcept(projectDir, hit, owned, ownedDist, later, scan)),
  );
  const gallery = formatEmptyGalleryFailure(feature("gallery", scanEmptyGalleries(dist)));
  const duplicate = formatDuplicateBlockFailure(
    fullSite ? duplicateHits : duplicateHits.filter((hit) => ownsDuplicate(projectDir, hit, owned, ownedDist, later, scan)),
  );
  const home = formatHomeListingsFailure(feature("listings", scanHomeListings(dist)));
  return [drift, placeholder, repeated, concept, gallery, duplicate, home].filter((part) => part !== "").join("\n");
}

function designDriftClose(projectDir: string, promptText: string, files: readonly string[]): string {
  if (!promptRequiresFullVisibleCopy(promptText, files) && !promptTouchesDesignTokens(files)) return "";
  const findings = designDriftFindings(projectDir);
  if (findings.length === 0) return "";
  return `Design drift failed. ${findings.join(" ")}`;
}

function promptTouchesDesignTokens(files: readonly string[]): boolean {
  return files.some((file) => {
    const rel = file.replaceAll("\\", "/");
    return (
      rel.endsWith("DESIGN.md") ||
      rel === VISUAL_CONSTITUTION_REL ||
      rel.endsWith(`/${VISUAL_CONSTITUTION_REL}`) ||
      rel.endsWith(".hitchhiker/design/tokens.json") ||
      rel.endsWith(".hitchhiker/design/tailwind-theme.css") ||
      rel.endsWith(".hitchhiker/brand/BRAND.md") ||
      /(^|\/)src\/styles(\/|$)/.test(rel)
    );
  });
}

function nameRepeatedSources(hits: readonly SurfaceHit[], projectDir: string, scan: SourceScan): SurfaceHit[] {
  return hits.map((hit) => {
    const sentence = repeatedSentenceText(hit.detail);
    if (sentence === null) return hit;
    const files = repeatedSentenceSources(projectDir, sentence, scan);
    if (files.length === 0) return hit;
    return { ...hit, detail: `${hit.detail}; sources: ${files.join(", ")}` };
  });
}

function repeatedSentenceText(detail: string): string | null {
  const match = / appears (\d+) times$/.exec(detail);
  if (match === null || match.index === undefined) return null;
  const sentence = detail.slice(0, match.index).trim();
  return sentence === "" ? null : sentence;
}

function nameDuplicateSources(hits: readonly SurfaceHit[], projectDir: string, scan: SourceScan): SurfaceHit[] {
  return hits.map((hit) => {
    const rows = duplicateSourceCounts(projectDir, hit.detail, scan);
    if (rows.length === 0) return hit;
    return { ...hit, detail: `${hit.detail}; sources: ${rows.map((row) => row.file).join(", ")}` };
  });
}

function ownsConcept(
  projectDir: string,
  hit: SurfaceHit,
  owned: ReadonlySet<string>,
  ownedDist: ReadonlySet<string>,
  later: ReadonlySet<string>,
  scan: SourceScan,
): boolean {
  const sources = conceptSourceFiles(projectDir, hit.detail, scan);
  const mine = sources.some((file) => owned.has(file));
  if (mine) return true;
  if (sources.some((file) => later.has(file))) return false;
  return ownedDist.has(hit.file);
}

function ownsDuplicate(
  projectDir: string,
  hit: SurfaceHit,
  owned: ReadonlySet<string>,
  ownedDist: ReadonlySet<string>,
  later: ReadonlySet<string>,
  scan: SourceScan,
): boolean {
  const parsed = repeatedHeading(hit.detail);
  if (parsed === null) return ownedDist.has(hit.file);
  const rows = duplicateSourceCounts(projectDir, hit.detail, scan);
  let found = 0;
  let mine = 0;
  let laterCount = 0;
  let other = 0;
  for (const row of rows) {
    found += row.count;
    if (owned.has(row.file)) mine += row.count;
    else if (later.has(row.file)) laterCount += row.count;
    else other += row.count;
  }
  if (found < parsed.count) {
    if (mine >= 2) return true;
    return ownedDist.has(hit.file);
  }
  if (mine >= 2) return true;
  if (mine === 0) return false;
  if (laterCount > 0) return false;
  return other > 0 || mine >= parsed.count;
}

/** Files a higher prompt id lists. The current prompt's own files are left out. */
function filesOwnedByLaterPrompts(projectDir: string, promptId: string, promptText: string): Set<string> {
  const current = /^\d{3}$/.test(promptId) ? promptId : promptOrdinal(promptText);
  const found = new Set<string>();
  if (current === null) return found;
  const dir = path.join(projectDir, ".hitchhiker", "prompts");
  let names: string[] = [];
  try {
    names = readdirSync(dir).map((name) => String(name));
  } catch {
    return found;
  }
  for (const name of names) {
    const id = /^(\d{3})\.md$/i.exec(name)?.[1];
    if (id === undefined || id <= current) continue;
    for (const rel of parseExpectedFiles(readOptional(path.join(dir, name)))) found.add(rel);
  }
  return found;
}

function promptOrdinal(promptText: string): string | null {
  const match = /^Prompt\s+(\d{3})\b/m.exec(promptText);
  return match?.[1] ?? null;
}

/**
 * Requirement ids come from the Requirements line.
 * Page jobs and image sets own both feature checks. A gallery or carousel
 * feature owns the gallery. A listing or card id owns the home listings.
 */
function promptOwnsStructureFeature(promptText: string, feature: "gallery" | "listings"): boolean {
  const galleryToken = (token: string): boolean =>
    token === "gallery" || token === "galleries" || token === "carousel" || token === "carousels";
  const listingToken = (token: string): boolean =>
    token === "card" || token === "cards" || token === "listing" || token === "listings";
  for (const raw of promptText.split("\n")) {
    const match = /^Requirements:\s*(.+)$/.exec(raw.trim());
    if (match?.[1] === undefined) continue;
    for (const part of match[1].split(",")) {
      const id = part.trim();
      if (!/^REQ-[A-Z0-9]+(?:-[A-Z0-9]+)*$/i.test(id)) continue;
      if (/^REQ-PAGE-[A-Z0-9]/i.test(id) || /^REQ-IMAGE-[A-Z0-9]/i.test(id)) return true;
      const tokens = id.toLowerCase().split("-");
      if (feature === "gallery" && /^REQ-FEAT-/i.test(id) && tokens.some(galleryToken)) return true;
      if (feature === "listings" && tokens.some(listingToken)) return true;
    }
  }
  return false;
}

function visibleCopyCloseReason(
  projectDir: string,
  promptId: string,
  promptText: string,
  files: readonly string[],
): string {
  if (!shouldScanVisibleCopy(promptText, files)) return "";
  const dist = resolveSiteOutputDir(projectDir).abs;
  const hits = collectVisibleCopyHits(dist);
  const counts = countVisibleCopy(dist);
  const owned = ownedSourcePaths(promptText, files);
  const ownedDist = new Set<string>();
  for (const rel of owned) {
    for (const html of distHtmlForOwnedSource(rel)) ownedDist.add(html);
  }
  const ownedSourceHits = ownedVisitorHits(projectDir, promptText, files);
  const baseline = baselineForPrompt(projectDir, promptId);
  const judgement = judgeVisibleCopy({
    fullSite: promptRequiresFullVisibleCopy(promptText, files),
    siteWide: promptIsSiteWideCopy(promptText, files),
    baseline,
    counts,
    hits,
    ownedSourceHits,
    ownedDistFiles: [...ownedDist],
    writtenFiles: files,
  });
  if (judgement.note !== "") appendBuildLog(projectDir, promptId, `${judgement.note}\n`);
  return judgement.reason;
}

/**
 * Layout and SEO prompts own every page head, as do QA and launch.
 * A prompt that does not is left alone, the same owned-file rule as visible copy.
 * There is no count baseline: a bare title is not a hit that can be shared chrome.
 */
function documentHeadCloseReason(projectDir: string, promptText: string, files: readonly string[]): string {
  const owned = ownedSourcePaths(promptText, files);
  if (!promptChecksDocumentHead(promptText, owned)) return "";
  const issues = scanDocumentHead(resolveSiteOutputDir(projectDir).abs, documentSiteName(projectDir));
  return formatDocumentHeadFailure(issues);
}

function documentSiteName(projectDir: string): string {
  const brief = readOptional(path.join(projectDir, ".hitchhiker", "SITE-BRIEF.md"));
  return derivedSiteName(brief, briefAnswers(projectDir), readProjectDisplayName(projectDir));
}

function ownedVisitorHits(projectDir: string, promptText: string, changed: readonly string[] = []): VisibleCopyHit[] {
  const hits: VisibleCopyHit[] = [];
  for (const rel of ownedSourcePaths(promptText, changed)) {
    if (!isVisitorSource(rel)) continue;
    const text = readOwnedSource(projectDir, rel);
    if (text === null) continue;
    hits.push(...scanVisibleCopyText(rel, text));
  }
  return hits;
}

/**
 * Hits already in dist on a page this prompt owns, before its session starts.
 * The close check fails them as Owned page even when a component another
 * prompt wrote put them there, so the session hears about them up front.
 * A hit that also shows on a page this prompt does not own is shared chrome
 * and is left out: it fails only when its count goes up.
 */
function ownedPageDistHits(projectDir: string, promptText: string, files: readonly string[]): VisibleCopyHit[] {
  const owned = new Set<string>();
  for (const rel of ownedSourcePaths(promptText, files)) {
    for (const html of distHtmlForOwnedSource(rel)) owned.add(html);
  }
  if (owned.size === 0) return [];
  const all = collectVisibleCopyHits(resolveSiteOutputDir(projectDir).abs);
  const shared = new Set<string>();
  for (const hit of all) if (!owned.has(hit.file)) shared.add(`${hit.patternId}\0${hit.snippet}`);
  return all
    .filter((hit) => owned.has(hit.file) && !shared.has(`${hit.patternId}\0${hit.snippet}`))
    .map((hit) => ({ ...hit, file: `dist/${hit.file}` }));
}

/** Session text only. The prompt file's task stays as it was written. */
function writeSessionPrompt(projectDir: string, promptId: string, promptPath: string, priorRecovery: string): string {
  if (chatSiteBuildActive(projectDir)) return promptPath;
  const promptText = readOptional(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`));
  const ownedFiles = parseExpectedFiles(promptText);
  const surface = isSurfaceCloseReason(priorRecovery);
  const compFix = isCompCompareCloseReason(priorRecovery);
  if (!shouldScanVisibleCopy(promptText, ownedFiles) && !surface && !compFix) return promptPath;
  const hits = shouldScanVisibleCopy(promptText, ownedFiles)
    ? [...ownedVisitorHits(projectDir, promptText), ...ownedPageDistHits(projectDir, promptText, ownedFiles)]
    : [];
  const block = formatFixBeforeFinish(hits, priorRecovery);
  if (block === "") return promptPath;
  const base = readOptional(promptPath);
  const file = path.join(projectDir, ".hitchhiker", "tmp", `session-${promptId}.md`);
  mkdirSync(path.dirname(file), { recursive: true });
  const rest = base.trim() === "" ? block : `${base.replace(/\s+$/, "")}\n\n${block}`;
  const constitution = constitutionBlock(projectDir).replace(/\s+$/, "");
  const body = constitution === "" ? rest : `${constitution}\n\n${rest.replace(/^\s+/, "")}`;
  writeFileSync(file, body.endsWith("\n") ? body : `${body}\n`, "utf8");
  return file;
}

/**
 * Close failures rerun once. Visible copy keeps its rule: a dist-only or
 * full-site failure on a later prompt does not, because that spawn still has
 * to read the previous prompt's run record. An owned-source miss is in a file
 * this prompt can fix, so it still reruns. A site-wide copy pass reruns when
 * the count went up. A surface failure on any prompt that is not final QA or
 * launch reruns once too, including when the reason also lists visible copy.
 * QA and launch stay on the visible-copy rule.
 */
function canRerunCloseFailure(
  reason: string,
  startedOverPrevious: boolean,
  promptText: string,
  files: readonly string[],
): boolean {
  const visible = reason.startsWith("Visible copy failed.");
  const surface = isSurfaceCloseReason(reason);
  if (!visible && !surface) return false;
  if (isDesignDriftCloseReason(reason)) return true;
  const fullSite = promptRequiresFullVisibleCopy(promptText, files);
  if (!fullSite && surface) return true;
  if (!visible) return false;
  if (
    startedOverPrevious &&
    !reason.includes("Owned source:") &&
    !reason.includes("Increased counts:")
  ) {
    return false;
  }
  return true;
}

/** One recovery rerun hands the close reason back. A second failure halts. */
async function failOrRerunCloseFailure(
  projectDir: string,
  promptId: string,
  reason: string,
  lines: readonly string[],
  files: readonly string[],
  startedAt: string,
  outside?: OutsideAccess[],
  startedOverPrevious = false,
): Promise<"rerun" | "failed"> {
  const run = readRunFile(projectDir);
  const already = run?.promptId === promptId && run.recoveryRerun === true;
  const promptText = readOptional(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`));
  const chatRepair = chatSiteBuildActive(projectDir) && reason.startsWith("Chat check failed.");
  if (chatRepair && !already) {
    writeChatRepairPrompt(projectDir, promptId, reason.replace(/^Chat check failed\.\s*/, ""));
    await setStatus(projectDir, promptId, "queued");
    const current = readRunFile(projectDir) ?? run;
    const same = current?.promptId === promptId;
    writeRun(projectDir, {
      promptId,
      status: "interrupted",
      model: current?.model && current.model !== "" ? current.model : BUILD_MODEL,
      effort: current?.effort && current.effort !== "" ? current.effort : effortForPrompt(projectDir, promptId),
      startedAt: same && current !== null ? current.startedAt : startedAt,
      elapsedMs: same && current !== null ? elapsed(current) : 0,
      lastLines: [...lines],
      filesWritten: [...files],
      reason,
      pid: null,
      recovery: reason,
      recoveryRerun: true,
    });
    return "rerun";
  }
  if (chatSiteBuildActive(projectDir) || !canRerunCloseFailure(reason, startedOverPrevious, promptText, files) || already) {
    await settleItem(projectDir, promptId, "failed", reason, lines, files, startedAt, outside);
    if (chatSiteBuildActive(projectDir)) noteChatBuildStopped(projectDir, reason);
    return "failed";
  }
  await setStatus(projectDir, promptId, "queued");
  const current = readRunFile(projectDir) ?? run;
  const same = current?.promptId === promptId;
  const record: RunFile = {
    promptId,
    status: "interrupted",
    model: current?.model && current.model !== "" ? current.model : BUILD_MODEL,
    effort: current?.effort && current.effort !== "" ? current.effort : BUILD_EFFORT,
    startedAt: same && current !== null ? current.startedAt : startedAt,
    elapsedMs: same && current !== null ? elapsed(current) : 0,
    lastLines: [...lines],
    filesWritten: [...files],
    reason,
    pid: null,
    recovery: reason,
    recoveryRerun: true,
  };
  if (same && current?.copyBaseline !== undefined) record.copyBaseline = current.copyBaseline;
  if (outside !== undefined) record.outsideAccess = outside;
  writeRun(projectDir, record);
  return "rerun";
}

function ownedSourcePaths(promptText: string, changed: readonly string[]): string[] {
  const found = new Set<string>(parseExpectedFiles(promptText));
  for (const rel of changed) {
    const norm = rel.replace(/\\/g, "/").replace(/^\.\//, "");
    if (norm.startsWith("src/")) found.add(norm);
  }
  return [...found];
}

function readOwnedSource(projectDir: string, rel: string): string | null {
  const abs = path.join(projectDir, rel);
  try {
    if (statSync(abs).size > 2_000_000) return null;
    return readFileSync(abs, "utf8");
  } catch {
    return null;
  }
}

function copyBaselinePath(projectDir: string): string {
  return path.join(projectDir, ".hitchhiker", "copy-baseline.json");
}

function writeCopyBaselineFile(
  projectDir: string,
  promptId: string,
  startedAt: string,
  baseline: VisibleCopyBaseline,
): void {
  const dir = path.join(projectDir, ".hitchhiker");
  mkdirSync(dir, { recursive: true });
  const body = { promptId, startedAt, distExisted: baseline.distExisted, counts: baseline.counts };
  writeFileSync(copyBaselinePath(projectDir), `${JSON.stringify(body)}\n`, "utf8");
}

function readCopyBaselineFile(projectDir: string, promptId: string): VisibleCopyBaseline | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(copyBaselinePath(projectDir), "utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    if ((parsed as { promptId?: unknown }).promptId !== promptId) return null;
    return parseVisibleCopyBaseline(parsed) ?? null;
  } catch {
    return null;
  }
}

/** The run file wins once this prompt owns it. Until then the side file is the baseline taken at spawn. */
function baselineForPrompt(projectDir: string, promptId: string): VisibleCopyBaseline | null {
  const run = readRunFile(projectDir);
  if (run?.promptId === promptId && run.copyBaseline !== undefined) return run.copyBaseline;
  return readCopyBaselineFile(projectDir, promptId);
}

function recordVisibleCopyBaseline(projectDir: string, promptId: string, startedAt: string): void {
  const previous = readRunFile(projectDir);
  // The recovery rerun is still this prompt. Keep the baseline from before the first attempt.
  if (
    previous !== null &&
    previous.promptId === promptId &&
    previous.recoveryRerun &&
    previous.copyBaseline !== undefined
  ) {
    return;
  }
  const dist = resolveSiteOutputDir(projectDir).abs;
  let distExisted = false;
  try {
    distExisted = statSync(dist).isDirectory();
  } catch {
    distExisted = false;
  }
  const counts = distExisted ? countVisibleCopy(dist) : [];
  const baseline: VisibleCopyBaseline = { distExisted, counts };
  writeCopyBaselineFile(projectDir, promptId, startedAt, baseline);
  // The previous prompt still owns the run file. Leave its reason and outsideAccess
  // in place until this prompt's own record is written.
  if (previous !== null && previous.promptId !== promptId) return;
  const base: RunFile = previous ?? {
    promptId,
    status: "running",
    model: BUILD_MODEL,
    effort: BUILD_EFFORT,
    startedAt,
    elapsedMs: 0,
    lastLines: [],
    filesWritten: [],
    reason: "",
    pid: null,
    recovery: "",
    recoveryRerun: false,
  };
  writeRun(projectDir, { ...base, status: "running", pid: null, startedAt, copyBaseline: baseline });
}

async function refreshUnpassedPrompts(projectDir: string, onlyId?: string): Promise<void> {
  if (chatSiteBuildActive(projectDir)) return;
  const queue = await loadBuildQueue(projectDir);
  if (queue === null) return;
  for (const item of queue.items) {
    if (onlyId !== undefined && item.id !== onlyId) continue;
    if (item.status === "passed") continue;
    if (!PROMPT_ID.test(item.id)) continue;
    applyPromptRefresh(projectDir, item.id);
  }
}

function applyPromptRefresh(projectDir: string, promptId: string): void {
  const file = path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`);
  const original = readOptional(file);
  if (original === "") return;
  if (!/^## Rules[ \t]*\r?$/m.test(original)) return;
  const result = refreshEnginePromptText(original);
  if (!result.ok) {
    logPromptRefresh(projectDir, `${promptId}.md left unchanged: ${result.reason}`);
    return;
  }
  if (!result.changed) return;
  const prevDir = path.join(projectDir, ".hitchhiker", "prompts", ".prev");
  mkdirSync(prevDir, { recursive: true });
  writeFileSync(path.join(prevDir, `${promptId}.md`), original, "utf8");
  writeFileSync(file, result.text, "utf8");
  logPromptRefresh(projectDir, `Refreshed ${promptId}.md engine-owned blocks.`);
}

function promptRefreshLogPath(projectDir: string): string {
  return path.join(projectDir, ".hitchhiker", "prompt-refresh.log");
}

function logPromptRefresh(projectDir: string, line: string): void {
  try {
    const file = promptRefreshLogPath(projectDir);
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${line}\n`, "utf8");
  } catch {
    // A refresh log must not stop the build.
  }
}

function replayPromptRefreshLog(projectDir: string, promptId: string): void {
  const text = readOptional(promptRefreshLogPath(projectDir));
  const lines = text.split(/\r?\n/).filter((line) => line.startsWith(`Refreshed ${promptId}.md`) || line.startsWith(`${promptId}.md left unchanged`));
  const last = lines[lines.length - 1];
  if (last === undefined || last === "") return;
  appendBuildLog(projectDir, promptId, `${last}\n`);
}

function readOptional(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/**
 * Same sentence as MEDIA_DISK_SPACE_FALLBACK in packages/assets/src/media-budget.ts.
 * A prompt log that already contains the measured sentence keeps that sentence.
 */
const MEDIA_DISK_SPACE_FALLBACK =
  "Not enough free disk space to write media variants: unknown free on the output volume, need 2 GB. Free space and retry.";

const MEDIA_DISK_SPACE_LINE =
  /Not enough free disk space to write media variants: .+? free on .+?, need .+?\. Free space and retry\./;

function mediaDiskSpaceReasonFromLog(text: string, errorCode: string | null = null): string | null {
  const hit =
    errorCode === "ENOSPC" ||
    /ENOSPC|No space left on device/i.test(text) ||
    MEDIA_DISK_SPACE_LINE.test(text);
  if (!hit) return null;
  const found = text.match(MEDIA_DISK_SPACE_LINE);
  if (found?.[0] !== undefined) return found[0].replace(/\s+/g, " ").trim();
  return MEDIA_DISK_SPACE_FALLBACK;
}

function failureReason(projectDir: string, result: BuildSpawnResult, stream = ""): string {
  const classified = classifyGrokFailure({
    stdout: result.stdout,
    stderr: result.stderr,
    stream,
    code: result.code,
  });
  if (classified.kind === "billing") return BILLING_TOP_UP;
  const blob = `${result.stderr}\n${result.stdout}\n${stream}`;
  const disk = mediaDiskSpaceReasonFromLog(blob, result.errorCode);
  if (disk !== null) {
    pruneProjectTmpDir(projectDir);
    return disk;
  }
  if (result.errorCode === "WATCH" || result.errorCode === "ENDED") {
    return "The build process ended without reporting.";
  }
  if (result.errorCode === "SETTLE") {
    const text = presentReason(result.stderr);
    return text === "" ? "The build did not finish." : text;
  }
  if (result.errorCode === "ENOENT" || /grok is not on PATH/i.test(blob)) {
    return "grok is not on PATH. Run hh doctor.";
  }
  if (
    classified.kind === "rate-limit" ||
    /usage limit|rate limit|too many requests|\b429\b|quota exceeded/i.test(blob)
  ) {
    return "The model hit a usage limit.";
  }
  if (/unauthorized|\b401\b|not logged in|authentication failed|sign in to grok/i.test(blob)) {
    return "The model needs a sign-in.";
  }
  const fallback =
    result.code === null ? "The build stopped before it finished." : `The build exited with code ${result.code}.`;
  return sanitizeFailureReason(blob, fallback);
}

async function pauseQueuedPrompts(projectDir: string): Promise<void> {
  const queue = await loadBuildQueue(projectDir);
  if (queue === null) return;
  let changed = false;
  for (const item of queue.items) {
    if (item.status !== "queued" || !PROMPT_ID.test(item.id)) continue;
    item.status = "paused";
    changed = true;
  }
  if (changed) await saveBuildQueue(projectDir, queue);
}

async function unpausePrompts(projectDir: string): Promise<void> {
  const queue = await loadBuildQueue(projectDir);
  if (queue === null) return;
  let changed = false;
  for (const item of queue.items) {
    if (item.status !== "paused" || !PROMPT_ID.test(item.id)) continue;
    item.status = "queued";
    changed = true;
  }
  if (changed) await saveBuildQueue(projectDir, queue);
}

function stampBilling(projectDir: string): void {
  const run = readRunFile(projectDir);
  if (run === null) return;
  writeRun(projectDir, {
    ...run,
    status: "failed",
    reason: BILLING_TOP_UP,
    paused: true,
    escalation: BILLING_TOP_UP,
    pid: null,
  });
}

function clearBillingPause(projectDir: string): void {
  const run = readRunFile(projectDir);
  if (run === null) return;
  writeRun(projectDir, { ...run, paused: false, escalation: "" });
}

function runPath(projectDir: string): string {
  return path.join(projectDir, ".hitchhiker", "build-run.json");
}

function readOutside(value: unknown): OutsideAccess[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const hits: OutsideAccess[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const row = item as { tool?: unknown; path?: unknown };
    if (typeof row.tool !== "string" || typeof row.path !== "string") continue;
    const tool = row.tool.trim().slice(0, 80);
    const filePath = row.path.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 240);
    if (tool === "" || filePath === "") continue;
    hits.push({ tool, path: filePath });
    if (hits.length >= 10) break;
  }
  return hits.length > 0 ? hits : undefined;
}

function readRunFile(projectDir: string): RunFile | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(runPath(projectDir), "utf8"));
    if (!isRun(parsed)) return null;
    const record = parsed as RunFile & { recovery?: unknown; recoveryRerun?: unknown; outsideAccess?: unknown };
    const outsideAccess = readOutside(record.outsideAccess);
    const loaded: RunFile = {
      ...record,
      recovery: typeof record.recovery === "string" ? record.recovery : "",
      recoveryRerun: record.recoveryRerun === true,
      paused: record.paused === true,
      escalation: typeof record.escalation === "string" ? record.escalation : "",
    };
    delete loaded.outsideAccess;
    if (outsideAccess !== undefined) loaded.outsideAccess = outsideAccess;
    loaded.turns = readCount(record.turns);
    loaded.turnCap = readCount(record.turnCap);
    loaded.stopReason = readPlain(record.stopReason);
    loaded.sessionId = readSession(record.sessionId);
    loaded.autoRetried = record.autoRetried === true;
    loaded.resumeNext = record.resumeNext === true;
    loaded.turnLimited = record.turnLimited === true;
    const copyBaseline = parseVisibleCopyBaseline(record.copyBaseline);
    delete loaded.copyBaseline;
    if (copyBaseline !== undefined) loaded.copyBaseline = copyBaseline;
    return loaded;
  } catch {
    return null;
  }
}

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function readCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function readSession(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return SESSION_ID.test(trimmed) ? trimmed : "";
}

function readPlain(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

function keptCount(run: RunFile, previous: RunFile | null, same: boolean, key: "turns" | "turnCap"): number | null {
  if (Object.hasOwn(run, key)) return readCount(run[key]);
  if (!same || previous === null) return null;
  return readCount(previous[key]);
}

function keptPlain(run: RunFile, previous: RunFile | null, same: boolean, key: "stopReason"): string {
  if (Object.hasOwn(run, key)) return readPlain(run[key]);
  if (!same || previous === null) return "";
  return readPlain(previous[key]);
}

function keptSession(run: RunFile, previous: RunFile | null, same: boolean): string {
  if (Object.hasOwn(run, "sessionId")) return readSession(run.sessionId);
  if (!same || previous === null) return "";
  return readSession(previous.sessionId);
}

function keptFlag(
  run: RunFile,
  previous: RunFile | null,
  same: boolean,
  key: "autoRetried" | "resumeNext" | "turnLimited",
): boolean {
  if (Object.hasOwn(run, key)) return run[key] === true;
  if (!same || previous === null) return false;
  return previous[key] === true;
}

function keptBaseline(
  projectDir: string,
  run: RunFile,
  previous: RunFile | null,
  same: boolean,
): VisibleCopyBaseline | undefined {
  if (Object.hasOwn(run, "copyBaseline")) return run.copyBaseline;
  if (same && previous !== null && previous.copyBaseline !== undefined) return previous.copyBaseline;
  return readCopyBaselineFile(projectDir, run.promptId) ?? undefined;
}

function writeRun(projectDir: string, run: RunFile): void {
  const previous = readRunFile(projectDir);
  const files = new Set(mergeFiles(previous?.filesWritten ?? [], run.filesWritten));
  const same = previous?.promptId === run.promptId;
  const recovery = run.recovery !== "" ? run.recovery : (previous?.recovery ?? "");
  const recoveryRerun = run.recoveryRerun || (same && previous?.recoveryRerun === true);
  const explicitOutside = Object.hasOwn(run, "outsideAccess");
  const outsideAccess = explicitOutside ? run.outsideAccess : same ? previous?.outsideAccess : undefined;
  const next: RunFile = {
    ...run,
    filesWritten: [...files].sort().slice(0, FILE_CAP),
    lastLines: visibleLines(run.lastLines),
    reason: presentReason(run.reason),
    recovery,
    recoveryRerun,
    paused: run.paused === true,
    escalation: typeof run.escalation === "string" ? run.escalation : "",
  };
  delete next.outsideAccess;
  if (outsideAccess !== undefined && outsideAccess.length > 0) next.outsideAccess = outsideAccess;
  const turns = keptCount(run, previous, same, "turns");
  const turnCap = keptCount(run, previous, same, "turnCap");
  const stopReason = keptPlain(run, previous, same, "stopReason");
  const sessionId = keptSession(run, previous, same);
  const autoRetried = keptFlag(run, previous, same, "autoRetried");
  const resumeNext = keptFlag(run, previous, same, "resumeNext");
  const turnLimited = keptFlag(run, previous, same, "turnLimited");
  const copyBaseline = keptBaseline(projectDir, run, previous, same);
  delete next.turns;
  delete next.turnCap;
  delete next.stopReason;
  delete next.sessionId;
  delete next.autoRetried;
  delete next.resumeNext;
  delete next.turnLimited;
  if (
    turns !== null ||
    turnCap !== null ||
    stopReason !== "" ||
    sessionId !== "" ||
    autoRetried ||
    resumeNext ||
    turnLimited
  ) {
    next.turns = turns;
    next.turnCap = turnCap;
    next.stopReason = stopReason;
    next.sessionId = sessionId;
    next.autoRetried = autoRetried;
    next.resumeNext = resumeNext;
    next.turnLimited = turnLimited;
  }
  delete next.copyBaseline;
  if (copyBaseline !== undefined) next.copyBaseline = copyBaseline;
  const dir = path.join(projectDir, ".hitchhiker");
  mkdirSync(dir, { recursive: true });
  writeFileSync(runPath(projectDir), `${JSON.stringify(next)}\n`, "utf8");
}

function isRun(value: unknown): value is RunFile {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const status = record.status;
  const known =
    status === "queued" ||
    status === "running" ||
    status === "passed" ||
    status === "failed" ||
    status === "interrupted";
  return (
    known &&
    typeof record.promptId === "string" &&
    typeof record.model === "string" &&
    typeof record.effort === "string" &&
    typeof record.startedAt === "string" &&
    typeof record.elapsedMs === "number" &&
    Array.isArray(record.lastLines) &&
    Array.isArray(record.filesWritten) &&
    typeof record.reason === "string" &&
    (record.pid === null || typeof record.pid === "number")
  );
}

function elapsed(run: RunFile): number {
  const started = Date.parse(run.startedAt);
  if (!Number.isFinite(started)) return run.elapsedMs;
  return Math.max(0, Date.now() - started);
}

function pidAlive(pid: number | null): boolean {
  if (pid === null || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? (error as { code?: unknown }).code
        : "";
    return code === "EPERM";
  }
}

function pushLines(lines: string[], chunk: string): void {
  lines.push(...visibleLines(chunk.split(/\r?\n/)));
  if (lines.length > LINE_CAP) lines.splice(0, lines.length - LINE_CAP);
}

function isTransientTempFile(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/^\/+/, "");
  const first = normalized.split("/")[0] ?? "";
  if (SKIP_DIRS.has(first)) return true;
  return /(^|\/)\.grok-write-[^/]*$/i.test(normalized) || /(^|\/)\.playwright-mcp(\/|$)/i.test(normalized);
}

function isRawBase64Line(line: string): boolean {
  return /^[A-Za-z0-9+/=]{40,}$/.test(line.trim());
}

/** Cross-prompt file list. Transient Grok atomic-write temps never accumulate. */
function mergeFiles(previous: readonly string[], current: readonly string[]): string[] {
  const files = new Set<string>();
  for (const file of [...previous, ...current]) {
    if (isTransientTempFile(file)) continue;
    files.add(file);
  }
  return [...files];
}

function visibleLines(lines: readonly string[]): string[] {
  const next: string[] = [];
  for (const line of lines) {
    if (isRawJsonLine(line) || isRawBase64Line(line)) continue;
    const clean = publicText(line).replace(/[{}]/g, "").trim();
    if (clean === "" || isRawBase64Line(clean)) continue;
    next.push(clean.slice(0, LINE_CHARS));
  }
  return next.slice(-LINE_CAP);
}

function presentReason(reason: string): string {
  const plain = publicText(reason);
  if (plain === "" || !/[{}]/.test(plain)) return plain;
  // Owned-source snippets quote the attribute, including `{job}`. That is not model JSON.
  if (
    plain.startsWith("Visible copy failed.") ||
    plain.startsWith("Head check failed.") ||
    plain.startsWith("Placeholder contact failed.") ||
    plain.startsWith("Repeated sentence failed.")
  ) {
    return plain;
  }
  return sanitizeFailureReason(plain, "The build did not finish.");
}

function publicText(value: string): string {
  return value.replace(/!/g, ".").replace(/\u2014/g, ",").replace(/[\u0000-\u001f]/g, " ").trim();
}

function tailText(current: string, chunk: string): string {
  const next = `${current}${chunk}`;
  return next.length > 8_000 ? next.slice(next.length - 8_000) : next;
}

function snapshot(root: string): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (dir: string, prefix: string): void => {
    let entries: { name: string; directory: boolean; file: boolean }[];
    try {
      entries = readdirSync(dir, { withFileTypes: true }).map((entry) => ({
        name: String(entry.name),
        directory: entry.isDirectory(),
        file: entry.isFile(),
      }));
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const abs = path.join(dir, entry.name);
      if (entry.directory) {
        walk(abs, rel);
        continue;
      }
      if (!entry.file) continue;
      const relPath = rel.split("\\").join("/");
      if (isTransientTempFile(relPath)) continue;
      try {
        const stat = statSync(abs);
        found.set(relPath, `${stat.size}:${stat.mtimeMs}`);
      } catch {
        continue;
      }
    }
  };
  walk(root, "");
  return found;
}

function diffSnapshots(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  const files: string[] = [];
  for (const [file, signature] of after) {
    if (before.get(file) === signature) continue;
    if (isTransientTempFile(file)) continue;
    files.push(file);
    if (files.length >= FILE_CAP) break;
  }
  files.sort();
  return files;
}
