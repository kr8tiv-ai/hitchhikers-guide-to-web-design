/**
 * Spec 029. Evidence-based QA states and route-aware visual comparison.
 * Offline: disposable projects, fake compare deps, no paid Imagine or xAI calls.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addSceneCandidateBytes,
  approveComp,
  approveScene,
  approveTransition,
  approveRequiredSketches,
  approveSiteBrief,
  approveSitePlan,
  approvedRevisionDigest,
  compareEvidenceHolds,
  chooseDirection,
  chooseHandoverFallback,
  clearProjectBuildRunner,
  dealDirections,
  compCandidateRel,
  defaultConfig,
  loadQueue,
  readBlueprintCompareReport,
  readBriefDesk,
  readBuildRevision,
  readDirectionDeal,
  readSiteBuildView,
  recordSceneCandidates,
  recordSeamCandidates,
  runCompGate,
  saveConfig,
  saveDirectionDeal,
  saveQueue,
  sceneCandidateRel,
  setChromiumProbe,
  setCompGateDeps,
  setProjectBuildRunner,
  siteBuildSettled,
  startApprovedBuild,
  transitionCandidateRel,
  writeDesignLock,
  writeSectionLineup,
  type CompFixTurn,
  type CompGateDeps,
  type SiteBrief,
} from "../src/index.ts";
import { advanceDesignStages } from "../src/spec/design-stages.ts";
import { outputDigest } from "../src/spec/build-revision.ts";
import type { ThinkRequest, ThinkResult } from "../src/ai/think.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-28T12:00:00.000Z";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const HOME_HERO = PNG;
const VISIT_DESKTOP = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function tempDir(prefix = "hh-029-"): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

function writePrompt(dir: string, id: string, body: string): void {
  const folder = path.join(dir, ".hitchhiker", "prompts");
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${id}.md`), body, "utf8");
}

function lockHero(dir: string, bytes: Buffer = PNG): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [{ id: "hero", title: "Hero", purpose: "Open" }]);
  const uploaded = addSceneCandidateBytes(dir, "hero", bytes, ".png");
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

const LINE = "The site helps a visitor book a visit.";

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
    writeFileSync(file, PNG);
  }
  advanceDesignStages(dir, { brief, approval: { stage: "style-guide", text: "Approved." } });
  writeDesignLock(dir, deal.pickedId);
  advanceDesignStages(dir, { brief, approval: { stage: "direction", text: "Approved." } });
  advanceDesignStages(dir, { brief, approval: { stage: "prebuild", text: "Approved." } });
  approveRequiredSketches(dir, PNG);
}

async function readyBlueprintProject(dir: string): Promise<void> {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  await approveSiteBrief(dir, think as never);
  await approveSitePlan(dir);
  passStages(dir, readBriefDesk(dir).markdown);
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

function writeBuiltSite(dir: string, marker: string): void {
  const root = path.join(dir, "dist");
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

function fakeGate(overrides: CompGateDeps = {}): CompGateDeps {
  return {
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
    inspectText: async () => ({ hasLiveText: true, bakedOnly: false }),
    ffmpeg: async () => true,
    ...overrides,
  };
}

function lockVideoSeam(dir: string, from: string, to: string): void {
  const clip = transitionCandidateRel(from, to, 1);
  mkdirSync(path.join(dir, "reference", "transitions", `${from}-${to}`), { recursive: true });
  writeFileSync(path.join(dir, clip), Buffer.from(`clip-${from}-${to}`));
  recordSeamCandidates(dir, from, to, [{ file: clip, sha256: "x", prompt: "move" }], "move");
  approveTransition(dir, from, to, clip, WHEN);
}

test("expected checks are listed before the gate scores a locked scene", async () => {
  const dir = tempDir("hh-029-checks-");
  lockHero(dir);
  writePrompt(
    dir,
    "003",
    ["# hero", "", "Build this section as live HTML.", "Scene blueprint: reference/scenes/hero/approved.png sha256:x", ""].join("\n"),
  );
  await queueItem(dir, "003");
  try {
    const gate = await runCompGate(dir, "003", null, fakeGate());
    assert.equal(gate.status, "clean");
    const report = readBlueprintCompareReport(dir, "003");
    assert.ok(report);
    const checks = (report as { checks?: Array<Record<string, unknown>> }).checks;
    assert.ok(Array.isArray(checks) && checks.length > 0, "report must list expected checks");
    const sample = checks[0] ?? {};
    for (const key of [
      "required",
      "applicable",
      "revision",
      "outputDigest",
      "route",
      "viewport",
      "dimension",
      "status",
      "reason",
      "evidence",
    ]) {
      assert.equal(Object.hasOwn(sample, key), true, key);
    }
    assert.equal(
      checks.every((check) =>
        ["pending", "pass", "fail", "skipped", "not-applicable"].includes(String(check.status)),
      ),
      true,
    );
    assert.equal(checks.some((check) => check.viewport === "390x844" || check.dimension === "responsiveness"), true);
    assert.equal((report as { ready?: boolean }).ready, true);
  } finally {
    removeTempDir(dir);
  }
});

test("still-only and handover-only seams make the clip check not-applicable", async () => {
  const dir = tempDir("hh-029-handover-");
  lockHero(dir);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  const pathScene = addSceneCandidateBytes(dir, "path", PNG, ".png");
  approveScene(dir, "path", pathScene.file, WHEN);
  chooseHandoverFallback(dir, "hero", "path", WHEN);
  writePrompt(
    dir,
    "003",
    ["# hero", "", "Scene blueprint: reference/scenes/hero/approved.png sha256:x", ""].join("\n"),
  );
  await queueItem(dir, "003");
  let recorded = 0;
  try {
    const gate = await runCompGate(
      dir,
      "003",
      null,
      fakeGate({
        recordMotion: async (req) => {
          recorded += 1;
          mkdirSync(req.outDir, { recursive: true });
          const video = path.join(req.outDir, "recorded.webm");
          writeFileSync(video, Buffer.from("video"));
          return { video };
        },
      }),
    );
    assert.equal(gate.status, "clean");
    assert.equal(recorded, 0);
    const report = readBlueprintCompareReport(dir, "003");
    assert.equal(report?.dimensions.motion, "not-applicable");
    const checks = (report as { checks?: Array<{ dimension?: string; status?: string; seam?: string }> }).checks ?? [];
    assert.equal(
      checks.some((check) => check.dimension === "motion" && check.status === "not-applicable"),
      true,
    );
  } finally {
    removeTempDir(dir);
  }
});

test("a locked video with ffmpeg absent is skipped with a reason, never a pass", async () => {
  const dir = tempDir("hh-029-ffmpeg-");
  lockHero(dir);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  const pathScene = addSceneCandidateBytes(dir, "path", PNG, ".png");
  approveScene(dir, "path", pathScene.file, WHEN);
  lockVideoSeam(dir, "hero", "path");
  writePrompt(
    dir,
    "003",
    ["# hero", "", "Scene blueprint: reference/scenes/hero/approved.png sha256:x", ""].join("\n"),
  );
  await queueItem(dir, "003");
  try {
    const optional = await runCompGate(dir, "003", null, fakeGate({ ffmpeg: async () => false }));
    assert.notEqual(optional.status, "paused");
    const optionalReport = readBlueprintCompareReport(dir, "003");
    assert.notEqual(optionalReport?.dimensions.motion, "pass");
    assert.equal(optionalReport?.dimensions.motion === "skipped" || optionalReport?.dimensions.motion === "skip", true);
    const optionalChecks =
      (optionalReport as { checks?: Array<{ dimension?: string; status?: string; reason?: string }> }).checks ?? [];
    const motionSkip = optionalChecks.find((check) => check.dimension === "motion");
    assert.equal(motionSkip?.status, "skipped");
    assert.match(motionSkip?.reason ?? "", /ffmpeg/i);
    assert.match(optionalReport?.ownerReview ?? "", /skip|unverified|ffmpeg/i);

    const config = defaultConfig();
    await saveConfig(dir, {
      ...config,
      design: { ...config.design, compare: { ...config.design.compare, motionBlocking: true } },
    });
    await queueItem(dir, "003");
    const required = await runCompGate(dir, "003", null, fakeGate({ ffmpeg: async () => false }));
    assert.equal(required.status, "paused");
    assert.match(required.reason, /ffmpeg|motion/i);
    assert.equal((await loadQueue(dir))?.pause?.reason, "comp-mismatch");
    const requiredReport = readBlueprintCompareReport(dir, "003");
    assert.equal((requiredReport as { ready?: boolean }).ready, false);
    assert.equal(required.roundsUsed, 0);
  } finally {
    removeTempDir(dir);
  }
});

test("setup tasks still complete when locked scenes exist", async () => {
  const dir = tempDir("hh-029-setup-");
  lockHero(dir);
  writePrompt(
    dir,
    "001",
    ["# Set up the project", "", "## Task", "", "Requirements: REQ-STACK", "", "## Notes", "", "Done.", ""].join("\n"),
  );
  await queueItem(dir, "001");
  let shots = 0;
  try {
    const gate = await runCompGate(
      dir,
      "001",
      null,
      fakeGate({
        shoot: async (req) => {
          shots += 1;
          mkdirSync(path.dirname(req.out), { recursive: true });
          writeFileSync(req.out, PNG);
          return { width: req.viewport.width, height: req.viewport.height };
        },
      }),
    );
    assert.equal(gate.status, "skipped");
    assert.equal(shots, 0);
  } finally {
    removeTempDir(dir);
  }
});

test("a visit route is not compared against the home lineup", async () => {
  const dir = tempDir("hh-029-visit-");
  lockHero(dir, HOME_HERO);
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "sitemap.md"),
    ["# Sitemap", "", "## Primary", "", "- Home at /", "  - hero", "- Visit at /visit", "  - visit-hero", ""].join("\n"),
    "utf8",
  );
  for (const view of ["desktop", "mobile"] as const) {
    const rel = compCandidateRel("/visit", view, 1);
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), VISIT_DESKTOP);
    approveComp(dir, "/visit", view, rel);
  }
  mkdirSync(path.join(dir, "dist", "visit"), { recursive: true });
  writeFileSync(
    path.join(dir, "dist", "visit", "index.html"),
    `<!doctype html><html><body><section id="visit-hero"><h1>Plan a shoreline hour</h1></section></body></html>`,
    "utf8",
  );
  writePrompt(
    dir,
    "010",
    ["# Visit", "", "## Task", "", "Route: /visit", "Requirements: REQ-PAGE-VISIT", "", "## Notes", "", "Done.", ""].join("\n"),
  );
  await queueItem(dir, "010");
  const shots: Array<{ route: string; sectionId?: string; url: string }> = [];
  const comps: string[] = [];
  try {
    const gate = await runCompGate(
      dir,
      "010",
      null,
      fakeGate({
        preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
        shoot: async (req) => {
          shots.push({ route: req.route, sectionId: req.sectionId, url: req.url });
          mkdirSync(path.dirname(req.out), { recursive: true });
          writeFileSync(req.out, PNG);
          return { width: req.viewport.width, height: req.viewport.height };
        },
        compare: async (req) => {
          comps.push(req.comp);
          mkdirSync(path.dirname(req.out), { recursive: true });
          writeFileSync(req.out, Buffer.from("sheet"));
          return cleanScores();
        },
      }),
    );
    assert.notEqual(gate.status, "skipped");
    assert.equal(shots.length > 0, true);
    assert.equal(
      shots.every((shot) => shot.route === "/visit" || shot.url.includes("/visit")),
      true,
    );
    assert.equal(
      shots.every((shot) => shot.sectionId !== "hero"),
      true,
    );
    assert.equal(
      comps.every((file) => !file.includes(`${path.sep}hero${path.sep}`) && !file.includes("scenes/hero")),
      true,
    );
    assert.equal(
      comps.some((file) => file.includes("visit") || readFileSync(file).equals(VISIT_DESKTOP)),
      true,
    );
  } finally {
    removeTempDir(dir);
  }
});

test("a missing or duplicate section is not judged on the whole page", async () => {
  const dir = tempDir("hh-029-target-");
  lockHero(dir);
  writePrompt(
    dir,
    "003",
    ["# hero", "", "Scene blueprint: reference/scenes/hero/approved.png sha256:x", ""].join("\n"),
  );
  await queueItem(dir, "003");
  try {
    const missing = await runCompGate(
      dir,
      "003",
      null,
      fakeGate({
        shoot: async (req) => {
          if (req.sectionId === "hero") throw new Error("Section hero is missing.");
          mkdirSync(path.dirname(req.out), { recursive: true });
          writeFileSync(req.out, PNG);
          return { width: req.viewport.width, height: req.viewport.height };
        },
      }),
    );
    assert.notEqual(missing.status, "clean");
    const missingReport = readBlueprintCompareReport(dir, "003");
    assert.equal(missingReport?.clean, false);
    assert.match(`${missing.reason} ${missingReport?.ownerReview ?? ""}`, /missing|hero/i);

    await queueItem(dir, "003");
    const duplicate = await runCompGate(
      dir,
      "003",
      null,
      fakeGate({
        shoot: async (req) => {
          if (req.sectionId === "hero") throw new Error("Section hero is duplicated.");
          mkdirSync(path.dirname(req.out), { recursive: true });
          writeFileSync(req.out, PNG);
          return { width: req.viewport.width, height: req.viewport.height };
        },
      }),
    );
    assert.notEqual(duplicate.status, "clean");
    assert.match(`${duplicate.reason} ${readBlueprintCompareReport(dir, "003")?.ownerReview ?? ""}`, /duplicat/i);
  } finally {
    removeTempDir(dir);
  }
});

test("a measured motion miss repairs the seam, then a persistent defect pauses", async () => {
  const dir = tempDir("hh-029-motion-");
  lockHero(dir);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  const pathScene = addSceneCandidateBytes(dir, "path", PNG, ".png");
  approveScene(dir, "path", pathScene.file, WHEN);
  lockVideoSeam(dir, "hero", "path");
  const config = defaultConfig();
  await saveConfig(dir, {
    ...config,
    design: { ...config.design, compare: { ...config.design.compare, motionBlocking: true } },
  });
  writePrompt(
    dir,
    "004",
    [
      "# 004 hero to path",
      "",
      "Build the scroll transition between these two locked scenes.",
      "Scene blueprint: reference/scenes/hero/approved.png sha256:x",
      "",
    ].join("\n"),
  );
  await queueItem(dir, "004");
  const reruns: CompFixTurn[] = [];
  let motionReviews = 0;
  try {
    const repaired = await runCompGate(
      dir,
      "004",
      null,
      fakeGate({
        recordMotion: async (req) => {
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
        think: async (req) => {
          if (req.view !== "motion") return { faults: [] };
          motionReviews += 1;
          if (motionReviews === 1) {
            return {
              faults: [
                {
                  view: "motion",
                  area: "hero-path",
                  fault: "The final frames do not match the locked clip.",
                  expected: "The last frames match the approved transition.",
                  fix: "Repair only the hero to path seam.",
                  blocking: true,
                  dimension: "motion",
                  sectionId: "hero",
                },
              ],
            };
          }
          return { faults: [] };
        },
        rerun: async (turn) => {
          reruns.push(turn);
        },
      }),
    );
    assert.equal(repaired.status, "clean");
    assert.equal(reruns.length, 1);
    assert.equal(reruns[0]?.sectionId, "hero");
    assert.match(reruns[0]?.text ?? "", /Repair only section hero/);

    motionReviews = 0;
    reruns.length = 0;
    await queueItem(dir, "004");
    const paused = await runCompGate(
      dir,
      "004",
      null,
      fakeGate({
        recordMotion: async (req) => {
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
        think: async (req) => {
          if (req.view !== "motion") return { faults: [] };
          return {
            faults: [
              {
                view: "motion",
                area: "hero-path",
                fault: "The final frames do not match the locked clip.",
                expected: "The last frames match the approved transition.",
                fix: "Repair only the hero to path seam.",
                blocking: true,
                dimension: "motion",
                sectionId: "hero",
              },
            ],
          };
        },
        rerun: async (turn) => {
          reruns.push(turn);
        },
      }),
    );
    assert.equal(paused.status, "paused");
    assert.equal((await loadQueue(dir))?.pause?.reason, "comp-mismatch");
  } finally {
    removeTempDir(dir);
  }
});

test("one passing seam cannot mask an unchecked required second seam", async () => {
  const dir = tempDir("hh-029-two-seams-");
  lockHero(dir);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
    { id: "offer", title: "Offer", purpose: "Book" },
  ]);
  for (const id of ["path", "offer"]) {
    const scene = addSceneCandidateBytes(dir, id, PNG, ".png");
    approveScene(dir, id, scene.file, WHEN);
  }
  lockVideoSeam(dir, "hero", "path");
  lockVideoSeam(dir, "path", "offer");
  const config = defaultConfig();
  await saveConfig(dir, {
    ...config,
    design: { ...config.design, compare: { ...config.design.compare, motionBlocking: true } },
  });
  writePrompt(
    dir,
    "020",
    ["# Home", "", "## Task", "", "Route: /", "Requirements: REQ-PAGE-HOME", "", "## Notes", "", "Done.", ""].join("\n"),
  );
  await queueItem(dir, "020");
  const recorded: string[] = [];
  try {
    const gate = await runCompGate(
      dir,
      "020",
      null,
      fakeGate({
        recordMotion: async (req) => {
          recorded.push(`${req.sectionId}-${req.toSectionId}`);
          if (req.sectionId === "path") throw new Error("The second seam could not be recorded.");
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
      }),
    );
    assert.equal(recorded.includes("hero-path"), true);
    assert.equal(recorded.includes("path-offer"), true);
    assert.notEqual(gate.status, "clean");
    const report = readBlueprintCompareReport(dir, "020");
    assert.equal((report as { ready?: boolean }).ready, false);
    const checks =
      (report as { checks?: Array<{ seam?: string; status?: string; dimension?: string }> }).checks ?? [];
    const second = checks.find((check) => check.seam === "path-offer" || check.seam === "path-to-offer");
    assert.ok(second);
    assert.notEqual(second?.status, "pass");
  } finally {
    removeTempDir(dir);
  }
});

test("an older revision, a missing phone capture, and a legacy summary stay unverified", async () => {
  const dir = tempDir("hh-029-verified-");
  setProjectBuildRunner(dir, () => {
    writeBuiltSite(dir, "A");
    return { pid: 29001, done: Promise.resolve({ code: 0, stdout: "built", stderr: "", errorCode: null }) };
  });
  setCompGateDeps(dir, fakeGate());
  try {
    await readyBlueprintProject(dir);
    setChromiumProbe(() => true, dir);
    await startApprovedBuild(dir);
    await siteBuildSettled(dir);
    const digest = approvedRevisionDigest(dir);
    assert.equal(readBuildRevision(dir).built, digest, JSON.stringify(readBuildRevision(dir)));
    assert.equal(readSiteBuildView(dir).verified, true);
    const reports = path.join(dir, ".hitchhiker", "qa");
    mkdirSync(reports, { recursive: true });
    const reportNames = readdirSync(reports).filter((name) => /^blueprint-compare-.+\.json$/.test(name));
    assert.equal(reportNames.length > 0, true);
    const legacy = {
      promptId: "003",
      clean: true,
      repairRounds: 0,
      dimensions: {
        composition: "pass",
        spacing: "pass",
        typography: "pass",
        lighting: "pass",
        color: "pass",
        motion: "pass",
        responsiveness: "pass",
      },
      faults: [],
      composites: [],
      identity: null,
      ownerReview: "The built sections match the locked blueprints.",
    };
    for (const name of reportNames) {
      writeFileSync(path.join(reports, name), `${JSON.stringify(legacy, null, 2)}\n`, "utf8");
    }
    const legacyView = readSiteBuildView(dir);
    assert.equal(legacyView.verified, false);
    assert.notEqual(legacyView.status, "verified");

    for (const name of reportNames) {
      writeFileSync(
        path.join(reports, name),
        `${JSON.stringify(
          {
            ...legacy,
            ready: true,
            revision: "older-revision",
            checks: [
              {
                required: true,
                applicable: true,
                revision: "older-revision",
                outputDigest: "old",
                route: "/",
                sectionId: "hero",
                viewport: "1440x900",
                dimension: "composition",
                status: "pass",
                reason: "",
                evidence: "qa/compare/003/hero-desktop-shot.png",
              },
            ],
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
    }
    assert.equal(readSiteBuildView(dir).verified, false);

    for (const name of reportNames) {
      writeFileSync(
        path.join(reports, name),
        `${JSON.stringify(
          {
            ...legacy,
            ready: false,
            revision: digest,
            dimensions: { ...legacy.dimensions, responsiveness: "pending" },
            checks: [
              {
                required: true,
                applicable: true,
                revision: digest,
                outputDigest: "out",
                route: "/",
                sectionId: "hero",
                viewport: "390x844",
                dimension: "responsiveness",
                status: "pending",
                reason: "The phone capture is missing.",
                evidence: "",
              },
            ],
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
    }
    assert.equal(readSiteBuildView(dir).verified, false);
  } finally {
    setCompGateDeps(dir, null);
    clearProjectBuildRunner(dir);
    await siteBuildSettled(dir);
    removeTempDir(dir);
  }
});

test("compare opens out on a Next export and dist on an Astro fixture", async () => {
  const nextDir = tempDir("hh-029-next-");
  const astroDir = tempDir("hh-029-astro-");
  try {
    lockHero(nextDir);
    mkdirSync(path.join(nextDir, ".hitchhiker", "research"), { recursive: true });
    writeFileSync(path.join(nextDir, ".hitchhiker", "research", "STACK-DECISION.md"), "## Pick\n\nnext\n", "utf8");
    mkdirSync(path.join(nextDir, "out"), { recursive: true });
    writeFileSync(
      path.join(nextDir, "out", "index.html"),
      `<!doctype html><html><body><section id="hero"><h1>Next out hero</h1><p>Current export.</p></section></body></html>`,
      "utf8",
    );
    writeFileSync(
      path.join(nextDir, "dist", "index.html"),
      `<!doctype html><html><body><section id="hero"><h1>Stale dist hero</h1></section></body></html>`,
      "utf8",
    );
    writePrompt(
      nextDir,
      "003",
      ["# hero", "", "Scene blueprint: reference/scenes/hero/approved.png sha256:x", ""].join("\n"),
    );
    await queueItem(nextDir, "003");
    setChromiumProbe(() => true, nextDir);
    const nextGate = fakeGate();
    delete nextGate.preview;
    delete nextGate.shoot;
    await runCompGate(nextDir, "003", null, nextGate);
    const nextCandidate = path.join(nextDir, ".hitchhiker", "qa", "compare-candidate", "index.html");
    assert.equal(existsSync(nextCandidate), true);
    assert.match(readFileSync(nextCandidate, "utf8"), /Next out hero/);
    assert.doesNotMatch(readFileSync(nextCandidate, "utf8"), /Stale dist hero/);

    lockHero(astroDir);
    mkdirSync(path.join(astroDir, "dist"), { recursive: true });
    writeFileSync(
      path.join(astroDir, "dist", "index.html"),
      `<!doctype html><html><body><section id="hero"><h1>Astro dist hero</h1><p>Current export.</p></section></body></html>`,
      "utf8",
    );
    writePrompt(
      astroDir,
      "003",
      ["# hero", "", "Scene blueprint: reference/scenes/hero/approved.png sha256:x", ""].join("\n"),
    );
    await queueItem(astroDir, "003");
    setChromiumProbe(() => true, astroDir);
    const astroGate = fakeGate();
    delete astroGate.preview;
    delete astroGate.shoot;
    await runCompGate(astroDir, "003", null, astroGate);
    const astroCandidate = path.join(astroDir, ".hitchhiker", "qa", "compare-candidate", "index.html");
    assert.equal(existsSync(astroCandidate), true);
    assert.match(readFileSync(astroCandidate, "utf8"), /Astro dist hero/);
  } finally {
    setChromiumProbe(null, nextDir);
    setChromiumProbe(null, astroDir);
    removeTempDir(nextDir);
    removeTempDir(astroDir);
  }
});

test("compare stages the current revision output, not a stale sibling folder", async () => {
  const dir = tempDir("hh-029-stage-");
  lockHero(dir);
  mkdirSync(path.join(dir, ".hitchhiker", "research"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "research", "STACK-DECISION.md"), "## Pick\n\nnext\n", "utf8");
  mkdirSync(path.join(dir, "out"), { recursive: true });
  writeFileSync(
    path.join(dir, "out", "index.html"),
    `<!doctype html><html><body><section id="hero"><h1>Current revision hero</h1></section></body></html>`,
    "utf8",
  );
  writeFileSync(
    path.join(dir, "dist", "index.html"),
    `<!doctype html><html><body><section id="hero"><h1>Stale dist hero</h1></section></body></html>`,
    "utf8",
  );
  writePrompt(
    dir,
    "003",
    ["# hero", "", "Scene blueprint: reference/scenes/hero/approved.png sha256:x", ""].join("\n"),
  );
  await queueItem(dir, "003");
  setChromiumProbe(() => true, dir);
  try {
    const gate = fakeGate();
    delete gate.preview;
    delete gate.shoot;
    await runCompGate(dir, "003", null, gate);
    const candidate = path.join(dir, ".hitchhiker", "qa", "compare-candidate", "index.html");
    assert.equal(existsSync(candidate), true);
    assert.match(readFileSync(candidate, "utf8"), /Current revision hero/);
    assert.doesNotMatch(readFileSync(candidate, "utf8"), /Stale dist hero/);
  } finally {
    setChromiumProbe(null, dir);
    removeTempDir(dir);
  }
});

test("a failed compare preview leaves the last good preview.zip untouched", async () => {
  const dir = tempDir("hh-029-zip-");
  lockHero(dir);
  writePrompt(
    dir,
    "003",
    ["# hero", "", "Scene blueprint: reference/scenes/hero/approved.png sha256:x", ""].join("\n"),
  );
  await queueItem(dir, "003");
  const zipDir = path.join(dir, ".hitchhiker", "deploy");
  mkdirSync(zipDir, { recursive: true });
  const zip = path.join(zipDir, "preview.zip");
  writeFileSync(zip, Buffer.from("last-good-preview-zip"));
  try {
    setChromiumProbe(() => true, dir);
    const gateDeps = fakeGate();
    delete gateDeps.preview;
    delete gateDeps.shoot;
    await runCompGate(dir, "003", null, gateDeps);
    assert.equal(readFileSync(zip, "utf8"), "last-good-preview-zip");

    await queueItem(dir, "003");
    const failed = await runCompGate(
      dir,
      "003",
      null,
      fakeGate({
        preview: async () => {
          throw new Error("The preview server did not start.");
        },
      }),
    );
    assert.equal(failed.status, "paused");
    assert.equal(readFileSync(zip, "utf8"), "last-good-preview-zip");
  } finally {
    setChromiumProbe(null, dir);
    removeTempDir(dir);
  }
});

test("a later prompt that changes the output rechecks earlier visual evidence", async () => {
  const dir = tempDir("hh-029-recheck-");
  setProjectBuildRunner(dir, (request) => {
    writeBuiltSite(dir, request.promptId);
    return { pid: 29002, done: Promise.resolve({ code: 0, stdout: "built", stderr: "", errorCode: null }) };
  });
  setCompGateDeps(dir, fakeGate());
  try {
    await readyBlueprintProject(dir);
    setChromiumProbe(() => true, dir);
    await startApprovedBuild(dir);
    await siteBuildSettled(dir);
    const revision = approvedRevisionDigest(dir);
    const digest = outputDigest(dir);
    assert.equal(readBuildRevision(dir).built, revision, JSON.stringify(readBuildRevision(dir)));
    assert.equal(compareEvidenceHolds(dir, revision, digest), true);
    assert.equal(readSiteBuildView(dir).verified, true);
    const reports = readdirSync(path.join(dir, ".hitchhiker", "qa")).filter((name) => /^blueprint-compare-.+\.json$/.test(name));
    assert.equal(reports.length > 1, true);
    for (const name of reports) {
      const report = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "qa", name), "utf8")) as {
        outputDigest?: string;
        checks?: Array<{ outputDigest?: string }>;
      };
      assert.equal(report.outputDigest, digest, name);
      assert.equal(
        (report.checks ?? []).every((check) => check.outputDigest === digest),
        true,
        name,
      );
    }
  } finally {
    setCompGateDeps(dir, null);
    clearProjectBuildRunner(dir);
    await siteBuildSettled(dir);
    removeTempDir(dir);
  }
});

test("a repaired build records the final output digest on every check", async () => {
  const dir = tempDir("hh-029-repair-digest-");
  lockHero(dir);
  writePrompt(
    dir,
    "003",
    ["# hero", "", "Scene blueprint: reference/scenes/hero/approved.png sha256:x", ""].join("\n"),
  );
  await queueItem(dir, "003");
  let compares = 0;
  try {
    const gate = await runCompGate(
      dir,
      "003",
      null,
      fakeGate({
        compare: async (req) => {
          compares += 1;
          mkdirSync(path.dirname(req.out), { recursive: true });
          writeFileSync(req.out, Buffer.from("sheet"));
          if (compares === 1) {
            return { ...cleanScores(), layout: 0 };
          }
          return cleanScores();
        },
        rerun: async () => {
          writeFileSync(path.join(dir, "dist", "site.css"), "/* repaired */\n", "utf8");
        },
      }),
    );
    assert.equal(gate.status, "clean");
    const digest = outputDigest(dir);
    const revision = approvedRevisionDigest(dir);
    const report = readBlueprintCompareReport(dir, "003");
    assert.equal(report?.outputDigest, digest);
    const checks = report?.checks ?? [];
    assert.equal(checks.length > 0, true);
    assert.equal(
      checks.every((check) => check.outputDigest === digest),
      true,
    );
    assert.equal(compareEvidenceHolds(dir, revision, digest), true);
  } finally {
    removeTempDir(dir);
  }
});

