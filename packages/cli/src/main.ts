#!/usr/bin/env -S node --experimental-strip-types
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadState, packagedModule, readBuildRevision, saveState, type GuideState } from "@hitchhiker/engine";
import { isPortableResume, runResumeFile, runSave } from "./commands/project-file.ts";
import { runAssetsCommand } from "./commands/assets.ts";
import { runImagineCommand } from "./commands/imagine.ts";
import { runElevateCommand } from "./commands/elevate.ts";
import { runToolsCommand } from "./commands/tools.ts";
import { closeActiveApp, runApp, type RunAppOptions } from "./commands/app.ts";
import {
  isImplementedCommand,
  renderCommandTable,
  renderCommandUsage,
  type ImplementedCommand,
} from "./commands-table.ts";
import {
  doctor,
  formatDoctor,
  type CommandRunner,
  type DoctorOptions,
  type GateBrowserSnapshot,
} from "./doctor.ts";
import { runImprove } from "./improve/run.ts";
import { runSupervise } from "./improve/supervisor.ts";
import { runInstall } from "./install.ts";
import { runBriefCommand } from "./commands/brief.ts";
import { runBuildCommand, runContextCommand, runDoctorContext, runNextCommand } from "./commands/context.ts";
import { runSoLongCommand, type SoLongDeps } from "./commands/so-long.ts";

const HELP = "hh doctor [--project <dir>]";
const VERSION_USAGE = "Usage: hh --version";

const USAGE =
  "Usage: hh progress --project <dir> | hh pause --project <dir> --message <text> | hh resume --project <dir>";

export type ParsedArgs =
  | { ok: true; projectDir?: string; yes?: boolean }
  | { ok: false };

export interface ParsedCli {
  cmd: "progress" | "pause" | "resume";
  project: string;
  message?: string;
}

/**
 * `hh doctor`, with an optional `--project <dir>` and an optional `--yes`.
 * `--yes` is the only permission to install missing gate browsers.
 * `--help` stays a usage line and does not install anything.
 */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  if (argv.length === 0 || argv[0] !== "doctor") return { ok: false };
  let projectDir: string | undefined;
  let yes = false;
  let sawProject = false;
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--yes") {
      if (yes) return { ok: false };
      yes = true;
      continue;
    }
    if (arg === "--project") {
      if (sawProject) return { ok: false };
      const dir = argv[index + 1];
      if (dir === undefined || dir.length === 0 || dir.startsWith("-")) return { ok: false };
      sawProject = true;
      projectDir = dir;
      index += 1;
      continue;
    }
    return { ok: false };
  }
  const parsed: { ok: true; projectDir?: string; yes?: boolean } = { ok: true };
  if (projectDir !== undefined) parsed.projectDir = projectDir;
  if (yes) parsed.yes = true;
  return parsed;
}

/**
 * `hh progress`, `hh pause`, and `hh resume`. No parser library.
 * A missing project throws a usage string that names `--project`.
 * Pause rejects an empty message, a newline, or a body that would become a STATE.md heading.
 */
export function parseCli(argv: string[]): ParsedCli {
  const cmd = argv[0];
  if (cmd !== "progress" && cmd !== "pause" && cmd !== "resume") {
    throw new Error(`Unknown command. ${USAGE}`);
  }
  let project: string | undefined;
  let message: string | undefined;
  let sawMessage = false;
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--project") {
      const value = argv[index + 1];
      if (value === undefined || value.length === 0 || value.startsWith("-")) {
        throw new Error(`Missing --project. ${USAGE}`);
      }
      project = value;
      index += 1;
      continue;
    }
    if (arg === "--message") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`Pause message is empty. ${USAGE}`);
      }
      message = value;
      sawMessage = true;
      index += 1;
      continue;
    }
    throw new Error(`Unexpected argument. ${USAGE}`);
  }
  if (project === undefined) {
    throw new Error(`Missing --project. ${USAGE}`);
  }
  if (cmd === "pause") {
    if (!sawMessage || message === undefined) {
      throw new Error(`Pause message is empty. ${USAGE}`);
    }
    assertSafeMessage(message);
    return { cmd, project, message };
  }
  if (sawMessage) {
    throw new Error(`Unexpected argument. ${USAGE}`);
  }
  return { cmd, project };
}

