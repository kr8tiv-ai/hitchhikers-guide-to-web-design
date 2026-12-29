/**
 * Spec 034. The packed CLI carries the MIT LICENSE and the README setup notes.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(cliRoot, "..", "..");

test("publishConfig ships LICENSE and README with the packed CLI", () => {
  const manifest = JSON.parse(readFileSync(path.join(cliRoot, "package.json"), "utf8")) as {
    license?: string;
    publishConfig?: { files?: unknown };
  };
  assert.equal(manifest.license, "MIT");
  const files = manifest.publishConfig?.files;
  assert.ok(Array.isArray(files), "publishConfig.files");
  assert.ok(files.includes("LICENSE"), "publishConfig.files must include LICENSE");
  assert.ok(files.includes("README.md"), "publishConfig.files must include README.md");
  const license = readFileSync(path.join(repoRoot, "LICENSE"), "utf8");
  assert.match(license, /^MIT License/);
});

test("npm pack --dry-run lists LICENSE and README after prepack", { timeout: 10 * 60 * 1000 }, () => {
  const packed = spawnSync("npm", ["pack", "--dry-run", "--json"], {
    cwd: cliRoot,
    encoding: "utf8",
    timeout: 10 * 60 * 1000,
    windowsHide: true,
    shell: process.platform === "win32",
  });
  try {
    assert.equal(packed.status, 0, `${packed.stdout}\n${packed.stderr}`);
    const text = `${packed.stdout}\n${packed.stderr}`;
    assert.match(text, /LICENSE/);
    assert.match(text, /README\.md/);
    const start = packed.stdout.indexOf("[");
    const end = packed.stdout.lastIndexOf("]");
    assert.ok(start >= 0 && end > start, packed.stdout);
    const parsed: unknown = JSON.parse(packed.stdout.slice(start, end + 1));
    assert.ok(Array.isArray(parsed) && parsed.length > 0);
    const first = parsed[0] as { files?: Array<{ path?: string }> };
    const names = (first.files ?? []).map((file) => file.path ?? "");
    assert.ok(names.includes("LICENSE"), `dry-run files: ${names.join(", ")}`);
    assert.ok(names.includes("README.md"), `dry-run files: ${names.join(", ")}`);
    assert.match(readFileSync(path.join(repoRoot, "LICENSE"), "utf8"), /^MIT License/);
    assert.match(readFileSync(path.join(repoRoot, "README.md"), "utf8"), /node scripts\/start\.mjs/);
  } finally {
    spawnSync(process.execPath, [path.join(cliRoot, "postpack.mjs")], {
      cwd: cliRoot,
      encoding: "utf8",
      windowsHide: true,
    });
  }
});
