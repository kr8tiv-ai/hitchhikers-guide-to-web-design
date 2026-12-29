/**
 * Spec 036a Part 9. Cold throttled load. Byte budgets are hard. Timing is a
 * warning because shared runners are noisy.
 */

import type { Browser, Page } from "playwright";
import { blockExternal, serveHtml, withDesignBrowser } from "./design-gate-browser.ts";
import { check, type DesignCheck, type DesignGateReport } from "./design-gate-status.ts";
import type { GateEl, GateView } from "./design-gate-view.ts";
import {
  COLD_CPU_THROTTLE,
  COLD_DOWNLOAD_BPS,
  COLD_LATENCY_MS,
  COLD_UPLOAD_BPS,
  DROPPED_FRAMES_WARN,
  FIRST_CONTROLLABLE_FRAME_WARN_MS,
  FIRST_INTERACTIVE_SCENE_BUDGET_BYTES,
  FIRST_STATIC_VIEW_BUDGET_BYTES,
  FIRST_USEFUL_PAINT_WARN_MS,
  PEAK_JS_HEAP_WARN_BYTES,
} from "./design-gate-thresholds.ts";

export interface ColdPerformanceMetrics {
  firstStaticViewBytes: number;
  firstInteractiveSceneBytes: number;
  firstUsefulPaintMs: number;
  firstControllableFrameMs: number;
  droppedFrames: number;
  peakJsHeapBytes: number;
  endMediaBeforeInteraction: boolean;
}

export interface ColdPerformanceReport extends DesignGateReport {
  metrics: ColdPerformanceMetrics;
  status: "PASS" | "BLOCKER";
  reasons: string[];
  warnings: string[];
}

export interface ColdPerformanceOptions {
  assets?: Readonly<Record<string, Buffer | string>>;
  browser?: Browser;
}

export async function inspectColdPerformanceHtml(
  html: string,
  options: ColdPerformanceOptions = {},
): Promise<ColdPerformanceReport> {
  const site = await serveHtml(html, options.assets ?? {});
  const run = async (browser: Browser): Promise<ColdPerformanceReport> => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
    });
    try {
      const page = await context.newPage();
      await blockExternal(page);
      const requested: { url: string; bytes: number; at: number }[] = [];
      const started = Date.now();
      page.on("response", (response) => {
        const url = response.url();
        const length = Number(response.headers()["content-length"] ?? "0");
        requested.push({ url, bytes: Number.isFinite(length) ? length : 0, at: Date.now() - started });
      });
      await throttle(page);
      await page.goto(site.url, { waitUntil: "load" });
      await page.waitForTimeout(200);
      const paint = await page.evaluate(() => {
        const view = globalThis as unknown as GateView;
        const nav = view.performance.getEntriesByType("navigation")[0];
        const paints = view.performance.getEntriesByType("paint");
        const fcp = paints.find((entry) => entry.name === "first-contentful-paint");
        const heap = view.performance.memory?.usedJSHeapSize ?? 0;
        return {
          firstUsefulPaintMs: fcp?.startTime ?? nav?.domContentLoadedEventEnd ?? 0,
          heap,
        };
      });
      const firstStatic = requested
        .filter((item) => item.at <= Math.max(paint.firstUsefulPaintMs, 1) + 50 || item.url.endsWith("/") || item.url.includes("hero"))
        .reduce((sum, item) => sum + item.bytes, 0);
      const interactiveAt = Date.now();
      await page.mouse.move(20, 20);
      const controllable = Date.now() - started;
      const firstInteractive = requested.reduce((sum, item) => sum + item.bytes, 0);
      const dropped = await scriptedScroll(page);
      const endMedia = requested.some((item) => /end\.(mp4|webm)|end-scene/i.test(item.url) || item.url.includes("/end."));
      const lateLazy = await page.evaluate(() => {
        const view = globalThis as unknown as GateView;
        const nodes = view.document.querySelectorAll("[data-scene]:not(:first-of-type) img, [data-end-scene]");
        for (let i = 0; i < nodes.length; i += 1) {
          const el = nodes[i] as GateEl | undefined;
          if (el === undefined) continue;
          const preload = el.getAttribute("preload");
          if (el.getAttribute("loading") !== "lazy" && preload !== "none") return true;
        }
        return false;
      });
      const dprCap = await page.evaluate(() => {
        const view = globalThis as unknown as GateView;
        const canvas = view.document.querySelector("canvas");
        if (canvas === null || canvas.tagName !== "CANVAS") return true;
        return canvas.dataset.dprCap !== undefined || canvas.width <= canvas.clientWidth * 2 + 1;
      });
      void interactiveAt;
      const metrics: ColdPerformanceMetrics = {
        firstStaticViewBytes: firstStatic,
        firstInteractiveSceneBytes: firstInteractive,
        firstUsefulPaintMs: paint.firstUsefulPaintMs,
        firstControllableFrameMs: controllable,
        droppedFrames: dropped,
        peakJsHeapBytes: paint.heap,
        endMediaBeforeInteraction: endMedia,
      };
      return judgeCold(metrics, { lateLazy, dprCap });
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

async function throttle(page: Page): Promise<void> {
  const client = await page.context().newCDPSession(page);
  await client.send("Network.enable");
  await client.send("Network.setCacheDisabled", { cacheDisabled: true });
  await client.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: COLD_LATENCY_MS,
    downloadThroughput: COLD_DOWNLOAD_BPS,
    uploadThroughput: COLD_UPLOAD_BPS,
  });
  await client.send("Emulation.setCPUThrottlingRate", { rate: COLD_CPU_THROTTLE });
}

