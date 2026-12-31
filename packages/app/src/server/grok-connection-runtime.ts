/**
 * Guided Grok connection checks. The desk can find the CLI, start the official
 * login flow, and re-check. It never asks for a password, never reads token
 * files, and never claims connected without a check.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { classifyGrokFailure, hiddenChildOptions, launchSpec, redact, spawnProbe } from "@hitchhiker/engine";

export const CONNECTED_LABEL = "Grok connected";
export const NOT_CONNECTED_LABEL = "Grok not connected";
export const PASSWORD_LINE =
  "Your password stays with Grok. The guide never asks for your password, and it never sees or stores your sign-in details.";
export const MISSING_CLI_SENTENCE = "The Grok tools are not installed on this computer.";
export const UNCONFIRMED_LINE = "The guide could not confirm the Grok connection.";
export const TINY_PROMPT = "Reply with the single word ready.";

const TINY_TIMEOUT_MS = 120_000;

export type GrokCliName = "found" | "missing";
export type GrokCheckState = "waiting" | "running" | "passed" | "failed" | "unconfirmed";

export interface GrokCliResult {
  status: number | null;
  stdout: string;
  stderr: string;
  errorCode: string | null;
}

export interface GrokCliRunner {
  run(command: string, args: readonly string[]): GrokCliResult | Promise<GrokCliResult>;
  startLogin(): Promise<void>;
}

export interface GrokConnectionSnapshot {
  state: "connected" | "not-connected";
  label: typeof CONNECTED_LABEL | typeof NOT_CONNECTED_LABEL;
  cli: GrokCliName;
  cliDetail: string;
  signIn: "needed" | "waiting" | "done";
  check: GrokCheckState;
  checkDetail: string;
  canInterview: boolean;
  loginRunning: boolean;
  missingCliSentence: string | null;
  reconnect: boolean;
}

export interface GrokConnectionRuntime {
  snapshot(): Promise<GrokConnectionSnapshot>;
  recheck(): Promise<GrokConnectionSnapshot>;
  startLogin(): Promise<void>;
}

export interface GrokConnectionOptions {
  runner?: GrokCliRunner;
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
}

type TinyFailure = "signed-out" | "failed" | "billing" | "rate-limit";

function checkMessage(reason: TinyFailure | null): string {
  if (reason === "billing") return "Grok is out of credits. Use the offline sample or check again when credits are available.";
  if (reason === "rate-limit") return "Grok has reached a usage limit. Wait before checking again.";
  if (reason === null) return "Already signed in? Check your connection here.";
  return UNCONFIRMED_LINE;
}

interface ProbeMemory {
  tinyPassed: boolean;
  tinyFail: TinyFailure | null;
  wasConnected: boolean;
  loginRunning: boolean;
}

/** Always-connected stand-in for existing desk tests. It does not spawn grok. */
export function connectedFixtureRuntime(): GrokConnectionRuntime {
  const snap = connectedSnapshot();
  return {
    snapshot: async () => snap,
    recheck: async () => snap,
    startLogin: async () => undefined,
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
  const memory: ProbeMemory = {
    tinyPassed: false,
    tinyFail: null,
    wasConnected: false,
    loginRunning: false,
  };
  let pending: Promise<GrokConnectionSnapshot> | null = null;
  let pendingForce = false;

  const request = (forceTiny: boolean): Promise<GrokConnectionSnapshot> => {
    if (pending !== null) {
      if (!forceTiny || pendingForce) return pending;
      return pending.then(
        () => request(true),
        () => request(true),
      );
    }
    pendingForce = forceTiny;
    pending = probe(forceTiny).finally(() => {
      pending = null;
      pendingForce = false;
    });
    return pending;
  };

  const probe = async (forceTiny: boolean): Promise<GrokConnectionSnapshot> => {
    const version = await runner.run("grok", ["--version"]);
    if (!cliPresent(version)) {
      memory.tinyPassed = false;
      memory.tinyFail = null;
      return missingSnapshot(memory.wasConnected);
    }
    const help = await runner.run("grok", ["--help"]);
    const helpText = `${help.stdout}\n${help.stderr}`;
    const flag = findAuthStatusFlag(helpText);
    if (flag !== null) {
      const status = await runner.run("grok", [flag]);
      const verdict = classifyAuthStatus(`${status.stdout}\n${status.stderr}`);
      log(safeConnectionLog("grok status check finished"));
      if (status.status === 0 && verdict === "signed-in") {
        memory.wasConnected = true;
        return connectedSnapshot(memory.loginRunning);
      }
      memory.tinyPassed = false;
      memory.tinyFail = null;
      if (verdict === "signed-out") return signedOutSnapshot(memory);
      return unconfirmedSnapshot(memory, "The status check did not say whether Grok is signed in.");
    }
    // GETs and background polls must never spend credits. Remember the last
    // explicit check only for this desk process if there is no status flag.
    if (!forceTiny) {
      if (memory.tinyPassed) return connectedSnapshot(memory.loginRunning);
      if (memory.tinyFail === "signed-out") return signedOutSnapshot(memory);
      return unconfirmedSnapshot(memory, checkMessage(memory.tinyFail));
    }
    const tiny = await runTinyRequest(runner, helpText);
    log(safeConnectionLog("grok tiny check finished"));
    if (tiny === "passed") {
      memory.tinyPassed = true;
      memory.tinyFail = null;
      memory.wasConnected = true;
      return connectedSnapshot(memory.loginRunning);
    }
    memory.tinyPassed = false;
    memory.tinyFail = tiny;
    if (tiny === "signed-out") return signedOutSnapshot(memory);
    return unconfirmedSnapshot(memory, checkMessage(tiny));
  };

  return {
    snapshot() {
      return request(false);
    },
    recheck() {
      return request(true);
    },
    async startLogin() {
      if (memory.loginRunning) throw new Error("Sign-in is already in progress.");
      memory.loginRunning = true;
      memory.tinyPassed = false;
      memory.tinyFail = null;
      try {
        await runner.startLogin();
      } finally {
        memory.loginRunning = false;
      }
    },
  };
}

function productionRunner(source: NodeJS.ProcessEnv): GrokCliRunner {
  const env = { ...source };
  for (const key of Object.keys(env)) {
    if (/^(XAI|GROK|OPENAI)_API_KEY$/i.test(key)) delete env[key];
  }
  return {
    run(command, args) {
      if (args.includes("-p") || args.includes("--print")) {
        return isolatedCheck(command, args, env);
      }
      const result = spawnProbe(command, args, env);
      return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
        errorCode: result.errorCode,
      };
    },
    startLogin() {
      const help = spawnProbe("grok", ["--help"], env);
      const browser = flagsFromHelp(help.stdout + "\n" + help.stderr).has("--oauth");
      return spawnLogin(env, browser);
    },
  };
}