function assertSafeMessage(message: string): void {
  // saveState writes the body on its own line. A newline, or a body that is itself
  // a "## " heading, would add a STATE.md heading.
  if (
    message.includes("\n") ||
    message.includes("\r") ||
    message.includes("\u2028") ||
    message.includes("\u2029")
  ) {
    throw new Error("Pause message cannot contain a newline.");
  }
  if (message.trim().length === 0) {
    throw new Error(`Pause message is empty. ${USAGE}`);
  }
  if (message.startsWith("## ")) {
    throw new Error("Pause message cannot be a STATE.md heading.");
  }
}

function formatProgress(state: GuideState): string {
  return [
    `phase: ${state.phase}`,
    `slice: ${state.slice}`,
    `prompt: ${state.promptId}`,
    `next: ${state.nextAction}`,
    "",
  ].join("\n");
}

async function runStateCommand(argv: readonly string[]): Promise<{ exitCode: number; stdout: string }> {
  try {
    const parsed = parseCli([...argv]);
    const state = loadState(parsed.project);
    if (state === null) {
      return { exitCode: 1, stdout: "No project state yet.\n" };
    }
    if (parsed.cmd === "progress") {
      return { exitCode: 0, stdout: formatProgress(state) };
    }
    if (parsed.cmd === "resume") {
      return { exitCode: 0, stdout: `resume: ${state.promptId}\n` };
    }
    const message = parsed.message;
    if (message === undefined) {
      throw new Error(`Pause message is empty. ${USAGE}`);
    }
    assertSafeMessage(message);
    await saveState(parsed.project, {
      phase: state.phase,
      slice: state.slice,
      promptId: state.promptId,
      lastGoodCommit: state.lastGoodCommit,
      blockers: [...state.blockers],
      nextAction: message,
      updatedAt: new Date().toISOString(),
    });
    return { exitCode: 0, stdout: "Next action saved.\n" };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Command failed.";
    return { exitCode: 1, stdout: `${message}\n` };
  }
}

const ELEVATE_NEEDS_YES = "Elevate does not run without --yes.";

export interface QaReportInput {
  phone: { status: "PASS" | "BLOCKER"; reasons: string[] };
  a11y: { status: "PASS" | "BLOCKER"; notes: string[] };
  weight: { status: "PASS" | "BLOCKER"; reasons: string[] };
  juryStatus: "PASS" | "FAIL";
  juryTotal: number;
}

export interface RunQaDeps {
  cwd?: string;
  report?: (project: string) => QaReportInput | Promise<QaReportInput>;
  render?: (input: QaReportInput) => string | Promise<string>;
  beforeWeJump?: (project: string) => { questions: string[] } | Promise<{ questions: string[] }>;
  planned?: (project: string) => readonly string[] | Promise<readonly string[]>;
  apply?: (project: string) => void | Promise<void>;
}

/**
 * `hh mostly-harmless` and `hh elevate`.
 * `--yes` is false unless that flag is present. mostly-harmless rejects it.
 * Unknown flags throw. A missing project throws a message that names `--project`.
 */
export function parseQaArgs(argv: string[]): { cmd: "mostly-harmless" | "elevate"; project: string; yes: boolean } {
  const cmd = argv[0];
  if (cmd !== "mostly-harmless" && cmd !== "elevate") {
    throw new Error("Unknown command.");
  }
  let project: string | undefined;
  let yes = false;
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--project") {
      if (project !== undefined) throw new Error("Unexpected argument.");
      const value = argv[index + 1];
      if (value === undefined || value.length === 0 || value.startsWith("-")) {
        throw new Error("Missing --project.");
      }
      project = value;
      index += 1;
      continue;
    }
    if (arg === "--yes") {
      if (yes) throw new Error("Unexpected argument.");
      if (cmd === "mostly-harmless") throw new Error("--yes is rejected for mostly-harmless.");
      yes = true;
      continue;
    }
    throw new Error("Unexpected argument.");
  }
  if (project === undefined) throw new Error("Missing --project.");
  return { cmd, project, yes };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface SavedCheck {
  id: string;
  status: "PASS" | "FIX" | "BLOCKER";
  reason: string;
}

