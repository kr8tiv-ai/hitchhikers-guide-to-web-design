/**
 * Spec 024. Blueprint desk and guided sample stay readable at desktop
 * and phone widths, with no horizontal overflow and a comparison grid.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");

test("blueprint desk layout stays clean at desktop and phone widths", async ({ page }) => {
  test.setTimeout(120_000);
  const sandbox = await mkdtemp(path.join(tmpdir(), "hh-spec024-ui-"));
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
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(url);
    await skipTour(page);
    await enterGuide(page);
    await openProjectFold(page);
    await expect(page.getByRole("button", { name: "Try the Guided Sample (Mostly Towels)" })).toBeVisible();
    await page.getByRole("button", { name: "Try the Guided Sample (Mostly Towels)" }).click();
    await expect(page.locator("[data-guided-sample]")).toBeVisible();
    await expect(page.locator("[data-guided-steps]")).toBeVisible();
    await page.getByRole("button", { name: "Continue to Imagine" }).click();

    const desk = page.locator("[data-blueprint-desk]");
    await expect(desk).toBeVisible();
    await expect(page.locator("[data-blueprint-next]")).toBeVisible();
    await assertNoOverflow(page);
    const desktopMain = await page.locator("main.hh-read").evaluate((node) => node.getBoundingClientRect().width);
    expect(desktopMain).toBeGreaterThan(700);

    await page.locator("[data-blueprint-next]").getByRole("button", { name: "Draw hero options" }).click();
    const options = page.locator('[data-scene-section="hero"] [data-scene-option]');
    await expect(options).toHaveCount(4);
    const first = await options.nth(0).boundingBox();
    const second = await options.nth(1).boundingBox();
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(second!.x).toBeGreaterThan(first!.x + 40);
    expect(first!.width).toBeGreaterThan(180);

    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoOverflow(page);
    const mobileFirst = await options.nth(0).boundingBox();
    const mobileSecond = await options.nth(1).boundingBox();
    expect(mobileFirst).not.toBeNull();
    expect(mobileSecond).not.toBeNull();
    expect(mobileSecond!.y).toBeGreaterThan(mobileFirst!.y + 40);
    expect(mobileFirst!.width).toBeGreaterThan(240);

    await options.nth(0).locator('input[name="candidate"]').check();
    await page.locator('[data-scene-section="hero"]').getByRole("button", { name: "Use this scene" }).click();
    await expect(page.locator('[data-scene-section="hero"] [data-scene-status]')).toHaveText("Approved");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await stopChild(child);
    await removeTempDir(sandbox);
  }
});

async function assertNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(1);
}

async function openProjectFold(page: Page): Promise<void> {
  const fold = page.locator("[data-project-fold]");
  if (!(await fold.evaluate((node) => node instanceof HTMLDetailsElement && node.open))) {
    await fold.locator(":scope > summary").click();
  }
}

async function enterGuide(page: Page): Promise<void> {
  const enter = page.getByRole("button", { name: "Enter the Guide" });
  if (await enter.count()) await enter.click();
}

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
