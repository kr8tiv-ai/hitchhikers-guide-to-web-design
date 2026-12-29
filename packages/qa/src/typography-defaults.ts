/**
 * Spec 036a Part 10. Quiet type defaults for generated sites.
 * Warnings unless text is unreadable or under the existing hard floor.
 * An owner-approved DESIGN.md override is recorded and respected.
 */

import type { Browser } from "playwright";
import { blockExternal, serveHtml, withDesignBrowser } from "./design-gate-browser.ts";
import { check, type DesignCheck, type DesignGateReport } from "./design-gate-status.ts";
import type { GateEl, GateView } from "./design-gate-view.ts";
import {
  BODY_SIZE_MAX_PX,
  BODY_SIZE_MIN_PX,
  NAV_SIZE_MAX_PX,
  NAV_SIZE_MIN_PX,
  UI_BODY_WEIGHT_MAX,
} from "./design-gate-thresholds.ts";
import { TYPE_MIN_BODY_PX } from "./type-gate.ts";

export interface TypographyOptions {
  assets?: Readonly<Record<string, Buffer | string>>;
  browser?: Browser;
  designMd?: string;
}

export async function inspectTypographyDefaultsHtml(
  html: string,
  options: TypographyOptions = {},
): Promise<DesignGateReport> {
  const site = await serveHtml(html, options.assets ?? {});
  const override = readDesignOverride(options.designMd ?? "");
  const run = async (browser: Browser): Promise<DesignGateReport> => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await context.newPage();
      await blockExternal(page);
      await page.goto(site.url, { waitUntil: "load" });
      const sample = await page.evaluate(() => {
        const view = globalThis as unknown as GateView;
        const doc = view.document;
        const list = (selector: string): GateEl[] => {
          const nodes = doc.querySelectorAll(selector);
          const out: GateEl[] = [];
          for (let i = 0; i < nodes.length; i += 1) {
            const el = nodes[i];
            if (el !== undefined) out.push(el);
          }
          return out;
        };
        const weights = new Set<number>();
        const ui = list("nav a, nav button, button, body, main p, footer, a.cta");
        for (const el of ui) {
          if (el.closest("h1, h2, h3") !== null) continue;
          const weight = Number.parseInt(view.getComputedStyle(el).fontWeight, 10);
          if (Number.isFinite(weight)) weights.add(weight);
        }
        const body = doc.querySelector("[data-type-role='body'], main p, p");
        const nav = doc.querySelector("nav a, nav button");
        const bodyPx = body === null ? 0 : Number.parseFloat(view.getComputedStyle(body).fontSize);
        const navPx = nav === null ? 0 : Number.parseFloat(view.getComputedStyle(nav).fontSize);
        const uppercase = list("nav a, button, a.cta, label").some((el) => {
          const transform = view.getComputedStyle(el).textTransform;
          const text = (el.textContent ?? "").trim();
          return transform === "uppercase" && text.length > 0 && text === text.toUpperCase();
        });
        const decorative = list("hr, .divider, .rule, [data-decorative-line]").some((el) => {
          return el.getAttribute("role") !== "separator" && (el.textContent ?? "").trim() === "";
        });
        const unreadable = bodyPx > 0 && bodyPx < 12;
        return { weights: [...weights], bodyPx, navPx, uppercase, decorative, unreadable };
      });
      return { checks: judgeType(sample, override) };
    } finally {
      await context.close();
    }
  };
  try {
    if (options.browser !== undefined) return await run(options.browser);
    return await withDesignBrowser(run);
  } finally {
    await site.close();
  }
}

interface TypeSample {
  weights: number[];
  bodyPx: number;
  navPx: number;
  uppercase: boolean;
  decorative: boolean;
  unreadable: boolean;
}

interface DesignOverride {
  navPx: number | null;
  bodyPx: number | null;
  weights: number | null;
  recorded: boolean;
}

function readDesignOverride(designMd: string): DesignOverride {
  if (designMd.trim() === "") return { navPx: null, bodyPx: null, weights: null, recorded: false };
  const nav = /navigation[^.\n]*?(\d+(?:\.\d+)?)\s*px/i.exec(designMd);
  const body = /body[^.\n]*?(\d+(?:\.\d+)?)\s*px/i.exec(designMd);
  const weights = /(?:at most|max(?:imum)?)\s+(\d+)\s+weights/i.exec(designMd);
  const recorded = /owner approved|DESIGN\.md override|approved \d+px/i.test(designMd) || nav !== null || body !== null;
  return {
    navPx: nav === null ? null : Number(nav[1]),
    bodyPx: body === null ? null : Number(body[1]),
    weights: weights === null ? null : Number(weights[1]),
    recorded,
  };
}

