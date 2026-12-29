/**
 * One shared path for Build, Rebuild, Start build, and hh build --resume.
 * Export, opening the desk, and approving an edit never start a build.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { packagedModule } from "../packaged-dir.ts";
import { launchProcess } from "../process-launch.ts";
import { loadQueue, saveQueue } from "../queue-file.ts";
import { exportBlueprintSpec, installBlueprintBuildQueue } from "../spec/blueprint-export.ts";
import {
  approvedRevisionDigest,
  CHROMIUM_INSTALL,
  chromiumInstalled,
  chromiumProbeInjected,
  compareEvidenceHolds,
  currentTaskHashes,
  exportFilesHold,
  invalidatedBuildTasks,
  isBlueprintProject,
  LAST_GOOD_OUTPUT_REL,
  missingBuildApprovals,
  outputDigest,
  queueIsPaused,
  readBuildRevision,
  recordExportedRevision,
  runCandidateQaHook,
  writeBuildRevision,
} from "../spec/build-revision.ts";
import { designReadyForBuild } from "../spec/design-stages.ts";
import { resolveSiteOutputDir, siteOutputReady } from "../spec/site-output.ts";
import { renderSiteBrief } from "./brief-loop.ts";
import {
  assertSiteBuildReady,
  compGateDepsFor,
  isLiveBuildRunner,
  launchSiteBuild,
  prepareSiteBuild,
} from "./site-build.ts";
import { runCompGate } from "../spec/comp-gate.ts";

export type ApprovedBuildSource = "blueprint-build" | "start-build" | "rebuild" | "resume";

const starting = new Map<string, Promise<void>>();
const generations = new Map<string, number>();

export function startApprovedBuild(
  projectDir: string,
  options: { source?: ApprovedBuildSource } = {},
): Promise<void> {
  const key = path.resolve(projectDir);
  const existing = starting.get(key);
  if (existing) return existing;
  const job = runApprovedBuild(projectDir, options.source ?? "start-build");
  starting.set(key, job);
  void job.finally(() => {
    if (starting.get(key) === job) starting.delete(key);
  }).catch(() => undefined);
  return job;
}

export function activeBuildGeneration(projectDir: string): number {
  return generations.get(path.resolve(projectDir)) ?? readBuildRevision(projectDir).generation;
}

async function runApprovedBuild(projectDir: string, _source: ApprovedBuildSource): Promise<void> {
  const brief = readBriefMarkdown(projectDir);
  const missing = missingBuildApprovals(projectDir, brief);
  if (missing.length > 0) throw new Error(missing[0] ?? "Approve the remaining design steps before the build.");
  const gate = designReadyForBuild(projectDir, brief);
  if (!gate.ok) throw new Error(gate.reason);
  assertSiteBuildReady(projectDir);
  if (needsChromium(projectDir) && !chromiumInstalled(projectDir)) {
    throw new Error(`Playwright Chromium is missing. Install it with ${CHROMIUM_INSTALL}.`);
  }
  if (await queueIsPaused(projectDir)) return;

  if (isBlueprintProject(projectDir)) {
    try {
      exportBlueprintSpec(projectDir);
      installBlueprintBuildQueue(projectDir);
      recordExportedRevision(projectDir);
    } catch (error: unknown) {
      const message = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : "The blueprint export failed.";
      throw new Error(message);
    }
    if (!exportFilesHold(projectDir)) {
      throw new Error("The blueprint export is incomplete. The build did not start.");
    }
  }

  await prepareSiteBuild(projectDir, brief);
  if (isBlueprintProject(projectDir)) {
    const installed = installBlueprintBuildQueue(projectDir);
    if (installed.length === 0) {
      throw new Error("The blueprint handoff could not be written. The build did not start.");
    }
  }

  const digest = approvedRevisionDigest(projectDir);
  const record = readBuildRevision(projectDir);
  const invalidated = isBlueprintProject(projectDir) ? invalidatedBuildTasks(projectDir) : [];
  const unchanged =
    isBlueprintProject(projectDir) &&
    record.built !== "" &&
    record.built === digest &&
    siteOutputReady(projectDir) &&
    invalidated.length === 0;
  if (unchanged) return;

  const running = await loadQueue(projectDir);
  if (running?.items.some((item) => item.status === "running")) return;

  if (siteOutputReady(projectDir)) snapshotLastGood(projectDir);
  const generation = record.generation + 1;
  generations.set(path.resolve(projectDir), generation);
  const hashes = currentTaskHashes(projectDir);
  writeBuildRevision(projectDir, {
    ...record,
    exported: isBlueprintProject(projectDir) ? digest : record.exported,
    queued: digest,
    generation,
    taskHashes: hashes,
    verified: record.built === digest ? record.verified : "",
  });

  if (isBlueprintProject(projectDir) && record.built !== "") {
    const rebuildIds =
      !siteOutputReady(projectDir) && invalidated.length === 0 ? Object.keys(hashes).sort() : invalidated;
    await requeueInvalidated(projectDir, rebuildIds);
  }

  launchSiteBuild(projectDir);
}

function needsChromium(projectDir: string): boolean {
  if (chromiumProbeInjected(projectDir)) return true;
  return isLiveBuildRunner(projectDir);
}

async function requeueInvalidated(projectDir: string, ids: readonly string[]): Promise<void> {
  const queue = await loadQueue(projectDir);
  if (queue === null) return;
  const wanted = new Set(ids);
  const items = queue.items.map((item) => {
    if (!wanted.has(item.id)) return item;
    if (item.status === "running") return item;
    if (item.status === "failed") return item;
    return { ...item, status: "queued" as const };
  });
  await saveQueue(projectDir, queue.pause === undefined ? { items } : { items, pause: queue.pause });
}

export async function finalizeApprovedBuild(projectDir: string, startedGeneration?: number): Promise<void> {
  const key = path.resolve(projectDir);
  const generation = startedGeneration ?? generations.get(key) ?? readBuildRevision(projectDir).generation;
  const record = readBuildRevision(projectDir);
  if (record.generation !== 0 && generation !== record.generation) {
    restoreLastGood(projectDir);
    return;
  }
  const queue = await loadQueue(projectDir);
  if (queue?.pause !== undefined) return;
  if (queue?.items.some((item) => item.status === "failed" || item.status === "queued" || item.status === "running")) {
    return;
  }
  if (!isBlueprintProject(projectDir) && record.queued === "" && record.exported === "") return;

  await ensureOutputEntry(projectDir);
  if (!siteOutputReady(projectDir)) return;

  const candidate = path.join(projectDir, ".hitchhiker", "qa", "candidate-output");
  rmSync(candidate, { recursive: true, force: true });
  mkdirSync(candidate, { recursive: true });
  const resolved = resolveSiteOutputDir(projectDir);
  cpSync(resolved.abs, candidate, { recursive: true });

  try {
    runCandidateQaHook(projectDir);
    await assertCandidateHttpOk(projectDir, candidate);
  } catch (error: unknown) {
    restoreLastGood(projectDir);
    const message = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : "Candidate QA failed.";
    throw new Error(message);
  }

  const digest = approvedRevisionDigest(projectDir);
  const hashes = currentTaskHashes(projectDir);
  let builtDigest = outputDigest(projectDir);
  if (isBlueprintProject(projectDir) && !compareEvidenceHolds(projectDir, digest, builtDigest)) {
    await recheckStaleBlueprintCompares(projectDir, digest, builtDigest);
    const queueAfter = await loadQueue(projectDir);
    if (queueAfter?.pause !== undefined) return;
    builtDigest = outputDigest(projectDir);
  }
  const evidenced = !isBlueprintProject(projectDir) || compareEvidenceHolds(projectDir, digest, builtDigest);
  writeBuildRevision(projectDir, {
    ...readBuildRevision(projectDir),
    built: digest,
    verified: evidenced ? digest : "",
    queued: digest,
    outputDigest: builtDigest,
    outputDir: resolved.rel,
    builtTaskHashes: hashes,
    taskHashes: hashes,
  });
  if (evidenced) await writeVerifiedPreviewZip(projectDir, resolved.rel);
  snapshotLastGood(projectDir);
}

async function recheckStaleBlueprintCompares(projectDir: string, revision: string, digest: string): Promise<void> {
  const dir = path.join(projectDir, ".hitchhiker", "qa");
  if (!existsSync(dir)) return;
  const deps = compGateDepsFor(projectDir);
  for (const name of readdirSync(dir).filter((entry) => /^blueprint-compare-.+\.json$/.test(entry))) {
    let report: {
      promptId?: string;
      revision?: string;
      outputDigest?: string;
      checks?: Array<{ outputDigest?: string }>;
    };
    try {
      report = JSON.parse(readFileSync(path.join(dir, name), "utf8")) as typeof report;
    } catch {
      continue;
    }
    if (report.revision !== revision) continue;
    const stale =
      report.outputDigest !== digest ||
      (report.checks ?? []).some((check) => check.outputDigest !== undefined && check.outputDigest !== digest);
    if (!stale) continue;
    const promptId = typeof report.promptId === "string" && report.promptId !== ""
      ? report.promptId
      : name.replace(/^blueprint-compare-/, "").replace(/\.json$/, "");
    await runCompGate(projectDir, promptId, null, {
      log: () => undefined,
      ...deps,
    });
    const queue = await loadQueue(projectDir);
    if (queue?.pause !== undefined) return;
  }
}

async function ensureOutputEntry(projectDir: string): Promise<void> {
  if (siteOutputReady(projectDir)) return;
  const pkg = path.join(projectDir, "package.json");
  if (!existsSync(pkg)) return;
  try {
    const raw = JSON.parse(readFileSync(pkg, "utf8")) as { scripts?: { build?: unknown } };
    if (typeof raw.scripts?.build !== "string" || raw.scripts.build.trim() === "") return;
  } catch {
    return;
  }
  await runProjectBuild(projectDir);
}

function runProjectBuild(projectDir: string): Promise<void> {
  return new Promise((resolve) => {
    const child = launchProcess(process.platform === "win32" ? "pnpm.cmd" : "pnpm", ["run", "build"], {
      cwd: projectDir,
      env: process.env,
      stdio: "ignore",
    });
    child.on("exit", () => resolve());
    child.on("error", () => resolve());
  });
}

function snapshotLastGood(projectDir: string): void {
  if (!siteOutputReady(projectDir)) return;
  const resolved = resolveSiteOutputDir(projectDir);
  const dest = path.join(projectDir, LAST_GOOD_OUTPUT_REL);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(resolved.abs, dest, { recursive: true });
  writeFileSync(path.join(projectDir, ".hitchhiker", "last-good-output-dir.txt"), `${resolved.rel}\n`, "utf8");
}

function restoreLastGood(projectDir: string): void {
  const src = path.join(projectDir, LAST_GOOD_OUTPUT_REL);
  if (!existsSync(src)) return;
  let rel = "dist";
  try {
    rel = readFileSync(path.join(projectDir, ".hitchhiker", "last-good-output-dir.txt"), "utf8").trim() || rel;
  } catch {
    rel = resolveSiteOutputDir(projectDir).rel;
  }
  const dest = path.join(projectDir, rel);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  cpSync(src, dest, { recursive: true });
}

async function assertCandidateHttpOk(projectDir: string, candidateDir: string): Promise<void> {
  const index = path.join(candidateDir, "index.html");
  try {
    if (!statSync(index).isFile()) throw new Error("The candidate build has no front page.");
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes("front page")) throw error;
    throw new Error("The candidate build has no front page.");
  }
  const server = createServer((req, res) => {
    const url = req.url ?? "/";
    const rel = url === "/" ? "index.html" : url.replace(/^\//, "");
    const file = sitePreviewFileFrom(candidateDir, rel);
    if (file === null) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": file.type });
    res.end(file.body);
  });
  const port = await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`, { headers: { connection: "close" } });
    await response.arrayBuffer();
    if (response.status !== 200) throw new Error("The candidate preview did not return HTTP 200.");
  } finally {
    server.closeAllConnections();
    await close(server);
  }
  void projectDir;
}

function sitePreviewFileFrom(root: string, rel: string): { type: string; body: Buffer } | null {
  const safe = rel.replace(/^\/+/, "") || "index.html";
  if (safe.includes("..") || safe.includes("\\") || safe.includes("\0")) return null;
  const abs = path.resolve(root, safe);
  const relative = path.relative(path.resolve(root), abs);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  try {
    if (!statSync(abs).isFile()) return null;
  } catch {
    return null;
  }
  return { type: "text/html; charset=utf-8", body: readFileSync(abs) };
}

function listen(server: ReturnType<typeof createServer>): Promise<number> {
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address !== null && typeof address === "object") resolve(address.port);
      else reject(new Error("The candidate preview did not bind."));
    });
    server.on("error", reject);
  });
}

function close(server: ReturnType<typeof createServer>): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

async function writeVerifiedPreviewZip(projectDir: string, outputDir: string): Promise<void> {
  const deploy = (await import(pathToFileURL(packagedModule("deploy", "src/preview.ts")).href)) as {
    writePreviewZip: (req: { projectDir: string; outputDir: string }) => Promise<string>;
  };
  await deploy.writePreviewZip({ projectDir, outputDir });
}

function readBriefMarkdown(projectDir: string): string {
  try {
    return readFileSync(path.join(projectDir, ".hitchhiker", "SITE-BRIEF.md"), "utf8");
  } catch {
    // Fall through to the pending draft.
  }
  try {
    const pending = JSON.parse(readFileSync(path.join(projectDir, ".hitchhiker", "brief-pending.json"), "utf8")) as {
      draft?: unknown;
    };
    if (pending.draft !== null && typeof pending.draft === "object") {
      return renderSiteBrief(pending.draft as never);
    }
  } catch {
    // Empty brief fails the design gate with a clear reason.
  }
  return "";
}

export function siteBuildIsRunning(projectDir: string): boolean {
  return starting.has(path.resolve(projectDir));
}

/** After a visual prompt, run the project build or confirm the output entry exists. */
export async function ensureBuiltOutput(projectDir: string, promptId: string): Promise<void> {
  const text = existsSync(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`))
    ? readFileSync(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`), "utf8")
    : "";
  const visual = /Requirements:/.test(text) || /Scene blueprint:/.test(text) || /Route:/.test(text);
  if (!visual) return;
  await ensureOutputEntry(projectDir);
}
