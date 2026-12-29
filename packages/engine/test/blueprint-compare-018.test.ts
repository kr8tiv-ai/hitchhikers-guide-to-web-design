/**
 * Spec 018: locked scene and seam blueprints, 7-dimension scoring, and a
 * bounded repair loop. Shoots, reviews, and the preview are fakes.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addSceneCandidateBytes,
  approveScene,
  approveTransition,
  loadQueue,
  readBlueprintCompareReport,
  recordSeamCandidates,
  runCompGate,
  saveQueue,
  transitionCandidateRel,
  writeDesignLock,
  writeSectionLineup,
  type CompFixTurn,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-28T12:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-018-compare-"));
}

function writePrompt(dir: string, id: string, sectionId: string): void {
  const folder = path.join(dir, ".hitchhiker", "prompts");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, `${id}.md`),
    [`# ${sectionId}`, "", "Build this section as live HTML, CSS, and motion.", `Scene blueprint: reference/scenes/${sectionId}/approved.png sha256:x`, ""].join(
      "\n",
    ),
    "utf8",
  );
}

function lockHero(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [{ id: "hero", title: "Hero", purpose: "Open" }]);
  const uploaded = addSceneCandidateBytes(dir, "hero", PNG, ".png");
  approveScene(dir, "hero", uploaded.file, WHEN);
  mkdirSync(path.join(dir, "dist"), { recursive: true });
  writeFileSync(
    path.join(dir, "dist", "index.html"),
    `<!doctype html><html><body><section id="hero"><h1>Still water at the lake</h1><p>Walk the quiet path.</p></section></body></html>`,
    "utf8",
  );
}

function cleanScores() {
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
}

async function queueItem(dir: string, id: string): Promise<void> {
  await saveQueue(dir, { items: [{ id, kind: "build", status: "running" }] });
}

test("a locked scene that matches the blueprint and identity passes all 7 dimensions in 0 repair rounds", async () => {
  const dir = tempDir();
  lockHero(dir);
  writePrompt(dir, "003", "hero");
  await queueItem(dir, "003");
  const views: string[] = [];
  const viewports: string[] = [];
  try {
    const gate = await runCompGate(dir, "003", null, {
      now: () => new Date(WHEN),
      preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
      shoot: async (req) => {
        views.push(req.view);
        viewports.push(`${req.viewport.width}x${req.viewport.height}`);
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, PNG);
        return { width: req.viewport.width, height: req.viewport.height };
      },
      compare: async (req) => {
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, Buffer.from("sheet"));
        assert.ok((req.identityPalette ?? []).length > 0);
        return cleanScores();
      },
      think: async () => ({ faults: [] }),
      heroReview: async () => ({ verdict: "ship", findings: [] }),
    });
    assert.equal(gate.status, "clean");
    assert.equal(gate.roundsUsed, 0);
    assert.deepEqual(views, ["desktop", "mobile"]);
    assert.deepEqual(viewports, ["1440x900", "390x844"]);
    const report = readBlueprintCompareReport(dir, "003");
    assert.ok(report);
    assert.equal(report?.clean, true);
    assert.equal(report?.repairRounds, 0);
    assert.equal(report?.dimensions.composition, "pass");
    assert.equal(report?.dimensions.spacing, "pass");
    assert.equal(report?.dimensions.typography, "pass");
    assert.equal(report?.dimensions.lighting, "pass");
    assert.equal(report?.dimensions.color, "pass");
    assert.equal(report?.dimensions.motion, "not-applicable");
    assert.equal(report?.dimensions.responsiveness, "pass");
    assert.equal((await loadQueue(dir))?.pause, undefined);
  } finally {
    removeTempDir(dir);
  }
});

test("a palette, layout, and responsiveness miss repairs on round 1, then pauses after round 2", async () => {
  const dir = tempDir();
  lockHero(dir);
  writePrompt(dir, "003", "hero");
  await queueItem(dir, "003");
  const reruns: CompFixTurn[] = [];
  let compares = 0;
  try {
    const repaired = await runCompGate(dir, "003", null, {
      now: () => new Date(WHEN),
      preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
      shoot: async (req) => {
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, PNG);
        return { width: req.viewport.width, height: req.viewport.height };
      },
      compare: async (req) => {
        compares += 1;
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, Buffer.from("sheet"));
        if (compares <= 2) {
          return {
            ...cleanScores(),
            layout: req.view === "mobile" ? 0.1 : 0.2,
            palette: 40,
            identityDelta: 40,
          };
        }
        return cleanScores();
      },
      think: async () => ({ faults: [] }),
      heroReview: async () => ({ verdict: "ship", findings: [] }),
      rerun: async (turn) => {
        reruns.push(turn);
      },
    });
    assert.equal(repaired.status, "clean");
    assert.equal(repaired.roundsUsed, 1);
    assert.equal(reruns.length, 1);
    assert.match(reruns[0]?.text ?? "", /Repair only section hero/);
    assert.match(reruns[0]?.text ?? "", /Failing dimensions:/);
    assert.match(reruns[0]?.text ?? "", /color/);
    assert.match(reruns[0]?.text ?? "", /composition|responsiveness/);
    assert.match(reruns[0]?.text ?? "", /Composite:/);
    assert.equal(reruns[0]?.sectionId, "hero");

    compares = 0;
    reruns.length = 0;
    await queueItem(dir, "003");
    const paused = await runCompGate(dir, "003", null, {
      now: () => new Date(WHEN),
      preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
      shoot: async (req) => {
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, PNG);
        return { width: req.viewport.width, height: req.viewport.height };
      },
      compare: async (req) => {
        compares += 1;
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, Buffer.from("sheet"));
        return { ...cleanScores(), layout: 0.1, palette: 40, identityDelta: 40 };
      },
      think: async () => ({ faults: [] }),
      heroReview: async () => ({ verdict: "ship", findings: [] }),
      rerun: async (turn) => {
        reruns.push(turn);
      },
    });
    assert.equal(paused.status, "paused");
    assert.equal(reruns.length, 2);
    assert.equal(compares, 6);
    const queue = await loadQueue(dir);
    assert.equal(queue?.pause?.reason, "comp-mismatch");
    const report = readBlueprintCompareReport(dir, "003");
    assert.equal(report?.clean, false);
    assert.equal(report?.repairRounds, 2);
    assert.match(report?.ownerReview ?? "", /does not match the locked blueprint/);
    assert.ok((report?.composites.length ?? 0) > 0);
    assert.equal(report?.dimensions.color, "fail");
    const saved = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "qa", "blueprint-compare-003.json"), "utf8")) as {
      ownerReview: string;
    };
    assert.match(saved.ownerReview, /owner|Review|blueprint/i);
  } finally {
    removeTempDir(dir);
  }
});

test("a setup prompt skips even when locked scenes exist", async () => {
  const dir = tempDir();
  lockHero(dir);
  mkdirSync(path.join(dir, ".hitchhiker", "prompts"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "prompts", "001.md"),
    ["# Set up the project", "", "## Task", "", "Requirements: REQ-STACK", "", "## Notes", "", "Done.", ""].join("\n"),
    "utf8",
  );
  await queueItem(dir, "001");
  let shots = 0;
  try {
    const gate = await runCompGate(dir, "001", null, {
      preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
      shoot: async (req) => {
        shots += 1;
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, PNG);
        return { width: req.viewport.width, height: req.viewport.height };
      },
      compare: async () => cleanScores(),
      think: async () => ({ faults: [] }),
    });
    assert.equal(gate.status, "skipped");
    assert.equal(shots, 0);
    assert.equal(readBlueprintCompareReport(dir, "001"), null);
  } finally {
    removeTempDir(dir);
  }
});

test("rendered live text passes typography when the built shell has no words", async () => {
  const dir = tempDir();
  lockHero(dir);
  writeFileSync(path.join(dir, "dist", "index.html"), `<!doctype html><html><body><div id="root"></div></body></html>`, "utf8");
  writePrompt(dir, "003", "hero");
  await queueItem(dir, "003");
  try {
    const gate = await runCompGate(dir, "003", null, {
      now: () => new Date(WHEN),
      preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
      shoot: async (req) => {
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, PNG);
        return { width: req.viewport.width, height: req.viewport.height };
      },
      compare: async (req) => {
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, Buffer.from("sheet"));
        return cleanScores();
      },
      inspectText: async (req) => {
        assert.equal(req.sectionId, "hero");
        return { hasLiveText: true, bakedOnly: false };
      },
      think: async () => ({ faults: [] }),
      heroReview: async () => ({ verdict: "ship", findings: [] }),
    });
    assert.equal(gate.status, "clean");
    assert.equal(readBlueprintCompareReport(dir, "003")?.dimensions.typography, "pass");
  } finally {
    removeTempDir(dir);
  }
});

test("a locked seam records only that transition", async () => {
  const dir = tempDir();
  lockHero(dir);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  const pathScene = addSceneCandidateBytes(dir, "path", PNG, ".png");
  approveScene(dir, "path", pathScene.file, WHEN);
  const clip = transitionCandidateRel("hero", "path", 1);
  mkdirSync(path.join(dir, "reference", "transitions", "hero-path"), { recursive: true });
  writeFileSync(path.join(dir, clip), Buffer.from("clip"));
  recordSeamCandidates(dir, "hero", "path", [{ file: clip, sha256: "x", prompt: "move" }], "move");
  approveTransition(dir, "hero", "path", clip, WHEN);
  writePrompt(dir, "003", "hero");
  await queueItem(dir, "003");
  const recorded: Array<{ sectionId?: string; toSectionId?: string }> = [];
  try {
    const gate = await runCompGate(dir, "003", null, {
      now: () => new Date(WHEN),
      preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
      shoot: async (req) => {
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, PNG);
        return { width: req.viewport.width, height: req.viewport.height };
      },
      compare: async (req) => {
        mkdirSync(path.dirname(req.out), { recursive: true });
        writeFileSync(req.out, Buffer.from("sheet"));
        return cleanScores();
      },
      think: async () => ({ faults: [] }),
      heroReview: async () => ({ verdict: "ship", findings: [] }),
      ffmpeg: async () => true,
      recordMotion: async (req) => {
        recorded.push(req);
        mkdirSync(req.outDir, { recursive: true });
        const video = path.join(req.outDir, "recorded.webm");
        writeFileSync(video, Buffer.from("video"));
        return { video };
      },
      extractFrames: async (_video, outDir) => {
        mkdirSync(outDir, { recursive: true });
        const frame = path.join(outDir, "frame-01.png");
        writeFileSync(frame, PNG);
        return [frame];
      },
      contactSheet: async (_frames, out) => {
        mkdirSync(path.dirname(out), { recursive: true });
        writeFileSync(out, Buffer.from("sheet"));
      },
    });
    assert.equal(gate.status, "clean");
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0]?.sectionId, "hero");
    assert.equal(recorded[0]?.toSectionId, "path");
  } finally {
    removeTempDir(dir);
  }
});

test("legacy comps still run when blueprints.json has no locked scenes", async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, ".hitchhiker", "prompts"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "prompts", "001.md"),
    ["# Set up the project", "", "## Task", "", "Requirements: REQ-STACK", "", "## Notes", "", "Done.", ""].join("\n"),
    "utf8",
  );
  await queueItem(dir, "001");
  try {
    const gate = await runCompGate(dir, "001", null, {
      preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
    });
    assert.equal(gate.status, "skipped");
  } finally {
    removeTempDir(dir);
  }
});