/** Same saved files the quality checks page reads. Missing only when neither applies. */
function loadSavedQaReport(project: string): QaReportInput | null {
  const checks = [...readLegacyChecks(project), ...readDesignChecks(project)];
  if (checks.length === 0) return null;
  const failed = checks.filter((item) => item.status !== "PASS");
  if (failed.length === 0) {
    const passed = ["Saved quality checks passed."];
    return {
      phone: { status: "PASS", reasons: passed },
      a11y: { status: "PASS", notes: passed },
      weight: { status: "PASS", reasons: passed },
      juryStatus: "PASS",
      juryTotal: 0,
    };
  }
  const reasons = failed.map((item) => item.reason);
  const a11y = failed.filter((item) => /a11y|accessib/i.test(item.id)).map((item) => item.reason);
  const weight = failed.filter((item) => /speed|weight|font/i.test(item.id)).map((item) => item.reason);
  return {
    phone: { status: "BLOCKER", reasons },
    a11y: a11y.length === 0 ? { status: "PASS", notes: ["No accessibility failure was saved."] } : { status: "BLOCKER", notes: a11y },
    weight: weight.length === 0 ? { status: "PASS", reasons: ["No weight failure was saved."] } : { status: "BLOCKER", reasons: weight },
    juryStatus: "FAIL",
    juryTotal: 0,
  };
}

function readLegacyChecks(project: string): SavedCheck[] {
  const file = path.join(project, ".hitchhiker", "qa", "GATES.json");
  const value = readJson(file);
  if (!isRecord(value) || !Array.isArray(value.results)) return [];
  const head = typeof value.head === "string" ? value.head.trim() : "";
  const current = currentHeads(project);
  if (head !== "" && current.size > 0 && !current.has(head)) return [];
  const checks: SavedCheck[] = [];
  for (const item of value.results) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.reason !== "string") continue;
    if (item.status !== "PASS" && item.status !== "FIX" && item.status !== "BLOCKER") continue;
    const reason = item.reason.replace(/\s+/g, " ").trim();
    if (reason === "") continue;
    checks.push({ id: item.id, status: item.status, reason });
  }
  return checks;
}

function readDesignChecks(project: string): SavedCheck[] {
  const value = readJson(path.join(project, ".hitchhiker", "qa", "SITE-DESIGN-GATES.json"));
  if (!isRecord(value) || !Array.isArray(value.checks)) return [];
  const checks: SavedCheck[] = [];
  for (const item of value.checks) {
    if (!isRecord(item) || typeof item.id !== "string") continue;
    const status = item.status === "pass" ? "PASS" : item.status === "pending" ? "FIX" : item.status === "fail" ? (item.level === "warn" ? "FIX" : "BLOCKER") : null;
    if (status === null) continue;
    const reason = typeof item.reason === "string" && item.reason.trim() !== "" ? item.reason.replace(/\s+/g, " ").trim() : status === "PASS" ? "This check passed." : "This check needs a look.";
    checks.push({ id: item.id, status, reason });
  }
  return checks;
}

function currentHeads(project: string): Set<string> {
  const heads = new Set<string>();
  const built = readBuildRevision(project).built.trim();
  if (built !== "") heads.add(built);
  try {
    const head = readFileSync(path.join(project, ".git", "HEAD"), "utf8").trim();
    if (/^[0-9a-f]{7,40}$/i.test(head)) heads.add(head);
    else {
      const ref = /^ref:\s*(.+)$/.exec(head)?.[1]?.trim() ?? "";
      if (ref !== "" && !ref.includes("..")) {
        const resolved = readFileSync(path.join(project, ".git", ref), "utf8").trim();
        if (resolved !== "") heads.add(resolved);
      }
    }
  } catch {
    // A folder with no git history still shows a saved report.
  }
  return heads;
}

function readJson(file: string): unknown {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as unknown;
  } catch {
    return null;
  }
}

