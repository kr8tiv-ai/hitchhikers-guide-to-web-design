/**
 * Guided Grok connection checks. The desk can find the CLI, start the official
 * login flow, and re-check. It never asks for a password, never reads token
 * files, and never claims connected without a check.
 */

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { hiddenChildOptions, launchSpec, redact } from "@hitchhiker/engine";

export const CONNECTED_LABEL = "Grok connected";
export const NOT_CONNECTED_LABEL = "Grok not connected";
export const CHECKING_LABEL = "Checking the Grok connection";
export const CHECK_ACTION_LABEL = "Check the Grok connection";
export const PASSWORD_LINE =
  "Your password stays with Grok. The guide never asks for your password, and it never sees or stores your sign-in details.";
export const MISSING_CLI_SENTENCE = "The Grok tools are not installed on this computer.";
export const UNCONFIRMED_LINE = "The guide could not confirm the Grok connection.";
export const TINY_PROMPT = "Reply with the single word ready.";
/** Built-in tools the tiny check removes. An empty --tools value is treated as omitted. */
export const TINY_DISALLOWED_TOOLS =
  "read_file,grep,list_dir,glob,bash,run_terminal_command,write,write_file,edit,search_replace,web_search,web_fetch";

/** Tiny check timeout. Kept well under two minutes so the page cannot hang that long. */
export const TINY_TIMEOUT_MS = 30_000;
const PROBE_TIMEOUT_MS = 10_000;

export type GrokCliName = "found" | "missing" | "unknown";
export type GrokCheckState = "waiting" | "running" | "passed" | "failed" | "unconfirmed";

export interface GrokCliResult {
  status: number | null;
  stdout: string;
  stderr: string;
  errorCode: string | null;
}

export interface GrokCliRunOptions {
  cwd?: string;
  timeoutMs?: number;
}

export interface GrokCliRunner {
  run(
    command: string,
    args: readonly string[],
    options?: GrokCliRunOptions,
  ): GrokCliResult | Promise<GrokCliResult>;
  startLogin(): Promise<void>;
}

export interface GrokConnectionSnapshot {
  state: "connected" | "not-connected";
  label: typeof CONNECTED_LABEL | typeof NOT_CONNECTED_LABEL | typeof CHECKING_LABEL;
  cli: GrokCliName;
  cliDetail: string;
  signIn: "needed" | "waiting" | "done" | "unknown";
  check: GrokCheckState;
  checkDetail: string;
  canInterview: boolean;
  loginRunning: boolean;
  missingCliSentence: string | null;
  reconnect: boolean;
  checking: boolean;
}

export interface GrokConnectionRuntime {
  snapshot(): Promise<GrokConnectionSnapshot>;
  peek(): GrokConnectionSnapshot;
  recheck(): Promise<GrokConnectionSnapshot>;
  startLogin(): Promise<void>;
  noteAuthFailure(): void;
}

export interface GrokConnectionOptions {
  runner?: GrokCliRunner;
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
  now?: () => number;
  tinyTimeoutMs?: number;
}

interface ProbeMemory {
  tinyPassed: boolean;
  tinyAt: number;
  tinyFail: "signed-out" | "failed" | null;
  tinyFailDetail: string;
  wasConnected: boolean;
  loginRunning: boolean;
}

interface CliCache {
  present: boolean;
  helpText: string;
}

/** Always-connected stand-in for existing desk tests. It does not spawn grok. */
export function connectedFixtureRuntime(): GrokConnectionRuntime {
  const snap = connectedSnapshot();
  return {
    snapshot: async () => snap,
    peek: () => snap,
    recheck: async () => snap,
    startLogin: async () => undefined,
    noteAuthFailure() {
      return;
    },
  };
}

export function defaultGrokConnection(env: NodeJS.ProcessEnv = process.env): GrokConnectionRuntime {
  if (env.HH_GROK_CONNECTION_FIXTURE === "connected") return connectedFixtureRuntime();
  return createGrokConnectionRuntime({ env });
}

