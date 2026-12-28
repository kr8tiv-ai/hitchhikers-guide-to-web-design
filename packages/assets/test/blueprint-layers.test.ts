/**
 * Ambient production clips and GLB import for blueprint layers.
 * Subscription-first Imagine. No paid REST unless opted in.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  approveScene,
  readBlueprintLayers,
  recordSceneCandidates,
  sceneCandidateRel,
  updateSceneLayers,
  validateBlueprintLayers,
  writeDesignLock,
  writeSectionLineup,
} from "@hitchhiker/engine";
import { generateAmbientAsset, importSceneGlbAsset, quoteAmbientAsset } from "../src/blueprint-generate.ts";
import type { ImagineProvider } from "../src/imagine-provider.ts";
import { readPaidLedger } from "../src/spend-reserve.ts";
import { removeTempDir } from "./remove-temp.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const WHEN = "2026-12-27T12:00:00.000Z";
const GLB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "three-d", "triangle.glb");

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-blueprint-layers-assets-"));
}

function project(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "config.json"), `${JSON.stringify({ imagineBudgetUsd: 5 })}\n`);
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  const rel = sceneCandidateRel("hero", 1);
  mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
  writeFileSync(path.join(dir, rel), PNG);
  recordSceneCandidates(dir, "hero", [{ file: rel, sha256: "x", prompt: "hero" }]);
  approveScene(dir, "hero", rel, WHEN);
}

test("generateAmbientAsset uses the signed-in CLI at $0 and caches by input hash", async () => {
  const dir = tempDir();
  try {
    project(dir);
    const quote = quoteAmbientAsset(dir, "hero");
    assert.equal(quote.usd, 0);
    assert.match(quote.lines.join(" "), /\$0 API cost \(Grok subscription\)/);
    await assert.rejects(() => generateAmbientAsset(dir, "hero", { env: {} }), /Pass --yes|confirm|draw/);
    let fetches = 0;
    const fetchImpl: typeof fetch = async () => {
      fetches += 1;
      throw new Error("paid API must stay off");
    };
    let draws = 0;
    const spawn = async (request: { args: readonly string[] }) => {
      draws += 1;
      const promptFlag = request.args.indexOf("--prompt-file");
      const promptFile = request.args[promptFlag + 1];
      const text = readFileSync(promptFile ?? "", "utf8");
      const dest = /Save the (?:image|video) bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, Buffer.from("ambient-mp4"));
      return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
    };
    const first = await generateAmbientAsset(dir, "hero", {
      confirmed: true,
      spawn,
      fetchImpl,
      env: {},
    });
    assert.equal(first.file, "assets/production/hero-ambient.mp4");
    assert.equal(existsSync(path.join(dir, first.file)), true);
    assert.equal(fetches, 0);
    assert.equal(draws, 1);
    const layers = readBlueprintLayers(dir);
    assert.equal(layers.sections[0]?.ambientVideo.enabled, true);
    assert.equal(layers.sections[0]?.ambientVideo.file, first.file);
    assert.equal(layers.sections[0]?.ambientVideo.sha256, first.sha256);
    assert.equal(layers.sections[0]?.ambientVideo.muted, true);
    validateBlueprintLayers(dir);
    const second = await generateAmbientAsset(dir, "hero", {
      confirmed: true,
      spawn,
      fetchImpl,
      env: {},
    });
    assert.equal(draws, 1);
    assert.equal(second.sha256, first.sha256);
    assert.equal(fetches, 0);
  } finally {
    removeTempDir(dir);
  }
});

test("generateAmbientAsset draws again when the saved request belongs to a different input hash", async () => {
  const dir = tempDir();
  try {
    project(dir);
    let draws = 0;
    let resumes = 0;
    const provider: ImagineProvider = {
      async capabilities() {
        return {
          provider: "grok-cli",
          image: true,
          edit: true,
          video: true,
          lastFrame: false,
          resume: true,
          paid: false,
          detail: "stub",
        };
      },
      async generateImage() {
        throw new Error("ambient uses video");
      },
      async editImage() {
        throw new Error("ambient uses video");
      },
      async generateVideo() {
        draws += 1;
        return { id: `ambient-job-${draws}`, bytes: Buffer.from(`ambient-${draws}`) };
      },
      async resumeJob(id) {
        resumes += 1;
        return { id, kind: "video", status: "done", video: { id, bytes: Buffer.from("stale-ambient") } };
      },
    };
    const first = await generateAmbientAsset(dir, "hero", { confirmed: true, provider, env: {} });
    assert.equal(draws, 1);
    assert.equal(resumes, 0);
    const nextPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);
    const rel = sceneCandidateRel("hero", 2);
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    writeFileSync(path.join(dir, rel), nextPng);
    recordSceneCandidates(dir, "hero", [{ file: rel, sha256: "y", prompt: "hero-2" }]);
    approveScene(dir, "hero", rel, WHEN);
    updateSceneLayers(dir, "hero", { glassPanels: { enabled: true } });
    const second = await generateAmbientAsset(dir, "hero", { confirmed: true, provider, env: {} });
    assert.equal(draws, 2);
    assert.equal(resumes, 0);
    assert.notEqual(second.sha256, first.sha256);
    assert.equal(readFileSync(path.join(dir, second.file), "utf8"), "ambient-2");
  } finally {
    removeTempDir(dir);
  }
});

test("generateAmbientAsset refuses a second paid submit against an unknown reservation", async () => {
  const dir = tempDir();
  try {
    project(dir);
    mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: true })}\n`);
    writeFileSync(path.join(dir, ".hitchhiker", "config.json"), `${JSON.stringify({ imagineBudgetUsd: 50 })}\n`);
    let posts = 0;
    const provider: ImagineProvider = {
      async capabilities() {
        return {
          provider: "api",
          image: true,
          edit: true,
          video: true,
          lastFrame: false,
          resume: true,
          paid: true,
          detail: "paid stub",
        };
      },
      async generateImage() {
        throw new Error("ambient uses video");
      },
      async editImage() {
        throw new Error("ambient uses video");
      },
      async generateVideo() {
        posts += 1;
        throw new Error("paid submit failed before a request id");
      },
      async startVideoJob() {
        posts += 1;
        throw new Error("paid submit failed before a request id");
      },
      async resumeJob() {
        throw new Error("no request id to resume");
      },
    };
    await assert.rejects(
      () => generateAmbientAsset(dir, "hero", { confirmed: true, provider, env: {} }),
      /paid submit failed before a request id/,
    );
    assert.equal(posts, 1);
    const ledger = await readPaidLedger(dir);
    assert.equal(ledger.holds.length, 1);
    assert.equal(ledger.holds[0]?.status, "unknown");
    await assert.rejects(
      () => generateAmbientAsset(dir, "hero", { confirmed: true, provider, env: {} }),
      /already has a paid reservation/,
    );
    assert.equal(posts, 1);
  } finally {
    removeTempDir(dir);
  }
});

test("importSceneGlbAsset copies a GLB into assets/production and records the layer", async () => {
  const dir = tempDir();
  try {
    project(dir);
    const imported = await importSceneGlbAsset(dir, "hero", GLB);
    assert.equal(imported.file, "assets/production/hero.glb");
    assert.equal(existsSync(path.join(dir, imported.file)), true);
    assert.equal(imported.triangles > 0, true);
    const layers = readBlueprintLayers(dir);
    assert.equal(layers.sections[0]?.threeD.enabled, true);
    assert.equal(layers.sections[0]?.threeD.glbFile, imported.file);
    assert.equal(layers.sections[0]?.threeD.sha256, imported.sha256);
    assert.equal((layers.sections[0]?.threeD.fallback ?? "") !== "", true);
  } finally {
    removeTempDir(dir);
  }
});