function blockedReport(): QaReportInput {
  const reason = "No gate results were supplied.";
  return {
    phone: { status: "BLOCKER", reasons: [reason] },
    a11y: { status: "BLOCKER", notes: [reason] },
    weight: { status: "BLOCKER", reasons: [reason] },
    juryStatus: "FAIL",
    juryTotal: 0,
  };
}

function inputBlocks(input: QaReportInput): boolean {
  return (
    input.phone.status !== "PASS" ||
    input.a11y.status !== "PASS" ||
    input.weight.status !== "PASS" ||
    input.juryStatus !== "PASS"
  );
}

function markdownBlocks(markdown: string): boolean {
  const marker = "## Overall";
  const start = markdown.lastIndexOf(marker);
  if (start < 0) return true;
  return markdown.slice(start).includes("BLOCKER");
}

async function loadRender(): Promise<(input: QaReportInput) => string> {
  const file = packagedModule("qa", "src/report.ts");
  const loaded: unknown = await import(pathToFileURL(file).href);
  if (!isRecord(loaded) || typeof loaded.renderQaReport !== "function") {
    throw new Error("The report module did not load.");
  }
  return loaded.renderQaReport as (input: QaReportInput) => string;
}

async function loadQuestions(_project: string): Promise<string[]> {
  const file = packagedModule("engine", "src/spec/before-jump.ts");
  const loaded: unknown = await import(pathToFileURL(file).href);
  if (!isRecord(loaded) || typeof loaded.beforeWeJump !== "function") {
    throw new Error("Before we jump did not load.");
  }
  const result: unknown = loaded.beforeWeJump({ answers: [], approvals: {}, hasLegalPage: false });
  if (!isRecord(result) || !Array.isArray(result.questions)) {
    throw new Error("Before we jump did not load.");
  }
  const questions: string[] = [];
  for (const question of result.questions) {
    if (typeof question === "string" && question.length > 0) questions.push(question);
  }
  return questions;
}

async function runElevatePlan(
  project: string,
  yes: boolean,
  deps: RunQaDeps,
): Promise<{ exitCode: number; stdout: string }> {
  const raw = deps.planned === undefined ? [] : await deps.planned(project);
  const lines = raw.length === 0 ? ["No planned items."] : [...raw];
  if (!yes) {
    lines.push(ELEVATE_NEEDS_YES);
    return { exitCode: 2, stdout: `${lines.join("\n")}\n` };
  }
  if (deps.apply !== undefined) {
    await deps.apply(project);
    if (existsSync(project)) {
      const { recordApprovalYes } = await import("@hitchhiker/engine");
      await recordApprovalYes(project, "elevate-yes.json");
    }
  }
  lines.push(deps.apply === undefined ? "Nothing was written." : "Applied.");
  return { exitCode: 0, stdout: `${lines.join("\n")}\n` };
}

async function runMostlyHarmless(
  project: string,
  deps: RunQaDeps,
): Promise<{ exitCode: number; stdout: string }> {
  const input = deps.report === undefined ? (loadSavedQaReport(project) ?? blockedReport()) : await deps.report(project);
  const render = deps.render === undefined ? await loadRender() : deps.render;
  const markdown = await render(input);
  const asked =
    deps.beforeWeJump === undefined
      ? { questions: await loadQuestions(project) }
      : await deps.beforeWeJump(project);
  const reportPath = path.join(project, ".hitchhiker", "QA-REPORT.md");
  const lines = [`QA-REPORT.md: ${reportPath}`, ""];
  if (asked.questions.length === 0) lines.push("No open questions.");
  else for (const question of asked.questions) lines.push(question);
  lines.push("", markdown.trimEnd());
  const blocked = inputBlocks(input) || markdownBlocks(markdown);
  return { exitCode: blocked ? 1 : 0, stdout: `${lines.join("\n")}\n` };
}

/**
 * Run mostly-harmless or elevate and return the exit code.
 * Tests pass the report, the questions, the plan, and apply.
 * apply runs only for elevate with `--yes`.
 */
