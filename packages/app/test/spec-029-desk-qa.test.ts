/**
 * Spec 029. Desk copy for V1 route scope, ffmpeg motion warning, and honest compare labels.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addSceneCandidateBytes,
  approveScene,
  approveTransition,
  recordSeamCandidates,
  runCompGate,
  saveQueue,
  transitionCandidateRel,
  writeDesignLock,
  writeSectionLineup,
} from "@hitchhiker/engine";
import { renderBlueprintDesk } from "../src/server/blueprint-desk.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-28T12:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function lockedVideoProject(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-029-desk-"));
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
  const clip = transitionCandidateRel("hero", "path", 1);
  mkdirSync(path.join(dir, "reference", "transitions", "hero-path"), { recursive: true });
  writeFileSync(path.join(dir, clip), Buffer.from("clip"));
  recordSeamCandidates(dir, "hero", "path", [{ file: clip, sha256: "x", prompt: "move" }], "move");
  approveTransition(dir, "hero", "path", clip, WHEN);
  return dir;
}

test("the blueprint desk states the V1 home lineup and route-aware page comps", () => {
  const dir = lockedVideoProject();
  try {
    const html = renderBlueprintDesk(dir, "token");
    assert.match(html, /home page section lineup/i);
    assert.match(html, /route-aware page comps/i);
  } finally {
    removeTempDir(dir);
  }
});

test("a locked video seam warns on the desk when ffmpeg is missing", () => {
  const dir = lockedVideoProject();
  const previous = process.env.PATH;
  process.env.PATH = path.join(dir, "no-ffmpeg-bin");
  mkdirSync(process.env.PATH, { recursive: true });
  try {
    const html = renderBlueprintDesk(dir, "token");
    assert.match(html, /motion unverified: ffmpeg missing/);
  } finally {
    process.env.PATH = previous;
    removeTempDir(dir);
  }
});

test("compare labels show skip and not-applicable instead of a blanket pass", async () => {
  const dir = lockedVideoProject();
  mkdirSync(path.join(dir, "dist"), { recursive: true });
  writeFileSync(
    path.join(dir, "dist", "index.html"),
    `<!doctype html><html><body><section id="hero"><h1>Hero</h1></section><section id="path"><h1>Path</h1></section></body></html>`,
    "utf8",
  );
  mkdirSync(path.join(dir, ".hitchhiker", "prompts"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "prompts", "003.md"),
    ["# hero", "", "Scene blueprint: reference/scenes/hero/approved.png sha256:x", ""].join("\n"),
    "utf8",
  );
  await saveQueue(dir, { items: [{ id: "003", kind: "build", status: "running" }] });
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  try {
    await runCompGate(dir, "003", null, {
      preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
      shoot: async (req) => {
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, png);
        return { width: req.viewport.width, height: req.viewport.height };
      },
      compare: async (req) => {
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, Buffer.from("sheet"));
        return {
          layout: 1,
          palette: 0,
          identityDelta: 0,
          edge: [0, 0, 0, 0, 0, 0],
          width: 320,
          height: 68,
          shotWidth: 1440,
          leftInk: 40,
          rightInk: 40,
        };
      },
      think: async () => ({ faults: [] }),
      heroReview: async () => ({ verdict: "ship", findings: [] }),
      inspectText: async () => ({ hasLiveText: true, bakedOnly: false }),
      ffmpeg: async () => false,
    });
    const html = renderBlueprintDesk(dir, "token");
    assert.match(html, /data-blueprint-compare/);
    assert.match(html, /motion skipped|motion skip/i);
    assert.doesNotMatch(html, /The built sections match the locked blueprints/);
  } finally {
    removeTempDir(dir);
  }
});