function judgeType(sample: TypeSample, override: DesignOverride): DesignCheck[] {
  const checks: DesignCheck[] = [];
  const weightMax = override.weights ?? UI_BODY_WEIGHT_MAX;
  if (sample.weights.length > weightMax) {
    checks.push(
      check({
        id: "ui-weights",
        ruleId: "type.ui-weights",
        status: override.recorded && override.weights !== null ? "pass" : "fail",
        level: "warn",
        required: false,
        measurement: { weights: sample.weights.length, max: weightMax },
        reason:
          override.recorded && override.weights !== null
            ? `DESIGN.md records ${override.weights} UI weights.`
            : `UI and body text uses ${sample.weights.length} weights. The default is at most ${weightMax}.`,
      }),
    );
  } else {
    checks.push(
      check({
        id: "ui-weights",
        ruleId: "type.ui-weights",
        status: "pass",
        level: "warn",
        required: false,
        measurement: { weights: sample.weights.length },
        reason: `UI and body text uses ${sample.weights.length} weights.`,
      }),
    );
  }

  const bodyHard = sample.bodyPx > 0 && sample.bodyPx < TYPE_MIN_BODY_PX;
  const bodyWarn = sample.bodyPx > 0 && (sample.bodyPx < BODY_SIZE_MIN_PX || sample.bodyPx > BODY_SIZE_MAX_PX);
  if (bodyHard || sample.unreadable) {
    checks.push(
      check({
        id: "body-floor",
        ruleId: "type.body-floor",
        status: "fail",
        level: "hard",
        required: true,
        selector: "p",
        measurement: { bodyPx: sample.bodyPx, min: TYPE_MIN_BODY_PX },
        reason: `Body text is ${sample.bodyPx}px. The hard floor is ${TYPE_MIN_BODY_PX}px.`,
      }),
    );
  } else if (bodyWarn && override.bodyPx === null) {
    checks.push(
      check({
        id: "body-size",
        ruleId: "type.body-size",
        status: "fail",
        level: "warn",
        required: false,
        selector: "p",
        measurement: { bodyPx: sample.bodyPx },
        reason: `Body text is ${sample.bodyPx}px. The default range is ${BODY_SIZE_MIN_PX}-${BODY_SIZE_MAX_PX}px.`,
      }),
    );
  } else {
    checks.push(
      check({
        id: "body-size",
        ruleId: "type.body-size",
        status: "pass",
        level: bodyHard ? "hard" : "warn",
        required: false,
        measurement: { bodyPx: sample.bodyPx },
        reason:
          override.bodyPx !== null
            ? `DESIGN.md records body text at ${override.bodyPx}px.`
            : `Body text is ${sample.bodyPx}px.`,
      }),
    );
  }

  const navMin = override.navPx ?? NAV_SIZE_MIN_PX;
  const navMax = override.navPx ?? NAV_SIZE_MAX_PX;
  const navOff = sample.navPx > 0 && (sample.navPx < navMin - 0.1 || sample.navPx > navMax + 0.1);
  if (override.navPx !== null && Math.abs(sample.navPx - override.navPx) < 0.6) {
    checks.push(
      check({
        id: "nav-size",
        ruleId: "type.nav-size",
        status: "pass",
        level: "warn",
        required: false,
        selector: "nav a",
        measurement: { navPx: sample.navPx, override: override.navPx },
        reason: `DESIGN.md records navigation at ${override.navPx}px.`,
      }),
    );
  } else if (navOff) {
    checks.push(
      check({
        id: "nav-size",
        ruleId: "type.nav-size",
        status: "fail",
        level: "warn",
        required: false,
        selector: "nav a",
        measurement: { navPx: sample.navPx, min: NAV_SIZE_MIN_PX, max: NAV_SIZE_MAX_PX },
        reason: `Navigation is ${sample.navPx}px. The default range is ${NAV_SIZE_MIN_PX}-${NAV_SIZE_MAX_PX}px.`,
      }),
    );
  } else {
    checks.push(
      check({
        id: "nav-size",
        ruleId: "type.nav-size",
        status: sample.navPx === 0 ? "not-applicable" : "pass",
        level: "warn",
        required: false,
        measurement: { navPx: sample.navPx },
        reason: sample.navPx === 0 ? "This page has no navigation type to measure." : `Navigation is ${sample.navPx}px.`,
      }),
    );
  }

  if (sample.uppercase) {
    checks.push(
      check({
        id: "uppercase-ui",
        ruleId: "type.uppercase-ui",
        status: "fail",
        level: "warn",
        required: false,
        reason: "UI labels are set in uppercase.",
      }),
    );
  }
  if (sample.decorative) {
    checks.push(
      check({
        id: "decorative-line",
        ruleId: "type.decorative-line",
        status: "fail",
        level: "warn",
        required: false,
        selector: "hr, .divider, .rule",
        reason: "A decorative line has no structural role.",
      }),
    );
  }
  return checks;
}