export async function runQa(
  argv: readonly string[],
  deps: RunQaDeps = {},
): Promise<{ exitCode: number; stdout: string }> {
  let parsed: { cmd: "mostly-harmless" | "elevate"; project: string; yes: boolean };
  try {
    parsed = parseQaArgs([...argv]);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Command failed.";
    return { exitCode: 2, stdout: `${message}\n` };
  }
  const project = path.resolve(deps.cwd ?? process.cwd(), parsed.project);
  try {
    if (parsed.cmd === "elevate") return await runElevatePlan(project, parsed.yes, deps);
    return await runMostlyHarmless(project, deps);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Command failed.";
    return { exitCode: 1, stdout: `${message.replaceAll("!", ".")}\n` };
  }
}

function isRoundElevate(rest: readonly string[]): boolean {
  if (rest.length === 0) return false;
  const head = rest[0];
  if (head === "detail" || head === "copy" || head === "--help" || head === "-h") return true;
  for (const arg of rest) {
    if (arg === "--url" || arg === "--pick" || arg === "--approve" || arg === "--rounds") return true;
  }
  return false;
}

function roundWouldApply(rest: readonly string[]): boolean {
  // `--rounds` uses `--pick` as the yes. A separate `--yes` is not required.
  if (rest.includes("--rounds")) return false;
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === "--approve") return true;
    if (arg !== "--pick") continue;
    if (rest[index + 1] !== "none") return true;
  }
  return false;
}

async function routeElevate(
  argv: readonly string[],
): Promise<{ exitCode: number; stdout: string; stderr?: string }> {
  const rest = argv.slice(1);
  if (!isRoundElevate(rest)) return runQa(argv);
  if (roundWouldApply(rest) && !rest.includes("--yes")) {
    return { exitCode: 2, stdout: `${ELEVATE_NEEDS_YES}\n` };
  }
  const forwarded: string[] = [];
  for (const arg of rest) {
    if (arg !== "--yes") forwarded.push(arg);
  }
  return runElevateCommand(forwarded);
}

/** Bare `hh` is the `npx hitchhikers-guide` entry. It starts the companion app. */
export function cliEntryArgs(argv: readonly string[]): string[] {
  if (argv.length === 0) return ["app"];
  return [...argv];
}

type CliDeps = RunAppOptions & {
  soLong?: SoLongDeps;
  /** Stand-in for the Playwright browser cache. Tests pass this. */
  readGateBrowsers?: (env: NodeJS.ProcessEnv) => GateBrowserSnapshot;
};

async function dispatchImplemented(
  command: ImplementedCommand,
  argv: readonly string[],
  runner: CommandRunner | undefined,
  deps: CliDeps,
): Promise<{ exitCode: number; stdout: string; stderr?: string }> {
  switch (command) {
    case "install":
      return runInstall(argv.slice(1));
    case "app":
      return runApp(argv.slice(1), {
        ...(deps.cwd === undefined ? {} : { cwd: deps.cwd }),
        ...(deps.env === undefined ? {} : { env: deps.env }),
        ...(deps.open === undefined ? {} : { open: deps.open }),
        ...(runner === undefined ? {} : { runner }),
      });
    case "assets":
      return runAssetsCommand(argv.slice(1));
    case "imagine":
      return runImagineCommand(argv.slice(1), {
        ...(deps.cwd === undefined ? {} : { cwd: deps.cwd }),
        ...(deps.env === undefined ? {} : { env: deps.env }),
      });
    case "tools":
      return runToolsCommand(argv.slice(1));
    case "mostly-harmless":
      return runQa(argv);
    case "elevate":
      return routeElevate(argv);
    case "progress":
    case "pause":
      return runStateCommand(argv);
    case "resume":
      if (isPortableResume(argv)) return runResumeFile(argv);
      return runStateCommand(argv);
    case "save":
      return runSave(argv);
    case "doctor": {
      if (argv.includes("--context")) return runDoctorContext(argv, deps.cwd ?? process.cwd());
      const parsed = parseArgs(argv);
      if (!parsed.ok) return { exitCode: 2, stdout: `${HELP}\n` };
      const options: DoctorOptions = {
        ...(parsed.projectDir === undefined ? {} : { projectDir: parsed.projectDir }),
        ...(parsed.yes === true ? { yes: true } : {}),
        ...(runner === undefined ? {} : { runner }),
        ...(deps.readGateBrowsers === undefined ? {} : { readGateBrowsers: deps.readGateBrowsers }),
        env: deps.env ?? process.env,
      };
      const outcome = await doctor(options);
      return { exitCode: outcome.exitCode, stdout: `${formatDoctor(outcome.report)}\n` };
    }
    case "improve":
      if (argv[1] === "supervise") {
        return runSupervise(argv.slice(2), {
          cwd: deps.cwd ?? process.cwd(),
          env: deps.env ?? process.env,
        });
      }
      return runImprove(argv.slice(1), {
        cwd: deps.cwd ?? process.cwd(),
        env: deps.env ?? process.env,
      });
    case "context":
      return runContextCommand(argv.slice(1), deps.cwd ?? process.cwd());
    case "next":
      return runNextCommand(argv.slice(1), deps.cwd ?? process.cwd());
    case "brief":
      return runBriefCommand(argv.slice(1), deps.cwd ?? process.cwd());
    case "build":
      return runBuildCommand(argv.slice(1), deps.cwd ?? process.cwd());
    case "so-long":
      return runSoLongCommand(argv.slice(1), {
        cwd: deps.cwd ?? process.cwd(),
        ...(deps.soLong ?? {}),
      });
  }
}

