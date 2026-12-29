/**
 * Slice S1. A bakery project answers Q-14 and Q-18 on the card, then the later
 * taste and gallery steps stay closed.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { carryInterviewFlow, readTailored, readTaste } from "@hitchhiker/engine";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

const THROUGH_Q13 = [
  ["Q-01", "Rise Bakery"],
  ["Q-01a", "Use the name already given."],
  ["Q-02", "A neighborhood bakery for bread and pastry."],
  ["Q-03", "A first site for this bakery."],
  ["Q-03a", "No earlier site."],
  ["Q-04", "I do not have a logo"],
  ["Q-04a", "No logo yet."],
  ["Q-05", "Neighbors who want bread"],
  ["Q-05a", "People looking for pastry."],
  ["Q-06", "Buy"],
  ["Q-06a", "Buy pastry."],
  ["Q-07", "A visitor sees the bread and buys."],
  ["Q-08", "A calm visit."],
  ["Q-09", "Home, Menu, Contact"],
  ["Q-10", "A menu with photos."],
  ["Q-11", "No"],
  ["Q-12", "English"],
  ["Q-13", "Photos of the bread."],
].map(([id, value]) => ({ id, status: "ANSWERED", value }));

const AFTER_GALLERY: Record<string, string> = {
  "Q-19": "Use this pairing",
  "Q-20": "A warm loaf on the counter.",
  "Q-21": "Gentle fade",
  "Q-22": "Photos only, no video",
  "Q-23": "Write them for me",
  "Q-24": "Privacy, Terms",
  "Q-15": "Warm, Friendly",
  "Q-16": "Soft light and open space.",
  "Q-17": "Warm browns and cream.",
};

test("a bakery answers taste and gallery inline and does not repeat those steps", async ({ page }) => {
  test.setTimeout(180_000);
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-s1-bakery-"));
  await mkdir(path.join(projectDir, ".hitchhiker"), { recursive: true });
  await writeFile(
    path.join(projectDir, ".hitchhiker", "interview.json"),
    JSON.stringify({ version: 1, answers: THROUGH_Q13, cursor: THROUGH_Q13.length, pushedIds: [] }),
  );
  const child = startDesk(projectDir);
  try {
    const url = await readUrl(child);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-chat-shell]")).toBeVisible();
    await expect(page.locator("[data-question-id='Q-14']")).toBeVisible();
    await expect(page.locator("[data-interview-inline='taste'] img")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Skip taste finding" })).toBeVisible();
    await page.getByRole("button", { name: "I like A" }).click();
    await page.locator('[data-action="answer"]').click();

    await answerUntil(page, "Q-18");
    await expect(page.locator("[data-interview-inline='gallery'] img.hh-site__preview")).toHaveCount(4);
    await expect(page.getByRole("button", { name: "Skip", exact: true })).toBeVisible();
    await page.locator("[data-interview-inline='gallery']").getByRole("button", { name: "Love" }).first().click();
    await page.locator('[data-action="answer"]').click();

    await finishInterview(page);
    carryInterviewFlow(projectDir);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-chat-shell]")).toBeVisible();
    await expect(page.locator("#hh-taste")).toHaveCount(0);
    await expect(page.locator("#hh-gallery")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /three logo ideas/i })).toBeVisible();
    expect(readTaste(projectDir).done).toBe(true);
    expect(readTailored(projectDir).continued || readTailored(projectDir).skipped).toBe(true);
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

async function currentQuestionId(page: Page): Promise<string> {
  const card = page.locator("article[data-question-id]").first();
  if ((await card.count()) === 0) return "";
  return (await card.getAttribute("data-question-id")) ?? "";
}

async function answerUntil(page: Page, target: string): Promise<void> {
  for (let step = 0; step < 12; step += 1) {
    const id = await currentQuestionId(page);
    if (id === target) return;
    const preset = AFTER_GALLERY[id];
    if (preset !== undefined) await answerCard(page, preset);
    else await page.locator('[data-action="skip"]').click();
    await expect.poll(async () => currentQuestionId(page)).not.toBe(id);
  }
  throw new Error(`Did not reach ${target}`);
}

async function finishInterview(page: Page): Promise<void> {
  for (let step = 0; step < 16; step += 1) {
    if ((await page.locator("[data-done='true']").count()) > 0) return;
    if ((await page.locator("#hh-logo, #hh-taste, #hh-gallery").count()) > 0) return;
    const id = await currentQuestionId(page);
    if (id === "") return;
    const preset = AFTER_GALLERY[id];
    if (preset !== undefined) await answerCard(page, preset);
    else await page.locator('[data-action="skip"]').click();
    await expect
      .poll(async () => {
        if ((await page.locator("[data-done='true']").count()) > 0) return "done";
        if ((await page.locator("#hh-logo, #hh-taste, #hh-gallery").count()) > 0) return "flow";
        return currentQuestionId(page);
      })
      .not.toBe(id);
  }
}

async function answerCard(page: Page, text: string): Promise<void> {
  const labels = text.split(/,| and /i).map((part) => part.trim()).filter((part) => part !== "");
  let clicked = false;
  for (const label of labels) {
    const button = page.locator(`article[data-question-id] [data-tree-button="${label}"]`);
    if ((await button.count()) > 0) {
      await button.first().click();
      clicked = true;
    }
  }
  const answer = page.locator('[data-action="answer"]');
  if (!clicked || (await answer.isDisabled())) {
    const draft = page.locator("#hh-card-draft");
    await draft.fill(text);
    await draft.dispatchEvent("input");
  }
  await expect(answer).toBeEnabled();
  await answer.click();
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
      HH_PLAYWRIGHT: "1",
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
    const timer = setTimeout(() => reject(new Error(`desk did not print a URL\n${stderr}`)), 30_000);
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
