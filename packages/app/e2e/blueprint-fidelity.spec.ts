/**
 * Spec 030. Independent Imagine-to-production fidelity benchmark.
 * Expected pictures and clips are frozen fixtures. The builder never writes them.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import {
  approvedRevisionDigest,
  compareEvidenceHolds,
  outputDigest,
  packagedModule,
  readBlueprintCompareReport,
  readSectionRepairLatest,
  type BlueprintCompareReport,
} from "@hitchhiker/engine";
import { removeTempDir } from "../test/remove-temp.ts";
import { FIDELITY_COPY } from "./blueprint-fidelity-site.ts";
import {
  assertFixtureDigests,
  assertNoPaidSpend,
  comparePromptIds,
  consumeExportAndBuild,
  decodeClipFrames,
  evidenceDigest,
  failedDetail,
  ffmpegAvailable,
  fixturePath,
  landmarkDeltaForTest,
  meanPngDelta,
  queueFailed,
  queueFinished,
  queuePaused,
  readManifest,
  readQueue,
  readUrl,
  repairRounds,
  seedFidelityProject,
  serveFidelityDist,
  sha256File,
  startFidelityDesk,
  stopChild,
  type FidelityFault,
} from "./blueprint-fidelity-fixtures.ts";

const BENCH_MS = 240_000;

test("independent approved assets reach the built page at desktop and phone", async ({ page }) => {
  test.setTimeout(BENCH_MS);
  const result = await runGoodCase(page, "none");
  expect(result.queue).toBe("passed");
  expect(result.heroRevision).toBe("A");
});

test("two fresh fidelity runs keep the same hashes, repairs, queue, and evidence", async ({ page }) => {
  test.setTimeout(BENCH_MS * 2);
  const first = await runGoodCase(page, "none");
  const second = await runGoodCase(page, "none");
  expect(second.assetHashes).toEqual(first.assetHashes);
  expect(second.repairRounds).toBe(first.repairRounds);
  expect(second.queue).toBe(first.queue);
  expect(second.evidence).toBe(first.evidence);
});

test("a layout miss gets one targeted repair and a fresh pass", async ({ page }) => {
  test.setTimeout(BENCH_MS);
  const result = await runGoodCase(page, "layout");
  expect(result.queue).toBe("passed");
  expect(result.repairRounds).toBeGreaterThan(0);
  expect(result.heroRevision).toBe("A");
});

test("a damaged last frame fails even when the start matches", async ({ page }) => {
  test.setTimeout(BENCH_MS);
  if (!ffmpegAvailable()) {
    test.info().annotations.push({ type: "motion", description: "motion unverified: ffmpeg missing" });
    return;
  }
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-fidelity-end-"));
  seedFidelityProject(projectDir);
  const child = startFidelityDesk(projectDir, "endframe");
  try {
    await approveThroughDesk(page, child, projectDir);
    await expect
      .poll(() => queueFinished(projectDir) || queuePaused(projectDir) || queueFailed(projectDir), { timeout: 180_000 })
      .toBe(true);
    if (queueFailed(projectDir)) {
      throw new Error(`The fidelity build failed: ${failedDetail(projectDir)}`);
    }
    const reports = compareReports(projectDir);
    const motionFail = reports.some((report) =>
      report.faults.some((fault) => /ending|last frame|motion/i.test(fault.fault)),
    );
    expect(motionFail || repairRounds(projectDir) > 0).toBe(true);
    if (queueFinished(projectDir)) {
      expect(repairRounds(projectDir)).toBeGreaterThan(0);
      const html = readFileSync(path.join(projectDir, "dist", "index.html"), "utf8");
      expect(html).not.toContain("data-damaged-end");
    }
    assertNoPaidSpend(projectDir);
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

test("a persistent defect pauses at the configured repair limit", async ({ page }) => {
  test.setTimeout(BENCH_MS);
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-fidelity-persist-"));
  seedFidelityProject(projectDir);
  const child = startFidelityDesk(projectDir, "persistent");
  try {
    const url = await approveThroughDesk(page, child, projectDir);
    await expect.poll(() => queuePaused(projectDir) || queueFailed(projectDir), { timeout: 180_000 }).toBe(true);
    if (queueFailed(projectDir)) {
      throw new Error(`The fidelity build failed: ${failedDetail(projectDir)}`);
    }
    const queue = readQueue(projectDir);
    expect(queue.pause?.reason).toBe("comp-mismatch");
    expect(repairRounds(projectDir)).toBeGreaterThan(0);
    expect(repairRounds(projectDir)).toBeLessThanOrEqual(2 * Math.max(1, compareReports(projectDir).length));
    await repairHeroFromDesk(page, url, projectDir);
    assertNoPaidSpend(projectDir);
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

test("approving hero B rebuilds the page with revision B", async ({ page }) => {
  test.setTimeout(BENCH_MS);
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-fidelity-hero-b-"));
  seedFidelityProject(projectDir);
  const child = startFidelityDesk(projectDir, "none");
  try {
    const url = await approveThroughDesk(page, child, projectDir);
    await expect.poll(() => queueFinished(projectDir) || queueFailed(projectDir), { timeout: 180_000 }).toBe(true);
    if (queueFailed(projectDir)) {
      throw new Error(`The fidelity build failed: ${failedDetail(projectDir)}`);
    }
    await openDesk(page, url);
    const hero = page.locator('[data-scene-section="hero"]');
    const beforeUpload = await hero.locator("[data-scene-option]").count();
    await hero.getByLabel("Upload my own").setInputFiles(fixturePath("hero-B-desktop.png"));
    await hero.getByRole("button", { name: "Upload scene" }).click();
    await expect(page.locator('[data-scene-section="hero"] [data-scene-option]')).toHaveCount(beforeUpload + 1);
    const options = page.locator('[data-scene-section="hero"] [data-scene-option]');
    await options.last().locator('input[name="candidate"]').check();
    await page.locator('[data-scene-section="hero"]').getByRole("button", { name: "Use this scene" }).click();
    await expect(page.locator('[data-scene-section="hero"] [data-scene-status]')).toHaveText("Approved");
    await redrawAndApprove(page, projectDir, "story");
    await redrawAndApprove(page, projectDir, "offer");
    await openDesk(page, url);
    await importOwnedClips(page);
    await approveSeam(page, "hero-story");
    await approveSeam(page, "story-offer");
    await page.locator("[data-blueprint-export]").getByRole("button", { name: /Build my website|Rebuild/ }).click();
    await expect.poll(() => queueFinished(projectDir) || queueFailed(projectDir), { timeout: 180_000 }).toBe(true);
    if (queueFailed(projectDir)) {
      throw new Error(`The fidelity build failed: ${failedDetail(projectDir)}`);
    }
    const html = readFileSync(path.join(projectDir, "dist", "index.html"), "utf8");
    expect(html).toContain('data-hero-revision="B"');
    expect(html).toContain(FIDELITY_COPY.heroB.heading);
    expect(html).not.toContain(FIDELITY_COPY.heroA.heading);
    await assertBuiltSite(page, projectDir, "B");
    assertCompareRan(projectDir);
    assertEvidenceHolds(projectDir);
    assertNoPaidSpend(projectDir);
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

test("negative controls catch a dropped handoff, swapped ids, and a stale hero", async () => {
  test.setTimeout(30_000);
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-fidelity-neg-"));
  seedFidelityProject(projectDir);
  try {
    writeExportStandIn(projectDir, "A", false);
    expect(() => consumeExportAndBuild(projectDir, "001", "none")).toThrow(/dropped handoff/);
    writeExportStandIn(projectDir, "A", true);
    expect(() => consumeExportAndBuild(projectDir, "001", "swap-ids")).toThrow(/swapped section ids/);
    writeExportStandIn(projectDir, "B", true);
    expect(() => consumeExportAndBuild(projectDir, "001", "stale-hero")).toThrow(/revision A hero substituted for B/);
  } finally {
    await removeTempDir(projectDir);
  }
});

async function runGoodCase(
  page: Page,
  fault: FidelityFault,
): Promise<{
  queue: string;
  repairRounds: number;
  evidence: string;
  heroRevision: string;
  assetHashes: Record<string, string>;
}> {
  assertFixtureDigests();
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-fidelity-good-"));
  seedFidelityProject(projectDir);
  const child = startFidelityDesk(projectDir, fault);
  try {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await approveThroughDesk(page, child, projectDir);
    await expect
      .poll(() => queueFinished(projectDir) || queuePaused(projectDir) || queueFailed(projectDir), { timeout: 180_000 })
      .toBe(true);
    if (queueFailed(projectDir)) {
      throw new Error(`The fidelity build failed: ${failedDetail(projectDir)}`);
    }
    if (!queueFinished(projectDir)) {
      throw new Error(`The fidelity build paused: ${pauseDetail(projectDir)}`);
    }
    await assertBuiltSite(page, projectDir, "A");
    assertCompareRan(projectDir);
    assertEvidenceHolds(projectDir);
    assertNoPaidSpend(projectDir);
    const html = readFileSync(path.join(projectDir, "dist", "index.html"), "utf8");
    return {
      queue: "passed",
      repairRounds: repairRounds(projectDir),
      evidence: evidenceDigest(projectDir),
      heroRevision: /data-hero-revision="([AB])"/.exec(html)?.[1] ?? "",
      assetHashes: approvedHashes(projectDir),
    };
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
}

async function approveThroughDesk(
  page: Page,
  child: ReturnType<typeof startFidelityDesk>,
  projectDir: string,
): Promise<string> {
  const url = (await readUrl(child)).replace(/\/$/, "");
  await openDesk(page, url);
  await drawBatch(page, "Draw hero options");
  const hero = page.locator('[data-scene-section="hero"]');
  await expect(hero.locator("[data-scene-option]")).not.toHaveCount(0);
  await hero.locator('[data-scene-option] input[name="candidate"]').first().check();
  await hero.getByRole("button", { name: "Use this scene" }).click();
  await expect(page.locator('[data-scene-section="hero"] [data-scene-status]')).toHaveText("Approved");
  await drawBatch(page, "Draw all remaining sections (2)");
  for (const id of ["story", "offer"] as const) {
    const scene = page.locator(`[data-scene-section="${id}"]`);
    await scene.locator('[data-scene-option] input[name="candidate"]').first().check();
    await scene.getByRole("button", { name: "Use this scene" }).click();
    await expect(page.locator(`[data-scene-section="${id}"] [data-scene-status]`)).toHaveText("Approved");
  }
  const seams = page.locator("[data-blueprint-seams]");
  await seams
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Draw all remaining transitions (2)" }) })
    .locator('input[name="confirm"]')
    .check();
  await seams.getByRole("button", { name: "Draw all remaining transitions (2)" }).click();
  await expect(page.locator("body")).toContainText("bring your own transition clip");
  await openDesk(page, url);
  await importOwnedClips(page);
  await approveSeam(page, "hero-story");
  await approveSeam(page, "story-offer");
  await expect(page.locator('[data-seam="hero-story"] [data-seam-status]')).toHaveText("Approved");
  await expect(page.locator('[data-seam="story-offer"] [data-seam-status]')).toHaveText("Approved");
  await page.locator("[data-blueprint-export]").getByRole("button", { name: "Export the build package" }).click();
  await expect.poll(() => existsSync(path.join(projectDir, "spec", "SPEC.md")), { timeout: 10_000 }).toBe(true);
  const spec = readFileSync(path.join(projectDir, "spec", "SPEC.md"), "utf8");
  expect(spec).toMatch(/- hero: reference\/scenes\/hero\/approved\.png sha256:[a-f0-9]{64}/);
  expect(spec).toMatch(/- story: reference\/scenes\/story\/approved\.png sha256:[a-f0-9]{64}/);
  expect(spec).toMatch(/- offer: reference\/scenes\/offer\/approved\.png sha256:[a-f0-9]{64}/);
  await page.locator("[data-blueprint-export]").getByRole("button", { name: "Build my website" }).click();
  await expect
    .poll(() => numberedPromptsHoldHandoff(projectDir), { timeout: 20_000 })
    .toBe(true);
  return url;
}

async function redrawAndApprove(page: Page, projectDir: string, sectionId: string): Promise<void> {
  const scene = page.locator(`[data-scene-section="${sectionId}"]`);
  const form = scene.locator("form").filter({ has: page.getByRole("button", { name: "Draw this section" }) }).first();
  await form.locator('input[name="confirm"]').check();
  await form.getByRole("button", { name: "Draw this section" }).click();
  await expect.poll(() => sectionCandidatesFresh(projectDir, sectionId), { timeout: 20_000 }).toBe(true);
  await expect(page.locator(`[data-scene-section="${sectionId}"] [data-scene-option]`)).not.toHaveCount(0);
  const fresh = page.locator(`[data-scene-section="${sectionId}"]`);
  await fresh.locator('[data-scene-option] input[name="candidate"]').first().check();
  await fresh.getByRole("button", { name: "Use this scene" }).click();
  await expect(page.locator(`[data-scene-section="${sectionId}"] [data-scene-status]`)).toHaveText("Approved");
}

function sectionCandidatesFresh(projectDir: string, sectionId: string): boolean {
  const file = path.join(projectDir, ".hitchhiker", "blueprints.json");
  if (!existsSync(file)) return false;
  const doc = JSON.parse(readFileSync(file, "utf8")) as {
    sections?: Array<{ id?: string; candidatesStale?: boolean; candidates?: unknown[] }>;
  };
  const section = (doc.sections ?? []).find((row) => row.id === sectionId);
  return section !== undefined && section.candidatesStale !== true && (section.candidates ?? []).length > 0;
}

async function importOwnedClips(page: Page): Promise<void> {
  for (const [seamId, file] of [
    ["hero-story", "hero-story.mp4"],
    ["story-offer", "story-offer.mp4"],
  ] as const) {
    const seam = page.locator(`[data-seam="${seamId}"]`);
    await seam.getByLabel("Import a hand-made transition clip").setInputFiles(fixturePath(file));
    await seam.getByRole("button", { name: "Upload clip" }).click();
    await expect(page.locator(`[data-seam="${seamId}"] [data-transition-option]`)).not.toHaveCount(0);
  }
}

async function approveSeam(page: Page, seamId: string): Promise<void> {
  const seam = page.locator(`[data-seam="${seamId}"]`);
  await expect(seam.locator("[data-transition-option]")).not.toHaveCount(0);
  await seam.locator('[data-transition-option] input[name="candidate"]').first().check();
  await seam.getByRole("button", { name: "Use this transition" }).click();
}

async function assertBuiltSite(page: Page, projectDir: string, hero: "A" | "B"): Promise<void> {
  const preview = await serveFidelityDist(projectDir);
  const consoleErrors: string[] = [];
  const onConsole = (msg: { type: () => string; text: () => string }): void => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  };
  const onError = (error: Error): void => {
    consoleErrors.push(error.message);
  };
  page.on("console", onConsole);
  page.on("pageerror", onError);
  try {
    const copy = hero === "B" ? FIDELITY_COPY.heroB : FIDELITY_COPY.heroA;
    const still = hero === "B" ? "hero-B" : "hero-A";
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(preview.url, { waitUntil: "load", timeout: 15_000 });
    await expect(page.getByRole("heading", { name: copy.heading })).toBeVisible();
    await expect(page.getByRole("heading", { name: FIDELITY_COPY.story.heading })).toBeVisible();
    await expect(page.getByRole("heading", { name: FIDELITY_COPY.offer.heading })).toBeVisible();
    await page.getByRole("button", { name: "Visit hours" }).click();
    await expect(page.locator("#visit-panel")).toBeVisible();
    const desktopHero = path.join(projectDir, ".hitchhiker", "qa-desktop-hero.png");
    await page.locator("#hero").screenshot({ path: desktopHero, type: "png", animations: "disabled" });
    expect(landmarkDeltaForTest(desktopHero, fixturePath(`${still}-desktop.png`))).toBeLessThanOrEqual(
      readManifest().tolerances.landmark,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(preview.url, { waitUntil: "load", timeout: 15_000 });
    await expect(page.getByRole("heading", { name: copy.heading })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    );
    expect(overflow).toBe(true);
    const phoneHero = path.join(projectDir, ".hitchhiker", "qa-phone-hero.png");
    await page.locator("#hero").screenshot({ path: phoneHero, type: "png", animations: "disabled" });
    expect(landmarkDeltaForTest(phoneHero, fixturePath(`${still}-phone.png`))).toBeLessThanOrEqual(
      readManifest().tolerances.landmark,
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(preview.url, { waitUntil: "load", timeout: 15_000 });
    await expect(page.locator('[data-seam-fallback="hero-story"]')).toBeVisible();
    await expect(page.locator('[data-seam-clip="hero-story"]')).toBeHidden();
    expect(consoleErrors).toEqual([]);
    await page.goto("about:blank");
  } finally {
    page.off("console", onConsole);
    page.off("pageerror", onError);
    await preview.close();
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }

  if (!ffmpegAvailable()) {
    test.info().annotations.push({ type: "motion", description: "motion unverified: ffmpeg missing" });
  } else {
    const manifest = readManifest();
    for (const clip of ["hero-story", "story-offer"] as const) {
      const decoded = decodeClipFrames(
        path.join(projectDir, "dist", `${clip}.mp4`),
        path.join(projectDir, ".hitchhiker", "decode", clip),
      );
      expect(meanPngDelta(decoded.first, fixturePath(`${clip}-first.png`))).toBeLessThanOrEqual(manifest.tolerances.frame);
      expect(meanPngDelta(decoded.middle, fixturePath(`${clip}-middle.png`))).toBeLessThanOrEqual(manifest.tolerances.frame);
      expect(meanPngDelta(decoded.last, fixturePath(`${clip}-last.png`))).toBeLessThanOrEqual(manifest.tolerances.frame);
    }
    expect(sha256File(path.join(projectDir, "reference", "transitions", "hero-story", "approved.mp4"))).toBe(
      manifest.files["hero-story.mp4"],
    );
    expect(sha256File(path.join(projectDir, "reference", "transitions", "story-offer", "approved.mp4"))).toBe(
      manifest.files["story-offer.mp4"],
    );
  }

  const qa = (await import(pathToFileURL(packagedModule("qa", "src/index.ts")).href)) as {
    inspectReducedMotionHtml: (html: string) => Promise<{ ok: boolean; problems: readonly string[] }>;
    designGatesHold: (checks: Array<{ status: string; level: string; required: boolean }>) => boolean;
    siteDesignGatesPath: (root: string) => string;
    runSiteDesignGates: (request: {
      html: string;
      root: string;
      designMd?: string;
      assets?: Readonly<Record<string, Buffer | string>>;
      outputDir?: string;
    }) => Promise<{ hold: boolean; checks: Array<{ status: string; level: string; required: boolean; reason: string }> }>;
  };
  const dist = path.join(projectDir, "dist");
  const html = readFileSync(path.join(dist, "index.html"), "utf8");
  const reduced = await qa.inspectReducedMotionHtml(html);
  expect(reduced.ok, reduced.problems.join(" ")).toBe(true);
  const assets: Record<string, Buffer> = {};
  for (const name of readdirSync(dist)) {
    assets[`/${name}`] = readFileSync(path.join(dist, name));
  }
  const designMdPath = path.join(projectDir, "DESIGN.md");
  const gates = await qa.runSiteDesignGates({
    html,
    root: projectDir,
    assets,
    outputDir: dist,
    ...(existsSync(designMdPath) ? { designMd: readFileSync(designMdPath, "utf8") } : {}),
  });
  const held = gates.checks.filter(
    (check) => check.level !== "warn" && check.required && check.status !== "pass" && check.status !== "not-applicable",
  );
  expect(qa.designGatesHold(gates.checks), held.map((check) => check.reason).join(" ")).toBe(true);
  expect(gates.hold, held.map((check) => check.reason).join(" ")).toBe(true);
  const written = JSON.parse(readFileSync(qa.siteDesignGatesPath(projectDir), "utf8")) as { hold?: boolean };
  expect(written.hold).toBe(true);
}

async function openDesk(page: Page, root: string): Promise<void> {
  await page.goto(`${root}/approve`);
  const skip = page.getByRole("button", { name: "Skip tour" });
  if ((await skip.count()) > 0) await skip.click();
  await expect(page.locator("[data-blueprint-desk]")).toBeVisible();
}

async function drawBatch(page: Page, label: string): Promise<void> {
  const scenes = page.locator("[data-blueprint-scenes]");
  const form = scenes.locator("form").filter({ has: page.getByRole("button", { name: label }) }).first();
  await form.locator('input[name="confirm"]').check();
  await form.getByRole("button", { name: label }).click();
}

function compareReports(projectDir: string): BlueprintCompareReport[] {
  return comparePromptIds(projectDir)
    .map((promptId) => readBlueprintCompareReport(projectDir, promptId))
    .filter((report): report is BlueprintCompareReport => report !== null);
}

function assertCompareRan(projectDir: string): void {
  const reports = compareReports(projectDir);
  expect(reports.length).toBeGreaterThan(0);
  expect(reports.some((report) => report.clean === true)).toBe(true);
  expect(reports.some((report) => (report.checks ?? []).length > 0)).toBe(true);
  if (ffmpegAvailable()) {
    expect(reports.some((report) => report.dimensions?.motion === "pass")).toBe(true);
  }
}

function assertEvidenceHolds(projectDir: string): void {
  const revision = approvedRevisionDigest(projectDir);
  const digest = outputDigest(projectDir);
  expect(compareEvidenceHolds(projectDir, revision, digest)).toBe(true);
  const current = compareReports(projectDir).filter((report) => report.revision === revision);
  expect(current.length).toBeGreaterThan(0);
  for (const report of current) {
    expect(report.outputDigest).toBe(digest);
    expect((report.checks ?? []).length).toBeGreaterThan(0);
    expect(report.ready).toBe(true);
  }
}

async function repairHeroFromDesk(page: Page, url: string, projectDir: string): Promise<void> {
  await openDesk(page, url);
  const hero = page.locator('[data-compare-section="hero"]');
  await expect(hero.getByRole("button", { name: "Repair this section" })).toBeVisible();
  await hero.locator('select[name="dimension"]').selectOption("composition");
  await hero.getByLabel("Targeted correction").fill("Restore the approved lake field and landmark colours.");
  await hero.getByRole("button", { name: "Repair this section" }).click();
  await expect
    .poll(() => readSectionRepairLatest(projectDir)?.status ?? "", { timeout: 180_000 })
    .toMatch(/repaired|failed/);
  const repair = readSectionRepairLatest(projectDir);
  expect(repair?.sectionId).toBe("hero");
  expect(repair?.status).toBe("repaired");
  expect(repair?.before?.desktopShot ?? "").not.toBe("");
  expect(repair?.after?.desktopShot ?? "").not.toBe("");
  const html = readFileSync(path.join(projectDir, "dist", "index.html"), "utf8");
  expect(html).toContain("#ff00aa");
}

function approvedHashes(projectDir: string): Record<string, string> {
  return {
    hero: sha256File(path.join(projectDir, "reference", "scenes", "hero", "approved.png")),
    story: sha256File(path.join(projectDir, "reference", "scenes", "story", "approved.png")),
    offer: sha256File(path.join(projectDir, "reference", "scenes", "offer", "approved.png")),
    heroStory: sha256File(path.join(projectDir, "reference", "transitions", "hero-story", "approved.mp4")),
    storyOffer: sha256File(path.join(projectDir, "reference", "transitions", "story-offer", "approved.mp4")),
  };
}

function numberedPromptsHoldHandoff(projectDir: string): boolean {
  const dir = path.join(projectDir, ".hitchhiker", "prompts");
  if (!existsSync(dir)) return false;
  const names = readdirSync(dir).filter((name) => /^\d{3}\.md$/.test(name));
  if (names.length === 0) return false;
  return names.every((name) =>
    readFileSync(path.join(dir, name), "utf8").includes("<!-- hh:blueprint-handoff:start -->"),
  );
}

function pauseDetail(projectDir: string): string {
  const queue = readQueue(projectDir);
  const reports = compareReports(projectDir);
  const faults = reports.flatMap((report) => report.faults.map((fault) => fault.fault));
  return `${queue.pause?.reason ?? "unknown"} ${faults.join(" | ")}`.trim();
}

function writeExportStandIn(projectDir: string, hero: "A" | "B", withHandoff: boolean): void {
  mkdirSync(path.join(projectDir, "spec"), { recursive: true });
  mkdirSync(path.join(projectDir, ".hitchhiker", "prompts"), { recursive: true });
  mkdirSync(path.join(projectDir, "reference", "scenes", "hero"), { recursive: true });
  mkdirSync(path.join(projectDir, "reference", "scenes", "story"), { recursive: true });
  mkdirSync(path.join(projectDir, "reference", "scenes", "offer"), { recursive: true });
  mkdirSync(path.join(projectDir, "reference", "transitions", "hero-story"), { recursive: true });
  mkdirSync(path.join(projectDir, "reference", "transitions", "story-offer"), { recursive: true });
  const heroFile = hero === "B" ? "hero-B-desktop.png" : "hero-A-desktop.png";
  writeFileSync(path.join(projectDir, "reference", "scenes", "hero", "approved.png"), readFileSync(fixturePath(heroFile)));
  writeFileSync(path.join(projectDir, "reference", "scenes", "story", "approved.png"), readFileSync(fixturePath("story-desktop.png")));
  writeFileSync(path.join(projectDir, "reference", "scenes", "offer", "approved.png"), readFileSync(fixturePath("offer-desktop.png")));
  writeFileSync(path.join(projectDir, "reference", "transitions", "hero-story", "approved.mp4"), readFileSync(fixturePath("hero-story.mp4")));
  writeFileSync(
    path.join(projectDir, "reference", "transitions", "story-offer", "approved.mp4"),
    readFileSync(fixturePath("story-offer.mp4")),
  );
  const digest = (rel: string): string => sha256File(path.join(projectDir, rel));
  writeFileSync(
    path.join(projectDir, "spec", "SPEC.md"),
    [
      "# Site spec",
      "",
      `- hero: reference/scenes/hero/approved.png sha256:${digest("reference/scenes/hero/approved.png")}`,
      `- story: reference/scenes/story/approved.png sha256:${digest("reference/scenes/story/approved.png")}`,
      `- offer: reference/scenes/offer/approved.png sha256:${digest("reference/scenes/offer/approved.png")}`,
      `- hero to story: video reference/transitions/hero-story/approved.mp4 sha256:${digest("reference/transitions/hero-story/approved.mp4")}`,
      `- story to offer: video reference/transitions/story-offer/approved.mp4 sha256:${digest("reference/transitions/story-offer/approved.mp4")}`,
      "",
    ].join("\n"),
    "utf8",
  );
  const handoff = withHandoff
    ? "<!-- hh:blueprint-handoff:start -->\nBlueprint handoff\n<!-- hh:blueprint-handoff:end -->\n"
    : "Build the site.\n";
  writeFileSync(path.join(projectDir, ".hitchhiker", "prompts", "001.md"), handoff, "utf8");
}
