import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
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
  expect(styles.font.toLowerCase()).not.toMatch(/literata|serif/);
  expect(styles.background).not.toMatch(/243,\s*235,\s*221/);
  expect(styles.color).not.toMatch(/142,\s*47,\s*26/);
}

function startDesk(cwd: string): ChildProcess {
  return spawn(process.execPath, ["--experimental-strip-types", path.join(repo, "packages/app/src/server/server.ts")], {
    cwd,
    env: { ...process.env, HH_GROK_CONNECTION_FIXTURE: "connected" },
    stdio: ["ignore", "pipe", "pipe"],
  });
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

void pathToFileURL;
