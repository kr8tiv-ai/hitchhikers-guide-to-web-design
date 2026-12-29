/**
 * Spec 036b Part 3. Motion review in both scroll directions.
 * Missing ffmpeg or a failed recording is a reasoned skip, never a pass.
 */

import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { type Browser, type Page } from "playwright";
import { OPACITY_KEEP_MS } from "@hitchhiker/engine";
import {
  borrowCompareBrowser,
  extractFrames,
  ffmpegOnPath,
  releaseCompareBrowser,
} from "./comp-compare.ts";
import {
  DEAD_SCROLL_HARD_VIEWPORTS,
  DEAD_SCROLL_PIXEL_TOLERANCE,
  MOTION_REVIEW_VIEWPORTS,
  MOTION_SETTLE_MS,
  REVERSIBILITY_PIXEL_TOLERANCE,
  TRANSITION_SAMPLE_PAD,
} from "./scene-review-thresholds.ts";
import { decodePng, encodePng, meanAbsDiff, pixelRgb, type RgbImage } from "./png-pixels.ts";

export interface MotionJudgement {
  status: "pass" | "fail" | "warn" | "skipped" | "not-applicable";
  blocking: boolean;
  reason: string;
  delta: number;
  deadViewports: number;
}

export interface FadeSample {
  progress: number;
  opacity: number;
  onScreen: boolean;
  occluded: boolean;
}

export interface DeadScrollFrame {
  progress: number;
  file: string;
  scrollY: number;
}

export interface RouteMotionRequest {
  url: string;
  route: string;
  revision: string;
  outDir: string;
  ffmpeg?: () => Promise<boolean>;
  transitions?: readonly { start: number; end: number; kind: string }[];
  sceneMoves?: boolean;
  allowedPinViewports?: number;
}

export interface RouteMotionResult {
  status: "pass" | "fail" | "warn" | "skipped";
  blocking: boolean;
  reason: string;
  reversibility?: MotionJudgement;
  fades?: MotionJudgement;
  deadScroll?: MotionJudgement;
  forward?: string;
  reverse?: string;
  sheet?: string;
  samples?: string[];
}

const relay = new Function(
  "packed",
  "return new Function('input', packed.source)(packed.input);",
) as (packed: { source: string; input: unknown }) => Promise<unknown>;

const SETTLE_SOURCE = `return new Promise((resolve) => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
});`;

const SCROLL_PROGRESS_SOURCE = `const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
const y = Math.round(max * input);
window.scrollTo(0, y);
return window.scrollY;`;

const MAX_SCROLL_SOURCE = `return Math.max(0, document.documentElement.scrollHeight - window.innerHeight);`;

const SCROLL_Y_SOURCE = `window.scrollTo(0, input);`;

const FADE_SOURCE = `const nodes = Array.from(document.querySelectorAll("[data-subject], [data-section], canvas, video, main h1"));
const viewH = window.innerHeight;
const viewW = window.innerWidth;
return nodes.slice(0, 12).map((node) => {
  const style = getComputedStyle(node);
  const rect = node.getBoundingClientRect();
  const opacity = Number(style.opacity);
  const onScreen = rect.bottom > 0 && rect.top < viewH && rect.right > 0 && rect.left < viewW && style.visibility !== "hidden" && style.display !== "none";
  return { opacity: Number.isFinite(opacity) ? opacity : 1, onScreen, occluded: false };
});`;

export function transitionSamplePoints(start: number, end: number): number[] {
  const mid = (start + end) / 2;
  const raw = [start - TRANSITION_SAMPLE_PAD, start, mid, end, end + TRANSITION_SAMPLE_PAD];
  const clamped = raw.map((value) => Math.min(1, Math.max(0, value)));
  const unique: number[] = [];
  for (const value of clamped) {
    if (!unique.some((item) => Math.abs(item - value) < 1e-9)) unique.push(value);
  }
  return unique;
}

function loadPng(file: string) {
  return decodePng(readFileSync(file));
}

export function judgeReversibility(
  pairs: readonly { progress: number; forward: string; reverse: string }[],
): MotionJudgement {
  let worst = 0;
  for (const pair of pairs) {
    const delta = meanAbsDiff(loadPng(pair.forward), loadPng(pair.reverse));
    if (delta > worst) worst = delta;
  }
  if (worst > REVERSIBILITY_PIXEL_TOLERANCE) {
    return {
      status: "fail",
      blocking: true,
      reason: "Forward and reverse poses differ at the same scroll progress.",
      delta: worst,
      deadViewports: 0,
    };
  }
  return { status: "pass", blocking: false, reason: "", delta: worst, deadViewports: 0 };
}

