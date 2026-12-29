/**
 * Spec 035. Click-to-edit in the desk live preview.
 * Imagine is unused. Grok Build is stubbed. Paid APIs stay off.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  outputDigest,
  readBuildRevision,
  writeBuildRevision,
  writeDesignLock,
} from "@hitchhiker/engine";
import { removeTempDir } from "../test/remove-temp.ts";
import { readUrl, startPreviewEditDesk, stopChild } from "./preview-click-to-edit-fixtures.ts";

const WHEN = "2026-12-29T01:00:00.000Z";

function walkFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const abs = path.join(dir, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else out.push(abs);
    }
  };
  walk(root);
  return out;
}

async function openApprove(page: Page, root: string): Promise<void> {
  await page.goto(`${root}/approve`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-live-preview-panel]").first()).toBeVisible();
}

test("click-to-edit applies one bounded change, then Accept or Revert", async ({ page }) => {
  test.setTimeout(240_000);
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-035-e2e-"));
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  mkdirSync(path.join(projectDir, "dist"), { recursive: true });
  writeFileSync(path.join(projectDir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(projectDir, "quiet", WHEN);
  const html = `<!doctype html><html><body><section id="hero" data-section="hero"><h1>Still water</h1><a id="about-link" href="/about">About the lake</a><button type="button" id="visit-toggle">Visit hours</button></section></body></html>\n`;
  writeFileSync(path.join(projectDir, "index.html"), html, "utf8");
  writeFileSync(path.join(projectDir, "dist", "index.html"), html, "utf8");
  writeFileSync(path.join(projectDir, "dist", "about.html"), "<!doctype html><html><body><h1>About</h1></body></html>\n", "utf8");
  writeBuildRevision(projectDir, {
    exported: "rev-1",
    queued: "rev-1",
    built: "rev-1",
    verified: "rev-1",
    outputDigest: outputDigest(projectDir),
    outputDir: "dist",
    generation: 1,
    taskHashes: {},
    builtTaskHashes: {},
  });
  const child = startPreviewEditDesk(projectDir);
  try {
    const url = await readUrl(child);
    const root = url.replace(/\/$/, "");
    await openApprove(page, root);

    const desk = page.locator("[data-live-preview-panel]").first();
    const preview = desk.frameLocator("[data-live-preview]");
    await expect(preview.locator("#visit-toggle")).toHaveText("Visit hours");

    const select = desk.locator("[data-preview-select]");
    await expect(select).toHaveAttribute("aria-pressed", "false");
    await select.click();
    await expect(select).toHaveAttribute("aria-pressed", "true");

    await preview.locator("#about-link").click();
    await expect(preview.locator("#visit-toggle")).toBeVisible();
    await expect(desk.locator("[data-preview-edit-panel]")).toBeVisible();
    await expect(desk.locator("[data-preview-edit-panel]")).toContainText("a");
    await expect(desk.locator("[data-preview-target-selector]")).toContainText("#about-link");

    await preview.locator("#visit-toggle").click();
    await expect(desk.locator("[data-preview-target-selector]")).toContainText("#visit-toggle");
    await expect(desk.locator("[data-preview-target-snippet]")).toContainText("Visit hours");
    await desk.locator("[data-preview-instruction]").fill("Change button text to Book a Call");
    await desk.getByRole("button", { name: "Apply change" }).click();
    await expect(desk.locator("[data-preview-edit-state]")).toContainText(/Ready to review/i);
    await expect(preview.locator("#visit-toggle")).toHaveText("Book a Call");
    await expect(desk.locator("[data-preview-before]")).toContainText("Visit hours");
    await expect(desk.locator("[data-preview-after]")).toContainText("Book a Call");
    await desk.getByRole("button", { name: "Accept" }).click();
    await expect(desk.locator("[data-preview-edit-state]")).toContainText(/Accepted/i, { timeout: 20_000 });
    expect(readFileSync(path.join(projectDir, "dist", "index.html"), "utf8")).toContain("Book a Call");
    expect(readBuildRevision(projectDir).outputDigest).toBe(outputDigest(projectDir));

    await select.click();
    await preview.locator("#visit-toggle").click();
    await desk.locator("[data-preview-instruction]").fill("Change button text to Shorter hours");
    await desk.getByRole("button", { name: "Apply change" }).click();
    await expect(desk.locator("[data-preview-edit-state]")).toContainText(/Ready to review/i);
    await expect(preview.locator("#visit-toggle")).toHaveText("Shorter hours");
    const sourceBefore = readFileSync(path.join(projectDir, "index.html"));
    expect(sourceBefore.toString("utf8")).toContain("Shorter hours");
    await desk.getByRole("button", { name: "Revert" }).click();
    await expect(desk.locator("[data-preview-edit-state]")).toContainText(/Reverted/i, { timeout: 20_000 });
    await expect(preview.locator("#visit-toggle")).toHaveText("Book a Call");
    expect(readFileSync(path.join(projectDir, "index.html"), "utf8")).toContain("Book a Call");
    expect(readFileSync(path.join(projectDir, "dist", "index.html"), "utf8")).toContain("Book a Call");
    expect(readFileSync(path.join(projectDir, "index.html"), "utf8")).not.toContain("Shorter hours");

    const history = JSON.parse(readFileSync(path.join(projectDir, ".hitchhiker", "qa", "element-edits.json"), "utf8")) as {
      edits?: Array<{ status?: string; instruction?: string }>;
    };
    const rows = history.edits ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.status).toBe("accepted");
    expect(rows[1]?.status).toBe("reverted");

    await page.keyboard.press("Escape");
    await expect(select).toHaveAttribute("aria-pressed", "false");

    for (const file of walkFiles(path.join(projectDir, "dist"))) {
      const text = readFileSync(file, "utf8");
      expect(text.includes("preview-inspector")).toBe(false);
      expect(text.includes("data-hh-preview-inspector")).toBe(false);
    }
    expect(existsSync(path.join(projectDir, ".hitchhiker", "assets", "media.json"))).toBe(false);
    expect(readFileSync(path.join(projectDir, "e2e-paid.log"), "utf8")).toBe("");
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});
