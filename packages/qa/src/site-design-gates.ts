/**
 * Spec 036a runner. Opens one Chromium, runs the requested parts, and writes
 * `.hitchhiker/qa/SITE-DESIGN-GATES.json`. A required skip is not a pass.
 */

import { lstat, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { inspectColdPerformanceHtml, type ColdPerformanceReport } from "./cold-performance-gate.ts";
import { withDesignBrowser } from "./design-gate-browser.ts";
import { designGatesHold, type DesignCheck } from "./design-gate-status.ts";
import { inspectLinkSanityHtml } from "./link-sanity.ts";
import { inspectResilienceHtml } from "./resilience-gate.ts";
import { inspectScrollTrapHtml } from "./scroll-trap-gate.ts";
import { inspectTypographyDefaultsHtml } from "./typography-defaults.ts";
import { inspectLayoutHtml } from "./viewport-layout-gate.ts";
import { inspectReducedMotionHtml } from "./reduced-motion.ts";
import type { Browser } from "playwright";

export type SiteDesignPart = "layout" | "scroll-trap" | "resilience" | "links" | "performance" | "typography" | "reduced-motion";

export interface SiteDesignGateRequest {
  html: string;
  root: string;
  assets?: Readonly<Record<string, Buffer | string>>;
  designMd?: string;
  parts?: readonly SiteDesignPart[];
  route?: string;
  sectionId?: string;
  editId?: string;
  outputDir?: string;
  browser?: Browser;
}

export interface SiteDesignGateResult {
  checks: DesignCheck[];
  hold: boolean;
  performance?: ColdPerformanceReport;
  route?: string;
  sectionId?: string;
  editId?: string;
}

const PREVIEW_SCRIPT_MARKS = ["preview-inspector", "data-hh-preview-inspector", "preview-edit.js"] as const;

const ALL_PARTS: readonly SiteDesignPart[] = [
  "layout",
  "reduced-motion",
  "scroll-trap",
  "resilience",
  "links",
  "performance",
  "typography",
];

export function siteDesignGatesPath(root: string): string {
  return path.join(root, ".hitchhiker", "qa", "SITE-DESIGN-GATES.json");
}

export async function runSiteDesignGates(request: SiteDesignGateRequest): Promise<SiteDesignGateResult> {
  const parts = request.parts ?? ALL_PARTS;
  const assets = {
    ...(await assetsFromOutput(request.outputDir, request.route)),
    ...(request.assets ?? {}),
  };
  return withDesignBrowser(async (browser) => {
    const checks: DesignCheck[] = [];
    let performance: ColdPerformanceReport | undefined;
    const leak = await previewScriptLeak(request);
    if (leak !== null) {
      checks.push({
        id: "preview-exported-script",
        ruleId: "preview.exported-script",
        status: "fail",
        level: "hard",
        required: true,
        selector: leak,
        reason: `Preview-only script ${leak} reached the exported site.`,
      });
    }
    try {
      if (parts.includes("layout")) {
        checks.push(...(await inspectLayoutHtml(request.html, { assets, browser })).checks);
      }
      if (parts.includes("reduced-motion")) {
        const reduced = await inspectReducedMotionHtml(request.html, { assets, browser });
        checks.push({
          id: "reduced-motion",
          ruleId: "viewport.reduced-motion",
          status: reduced.ok ? "pass" : "fail",
          level: "hard",
          required: true,
          reason: reduced.ok ? "Reduced motion keeps a normal-flow page." : reduced.problems.join(" "),
        });
      }
      if (parts.includes("scroll-trap")) {
        checks.push(...(await inspectScrollTrapHtml(request.html, { assets, browser })).checks);
      }
      if (parts.includes("resilience")) {
        const evidenceDir = path.join(request.root, ".hitchhiker", "qa", "resilience");
        checks.push(...(await inspectResilienceHtml(request.html, { assets, browser, evidenceDir })).checks);
      }
      if (parts.includes("links")) {
        checks.push(...(await inspectLinkSanityHtml(request.html, { assets, browser })).checks);
      }
      if (parts.includes("performance")) {
        performance = await inspectColdPerformanceHtml(request.html, { assets, browser });
        checks.push(...performance.checks);
      }
      if (parts.includes("typography")) {
        checks.push(
          ...(
            await inspectTypographyDefaultsHtml(request.html, {
              assets,
              browser,
              ...(request.designMd === undefined ? {} : { designMd: request.designMd }),
            })
          ).checks,
        );
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "The design gates could not run.";
      checks.push({
        id: "runner",
        ruleId: "design.runner",
        status: "skipped",
        level: "hard",
        required: true,
        reason,
      });
    }
    const stamped = checks.map((item) => ({
      ...item,
      ...(request.route === undefined ? {} : { route: request.route }),
      ...(request.sectionId === undefined || request.sectionId === "" ? {} : { sectionId: request.sectionId }),
    }));
    const result: SiteDesignGateResult = {
      checks: stamped,
      hold: designGatesHold(stamped),
      ...(performance === undefined ? {} : { performance }),
      ...(request.route === undefined ? {} : { route: request.route }),
      ...(request.sectionId === undefined ? {} : { sectionId: request.sectionId }),
      ...(request.editId === undefined ? {} : { editId: request.editId }),
    };
    const file = siteDesignGatesPath(request.root);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(
      file,
      `${JSON.stringify(
        {
          hold: result.hold,
          checks: result.checks,
          metrics: performance?.metrics ?? null,
          route: result.route ?? null,
          sectionId: result.sectionId ?? null,
          editId: result.editId ?? null,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    return result;
  }, request.browser);
}

/**
 * Exported pages link CSS, scripts, images, and clips beside the HTML. The gate
 * server only answers paths in this map, so a compare that passes the HTML
 * alone would measure an unstyled page.
 */
async function assetsFromOutput(
  outputDir: string | undefined,
  route: string | undefined,
): Promise<Record<string, Buffer>> {
  if (outputDir === undefined || outputDir.trim() === "") return {};
  const root = path.resolve(outputDir);
  const assets: Record<string, Buffer> = {};
  await collectOutputAssets(root, root, assets);
  const nested = routeAssetRoot(root, route);
  if (nested !== root) await collectOutputAssets(nested, nested, assets);
  return assets;
}

function routeAssetRoot(outputDir: string, route: string | undefined): string {
  const clean = (route ?? "/").trim();
  if (clean === "" || clean === "/") return outputDir;
  const slug = clean.replace(/^\/+/, "").replace(/\/+$/, "");
  const nested = path.resolve(outputDir, slug);
  const prefix = outputDir.endsWith(path.sep) ? outputDir : `${outputDir}${path.sep}`;
  if (nested !== outputDir && !nested.startsWith(prefix)) return outputDir;
  return nested;
}

async function collectOutputAssets(dir: string, base: string, assets: Record<string, Buffer>): Promise<void> {
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const abs = path.join(dir, name);
    let info;
    try {
      info = await lstat(abs);
    } catch {
      continue;
    }
    if (info.isSymbolicLink()) continue;
    if (info.isDirectory()) {
      await collectOutputAssets(abs, base, assets);
      continue;
    }
    if (!info.isFile()) continue;
    if (!/\.(css|js|mjs|png|jpe?g|webp|gif|svg|mp4|webm|mov|woff2?|glb)$/i.test(name)) continue;
    const rel = path.relative(base, abs).split(path.sep).join("/");
    if (rel === "" || rel.startsWith("..")) continue;
    try {
      assets[`/${rel}`] = await readFile(abs);
    } catch {
      // A missing export file stays absent so the gate can report the page as served.
    }
  }
}

async function previewScriptLeak(request: SiteDesignGateRequest): Promise<string | null> {
  const htmlHit = PREVIEW_SCRIPT_MARKS.find((mark) => request.html.includes(mark));
  if (htmlHit !== undefined) return htmlHit;
  if (request.outputDir === undefined || request.outputDir.trim() === "") return null;
  return findPreviewMark(request.outputDir);
}

async function findPreviewMark(dir: string): Promise<string | null> {
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return null;
  }
  for (const name of names) {
    const abs = path.join(dir, name);
    let info;
    try {
      info = await stat(abs);
    } catch {
      continue;
    }
    if (info.isDirectory()) {
      const nested = await findPreviewMark(abs);
      if (nested !== null) return nested;
      continue;
    }
    if (!info.isFile()) continue;
    if (!/\.(html?|js|mjs|css)$/i.test(name)) continue;
    let text = "";
    try {
      text = await readFile(abs, "utf8");
    } catch {
      continue;
    }
    const hit = PREVIEW_SCRIPT_MARKS.find((mark) => text.includes(mark));
    if (hit !== undefined) return hit;
  }
  return null;
}
