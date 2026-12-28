/**
 * Content-hash cache and persistent visual identity.
 * No network. Owner uploads and approved files stay on disk.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addOwnerReferenceBytes,
  addSceneCandidateBytes,
  approveScene,
  chooseHandoverFallback,
  exportBlueprintSpec,
  exportCacheHolds,
  installBlueprintBuildQueue,
  exportInputHash,
  fileContentHash,
  invalidateBlueprintCache,
  motionCacheHit,
  motionClipInputHash,
  readBlueprintCache,
  readVisualIdentity,
  rememberExportCache,
  rememberMotionCache,
  rememberSceneCache,
  rememberSeamCache,
  sceneCacheHit,
  sceneCandidateRel,
  sceneInputHash,
  seamCacheHit,
  setBlueprintMode,
  transitionInputHash,
  visualIdentityHash,
  visualIdentityPromptBlock,
  writeDesignLock,
  writeSectionLineup,
  recordSceneCandidates,
  setSeamPrompt,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-27T12:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-blueprint-cache-"));
}

function writeProject(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(
    path.join(dir, "DESIGN.md"),
    "# Design\n\n## Brand idea\n\nA still lake.\n\n## Colors\n\n#112233 and #f4f1ea.\n\n## Image direction\n\nSoft window light on stone.\n\n## Motion\n\nSlow drift.\n",
    "utf8",
  );
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
}

function lockHero(dir: string): void {
  const rel = sceneCandidateRel("hero", 1);
  mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
  writeFileSync(path.join(dir, rel), PNG);
  recordSceneCandidates(dir, "hero", [{ file: rel, sha256: "x", prompt: "hero" }]);
  approveScene(dir, "hero", rel, WHEN);
}

test("hero approval writes visual-identity.json and a reload reads the same hash", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    lockHero(dir);
    const file = path.join(dir, ".hitchhiker", "visual-identity.json");
    assert.equal(existsSync(file), true);
    const first = readVisualIdentity(dir);
    assert.equal(first?.sourceHeroFile, "reference/scenes/hero/approved.png");
    assert.equal(first?.lighting.includes("Soft window light") || first?.lighting.includes("locked hero"), true);
    assert.equal(first?.palette.includes("#112233"), true);
    assert.equal(typeof first?.camera, "string");
    assert.equal(typeof first?.materials, "string");
    assert.equal(typeof first?.motion, "string");
    assert.equal(typeof first?.texture, "string");
    assert.equal(typeof first?.contrast, "string");
    const again = readVisualIdentity(dir);
    assert.equal(again?.sha256, first?.sha256);
    assert.equal(visualIdentityHash(dir), first?.sha256);
    assert.match(visualIdentityPromptBlock(dir), /visual-identity\.json/);
    assert.match(visualIdentityPromptBlock(dir), /#112233/);
  } finally {
    removeTempDir(dir);
  }
});

test("scene, seam, motion, and export hashes change when identity or mode changes", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    lockHero(dir);
    const scene = sceneInputHash({
      projectDir: dir,
      mode: "quick",
      model: "grok-imagine-image",
      prompt: "scene",
      sources: ["reference/scenes/hero/approved.png"],
      index: 1,
    });
    const seam = transitionInputHash({
      projectDir: dir,
      mode: "quick",
      model: "grok-imagine-video-1.5",
      prompt: "move",
      fromFile: "reference/scenes/hero/approved.png",
      toFile: "reference/scenes/path/approved.png",
      fromSha: "aaa",
      toSha: "bbb",
      resolution: "480p",
      index: 1,
    });
    const motion = motionClipInputHash({
      projectDir: dir,
      prompt: "clip",
      sourceFile: "reference/scenes/hero/approved.png",
      model: "grok-imagine-video-1.5-lite",
      seconds: 6,
      resolution: "480p",
      mode: "quick",
    });
    const exported = exportInputHash({
      projectDir: dir,
      mode: "quick",
      designSha: fileContentHash(dir, "DESIGN.md"),
      scenes: [{ id: "hero", sha256: "hero" }],
      seams: [{ from: "hero", to: "path", sha256: "seam", kind: "handover", prompt: "slow drift" }],
    });
    setBlueprintMode(dir, "studio");
    assert.notEqual(
      sceneInputHash({
        projectDir: dir,
        mode: "studio",
        model: "grok-imagine-image",
        prompt: "scene",
        sources: ["reference/scenes/hero/approved.png"],
        index: 1,
      }),
      scene,
    );
    assert.notEqual(
      transitionInputHash({
        projectDir: dir,
        mode: "studio",
        model: "grok-imagine-video-1.5",
        prompt: "move",
        fromFile: "reference/scenes/hero/approved.png",
        toFile: "reference/scenes/path/approved.png",
        fromSha: "aaa",
        toSha: "bbb",
        resolution: "480p",
        index: 1,
      }),
      seam,
    );
    assert.notEqual(
      motionClipInputHash({
        projectDir: dir,
        prompt: "clip",
        sourceFile: "reference/scenes/hero/approved.png",
        model: "grok-imagine-video-1.5-lite",
        seconds: 6,
        resolution: "480p",
        mode: "studio",
      }),
      motion,
    );
    assert.notEqual(
      exportInputHash({
        projectDir: dir,
        mode: "studio",
        designSha: fileContentHash(dir, "DESIGN.md"),
        scenes: [{ id: "hero", sha256: "hero" }],
        seams: [{ from: "hero", to: "path", sha256: "seam", kind: "handover", prompt: "slow drift" }],
      }),
      exported,
    );
    assert.notEqual(
      exportInputHash({
        projectDir: dir,
        mode: "quick",
        designSha: fileContentHash(dir, "DESIGN.md"),
        scenes: [{ id: "hero", sha256: "hero" }],
        seams: [{ from: "hero", to: "path", sha256: "seam", kind: "handover", prompt: "warmer rim light" }],
      }),
      exported,
    );
  } finally {
    removeTempDir(dir);
  }
});

test("cache hits skip unchanged artifacts and invalidation stays downstream", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    const heroRel = "reference/scenes/hero/option-1.png";
    const pathRel = "reference/scenes/path/option-1.png";
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    mkdirSync(path.join(dir, "reference", "scenes", "path"), { recursive: true });
    writeFileSync(path.join(dir, heroRel), PNG);
    writeFileSync(path.join(dir, pathRel), PNG);
    rememberSceneCache(dir, "hero", 1, "hero-hash");
    rememberSceneCache(dir, "path", 1, "path-hash");
    rememberSeamCache(dir, "hero", "path", 1, "seam-hash");
    rememberMotionCache(dir, "/:hero", "motion-hash");
    rememberExportCache(dir, "export-hash");
    mkdirSync(path.join(dir, "reference", "transitions", "hero-path"), { recursive: true });
    writeFileSync(path.join(dir, "reference", "transitions", "hero-path", "option-1.mp4"), Buffer.from("clip"));
    mkdirSync(path.join(dir, "reference", "comps", "home", "motion"), { recursive: true });
    writeFileSync(path.join(dir, "reference", "comps", "home", "motion", "hero.mp4"), Buffer.from("clip"));
    assert.equal(sceneCacheHit(dir, "hero", 1, "hero-hash", heroRel), true);
    assert.equal(sceneCacheHit(dir, "path", 1, "path-hash", pathRel), true);
    assert.equal(seamCacheHit(dir, "hero", "path", 1, "seam-hash", "reference/transitions/hero-path/option-1.mp4"), true);
    assert.equal(motionCacheHit(dir, "/:hero", "motion-hash", "reference/comps/home/motion/hero.mp4"), true);
    invalidateBlueprintCache(dir, { scenes: ["path"], seams: ["hero-path"], exported: true });
    const cache = readBlueprintCache(dir);
    assert.equal(cache.scenes["hero:1"], "hero-hash");
    assert.equal(cache.scenes["path:1"], undefined);
    assert.equal(cache.seams["hero-path:1"], undefined);
    assert.equal(cache.motion["/:hero"], "motion-hash");
    assert.equal(cache.exportHash, "");
    assert.equal(sceneCacheHit(dir, "hero", 1, "hero-hash", heroRel), true);
    assert.equal(sceneCacheHit(dir, "path", 1, "path-hash", pathRel), false);
  } finally {
    removeTempDir(dir);
  }
});

test("cache invalidation never deletes owner uploads or approved candidates", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    addOwnerReferenceBytes(dir, "mood.png", PNG, "inspiration", "soft light");
    const uploaded = addSceneCandidateBytes(dir, "hero", PNG, ".png");
    approveScene(dir, "hero", uploaded.file, WHEN);
    const approved = path.join(dir, "reference", "scenes", "hero", "approved.png");
    const upload = path.join(dir, uploaded.file);
    const owner = path.join(dir, "references", "mood.png");
    const beforeApproved = readFileSync(approved);
    const beforeUpload = readFileSync(upload);
    const beforeOwner = readFileSync(owner);
    rememberSceneCache(dir, "hero", 1, "hero-hash");
    rememberExportCache(dir, "export-hash");
    invalidateBlueprintCache(dir, {
      scenes: ["hero", "path"],
      seams: ["hero-path"],
      motion: true,
      exported: true,
    });
    setBlueprintMode(dir, "cinematic");
    assert.equal(existsSync(approved), true);
    assert.equal(existsSync(upload), true);
    assert.equal(existsSync(owner), true);
    assert.deepEqual(readFileSync(approved), beforeApproved);
    assert.deepEqual(readFileSync(upload), beforeUpload);
    assert.deepEqual(readFileSync(owner), beforeOwner);
    assert.equal(readVisualIdentity(dir)?.sourceHeroSha256.length, 64);
  } finally {
    removeTempDir(dir);
  }
});

test("a second export skips a rewrite when the locked inputs are unchanged", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    lockHero(dir);
    const pathRel = sceneCandidateRel("path", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "path"), { recursive: true });
    writeFileSync(path.join(dir, pathRel), PNG);
    recordSceneCandidates(dir, "path", [{ file: pathRel, sha256: "x", prompt: "path" }]);
    approveScene(dir, "path", pathRel, WHEN);
    chooseHandoverFallback(dir, "hero", "path", WHEN);
    exportBlueprintSpec(dir);
    const specPath = path.join(dir, "spec", "SPEC.md");
    writeFileSync(specPath, `${readFileSync(specPath, "utf8")}\n<!-- cache-marker -->\n`, "utf8");
    exportBlueprintSpec(dir);
    assert.match(readFileSync(specPath, "utf8"), /cache-marker/);
    setBlueprintMode(dir, "studio");
    mkdirSync(path.join(dir, ".hitchhiker", "prompts"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "prompts", "001.md"), "# Home\n\nRequirements: REQ-ART-DIRECTION\n", "utf8");
    installBlueprintBuildQueue(dir);
    exportBlueprintSpec(dir);
    assert.equal(readFileSync(specPath, "utf8").includes("cache-marker"), false);
    assert.match(readFileSync(specPath, "utf8"), /visual-identity\.json/);
  } finally {
    removeTempDir(dir);
  }
});

test("a missing STACK.md makes the export cache miss and regenerates the file", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    lockHero(dir);
    const pathRel = sceneCandidateRel("path", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "path"), { recursive: true });
    writeFileSync(path.join(dir, pathRel), PNG);
    recordSceneCandidates(dir, "path", [{ file: pathRel, sha256: "x", prompt: "path" }]);
    approveScene(dir, "path", pathRel, WHEN);
    chooseHandoverFallback(dir, "hero", "path", WHEN);
    exportBlueprintSpec(dir);
    const cache = readBlueprintCache(dir);
    assert.equal(exportCacheHolds(dir, cache.exportHash), true);
    rmSync(path.join(dir, "spec", "STACK.md"));
    assert.equal(exportCacheHolds(dir, cache.exportHash), false);
    exportBlueprintSpec(dir);
    const stack = readFileSync(path.join(dir, "spec", "STACK.md"), "utf8");
    assert.equal(stack.trim() === "", false);
    assert.match(stack, /GSAP/);
    assert.equal(exportCacheHolds(dir, readBlueprintCache(dir).exportHash), true);
  } finally {
    removeTempDir(dir);
  }
});

test("editing a seam motion note changes the export hash", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    lockHero(dir);
    const pathRel = sceneCandidateRel("path", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "path"), { recursive: true });
    writeFileSync(path.join(dir, pathRel), PNG);
    recordSceneCandidates(dir, "path", [{ file: pathRel, sha256: "x", prompt: "path" }]);
    approveScene(dir, "path", pathRel, WHEN);
    chooseHandoverFallback(dir, "hero", "path", WHEN);
    exportBlueprintSpec(dir);
    const specPath = path.join(dir, "spec", "SPEC.md");
    writeFileSync(specPath, `${readFileSync(specPath, "utf8")}\n<!-- cache-marker -->\n`, "utf8");
    setSeamPrompt(dir, "hero", "path", "Hold on the lake, then ease into the path.");
    exportBlueprintSpec(dir);
    assert.equal(readFileSync(specPath, "utf8").includes("cache-marker"), false);
  } finally {
    removeTempDir(dir);
  }
});
