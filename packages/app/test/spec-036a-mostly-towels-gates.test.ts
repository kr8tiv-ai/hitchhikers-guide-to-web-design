/**
 * Spec 036a dogfood. The Mostly Towels sample is checked on every video seam
 * and every scroll seam. Bundled clips stand in for Imagine. ffmpeg is unused
 * here: these gates read the page with Playwright, and a missing decoder is
 * not treated as a pass for a check that needs one.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import {
  approveScene,
  approveTransition,
  packagedModule,
  readBlueprints,
} from "@hitchhiker/engine";
import {
  drawGuidedSampleScenes,
  drawGuidedSampleTransitions,
  seedGuidedSampleWorkspace,
  writeGuidedSampleSite,
} from "../src/guided-sample.ts";
import { removeTempDir } from "./remove-temp.ts";

interface DesignCheck {
  ruleId: string;
  status: string;
  level: string;
  selector?: string;
  reason: string;
}

async function loadQa(): Promise<{
  inspectResilienceHtml: (html: string) => Promise<{ checks: DesignCheck[] }>;
  inspectScrollTrapHtml: (
    html: string,
    options?: { assets?: Readonly<Record<string, Buffer | string>> },
  ) => Promise<{ checks: DesignCheck[] }>;
  runSiteDesignGates: (request: {
    html: string;
    root: string;
    outputDir?: string;
    designMd?: string;
    parts?: readonly string[];
  }) => Promise<{ checks: DesignCheck[] }>;
}> {
  return (await import(pathToFileURL(packagedModule("qa", "src/index.ts")).href)) as {
    inspectResilienceHtml: (html: string) => Promise<{ checks: DesignCheck[] }>;
    inspectScrollTrapHtml: (
      html: string,
      options?: { assets?: Readonly<Record<string, Buffer | string>> },
    ) => Promise<{ checks: DesignCheck[] }>;
    runSiteDesignGates: (request: {
      html: string;
      root: string;
      outputDir?: string;
      designMd?: string;
      parts?: readonly string[];
    }) => Promise<{ checks: DesignCheck[] }>;
  };
}

function lockClipSample(): string {
  const dir = seedGuidedSampleWorkspace();
  drawGuidedSampleScenes(dir, "hero");
  let doc = readBlueprints(dir);
  approveScene(dir, "hero", doc.sections[0]?.candidates[0]?.file ?? "");
  drawGuidedSampleScenes(dir, "shop");
  doc = readBlueprints(dir);
  approveScene(dir, "shop", doc.sections.find((section) => section.id === "shop")?.candidates[0]?.file ?? "");
  drawGuidedSampleScenes(dir, "visit");
  doc = readBlueprints(dir);
  approveScene(dir, "visit", doc.sections.find((section) => section.id === "visit")?.candidates[0]?.file ?? "");
  drawGuidedSampleTransitions(dir, "hero", "shop");
  drawGuidedSampleTransitions(dir, "shop", "visit");
  doc = readBlueprints(dir);
  for (const seam of doc.seams) {
    approveTransition(dir, seam.from, seam.to, seam.candidates[0]?.file ?? "");
  }
  writeGuidedSampleSite(dir);
  return dir;
}

test("Mostly Towels clip seams stay scrollable and keep the pitch when a clip is blocked", { timeout: 240_000 }, async () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-036a-towels-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  let dir = "";
  try {
    dir = lockClipSample();
    const dist = path.join(dir, "dist");
    const html = readFileSync(path.join(dist, "index.html"), "utf8");
    assert.match(html, /data-seam-clip="hero-shop"/);
    assert.match(html, /data-seam-clip="shop-visit"/);
    assert.match(html, /seams\/hero-shop\.mp4/);
    assert.match(html, /seams\/shop-visit\.mp4/);

    const qa = await loadQa();
    const report = await qa.runSiteDesignGates({
      html,
      root: dir,
      outputDir: dist,
      designMd: readFileSync(path.join(dir, "DESIGN.md"), "utf8"),
      parts: ["layout", "scroll-trap", "resilience"],
    });
    const layoutFails = report.checks.filter(
      (check) => check.ruleId.startsWith("viewport.") && check.level === "hard" && check.status === "fail",
    );
    assert.equal(layoutFails.length, 0, JSON.stringify(layoutFails));
    const seamScroll = report.checks.filter((check) => check.ruleId.startsWith("scroll-trap."));
    assert.equal(seamScroll.length > 0, true);
    assert.equal(
      seamScroll.some((check) => check.ruleId === "scroll-trap.touch-action" && check.status === "not-applicable"),
      false,
      "clip seams must be treated as video surfaces",
    );
    assert.equal(
      seamScroll.filter((check) => check.level === "hard" && check.status === "fail").length,
      0,
      JSON.stringify(seamScroll.filter((check) => check.status === "fail")),
    );

    const blocked = report.checks.filter((check) => check.ruleId.startsWith("resilience.matrix.video-blocked:"));
    assert.equal(blocked.some((check) => check.ruleId.includes("hero-shop.mp4")), true, JSON.stringify(blocked.map((check) => check.ruleId)));
    assert.equal(blocked.some((check) => check.ruleId.includes("shop-visit.mp4")), true, JSON.stringify(blocked.map((check) => check.ruleId)));
    for (const check of blocked) {
      assert.equal(check.status, "pass", `${check.ruleId}: ${check.reason}`);
    }

    const scroll = await qa.inspectScrollTrapHtml(html, {
      assets: {
        "/site.css": readFileSync(path.join(dist, "site.css")),
        "/site.js": readFileSync(path.join(dist, "site.js")),
      },
    });
    assert.equal(scroll.checks.some((check) => /hero-shop|shop-visit/.test(`${check.selector ?? ""} ${check.reason}`)), true);

    const resilience = await qa.inspectResilienceHtml(html);
    assert.equal(
      resilience.checks.some((check) => check.ruleId.includes("hero-shop.mp4") || check.ruleId.includes("shop-visit.mp4")),
      true,
    );
  } finally {
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    if (dir !== "") removeTempDir(dir);
    removeTempDir(sandbox);
  }
});
