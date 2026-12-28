/**
 * Spec 027. Revision-aware export, incremental rebuild, and one shared build path.
 * Offline: disposable projects, stub runners, no paid Imagine or xAI calls.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ThinkRequest, ThinkResult } from "../src/ai/think.ts";
import { chooseDirection, dealDirections, readDirectionDeal, saveDirectionDeal } from "../src/brand/directions.ts";
import {
  approveSiteBrief,
  approveSitePlan,
  readBriefDesk,
  startSiteBuild,
} from "../src/guide/brief-desk.ts";
import type { SiteBrief } from "../src/guide/schemas.ts";
import {
  CHROMIUM_INSTALL,
  addOwnerReferenceBytes,
  addSceneCandidateBytes,
  approveRequiredSketches,
  approveScene,
  approvedRevisionDigest,
  blueprintNextAction,
  chooseHandoverFallback,
  clearProjectBuildRunner,
  computeTaskInputHash,
  exportBlueprintSpec,
  exportFilesHold,
  installBlueprintBuildQueue,
  invalidatedBuildTasks,
  loadQueue,
  prepareSiteBuild,
  readBuildRevision,
  readSiteBuildView,
  recordSceneCandidates,
  resolveSiteOutputDir,
  saveQueue,
  sceneCandidateRel,
  setChromiumProbe,
  setCompGateDeps,
  setProjectBuildRunner,
  siteBuildSettled,
  siteOutputReady,
  startApprovedBuild,
  upsertLineupSection,
  writeDesignLock,
  writeSectionLineup,
  type BuildSpawn,
} from "../src/index.ts";
import { advanceDesignStages } from "../src/spec/design-stages.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-28T12:00:00.000Z";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const LINE = "The site helps a visitor book a visit.";

function tempDir(prefix: string): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

function sampleBrief(): SiteBrief {
  return {
    goal: LINE,
    visitor: LINE,
    action: LINE,
    offer: LINE,
    vibe: LINE,
    references: LINE,
    exists: LINE,
    protected: LINE,
    motion: LINE,
    limits: LINE,
    hosting: LINE,
    pages: LINE,
    features: LINE,
    maintainer: LINE,
    cadence: LINE,
    languages: LINE,
    imagery: LINE,
    budget: LINE,
    session: LINE,
    logo: LINE,
    palette: LINE,
    coverage: LINE,
  };
}

function think(req: ThinkRequest<unknown>): Promise<ThinkResult<unknown>> {
  if (req.task !== "brief-draft") return Promise.reject(new Error(req.task));
  const brief = sampleBrief();
  return Promise.resolve({ value: brief, raw: JSON.stringify(brief), durationMs: 0, cassette: "live" });
}

function passStages(dir: string, brief: string): void {
  advanceDesignStages(dir, { brief, approval: { stage: "sitemap", text: "Approved." } });
  advanceDesignStages(dir, { brief, approval: { stage: "wireframe", text: "Approved." } });
  let deal = readDirectionDeal(dir);
  if (deal === null || deal.pickedId === null) {
    if (deal === null) {
      deal = dealDirections();
      saveDirectionDeal(dir, deal);
    }
    const first = deal.directions[0];
    if (first === undefined) throw new Error("No direction was dealt.");
    chooseDirection(dir, first.id, "It fits the visit.");
    deal = readDirectionDeal(dir) ?? deal;
  }
  if (deal.pickedId === null) throw new Error("No direction was dealt.");
  const refs = path.join(dir, "reference", "refs");
  mkdirSync(refs, { recursive: true });
  for (let index = 0; index < 6; index += 1) {
    const file = path.join(refs, `shot-${index}.png`);
    if (!existsSync(file)) writeFileSync(file, PNG);
  }
  advanceDesignStages(dir, { brief, approval: { stage: "style-guide", text: "Approved." } });
  writeDesignLock(dir, deal.pickedId);
  advanceDesignStages(dir, { brief, approval: { stage: "direction", text: "Approved." } });
  advanceDesignStages(dir, { brief, approval: { stage: "prebuild", text: "Approved." } });
  approveRequiredSketches(dir, PNG);
}

function lockThreeSections(dir: string): void {
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open the visit." },
    { id: "story", title: "Story", purpose: "Walk the path." },
    { id: "offer", title: "Offer", purpose: "Book a visit." },
  ]);
  for (const id of ["hero", "story", "offer"]) {
    const rel = sceneCandidateRel(id, 1);
    mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
    writeFileSync(path.join(dir, rel), PNG);
    recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
    approveScene(dir, id, rel, WHEN);
  }
  chooseHandoverFallback(dir, "hero", "story", WHEN);
  chooseHandoverFallback(dir, "story", "offer", WHEN);
}

async function readyBlueprintProject(dir: string): Promise<void> {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  await approveSiteBrief(dir, think as never);
  await approveSitePlan(dir);
  passStages(dir, readBriefDesk(dir).markdown);
  lockThreeSections(dir);
}

function writeBuiltSite(dir: string, marker: string, output = "dist"): void {
  const root = path.join(dir, output);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, "index.html"),
    `<!doctype html><html><head><title>Site ${marker}</title><meta name="description" content="A visitor can book a visit from this page."></head><body>
<section id="hero" data-section="hero" data-variant="statement" class="hh-hero hh-hero--statement"><h1 data-slot="title">Hero ${marker}</h1><p data-slot="body">Open the visit.</p></section>
<section id="story" data-section="story"><h1 data-slot="title">Story ${marker}</h1><p data-slot="body">Walk the path.</p></section>
<section id="offer" data-section="offer"><h1 data-slot="title">Offer ${marker}</h1><p data-slot="body">Book a visit.</p></section>
</body></html>\n`,
    "utf8",
  );
  writeFileSync(path.join(root, "site.css"), `/* ${marker} */\n`, "utf8");
  writeFileSync(path.join(root, "site.js"), `console.log(${JSON.stringify(marker)});\n`, "utf8");
}

function stubRunner(dir: string, seen: string[], marker: { value: string }): BuildSpawn {
  return (request) => {
    seen.push(request.promptId);
    writeBuiltSite(dir, marker.value);
    return { pid: 27001, done: Promise.resolve({ code: 0, stdout: "built", stderr: "", errorCode: null }) };
  };
}

function passCompare(dir: string): void {
  setCompGateDeps(dir, {
    preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
    shoot: async (req) => {
      mkdirSync(path.dirname(req.out), { recursive: true });
      writeFileSync(req.out, PNG);
      return { width: req.viewport.width, height: req.viewport.height };
    },
    compare: async () => ({
      layout: 1,
      palette: 0,
      edge: [0, 0, 0, 0, 0, 0],
      width: 320,
      height: 68,
      shotWidth: 1440,
      leftInk: 40,
      rightInk: 40,
    }),
    think: async () => ({ faults: [] }),
    inspectText: async () => ({ hasLiveText: true, bakedOnly: false }),
    heroReview: async () => ({ verdict: "ship", findings: [] }),
    ffmpeg: async () => false,
  });
}

async function waitSettled(dir: string): Promise<void> {
  await siteBuildSettled(dir);
}

function promptTexts(dir: string): string[] {
  const folder = path.join(dir, ".hitchhiker", "prompts");
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => /^\d{3}\.md$/.test(name))
    .sort()
    .map((name) => readFileSync(path.join(folder, name), "utf8"));
}

function sha256File(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

test("export alone offers Build, records the exported revision, and calls no builder", async () => {
  const dir = tempDir("hh-027-export-");
  let calls = 0;
  setProjectBuildRunner(dir, () => {
    calls += 1;
    return { pid: 1, done: Promise.resolve({ code: 0, stdout: "", stderr: "", errorCode: null }) };
  });
  try {
    await readyBlueprintProject(dir);
    exportBlueprintSpec(dir);
    installBlueprintBuildQueue(dir);
    assert.equal(calls, 0);
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "queue.json")), false);
    const next = blueprintNextAction(dir);
    assert.equal(next.label, "Build");
    assert.notEqual(next.label, "Preview the build");
    const revision = readBuildRevision(dir);
    assert.equal(revision.exported, approvedRevisionDigest(dir));
    assert.equal(revision.built, "");
    assert.equal(revision.verified, "");
    assert.equal(exportFilesHold(dir), true);
    const firstPrompt = path.join(dir, "spec", "prompts", readdirSync(path.join(dir, "spec", "prompts")).sort()[0] ?? "");
    unlinkSync(firstPrompt);
    assert.equal(exportFilesHold(dir), false);
    assert.equal(blueprintNextAction(dir).label, "Build");
  } finally {
    clearProjectBuildRunner(dir);
    await waitSettled(dir);
    removeTempDir(dir);
  }
});

test("deleting the output entry falls back from preview to Build", async () => {
  const dir = tempDir("hh-027-entry-");
  const seen: string[] = [];
  const marker = { value: "A" };
  setProjectBuildRunner(dir, stubRunner(dir, seen, marker));
  passCompare(dir);
  try {
    await readyBlueprintProject(dir);
    await startApprovedBuild(dir);
    await waitSettled(dir);
    assert.equal(siteOutputReady(dir), true);
    const built = readBuildRevision(dir);
    assert.equal(built.built, approvedRevisionDigest(dir));
    unlinkSync(path.join(dir, resolveSiteOutputDir(dir).entryRel));
    assert.equal(siteOutputReady(dir), false);
    assert.equal(blueprintNextAction(dir).label, "Build");
  } finally {
    setCompGateDeps(dir, null);
    clearProjectBuildRunner(dir);
    await waitSettled(dir);
    removeTempDir(dir);
  }
});

test("a middle-section edit labels revision A older and rebuilds only the dependency set", async () => {
  const dir = tempDir("hh-027-rebuild-");
  const seen: string[] = [];
  const marker = { value: "A" };
  setProjectBuildRunner(dir, stubRunner(dir, seen, marker));
  passCompare(dir);
  try {
    await readyBlueprintProject(dir);
    await startApprovedBuild(dir);
    await waitSettled(dir);
    const firstJobs = [...seen];
    assert.equal(firstJobs.length > 0, true);
    const digestA = approvedRevisionDigest(dir);
    assert.equal(readBuildRevision(dir).built, digestA);
    assert.equal(readFileSync(path.join(dir, "dist", "index.html"), "utf8").includes("Story A"), true);

    const replacement = addSceneCandidateBytes(dir, "story", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]), ".png");
    approveScene(dir, "story", replacement.file, WHEN);
    chooseHandoverFallback(dir, "hero", "story", WHEN);
    chooseHandoverFallback(dir, "story", "offer", WHEN);
    const view = readSiteBuildView(dir);
    assert.equal(view.olderRevision, true);
    assert.match(view.previewLabel, /older revision/i);
    assert.equal(blueprintNextAction(dir).label, "Rebuild");
    assert.equal(readBuildRevision(dir).built, digestA);

    const expected = invalidatedBuildTasks(dir);
    assert.equal(expected.length > 0, true);
    assert.equal(expected.length < firstJobs.length, true);
    seen.length = 0;
    marker.value = "B";
    await startApprovedBuild(dir);
    await waitSettled(dir);
    assert.deepEqual(seen, expected);
    const html = readFileSync(path.join(dir, "dist", "index.html"), "utf8");
    assert.equal(html.includes("Story B"), true);
    assert.equal(readBuildRevision(dir).built, approvedRevisionDigest(dir));
    assert.equal(readSiteBuildView(dir).olderRevision, false);
  } finally {
    setCompGateDeps(dir, null);
    clearProjectBuildRunner(dir);
    await waitSettled(dir);
    removeTempDir(dir);
  }
});

test("an unchanged rebuild starts zero jobs, and title versus identity invalidation stay distinct", async () => {
  const dir = tempDir("hh-027-invalidate-");
  const seen: string[] = [];
  const marker = { value: "A" };
  setProjectBuildRunner(dir, stubRunner(dir, seen, marker));
  passCompare(dir);
  try {
    await readyBlueprintProject(dir);
    await startApprovedBuild(dir);
    await waitSettled(dir);
    seen.length = 0;
    await startApprovedBuild(dir);
    await waitSettled(dir);
    assert.deepEqual(seen, []);

    upsertLineupSection(dir, { id: "story", title: "The quiet path", purpose: "Walk the path." });
    const local = invalidatedBuildTasks(dir);
    assert.equal(local.length > 0, true);
    const afterTitle = approvedRevisionDigest(dir);

    addOwnerReferenceBytes(dir, "lake.png", PNG, "inspiration", "Keep the lake edge.");
    const afterNote = approvedRevisionDigest(dir);
    assert.notEqual(afterNote, afterTitle);

    const hero = addSceneCandidateBytes(dir, "hero", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]), ".png");
    approveScene(dir, "hero", hero.file, WHEN);
    const global = invalidatedBuildTasks(dir);
    assert.equal(global.length >= local.length, true);
    const setup = readFileSync(path.join(dir, ".hitchhiker", "prompts", "001.md"), "utf8");
    const setupHash = computeTaskInputHash(dir, "001", setup);
    assert.equal(typeof setupHash, "string");
  } finally {
    setCompGateDeps(dir, null);
    clearProjectBuildRunner(dir);
    await waitSettled(dir);
    removeTempDir(dir);
  }
});

test("paused, duplicate, failed, late, and unversioned queues never present B as verified", async () => {
  const dir = tempDir("hh-027-queue-");
  const seen: string[] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  setProjectBuildRunner(dir, (request) => {
    seen.push(request.promptId);
    if (request.promptId === "001") {
      return {
        pid: 27002,
        done: gate.then(() => {
          writeBuiltSite(dir, "late-A");
          return { code: 0, stdout: "late", stderr: "", errorCode: null };
        }),
      };
    }
    writeBuiltSite(dir, "A");
    return { pid: 27002, done: Promise.resolve({ code: 0, stdout: "built", stderr: "", errorCode: null }) };
  });
  passCompare(dir);
  try {
    await readyBlueprintProject(dir);
    const first = startApprovedBuild(dir);
    const second = startApprovedBuild(dir);
    await Promise.all([first, second]);
    assert.equal(seen.filter((id) => id === "001").length <= 1, true);
    await saveQueue(dir, {
      items: ((await loadQueue(dir))?.items ?? []).map((item) =>
        item.id === "001" ? item : { ...item, status: item.status },
      ),
      pause: { at: WHEN, after: "" },
    });
    const paused = readSiteBuildView(dir);
    assert.equal(paused.status, "paused");
    assert.notEqual(paused.verified, true);
    release();
    await waitSettled(dir);

    const failedDir = tempDir("hh-027-failed-");
    setProjectBuildRunner(failedDir, () => ({
      pid: 27003,
      done: Promise.resolve({ code: 1, stdout: "", stderr: "boom", errorCode: null }),
    }));
    passCompare(failedDir);
    try {
      await readyBlueprintProject(failedDir);
      await startApprovedBuild(failedDir);
      await waitSettled(failedDir);
      const failed = readSiteBuildView(failedDir);
      assert.equal(failed.status, "failed");
      assert.equal(failed.verified, false);
    } finally {
      setCompGateDeps(failedDir, null);
      clearProjectBuildRunner(failedDir);
      await waitSettled(failedDir);
      removeTempDir(failedDir);
    }

    const legacy = tempDir("hh-027-legacy-");
    try {
      await readyBlueprintProject(legacy);
      exportBlueprintSpec(legacy);
      await prepareSiteBuild(legacy, readFileSync(path.join(legacy, ".hitchhiker", "SITE-BRIEF.md"), "utf8"));
      writeBuiltSite(legacy, "legacy");
      mkdirSync(path.join(legacy, ".hitchhiker"), { recursive: true });
      await saveQueue(legacy, { items: [{ id: "001", kind: "build", status: "passed" }] });
      const view = readSiteBuildView(legacy);
      assert.equal(view.verified, false);
      assert.notEqual(view.status, "verified");
    } finally {
      removeTempDir(legacy);
    }
  } finally {
    release();
    setCompGateDeps(dir, null);
    clearProjectBuildRunner(dir);
    await waitSettled(dir);
    removeTempDir(dir);
  }
});

test("Build my website and Start build export the same revision, handoff, queue, and output", async () => {
  const left = tempDir("hh-027-left-");
  const right = tempDir("hh-027-right-");
  const leftSeen: string[] = [];
  const rightSeen: string[] = [];
  setProjectBuildRunner(left, stubRunner(left, leftSeen, { value: "same" }));
  setProjectBuildRunner(right, stubRunner(right, rightSeen, { value: "same" }));
  passCompare(left);
  passCompare(right);
  try {
    await readyBlueprintProject(left);
    await readyBlueprintProject(right);
    assert.equal(existsSync(path.join(left, "spec", "SPEC.md")), false);
    assert.equal(existsSync(path.join(right, "spec", "SPEC.md")), false);
    await startApprovedBuild(left, { source: "blueprint-build" });
    await startApprovedBuild(right, { source: "start-build" });
    await waitSettled(left);
    await waitSettled(right);
    assert.equal(approvedRevisionDigest(left), approvedRevisionDigest(right));
    assert.equal(readBuildRevision(left).exported, readBuildRevision(right).exported);
    assert.deepEqual(promptTexts(left), promptTexts(right));
    const leftQueue = (await loadQueue(left))?.items.map((item) => item.id) ?? [];
    const rightQueue = (await loadQueue(right))?.items.map((item) => item.id) ?? [];
    assert.deepEqual(leftQueue, rightQueue);
    assert.equal(readFileSync(path.join(left, "dist", "index.html"), "utf8"), readFileSync(path.join(right, "dist", "index.html"), "utf8"));

    const replacement = addSceneCandidateBytes(left, "story", Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), ".png");
    approveScene(left, "story", replacement.file, WHEN);
    chooseHandoverFallback(left, "hero", "story", WHEN);
    chooseHandoverFallback(left, "story", "offer", WHEN);
    const replacementRight = addSceneCandidateBytes(right, "story", Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), ".png");
    approveScene(right, "story", replacementRight.file, WHEN);
    chooseHandoverFallback(right, "hero", "story", WHEN);
    chooseHandoverFallback(right, "story", "offer", WHEN);
    await startApprovedBuild(left, { source: "rebuild" });
    await startApprovedBuild(right, { source: "resume" });
    await waitSettled(left);
    await waitSettled(right);
    assert.equal(readBuildRevision(left).exported, readBuildRevision(right).exported);
    assert.deepEqual(promptTexts(left), promptTexts(right));
  } finally {
    setCompGateDeps(left, null);
    setCompGateDeps(right, null);
    clearProjectBuildRunner(left);
    clearProjectBuildRunner(right);
    await waitSettled(left);
    await waitSettled(right);
    removeTempDir(left);
    removeTempDir(right);
  }
});

test("a blueprint export failure does not start a build", async () => {
  const dir = tempDir("hh-027-export-fail-");
  let calls = 0;
  setProjectBuildRunner(dir, () => {
    calls += 1;
    return { pid: 1, done: Promise.resolve({ code: 0, stdout: "", stderr: "", errorCode: null }) };
  });
  try {
    await readyBlueprintProject(dir);
    unlinkSync(path.join(dir, "DESIGN.md"));
    await assert.rejects(() => startApprovedBuild(dir), /DESIGN\.md|Lock DESIGN|export/i);
    assert.equal(calls, 0);
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "queue.json")), false);
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("shared output resolver returns out for Next.js and dist for Astro or Vite", () => {
  const nextDir = tempDir("hh-027-next-");
  const astroDir = tempDir("hh-027-astro-");
  try {
    mkdirSync(path.join(nextDir, ".hitchhiker", "research"), { recursive: true });
    writeFileSync(
      path.join(nextDir, ".hitchhiker", "research", "STACK-DECISION.md"),
      "# STACK-DECISION\n\n## Pick\n\nnext\n",
      "utf8",
    );
    writeFileSync(path.join(nextDir, "package.json"), `${JSON.stringify({ dependencies: { next: "16.4.3" } })}\n`, "utf8");
    mkdirSync(path.join(nextDir, "out"), { recursive: true });
    writeFileSync(path.join(nextDir, "out", "index.html"), "<p>next</p>\n", "utf8");
    const nextOut = resolveSiteOutputDir(nextDir);
    assert.equal(nextOut.rel, "out");
    assert.equal(nextOut.entryRel, "out/index.html");

    mkdirSync(path.join(astroDir, ".hitchhiker", "research"), { recursive: true });
    writeFileSync(
      path.join(astroDir, ".hitchhiker", "research", "STACK-DECISION.md"),
      "# STACK-DECISION\n\n## Pick\n\nastro\n",
      "utf8",
    );
    mkdirSync(path.join(astroDir, "dist"), { recursive: true });
    writeFileSync(path.join(astroDir, "dist", "index.html"), "<p>astro</p>\n", "utf8");
    const astroOut = resolveSiteOutputDir(astroDir);
    assert.equal(astroOut.rel, "dist");
    assert.equal(astroOut.entryRel, "dist/index.html");
  } finally {
    removeTempDir(nextDir);
    removeTempDir(astroDir);
  }
});

test("exported section prompts and numbered handoffs require id and data-section hooks", async () => {
  const dir = tempDir("hh-027-hooks-");
  try {
    await readyBlueprintProject(dir);
    const exported = exportBlueprintSpec(dir);
    await prepareSiteBuild(dir, readFileSync(path.join(dir, ".hitchhiker", "SITE-BRIEF.md"), "utf8"));
    installBlueprintBuildQueue(dir);
    for (const rel of exported.prompts) {
      const text = readFileSync(path.join(dir, rel), "utf8");
      if (!rel.includes("-to-")) {
        const id = /spec\/prompts\/\d+-([a-z0-9-]+)\.md$/.exec(rel)?.[1] ?? "";
        assert.match(text, new RegExp(`id="${id}"`));
        assert.match(text, new RegExp(`data-section="${id}"`));
      }
    }
    for (const text of promptTexts(dir)) {
      assert.match(text, /id="<sectionId>"|id="hero"|data-section=/);
      assert.match(text, /data-section=/);
    }
  } finally {
    removeTempDir(dir);
  }
});

test("missing Chromium refuses a visual build with the install command", async () => {
  const dir = tempDir("hh-027-chrome-");
  let calls = 0;
  setProjectBuildRunner(dir, () => {
    calls += 1;
    return { pid: 1, done: Promise.resolve({ code: 0, stdout: "", stderr: "", errorCode: null }) };
  });
  setChromiumProbe(() => false, dir);
  try {
    await readyBlueprintProject(dir);
    await assert.rejects(() => startApprovedBuild(dir), new RegExp(CHROMIUM_INSTALL.replace(/[.]/g, "\\.")));
    assert.equal(calls, 0);
  } finally {
    setChromiumProbe(null, dir);
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("locked home scenes satisfy the home sketch gate and missing approvals stay visible", async () => {
  const dir = tempDir("hh-027-sketch-");
  try {
    await readyBlueprintProject(dir);
    const view = readSiteBuildView(dir);
    assert.equal(view.missingApprovals.length, 0);
    assert.equal(view.canBuild, true);
  } finally {
    removeTempDir(dir);
  }
});

test("candidate QA failure keeps revision A preview.zip and last good output", async () => {
  const dir = tempDir("hh-027-zip-");
  const seen: string[] = [];
  const marker = { value: "A" };
  setProjectBuildRunner(dir, stubRunner(dir, seen, marker));
  passCompare(dir);
  try {
    await readyBlueprintProject(dir);
    await startApprovedBuild(dir);
    await waitSettled(dir);
    const zip = path.join(dir, ".hitchhiker", "deploy", "preview.zip");
    assert.equal(existsSync(zip), true);
    const before = sha256File(zip);
    const htmlA = readFileSync(path.join(dir, "dist", "index.html"), "utf8");

    const replacement = addSceneCandidateBytes(dir, "story", Buffer.from([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]), ".png");
    approveScene(dir, "story", replacement.file, WHEN);
    chooseHandoverFallback(dir, "hero", "story", WHEN);
    chooseHandoverFallback(dir, "story", "offer", WHEN);
    marker.value = "B-fail";
    setProjectBuildRunner(dir, (request) => {
      seen.push(request.promptId);
      writeBuiltSite(dir, "B-fail");
      return { pid: 27004, done: Promise.resolve({ code: 0, stdout: "built", stderr: "", errorCode: null }) };
    });
    const { setCandidateQaHook } = await import("../src/index.ts");
    setCandidateQaHook(() => {
      throw new Error("candidate QA failed");
    }, dir);
    await assert.rejects(() => startApprovedBuild(dir).then(() => waitSettled(dir)));
    assert.equal(existsSync(zip), true);
    assert.equal(sha256File(zip), before);
    assert.equal(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), htmlA);
    setCandidateQaHook(null, dir);

    marker.value = "B";
    setProjectBuildRunner(dir, stubRunner(dir, seen, marker));
    await startApprovedBuild(dir);
    await waitSettled(dir);
    assert.notEqual(sha256File(zip), before);
    assert.equal(readFileSync(path.join(dir, "dist", "index.html"), "utf8").includes("Story B"), true);
  } finally {
    const { setCandidateQaHook } = await import("../src/index.ts");
    setCandidateQaHook(null, dir);
    setCompGateDeps(dir, null);
    clearProjectBuildRunner(dir);
    await waitSettled(dir);
    removeTempDir(dir);
  }
});

test("a newer out build wins over a stale dist folder", () => {
  const dir = tempDir("hh-027-stale-");
  try {
    mkdirSync(path.join(dir, ".hitchhiker", "research"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "research", "STACK-DECISION.md"),
      "# STACK-DECISION\n\n## Pick\n\nnext\n",
      "utf8",
    );
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    mkdirSync(path.join(dir, "out"), { recursive: true });
    writeFileSync(path.join(dir, "dist", "index.html"), "<p>stale dist</p>\n", "utf8");
    writeFileSync(path.join(dir, "out", "index.html"), "<p>fresh out</p>\n", "utf8");
    const resolved = resolveSiteOutputDir(dir);
    assert.equal(resolved.rel, "out");
    assert.equal(readFileSync(path.join(dir, resolved.entryRel), "utf8").includes("fresh out"), true);
  } finally {
    removeTempDir(dir);
  }
});

test("hh build resume requeues a failed blueprint task", async () => {
  const dir = tempDir("hh-027-resume-fail-");
  const seen: string[] = [];
  let fail = true;
  setProjectBuildRunner(dir, (request) => {
    seen.push(request.promptId);
    if (fail) {
      return { pid: 27011, done: Promise.resolve({ code: 1, stdout: "", stderr: "boom", errorCode: null }) };
    }
    writeBuiltSite(dir, "resumed");
    return { pid: 27011, done: Promise.resolve({ code: 0, stdout: "built", stderr: "", errorCode: null }) };
  });
  passCompare(dir);
  try {
    await readyBlueprintProject(dir);
    await startApprovedBuild(dir);
    await waitSettled(dir);
    const failed = (await loadQueue(dir))?.items.find((item) => item.status === "failed");
    assert.ok(failed);
    const failedId = failed.id;
    fail = false;
    seen.length = 0;
    await startApprovedBuild(dir, { source: "resume" });
    await waitSettled(dir);
    assert.equal(seen.includes(failedId), true);
    assert.equal((await loadQueue(dir))?.items.some((item) => item.status === "failed"), false);
  } finally {
    setCompGateDeps(dir, null);
    clearProjectBuildRunner(dir);
    await waitSettled(dir);
    removeTempDir(dir);
  }
});

test("a build does not verify a revision that changed while it was running", async () => {
  const dir = tempDir("hh-027-mid-edit-");
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  setProjectBuildRunner(dir, (request) => {
    if (request.promptId === "001") {
      return {
        pid: 27012,
        done: gate.then(() => {
          writeBuiltSite(dir, "stale-A");
          return { code: 0, stdout: "built", stderr: "", errorCode: null };
        }),
      };
    }
    writeBuiltSite(dir, "stale-A");
    return { pid: 27012, done: Promise.resolve({ code: 0, stdout: "built", stderr: "", errorCode: null }) };
  });
  passCompare(dir);
  try {
    await readyBlueprintProject(dir);
    writeBuiltSite(dir, "Revision A");
    const started = startApprovedBuild(dir);
    await started;
    const replacement = addSceneCandidateBytes(dir, "story", Buffer.from([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]), ".png");
    approveScene(dir, "story", replacement.file, WHEN);
    chooseHandoverFallback(dir, "hero", "story", WHEN);
    chooseHandoverFallback(dir, "story", "offer", WHEN);
    release();
    await waitSettled(dir);
    const view = readSiteBuildView(dir);
    assert.equal(view.verified, false);
    assert.notEqual(readBuildRevision(dir).verified, approvedRevisionDigest(dir));
    assert.match(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), /Revision A/);
  } finally {
    setCompGateDeps(dir, null);
    clearProjectBuildRunner(dir);
    await waitSettled(dir);
    removeTempDir(dir);
  }
});

test("startSiteBuild uses the shared approved build path", async () => {
  const dir = tempDir("hh-027-shared-");
  const seen: string[] = [];
  setProjectBuildRunner(dir, stubRunner(dir, seen, { value: "shared" }));
  passCompare(dir);
  try {
    await readyBlueprintProject(dir);
    await startSiteBuild(dir);
    await waitSettled(dir);
    assert.equal(existsSync(path.join(dir, "spec", "SPEC.md")), true);
    assert.equal(readBuildRevision(dir).exported, approvedRevisionDigest(dir));
    assert.equal(seen.length > 0, true);
  } finally {
    setCompGateDeps(dir, null);
    clearProjectBuildRunner(dir);
    await waitSettled(dir);
    removeTempDir(dir);
  }
});
