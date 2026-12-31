/**
 * Spec 041. Chat layout, summary, built site, mobile, and reload.
 * Screenshots record structure against the approved mockups.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const ARTIFACTS = path.resolve(here, "artifacts-041");

test.describe("spec 041 chat ui", () => {
  test("desktop chat, summary, built site, and reload keep the next step and Edit", async ({ page }) => {
    test.setTimeout(120_000);
    const projectDir = await mkdtemp(path.join(tmpdir(), "hh-041-e2e-"));
    let child = startDesk(projectDir);
    try {
      let url = await readUrl(child);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await expect(page.locator("[data-chat-shell]")).toBeVisible();
      await expect(page.locator("[data-step-bar]")).toBeVisible();
      await expect(page.locator("[data-answers-list]")).toBeVisible();
      await expect(page.locator("[data-chat-composer]")).toBeVisible();
      await expect(page.locator("[data-interview-part]")).toContainText("Part 1 of 6");
      await expect(page.locator("[data-splash]")).toHaveCount(0);
      const askBox = await page.locator("#hh-card-ask").boundingBox();
      const composerBox = await page.locator("[data-chat-composer]").boundingBox();
      expect(askBox).not.toBeNull();
      expect(composerBox).not.toBeNull();
      expect(askBox!.y + askBox!.height).toBeLessThanOrEqual(composerBox!.y + 1);
      expect(composerBox!.y + composerBox!.height).toBeGreaterThan(700);

      await page.locator("#hh-card-draft").fill("Finca Directa");
      await page.locator('[data-action="answer"]').click();
      await expect(page.locator("[data-question-id='Q-02']")).toBeVisible();
      await expect(page.locator("[data-answers-list]")).toContainText("Finca Directa");
      await expect(page.locator("[data-edit='Q-01']").first()).toBeVisible();
      await expect(page.locator("[data-guide-notes]")).not.toContainText("could not finish checking");
      await shot(page, "chat-desktop");

      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("[data-question-id='Q-02']")).toBeVisible();
      await expect(page.locator("[data-splash]")).toHaveCount(0);
      await expectVisibleFocus(page);
      await expect(page.locator("#hh-card-ask, #hh-card-draft, [data-chat-next]").first()).toBeVisible();

      mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
      writeFileSync(
        path.join(projectDir, ".hitchhiker", "interview.json"),
        `${JSON.stringify({ version: 1, answers: finishedAnswers(), cursor: finishedAnswers().length, pushedIds: [] }, null, 2)}\n`,
      );
      mkdirSync(path.join(projectDir, "dist"), { recursive: true });
      writeFileSync(path.join(projectDir, "dist", "index.html"), "<!doctype html><title>Site</title><h1>Farmland in Costa Rica</h1>\n", "utf8");
      await stopChild(child);
      child = startDesk(projectDir);
      url = await readUrl(child);
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("button", { name: "Edit this site" })).toBeVisible();
      await expect(page.getByText("Change a section")).toBeVisible();
      await expect(page.getByText("Publish site")).toBeVisible();
      await page.getByRole("button", { name: "Edit this site" }).click();
      await expect(page.locator("[data-preview-select]")).toHaveAttribute("aria-pressed", "true");
      await page.frameLocator("[data-live-preview]").locator("h1").click();
      await expect(page.locator("[data-preview-edit-panel]")).toBeVisible();
      await shot(page, "built-desktop");

      const font = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
      expect(font.toLowerCase()).toMatch(/sans-serif|inter|segoe|system-ui/);
      expect(font.toLowerCase()).not.toMatch(/literata|georgia|times/);
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(bg).not.toMatch(/243,\s*235,\s*221/);
    } finally {
      await stopChild(child);
      await removeTempDir(projectDir);
    }
  });

  test("mobile keeps the next action and Edit reachable", async ({ page }) => {
    test.setTimeout(90_000);
    const projectDir = await mkdtemp(path.join(tmpdir(), "hh-041-mobile-"));
    const child = startDesk(projectDir);
    try {
      const url = await readUrl(child);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.locator("#hh-card-draft").fill("Finca Directa");
      await page.locator('[data-action="answer"]').click();
      await expect(page.locator("[data-question-id='Q-02']")).toBeVisible();
      await expect(page.locator("body")).not.toContainText("could not finish checking");
      await expect(page.locator("[data-chat-composer]")).toBeVisible();
      await expect(page.locator("[data-action='answer']")).toBeVisible();
      await expect(page.locator("[data-answers-toggle]")).toBeVisible();
      await expect(page.locator("#hh-card-ask")).toBeVisible();
      const composer = page.locator("[data-chat-composer]");
      await expect(composer).toHaveCSS("position", "fixed");
      await expect(composer).toBeInViewport({ ratio: 1 });
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(composer).toHaveCSS("background-color", "rgb(18, 20, 23)");
      await expect(composer).toHaveCSS("color", "rgb(244, 245, 246)");
      await page.emulateMedia({ colorScheme: "light" });
      await page.screenshot({ path: path.join(ARTIFACTS, "chat-mobile.png"), fullPage: false });
      if (await page.locator("[data-answers-toggle]").count()) {
        await page.locator("[data-answers-toggle]").click();
      }
      await expect(page.locator("[data-edit='Q-01']").first()).toBeVisible();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("[data-question-id='Q-02']")).toBeVisible();
      await expect(page.locator("[data-action='answer']")).toBeVisible();
    } finally {
      await stopChild(child);
      await removeTempDir(projectDir);
    }
  });

  test("the project summary is one card with Edit and one main button", async ({ page }) => {
    test.setTimeout(60_000);
    const projectDir = await mkdtemp(path.join(tmpdir(), "hh-041-summary-"));
    mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
    const answers = finishedAnswers();
    writeFileSync(
      path.join(projectDir, ".hitchhiker", "interview.json"),
      `${JSON.stringify({ version: 1, answers, cursor: answers.length, pushedIds: [] }, null, 2)}\n`,
    );
    const child = startDesk(projectDir);
    try {
      const url = await readUrl(child);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(url, { waitUntil: "domcontentloaded" });
      const summary = page.locator("[data-summary-fold]");
      await expect(summary).toBeVisible();
      await expect(summary).toHaveJSProperty("open", false);
      await summary.locator("summary").click();
      await expect(summary).toHaveJSProperty("open", true);
      await expect(page.locator("[data-interview-summary], [data-project-summary]")).toBeVisible();
      await expect(page.locator("[data-chat-shell]")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Do you like this one or this one?" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Skip taste finding" })).toHaveCount(1);
      await expect(page.locator("[data-summary-edit]").first()).toBeVisible();
      await expect(page.locator("[data-project-summary]")).toContainText("Project");
      await shot(page, "summary-desktop");
      await page.locator("[data-summary-edit]").first().click();
      await expect(page.locator("[data-edit-form='Q-01']")).toBeVisible();
    } finally {
      await stopChild(child);
      await removeTempDir(projectDir);
    }
  });

  test("voice settings open with a free default and no paid voice", async ({ page }) => {
    test.setTimeout(60_000);
    const projectDir = await mkdtemp(path.join(tmpdir(), "hh-041-voice-"));
    const child = startDesk(projectDir);
    try {
      const url = await readUrl(child);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(new URL("/settings", url).href, { waitUntil: "domcontentloaded" });
      await expect(page.locator("[data-settings='voice']")).toBeVisible();
      await expect(page.getByText("I accept these rates")).toHaveCount(0);
      const checked = page.locator("input[name='voice']:checked");
      await expect(checked).toHaveCount(1);
      const value = await checked.getAttribute("value");
      expect(value === "browser" || value === "local").toBe(true);
      await expect(page.locator("input[name='voice'][value='xai']")).not.toBeChecked();
    } finally {
      await stopChild(child);
      await removeTempDir(projectDir);
    }
  });
});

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

function finishedAnswers(): Array<{ id: string; status: string; value: string }> {
  return [
    ["Q-01", "Finca Directa"],
    ["Q-01a", "Use the name already given."],
    ["Q-02", "Farmland listings in Costa Rica"],
    ["Q-03", "A first site for this project."],
    ["Q-03a", "No earlier site."],
    ["Q-04", "tabacon.com, artvillas.com, dirt.baby"],
    ["Q-04a", "No logo yet."],
    ["Q-05", "Local farmers and expats"],
    ["Q-05a", "People looking for farmland."],
    ["Q-06", "Browse and contact a seller"],
    ["Q-06a", "Contact a seller."],
    ["Q-07", "A visitor finds land and contacts a seller"],
    ["Q-08", "A calm visit."],
    ["Q-09", "Home, Listings, Contact"],
    ["Q-10", "Listings with photos and video, accounts"],
    ["Q-11", "Accounts for farmers and buyers."],
    ["Q-11a", "Sign in with email."],
    ["Q-12", "English and Spanish"],
    ["Q-12a", "Both languages on every page."],
    ["Q-13", "Photos and video on each listing."],
    ["Q-14", "Calm nature sites."],
    ["Q-14a", "Quiet and spacious."],
    ["Q-15", "Calm, natural, spacious"],
    ["Q-16", "Soft light and open space."],
    ["Q-17", "Warm greens and sand"],
    ["Q-18", "A quiet farm photograph."],
    ["Q-19", "Clean sans letters."],
    ["Q-20", "A simple farm photograph."],
    ["Q-21", "Slow drift"],
    ["Q-22", "Make videos with Grok Imagine"],
    ["Q-22a", "Short clips only."],
    ["Q-23", "A public farm photo."],
    ["Q-24", "Privacy, Terms"],
  ].map(([id, value]) => ({ id, status: "ANSWERED", value }));
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, `${name}.png`), fullPage: true });
}

function startDesk(projectDir: string): ChildProcess {
  const serverFile = path.resolve(here, "../src/server/server.ts");
  return spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource()], {
    env: {
      ...process.env,
      HH_E2E_PROJECT: projectDir,
      HH_E2E_SERVER: pathToFileURL(serverFile).href,
      HH_CASSETTE: "replay",
      HH_GROK_CONNECTION_FIXTURE: "connected",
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
    const guideThink = async (req) => {
      if (req.task === "pushback-judge") {
        return { value: { vague: false, quote: "", sharperChoice: "" }, raw: "{}", durationMs: 0, cassette: "hit" };
      }
      return { value: { message: "What is the site for, and who is it for?", explanationLevel: "beginner", joke: false }, raw: "{}", durationMs: 0, cassette: "hit" };
    };
    const handle = await loaded.startServer({ projectDir, open: false, guideThink });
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