async function scriptedScroll(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const view = globalThis as unknown as GateView;
    let dropped = 0;
    let last = view.performance.now();
    const start = view.scrollY;
    for (let i = 0; i < 8; i += 1) {
      view.scrollTo(0, start + i * 80);
      await new Promise((resolve) => view.requestAnimationFrame(() => resolve(undefined)));
      const now = view.performance.now();
      if (now - last > 50) dropped += 1;
      last = now;
    }
    view.scrollTo(0, start);
    return dropped;
  });
}

function judgeCold(
  metrics: ColdPerformanceMetrics,
  extra: { lateLazy: boolean; dprCap: boolean },
): ColdPerformanceReport {
  const checks: DesignCheck[] = [];
  const reasons: string[] = [];
  const warnings: string[] = [];
  if (metrics.firstStaticViewBytes > FIRST_STATIC_VIEW_BUDGET_BYTES) {
    const reason = `First static view is ${metrics.firstStaticViewBytes} bytes. The budget is ${FIRST_STATIC_VIEW_BUDGET_BYTES} bytes.`;
    reasons.push(reason);
    checks.push(
      check({
        id: "first-static",
        ruleId: "performance.first-static-view",
        status: "fail",
        level: "hard",
        required: true,
        measurement: { bytes: metrics.firstStaticViewBytes, budget: FIRST_STATIC_VIEW_BUDGET_BYTES },
        reason,
      }),
    );
  } else {
    checks.push(
      check({
        id: "first-static",
        ruleId: "performance.first-static-view",
        status: "pass",
        level: "hard",
        required: true,
        measurement: { bytes: metrics.firstStaticViewBytes },
        reason: `First static view is ${metrics.firstStaticViewBytes} bytes.`,
      }),
    );
  }
  if (metrics.firstInteractiveSceneBytes > FIRST_INTERACTIVE_SCENE_BUDGET_BYTES) {
    const reason = `First interactive scene is ${metrics.firstInteractiveSceneBytes} bytes. The budget is ${FIRST_INTERACTIVE_SCENE_BUDGET_BYTES} bytes.`;
    reasons.push(reason);
    checks.push(
      check({
        id: "first-interactive",
        ruleId: "performance.first-interactive-scene",
        status: "fail",
        level: "hard",
        required: true,
        measurement: { bytes: metrics.firstInteractiveSceneBytes, budget: FIRST_INTERACTIVE_SCENE_BUDGET_BYTES },
        reason,
      }),
    );
  } else {
    checks.push(
      check({
        id: "first-interactive",
        ruleId: "performance.first-interactive-scene",
        status: "pass",
        level: "hard",
        required: true,
        measurement: { bytes: metrics.firstInteractiveSceneBytes },
        reason: `First interactive scene is ${metrics.firstInteractiveSceneBytes} bytes.`,
      }),
    );
  }
  if (metrics.endMediaBeforeInteraction) {
    const reason = "End-of-page media was requested before the first interaction.";
    reasons.push(reason);
    checks.push(
      check({
        id: "end-media",
        ruleId: "performance.end-media-early",
        status: "fail",
        level: "hard",
        required: true,
        selector: "[data-end-scene], video",
        reason,
      }),
    );
  } else {
    checks.push(
      check({
        id: "end-media",
        ruleId: "performance.end-media-early",
        status: "pass",
        level: "hard",
        required: true,
        reason: "End-of-page media waited until it was needed.",
      }),
    );
  }
  if (metrics.firstUsefulPaintMs > FIRST_USEFUL_PAINT_WARN_MS) {
    warnings.push(`First useful paint is ${metrics.firstUsefulPaintMs} ms.`);
  }
  if (metrics.firstControllableFrameMs > FIRST_CONTROLLABLE_FRAME_WARN_MS) {
    warnings.push(`First controllable frame is ${metrics.firstControllableFrameMs} ms.`);
  }
  if (metrics.droppedFrames > DROPPED_FRAMES_WARN) {
    warnings.push(`Scripted scroll dropped ${metrics.droppedFrames} frames.`);
  }
  if (metrics.peakJsHeapBytes > PEAK_JS_HEAP_WARN_BYTES) {
    warnings.push(`Peak JS heap is ${metrics.peakJsHeapBytes} bytes.`);
  }
  if (extra.lateLazy) warnings.push("A later-scene asset is not lazy loaded.");
  if (!extra.dprCap) warnings.push("The canvas renderer has no DPR cap.");
  for (const line of warnings) {
    checks.push(
      check({
        id: `warn-${checks.length}`,
        ruleId: "performance.timing",
        status: "fail",
        level: "warn",
        required: false,
        reason: line,
      }),
    );
  }
  checks.push(
    check({
      id: "metrics",
      ruleId: "performance.metrics",
      status: "pass",
      level: "warn",
      required: false,
      measurement: {
        firstStaticViewBytes: metrics.firstStaticViewBytes,
        firstInteractiveSceneBytes: metrics.firstInteractiveSceneBytes,
        firstUsefulPaintMs: metrics.firstUsefulPaintMs,
        firstControllableFrameMs: metrics.firstControllableFrameMs,
        droppedFrames: metrics.droppedFrames,
        peakJsHeapBytes: metrics.peakJsHeapBytes,
      },
      reason: "Cold throttled metrics were recorded.",
    }),
  );
  return {
    checks,
    metrics,
    status: reasons.length > 0 ? "BLOCKER" : "PASS",
    reasons,
    warnings,
  };
}