test("a section-only visit prompt is compared on /visit, not home", async () => {
  const dir = tempDir("hh-029-visit-section-");
  lockHero(dir, HOME_HERO);
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "sitemap.md"),
    ["# Sitemap", "", "## Primary", "", "- Home at /", "  - hero", "- Visit at /visit", "  - visit-hero", ""].join("\n"),
    "utf8",
  );
  for (const view of ["desktop", "mobile"] as const) {
    const rel = compCandidateRel("/visit", view, 1);
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), VISIT_DESKTOP);
    approveComp(dir, "/visit", view, rel);
  }
  mkdirSync(path.join(dir, "dist", "visit"), { recursive: true });
  writeFileSync(
    path.join(dir, "dist", "visit", "index.html"),
    `<!doctype html><html><body><section id="visit-hero"><h1>Plan a shoreline hour</h1></section></body></html>`,
    "utf8",
  );
  writePrompt(
    dir,
    "011",
    ["# Place real copy in the visit-hero section.", "", "## Task", "", "Requirements: REQ-COPY-visit-hero", "", "## Notes", "", "Done.", ""].join(
      "\n",
    ),
  );
  await queueItem(dir, "011");
  const shots: Array<{ route: string; url: string }> = [];
  try {
    const gate = await runCompGate(
      dir,
      "011",
      null,
      fakeGate({
        shoot: async (req) => {
          shots.push({ route: req.route, url: req.url });
          mkdirSync(path.dirname(req.out), { recursive: true });
          writeFileSync(req.out, PNG);
          return { width: req.viewport.width, height: req.viewport.height };
        },
      }),
    );
    assert.notEqual(gate.status, "skipped");
    assert.equal(shots.length > 0, true);
    assert.equal(
      shots.every((shot) => shot.route === "/visit" || shot.url.includes("/visit")),
      true,
    );
  } finally {
    removeTempDir(dir);
  }
});
