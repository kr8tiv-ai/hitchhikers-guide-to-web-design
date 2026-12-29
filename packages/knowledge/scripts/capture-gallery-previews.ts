/**
 * Capture a real above-the-fold preview for every curated gallery site.
 * Tests stay offline and read the files this script writes.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const playwright = await loadPlaywright();
const { chromium } = playwright;
const packFile = path.resolve(here, "..", "galleries", "curated.json");
const outDir = path.resolve(here, "..", "galleries", "previews");
const PREVIEW_MIN_BYTES = 10_000;

interface Row {
  id: string;
  url: string;
  name: string;
}

async function main(): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  const rows = JSON.parse(readFileSync(packFile, "utf8")) as Row[];
  const force = new Set(
    process.argv
      .filter((arg) => arg.startsWith("--id="))
      .map((arg) => arg.slice("--id=".length))
      .filter((id) => id !== ""),
  );
  const forceAll = process.argv.includes("--force");
  const chrome = ["/usr/local/bin/google-chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((file) =>
    existsSync(file),
  );
  const browser = await chromium.launch(chrome === undefined ? { headless: true } : { headless: true, executablePath: chrome });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36",
  });
  let ok = 0;
  let fail = 0;
  for (const row of rows) {
    const dest = path.join(outDir, `${row.id}.jpg`);
    const stale = existsSync(dest) && previewBytes(dest) < PREVIEW_MIN_BYTES;
    if (existsSync(dest) && !stale && !forceAll && !force.has(row.id)) {
      ok += 1;
      continue;
    }
    const page = await context.newPage();
    try {
      await page.goto(row.url, { waitUntil: "domcontentloaded", timeout: 25_000 });
      await page.waitForTimeout(force.has(row.id) || forceAll ? 12_000 : 4500);
      await page.screenshot({ path: dest, type: "jpeg", quality: 52, fullPage: false });
      const size = previewBytes(dest);
      if (size < PREVIEW_MIN_BYTES) {
        fail += 1;
        process.stdout.write(`blank ${row.id} ${size}\n`);
      } else {
        ok += 1;
        process.stdout.write(`ok ${row.id} ${size}\n`);
      }
    } catch (error: unknown) {
      fail += 1;
      const message = error instanceof Error ? error.message : String(error);
      process.stdout.write(`fail ${row.id} ${message.split("\n")[0]}\n`);
    } finally {
      await page.close();
    }
  }
  await browser.close();
  writeFileSync(path.join(outDir, "CAPTURE.json"), `${JSON.stringify({ ok, fail, total: rows.length }, null, 2)}\n`);
  process.stdout.write(`captured ${ok} failed ${fail} of ${rows.length}\n`);
}

function previewBytes(file: string): number {
  try {
    return readFileSync(file).byteLength;
  } catch {
    return 0;
  }
}

interface PlaywrightModule {
  chromium: {
    launch: (opts: { headless: boolean; executablePath?: string; channel?: string }) => Promise<{
      newContext: (opts: { viewport: { width: number; height: number }; userAgent?: string }) => Promise<{
        newPage: () => Promise<{
          goto: (url: string, opts: { waitUntil: string; timeout: number }) => Promise<unknown>;
          waitForTimeout: (ms: number) => Promise<void>;
          screenshot: (opts: { path: string; type: string; quality: number; fullPage: boolean }) => Promise<unknown>;
          close: () => Promise<void>;
        }>;
      }>;
      close: () => Promise<void>;
    }>;
  };
}

async function loadPlaywright(): Promise<PlaywrightModule> {
  const specifiers = [
    "@playwright/test",
    "playwright",
    pathToFileURL(path.resolve(here, "..", "..", "app", "node_modules", "@playwright/test", "index.js")).href,
    pathToFileURL(path.resolve(here, "..", "..", "qa", "node_modules", "playwright", "index.js")).href,
  ];
  for (const specifier of specifiers) {
    try {
      const loaded = (await import(specifier)) as { chromium?: unknown; default?: { chromium?: unknown } };
      const chromium = loaded.chromium ?? loaded.default?.chromium;
      if (chromium !== undefined) return { chromium } as PlaywrightModule;
    } catch {
      // Try the next installed Playwright entry.
    }
  }
  throw new Error("Playwright is not installed.");
}

await main();
