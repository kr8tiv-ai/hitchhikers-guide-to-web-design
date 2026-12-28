/**
 * Scene and transition blueprint state, lineup, references, and export.
 * No network and no paid Imagine call.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  BLUEPRINTS_REL,
  addOwnerReferenceBytes,
  addSceneCandidateBytes,
  approveScene,
  approveTransition,
  assertReadyForSceneGeneration,
  blueprintsReadyForExport,
  chooseHandoverFallback,
  ensureSectionLineup,
  removeLineupSection,
  estimateSceneBatch,
  estimateTransitionBatch,
  exportBlueprintSpec,
  installBlueprintBuildQueue,
  listOwnerReferences,
  plannedBlueprintOutputs,
  preflightBlueprintPlan,
  rankedOwnerReferenceFiles,
  readBlueprints,
  readVisualIdentity,
  setBlueprintExplore,
  setBlueprintMode,
  recordSceneCandidates,
  recordSeamCandidates,
  sceneCandidateRel,
  sceneSourcesFor,
  sectionsForSceneDraw,
  transitionCandidateRel,
  writeDesignLock,
  writeSectionLineup,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-27T12:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-blueprints-"));
}

function writeProject(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "sitemap.md"),
    "# Sitemap\n\n## Primary\n\n- Home at /\n  - still water\n  - the path\n  - the shore\n",
    "utf8",
  );
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
}

test("scene generation refuses until DESIGN.md is locked and the lineup exists", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    assert.throws(() => assertReadyForSceneGeneration(dir), /Lock DESIGN.md/);
    writeDesignLock(dir, "quiet", WHEN);
    const lineup = ensureSectionLineup(dir);
    assert.equal(lineup.length, 3);
    assert.equal(lineup[0]?.id, "still-water");
    assertReadyForSceneGeneration(dir);
  } finally {
    removeTempDir(dir);
  }
});

test("owner references keep inspiration and verbatim roles", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    addOwnerReferenceBytes(dir, "mood.png", PNG, "inspiration", "soft light");
    addOwnerReferenceBytes(dir, "bottle.png", PNG, "verbatim", "the real bottle");
    const rows = listOwnerReferences(dir);
    assert.equal(rows.length, 2);
    assert.deepEqual(rankedOwnerReferenceFiles(dir), ["references/bottle.png", "references/mood.png"]);
    const index = JSON.parse(readFileSync(path.join(dir, "references", "index.json"), "utf8")) as {
      images: { role: string }[];
    };
    assert.equal(index.images.some((row) => row.role === "verbatim"), true);
  } finally {
    removeTempDir(dir);
  }
});

test("approving a scene never happens on its own, and later scenes take the hero as source 1", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    writeDesignLock(dir, "quiet", WHEN);
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
    ]);
    addOwnerReferenceBytes(dir, "mood.png", PNG, "inspiration");
    const first = sceneCandidateRel("hero", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    writeFileSync(path.join(dir, first), PNG);
    recordSceneCandidates(dir, "hero", [{ file: first, sha256: "x", prompt: "hero" }]);
    const before = readBlueprints(dir);
    assert.equal(before.sections[0]?.approved, undefined);
    approveScene(dir, "hero", first, WHEN);
    const sources = sceneSourcesFor(dir, "path");
    assert.equal(sources[0], "reference/scenes/hero/approved.png");
    assert.equal(sources.includes("references/mood.png"), true);
    assert.equal(sources.length <= 5, true);
    assert.deepEqual(
      sectionsForSceneDraw(dir).map((section) => section.id),
      ["path"],
    );
    assert.deepEqual(
      sectionsForSceneDraw(dir, "hero").map((section) => section.id),
      ["hero"],
    );
  } finally {
    removeTempDir(dir);
  }
});

test("export waits for every scene and seam, then writes the Grok Build package", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    writeDesignLock(dir, "quiet", WHEN);
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
    ]);
    for (const id of ["hero", "path"]) {
      const rel = sceneCandidateRel(id, 1);
      mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
      writeFileSync(path.join(dir, rel), PNG);
      recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
      approveScene(dir, id, rel, WHEN);
    }
    assert.equal(blueprintsReadyForExport(dir), false);
    const clip = transitionCandidateRel("hero", "path", 1);
    mkdirSync(path.join(dir, "reference", "transitions", "hero-path"), { recursive: true });
    writeFileSync(path.join(dir, clip), Buffer.from("clip"));
    recordSeamCandidates(dir, "hero", "path", [{ file: clip, sha256: "x", prompt: "move" }], "move");
    approveTransition(dir, "hero", "path", clip, WHEN);
    assert.equal(blueprintsReadyForExport(dir), true);
    const exported = exportBlueprintSpec(dir);
    const spec = readFileSync(path.join(dir, exported.spec), "utf8");
    const stack = readFileSync(path.join(dir, exported.stack), "utf8");
    const prompt = readFileSync(path.join(dir, exported.prompts[0] ?? ""), "utf8");
    assert.match(spec, /visual and motion blueprints/);
    assert.match(spec, /grok-4.7/);
    assert.match(spec, /xhigh/);
    assert.match(stack, /GSAP/);
    assert.match(stack, /ScrollTrigger/);
    assert.match(stack, /Lenis/);
    assert.match(stack, /prefers-reduced-motion/);
    assert.match(stack, /Core Web Vitals/);
    assert.match(prompt, /reference\/scenes\/hero\/approved.png/);
    assert.match(prompt, /Visual identity/);
    assert.match(spec, /Visual identity/);
    assert.match(prompt, /never|not a background|Do not use the blueprint as a background image/);
    assert.equal(spec.includes("xai-"), false);
    assert.equal(readFileSync(path.join(dir, BLUEPRINTS_REL), "utf8").includes("XAI_API_KEY"), false);
    mkdirSync(path.join(dir, ".hitchhiker", "prompts"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "prompts", "001.md"),
      "# 001 Home\n\nRequirements: REQ-ART-DIRECTION\n\nBuild the home page.\n",
      "utf8",
    );
    const queued = installBlueprintBuildQueue(dir);
    assert.deepEqual(queued, ["001"]);
    const buildPrompt = readFileSync(path.join(dir, ".hitchhiker", "prompts", "001.md"), "utf8");
    assert.match(buildPrompt, /Blueprint handoff/);
    assert.match(buildPrompt, /Requirements: REQ-ART-DIRECTION/);
    assert.match(buildPrompt, /spec\/SPEC.md/);
    assert.match(buildPrompt, /<!-- hh:blueprint-handoff:start -->/);
    assert.match(buildPrompt, /<!-- hh:blueprint-handoff:end -->/);
    assert.match(buildPrompt, /spec\/prompts\/01-hero.md/);
    writeFileSync(
      path.join(dir, ".hitchhiker", "prompts", "001.md"),
      [
        "---",
        "id: 001",
        "title: Home",
        "---",
        "",
        "# Home",
        "",
        "## Site Brief",
        "",
        "Book a visit.",
        "",
        "## Task",
        "",
        "Prompt 001. Home",
        "Files: index.html",
        "Requirements: REQ-ART-DIRECTION",
        "",
      ].join("\n"),
      "utf8",
    );
    installBlueprintBuildQueue(dir);
    installBlueprintBuildQueue(dir);
    const kept = readFileSync(path.join(dir, ".hitchhiker", "prompts", "001.md"), "utf8");
    assert.match(kept, /## Site Brief/);
    assert.match(kept, /Book a visit/);
    assert.match(kept, /Prompt 001\. Home/);
    assert.match(kept, /Files: index\.html/);
    assert.match(kept, /Requirements: REQ-ART-DIRECTION/);
    assert.match(kept, /<!-- hh:blueprint-handoff:end -->/);
    writeFileSync(
      path.join(dir, ".hitchhiker", "prompts", "001.md"),
      [
        "Blueprint handoff",
        "Read spec/SPEC.md, spec/DESIGN.md, and spec/STACK.md before you write code.",
        "Open the locked scene and seam blueprints named in spec/SPEC.md.",
        "Match composition, spacing, scale, palette, and photo treatment.",
        "Do not use a blueprint as a page image or a background video.",
        "Words stay live HTML from the brief.",
        "",
        "---",
        "id: 001",
        "title: Home",
        "---",
        "",
        "# Home",
        "",
        "## Site Brief",
        "",
        "Keep the legacy brief.",
        "",
        "Requirements: REQ-ART-DIRECTION",
        "",
      ].join("\n"),
      "utf8",
    );
    installBlueprintBuildQueue(dir);
    const legacy = readFileSync(path.join(dir, ".hitchhiker", "prompts", "001.md"), "utf8");
    assert.match(legacy, /Keep the legacy brief/);
    assert.match(legacy, /## Site Brief/);
    assert.match(legacy, /Requirements: REQ-ART-DIRECTION/);
    assert.match(legacy, /<!-- hh:blueprint-handoff:start -->/);
  } finally {
    removeTempDir(dir);
  }
});

test("installing the build queue twice keeps a prompt with no Requirements and no heading", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    writeDesignLock(dir, "quiet", WHEN);
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
    ]);
    for (const id of ["hero", "path"]) {
      const rel = sceneCandidateRel(id, 1);
      mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
      writeFileSync(path.join(dir, rel), PNG);
      recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
      approveScene(dir, id, rel, WHEN);
    }
    chooseHandoverFallback(dir, "hero", "path", WHEN);
    exportBlueprintSpec(dir);
    const body = "Keep every instruction in this prompt.\nDo not drop a line.\n";
    mkdirSync(path.join(dir, ".hitchhiker", "prompts"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "prompts", "001.md"), body, "utf8");
    installBlueprintBuildQueue(dir);
    installBlueprintBuildQueue(dir);
    const queued = readFileSync(path.join(dir, ".hitchhiker", "prompts", "001.md"), "utf8");
    assert.equal(queued.includes(body), true);
    assert.equal(queued.endsWith(body), true);
    assert.match(queued, /<!-- hh:blueprint-handoff:start -->/);
    assert.match(queued, /spec\/prompts\/01-hero.md/);
    assert.equal(queued.includes("Requirements:"), false);
  } finally {
    removeTempDir(dir);
  }
});

test("approving a jpeg scene keeps the jpeg bytes and extension", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    writeDesignLock(dir, "quiet", WHEN);
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
    ]);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const uploaded = addSceneCandidateBytes(dir, "hero", jpeg, ".jpg");
    const approved = approveScene(dir, "hero", uploaded.file, WHEN);
    assert.equal(approved.file, "reference/scenes/hero/approved.jpg");
    assert.deepEqual(readFileSync(path.join(dir, approved.file)), jpeg);
    assert.equal(sceneSourcesFor(dir, "path")[0], "reference/scenes/hero/approved.jpg");
  } finally {
    removeTempDir(dir);
  }
});

test("exporting again drops prompts for sections that left the lineup", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    writeDesignLock(dir, "quiet", WHEN);
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
    ]);
    for (const id of ["hero", "path"]) {
      const rel = sceneCandidateRel(id, 1);
      mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
      writeFileSync(path.join(dir, rel), PNG);
      recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
      approveScene(dir, id, rel, WHEN);
    }
    chooseHandoverFallback(dir, "hero", "path", WHEN);
    exportBlueprintSpec(dir);
    assert.equal(existsSync(path.join(dir, "spec", "prompts", "02-path.md")), true);
    removeLineupSection(dir, "path");
    exportBlueprintSpec(dir);
    const names = readdirSync(path.join(dir, "spec", "prompts")).sort();
    assert.deepEqual(names, ["01-hero.md"]);
  } finally {
    removeTempDir(dir);
  }
});

test("a designed handover can lock a seam without a clip", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    writeDesignLock(dir, "quiet", WHEN);
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
    ]);
    for (const id of ["hero", "path"]) {
      const rel = sceneCandidateRel(id, 1);
      mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
      writeFileSync(path.join(dir, rel), PNG);
      recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
      approveScene(dir, id, rel, WHEN);
    }
    chooseHandoverFallback(dir, "hero", "path", WHEN);
    assert.equal(blueprintsReadyForExport(dir), true);
  } finally {
    removeTempDir(dir);
  }
});

test("scene and transition quotes use the price card and stay offline", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    writeDesignLock(dir, "quiet", WHEN);
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
    ]);
    const scenes = estimateSceneBatch(dir);
    assert.equal(scenes.usd, 0.08);
    assert.throws(() => sectionsForSceneDraw(dir, "path"), /Approve the hero scene/);
    const uploaded = addSceneCandidateBytes(dir, "hero", PNG, ".png");
    assert.match(uploaded.file, /upload-1/);
    assert.equal(readBlueprints(dir).sections[0]?.approved, undefined);
    const first = sceneCandidateRel("hero", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    writeFileSync(path.join(dir, first), PNG);
    recordSceneCandidates(dir, "hero", [{ file: first, sha256: "x", prompt: "hero" }]);
    approveScene(dir, "hero", first, WHEN);
    const afterHero = estimateSceneBatch(dir);
    assert.equal(afterHero.usd, 0.022);
    const clips = estimateTransitionBatch(dir, "480p");
    assert.equal(clips.usd, 0.5);
    setBlueprintExplore(dir, true);
    const exploreScenes = estimateSceneBatch(dir);
    assert.equal(exploreScenes.usd, 0.082);
    const exploreClips = estimateTransitionBatch(dir, "480p");
    assert.equal(exploreClips.usd, 1.5);
  } finally {
    removeTempDir(dir);
  }
});

test("a selected seam quote covers that seam, including explore and an approved redraw", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    writeDesignLock(dir, "quiet", WHEN);
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
      { id: "shore", title: "Shore", purpose: "Arrive" },
    ]);
    const batch = estimateTransitionBatch(dir, "480p");
    const one = estimateTransitionBatch(dir, "480p", false, "hero", "path");
    const explored = estimateTransitionBatch(dir, "480p", true, "hero", "path");
    assert.equal(one.usd, 0.5);
    assert.equal(batch.usd, 1);
    assert.equal(explored.usd, 1.5);
    assert.deepEqual(one.lines, ["hero to path: 1 clips, $0.500"]);
    for (const id of ["hero", "path", "shore"]) {
      const rel = sceneCandidateRel(id, 1);
      mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
      writeFileSync(path.join(dir, rel), PNG);
      recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
      approveScene(dir, id, rel, WHEN);
    }
    const clip = transitionCandidateRel("hero", "path", 1);
    mkdirSync(path.join(dir, "reference", "transitions", "hero-path"), { recursive: true });
    writeFileSync(path.join(dir, clip), Buffer.from("clip"));
    recordSeamCandidates(dir, "hero", "path", [{ file: clip, sha256: "x", prompt: "move" }], "move");
    approveTransition(dir, "hero", "path", clip, WHEN);
    const remaining = estimateTransitionBatch(dir, "480p");
    const redraw = estimateTransitionBatch(dir, "480p", false, "hero", "path");
    assert.equal(remaining.usd, 0.5);
    assert.equal(redraw.usd, 0.5);
  } finally {
    removeTempDir(dir);
  }
});

test("quick preview plans 12 outputs for a five-section page, and explore more keeps the full set", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    writeDesignLock(dir, "quiet", WHEN);
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
      { id: "shore", title: "Shore", purpose: "Arrive" },
      { id: "visit", title: "Visit", purpose: "Stay" },
      { id: "close", title: "Close", purpose: "Leave" },
    ]);
    const quick = plannedBlueprintOutputs(dir);
    assert.equal(quick.scenes, 8);
    assert.equal(quick.transitions, 4);
    assert.equal(quick.total, 12);
    setBlueprintExplore(dir, true);
    const explore = plannedBlueprintOutputs(dir);
    assert.equal(explore.scenes, 20);
    assert.equal(explore.transitions, 12);
    assert.equal(explore.total, 32);
    setBlueprintMode(dir, "cinematic");
    const cinematic = preflightBlueprintPlan(dir);
    assert.equal(cinematic.heroCandidates, 5);
    assert.equal(cinematic.dependentSceneCandidates, 20);
    assert.equal(cinematic.transitionClips, 12);
    assert.equal(cinematic.total, 37);
    assert.equal(cinematic.resolution, "720p");
  } finally {
    removeTempDir(dir);
  }
});

test("preflight skips approved scenes and seams", () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    writeDesignLock(dir, "quiet", WHEN);
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
    ]);
    const first = sceneCandidateRel("hero", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    writeFileSync(path.join(dir, first), PNG);
    recordSceneCandidates(dir, "hero", [{ file: first, sha256: "x", prompt: "hero" }]);
    approveScene(dir, "hero", first, WHEN);
    const afterHero = preflightBlueprintPlan(dir);
    assert.equal(afterHero.heroCandidates, 0);
    assert.equal(afterHero.dependentSceneCandidates, 1);
    assert.equal(afterHero.skippedApprovedScenes, 1);
    const identity = readVisualIdentity(dir);
    assert.equal(identity?.sourceHeroFile, "reference/scenes/hero/approved.png");
    assert.equal((identity?.palette.length ?? 0) > 0, true);
  } finally {
    removeTempDir(dir);
  }
});