export function createGrokConnectionRuntime(options: GrokConnectionOptions = {}): GrokConnectionRuntime {
  const env = options.env ?? process.env;
  const runner = options.runner ?? productionRunner(env);
  const log = options.log ?? (() => undefined);
  const now = options.now ?? (() => Date.now());
  const tinyTimeoutMs = options.tinyTimeoutMs ?? TINY_TIMEOUT_MS;
  const memory: ProbeMemory = {
    tinyPassed: false,
    tinyAt: 0,
    tinyFail: null,
    tinyFailDetail: UNCONFIRMED_LINE,
    wasConnected: false,
    loginRunning: false,
  };
  let pending: Promise<GrokConnectionSnapshot> | null = null;
  let pendingForce = false;
  let last: GrokConnectionSnapshot | null = null;
  let cliCache: CliCache | null = null;
  let started = false;

  const request = (forceTiny: boolean): Promise<GrokConnectionSnapshot> => {
    if (pending !== null) {
      if (!forceTiny || pendingForce) return pending;
      return pending.then(
        () => request(true),
        () => request(true),
      );
    }
    pendingForce = forceTiny;
    pending = probe(forceTiny)
      .then((snap) => {
        last = snap;
        return snap;
      })
      .finally(() => {
        pending = null;
        pendingForce = false;
      });
    return pending;
  };

  const readCli = async (force: boolean): Promise<CliCache> => {
    if (!force && cliCache !== null) return cliCache;
    const version = await runner.run("grok", ["--version"], { timeoutMs: PROBE_TIMEOUT_MS });
    if (!cliPresent(version)) {
      cliCache = { present: false, helpText: "" };
      return cliCache;
    }
    const help = await runner.run("grok", ["--help"], { timeoutMs: PROBE_TIMEOUT_MS });
    cliCache = { present: true, helpText: `${help.stdout}\n${help.stderr}` };
    return cliCache;
  };

  const probe = async (forceTiny: boolean): Promise<GrokConnectionSnapshot> => {
    const cli = await readCli(forceTiny);
    if (!cli.present) {
      memory.tinyPassed = false;
      memory.tinyAt = 0;
      memory.tinyFail = null;
      memory.tinyFailDetail = UNCONFIRMED_LINE;
      return missingSnapshot(memory.wasConnected);
    }
    const helpText = cli.helpText;
    const flag = findAuthStatusFlag(helpText);
    if (flag !== null) {
      const status = await runner.run("grok", [flag], { timeoutMs: PROBE_TIMEOUT_MS });
      const verdict = classifyAuthStatus(`${status.stdout}\n${status.stderr}`);
      log(safeConnectionLog("grok status check finished"));
      if (verdict === "signed-in") {
        memory.wasConnected = true;
        memory.tinyPassed = true;
        memory.tinyAt = now();
        memory.tinyFail = null;
        return connectedSnapshot(memory.loginRunning);
      }
      memory.tinyPassed = false;
      memory.tinyAt = 0;
      memory.tinyFail = null;
      memory.tinyFailDetail = UNCONFIRMED_LINE;
      if (verdict === "signed-out") return signedOutSnapshot(memory);
      return unconfirmedSnapshot(memory, "The status check did not say whether Grok is signed in. Check the Grok connection again.");
    }
    const cached = cachedTinySnapshot(memory, forceTiny);
    if (cached !== null) return cached;
    const tiny = await runTinyRequest(runner, helpText, tinyTimeoutMs);
    log(safeConnectionLog("grok tiny check finished"));
    memory.tinyAt = now();
    if (tiny.kind === "passed") {
      memory.tinyPassed = true;
      memory.tinyFail = null;
      memory.wasConnected = true;
      return connectedSnapshot(memory.loginRunning);
    }
    memory.tinyPassed = false;
    memory.tinyFail = tiny.kind;
    memory.tinyFailDetail = tiny.detail;
    if (tiny.kind === "signed-out") return signedOutSnapshot(memory);
    return unconfirmedSnapshot(memory, tiny.detail);
  };

  const startIfNeeded = (): void => {
    if (started) return;
    started = true;
    void request(false);
  };

  return {
    snapshot() {
      startIfNeeded();
      return request(false);
    },
    peek() {
      startIfNeeded();
      if (pending !== null && last === null) return checkingSnapshot(memory);
      if (last !== null) {
        if (pending !== null) return checkingFrom(last, memory);
        return last;
      }
      return checkingSnapshot(memory);
    },
    recheck() {
      started = true;
      memory.tinyAt = 0;
      cliCache = null;
      last = checkingSnapshot(memory);
      return request(true);
    },
    async startLogin() {
      memory.loginRunning = true;
      memory.tinyAt = 0;
      cliCache = null;
      last = checkingSnapshot(memory);
      try {
        await runner.startLogin();
      } finally {
        memory.loginRunning = false;
        memory.tinyAt = 0;
        cliCache = null;
      }
    },
    noteAuthFailure() {
      memory.tinyPassed = false;
      memory.tinyAt = 0;
      memory.tinyFail = "signed-out";
      memory.wasConnected = true;
      cliCache = null;
      last = signedOutSnapshot(memory);
      started = true;
      void request(true);
    },
  };
}

