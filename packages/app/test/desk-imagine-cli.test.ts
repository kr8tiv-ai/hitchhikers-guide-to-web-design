/**
 * Spec 025. The desk attaches the Grok CLI only when that command is on PATH.
 * Browser Imagine stays reachable when the CLI is missing and that path is on.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { deskImagineDeps, setDeskDrawSpawn } from "../src/server/desk-imagine.ts";
import { freeCliSpawn } from "../src/server/section-stills-hook.ts";
import { removeTempDir } from "./remove-temp.ts";

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-desk-imagine-"));
}

function envWithoutGrok(dir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === "path") delete env[key];
  }
  env.PATH = dir;
  return env;
}

test("a missing Grok CLI leaves browser Imagine attached and does not invent a CLI spawn", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "assets", "media.json"),
      `${JSON.stringify({ browser: true, api: true })}\n`,
    );
    const deps = await deskImagineDeps(dir, envWithoutGrok(dir));
    assert.equal(deps.spawn, undefined);
    assert.equal(typeof deps.browserDriver?.submitStill, "function");
    assert.equal(freeCliSpawn(true, envWithoutGrok(dir)), undefined);
  } finally {
    setDeskDrawSpawn(dir, null);
    removeTempDir(dir);
  }
});

test("a missing Grok CLI still attaches a spawn when browser Imagine is off", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "assets", "media.json"),
      `${JSON.stringify({ browser: false, api: true })}\n`,
    );
    const deps = await deskImagineDeps(dir, envWithoutGrok(dir));
    assert.equal(typeof deps.spawn, "function");
    assert.equal(deps.browserDriver, undefined);
    assert.equal(typeof freeCliSpawn(false, envWithoutGrok(dir)), "function");
  } finally {
    removeTempDir(dir);
  }
});

test("an installed desk spawn stays attached when the Grok CLI is missing", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "assets", "media.json"),
      `${JSON.stringify({ browser: true, api: false })}\n`,
    );
    setDeskDrawSpawn(dir, async () => ({ status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null }));
    const deps = await deskImagineDeps(dir, envWithoutGrok(dir));
    assert.equal(typeof deps.spawn, "function");
  } finally {
    setDeskDrawSpawn(dir, null);
    removeTempDir(dir);
  }
});
