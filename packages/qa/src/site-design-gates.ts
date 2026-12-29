/**
 * Spec 036a runner. Opens one Chromium, runs the requested parts, and writes
 * `.hitchhiker/qa/SITE-DESIGN-GATES.json`. A required skip is not a pass.
 */

import { mkdir, writeFile } from "node:fs/promises";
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

export type SiteDesignPart = "layout" | "scroll-trap" | "resilience" | "links" | "performance" | "typography" | "reduced-motion";

export interface SiteDesignGateRequest {
  html: string;
  root: string;
  assets?: Readonly<Record<string, Buffer | string>>;
  designMd?: string;
  parts?: readonly SiteDesignPart[];
}

export interface SiteDesignGateResult {
  checks: DesignCheck[];
  hold: boolean;
  performance?: ColdPerformanceReport;
}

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
  const assets = request.assets ?? {};
  return withDesignBrowser(async (browser) => {
    const checks: DesignCheck[] = [];
    let performance: ColdPerformanceReport | undefined;
    try {
      if (parts.includes("layout")) {
        checks.push(...(await inspectLayoutHtml(request.html, { assets, browser })).checks);
      }
      if (parts.includes("reduced-motion")) {
        const reduced = await inspectReducedMotionHtml(request.html);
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
    const result: SiteDesignGateResult = {
      checks,
      hold: designGatesHold(checks),
      ...(performance === undefined ? {} : { performance }),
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
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    return result;
  });
}
