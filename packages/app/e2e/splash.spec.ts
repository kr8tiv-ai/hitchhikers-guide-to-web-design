/**
 * Spec 041 removed the splash. Reloading opens the saved current step
 * and moves focus to a visible element.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const WIDTHS = [
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const;

test.describe("reload opens the current step", () => {
  let child: ChildProcess;
  let url = "";
  let projectDir = "";

  test.beforeAll(async () => {
    projectDir = await mkdtemp(path.join(tmpdir(), "hh-splash-"));
    const serverFile = path.resolve(here, "../src/server/server.ts");
    child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource()], {
      env: {
        ...process.env,
        HH_E2E_PROJECT: projectDir,
        HH_E2E_SERVER: pathToFileURL(serverFile).href,
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    url = await readUrl(child);
  });

  test.afterAll(async () => {
    if (child !== undefined) await stopChild(child);
    if (projectDir.length > 0) await removeTempDir(projectDir);
  });

  test("the desk opens on the question with no splash", async ({ page }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    for (const size of WIDTHS) {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await expect(page.locator("[data-splash]")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Enter the Guide" })).toHaveCount(0);
      await expect(page.locator("[data-chat-shell]")).toBeVisible();
      await expect(page.locator("#hh-card-ask")).toBeVisible();
    }
    expect(errors).toEqual([]);
  });

  test("the skip link moves focus to the question", async ({ page }) => {
    test.setTimeout(90_000);
    for (const size of WIDTHS) {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.locator("[data-hh-ready]").waitFor();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("link", { name: "Skip to the question" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.locator("#hh-card-ask")).toBeFocused();
      await expectHeadingInView(page);
    }
  });

  test("reload keeps the saved question and focuses a visible element", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    const skip = page.getByRole("button", { name: "Skip tour" });
    if (await skip.count()) await skip.click();
    await page.locator("#hh-card-draft").fill("Finca Directa");
    await page.locator('[data-action="answer"]').click();
    await expect(page.locator("[data-question-id='Q-02']")).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-splash]")).toHaveCount(0);
    await expect(page.locator("[data-question-id='Q-02']")).toBeVisible();
    await expectVisibleFocus(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-question-id='Q-02']")).toBeVisible();
    await expect(page.locator("[data-action='answer']")).toBeVisible();
    await expectVisibleFocus(page);
  });
});

async function expectHeadingInView(page: Page): Promise<void> {
  await expect.poll(async () => {
    const box = await page.locator("#hh-card-ask").boundingBox();
    if (box === null) return -1;
    return box.y >= 0 && box.y < 400 ? box.y : -1;
  }).toBeGreaterThanOrEqual(0);
}

async function expectVisibleFocus(page: Page): Promise<void> {
  await page.locator('[data-region="question"][data-live="true"]').waitFor();
  const focused = await page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return { id: "", visible: false };
    const box = active.getBoundingClientRect();
    return {
      id: active.id,
      visible: box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight,
    };
  });
  expect(focused.visible).toBe(true);
  expect(focused.id === "hh-card-ask" || focused.id === "hh-card-draft").toBe(true);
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
    const timer = setTimeout(() => {
      reject(new Error(`desk did not print a URL\n${stderr}`));
    }, 20_000);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
      const line = stdout.split("\n").find((item) => item.startsWith("http://127.0.0.1:"));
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
  if (child.exitCode !== null || child.killed) return;
  child.kill();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => resolve(), 2_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
