import { type ChildProcess, spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_JPEG = path.resolve(here, "fixtures/site-preview.jpg");

test("four tailored gallery cards show real previews and site links", async ({ page }) => {
  test.setTimeout(120_000);
  const desk = await openDesk(page);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${desk.url}gallery`);
    await expect(page.locator("#hh-gallery")).toHaveAttribute("data-phase", "picking");
    await expect(page.locator("#hh-gallery .hh-site")).toHaveCount(4);
    await expect(page.locator("#hh-gallery img.hh-site__preview")).toHaveCount(4);
    await expect(page.locator("#hh-gallery .hh-site__tile")).toHaveCount(0);
    const cards = page.locator("#hh-gallery .hh-site");
    for (let index = 0; index < 4; index += 1) {
      const card = cards.nth(index);
      const href = await card.locator("a.hh-site__open").getAttribute("href");
      expect(href?.startsWith("https://") || href?.startsWith("http://")).toBe(true);
      const title = (await card.locator(".hh-site__title").innerText()).trim();
      const note = (await card.locator(".hh-site__note").innerText()).trim();
      expect(title.length).toBeGreaterThan(0);
      expect(note.toLowerCase()).not.toBe(title.toLowerCase());
      const loaded = await card.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth > 0);
      expect(loaded).toBe(true);
    }
    await page.locator("#hh-gallery .hh-site").first().getByRole("button", { name: "Love" }).click();
    await expect(page.locator("#hh-gallery")).toHaveAttribute("data-phase", "picking");
    await page.getByRole("button", { name: "Show four more like these" }).click();
    await expect(page.locator("#hh-gallery .hh-site")).toHaveCount(4);
    await page.getByRole("button", { name: "Skip" }).click();
    await expect(page.locator("#hh-logo")).toBeVisible();
    expect(desk.errors).toEqual([]);
  } finally {
    await desk.stop();
  }
});

test("a fixture pack still shows four real preview images", async ({ page }) => {
  test.setTimeout(120_000);
  const desk = await openDesk(page, async (projectDir) => {
    const pack = fixturePack();
    await writeFile(path.join(projectDir, "gallery.json"), JSON.stringify(pack));
    const previewDir = path.join(projectDir, "previews");
    await mkdir(previewDir, { recursive: true });
    for (const row of pack) {
      const id = String(row.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      await copyFile(FIXTURE_JPEG, path.join(previewDir, `${id}.jpg`));
    }
  });
  try {
    await page.goto(`${desk.url}gallery`);
    await expect(page.locator("#hh-gallery .hh-site")).toHaveCount(4);
    await expect(page.locator("#hh-gallery img.hh-site__preview")).toHaveCount(4);
    await expect(page.locator("#hh-gallery svg")).toHaveCount(0);
    expect(desk.errors).toEqual([]);
  } finally {
    await desk.stop();
  }
});

async function openDesk(
  page: Page,
  prepare?: (projectDir: string) => Promise<void>,
): Promise<{ url: string; projectDir: string; errors: string[]; stop: () => Promise<void> }> {
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-gallery-walk-"));
  await mkdir(path.join(projectDir, ".hitchhiker"), { recursive: true });
  await writeFile(
    path.join(projectDir, ".hitchhiker", "design-flow.json"),
    JSON.stringify({ phase: "taste", approved: ["connect", "project", "taste"], stale: [], assumed: [], chatStep: "taste" }),
  );
  if (prepare !== undefined) await prepare(projectDir);
  const serverFile = path.resolve(here, "../src/server/server.ts");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HH_E2E_PROJECT: projectDir,
    HH_E2E_SERVER: pathToFileURL(serverFile).href,
  };
  if (prepare !== undefined) {
    env.HH_GALLERY_FILE = path.join(projectDir, "gallery.json");
    env.HH_GALLERY_PREVIEWS = path.join(projectDir, "previews");
  } else {
    delete env.HH_GALLERY_FILE;
    delete env.HH_GALLERY_PREVIEWS;
  }
  const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource()], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  const url = await readUrl(child);
  return {
    url,
    projectDir,
    errors,
    stop: async () => {
      await stopChild(child);
      await removeTempDir(projectDir);
    },
  };
}

function fixturePack(): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (let index = 1; index <= 8; index += 1) {
    rows.push(row("godly", `Godly ${index}`, `https://example.com/godly/${index}`));
    rows.push(row("awwwards", `Awwwards ${index}`, `https://example.com/awwwards/${index}`));
  }
  return rows;
}

function row(source: string, name: string, url: string): Record<string, unknown> {
  return {
    industry: "saas",
    styleWorld: "editorial",
    motionLevel: 3,
    name,
    url,
    source,
    award: "none",
    noted: `Look at the thinking in ${name}.`,
    why: `${name} keeps one idea on the first screen.`,
  };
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
    }, 30_000);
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