function motivated(kind: string): boolean {
  const folded = kind.toLowerCase();
  return folded.includes("camera") || folded.includes("occlusion") || folded.includes("handover");
}

export function judgeFades(req: {
  mainSubject: boolean;
  samples: readonly FadeSample[];
  transitionKind: string;
  durationMs: number;
}): MotionJudgement {
  let droppedOnScreen = false;
  let fadedOutOnScreen = false;
  for (let index = 1; index < req.samples.length; index += 1) {
    const previous = req.samples[index - 1];
    const current = req.samples[index];
    if (previous === undefined || current === undefined) continue;
    if (current.opacity < previous.opacity - 0.05 && current.onScreen && !current.occluded) {
      droppedOnScreen = true;
    }
    if (current.opacity <= 0.05 && current.onScreen && !current.occluded) fadedOutOnScreen = true;
  }
  const allowed = req.durationMs <= OPACITY_KEEP_MS;
  if ((droppedOnScreen || fadedOutOnScreen) && !allowed) {
    const cameraOrCover = motivated(req.transitionKind) && req.samples.every((sample) => sample.opacity > 0.05 || !sample.onScreen || sample.occluded);
    if (!cameraOrCover) {
      return {
        status: req.mainSubject ? "fail" : "warn",
        blocking: req.mainSubject,
        reason: "The subject fades while it is still on screen.",
        delta: 0,
        deadViewports: 0,
      };
    }
  }
  return { status: "pass", blocking: false, reason: "", delta: 0, deadViewports: 0 };
}

export function judgeDeadScroll(req: {
  frames: readonly DeadScrollFrame[];
  viewportHeight: number;
  sceneMoves: boolean;
  allowedPinViewports: number;
}): MotionJudgement {
  let deadPx = 0;
  let runPx = 0;
  for (let index = 1; index < req.frames.length; index += 1) {
    const previous = req.frames[index - 1];
    const current = req.frames[index];
    if (previous === undefined || current === undefined) continue;
    const advanced = Math.abs(current.scrollY - previous.scrollY);
    if (advanced < 1) continue;
    const delta = meanAbsDiff(loadPng(previous.file), loadPng(current.file));
    if (delta <= DEAD_SCROLL_PIXEL_TOLERANCE) {
      runPx += advanced;
      if (runPx > deadPx) deadPx = runPx;
    } else {
      runPx = 0;
    }
  }
  const deadViewports = req.viewportHeight <= 0 ? 0 : deadPx / req.viewportHeight;
  const overPin = deadViewports > req.allowedPinViewports && req.sceneMoves;
  if (!overPin && deadViewports <= 0) {
    return { status: "pass", blocking: false, reason: "", delta: 0, deadViewports };
  }
  if (req.sceneMoves && deadViewports > DEAD_SCROLL_HARD_VIEWPORTS) {
    return {
      status: "fail",
      blocking: true,
      reason: "A pinned stretch longer than two viewports shows no visible change.",
      delta: 0,
      deadViewports,
    };
  }
  if (overPin) {
    return {
      status: "warn",
      blocking: false,
      reason: "Scroll advanced with no visible change.",
      delta: 0,
      deadViewports,
    };
  }
  return { status: "pass", blocking: false, reason: "", delta: 0, deadViewports };
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(relay, { source: SETTLE_SOURCE, input: null });
  await page.waitForTimeout(MOTION_SETTLE_MS);
}

async function scrollProgress(page: Page, progress: number): Promise<number> {
  const y = await page.evaluate(relay, { source: SCROLL_PROGRESS_SOURCE, input: progress });
  return typeof y === "number" ? y : 0;
}

function stitchSheet(leftFile: string, rightFile: string): Buffer {
  const left = decodePng(readFileSync(leftFile));
  const right = decodePng(readFileSync(rightFile));
  const height = Math.max(left.height, right.height);
  const width = left.width + right.width;
  const pixels = Buffer.alloc(width * height * 3);
  const paint = (image: RgbImage, offsetX: number): void => {
    for (let y = 0; y < image.height; y += 1) {
      for (let x = 0; x < image.width; x += 1) {
        const [r, g, b] = pixelRgb(image, x, y);
        const dest = (y * width + offsetX + x) * 3;
        pixels[dest] = r;
        pixels[dest + 1] = g;
        pixels[dest + 2] = b;
      }
    }
  };
  paint(left, 0);
  paint(right, left.width);
  return encodePng({ width, height, channels: 3, pixels });
}