function cachedTinySnapshot(memory: ProbeMemory, forceTiny: boolean): GrokConnectionSnapshot | null {
  if (forceTiny || memory.tinyAt === 0) return null;
  if (memory.tinyPassed) {
    memory.wasConnected = true;
    return connectedSnapshot(memory.loginRunning);
  }
  if (memory.tinyFail !== null) {
    if (memory.tinyFail === "signed-out") return signedOutSnapshot(memory);
    return unconfirmedSnapshot(memory, memory.tinyFailDetail);
  }
  return null;
}

function productionRunner(env: NodeJS.ProcessEnv): GrokCliRunner {
  return {
    run(command, args, runOptions) {
      return spawnCapture(command, args, env, runOptions?.timeoutMs ?? PROBE_TIMEOUT_MS, runOptions?.cwd);
    },
    startLogin() {
      return spawnLogin(env);
    },
  };
}

function spawnCapture(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  cwd?: string,
): Promise<GrokCliResult> {
  return new Promise((resolve) => {
    const spec = launchSpec(command, args, env, process.platform);
    const child = spawn(
      spec.file,
      spec.args,
      hiddenChildOptions({
        env,
        ...(cwd === undefined ? {} : { cwd }),
        windowsVerbatimArguments: spec.verbatim,
        stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"],
      }),
    );
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result: GrokCliResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ status: null, stdout, stderr, errorCode: "ETIMEDOUT" });
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", (error: NodeJS.ErrnoException) => {
      finish({ status: null, stdout: "", stderr: "", errorCode: error.code ?? "SPAWN" });
    });
    child.once("exit", (code) => {
      finish({ status: code, stdout, stderr, errorCode: null });
    });
  });
}

function spawnLogin(env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const spec = launchSpec("grok", ["login"], env, process.platform);
    const child = spawn(
      spec.file,
      spec.args,
      hiddenChildOptions({
        env,
        stdio: ["ignore", "ignore", "ignore"] as ["ignore", "ignore", "ignore"],
        windowsVerbatimArguments: spec.verbatim,
      }),
    );
    child.once("error", (error) => {
      reject(error);
    });
    child.once("exit", () => {
      resolve();
    });
  });
}

function cliPresent(result: GrokCliResult): boolean {
  if (result.status === 0) return true;
  return result.errorCode !== "ENOENT" && result.status !== null;
}

