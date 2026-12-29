/**
 * Spec 036b Part 1. Scene specs, approved references, and prompt wiring.
 * Offline: disposable projects, no paid Imagine or xAI calls.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addSceneCandidateBytes,
  approveScene,
  chooseHandoverFallback,
  ensureSceneSpecs,
  exportBlueprintSpec,
  readSceneSpec,
  sceneSpecHolds,
  verifySceneSpecs,
  writeDesignLock,
  writeSectionLineup,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-29T01:00:00.000Z";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const SCENE_FIELDS = [
  "subject",
  "drivers",
  "cameraCrop",
  "contactPoints",
  "lightDirection",
  "entryPose",
  "exitPose",
  "transitions",
  "fallback",
  "reference",
  "render",
] as const;

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-036b-scene-"));
}

function lockTwo(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open the visit." },
    { id: "path", title: "Path", purpose: "Walk the path." },
  ]);
  for (const id of ["hero", "path"]) {
    const uploaded = addSceneCandidateBytes(dir, id, PNG, ".png");
    approveScene(dir, id, uploaded.file, WHEN);
  }
  chooseHandoverFallback(dir, "hero", "path", WHEN);
}

test("a blueprint fixture writes scene specs with every Part 1 field", () => {
  const dir = tempDir();
  try {
    lockTwo(dir);
    const written = ensureSceneSpecs(dir, { revision: "rev-1" });
    assert.equal(written.length, 2);
    for (const id of ["hero", "path"]) {
      const jsonRel = `spec/scenes/home/${id}.scene.json`;
      const mdRel = `spec/scenes/home/${id}.scene.md`;
      assert.equal(existsSync(path.join(dir, jsonRel)), true, jsonRel);
      assert.equal(existsSync(path.join(dir, mdRel)), true, mdRel);
      const spec = readSceneSpec(dir, "home", id);
      assert.ok(spec);
      for (const field of SCENE_FIELDS) {
        assert.notEqual(spec[field], undefined, field);
      }
      assert.equal(Array.isArray(spec.subject) && spec.subject.length > 0, true);
      assert.equal(typeof spec.subject[0]?.id, "string");
      assert.equal(typeof spec.subject[0]?.description, "string");
      assert.equal(Array.isArray(spec.drivers) && spec.drivers.length > 0, true);
      assert.equal(spec.cameraCrop.desktop !== undefined, true);
      assert.equal(spec.cameraCrop.tablet !== undefined, true);
      assert.equal(spec.cameraCrop.phone !== undefined, true);
      assert.equal(spec.cameraCrop["phone-landscape"] !== undefined, true);
      assert.equal(typeof spec.reference.path, "string");
      assert.equal(
        spec.reference.sha256,
        createHash("sha256").update(readFileSync(path.join(dir, spec.reference.path))).digest("hex"),
      );
      const markdown = readFileSync(path.join(dir, mdRel), "utf8");
      assert.match(markdown, /subject/i);
      assert.match(markdown, /fallback/i);
    }
  } finally {
    removeTempDir(dir);
  }
});

test("export writes the scene spec into the section build prompt", () => {
  const dir = tempDir();
  try {
    lockTwo(dir);
    exportBlueprintSpec(dir);
    const prompt = readFileSync(path.join(dir, "spec", "prompts", "01-hero.md"), "utf8");
    assert.match(prompt, /scene spec/i);
    assert.match(prompt, /spec\/scenes\/home\/hero\.scene\.json/);
    assert.match(prompt, /no interface, no text, no letters, no logos/i);
    assert.match(prompt, /import a hand-made transition clip/i);
  } finally {
    removeTempDir(dir);
  }
});

test("a missing scene spec or a stale reference hash fails", () => {
  const dir = tempDir();
  try {
    lockTwo(dir);
    ensureSceneSpecs(dir, { revision: "rev-1" });
    const jsonPath = path.join(dir, "spec", "scenes", "home", "hero.scene.json");
    const original = readFileSync(jsonPath, "utf8");
    writeFileSync(jsonPath, original.replace(/"sha256": "[0-9a-f]+"/, `"sha256": "${"0".repeat(64)}"`), "utf8");
    const stale = verifySceneSpecs(dir);
    assert.equal(stale.ok, false);
    assert.match(stale.reason, /hash|reference/i);
    writeFileSync(jsonPath, original, "utf8");
    unlinkSync(jsonPath);
    const missing = verifySceneSpecs(dir);
    assert.equal(missing.ok, false);
    assert.match(missing.reason, /missing/i);
    assert.equal(sceneSpecHolds(dir, "home", "hero"), false);
  } finally {
    removeTempDir(dir);
  }
});

test("evidence folder holds spec, approved reference and render for the revision", () => {
  const dir = tempDir();
  try {
    lockTwo(dir);
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    writeFileSync(path.join(dir, "dist", "index.html"), "<!doctype html><html><body><section id=\"hero\"></section></body></html>");
    writeFileSync(path.join(dir, "qa-render.png"), PNG);
    ensureSceneSpecs(dir, {
      revision: "rev-9",
      renders: { hero: "qa-render.png" },
    });
    const folder = path.join(dir, ".hitchhiker", "qa", "scenes", "rev-9", "hero");
    assert.equal(existsSync(path.join(folder, "hero.scene.json")), true);
    const names = readdirSync(folder);
    assert.equal(names.some((name) => name.startsWith("approved.")), true);
    assert.equal(names.some((name) => name.startsWith("render.")), true);
    const spec = readSceneSpec(dir, "home", "hero");
    assert.ok(spec);
    assert.equal(spec.render.path !== "", true);
  } finally {
    removeTempDir(dir);
  }
});

test("ensure keeps authored scene direction when the approved reference is unchanged", () => {
  const dir = tempDir();
  try {
    lockTwo(dir);
    ensureSceneSpecs(dir, { revision: "rev-1" });
    const jsonPath = path.join(dir, "spec", "scenes", "home", "hero.scene.json");
    const spec = readSceneSpec(dir, "home", "hero");
    assert.ok(spec);
    spec.lightDirection = { named: "motivated-cut", azimuth: 40, elevation: 12, intensity: "hard" };
    spec.cameraCrop.desktop = { x: 0.2, y: 0.1, w: 0.6, h: 0.7 };
    writeFileSync(jsonPath, `${JSON.stringify(spec, null, 2)}\n`, "utf8");
    ensureSceneSpecs(dir, { revision: "rev-1" });
    const kept = readSceneSpec(dir, "home", "hero");
    assert.ok(kept);
    assert.equal(kept.lightDirection.named, "motivated-cut");
    assert.equal(kept.lightDirection.azimuth, 40);
    assert.equal(kept.cameraCrop.desktop.x, 0.2);
  } finally {
    removeTempDir(dir);
  }
});

test("a project without blueprints still gets a minimal scene spec from comps and the lineup", () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeSectionLineup(dir, [{ id: "hero", title: "Hero", purpose: "Open" }]);
    mkdirSync(path.join(dir, "reference", "comps", "home"), { recursive: true });
    writeFileSync(path.join(dir, "reference", "comps", "home", "desktop.png"), PNG);
    const written = ensureSceneSpecs(dir, { revision: "rev-plain" });
    assert.equal(written.length >= 1, true);
    const spec = readSceneSpec(dir, "home", "hero");
    assert.ok(spec);
    assert.equal(spec.subject.length > 0, true);
    assert.equal(spec.drivers.length > 0, true);
    assert.equal(typeof spec.fallback.webgl, "string");
  } finally {
    removeTempDir(dir);
  }
});
