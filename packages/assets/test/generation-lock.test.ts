/**
 * Draw locks stay valid on Windows and while a live owner is still drawing.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  acquireDrawLock,
  drawLockFile,
  GENERATION_STALE_MS,
  releaseDrawLock,
} from "../src/generation-state.ts";
import { removeTempDir } from "./remove-temp.ts";

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-draw-lock-"));
}

test("drawLockFile never uses a colon or path separator in the lock name", () => {
  const dir = tempDir();
  try {
    const file = drawLockFile(dir, "seam:hero:path");
    const name = path.basename(file);
    assert.equal(name.includes(":"), false);
    assert.equal(name.includes("/"), false);
    assert.equal(name.includes("\\"), false);
    assert.equal(name.endsWith(".lock"), true);
    assert.equal(path.dirname(file), path.join(dir, ".hitchhiker", "assets", "locks"));
  } finally {
    removeTempDir(dir);
  }
});

test("a live owner lock older than the stale window is not stolen", async () => {
  const dir = tempDir();
  try {
    const file = drawLockFile(dir, "scene:hero");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${process.pid}:${Date.now()}:live\n`);
    const aged = new Date(Date.now() - GENERATION_STALE_MS - 5_000);
    utimesSync(file, aged, aged);
    await assert.rejects(() => acquireDrawLock(dir, "scene:hero"), /already in progress/);
    await releaseDrawLock(dir, "scene:hero");
  } finally {
    removeTempDir(dir);
  }
});

test("a dead owner lock can be acquired", async () => {
  const dir = tempDir();
  try {
    const file = drawLockFile(dir, "seam:hero:path");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `2147483646:${Date.now()}:dead\n`);
    await acquireDrawLock(dir, "seam:hero:path");
    await releaseDrawLock(dir, "seam:hero:path");
  } finally {
    removeTempDir(dir);
  }
});
