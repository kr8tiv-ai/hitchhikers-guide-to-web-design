import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");

test("main screens use a sans-serif and no tan or rust chrome", async ({ page }) => {
  test.setTimeout(120_000);
  const sandbox = await mkdtemp(path.join(tmpdir(), "hh-046-brand-"));
  const child = startDesk(sandbox);
  try {
    const url = await readUrl(child);
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await page.goto(url);
      await assertChrome(page);
    }
  } finally {
    child.kill();
    await removeTempDir(sandbox);
  }
});

test("motion cards and the publish form keep the white gallery chrome", async ({ page }) => {
  test.setTimeout(120_000);
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-046-motion-"));
  await mkdir(path.join(projectDir, ".hitchhiker"), { recursive: true });
  await writeFile(
    path.join(projectDir, ".hitchhiker", "interview.json"),
    JSON.stringify({
      version: 1,
      cursor: 20,
      pushedIds: [],
      answers: farmAnswers().map(([id, value]) => ({ id, status: "ANSWERED", value })),
    }),
  );
  const child = startProjectDesk(projectDir);
  try {
    const url = await readUrl(child);
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await page.goto(url);
      await expect(page.locator("[data-question-id='Q-21']")).toBeVisible();
      await expect(page.locator("[data-motion-style='Slow drift']")).toBeVisible();
      await assertChrome(page);
      await page.goto(url.replace(/\/$/, "") + "/approve?publish=confirm");
      await expect(page.locator("[data-backend-connect]")).toBeVisible();
      await assertChrome(page);
    }
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

function farmAnswers(): Array<[string, string]> {
  return [
    ["Q-01", "Finca Directa"],
    ["Q-01a", "Use the name already given."],
    ["Q-02", "Farmland listings in Costa Rica"],
    ["Q-03", "A first site for this project."],
    ["Q-03a", "No earlier site."],
    ["Q-04", "I do not have a logo"],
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
  ];
}

async function assertChrome(page: Page): Promise<void> {
  const styles = await page.evaluate(() => {
    const body = getComputedStyle(document.body);
    return {
      font: body.fontFamily,
      background: body.backgroundColor,
      color: body.color,
    };
  });
  expect(styles.font.toLowerCase()).toMatch(/inter|segoe ui|sans-serif/);
  expect(styles.font.toLowerCase()).not.toMatch(/literata|(^|,\s*)serif\b/);
  expect(styles.background).not.toMatch(/243,\s*235,\s*221/);
  expect(styles.color).not.toMatch(/142,\s*47,\s*26/);
}

function startDesk(cwd: string): ChildProcess {
  const serverFile = path.resolve(here, "../src/server/server.ts");
  return spawn(
    process.execPath,
    [
      "--experimental-strip-types",
      "--input-type=module",
      "-e",
      `
        const loaded = await import(process.env.HH_E2E_SERVER);
        const handle = await loaded.startServer({ projectDir: process.env.HH_E2E_PROJECT, open: false });
        process.stdout.write(handle.url + "\\n");
      `,
    ],
    {
      cwd,
      env: {
        ...process.env,
        HH_E2E_PROJECT: cwd,
        HH_E2E_SERVER: pathToFileURL(serverFile).href,
        HH_GROK_CONNECTION_FIXTURE: "connected",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}

function startProjectDesk(projectDir: string): ChildProcess {
  const serverFile = path.resolve(here, "../src/server/server.ts");
  return spawn(
    process.execPath,
    [
      "--experimental-strip-types",
      "--input-type=module",
      "-e",
      `
        const loaded = await import(process.env.HH_E2E_SERVER);
        const handle = await loaded.startServer({ projectDir: process.env.HH_E2E_PROJECT, open: false });
        process.stdout.write(handle.url + "\\n");
      `,
    ],
    {
      env: {
        ...process.env,
        HH_E2E_PROJECT: projectDir,
        HH_E2E_SERVER: pathToFileURL(serverFile).href,
        HH_CASSETTE: "replay",
        HH_GROK_CONNECTION_FIXTURE: "connected",
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
}

async function readUrl(child: ChildProcess): Promise<string> {
  const stdout = child.stdout;
  if (stdout === null) throw new Error("desk has no stdout");
  const started = Date.now();
  let buffer = "";
  while (Date.now() - started < 20_000) {
    const chunk = await new Promise<string>((resolve) => {
      stdout.once("data", (data: Buffer) => resolve(data.toString("utf8")));
    });
    buffer += chunk;
    const match = /http:\/\/127\.0\.0\.1:\d+/.exec(buffer);
    if (match !== null) return match[0];
  }
  throw new Error(`desk did not start: ${buffer}`);
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
      resolve();
    }, 2_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
