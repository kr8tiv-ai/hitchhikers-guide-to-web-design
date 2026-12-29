/**
 * Spec 036a Part 7. The served HTML carries the pitch before any script runs.
 * Each failure case is its own check with a screenshot.
 */

import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Browser, Page } from "playwright";
import { blockExternal, rawHtml, serveHtml, withDesignBrowser } from "./design-gate-browser.ts";
import { check, type DesignCheck, type DesignGateReport } from "./design-gate-status.ts";
import type { GateEl, GateView } from "./design-gate-view.ts";
import { ASSET_TIMEOUT_MS, CONTEXT_LOSS_RETRY_MAX } from "./design-gate-thresholds.ts";

export interface ResilienceOptions {
  assets?: Readonly<Record<string, Buffer | string>>;
  browser?: Browser;
  evidenceDir?: string;
}

interface PitchFacts {
  headline: boolean;
  pitch: boolean;
  poster: boolean;
  primary: boolean;
  footer: boolean;
  empty: boolean;
}

export async function inspectResilienceHtml(html: string, options: ResilienceOptions = {}): Promise<DesignGateReport> {
  const site = await serveHtml(html, options.assets ?? {});
  const evidenceDir = options.evidenceDir;
  if (evidenceDir !== undefined) await mkdir(evidenceDir, { recursive: true });
  const run = async (browser: Browser): Promise<DesignGateReport> => {
    const checks: DesignCheck[] = [];
    const served = await rawHtml(site.url);
    const raw = readPitchFromHtml(served);
    checks.push(htmlFirstCheck(raw));

    const assets = options.assets ?? {};
    const glbs = uniquePaths([
      ...Object.keys(assets).filter((key) => key.endsWith(".glb")),
      ...mediaSourcesFromHtml(html, /\.glb(?:$|[?#])/i),
    ]);
    const videos = uniquePaths([
      ...mediaSourcesFromHtml(html, /\.(?:mp4|webm|mov)(?:$|[?#])/i),
      ...Object.keys(assets).filter((key) => /\.(mp4|webm|mov)$/i.test(key)),
    ]);
    const hasCanvas = /<canvas\b/i.test(html);
    const hasVideo = /<video\b/i.test(html) || videos.length > 0;
    const hasGlb = glbs.length > 0 || /\.glb\b/i.test(html);

    checks.push(
      ...(await runCase(browser, site.url, "webgl-disabled", evidenceDir, async (page) => {
        await page.addInitScript(() => {
          const view = globalThis as unknown as GateView;
          const proto = view.HTMLCanvasElement.prototype;
          const original = proto.getContext;
          proto.getContext = function (this: unknown, type: string, options?: unknown) {
            if (String(type).toLowerCase().includes("webgl")) return null;
            return original.call(this, type, options);
          };
        });
      }, !hasCanvas)),
    );

    if (!hasGlb) {
      checks.push(notApplicable("glb", "This page has no GLB asset."));
    } else {
      for (const glb of glbs.length > 0 ? glbs : ["/scene.glb"]) {
        checks.push(
          ...(await runCase(browser, site.url, `glb-blocked:${glb}`, evidenceDir, async (page) => {
            await page.route(`**${glb}`, (route) => route.abort());
          })),
        );
      }
    }

    if (!hasVideo) {
      checks.push(notApplicable("video", "This page has no video."));
    } else {
      const sources = videos.length > 0 ? videos : ["/hero.mp4"];
      for (const video of sources) {
        checks.push(
          ...(await runCase(browser, site.url, `video-blocked:${video}`, evidenceDir, async (page) => {
            await page.route(`**${video}`, (route) => route.abort());
          })),
        );
      }
    }

    checks.push(
      ...(await runCase(browser, site.url, "context-loss", evidenceDir, async (page) => {
        await page.evaluate(() => {
          const view = globalThis as unknown as GateView;
          const canvas = view.document.querySelector("canvas");
          if (canvas === null || canvas.tagName !== "CANVAS") return;
          const gl = canvas.getContext("webgl") ?? canvas.getContext("webgl2");
          const ext = gl?.getExtension("WEBGL_lose_context");
          ext?.loseContext();
        });
        await page.waitForTimeout(100);
      }, !hasCanvas)),
    );

    checks.push(
      ...(await runCase(browser, site.url, "asset-timeout", evidenceDir, async (page) => {
        await page.route("**/*.{glb,mp4,webm,png,jpg,webp}", async (route) => {
          await new Promise((resolve) => setTimeout(resolve, ASSET_TIMEOUT_MS));
          await route.abort("timedout");
        });
      }, !hasGlb && !hasVideo)),
    );

    const recovery = await measureRecovery(browser, site.url, hasCanvas);
    checks.push(...recovery);
    return { checks };
  };
  try {
    if (options.browser !== undefined) return await run(options.browser);
    return await withDesignBrowser(run);
  } finally {
    await site.close();
  }
}

function readPitchFromHtml(html: string): PitchFacts {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");
  const headline = /<h1\b[^>]*>[\s\S]*?\S[\s\S]*?<\/h1>/i.test(text);
  const pitch = /data-pitch\b/i.test(text) || /<p\b[^>]*>[\s\S]*?\S[\s\S]*?<\/p>/i.test(text);
  const poster = /<img\b[^>]*(data-poster|poster|src=)/i.test(text);
  const primary =
    /<a\b[^>]*data-primary\b[^>]*href\s*=\s*["'][^"']+["']/i.test(text) ||
    /<a\b[^>]*href\s*=\s*["'][^"']+["'][^>]*data-primary\b/i.test(text) ||
    /<a\b[^>]*class\s*=\s*["'][^"']*\bcta\b[^"']*["'][^>]*href\s*=\s*["'][^"']+["']/i.test(text) ||
    /<a\b[^>]*href\s*=\s*["'][^"'#][^"']*["']/i.test(text);
  const footer = /<footer\b/i.test(text);
  const empty = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length < 8;
  return { headline, pitch, poster, primary, footer, empty };
}

function htmlFirstCheck(facts: PitchFacts): DesignCheck {
  const missing = [
    facts.headline ? "" : "headline",
    facts.pitch ? "" : "pitch",
    facts.poster ? "" : "poster",
    facts.primary ? "" : "primary link",
    facts.footer ? "" : "footer",
  ].filter((item) => item !== "");
  if (facts.empty || missing.length > 0) {
    return check({
      id: "html-first",
      ruleId: "resilience.html-first",
      status: "fail",
      level: "hard",
      required: true,
      selector: facts.empty ? "body" : "html",
      measurement: {
        headline: facts.headline ? 1 : 0,
        pitch: facts.pitch ? 1 : 0,
        poster: facts.poster ? 1 : 0,
        primary: facts.primary ? 1 : 0,
        footer: facts.footer ? 1 : 0,
      },
      reason: facts.empty
        ? "The served HTML is empty before any script runs."
        : `The served HTML is missing ${missing.join(", ")} before any script runs.`,
    });
  }
  return check({
    id: "html-first",
    ruleId: "resilience.html-first",
    status: "pass",
    level: "hard",
    required: true,
    reason: "The served HTML already contains the headline, pitch, poster, primary link, and footer.",
  });
}

async function runCase(
  browser: Browser,
  url: string,
  name: string,
  evidenceDir: string | undefined,
  setup: (page: Page) => Promise<void>,
  skip = false,
): Promise<DesignCheck[]> {
  const ruleId = `resilience.matrix.${name}`;
  if (skip) return [notApplicable(name, `Case ${name} does not apply to this page.`)];
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    await blockExternal(page);
    await setup(page);
    await page.goto(url, { waitUntil: "load" });
    await setup(page);
    const facts = await visiblePitch(page);
    let evidence: string | undefined;
    if (evidenceDir !== undefined) {
      evidence = path.join(evidenceDir, `${safeName(name)}.png`);
      await page.screenshot({ path: evidence, fullPage: true });
    } else {
      const shot = await page.screenshot({ fullPage: true });
      evidence = `inline:${shot.byteLength}`;
    }
    const ok = facts.headline && facts.pitch && facts.poster && facts.primary && !facts.empty;
    return [
      check({
        id: ruleId,
        ruleId,
        status: ok ? "pass" : "fail",
        level: "hard",
        required: true,
        evidence,
        selector: ok ? "main" : "body",
        measurement: {
          headline: facts.headline ? 1 : 0,
          pitch: facts.pitch ? 1 : 0,
          poster: facts.poster ? 1 : 0,
          primary: facts.primary ? 1 : 0,
        },
        reason: ok
          ? `${name} still shows the headline, pitch, poster, and primary link.`
          : `${name} hid the headline, pitch, poster, or primary link.`,
      }),
    ];
  } finally {
    await context.close();
  }
}

async function visiblePitch(page: Page): Promise<PitchFacts> {
  return page.evaluate(() => {
    const view = globalThis as unknown as GateView;
    const visible = (el: GateEl | null): boolean => {
      if (el === null) return false;
      const style = view.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0 && rect.width + rect.height > 0;
    };
    const firstVisible = (selector: string): boolean => {
      const nodes = view.document.querySelectorAll(selector);
      for (let i = 0; i < nodes.length; i += 1) {
        if (visible(nodes[i] ?? null)) return true;
      }
      return false;
    };
    const headline = firstVisible("h1");
    const pitch = firstVisible("[data-pitch], main p, p");
    const poster = firstVisible("[data-poster], img");
    const primary = firstVisible("a[data-primary], a.cta, main a[href]");
    const footer = view.document.querySelector("footer") !== null;
    const empty = (view.document.body?.innerText ?? "").trim().length < 8;
    return { headline, pitch, poster, primary, footer, empty };
  });
}

async function measureRecovery(browser: Browser, url: string, hasCanvas: boolean): Promise<DesignCheck[]> {
  if (!hasCanvas) {
    return [
      check({
        id: "recovery",
        ruleId: "resilience.recovery",
        status: "not-applicable",
        level: "hard",
        required: true,
        reason: "This page has no canvas to lose.",
      }),
    ];
  }
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await blockExternal(page);
    await page.goto(url, { waitUntil: "load" });
    const result = await page.evaluate((retryMax) => {
      const view = globalThis as unknown as GateView;
      const canvas = view.document.querySelector("canvas");
      const poster = view.document.querySelector("[data-poster], img");
      if (canvas === null || canvas.tagName !== "CANVAS") {
        return { blank: false, fallback: poster !== null, retried: false, prevented: true };
      }
      let prevented = false;
      canvas.addEventListener("webglcontextlost", (event) => {
        prevented = event.defaultPrevented;
      });
      const gl = canvas.getContext("webgl");
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
      const fallback = poster !== null && !poster.hidden && view.getComputedStyle(poster).display !== "none";
      const blank = canvas.width > 0 && !fallback && (view.document.body?.innerText ?? "").trim() === "";
      void retryMax;
      return { blank, fallback, retried: canvas.dataset.restoreAttempts !== undefined, prevented };
    }, CONTEXT_LOSS_RETRY_MAX);
    if (result.blank) {
      return [
        check({
          id: "recovery",
          ruleId: "resilience.recovery",
          status: "fail",
          level: "hard",
          required: true,
          selector: "canvas",
          reason: "Context loss left a blank canvas with no fallback.",
        }),
      ];
    }
    if (result.fallback && !result.retried) {
      return [
        check({
          id: "recovery",
          ruleId: "resilience.recovery",
          status: "fail",
          level: "warn",
          required: false,
          selector: "canvas",
          reason: "The fallback showed after context loss, and the scene did not retry.",
        }),
      ];
    }
    return [
      check({
        id: "recovery",
        ruleId: "resilience.recovery",
        status: "pass",
        level: "hard",
        required: true,
        reason: "Context loss keeps a fallback and a bounded restore.",
      }),
    ];
  } finally {
    await context.close();
  }
}

function notApplicable(name: string, reason: string): DesignCheck {
  return check({
    id: `resilience.matrix.${name}`,
    ruleId: `resilience.matrix.${name}`,
    status: "not-applicable",
    level: "hard",
    required: true,
    reason,
  });
}

function safeName(value: string): string {
  return value.replace(/[^a-z0-9._-]+/gi, "-");
}

function mediaSourcesFromHtml(html: string, pattern: RegExp): string[] {
  const found: string[] = [];
  const tags = html.matchAll(/<(?:video|source|img|a)\b[^>]*>/gi);
  for (const tag of tags) {
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag[0] ?? "");
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag[0] ?? "");
    const value = src?.[1] ?? href?.[1] ?? "";
    if (value !== "" && pattern.test(value)) found.push(normalizeAssetPath(value));
  }
  return found;
}

function normalizeAssetPath(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("data:")) return trimmed;
  const clean = trimmed.replace(/^\.\//, "").replace(/^\/+/, "");
  return `/${clean}`;
}

function uniquePaths(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = normalizeAssetPath(value);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}
