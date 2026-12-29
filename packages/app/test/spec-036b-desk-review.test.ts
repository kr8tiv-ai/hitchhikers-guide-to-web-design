/**
 * Spec 036b Part 12. Desk review panel shows four passes and recordings.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addSceneCandidateBytes,
  approveScene,
  chooseHandoverFallback,
  writeDesignLock,
  writeReviewProtocol,
  writeSectionLineup,
} from "@hitchhiker/engine";
import { renderBlueprintDesk } from "../src/server/blueprint-desk.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-29T01:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function lockedProject(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-036b-desk-"));
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  for (const id of ["hero", "path"]) {
    const uploaded = addSceneCandidateBytes(dir, id, PNG, ".png");
    approveScene(dir, id, uploaded.file, WHEN);
  }
  chooseHandoverFallback(dir, "hero", "path", WHEN);
  mkdirSync(path.join(dir, ".hitchhiker", "qa", "review", "rev-1"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "qa", "review", "rev-1", "forward.webm"), Buffer.from("fwd"));
  writeFileSync(path.join(dir, ".hitchhiker", "qa", "review", "rev-1", "reverse.webm"), Buffer.from("rev"));
  writeReviewProtocol(dir, {
    revision: "rev-1",
    motionRequired: true,
    recordings: {
      forward: ".hitchhiker/qa/review/rev-1/forward.webm",
      reverse: ".hitchhiker/qa/review/rev-1/reverse.webm",
    },
    passes: {
      movement: { status: "pending", reason: "Confirm the movement reads before polish." },
      composition: { status: "pending", reason: "Compare the built scene with the approved reference." },
      comprehension: { status: "pending", reason: "Answer the five-second questions." },
      resilience: { status: "pass", reason: "Viewport, scroll, resilience, link, performance, and type gates hold." },
    },
  });
  return dir;
}

test("the desk review panel shows four passes with statuses", () => {
  const dir = lockedProject();
  try {
    const html = renderBlueprintDesk(dir, "token");
    assert.match(html, /data-review-panel/);
    assert.match(html, /data-review-pass="movement"/);
    assert.match(html, /data-review-pass="composition"/);
    assert.match(html, /data-review-pass="comprehension"/);
    assert.match(html, /data-review-pass="resilience"/);
    assert.match(html, /data-review-status="pass"/);
    assert.match(html, /Viewport, scroll, resilience, link, performance, and type gates hold/);
  } finally {
    removeTempDir(dir);
  }
});

test("a revision round shows forward and reverse recordings", () => {
  const dir = lockedProject();
  try {
    const html = renderBlueprintDesk(dir, "token");
    assert.match(html, /data-review-forward/);
    assert.match(html, /data-review-reverse/);
    assert.match(html, /forward\.webm/);
    assert.match(html, /reverse\.webm/);
  } finally {
    removeTempDir(dir);
  }
});

test("the preview before-and-after shows the same forward and reverse recordings", () => {
  const dir = lockedProject();
  try {
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    writeFileSync(path.join(dir, "dist", "index.html"), "<!doctype html><html><body><h1>Still water</h1></body></html>\n", "utf8");
    const html = renderBlueprintDesk(dir, "token");
    assert.match(html, /data-preview-compare/);
    assert.match(html, /data-preview-review-recordings/);
    assert.match(html, /data-preview-review-forward/);
    assert.match(html, /data-preview-review-reverse/);
    assert.doesNotMatch(html, /preview-inspector/);
  } finally {
    removeTempDir(dir);
  }
});
