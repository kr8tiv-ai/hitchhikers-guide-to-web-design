/**
 * Spec 034. The start script uses an installed pnpm, then Corepack, then a
 * clear install command. Corepack left Node.js official distributions at 25.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { removeTempDir } from "./remove-temp.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const startScript = path.join(root, "scripts", "start.mjs");
const PNPM_PIN = "10.32.1";

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runStart(nodeBin: string, args: string[], env: NodeJS.ProcessEnv): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(nodeBin, [startScript, ...args], {
      cwd: root,
      env,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("exit", (status) => {
      resolve({ status, stdout, stderr });
    });
  });
}

function writeStub(dir: string, name: string, versionLine: string): void {
  mkdirSync(dir, { recursive: true });
  if (process.platform === "win32") {
    writeFileSync(
      path.join(dir, `${name}.cmd`),
      `@echo off\r\nif "%1"=="--version" (\r\n  echo ${versionLine}\r\n  exit /b 0\r\n)\r\necho ${name} %*\r\nexit /b 0\r\n`,
      "utf8",
    );
    return;
  }
  const file = path.join(dir, name);
  writeFileSync(
    file,
    `#!/bin/sh\nif [ "$1" = "--version" ]; then\n  echo ${versionLine}\n  exit 0\nfi\necho ${name} "$@"\nexit 0\n`,
    "utf8",
  );
  chmodSync(file, 0o755);
}

function pathEnv(dirs: readonly string[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) {
    if (name.toUpperCase() === "PATH") delete env[name];
  }
  env.PATH = dirs.join(path.delimiter);
  delete env.HH_LIVE;
  return env;
}

function nodeDir(nodeBin: string): string {
  return path.dirname(nodeBin);
}

function nvmNode(version: string): string | null {
  const home = process.env.NVM_DIR ?? path.join(process.env.HOME ?? process.env.USERPROFILE ?? "", ".nvm");
  const bin = process.platform === "win32" ? "node.exe" : "node";
  const candidate = path.join(home, "versions", "node", version, process.platform === "win32" ? "" : "bin", bin);
  return existsSync(candidate) ? candidate : null;
}

function nodeWithoutBundledCorepack(work: string): string {
  const destDir = path.join(work, "node-bin");
  mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, process.platform === "win32" ? "node.exe" : "node");
  copyFileSync(process.execPath, dest);
  if (process.platform !== "win32") chmodSync(dest, 0o755);
  return dest;
}

function currentNodeBins(): string[] {
  const bins = new Set<string>([process.execPath]);
  const node22 = nvmNode("v22.23.4") ?? nvmNode("v22.24.0");
  if (node22 !== null) bins.add(node22);
  const node26 = nvmNode("v26.15.1");
  if (node26 !== null) bins.add(node26);
  const extra = process.env.HH_NODE_CURRENT;
  if (typeof extra === "string" && extra.trim() !== "" && existsSync(extra)) bins.add(extra);
  return [...bins];
}

test("start uses installed pnpm when Corepack is absent", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "hh-start-pnpm-"));
  try {
    const stubDir = path.join(work, "bin");
    writeStub(stubDir, "pnpm", PNPM_PIN);
    for (const nodeBin of currentNodeBins()) {
      const result = await runStart(nodeBin, ["--print-launch"], pathEnv([stubDir, nodeDir(nodeBin)]));
      assert.equal(result.status, 0, `${nodeBin}\n${result.stderr}\n${result.stdout}`);
      assert.equal(result.stdout.trim(), "pnpm");
      assert.equal(result.stderr.includes("corepack pnpm install"), false);
    }
  } finally {
    removeTempDir(work);
  }
});

test("start uses Corepack when pnpm is absent and Corepack is present", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "hh-start-corepack-"));
  try {
    const stubDir = path.join(work, "bin");
    writeStub(stubDir, "corepack", "0.34.0");
    const result = await runStart(process.execPath, ["--print-launch"], pathEnv([stubDir]));
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
    assert.equal(result.stdout.trim(), "corepack");
  } finally {
    removeTempDir(work);
  }
});

test("start names the pnpm install command when neither pnpm nor Corepack is present", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "hh-start-neither-"));
  try {
    const empty = path.join(work, "empty");
    mkdirSync(empty);
    const node26 = nvmNode("v26.15.1");
    const nodeBin = node26 ?? nodeWithoutBundledCorepack(work);
    const result = await runStart(nodeBin, [], pathEnv([empty]));
    assert.equal(result.status, 1, `${nodeBin}\n${result.stderr}\n${result.stdout}`);
    const text = `${result.stdout}\n${result.stderr}`;
    assert.match(text, /npm install -g pnpm@10\.32\.1/);
    assert.match(text, /Windows|macOS|Linux/);
    assert.equal(text.includes("Run: corepack pnpm install"), false);
    assert.equal(/corepack pnpm install/.test(text), false);
    const plan = await runStart(nodeBin, ["--print-plan"], pathEnv([empty]));
    assert.equal(plan.status, 0, plan.stderr);
    assert.equal(plan.stdout, "check-node\nensure-pnpm\ninstall\ndesk\n");
  } finally {
    removeTempDir(work);
  }
});

test("start --print-plan still lists the four steps", async () => {
  const result = await runStart(process.execPath, ["--print-plan"], process.env);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "check-node\nensure-pnpm\ninstall\ndesk\n");
});

test("Node 22 and the newest current Node can resolve a start launcher", async () => {
  const node22 = nvmNode("v22.23.4") ?? nvmNode("v22.24.0") ?? process.execPath;
  const newest = nvmNode("v26.15.1");
  const work = mkdtempSync(path.join(tmpdir(), "hh-start-nodes-"));
  try {
    const stubDir = path.join(work, "bin");
    writeStub(stubDir, "pnpm", PNPM_PIN);
    const twentyTwo = await runStart(node22, ["--print-launch"], pathEnv([stubDir, nodeDir(node22)]));
    assert.equal(twentyTwo.status, 0, twentyTwo.stderr);
    assert.equal(twentyTwo.stdout.trim(), "pnpm");
    if (newest !== null) {
      const corepackBeside = path.join(nodeDir(newest), process.platform === "win32" ? "corepack.cmd" : "corepack");
      assert.equal(existsSync(corepackBeside), false, "Node 26 official builds do not ship Corepack");
      const current = await runStart(newest, ["--print-launch"], pathEnv([stubDir, nodeDir(newest)]));
      assert.equal(current.status, 0, current.stderr);
      assert.equal(current.stdout.trim(), "pnpm");
    }
  } finally {
    removeTempDir(work);
  }
});
