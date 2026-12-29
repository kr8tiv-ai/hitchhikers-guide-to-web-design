/**
 * Spec 034. Try it and Quick start match the start script: Node 22 through
 * current, installed pnpm first, Corepack only when it is present.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function section(markdown: string, heading: string): string {
  const start = markdown.indexOf(heading);
  const end = markdown.indexOf("\n## ", start + heading.length);
  assert.ok(start >= 0, `README is missing ${heading}`);
  assert.ok(end > start, `README is missing the section after ${heading}`);
  return markdown.slice(start, end);
}

test("README Try it and Quick start describe start without requiring Corepack", () => {
  const markdown = readFileSync(path.join(repoRoot, "README.md"), "utf8");
  const tryIt = section(markdown, "## Try it");
  const quick = section(markdown, "## Quick start");
  assert.match(tryIt, /Node\.js 22/);
  assert.match(tryIt, /node scripts\/start\.mjs/);
  assert.match(tryIt, /pnpm/);
  assert.match(tryIt, /Corepack/);
  assert.match(tryIt, /Node\.js 25|Node 25/);
  assert.match(quick, /node scripts\/start\.mjs/);
  assert.match(quick, /pnpm/);
  assert.match(quick, /corepack enable/);
  assert.match(quick, /npm install -g pnpm@10\.32\.1/);
});
