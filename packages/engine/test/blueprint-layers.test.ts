/**
 * Production layer manifest, blueprint-as-asset rejection, and export files.
 * No network and no paid Imagine call.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  BLUEPRINT_LAYERS_REL,
  addSceneCandidateBytes,
  approveScene,
  chooseHandoverFallback,
  ensureBlueprintLayers,
  exportBlueprintSpec,
  readBlueprintCache,
  readBlueprintLayers,
  recordSceneCandidates,
  sceneCandidateRel,
  updateSceneLayers,
  validateBlueprintLayers,
  writeDesignLock,
  writeSectionLineup,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-27T12:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-blueprint-layers-"));
}

function writeProject(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
}

function lockScenes(dir: string): void {
  for (const id of ["hero", "path"]) {
    const rel = sceneCandidateRel(id, 1);
    mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
    writeFileSync(path.join(dir, rel), PNG);
    recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
    approveScene(dir, id, rel, WHEN);
  }
  chooseHandoverFallback(dir, "hero", "path", WHEN);
}

test("ensureBlueprintLayers writes live HTML defaults for every section and seam", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    const layers = ensureBlueprintLayers(dir);
    assert.equal(layers.version, 1);
    assert.equal(layers.sections.length, 2);
    assert.equal(layers.sections[0]?.typography.liveHtml, true);
    assert.equal(layers.sections[0]?.typography.source, "brief");
    assert.equal(layers.sections[0]?.ambientVideo.muted, true);
    assert.equal(layers.sections[0]?.cameraAndScroll.engine, "gsap-scrolltrigger");
    assert.equal(layers.sections[0]?.cameraAndScroll.smoothScroll, "lenis");
    assert.equal(layers.sections[0]?.mobile.unpinBelowPx, 768);
    assert.equal(layers.sections[0]?.mobile.minTapTargetPx, 44);
    assert.equal(layers.sections[0]?.mobile.webglOnMobile, "fallback");
    assert.equal(layers.sections[0]?.mobile.singleTicker, "gsap.ticker");
    assert.equal(layers.sections[0]?.mobile.reducedMotionMode, "handover");
    assert.equal(layers.seams[0]?.mobile.unpinBelowPx, 768);
    assert.equal(layers.seams[0]?.from, "hero");
    assert.equal(existsSync(path.join(dir, BLUEPRINT_LAYERS_REL)), true);
    validateBlueprintLayers(dir);
  } finally {
    removeTempDir(dir);
  }
});

test("validateBlueprintLayers rejects a blueprint image used as a production asset", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    lockScenes(dir);
    ensureBlueprintLayers(dir);
    const uploaded = addSceneCandidateBytes(dir, "hero", PNG, ".png");
    const doc = readBlueprintLayers(dir);
    const hero = doc.sections[0];
    assert.ok(hero);
    hero.ambientVideo = {
      enabled: true,
      file: uploaded.file,
      loop: true,
      muted: true,
    };
    writeFileSync(path.join(dir, BLUEPRINT_LAYERS_REL), `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    assert.throws(() => validateBlueprintLayers(dir), /visual truth, not page assets/);
  } finally {
    removeTempDir(dir);
  }
});

test("validateBlueprintLayers rejects an enabled shader with an empty fallback", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    const layers = ensureBlueprintLayers(dir);
    const raw = JSON.parse(readFileSync(path.join(dir, BLUEPRINT_LAYERS_REL), "utf8")) as {
      sections: { shader: { enabled: boolean; fallback: string } }[];
    };
    const first = raw.sections[0];
    assert.ok(first);
    first.shader.enabled = true;
    first.shader.fallback = "";
    writeFileSync(path.join(dir, BLUEPRINT_LAYERS_REL), `${JSON.stringify(raw, null, 2)}\n`, "utf8");
    assert.equal(layers.sections[0]?.shader.enabled, false);
    assert.throws(() => validateBlueprintLayers(dir), /shader without a fallback/);
    const stored = JSON.parse(readFileSync(path.join(dir, BLUEPRINT_LAYERS_REL), "utf8")) as {
      sections: { shader: { enabled: boolean; fallback: string } }[];
    };
    assert.equal(stored.sections[0]?.shader.enabled, true);
    assert.equal(stored.sections[0]?.shader.fallback, "");
  } finally {
    removeTempDir(dir);
  }
});

test("exportBlueprintSpec rejects a malformed layer manifest without rewriting it", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    lockScenes(dir);
    const broken = "{not-json";
    writeFileSync(path.join(dir, BLUEPRINT_LAYERS_REL), broken, "utf8");
    assert.throws(() => exportBlueprintSpec(dir), /not valid JSON/);
    assert.equal(readFileSync(path.join(dir, BLUEPRINT_LAYERS_REL), "utf8"), broken);
    assert.equal(existsSync(path.join(dir, "spec", "LAYERS.json")), false);
  } finally {
    removeTempDir(dir);
  }
});

test("exportBlueprintSpec rejects an enabled shader with an empty fallback before normalizing", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    lockScenes(dir);
    ensureBlueprintLayers(dir);
    const raw = JSON.parse(readFileSync(path.join(dir, BLUEPRINT_LAYERS_REL), "utf8")) as {
      sections: { shader: { enabled: boolean; fallback: string } }[];
    };
    const first = raw.sections[0];
    assert.ok(first);
    first.shader.enabled = true;
    first.shader.fallback = "";
    const stored = `${JSON.stringify(raw, null, 2)}\n`;
    writeFileSync(path.join(dir, BLUEPRINT_LAYERS_REL), stored, "utf8");
    assert.throws(() => exportBlueprintSpec(dir), /shader without a fallback/);
    assert.equal(readFileSync(path.join(dir, BLUEPRINT_LAYERS_REL), "utf8"), stored);
  } finally {
    removeTempDir(dir);
  }
});

test("exportBlueprintSpec writes LAYERS files, prompt checklists, and invalidates when a layer changes", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    lockScenes(dir);
    exportBlueprintSpec(dir);
    assert.equal(existsSync(path.join(dir, "spec", "LAYERS.json")), true);
    assert.equal(existsSync(path.join(dir, "spec", "LAYERS.md")), true);
    const layersMd = readFileSync(path.join(dir, "spec", "LAYERS.md"), "utf8");
    assert.match(layersMd, /never production page assets/);
    assert.match(layersMd, /live HTML/);
    const layersJson = JSON.parse(readFileSync(path.join(dir, "spec", "LAYERS.json"), "utf8")) as {
      sections: { mobile: { unpinBelowPx: number; minTapTargetPx: number; webglOnMobile: string } }[];
    };
    assert.equal(layersJson.sections[0]?.mobile.unpinBelowPx, 768);
    assert.equal(layersJson.sections[0]?.mobile.minTapTargetPx, 44);
    assert.equal(layersJson.sections[0]?.mobile.webglOnMobile, "fallback");
    const stack = readFileSync(path.join(dir, "spec", "STACK.md"), "utf8");
    assert.match(stack, /unpinBelowPx 768/);
    assert.match(stack, /minTapTargetPx 44/);
    assert.match(stack, /webglOnMobile fallback/);
    assert.match(stack, /singleTicker gsap\.ticker/);
    assert.match(stack, /reducedMotionMode handover/);
    assert.match(stack, /LCP at most 2500 ms/);
    assert.match(stack, /CLS at most 0\.1/);
    assert.match(stack, /INP at most 200 ms/);
    const prompt = readFileSync(path.join(dir, "spec", "prompts", "01-hero.md"), "utf8");
    assert.match(prompt, /Layer separation checklist/);
    assert.match(prompt, /Typography: live HTML/);
    assert.match(prompt, /spec\/LAYERS.md/);
    assert.match(prompt, /unpinBelowPx 768/);
    assert.match(prompt, /minTapTargetPx 44/);
    assert.match(prompt, /webglOnMobile fallback/);
    const seam = readFileSync(path.join(dir, "spec", "prompts", "03-hero-to-path.md"), "utf8");
    assert.match(seam, /Seam motion checklist/);
    assert.match(seam, /reducedMotionMode handover/);
    const specPath = path.join(dir, "spec", "SPEC.md");
    writeFileSync(specPath, `${readFileSync(specPath, "utf8")}\n<!-- cache-marker -->\n`, "utf8");
    exportBlueprintSpec(dir);
    assert.match(readFileSync(specPath, "utf8"), /cache-marker/);
    updateSceneLayers(dir, "hero", { glassPanels: { enabled: true } });
    exportBlueprintSpec(dir);
    assert.equal(readFileSync(specPath, "utf8").includes("cache-marker"), false);
    assert.match(readFileSync(path.join(dir, "spec", "prompts", "01-hero.md"), "utf8"), /Glass panels: CSS/);
    assert.equal(readBlueprintCache(dir).exportHash === "", false);
  } finally {
    removeTempDir(dir);
  }
});
