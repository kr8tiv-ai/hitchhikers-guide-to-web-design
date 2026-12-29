#!/usr/bin/env node
/**
 * Split Playwright spec files across CI shards.
 * Playwright's --shard flag keeps a whole file together, and a large file can
 * leave a later shard empty. This helper assigns every *.spec.ts file to
 * exactly one shard, largest files first, so each shard has work.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appDir = path.join(repoRoot, "packages", "app");
const e2eDir = path.join(appDir, "e2e");

function parsePositiveInt(value, label) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${label} must be a positive integer, received ${value}`);
  }
  return parsed;
}

function specFiles() {
  return readdirSync(e2eDir)
    .filter((name) => name.endsWith(".spec.ts"))
    .sort()
    .map((name) => path.join(e2eDir, name));
}

function testWeight(filePath) {
  const source = readFileSync(filePath, "utf8");
  const matches = source.match(/^\s*test(?:\.(?:only|skip|fixme))?\(/gm);
  return Math.max(matches?.length ?? 0, 1);
}

function assignShards(files, shards) {
  const buckets = Array.from({ length: shards }, () => []);
  const loads = Array.from({ length: shards }, () => 0);
  const ranked = [...files].sort((a, b) => {
    const weight = testWeight(b) - testWeight(a);
    return weight !== 0 ? weight : a.localeCompare(b);
  });
  for (const file of ranked) {
    let lightest = 0;
    for (let index = 1; index < shards; index += 1) {
      if (loads[index] < loads[lightest]) lightest = index;
    }
    buckets[lightest].push(file);
    loads[lightest] += testWeight(file);
  }
  for (const bucket of buckets) bucket.sort();
  return { buckets, loads };
}

function verifyPartition(files, buckets) {
  const seen = new Set();
  for (const bucket of buckets) {
    if (bucket.length === 0) {
      throw new Error("a Playwright shard received no spec files");
    }
    for (const file of bucket) {
      if (seen.has(file)) throw new Error(`${file} is in more than one shard`);
      seen.add(file);
    }
  }
  if (seen.size !== files.length) {
    throw new Error(`shard partition covered ${seen.size} of ${files.length} spec files`);
  }
  for (const file of files) {
    if (!seen.has(file)) throw new Error(`${file} is missing from every shard`);
  }
}

function main() {
  const verifyOnly = process.argv.includes("--verify");
  const listOnly = process.argv.includes("--list");
  const shards = parsePositiveInt(process.env.SHARDS ?? "4", "SHARDS");
  const files = specFiles();
  if (files.length === 0) throw new Error("no Playwright spec files found");
  const { buckets, loads } = assignShards(files, shards);
  verifyPartition(files, buckets);

  if (listOnly || verifyOnly) {
    console.log(`playwright spec files: ${files.length}`);
    for (let shard = 1; shard <= shards; shard += 1) {
      const selected = buckets[shard - 1];
      console.log(`shard ${shard}/${shards}: ${selected.length} files, weight ${loads[shard - 1]}`);
      if (listOnly) {
        for (const file of selected) console.log(`  ${path.basename(file)}`);
      }
    }
    return;
  }

  const shard = parsePositiveInt(process.env.SHARD ?? "", "SHARD");
  if (shard > shards) throw new Error(`SHARD ${shard} is outside 1..${shards}`);
  const selected = buckets[shard - 1];
  console.log(`Running Playwright shard ${shard}/${shards}: ${selected.length} files`);
  for (const file of selected) console.log(`  ${path.basename(file)}`);
  const require = createRequire(path.join(appDir, "package.json"));
  const cli = require.resolve("@playwright/test/cli");
  const result = spawnSync(
    process.execPath,
    [cli, "test", ...selected.map((file) => path.basename(file))],
    {
      cwd: appDir,
      stdio: "inherit",
      env: process.env,
    },
  );
  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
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

export { assignShards, specFiles, verifyPartition };