export async function runCli(
  argv: readonly string[],
  runner?: CommandRunner,
  deps: CliDeps = {},
): Promise<{ exitCode: number; stdout: string; stderr?: string }> {
  const command = argv[0];
  if (command === "--help" || command === "-h" || command === "help") {
    return { exitCode: 0, stdout: renderCommandUsage() };
  }
  // Bare `hh` is rewritten to `app` before this runs. An empty argv keeps the doctor usage line.
  if (command === undefined) {
    return { exitCode: 2, stdout: `${HELP}\n` };
  }
  if (command === "--version") {
    if (argv.length !== 1) return { exitCode: 2, stdout: `${VERSION_USAGE}\n` };
    const version = readPackageVersion();
    if (version === null) return { exitCode: 1, stdout: "The Guide could not read its version.\n" };
    return { exitCode: 0, stdout: `${version}\n` };
  }
  if (!isImplementedCommand(command)) {
    return { exitCode: 2, stdout: "", stderr: renderCommandTable(command) };
  }
  return dispatchImplemented(command, argv, runner, deps);
}

/** Version from the package.json next to this file. Source and the packed bin both qualify. */
function readPackageVersion(): string | null {
  try {
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json");
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    const version = (parsed as { version?: unknown }).version;
    if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(version)) return null;
    return version;
  } catch {
    return null;
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (entry === undefined || entry.length === 0) return false;
  // pnpm's bin shim executes the workspace symlink. argv keeps that link.
  // import.meta.url is the real file under packages/cli.
  return sameFile(entry, fileURLToPath(import.meta.url));
}

function sameFile(left: string, right: string): boolean {
  if (samePath(path.resolve(left), path.resolve(right))) return true;
  try {
    return samePath(realpathSync(left), realpathSync(right));
  } catch {
    return false;
  }
}

function samePath(left: string, right: string): boolean {
  if (process.platform === "win32") return left.toLowerCase() === right.toLowerCase();
  return left === right;
}

if (isDirectRun()) {
  const argv = cliEntryArgs(process.argv.slice(2));
  runCli(argv)
    .then((outcome) => {
      if (typeof outcome.stderr === "string" && outcome.stderr.length > 0) {
        process.stderr.write(outcome.stderr);
      }
      process.stdout.write(outcome.stdout);
      if (argv[0] === "app" && outcome.exitCode === 0) {
        const stop = (): void => {
          void closeActiveApp().finally(() => {
            process.exit(0);
          });
        };
        process.on("SIGINT", stop);
        process.on("SIGTERM", stop);
        return;
      }
      process.exitCode = outcome.exitCode;
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "doctor failed";
      process.stderr.write(`${message}\n`);
      process.exitCode = 1;
    });
}
