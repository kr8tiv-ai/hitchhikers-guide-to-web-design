/**
 * Spec 028. Next actions carry typed targets. Labels never decide the draw.
 * Offline: disposable projects, no Imagine calls.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  approveScene,
  approvedRevisionDigest,
  blueprintNextAction,
  recordSceneCandidates,
  remainingSceneBatchAction,
  remainingSeamBatchAction,
  sceneCandidateRel,
  setBlueprintMode,
  validateBlueprintAction,
  writeDesignLock,
  writeSectionLineup,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-28T12:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-spec-028-engine-"));
}

function project(
  dir: string,
  sections: { id: string; title: string; purpose: string }[],
): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, sections);
}

function approveStill(dir: string, id: string, tag: string): void {
  const rel = sceneCandidateRel(id, 1);
  mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
  writeFileSync(path.join(dir, rel), Buffer.concat([PNG, Buffer.from(tag)]));
  recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
  approveScene(dir, id, rel, WHEN);
}

test("next scene actions keep the section id when the title contains to, an arrow, or a translation", () => {
  const dir = tempDir();
  try {
    project(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "order", title: "How to order", purpose: "Buy" },
      { id: "intro", title: "Intro → Outro", purpose: "Walk" },
      { id: "tienda", title: "Dibujar tienda", purpose: "Shop" },
    ]);
    setBlueprintMode(dir, "quick");
    const hero = blueprintNextAction(dir);
    assert.equal(hero.stage, "imagine");
    assert.equal(hero.action?.kind, "scene");
    assert.equal(hero.action?.kind === "scene" ? hero.action.sectionId : "", "hero");
    assert.equal(hero.action?.mode, "quick");
    assert.equal(hero.action?.variants, 4);
    approveStill(dir, "hero", "hero");

    const order = blueprintNextAction(dir);
    assert.equal(order.action?.kind, "scene");
    assert.equal(order.action?.kind === "scene" ? order.action.sectionId : "", "order");
    assert.match(order.label, /How to order/);
    assert.equal(order.label.includes(" to "), true);
    approveStill(dir, "order", "order");

    const intro = blueprintNextAction(dir);
    assert.equal(intro.action?.kind, "scene");
    assert.equal(intro.action?.kind === "scene" ? intro.action.sectionId : "", "intro");
    assert.match(intro.label, /Intro → Outro/);
    approveStill(dir, "intro", "intro");

    const translated = blueprintNextAction(dir);
    assert.equal(translated.action?.kind, "scene");
    assert.equal(translated.action?.kind === "scene" ? translated.action.sectionId : "", "tienda");
    assert.match(translated.label, /Dibujar tienda/);
  } finally {
    removeTempDir(dir);
  }
});

test("a named transition action keeps from and to, and a remaining batch is explicit", () => {
  const dir = tempDir();
  try {
    project(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "shop", title: "Shop", purpose: "Buy" },
      { id: "visit", title: "Visit", purpose: "Hours" },
    ]);
    setBlueprintMode(dir, "quick");
    approveStill(dir, "hero", "hero");
    const batch = remainingSceneBatchAction(dir);
    assert.equal(batch?.kind, "batch");
    assert.deepEqual(
      batch?.kind === "batch" ? batch.targets.map((target) => (target.kind === "scene" ? target.sectionId : "")) : [],
      ["shop", "visit"],
    );
    approveStill(dir, "shop", "shop");
    approveStill(dir, "visit", "visit");
    const next = blueprintNextAction(dir);
    assert.equal(next.action?.kind, "transition");
    assert.equal(next.action?.kind === "transition" ? next.action.from : "", "hero");
    assert.equal(next.action?.kind === "transition" ? next.action.to : "", "shop");
    assert.equal(next.action?.variants, 1);
    assert.equal(next.action?.resolution, "480p");
    const seams = remainingSeamBatchAction(dir);
    assert.equal(seams?.kind, "batch");
    assert.equal(seams?.kind === "batch" ? seams.targets.length : 0, 2);
  } finally {
    removeTempDir(dir);
  }
});

test("unknown, nonadjacent, duplicate, and stale targets are rejected", () => {
  const dir = tempDir();
  try {
    project(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "shop", title: "Shop", purpose: "Buy" },
      { id: "visit", title: "Visit", purpose: "Hours" },
    ]);
    approveStill(dir, "hero", "hero");
    const next = blueprintNextAction(dir);
    const revision = next.revision;
    assert.equal(typeof revision, "string");
    assert.notEqual(revision, "");
    assert.throws(
      () =>
        validateBlueprintAction(dir, {
          kind: "scene",
          sectionId: "missing",
          mode: "quick",
          variants: 1,
          resolution: "480p",
        }),
      /not in the lineup|unknown/i,
    );
    assert.throws(
      () =>
        validateBlueprintAction(dir, {
          kind: "transition",
          from: "hero",
          to: "visit",
          mode: "quick",
          variants: 1,
          resolution: "480p",
        }),
      /adjacent|seam/i,
    );
    assert.throws(
      () =>
        validateBlueprintAction(dir, {
          kind: "batch",
          targets: [
            { kind: "scene", sectionId: "shop" },
            { kind: "scene", sectionId: "shop" },
          ],
          mode: "quick",
          variants: 2,
          resolution: "480p",
        }),
      /duplicate/i,
    );
    approveStill(dir, "shop", "shop");
    assert.throws(
      () =>
        validateBlueprintAction(
          dir,
          {
            kind: "scene",
            sectionId: "visit",
            mode: "quick",
            variants: 1,
            resolution: "480p",
          },
          { revision },
        ),
      /stale|revision/i,
    );
  } finally {
    removeTempDir(dir);
  }
});

test("a requested transition resolution is allowed until the confirm digest is checked", () => {
  const dir = tempDir();
  try {
    project(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "shop", title: "Shop", purpose: "Buy" },
    ]);
    setBlueprintMode(dir, "quick");
    approveStill(dir, "hero", "hero");
    approveStill(dir, "shop", "shop");
    const requested = {
      kind: "transition" as const,
      from: "hero",
      to: "shop",
      mode: "quick" as const,
      variants: 1,
      resolution: "720p" as const,
    };
    validateBlueprintAction(dir, requested);
    assert.throws(
      () => validateBlueprintAction(dir, requested, { revision: approvedRevisionDigest(dir) }),
      /resolution changed/i,
    );
  } finally {
    removeTempDir(dir);
  }
});
