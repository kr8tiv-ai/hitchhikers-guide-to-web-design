/**
 * Spec 020. Full Imagine blueprint loop on the subscription path.
 * Imagine and Grok Build are stubbed. Compare, mobile, and performance gates are real.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { packagedModule } from "@hitchhiker/engine";
import { removeTempDir } from "../test/remove-temp.ts";
import {
  BUILD_LOG,
  IMAGINE_LOG,
  SECTION_COPY,
  builtSiteHtml,
  findOwnerJpeg,
  readUrl,
  seedBlueprintProject,
  seedLockedBlueprints,
  serveDist,
  sha256File,
  startBlueprintDesk,
  stopChild,
  writeBlueprintStills,
  writeOwnerJpeg,
} from "./blueprint-e2e-fixtures.ts";

const DIMENSIONS = [
  "composition",
  "spacing",
  "typography",
  "lighting",
  "color",
  "motion",
  "responsiveness",
] as const;

test("the Imagine blueprint loop builds a website at $0 paid API spend", async ({ page }) => {
  test.setTimeout(120_000);
  const started = Date.now();
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-blueprint-e2e-"));
  seedBlueprintProject(projectDir);
  const jpegPath = path.join(projectDir, "owner-lake.jpg");
  const jpegBytes = await writeOwnerJpeg(page, jpegPath);
  const jpegHash = sha256File(jpegPath);
  await writeBlueprintStills(page, projectDir);
  const child = startBlueprintDesk(projectDir, false);
  try {
    const url = await readUrl(child);
    const root = url.replace(/\/$/, "");
    await openDesk(page, root);

    // 1. Upload a real JPEG owner reference.
    const refs = page.locator("[data-blueprint-refs]");
    await refs.locator('input[type="file"]').setInputFiles(jpegPath);
    await refs.locator('select[name="role"]').selectOption("verbatim");
    await refs.locator('input[name="notes"]').fill("Must appear as the lake edge.");
    await refs.getByRole("button", { name: "Save reference" }).click();
    await expect(page.locator("[data-owner-ref]")).toContainText("verbatim");
    await expect(page.locator("[data-owner-ref]")).toContainText("Must appear as the lake edge.");
    const savedJpeg = findOwnerJpeg(projectDir);
    expect(sha256File(savedJpeg)).toBe(jpegHash);
    expect(readFileSync(savedJpeg).equals(jpegBytes)).toBe(true);

    // 2. DESIGN.md is locked. Confirm and edit the ordered lineup.
    expect(existsSync(path.join(projectDir, ".hitchhiker", "design-lock.json"))).toBe(true);
    const lineup = page.locator("[data-blueprint-lineup]");
    await expect(lineup.locator("[data-lineup-section]")).toHaveCount(3);
    await expect(lineup.locator('[data-lineup-section="hero"]')).toBeVisible();
    await expect(lineup.locator('[data-lineup-section="story"]')).toBeVisible();
    await expect(lineup.locator('[data-lineup-section="offer"]')).toBeVisible();
    const story = lineup.locator('[data-lineup-section="story"]');
    await story.locator('input[name="purpose"]').fill("Walk the quiet path beside the lake.");
    await story.getByRole("button", { name: "Save section" }).click();
    await expect(page.locator('[data-lineup-section="story"] input[name="purpose"]')).toHaveValue(
      "Walk the quiet path beside the lake.",
    );

    // 3. Mode selector, exact counts, subscription status, $0 API cost.
    const mode = page.locator("[data-blueprint-mode]");
    await expect(mode).toContainText("Quick");
    await expect(mode).toContainText("Studio");
    await expect(mode).toContainText("Cinematic");
    await expect(page.locator("[data-preflight-mode]")).toHaveText("Mode: Quick");
    await expect(page.locator("[data-preflight-hero]")).toHaveText("Hero candidates: 4");
    await expect(page.locator("[data-preflight-scenes]")).toHaveText("Dependent scene candidates: 2");
    await expect(page.locator("[data-preflight-clips]")).toHaveText("Transition clips: 2");
    await expect(page.locator("[data-preflight-total]")).toHaveText("Total outputs: 8");
    await expect(page.locator("[data-preflight-provider]")).toContainText("signed-in Grok CLI");
    await expect(page.locator("[data-preflight-provider]")).toContainText("paid API off");
    await expect(page.locator("[data-preflight-cost]")).toHaveText("$0 API cost (Grok subscription)");
    await mode.locator('input[name="mode"][value="studio"]').check();
    await mode.getByRole("button", { name: "Save mode" }).click();
    await expect(page.locator("[data-preflight-mode]")).toHaveText("Mode: Studio");
    await expect(page.locator("[data-preflight-total]")).toHaveText("Total outputs: 18");
    await page.locator("[data-blueprint-mode]").locator('input[name="mode"][value="cinematic"]').check();
    await page.locator("[data-blueprint-mode]").getByRole("button", { name: "Save mode" }).click();
    await expect(page.locator("[data-preflight-mode]")).toHaveText("Mode: Cinematic");
    await expect(page.locator("[data-preflight-hero]")).toHaveText("Hero candidates: 5");
    await page.locator("[data-blueprint-mode]").locator('input[name="mode"][value="quick"]').check();
    await page.locator("[data-blueprint-mode]").getByRole("button", { name: "Save mode" }).click();
    await expect(page.locator("[data-preflight-mode]")).toHaveText("Mode: Quick");
    await expect(page.locator("[data-preflight-cost]")).toHaveText("$0 API cost (Grok subscription)");

    // 4. Hero, visual identity, dependent scenes, tweak.
    await drawBatch(page, "Draw hero options");
    const hero = page.locator('[data-scene-section="hero"]');
    await expect(hero.locator("[data-scene-option]")).toHaveCount(4);
    await hero.locator('[data-scene-option] input[name="candidate"]').first().check();
    await hero.getByRole("button", { name: "Use this scene" }).click();
    await expect(page.locator('[data-scene-section="hero"] [data-scene-status]')).toHaveText("Approved");
    expect(existsSync(path.join(projectDir, ".hitchhiker", "visual-identity.json"))).toBe(true);
    await expect(page.locator("[data-visual-identity-hash]")).toBeVisible();

    await drawBatch(page, "Draw all remaining sections (2)");
    await expect(page.locator('[data-scene-section="story"] [data-scene-option]')).toHaveCount(1);
    await expect(page.locator('[data-scene-section="offer"] [data-scene-option]')).toHaveCount(1);
    const imagineLog = readFileSync(path.join(projectDir, ".hitchhiker", IMAGINE_LOG), "utf8");
    expect(imagineLog).toContain("Visual identity .hitchhiker/visual-identity.json");
    expect(imagineLog).toMatch(/Section: Story/);
    expect(imagineLog).toMatch(/Section: Offer/);

    const storyScene = page.locator('[data-scene-section="story"]');
    await storyScene.locator('[data-tweak-option] input[name="candidate"]').first().check();
    await storyScene.locator('textarea[name="changes"]').fill("warmer rim light and cleaner headline space");
    await storyScene.locator('[data-scene-tweak] input[name="confirm"]').check();
    await storyScene.getByRole("button", { name: "Tweak this option" }).click();
    const preview = page.locator('[data-tweak-preview="story"]');
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("Before");
    await expect(preview).toContainText("After");
    await expect(preview.locator("img")).toHaveCount(2);
    await expect(preview.locator("[data-tweak-note]")).toContainText("warmer rim light and cleaner headline space");
    await preview.getByRole("button", { name: "Use this scene" }).click();
    await expect(page.locator('[data-scene-section="story"] [data-scene-status]')).toHaveText("Approved");

    const offer = page.locator('[data-scene-section="offer"]');
    await offer.locator('[data-scene-option] input[name="candidate"]').first().check();
    await offer.getByRole("button", { name: "Use this scene" }).click();
    await expect(page.locator('[data-scene-section="offer"] [data-scene-status]')).toHaveText("Approved");

    // 5. The signed-in CLI cannot pin both ends of a video seam. Refuse the
    // unpinned draw, then lock designed handovers so the $0 build can continue.
    const seams = page.locator("[data-blueprint-seams]");
    await seams.locator("form").filter({ has: page.getByRole("button", { name: "Draw all remaining transitions (2)" }) }).locator('input[name="confirm"]').check();
    await seams.getByRole("button", { name: "Draw all remaining transitions (2)" }).click();
    await expect(page.locator("body")).toContainText("cannot pin both ends of a video transition");
    await expect(page.locator("body")).toContainText("designed handover");
    await expect(page.locator("body")).toContainText("bring your own transition clip");
    expect(readFileSync(path.join(projectDir, ".hitchhiker", IMAGINE_LOG), "utf8")).not.toContain("Save the video bytes");
    await openDesk(page, root);
    const firstSeam = page.locator('[data-seam="hero-story"]');
    await expect(firstSeam.locator("[data-transition-option]")).toHaveCount(0);
    await firstSeam.getByRole("button", { name: "Use a designed handover" }).click();
    await expect(page.locator('[data-seam="hero-story"] [data-seam-status]')).toHaveText("Handover");
    await page.locator('[data-seam="story-offer"]').getByRole("button", { name: "Use a designed handover" }).click();
    await expect(page.locator('[data-seam="story-offer"] [data-seam-status]')).toHaveText("Handover");

    const layers = page.locator('[data-production-layers="hero"]');
    await layers.locator("summary").click();
    await layers.getByLabel("Glass panels").check();
    await layers.getByRole("button", { name: "Save layers" }).click();
    await page.locator('[data-production-layers="hero"] summary').click();
    await expect(page.locator('[data-production-layers="hero"]').getByLabel("Glass panels")).toBeChecked();
    const layerFile = JSON.parse(readFileSync(path.join(projectDir, ".hitchhiker", "blueprint-layers.json"), "utf8")) as {
      sections: Array<{ sectionId: string; glassPanels: { enabled: boolean } }>;
    };
    expect(layerFile.sections.find((row) => row.sectionId === "hero")?.glassPanels.enabled).toBe(true);

    // 6. Build my website writes the spec package and finishes the queue.
    await page.locator("[data-blueprint-export]").getByRole("button", { name: "Build my website" }).click();
    await expect.poll(() => existsSync(path.join(projectDir, "spec", "SPEC.md")), { timeout: 10_000 }).toBe(true);
    for (const rel of ["spec/SPEC.md", "spec/DESIGN.md", "spec/STACK.md", "spec/LAYERS.json"]) {
      expect(existsSync(path.join(projectDir, rel)), rel).toBe(true);
    }
    const specPrompts = readdirSync(path.join(projectDir, "spec", "prompts")).filter((name) => name.endsWith(".md"));
    expect(specPrompts.length).toBeGreaterThan(0);
    const buildPrompts = readdirSync(path.join(projectDir, ".hitchhiker", "prompts")).filter((name) => /^\d{3}\.md$/.test(name));
    expect(buildPrompts.length).toBeGreaterThan(0);
    for (const name of buildPrompts) {
      const text = readFileSync(path.join(projectDir, ".hitchhiker", "prompts", name), "utf8");
      expect(text).toContain("<!-- hh:blueprint-handoff:start -->");
      expect(text).toContain("<!-- hh:blueprint-handoff:end -->");
    }
    await expect.poll(() => queueFinished(projectDir), { timeout: 90_000 }).toBe(true);

    // 7. Built site at desktop and mobile, compare gate, mobile, reduced motion, performance.
    const previewSite = await serveDist(projectDir);
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => {
      consoleErrors.push(error.message);
    });
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(previewSite.url, { waitUntil: "load" });
      await expect(page.getByRole("heading", { name: SECTION_COPY.hero.heading })).toBeVisible();
      await expect(page.getByRole("heading", { name: SECTION_COPY.story.heading })).toBeVisible();
      await expect(page.getByRole("heading", { name: SECTION_COPY.offer.heading })).toBeVisible();
      await expect(page.locator(".glass").first()).toBeVisible();
      const glass = await page.locator(".glass").first().evaluate((node) => getComputedStyle(node).backdropFilter);
      expect(glass === "none" ? "" : glass).not.toBe("");
      await page.getByRole("button", { name: "Visit hours" }).click();
      await expect(page.locator("#visit-panel")).toBeVisible();
      await page.getByRole("button", { name: "Visit hours" }).focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#visit-panel")).toBeHidden();
      expect(consoleErrors).toEqual([]);

      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(previewSite.url, { waitUntil: "load" });
      await expect(page.getByRole("heading", { name: SECTION_COPY.hero.heading })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
      expect(overflow).toBe(true);
      await page.getByRole("link", { name: "Story" }).click();
      await expect(page.locator("#story")).toBeVisible();
    } finally {
      await previewSite.close();
    }

    for (const promptId of ["002", "003", "004"]) {
      const report = readCompare(projectDir, promptId);
      expect(report.clean, promptId).toBe(true);
      for (const dimension of DIMENSIONS) {
        if (dimension === "motion") {
          expect(["pass", "not-applicable"], `${promptId} ${dimension}`).toContain(report.dimensions[dimension]);
          continue;
        }
        expect(report.dimensions[dimension], `${promptId} ${dimension}`).toBe("pass");
      }
    }

    const qa = (await import(pathToFileURL(packagedModule("qa", "src/index.ts")).href)) as {
      inspectMobileFixtureHtml: (html: string) => Promise<{
        choreography: { ok: boolean; faults: Array<{ message: string }> };
        awkward: { ok: boolean; faults: Array<{ message: string }> };
      }>;
      inspectReducedMotionHtml: (html: string) => Promise<{ ok: boolean; problems: readonly string[] }>;
      scanBuiltOutput: (root: string) => { files: unknown[]; sources: unknown[] };
      evaluateBlueprintPerformance: (input: { files: unknown[]; sources: unknown[] }) => {
        status: string;
        reasons: string[];
      };
    };
    const html = builtSiteHtml(projectDir);
    const mobile = await qa.inspectMobileFixtureHtml(html);
    expect(mobile.choreography.ok, mobile.choreography.faults.map((fault) => fault.message).join(" ")).toBe(true);
    expect(mobile.awkward.ok, mobile.awkward.faults.map((fault) => fault.message).join(" ")).toBe(true);
    const reduced = await qa.inspectReducedMotionHtml(html);
    expect(reduced.ok, reduced.problems.join(" ")).toBe(true);
    const scanned = qa.scanBuiltOutput(path.join(projectDir, "dist"));
    const budget = qa.evaluateBlueprintPerformance({ files: scanned.files, sources: scanned.sources });
    expect(budget.status, budget.reasons.join(" ")).toBe("PASS");

    // 8. Owner JPEG stays byte-identical. Paid REST stays off.
    expect(readFileSync(findOwnerJpeg(projectDir)).equals(jpegBytes)).toBe(true);
    expect(sha256File(findOwnerJpeg(projectDir))).toBe(jpegHash);
    assertNoPaidSpend(projectDir);
    expect(Date.now() - started).toBeLessThan(45_000);
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

test("a mismatched built section repairs, then pauses for owner review", async ({ page }) => {
  test.setTimeout(120_000);
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-blueprint-e2e-miss-"));
  seedBlueprintProject(projectDir);
  await writeBlueprintStills(page, projectDir);
  seedLockedBlueprints(projectDir);
  const child = startBlueprintDesk(projectDir, true);
  try {
    const url = await readUrl(child);
    await openDesk(page, url.replace(/\/$/, ""));
    await page.locator("[data-blueprint-export]").getByRole("button", { name: "Build my website" }).click();
    await expect.poll(() => queuePaused(projectDir), { timeout: 90_000 }).toBe(true);
    const queue = JSON.parse(readFileSync(path.join(projectDir, ".hitchhiker", "queue.json"), "utf8")) as {
      pause?: { reason?: string };
    };
    expect(queue.pause?.reason).toBe("comp-mismatch");
    const buildLog = readFileSync(path.join(projectDir, ".hitchhiker", BUILD_LOG), "utf8");
    const heroRuns = buildLog.split("\n").filter((line) => line.trim() === "002").length;
    expect(heroRuns).toBeGreaterThan(1);
    const report = readCompare(projectDir, "002");
    expect(report.clean).toBe(false);
    expect(report.repairRounds).toBeGreaterThan(0);
    expect(report.composites.length).toBeGreaterThan(0);
    for (const rel of report.composites) {
      expect(existsSync(path.join(projectDir, rel)), rel).toBe(true);
    }
    await page.goto(`${url.replace(/\/$/, "")}/approve`);
    await expect(page.locator("[data-blueprint-compare]")).toBeVisible();
    await expect(page.locator("[data-blueprint-compare]")).toContainText("does not match the locked blueprint");
    assertNoPaidSpend(projectDir);
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

async function openDesk(page: Page, root: string): Promise<void> {
  await page.goto(`${root}/approve`);
  const skip = page.getByRole("button", { name: "Skip tour" });
  if (await skip.count()) await skip.click();
  await expect(page.locator("[data-blueprint-desk]")).toBeVisible();
}

async function drawBatch(page: Page, label: string): Promise<void> {
  const scenes = page.locator("[data-blueprint-scenes]");
  const form = scenes.locator("form").filter({ has: page.getByRole("button", { name: label }) }).first();
  await form.locator('input[name="confirm"]').check();
  await form.getByRole("button", { name: label }).click();
}

function queueFinished(projectDir: string): boolean {
  const file = path.join(projectDir, ".hitchhiker", "queue.json");
  if (!existsSync(file)) return false;
  const queue = JSON.parse(readFileSync(file, "utf8")) as {
    items?: Array<{ status?: string }>;
    pause?: unknown;
  };
  if (queue.pause !== undefined) return false;
  const items = queue.items ?? [];
  return items.length > 0 && items.every((item) => item.status === "passed");
}

function queuePaused(projectDir: string): boolean {
  const file = path.join(projectDir, ".hitchhiker", "queue.json");
  if (!existsSync(file)) return false;
  const queue = JSON.parse(readFileSync(file, "utf8")) as { pause?: { reason?: string } };
  return queue.pause?.reason === "comp-mismatch";
}

function readCompare(
  projectDir: string,
  promptId: string,
): {
  clean: boolean;
  repairRounds: number;
  dimensions: Record<string, string>;
  composites: string[];
} {
  return JSON.parse(
    readFileSync(path.join(projectDir, ".hitchhiker", "qa", `blueprint-compare-${promptId}.json`), "utf8"),
  ) as {
    clean: boolean;
    repairRounds: number;
    dimensions: Record<string, string>;
    composites: string[];
  };
}

function assertNoPaidSpend(projectDir: string): void {
  const media = JSON.parse(readFileSync(path.join(projectDir, ".hitchhiker", "assets", "media.json"), "utf8")) as {
    api?: unknown;
  };
  expect(media.api === true).toBe(false);
  const spend = path.join(projectDir, ".hitchhiker", "assets", "spend.json");
  if (!existsSync(spend)) return;
  const ledger = JSON.parse(readFileSync(spend, "utf8")) as {
    spentUsd?: number;
    holds?: unknown[];
    entries?: unknown[];
  };
  expect(ledger.spentUsd ?? 0).toBe(0);
  expect(ledger.holds ?? []).toEqual([]);
}