export async function recordScrollPass(req: {
  url: string;
  direction: "forward" | "reverse";
  viewport: { width: number; height: number };
  outDir: string;
  timeoutMs: number;
  browser?: Browser;
}): Promise<{ video: string }> {
  await mkdir(req.outDir, { recursive: true });
  const held = req.browser === undefined ? await borrowCompareBrowser() : { browser: req.browser, owned: false };
  try {
    const context = await held.browser.newContext({
      viewport: req.viewport,
      deviceScaleFactor: 1,
      recordVideo: { dir: req.outDir, size: req.viewport },
    });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(req.timeoutMs);
      const response = await page.goto(req.url, { waitUntil: "load", timeout: req.timeoutMs });
      if (response === null || !response.ok()) throw new Error("The motion page did not load.");
      if (req.direction === "reverse") await scrollProgress(page, 1);
      await settle(page);
      const steps = 12;
      for (let index = 0; index <= steps; index += 1) {
        const t = index / steps;
        const progress = req.direction === "forward" ? t : 1 - t;
        await scrollProgress(page, progress);
        await settle(page);
      }
      const video = page.video();
      await page.close();
      const recorded = video === null ? "" : await video.path();
      await context.close();
      if (recorded === "") throw new Error("The motion recording is missing.");
      const stable = path.join(req.outDir, `${req.direction}.webm`);
      if (path.resolve(recorded) !== path.resolve(stable)) await copyFile(recorded, stable);
      return { video: stable };
    } finally {
      await context.close().catch(() => undefined);
    }
  } finally {
    await releaseCompareBrowser(held.browser, held.owned);
  }
}

async function captureSettled(
  page: Page,
  progress: number,
  file: string,
): Promise<void> {
  await scrollProgress(page, progress);
  await settle(page);
  await page.screenshot({ path: file, fullPage: false });
}

