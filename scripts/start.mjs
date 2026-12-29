/**
 * One command from a clean clone: node scripts/start.mjs
 * Node 22 through the current release is supported. The script uses an
 * installed pnpm of a compatible version, then Corepack when that tool is
 * present, then prints the pnpm install command for this operating system.
 * Official Node.js 25 and newer no longer ship Corepack.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const START_PLAN = [
  { id: "check-node", command: "node" },
  { id: "ensure-pnpm", command: "pnpm --version" },
  { id: "install", command: "pnpm install" },
  { id: "desk", command: "pnpm exec hh app" },
];

function nodeMajor() {
  const matched = /^v?(\d+)/.exec(process.versions.node);
  return matched === null ? 0 : Number(matched[1]);
}

function pinnedPnpm() {
  const raw = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const manager = typeof raw.packageManager === "string" ? raw.packageManager : "pnpm@10.32.1";
  const matched = /^pnpm@(\d+)\.(\d+)\.(\d+)$/.exec(manager);
  if (matched === null) {
    return { spec: "pnpm@10.32.1", major: 10, version: "10.32.1" };
  }
  return { spec: manager, major: Number(matched[1]), version: `${matched[1]}.${matched[2]}.${matched[3]}` };
}

function pathValue() {
  return process.env.PATH ?? process.env.Path ?? "";
}

function findOnPath(command) {
  const extensions = process.platform === "win32" ? ["", ".cmd", ".exe", ".bat"] : [""];
  for (const dir of pathValue().split(path.delimiter)) {
    if (dir.trim() === "") continue;
    for (const extension of extensions) {
      const candidate = path.join(dir, `${command}${extension}`);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function runVersion(command, args, shell) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    shell,
    windowsHide: true,
    env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" },
  });
  if (result.error || result.status !== 0) return "";
  return `${result.stdout ?? ""}`.trim();
}

function compatiblePnpm(versionText, pin) {
  const matched = /^(\d+)\./.exec(versionText);
  return matched !== null && Number(matched[1]) === pin.major;
}

function pnpmLaunch() {
  const pin = pinnedPnpm();
  const found = findOnPath("pnpm");
  if (found === null) return null;
  const shell = process.platform === "win32";
  const version = runVersion(found, ["--version"], shell);
  if (!compatiblePnpm(version, pin)) return null;
  return {
    id: "pnpm",
    command: found,
    prefix: [],
    shell,
  };
}

function bundledCorepackJs() {
  const beside = path.join(path.dirname(process.execPath), "node_modules", "corepack", "dist", "corepack.js");
  if (existsSync(beside)) return beside;
  const nested = path.join(path.dirname(process.execPath), "..", "lib", "node_modules", "corepack", "dist", "corepack.js");
  if (existsSync(nested)) return nested;
  return null;
}

function corepackLaunch() {
  const bundled = bundledCorepackJs();
  if (bundled !== null) {
    return {
      id: "corepack",
      command: process.execPath,
      prefix: [bundled],
      shell: false,
    };
  }
  const found = findOnPath("corepack");
  if (found === null) return null;
  return {
    id: "corepack",
    command: found,
    prefix: [],
    shell: process.platform === "win32",
  };
}

export function resolveStartLaunch() {
  return pnpmLaunch() ?? corepackLaunch();
}

export function pnpmInstallCommand() {
  return `npm install -g ${pinnedPnpm().spec}`;
}

function operatingSystemName() {
  if (process.platform === "win32") return "Windows";
  if (process.platform === "darwin") return "macOS";
  return "Linux";
}

export function missingPnpmMessage() {
  const pin = pinnedPnpm();
  const install = pnpmInstallCommand();
  return [
    `pnpm ${pin.version} is missing, and Corepack is not available on this Node install.`,
    "Official Node.js 25 and newer do not ship Corepack.",
    "Install pnpm, then run node scripts/start.mjs again.",
    `On ${operatingSystemName()}, run: ${install}`,
    "doc: docs/dont-panic.md",
    "",
  ].join("\n");
}

function run(command, args, shell) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      stdio: "inherit",
      shell,
      windowsHide: true,
      env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" },
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} exited ${code ?? "null"}`));
    });
  });
}

async function runLaunch(launch, args) {
  await run(launch.command, [...launch.prefix, ...args], launch.shell);
}

function pnpmArgs(launch, args) {
  return launch.id === "corepack" ? ["pnpm", ...args] : args;
}

export async function main() {
  if (process.argv.includes("--print-plan")) {
    process.stdout.write(`${START_PLAN.map((step) => step.id).join("\n")}\n`);
    return;
  }
  if (nodeMajor() < 22) {
    process.stderr.write(
      "Node.js is older than 22, so the desk will not start.\nInstall Node.js 22 or newer from https://nodejs.org/en/download\ndoc: docs/dont-panic.md\n",
    );
    process.exit(1);
  }
  const launch = resolveStartLaunch();
  if (process.argv.includes("--print-launch")) {
    if (launch === null) {
      process.stderr.write(missingPnpmMessage());
      process.exit(1);
    }
    process.stdout.write(`${launch.id}\n`);
    return;
  }
  if (launch === null) {
    process.stderr.write(missingPnpmMessage());
    process.exit(1);
  }
  const via = launch.id === "corepack" ? "corepack pnpm" : "pnpm";
  process.stdout.write(`Guide: Node is new enough. Installing the workspace with ${via}.\n`);
  try {
    await runLaunch(launch, pnpmArgs(launch, ["install"]));
  } catch (error) {
    const message = error instanceof Error ? error.message : "pnpm install failed";
    const retry = launch.id === "corepack" ? "corepack pnpm install" : "pnpm install";
    process.stderr.write(`The workspace did not install. ${message}\nRun: ${retry}\ndoc: docs/dont-panic.md\n`);
    process.exit(1);
  }
  process.stdout.write("Guide: starting the desk. The URL is the next line from hh app.\n");
  try {
    await runLaunch(launch, pnpmArgs(launch, ["exec", "hh", "app"]));
  } catch (error) {
    const message = error instanceof Error ? error.message : "hh app failed";
    process.stderr.write(`The desk did not stay up. ${message}\ndoc: docs/dont-panic.md\n`);
    process.exit(1);
  }
}

const entry = process.argv[1] === undefined ? "" : path.resolve(process.argv[1]);
if (entry === fileURLToPath(import.meta.url)) {
  await main();
}
