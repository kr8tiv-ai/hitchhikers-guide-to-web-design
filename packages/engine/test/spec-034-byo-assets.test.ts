/**
 * Spec 034. Hand-made scene images and transition clips join the same
 * approval, hash, and export path as generated options. Provenance is imported.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addSceneCandidateBytes,
  addTransitionCandidateBytes,
  approveScene,
  approveTransition,
  exportBlueprintSpec,
  readBlueprints,
  writeDesignLock,
  writeSectionLineup,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-27T12:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const MP4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2, 3, 4]);

function writeProject(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
}

test("imported scenes and clips keep hashes through approval and export", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-spec-034-byo-"));
  try {
    writeProject(dir);
    const hero = addSceneCandidateBytes(dir, "hero", PNG, ".png");
    const later = addSceneCandidateBytes(dir, "path", PNG, ".png");
    assert.equal(hero.provenance, "imported");
    assert.equal(later.provenance, "imported");
    approveScene(dir, "hero", hero.file, WHEN);
    approveScene(dir, "path", later.file, WHEN);
    const clip = addTransitionCandidateBytes(dir, "hero", "path", MP4);
    assert.equal(clip.provenance, "imported");
    approveTransition(dir, "hero", "path", clip.file, WHEN);
    const exported = exportBlueprintSpec(dir);
    const spec = readFileSync(path.join(dir, exported.spec), "utf8");
    const doc = readBlueprints(dir);
    const heroHash = doc.sections[0]?.approved?.sha256 ?? "";
    const pathHash = doc.sections[1]?.approved?.sha256 ?? "";
    const seamHash = doc.seams[0]?.approved?.sha256 ?? "";
    const hashFile = (file: string): string => createHash("sha256").update(readFileSync(file)).digest("hex");
    assert.equal(heroHash, hashFile(path.join(dir, doc.sections[0]?.approved?.file ?? "")));
    assert.equal(pathHash, hashFile(path.join(dir, doc.sections[1]?.approved?.file ?? "")));
    assert.equal(seamHash, hashFile(path.join(dir, doc.seams[0]?.approved?.file ?? "")));
    assert.match(spec, new RegExp(`hero: .* sha256:${heroHash}`));
    assert.match(spec, new RegExp(`path: .* sha256:${pathHash}`));
    assert.match(spec, new RegExp(`hero to path: video .* sha256:${seamHash}`));
    assert.equal(doc.sections[0]?.candidates[0]?.provenance, "imported");
    assert.equal(doc.seams[0]?.candidates[0]?.provenance, "imported");
  } finally {
    removeTempDir(dir);
  }
});

test("a transition import refuses a file that is not an mp4", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-spec-034-clip-"));
  try {
    writeProject(dir);
    const hero = addSceneCandidateBytes(dir, "hero", PNG, ".png");
    const later = addSceneCandidateBytes(dir, "path", PNG, ".png");
    approveScene(dir, "hero", hero.file, WHEN);
    approveScene(dir, "path", later.file, WHEN);
    assert.throws(() => addTransitionCandidateBytes(dir, "hero", "path", PNG), /mp4/i);
    assert.throws(() => addTransitionCandidateBytes(dir, "../hero", "path", MP4), /seam/i);
  } finally {
    removeTempDir(dir);
  }
});
