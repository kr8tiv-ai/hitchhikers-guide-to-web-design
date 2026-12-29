import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

test("taste, logo ideas, section choice, designs, and transitions are visible", async ({ page }) => {
  test.setTimeout(120_000);
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-flow-design-"));
  await mkdir(path.join(projectDir, ".hitchhiker"), { recursive: true });
  await writeFile(
    path.join(projectDir, ".hitchhiker", "interview.json"),
    JSON.stringify([
      { id: "Q-01", value: "Finca Directa", status: "ANSWERED" },
      { id: "Q-02", value: "Farmland listings in Costa Rica", status: "ANSWERED" },
      { id: "Q-04", value: "I do not have a logo", status: "ANSWERED" },
      { id: "Q-10", value: "Listings, search and filters", status: "ANSWERED" },
      { id: "Q-11", value: "Yes", status: "ANSWERED" },
    ]),
  );
  const serverFile = path.resolve(here, "../src/server/server.ts");
  const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource()], {
    env: {
      ...process.env,
      HH_E2E_PROJECT: projectDir,
      HH_E2E_SERVER: pathToFileURL(serverFile).href,
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  try {
    const url = await readUrl(child);
    await page.goto(`${url}taste`);
    await expect(page.getByRole("heading", { name: "Do you like this one or this one?" })).toBeVisible();
    await expect(page.locator("#hh-taste img")).toHaveCount(2);
    await page.getByRole("button", { name: "I like this one" }).first().click();
    await page.getByRole("button", { name: "Skip taste finding" }).click();
    await expect(page.locator("#hh-gallery .hh-site")).toHaveCount(4);

    await page.goto(`${url}logo-ideas`);
    await expect(page.getByRole("heading", { name: /three logo ideas/i })).toBeVisible();
    await expect(page.locator(".hh-logo")).toHaveCount(3);
    await page.getByRole("button", { name: "Pick this" }).first().click();
    await page.getByRole("button", { name: "Save this logo" }).click();

    await page.goto(`${url}sections`);
    await expect(page.getByRole("heading", { name: "Which sections should your site have?" })).toBeVisible();
    await page.getByRole("button", { name: "Design the opening section" }).click();
    await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "design");
    await expect(page.locator(".hh-design")).toHaveCount(4);
    await expect(page.getByText("Click any part of a design to change it.")).toBeVisible();
    await page.getByRole("button", { name: "Pick" }).first().click();
    await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "transition");
    await expect(page.getByRole("button", { name: "Gentle fade" })).toBeVisible();
    await page.getByRole("button", { name: "Use this transition everywhere" }).click();
    for (let step = 0; step < 12; step += 1) {
      const phase = await page.locator("#hh-sections").getAttribute("data-phase");
      if (phase === "ready") break;
      await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "design");
      await page.getByRole("button", { name: "Pick" }).first().click();
    }
    await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "ready");
    await expect(page.getByRole("button", { name: "Build the site" })).toHaveCount(1);
    await page.reload();
    await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "ready");
    await expect(page.getByRole("button", { name: "Build the site" })).toHaveCount(1);
    await page.getByRole("button", { name: "Build the site" }).click();
    await expect(page.getByText("Building")).toBeVisible();
    await page.getByRole("link", { name: "Open the preview" }).click();
    await expect(page.locator("[data-hero='1']")).toBeVisible();
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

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