async function runTinyRequest(
  runner: GrokCliRunner,
  helpText: string,
  timeoutMs: number,
): Promise<{ kind: "passed" | "signed-out" | "failed"; detail: string }> {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-grok-tiny-"));
  try {
    const args = tinyArgs(helpText, dir);
    if (args === null) {
      return {
        kind: "failed",
        detail: "This Grok CLI cannot run the tiny test, so the connection could not be confirmed. Check the Grok connection again.",
      };
    }
    const result = await runner.run("grok", args, { cwd: dir, timeoutMs });
    const text = `${result.stdout}\n${result.stderr}`;
    if (result.errorCode === "ETIMEDOUT") {
      return {
        kind: "failed",
        detail: "The Grok test did not answer in time. Check the Grok connection again.",
      };
    }
    if (classifyAuthStatus(text) === "signed-out" || /grok login|not signed in|sign in to grok/i.test(text)) {
      return { kind: "signed-out", detail: "Grok is not signed in." };
    }
    if (result.status === 0 && result.stdout.trim() !== "") {
      return { kind: "passed", detail: "Your subscription answered." };
    }
    if (result.stdout.trim() === "" && result.status === 0) {
      return {
        kind: "failed",
        detail: "The Grok test finished without an answer. Check the Grok connection again.",
      };
    }
    return {
      kind: "failed",
      detail: "The Grok test did not answer. Check the Grok connection again.",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Argv for the tiny official request, using only flags the installed CLI lists. */
export function tinyArgs(helpText: string, cwd: string): string[] | null {
  const flags = flagsFromHelp(helpText);
  const args: string[] = [];
  if (flags.has("--no-auto-update")) args.push("--no-auto-update");
  if (flags.has("--no-alt-screen")) args.push("--no-alt-screen");
  if (flags.has("--cwd")) args.push("--cwd", cwd);
  if (flags.has("--disable-web-search")) args.push("--disable-web-search");
  if (flags.has("--disallowed-tools")) args.push("--disallowed-tools", TINY_DISALLOWED_TOOLS);
  if (flags.has("--permission-mode")) args.push("--permission-mode", "dontAsk");
  if (flags.has("--no-subagents")) args.push("--no-subagents");
  if (flags.has("--max-turns")) args.push("--max-turns", "1");
  if (flags.has("-p")) {
    args.push("-p", TINY_PROMPT);
    return args;
  }
  if (flags.has("--single")) {
    args.push("--single", TINY_PROMPT);
    return args;
  }
  if (flags.has("--print")) {
    args.push("--print", TINY_PROMPT);
    return args;
  }
  return null;
}

function flagsFromHelp(help: string): Set<string> {
  const flags = new Set<string>();
  for (const match of help.matchAll(/(?:^|[\s[(])(-[A-Za-z])(?=,|\s|$)/g)) {
    const flag = match[1];
    if (flag !== undefined) flags.add(flag);
  }
  for (const match of help.matchAll(/--[a-z0-9][a-z0-9-]*/g)) {
    flags.add(match[0]);
  }
  return flags;
}

function connectedSnapshot(loginRunning = false): GrokConnectionSnapshot {
  return {
    state: "connected",
    label: CONNECTED_LABEL,
    cli: "found",
    cliDetail: "Installed on this computer.",
    signIn: "done",
    check: "passed",
    checkDetail: "Your subscription answered.",
    canInterview: true,
    loginRunning,
    missingCliSentence: null,
    reconnect: false,
    checking: false,
  };
}

function missingSnapshot(reconnect: boolean): GrokConnectionSnapshot {
  return {
    state: "not-connected",
    label: NOT_CONNECTED_LABEL,
    cli: "missing",
    cliDetail: MISSING_CLI_SENTENCE,
    signIn: "needed",
    check: "waiting",
    checkDetail: "Waiting for the Grok tools.",
    canInterview: false,
    loginRunning: false,
    missingCliSentence: MISSING_CLI_SENTENCE,
    reconnect,
    checking: false,
  };
}

function signedOutSnapshot(memory: ProbeMemory): GrokConnectionSnapshot {
  return {
    state: "not-connected",
    label: NOT_CONNECTED_LABEL,
    cli: "found",
    cliDetail: "Installed on this computer.",
    signIn: memory.loginRunning ? "waiting" : "needed",
    check: "waiting",
    checkDetail: "Grok is not signed in.",
    canInterview: false,
    loginRunning: memory.loginRunning,
    missingCliSentence: null,
    reconnect: memory.wasConnected,
    checking: false,
  };
}

function unconfirmedSnapshot(memory: ProbeMemory, detail: string): GrokConnectionSnapshot {
  return {
    state: "not-connected",
    label: NOT_CONNECTED_LABEL,
    cli: "found",
    cliDetail: "Installed on this computer.",
    signIn: memory.loginRunning ? "waiting" : "done",
    check: "unconfirmed",
    checkDetail: detail,
    canInterview: false,
    loginRunning: memory.loginRunning,
    missingCliSentence: null,
    reconnect: memory.wasConnected,
    checking: false,
  };
}

function checkingSnapshot(memory: ProbeMemory): GrokConnectionSnapshot {
  return {
    state: "not-connected",
    label: CHECKING_LABEL,
    cli: "unknown",
    cliDetail: "Checking whether the Grok tools are installed.",
    signIn: memory.loginRunning ? "waiting" : "unknown",
    check: "running",
    checkDetail: "Checking the Grok connection.",
    canInterview: false,
    loginRunning: memory.loginRunning,
    missingCliSentence: null,
    reconnect: memory.wasConnected,
    checking: true,
  };
}

function checkingFrom(previous: GrokConnectionSnapshot, memory: ProbeMemory): GrokConnectionSnapshot {
  return {
    ...previous,
    state: previous.canInterview ? previous.state : "not-connected",
    label: CHECKING_LABEL,
    check: "running",
    checkDetail: "Checking the Grok connection.",
    canInterview: false,
    loginRunning: memory.loginRunning,
    checking: true,
  };
}

/** Same status-flag rules as hh doctor. login is never treated as a status flag. */
export function findAuthStatusFlag(helpText: string): string | null {
  for (const paragraph of paragraphsOf(helpText)) {
    const hits = uniqueFlags(bareLongFlags(paragraph).filter((flag) => isAuthStatusFlag(flag, paragraph)));
    const hit = hits[0];
    if (hit === undefined || hits.length !== 1) continue;
    return hit;
  }
  return null;
}

export function classifyAuthStatus(text: string): "signed-in" | "signed-out" | "unknown" {
  const readable = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  if (signedOut(readable)) return "signed-out";
  if (signedIn(readable)) return "signed-in";
  return "unknown";
}

/** True when a real Grok call failed because the session is signed out or missing. */
export function looksLikeAuthFailure(error: unknown): boolean {
  if (error instanceof Error && error.name === "GrokMissingError") return true;
  const text = error instanceof Error ? error.message : String(error ?? "");
  return /unauthorized|\b401\b|not logged in|not signed in|authentication failed|auth(?:entication)? required|sign in to grok|grok login/i.test(
    text,
  );
}

function uniqueFlags(flags: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const flag of flags) {
    const key = flag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(flag);
  }
  return unique;
}

function bareLongFlags(paragraph: string): string[] {
  const flags: string[] = [];
  for (const match of paragraph.matchAll(/--[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/g)) {
    const flag = match[0];
    const index = match.index;
    if (index === undefined) continue;
    const before = index === 0 ? "" : paragraph.charAt(index - 1);
    if (before !== "" && !/[\s|,`(]/.test(before)) continue;
    const after = paragraph.slice(index + flag.length);
    if (!isBareFlagEnd(after)) continue;
    flags.push(flag);
  }
  return flags;
}

function isBareFlagEnd(after: string): boolean {
  if (after.length === 0) return true;
  const first = after.charAt(0);
  if (!/[\s|,`)\]]/.test(first)) return false;
  const rest = after.trimStart();
  return !rest.startsWith("<") && !rest.startsWith("[") && !rest.startsWith("=");
}

function isAuthStatusFlag(flag: string, paragraph: string): boolean {
  const name = flag.toLowerCase();
  if (name === "--oauth" || name === "--login" || name === "--logout") return false;
  if (/^--auth(?:-[a-z0-9]+)*-status$/.test(name)) return true;
  if (name !== "--status" && !name.endsWith("-status")) return false;
  return mentionsSignedState(paragraph);
}

function mentionsSignedState(paragraph: string): boolean {
  return (
    /\bsigned[- ](?:in|out)\b/i.test(paragraph) ||
    /\blogged[- ](?:in|out)\b/i.test(paragraph) ||
    /\bauthenticated\b/i.test(paragraph) ||
    /\bunauthenticated\b/i.test(paragraph)
  );
}

function signedOut(text: string): boolean {
  return (
    /\bnot signed[- ]in\b/i.test(text) ||
    /\bsigned[- ]out\b/i.test(text) ||
    /\bnot logged[- ]in\b/i.test(text) ||
    /\blogged[- ]out\b/i.test(text) ||
    /\bnot authenticated\b/i.test(text) ||
    /\bunauthenticated\b/i.test(text)
  );
}

function signedIn(text: string): boolean {
  return /\bsigned[- ]in\b/i.test(text) || /\blogged[- ]in\b/i.test(text) || /\bauthenticated\b/i.test(text);
}

function paragraphsOf(helpText: string): string[] {
  return helpText.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split(/\n\s*\n/);
}

/** Strip secrets before a connection line is logged. */
export function safeConnectionLog(line: string): string {
  return redact(line);
}
