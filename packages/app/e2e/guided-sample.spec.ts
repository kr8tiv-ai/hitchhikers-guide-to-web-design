/**
 * Spec 022. Walk the Mostly Towels guided sample from the welcome desk
 * to a live local preview with zero credentials and zero console errors.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");

test("the guided sample walks Mostly Towels from welcome to a live preview at $0", async ({ page }) => {
  test.setTimeout(120_000);
  const sandbox = await mkdtemp(path.join(tmpdir(), "hh-guided-e2e-"));
  const child = startHoldingDesk(sandbox);
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  try {
    const url = await readUrl(child);
    const root = url.replace(/\/$/, "");
    await page.goto(url);
    await skipTour(page);
    await openProjectFold(page);
    await expect(page.getByRole("button", { name: "Try the Guided Sample (Mostly Towels)" })).toBeVisible();
    await page.getByRole("button", { name: "Try the Guided Sample (Mostly Towels)" }).click();
    await expect(page.locator("[data-guided-sample-mode]")).toHaveText("Guided Sample Mode ($0, no credentials required)");
    await expect(page.locator("[data-guided-stage='describe']")).toBeVisible();
    await expect(page.locator("[data-guided-brief]")).toContainText("Mostly Towels");
    await page.getByRole("button", { name: "Continue to Imagine" }).click();

    const desk = page.locator("[data-blueprint-desk]");
    await expect(desk).toBeVisible();
    await expect(page.locator("[data-preflight-cost]")).toHaveText("$0, no credentials required");
    await desk.locator('input[name="mode"][value="studio"]').check();
    await desk.getByRole("button", { name: "Save mode" }).click();
    await expect(page.locator("[data-preflight-mode]")).toHaveText("Mode: Studio");
    await desk.locator('input[name="mode"][value="cinematic"]').check();
    await desk.getByRole("button", { name: "Save mode" }).click();
    await expect(page.locator("[data-preflight-mode]")).toHaveText("Mode: Cinematic");
    await desk.locator('input[name="mode"][value="quick"]').check();
    await desk.getByRole("button", { name: "Save mode" }).click();
    await expect(page.locator("[data-preflight-mode]")).toHaveText("Mode: Quick");

    await page.locator("[data-blueprint-next]").getByRole("button", { name: "Draw hero options" }).click();
    const hero = page.locator('[data-scene-section="hero"]');
    await expect(hero.locator("[data-scene-option]")).toHaveCount(4);
    await hero.locator('[data-scene-option] input[name="candidate"]').first().check();
    await hero.getByRole("button", { name: "Use this scene" }).click();
    await expect(page.locator("[data-visual-identity-hash]")).toBeVisible();
    await expect(page.locator("[data-guided-identity]")).toContainText("Hero visual identity extracted");

    await page.locator("[data-blueprint-next]").getByRole("button", { name: "Draw Shop" }).click();
    const shop = page.locator('[data-scene-section="shop"]');
    await expect(shop.locator("[data-scene-option]")).toHaveCount(1);
    const visit = page.locator('[data-scene-section="visit"]');
    await expect(visit.locator("[data-scene-option]")).toHaveCount(0);
    await shop.locator('[data-tweak-option] input[name="candidate"]').first().check();
    await shop.locator('textarea[name="changes"]').fill("warmer rim light and cleaner headline space");
    await shop.getByRole("button", { name: "Tweak this option" }).click();
    const tweak = page.locator('[data-tweak-preview="shop"]');
    await expect(tweak).toBeVisible();
    await expect(tweak).toContainText("Before");
    await expect(tweak).toContainText("After");
    await expect(tweak.locator("img")).toHaveCount(2);
    await tweak.getByRole("button", { name: "Use this scene" }).click();
    await expect(page.locator('[data-scene-section="shop"] [data-scene-status]')).toHaveText("Approved");

    await page.locator("[data-blueprint-next]").getByRole("button", { name: "Draw Visit" }).click();
    await expect(visit.locator("[data-scene-option]")).toHaveCount(1);
    await visit.locator('[data-scene-option] input[name="candidate"]').first().check();
    await visit.getByRole("button", { name: "Use this scene" }).click();
    await expect(page.locator('[data-scene-section="visit"] [data-scene-status]')).toHaveText("Approved");

    await page.locator("[data-blueprint-next]").getByRole("button", { name: "Draw hero -> shop" }).click();
    const firstSeam = page.locator('[data-seam="hero-shop"]');
    await expect(firstSeam.locator("[data-transition-option]")).toHaveCount(1);
    const secondSeam = page.locator('[data-seam="shop-visit"]');
    await expect(secondSeam.locator("[data-transition-option]")).toHaveCount(0);
    await firstSeam.locator('[data-transition-option] input[name="candidate"]').first().check();
    await firstSeam.getByRole("button", { name: "Use this transition" }).click();
    await expect(page.locator('[data-seam="hero-shop"] [data-seam-status]')).toHaveText("Approved");
    await page.locator("[data-blueprint-next]").getByRole("button", { name: "Draw shop -> visit" }).click();
    await expect(secondSeam.locator("[data-transition-option]")).toHaveCount(1);
    await secondSeam.locator('[data-transition-option] input[name="candidate"]').first().check();
    await secondSeam.getByRole("button", { name: "Use this transition" }).click();
    await expect(page.locator('[data-seam="shop-visit"] [data-seam-status]')).toHaveText("Approved");

    await page.locator("[data-blueprint-next]").getByRole("button", { name: "Build my website" }).click();
    const sample = path.join(sandbox, "Hitchhiker Sites", "mostly-towels-guided-sample");
    await expect.poll(() => existsSync(path.join(sample, "dist", "index.html")), { timeout: 20_000 }).toBe(true);
    await expect(page.locator("[data-guided-preview]")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-guided-compare="hero"] [data-side-by-side="hero"]')).toBeVisible();
    await expect(page.locator("[data-guided-preview]")).toContainText(/Illustrative comparison|Open live preview/);
    await expect(page.locator("[data-guided-preview]")).toContainText(/simulated/i);
    await expect(page.locator('[data-guided-compare="hero"] figcaption', { hasText: "Built section" })).toHaveCount(0);

    const frame = page.frameLocator("[data-guided-preview-frame]");
    await expect(frame.getByRole("heading", { name: "Mostly Towels" })).toBeVisible();
    await expect(frame.locator("#shop")).toContainText(/warmer rim light|tweak/i);
    await frame.getByRole("button", { name: "Visit hours" }).click();
    await expect(frame.locator("#visit-panel")).toBeVisible();
    await frame.getByRole("link", { name: "Shop" }).click();
    await expect(frame.locator("#shop")).toBeVisible();
    await page.keyboard.press("Tab");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(frame.getByRole("heading", { name: "Mostly Towels" })).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`${root}/guided-sample/preview/`);
    await expect(page.getByRole("heading", { name: "Mostly Towels" })).toBeVisible();
    await page.getByRole("button", { name: "Visit hours" }).click();
    await expect(page.locator("#visit-panel")).toBeVisible();
    expect(errors, errors.join("\n")).toEqual([]);

    await page.goto(`${root}/approve`);
    await page.getByRole("button", { name: "Start my real project" }).click();
    await expect(page.getByRole("heading", { name: "Start a project" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try the Guided Sample (Mostly Towels)" })).toBeVisible();
  } finally {
    await stopChild(child);
    await removeTempDir(sandbox);
  }
});

function startHoldingDesk(sandbox: string): ChildProcess {
  const serverFile = path.resolve(here, "../src/server/server.ts");
  const env = { ...process.env };
  delete env.HH_CASSETTE;
  delete env.HH_GUIDE_CASSETTE;
  env.HH_DESK_DIR = repo;
  env.HH_E2E_PROJECT = sandbox;
  env.HH_PROJECT_HOME = path.join(sandbox, ".hh-save-home");
  env.HH_E2E_SERVER = pathToFileURL(serverFile).href;
  env.XAI_API_KEY = "";
  return spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource()], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

function childSource(): string {
  return `
    const specifier = process.env.HH_E2E_SERVER;
    const projectDir = process.env.HH_DESK_DIR;
    const loaded = await import(specifier);
    const handle = await loaded.startServer({ projectDir, open: false });
    process.stdout.write(handle.url + "\\n");
    await new Promise(() => {});
  `;
}

async function openProjectFold(page: Page): Promise<void> {
  const fold = page.locator("[data-project-fold]");
  if (!(await fold.evaluate((node) => node instanceof HTMLDetailsElement && node.open))) {
    await fold.locator(":scope > summary").click();
  }
}

async function skipTour(page: Page): Promise<void> {
  const skip = page.getByRole("button", { name: "Skip tour" });
  if (await skip.count()) await skip.click();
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
