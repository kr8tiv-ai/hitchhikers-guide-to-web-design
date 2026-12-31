#!/usr/bin/env node
/**
 * Split the workspace unit-test files across CI shards.
 * Each file that `pnpm -r test` would run is assigned to exactly one shard.
 * The pack smoke file stays out of this list; CI runs it in its own job.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const PACKAGES = [
  { dir: "packages/app", roots: ["test"], extraArgs: ["--import", "./test/bind-project-session.ts", "--import", "./test/bind-grok-connection.ts"] },
  { dir: "packages/assets", roots: ["test"] },
  { dir: "packages/cli", roots: ["test"], skipNames: new Set(["pack-243.test.ts"]) },
  { dir: "packages/crawler", roots: ["test"] },
  { dir: "packages/deploy", roots: ["test"] },
  { dir: "packages/design-system", roots: ["test"] },
  // Measure the process watchdog and HTML scan deadlines without concurrent
  // site builds competing for the same runner's CPU and disk.
  { dir: "packages/engine", roots: ["test"], serialNames: new Set(["desk-run11-243s.test.ts", "desk-run11-244j.test.ts"]) },
  { dir: "packages/grok-plugin", roots: ["test"] },
  { dir: "packages/knowledge", roots: ["test"] },
  { dir: "packages/orchestrator", roots: ["test"] },
  { dir: "packages/qa", roots: ["test"], serialRoots: ["test-serial"] },
  { dir: "packages/templates", roots: ["test"] },
  { dir: "packages/voice", roots: ["test"] },
];

function walkTestFiles(absDir, files) {
  let entries;
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      walkTestFiles(abs, files);
      continue;
    }
    if (entry.isFile() && entry.name.endsWith(".test.ts")) files.push(abs);
  }
}

function collectPackageFiles(pkg) {
  const parallel = [];
  for (const root of pkg.roots) {
    walkTestFiles(path.join(repoRoot, pkg.dir, root), parallel);
  }
  const serial = [];
  for (const root of pkg.serialRoots ?? []) {
    walkTestFiles(path.join(repoRoot, pkg.dir, root), serial);
  }
  const skipNames = pkg.skipNames ?? new Set();
  const keep = (abs) => !skipNames.has(path.basename(abs));
  return {
    parallel: parallel.filter(keep).sort(),
    serial: serial.filter(keep).sort(),
  };
}

function allEntries() {
  const entries = [];
  for (const pkg of PACKAGES) {
    const files = collectPackageFiles(pkg);
    for (const abs of files.parallel) {
      entries.push({ pkg, abs, serial: pkg.serialNames?.has(path.basename(abs)) ?? false });
    }
    for (const abs of files.serial) {
      entries.push({ pkg, abs, serial: true });
    }
  }
  entries.sort((a, b) => a.abs.localeCompare(b.abs));
  return entries;
}

function parsePositiveInt(value, label) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${label} must be a positive integer, received ${value}`);
  }
  return parsed;
}

function shardEntries(entries, shard, shards) {
  return entries.filter((_, index) => index % shards === shard - 1);
}

function verifyPartition(entries, shards) {
  const seen = new Map();
  for (let shard = 1; shard <= shards; shard += 1) {
    for (const entry of shardEntries(entries, shard, shards)) {
      const previous = seen.get(entry.abs);
      if (previous !== undefined) {
        throw new Error(`${entry.abs} is in shard ${previous} and shard ${shard}`);
      }
      seen.set(entry.abs, shard);
    }
  }
  if (seen.size !== entries.length) {
    throw new Error(`shard partition covered ${seen.size} of ${entries.length} files`);
  }
  for (const entry of entries) {
    if (!seen.has(entry.abs)) {
      throw new Error(`${entry.abs} is missing from every shard`);
    }
  }
}

function relativeFromPackage(pkg, abs) {
  return path.relative(path.join(repoRoot, pkg.dir), abs).split(path.sep).join("/");
}

function runNodeTest(pkg, files, extraArgs) {
  if (files.length === 0) return 0;
  const args = ["--experimental-strip-types", ...(pkg.extraArgs ?? []), "--test", ...extraArgs, ...files];
  console.log(`\n== ${pkg.dir} (${files.length} file${files.length === 1 ? "" : "s"}) ==`);
  const result = spawnSync(process.execPath, args, {
    cwd: path.join(repoRoot, pkg.dir),
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) {
    console.error(result.error);
    return 1;
  }
  return result.status ?? 1;
}

function runShard(entries, shard, shards) {
  const selected = shardEntries(entries, shard, shards);
  if (selected.length === 0) {
    throw new Error(`shard ${shard}/${shards} received no test files`);
  }
  console.log(`Running unit shard ${shard}/${shards}: ${selected.length} of ${entries.length} files`);
  for (const entry of selected) {
    console.log(`  ${path.relative(repoRoot, entry.abs).split(path.sep).join("/")}`);
  }

  let failed = 0;
  for (const pkg of PACKAGES) {
    const parallel = selected.filter((entry) => entry.pkg === pkg && !entry.serial).map((entry) => relativeFromPackage(pkg, entry.abs));
    const serial = selected.filter((entry) => entry.pkg === pkg && entry.serial).map((entry) => relativeFromPackage(pkg, entry.abs));
    const parallelStatus = runNodeTest(pkg, parallel, []);
    if (parallelStatus !== 0) failed = parallelStatus;
    const serialStatus = runNodeTest(pkg, serial, ["--test-concurrency=1"]);
    if (serialStatus !== 0) failed = serialStatus;
  }
  return failed;
}

function main() {
  const verifyOnly = process.argv.includes("--verify");
  const listOnly = process.argv.includes("--list");
  const shards = parsePositiveInt(process.env.SHARDS ?? process.argv.find((arg) => arg.startsWith("--shards="))?.slice(9) ?? "4", "SHARDS");
  const entries = allEntries();
  if (entries.length === 0) {
    throw new Error("no unit test files found");
  }
  if (entries.some((entry) => path.basename(entry.abs) === "pack-243.test.ts")) {
    throw new Error("pack-243.test.ts must stay out of the unit shards");
  }
  verifyPartition(entries, shards);

  if (listOnly || verifyOnly) {
    console.log(`unit files: ${entries.length}`);
    for (let shard = 1; shard <= shards; shard += 1) {
      const selected = shardEntries(entries, shard, shards);
      console.log(`shard ${shard}/${shards}: ${selected.length}`);
      if (listOnly) {
        for (const entry of selected) {
          console.log(`  ${path.relative(repoRoot, entry.abs).split(path.sep).join("/")}`);
        }
      }
    }
    return;
  }

  const shard = parsePositiveInt(process.env.SHARD ?? "", "SHARD");
  if (shard > shards) {
    throw new Error(`SHARD ${shard} is outside 1..${shards}`);
  }
  const status = runShard(entries, shard, shards);
  process.exit(status);
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

// Keep a named export so a future check can reuse the same partition.
export { allEntries, shardEntries, verifyPartition };