async function isolatedCheck(command: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<GrokCliResult> {
  const cwd = await mkdtemp(join(tmpdir(), "hh-check-"));
  try {
    return await spawnCapture(command, args, { ...env, PWD: cwd }, TINY_TIMEOUT_MS, cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}

function spawnCapture(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  cwd: string,
): Promise<GrokCliResult> {
  return new Promise((resolve) => {
    const spec = launchSpec(command, args, env, process.platform);
    const child = spawn(
      spec.file,
      spec.args,
      hiddenChildOptions({
        env,
        cwd,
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
    child.once("close", (code) => {
      finish({ status: code, stdout, stderr, errorCode: null });
    });
  });
}

function spawnLogin(env: NodeJS.ProcessEnv, browser: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const spec = launchSpec("grok", browser ? ["login", "--oauth"] : ["login"], env, process.platform);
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
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error("Grok sign-in did not finish."));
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
): Promise<"passed" | TinyFailure> {
  const args = tinyArgs(helpText);
  if (args === null) return "failed";
  const result = await runner.run("grok", args);
  const { kind } = classifyGrokFailure(result);
  if (kind !== "ordinary") return kind;
  const text = `${result.stdout}\n${result.stderr}`;
  if (classifyAuthStatus(text) === "signed-out" || /grok login|not signed in|sign in to grok/i.test(text)) {
    return "signed-out";
  }
  if (result.status === 0 && /^ready[.!]?$/i.test(result.stdout.trim())) return "passed";
  return "failed";
}

function tinyArgs(helpText: string): string[] | null {
  const flags = flagsFromHelp(helpText);
  const args: string[] = [];
  for (const flag of ["--no-auto-update", "--no-memory", "--no-subagents", "--disable-web-search", "--verbatim"]) {
    if (flags.has(flag)) args.push(flag);
  }
  if (flags.has("--no-alt-screen")) args.push("--no-alt-screen");
  if (flags.has("--max-turns")) args.push("--max-turns", "1");
  if (flags.has("-p")) {
    args.push("-p", TINY_PROMPT);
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
    checkDetail: "The Grok CLI confirmed the connection.",
    canInterview: true,
    loginRunning,
    missingCliSentence: null,
    reconnect: false,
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
  };
}

function unconfirmedSnapshot(memory: ProbeMemory, detail: string): GrokConnectionSnapshot {
  return {
    state: "not-connected",
    label: NOT_CONNECTED_LABEL,
    cli: "found",
    cliDetail: "Installed on this computer.",
    signIn: memory.loginRunning ? "waiting" : "needed",
    check: "unconfirmed",
    checkDetail: detail,
    canInterview: false,
    loginRunning: memory.loginRunning,
    missingCliSentence: null,
    reconnect: memory.wasConnected,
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