export async function reviewRouteMotion(req: RouteMotionRequest): Promise<RouteMotionResult> {
  const ffmpeg = req.ffmpeg ?? ffmpegOnPath;
  if (!(await ffmpeg())) {
    return {
      status: "skipped",
      blocking: true,
      reason: "ffmpeg is missing. Motion review cannot record or sample frames.",
    };
  }
  await mkdir(req.outDir, { recursive: true });
  const transitions = req.transitions ?? [{ start: 0.25, end: 0.75, kind: "camera move" }];
  const points = [
    ...new Set(transitions.flatMap((item) => transitionSamplePoints(item.start, item.end))),
  ].sort((a, b) => a - b);
  const transitionKind = transitions[0]?.kind ?? "camera move";
  const sceneMoves = req.sceneMoves ?? true;
  const allowedPinViewports = req.allowedPinViewports ?? 1;
  const held = await borrowCompareBrowser();
  try {
    let forwardVideo = "";
    let reverseVideo = "";
    let sheet = "";
    const samples: string[] = [];
    let reversibility: MotionJudgement | undefined;
    let fades: MotionJudgement | undefined;
    let deadScroll: MotionJudgement | undefined;
    for (const viewport of MOTION_REVIEW_VIEWPORTS) {
      const label = viewport.label;
      const forward = await recordScrollPass({
        url: req.url,
        direction: "forward",
        viewport: { width: viewport.width, height: viewport.height },
        outDir: path.join(req.outDir, `forward-${label}`),
        timeoutMs: 20_000,
        browser: held.browser,
      });
      const reverse = await recordScrollPass({
        url: req.url,
        direction: "reverse",
        viewport: { width: viewport.width, height: viewport.height },
        outDir: path.join(req.outDir, `reverse-${label}`),
        timeoutMs: 20_000,
        browser: held.browser,
      });
      if (forwardVideo === "") forwardVideo = forward.video;
      if (reverseVideo === "") reverseVideo = reverse.video;
      const context = await held.browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      const response = await page.goto(req.url, { waitUntil: "load", timeout: 20_000 });
      if (response === null || !response.ok()) {
        await context.close();
        return { status: "fail", blocking: true, reason: "A sampled transition frame cannot be captured." };
      }
      const sampleDir = path.join(req.outDir, "samples", label);
      await mkdir(sampleDir, { recursive: true });
      const pairs: { progress: number; forward: string; reverse: string }[] = [];
      const fadeSamples: FadeSample[] = [];
      for (const progress of points) {
        const forwardShot = path.join(sampleDir, `fwd-${progress.toFixed(2)}.png`);
        await captureSettled(page, progress, forwardShot);
        if (!existsSync(forwardShot)) {
          await context.close();
          return { status: "fail", blocking: true, reason: "A sampled transition frame cannot be captured." };
        }
        samples.push(forwardShot);
        pairs.push({ progress, forward: forwardShot, reverse: forwardShot });
        const fadeRaw = await page.evaluate(relay, { source: FADE_SOURCE, input: progress });
        const fadeNodes = Array.isArray(fadeRaw) ? fadeRaw : [];
        const main = fadeNodes[0] as { opacity?: number; onScreen?: boolean; occluded?: boolean } | undefined;
        fadeSamples.push({
          progress,
          opacity: typeof main?.opacity === "number" ? main.opacity : 1,
          onScreen: main?.onScreen !== false,
          occluded: main?.occluded === true,
        });
      }
      await page.goto(req.url, { waitUntil: "load", timeout: 20_000 });
      await scrollProgress(page, 1);
      await settle(page);
      for (let index = points.length - 1; index >= 0; index -= 1) {
        const progress = points[index] ?? 0;
        const reverseShot = path.join(sampleDir, `rev-${progress.toFixed(2)}.png`);
        await captureSettled(page, progress, reverseShot);
        if (!existsSync(reverseShot)) {
          await context.close();
          return { status: "fail", blocking: true, reason: "A sampled transition frame cannot be captured." };
        }
        const pair = pairs.find((item) => Math.abs(item.progress - progress) < 1e-9);
        if (pair !== undefined) pair.reverse = reverseShot;
      }
      const viewReversibility = judgeReversibility(pairs);
      if (reversibility === undefined || viewReversibility.delta > reversibility.delta) {
        reversibility = viewReversibility;
      }
      const viewFades = judgeFades({
        mainSubject: true,
        samples: fadeSamples,
        transitionKind,
        durationMs: 800,
      });
      if (fades === undefined || viewFades.status === "fail") fades = viewFades;
      const deadFrames: DeadScrollFrame[] = [];
      await page.goto(req.url, { waitUntil: "load", timeout: 20_000 });
      const height = viewport.height;
      const maxScrollRaw = await page.evaluate(relay, { source: MAX_SCROLL_SOURCE, input: null });
      const maxScroll = typeof maxScrollRaw === "number" ? maxScrollRaw : 0;
      const steps = Math.max(1, Math.ceil(maxScroll / height));
      for (let index = 0; index <= steps; index += 1) {
        const y = Math.min(maxScroll, index * height);
        const progress = maxScroll === 0 ? 0 : y / maxScroll;
        const file = path.join(sampleDir, `dead-${index}.png`);
        await page.evaluate(relay, { source: SCROLL_Y_SOURCE, input: y });
        await settle(page);
        await page.screenshot({ path: file, fullPage: false });
        deadFrames.push({ progress, file, scrollY: y });
      }
      const viewDead = judgeDeadScroll({
        frames: deadFrames,
        viewportHeight: height,
        sceneMoves,
        allowedPinViewports,
      });
      if (deadScroll === undefined || viewDead.deadViewports > deadScroll.deadViewports) deadScroll = viewDead;
      const firstForward = pairs[0]?.forward;
      const firstReverse = pairs[0]?.reverse;
      if (firstForward !== undefined && firstReverse !== undefined && existsSync(firstForward) && existsSync(firstReverse)) {
        const sheetFile = path.join(req.outDir, `forward-reverse-${label}.png`);
        await writeFile(sheetFile, stitchSheet(firstForward, firstReverse));
        if (sheet === "") sheet = sheetFile;
      }
      await context.close();
      if (existsSync(forward.video) && (await ffmpeg())) {
        try {
          await extractFrames(forward.video, path.join(req.outDir, `forward-frames-${label}`), 4);
        } catch {
          // Frame sheets are extra evidence. Settled screenshots still judge the pass.
        }
      }
    }
    const failed =
      reversibility?.status === "fail" || deadScroll?.status === "fail" || fades?.status === "fail";
    const warned = deadScroll?.status === "warn" || fades?.status === "warn";
    return {
      status: failed ? "fail" : warned ? "warn" : "pass",
      blocking: failed,
      reason: failed
        ? reversibility?.reason || deadScroll?.reason || fades?.reason || ""
        : warned
          ? deadScroll?.reason || fades?.reason || ""
          : "",
      ...(reversibility === undefined ? {} : { reversibility }),
      ...(fades === undefined ? {} : { fades }),
      ...(deadScroll === undefined ? {} : { deadScroll }),
      forward: forwardVideo,
      reverse: reverseVideo,
      sheet,
      samples,
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "The motion recording failed.";
    if (/cannot be captured|did not load/i.test(message)) {
      return { status: "fail", blocking: true, reason: "A sampled transition frame cannot be captured." };
    }
    return { status: "skipped", blocking: true, reason: message };
  } finally {
    await releaseCompareBrowser(held.browser, held.owned);
  }
}
