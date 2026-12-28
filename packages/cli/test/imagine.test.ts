import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { writeDesignLock, writeSectionLineup } from "@hitchhiker/engine";
import { runImagineCommand } from "../src/commands/imagine.ts";
import { runCli } from "../src/main.ts";
import { removeTempDir } from "./remove-temp.ts";

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-imagine-cli-"));
}

test("hh imagine without a command exits 2", async () => {
  const outcome = await runImagineCommand([]);
  assert.equal(outcome.exitCode, 2);
  assert.match(outcome.stdout, /hh imagine/);
});

test("hh --help lists imagine", async () => {
  const help = await runCli(["--help"]);
  assert.equal(help.exitCode, 0);
  assert.match(help.stdout, /^  hh imagine$/m);
});

test("scene generate without --yes prints the quote and spends nothing", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nLake.\n", "utf8");
    writeDesignLock(dir, "quiet", "2026-12-27T12:00:00.000Z");
    writeSectionLineup(dir, [{ id: "hero", title: "Hero", purpose: "Open" }]);
    const quoted = await runImagineCommand(["scenes", "generate", "--project", dir]);
    assert.equal(quoted.exitCode, 2);
    assert.match(quoted.stdout, /Pass --yes to draw/);
    assert.match(quoted.stdout, /\$0 API cost \(Grok subscription\)/);
    assert.equal(quoted.stdout.includes("xai-"), false);
  } finally {
    removeTempDir(dir);
  }
});

test("status reports an unlocked design", async () => {
  const dir = tempDir();
  try {
    mkdirSync(dir, { recursive: true });
    const status = await runImagineCommand(["status", "--project", dir]);
    assert.equal(status.exitCode, 0);
    assert.match(status.stdout, /DESIGN.md is not locked/);
  } finally {
    removeTempDir(dir);
  }
});

test("hh imagine mode saves studio and status reports the subscription cost", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nLake.\n", "utf8");
    writeDesignLock(dir, "quiet", "2026-12-27T12:00:00.000Z");
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
    ]);
    const saved = await runImagineCommand(["mode", "--project", dir, "--mode", "studio"]);
    assert.equal(saved.exitCode, 0);
    assert.match(saved.stdout, /Mode: studio/);
    const status = await runImagineCommand(["status", "--project", dir]);
    assert.equal(status.exitCode, 0);
    assert.match(status.stdout, /Mode: studio/);
    assert.match(status.stdout, /Total outputs: 11/);
    assert.match(status.stdout, /\$0 API cost \(Grok subscription\)/);
  } finally {
    removeTempDir(dir);
  }
});

test("later section generate refuses until the hero is approved", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nLake.\n", "utf8");
    writeDesignLock(dir, "quiet", "2026-12-27T12:00:00.000Z");
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
    ]);
    const refused = await runImagineCommand(["scenes", "generate", "--project", dir, "--section", "path"]);
    assert.equal(refused.exitCode, 1);
    assert.match(refused.stdout, /Approve the hero scene/);
  } finally {
    removeTempDir(dir);
  }
});
