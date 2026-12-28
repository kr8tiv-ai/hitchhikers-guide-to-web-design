/**
 * The blueprint desk offers Quick, Studio, and Cinematic, then refreshes
 * the pre-flight summary after the owner saves a mode.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import {
  approveScene,
  recordSceneCandidates,
  renderSiteBrief,
  sceneCandidateRel,
  writeDesignLock,
  writeSectionLineup,
  type SiteBrief,
} from "@hitchhiker/engine";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

test("the blueprint desk saves Studio and updates the pre-flight summary", async ({ page }) => {
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-blueprint-modes-"));
  seed(projectDir);
  const child = startDesk(projectDir);
  try {
    const url = await readUrl(child);
    await page.goto(`${url.replace(/\/$/, "")}/approve`);
    const skip = page.getByRole("button", { name: "Skip tour" });
    if (await skip.count()) await skip.click();
    const desk = page.locator("[data-blueprint-desk]");
    await expect(desk).toBeVisible();
    await expect(desk.locator("[data-blueprint-mode]")).toContainText("Quick");
    await expect(desk.locator("[data-blueprint-mode]")).toContainText("Studio");
    await expect(desk.locator("[data-blueprint-mode]")).toContainText("Cinematic");
    await expect(desk.locator("[data-preflight-total]")).toHaveText("Total outputs: 6");
    await expect(desk.locator("[data-preflight-cost]")).toHaveText("$0 API cost (Grok subscription)");
    await expect(desk.getByRole("button", { name: "Explore more" }).first()).toBeVisible();
    await desk.locator('input[name="mode"][value="studio"]').check();
    await desk.getByRole("button", { name: "Save mode" }).click();
    await expect(page.locator("[data-preflight-mode]")).toHaveText("Mode: Studio");
    await expect(page.locator("[data-preflight-scenes]")).toHaveText("Dependent scene candidates: 4");
    await expect(page.locator("[data-preflight-clips]")).toHaveText("Transition clips: 3");
    await expect(page.locator("[data-preflight-total]")).toHaveText("Total outputs: 11");
    await expect(page.locator("[data-visual-identity]")).toContainText("written after the hero scene is approved");
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

test("an approved scene shows a compact production layers drawer", async ({ page }) => {
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-blueprint-layers-"));
  seed(projectDir);
  const rel = sceneCandidateRel("hero", 1);
  mkdirSync(path.join(projectDir, "reference", "scenes", "hero"), { recursive: true });
  writeFileSync(path.join(projectDir, rel), PNG);
  recordSceneCandidates(projectDir, "hero", [{ file: rel, sha256: "x", prompt: "hero" }]);
  approveScene(projectDir, "hero", rel);
  const child = startDesk(projectDir);
  try {
    const url = await readUrl(child);
    await page.goto(`${url.replace(/\/$/, "")}/approve`);
    const skip = page.getByRole("button", { name: "Skip tour" });
    if (await skip.count()) await skip.click();
    const hero = page.locator('[data-scene-section="hero"]');
    const drawer = hero.locator('[data-production-layers="hero"]');
    await expect(drawer).toBeVisible();
    await expect(drawer.locator("summary")).toHaveText("Production layers");
    await expect(page.locator('[data-production-layers="path"]')).toHaveCount(0);
    await drawer.locator("summary").click();
    await drawer.getByLabel("Glass panels").check();
    await drawer.getByRole("button", { name: "Save layers" }).click();
    await expect(page.locator('[data-production-layers="hero"]')).toBeVisible();
    await page.locator('[data-production-layers="hero"] summary').click();
    await expect(page.locator('[data-production-layers="hero"]').getByLabel("Glass panels")).toBeChecked();
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

test("the blueprint desk picks a scene thumbnail and shows a before and after tweak", async ({ page }) => {
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-blueprint-tweak-"));
  seed(projectDir);
  seedTweak(projectDir);
  const child = startDesk(projectDir);
  try {
    const url = await readUrl(child);
    await page.goto(`${url.replace(/\/$/, "")}/approve`);
    const skip = page.getByRole("button", { name: "Skip tour" });
    if (await skip.count()) await skip.click();
    const desk = page.locator("[data-blueprint-desk]");
    await expect(desk).toBeVisible();
    await expect(desk.locator('input[type="text"][name="candidate"]')).toHaveCount(0);
    const hero = desk.locator('[data-scene-section="hero"]');
    await hero.locator('[data-tweak-option] input[name="candidate"]').first().check();
    await hero.locator('textarea[name="changes"]').fill("warmer rim light and cleaner headline space");
    await expect(hero.locator("[data-tweak-preview]")).toBeVisible();
    await expect(hero.locator("[data-tweak-preview]")).toContainText("Before");
    await expect(hero.locator("[data-tweak-preview]")).toContainText("After");
    await expect(hero.locator("[data-tweak-preview] img")).toHaveCount(2);
    await page.setViewportSize({ width: 1440, height: 900 });
    const desktopBefore = await hero.locator("[data-tweak-preview] figure").nth(0).boundingBox();
    const desktopAfter = await hero.locator("[data-tweak-preview] figure").nth(1).boundingBox();
    expect(desktopBefore).not.toBeNull();
    expect(desktopAfter).not.toBeNull();
    expect(desktopAfter!.x).toBeGreaterThan(desktopBefore!.x + 40);
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileBefore = await hero.locator("[data-tweak-preview] figure").nth(0).boundingBox();
    const mobileAfter = await hero.locator("[data-tweak-preview] figure").nth(1).boundingBox();
    expect(mobileBefore).not.toBeNull();
    expect(mobileAfter).not.toBeNull();
    expect(mobileAfter!.y).toBeGreaterThan(mobileBefore!.y + 40);
    await expect(hero.locator("[data-tweak-note]")).toContainText("warmer rim light and cleaner headline space");
    await expect(hero.getByRole("button", { name: "Use this scene" }).last()).toBeVisible();
    await expect(hero.locator("[data-scene-tweak]")).toContainText("$0 API cost (Grok subscription)");
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

function briefDraft(): SiteBrief {
  const line = "The site helps a visitor book a visit.";
  return {
    goal: line,
    visitor: line,
    action: line,
    offer: line,
    vibe: line,
    references: line,
    exists: line,
    protected: line,
    motion: line,
    limits: line,
    hosting: line,
    pages: line,
    features: line,
    maintainer: line,
    cadence: line,
    languages: line,
    imagery: line,
    budget: line,
    session: line,
    logo: line,
    palette: line,
    coverage: line,
  };
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function seedTweak(projectDir: string): void {
  const first = sceneCandidateRel("hero", 1);
  const tweaked = "reference/scenes/hero/upload-1.png";
  mkdirSync(path.join(projectDir, "reference", "scenes", "hero"), { recursive: true });
  writeFileSync(path.join(projectDir, first), PNG);
  writeFileSync(path.join(projectDir, tweaked), Buffer.concat([PNG, Buffer.from("tweak")]));
  recordSceneCandidates(projectDir, "hero", [
    { file: first, sha256: "x", prompt: "hero" },
    {
      file: tweaked,
      sha256: "y",
      prompt: "tweak",
      parentFile: first,
      editNote: "warmer rim light and cleaner headline space",
    },
  ]);
}

function seed(projectDir: string): void {
  const hitch = path.join(projectDir, ".hitchhiker");
  mkdirSync(hitch, { recursive: true });
  writeFileSync(path.join(hitch, "sitemap.md"), "# Sitemap\n\n## Primary\n\n- Home at /\n  - Hero\n  - Path\n", "utf8");
  writeFileSync(path.join(hitch, "wireframe.md"), "# Wireframe\n\n## Home\n", "utf8");
  writeFileSync(path.join(hitch, "SITE-BRIEF.md"), renderSiteBrief(briefDraft()));
  writeFileSync(path.join(projectDir, "DESIGN.md"), "# Design\n\nA quiet page.\n", "utf8");
  writeFileSync(
    path.join(hitch, "directions.json"),
    `${JSON.stringify({
      pickedId: "dir-sample",
      directions: [
        {
          id: "dir-sample",
          name: "Sample",
          description: "A quiet direction.",
          citationId: "sample",
          title: "Sample",
          url: "https://example.com/sample",
          display: "General Sans",
          body: "General Sans",
          sectionOrder: ["hero"],
          hue: "#1f6b4a",
        },
      ],
    })}\n`,
  );
  writeFileSync(
    path.join(hitch, "design-stages.json"),
    `${JSON.stringify({
      sitemap: "Approved.",
      wireframe: "Approved.",
      styleGuide: "Approved.",
      direction: "Approved.",
    })}\n`,
  );
  writeFileSync(
    path.join(hitch, "brief-pending.json"),
    `${JSON.stringify({
      status: "approved",
      draft: briefDraft(),
      buildStarted: false,
      planApproved: true,
      error: "",
      note: "",
      fallback: false,
    })}\n`,
  );
  writeDesignLock(projectDir, "dir-sample");
  writeSectionLineup(projectDir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
}

function startDesk(projectDir: string): ChildProcess {
  const serverFile = path.resolve(here, "../src/server/server.ts");
  return spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource()], {
    env: {
      ...process.env,
      HH_E2E_PROJECT: projectDir,
      HH_E2E_SERVER: pathToFileURL(serverFile).href,
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

function childSource(): string {
  return `
    const specifier = process.env.HH_E2E_SERVER;
    const projectDir = process.env.HH_E2E_PROJECT;
    const loaded = await import(specifier);
    const handle = await loaded.startServer({ projectDir, open: false });
    process.stdout.write(handle.url + "\\n");
  `;
}

function readUrl(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`desk did not print a URL\n${stderr}`)), 20_000);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
      const line = stdout.split(/\n/).find((item) => item.startsWith("http://127.0.0.1:"));
      if (line !== undefined) {
        clearTimeout(timer);
        resolve(line.trim());
      }
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`desk exited ${code ?? "null"}\n${stderr}\n${stdout}`));
    });
  });
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 5_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
