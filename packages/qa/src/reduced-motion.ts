/**
 * Reduced motion on every device project, including WebKit (audit 11).
 * The preference is the switch. A phone width keeps the picture and does
 * not select the tier-0 still. Opacity at or under the shared heuristic
 * may stay. Lenis is optional.
 */

import type { Browser, Page } from "playwright";
import type { DeviceProject } from "./device-matrix.ts";
import { blockExternal, serveHtml } from "./design-gate-browser.ts";
import { withChromium } from "./playwright-opener.ts";
import {
  OPACITY_KEEP_MS,
  OPACITY_KEEP_NOTE,
  PHONE_FRAME_MAX_MS,
  PHONE_LONG_TASK_MAX_MS,
  briefHasPhoneBudget,
  classifyMotion,
  posesMatch,
  stillIsArtDirected,
  type TierZeroStill,
} from "@hitchhiker/engine";

export {
  OPACITY_KEEP_MS,
  OPACITY_KEEP_NOTE,
  PHONE_FRAME_MAX_MS,
  PHONE_LONG_TASK_MAX_MS,
  classifyMotion,
  posesMatch,
  stillIsArtDirected,
};
export type { TierZeroStill };

export interface MotionSection {
  id: string;
  text: string;
  image: string;
}

export interface LenisMotion {
  respectReducedMotion: boolean;
  smoothingActive: boolean;
}

export interface ReducedSample {
  projectId: string;
  viewportWidth: number;
  prefersReducedMotion: boolean;
  sections: readonly MotionSection[];
  lenis: LenisMotion | null;
  parallax: boolean;
  scrub: boolean;
  cameraMoving: boolean;
  autoplay: boolean;
  canvasLoopStarted: boolean;
  opacityDurationMs: number | null;
  pinned: boolean;
  revealedOnlyByScroll: boolean;
  has3d: boolean;
  scene: TierZeroStill | null;
  still: TierZeroStill | null;
  treatedWidthAsReducedMotion: boolean;
  widthSelectedStill: boolean;
}

export interface ReducedReport {
  projectId: string;
  browser: DeviceProject["browser"];
  ok: boolean;
  problems: readonly string[];
  reduced: boolean;
}

export interface ReducedRun {
  ok: boolean;
  problems: readonly string[];
  reports: readonly ReducedReport[];
}

export function runReducedMotion(
  projects: readonly DeviceProject[],
  sampleFor: (project: DeviceProject) => ReducedSample,
): ReducedRun {
  const reports = projects.map((project) => evaluateReducedMotion(project, sampleFor(project)));
  const problems = reports.flatMap((report) => [...report.problems]);
  if (!projects.some((project) => project.browser === "webkit")) {
    problems.push(
      "WebKit is missing. iOS Safari is the P0 phone, so reduced motion runs on a WebKit project.",
    );
  }
  return { ok: problems.length === 0, problems, reports };
}

export function evaluateReducedMotion(project: DeviceProject, sample: ReducedSample): ReducedReport {
  const problems: string[] = [];
  const policy = classifyMotion({
    prefersReducedMotion: sample.prefersReducedMotion,
    viewportWidth: sample.viewportWidth,
  });
  if (sample.projectId !== project.id) {
    problems.push(`Sample project ${sample.projectId} does not match ${project.id}.`);
  }
  if (sample.viewportWidth !== project.context.viewport.width) {
    problems.push(
      `Sample width ${sample.viewportWidth} does not match the ${project.id} viewport ${project.context.viewport.width}.`,
    );
  }
  if (sample.treatedWidthAsReducedMotion || policy.reduced !== sample.prefersReducedMotion) {
    problems.push(
      `The width ${sample.viewportWidth} was classified as reduced motion. prefers-reduced-motion is the only switch.`,
    );
  }
  if (sample.widthSelectedStill || policy.widthSelectsStill) {
    problems.push(`The width ${sample.viewportWidth} selected the still. A phone width keeps the picture.`);
  }
  if (policy.reduced) checkReduced(sample, problems);
  return {
    projectId: project.id,
    browser: project.browser,
    ok: problems.length === 0,
    problems,
    reduced: policy.reduced,
  };
}

function checkReduced(sample: ReducedSample, problems: string[]): void {
  if (sample.sections.length === 0) problems.push("No section text was measured under reduced motion.");
  for (const section of sample.sections) {
    if (section.text.trim() === "") problems.push(`Section ${section.id} is missing its text.`);
    if (section.image.trim() === "") problems.push(`Section ${section.id} is missing its image.`);
  }
  if (sample.pinned) problems.push("A pinned section stays pinned under reduced motion.");
  if (sample.revealedOnlyByScroll) problems.push("Content appears only after scroll under reduced motion.");
  if (sample.lenis !== null) {
    if (!sample.lenis.respectReducedMotion) {
      problems.push("Lenis respectReducedMotion is false. Smoothing has to stay off.");
    }
    if (sample.lenis.smoothingActive) problems.push("Lenis smoothing is on under reduced motion.");
  }
  if (sample.parallax) problems.push("The parallax effect is still running under reduced motion.");
  if (sample.scrub) problems.push("Scroll scrub is still running under reduced motion.");
  if (sample.cameraMoving) problems.push("The camera is still moving under reduced motion.");
  if (sample.autoplay) problems.push("Video autoplay is on under reduced motion.");
  if (sample.canvasLoopStarted) problems.push("The canvas loop started under reduced motion.");
  if (sample.opacityDurationMs !== null && sample.opacityDurationMs > OPACITY_KEEP_MS) {
    problems.push(
      `Opacity runs for ${sample.opacityDurationMs} ms. Opacity over ${OPACITY_KEEP_MS} ms fails. ${OPACITY_KEEP_NOTE}`,
    );
  }
  if (!sample.has3d) return;
  if (sample.scene === null || sample.still === null) {
    problems.push("The 3D scene has no tier-0 still.");
    return;
  }
  if (!stillIsArtDirected(sample.still)) problems.push("The tier-0 still is not art-directed.");
  if (!posesMatch(sample.scene, sample.still)) {
    problems.push("The tier-0 still does not match the scene camera, grade, and lighting.");
  }
}

export type PhoneSceneGate = "motion" | "3d";

/**
 * Injected WebGL facts. The runner measures the page. This does not open
 * a browser. The long-task and frame numbers come from the phone budget.
 */
export interface PhoneSceneSample {
  /** The page has a moving three-dimensional scene. */
  webgl: boolean;
  /** A still or poster is in the page for when the scene cannot run. */
  posterPresent: boolean;
  /** The words stay on the page when the scene is turned off. */
  rendersWhen3dOff: boolean;
  /** Longest pause on the phone, in milliseconds. */
  longestLongTaskMs: number;
  /** Slowest frame on the phone, in milliseconds. */
  slowestFrameMs: number;
  /** Site brief. A scene needs the phone performance budget block. */
  brief: string;
}

export interface PhoneSceneProblem {
  gate: PhoneSceneGate;
  status: "FIX" | "BLOCKER";
  reason: string;
}

export interface PhoneSceneJudgement {
  status: "PASS" | "FIX" | "BLOCKER";
  problems: readonly PhoneSceneProblem[];
}

/**
 * WebGL fallback, the phone long-task and frame budget, and the path with
 * the scene turned off. A turned-off scene must still show the page.
 */
export function judgePhoneScene(sample: PhoneSceneSample): PhoneSceneJudgement {
  const problems: PhoneSceneProblem[] = [];
  if (typeof sample.webgl !== "boolean") throw new Error("webgl must be true or false.");
  if (typeof sample.posterPresent !== "boolean") throw new Error("posterPresent must be true or false.");
  if (typeof sample.rendersWhen3dOff !== "boolean") {
    throw new Error("rendersWhen3dOff must be true or false.");
  }
  if (typeof sample.brief !== "string") throw new Error("The phone plan must be text.");
  readDuration(sample.longestLongTaskMs, "longestLongTaskMs");
  readDuration(sample.slowestFrameMs, "slowestFrameMs");

  if (!sample.rendersWhen3dOff) {
    problems.push({
      gate: "3d",
      status: "BLOCKER",
      reason: "The page is blank when the three-dimensional scene is turned off.",
    });
  }
  if (sample.webgl) {
    if (!sample.posterPresent) {
      problems.push({
        gate: "3d",
        status: "BLOCKER",
        reason: "The scene has no still picture for when it cannot run.",
      });
    }
    if (!briefHasPhoneBudget(sample.brief)) {
      problems.push({
        gate: "3d",
        status: "BLOCKER",
        reason: "The phone plan for this scene is missing.",
      });
    }
    if (sample.longestLongTaskMs > PHONE_LONG_TASK_MAX_MS) {
      problems.push({
        gate: "motion",
        status: "FIX",
        reason: "The phone pauses too long while the page works.",
      });
    }
    if (sample.slowestFrameMs > PHONE_FRAME_MAX_MS) {
      problems.push({
        gate: "motion",
        status: "FIX",
        reason: "The moving picture is too slow on a phone.",
      });
    }
  }
  const status = problems.some((item) => item.status === "BLOCKER")
    ? "BLOCKER"
    : problems.length > 0
      ? "FIX"
      : "PASS";
  return { status, problems };
}

function readDuration(value: number, field: string): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`${field} must be a number of milliseconds, zero or more.`);
  }
}

export interface ReducedMotionClip {
  selector: string;
  paused: boolean;
  muted: boolean;
  autoplay: boolean;
}

export interface ReducedMotionAnimation {
  selector: string;
  playState: string;
  iterationCount: string;
  scrollLinked: boolean;
}

export interface ReducedMotionSection {
  selector: string;
  visible: boolean;
  text: string;
}

export interface ReducedMotionHandoverSample {
  prefersReducedMotion: boolean;
  animations: readonly ReducedMotionAnimation[];
  clips: readonly ReducedMotionClip[];
  sections: readonly ReducedMotionSection[];
  pointerFollow?: boolean;
  idleDrift?: boolean;
  loopingAmbient?: boolean;
  pinnedScene?: boolean;
  documentOrder?: boolean;
}

export interface ReducedMotionHandoverReport {
  ok: boolean;
  problems: readonly string[];
}

export function evaluateReducedMotionHandover(sample: ReducedMotionHandoverSample): ReducedMotionHandoverReport {
  const problems: string[] = [];
  if (!sample.prefersReducedMotion) {
    problems.push("The sample is not under prefers-reduced-motion: reduce.");
  }
  for (const animation of sample.animations) {
    const states = splitCssList(animation.playState);
    const iterations = splitCssList(animation.iterationCount);
    const count = Math.max(states.length, iterations.length, 1);
    for (let index = 0; index < count; index += 1) {
      const playState = cssListValue(states, index);
      const iterationCount = cssListValue(iterations, index);
      const infinite = iterationCount === "infinite" || Number(iterationCount) > 1;
      const running = playState === "running";
      if (running && (infinite || animation.scrollLinked)) {
        problems.push(
          `${animation.selector} keeps a ${animation.scrollLinked ? "scroll-linked" : "continuous"} animation under prefers-reduced-motion: reduce.`,
        );
        break;
      }
    }
  }
  for (const clip of sample.clips) {
    if (!clip.paused || clip.autoplay) {
      problems.push(`${clip.selector} is still playing under prefers-reduced-motion: reduce.`);
    }
    if (!clip.muted) {
      problems.push(`${clip.selector} is unmuted under prefers-reduced-motion: reduce.`);
    }
  }
  if (sample.sections.length === 0) {
    problems.push("No section content was measured under prefers-reduced-motion: reduce.");
  }
  for (const section of sample.sections) {
    if (!section.visible) {
      problems.push(`${section.selector} is hidden under prefers-reduced-motion: reduce.`);
    }
    if (section.text.trim() === "") {
      problems.push(`${section.selector} has no readable text under prefers-reduced-motion: reduce.`);
    }
  }
  if (sample.pointerFollow === true) {
    problems.push("Pointer-follow is still running under prefers-reduced-motion: reduce.");
  }
  if (sample.idleDrift === true) {
    problems.push("Idle drift is still running under prefers-reduced-motion: reduce.");
  }
  if (sample.loopingAmbient === true) {
    problems.push("Looping ambient motion is still running under prefers-reduced-motion: reduce.");
  }
  if (sample.pinnedScene === true) {
    problems.push("A scene stays pinned under prefers-reduced-motion: reduce.");
  }
  if (sample.documentOrder === false) {
    problems.push("Content is not readable in document order under prefers-reduced-motion: reduce.");
  }
  return { ok: problems.length === 0, problems };
}

function splitCssList(value: string): string[] {
  return value.split(",").map((part) => part.trim()).filter((part) => part !== "");
}

function cssListValue(list: readonly string[], index: number): string {
  if (list.length === 0) return "";
  return list[index % list.length] ?? "";
}

export async function measureReducedMotionHandover(page: Page): Promise<ReducedMotionHandoverSample> {
  return page.evaluate(() => {
    const view = globalThis as unknown as ReducedView;
    const media = view.matchMedia("(prefers-reduced-motion: reduce)");
    const animations: ReducedMotionAnimation[] = [];
    const nodes = view.document.querySelectorAll("body *");
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i];
      if (el === undefined) continue;
      const style = view.getComputedStyle(el);
      const names = splitCssList(style.animationName);
      const states = splitCssList(style.animationPlayState);
      const iterations = splitCssList(style.animationIterationCount);
      const timelines = splitCssList(style.animationTimeline);
      const marked = el.getAttribute("data-scroll-linked") === "true";
      const count = Math.max(names.length, states.length, iterations.length, timelines.length, marked ? 1 : 0);
      for (let a = 0; a < count; a += 1) {
        const name = cssListValue(names, a);
        const playState = cssListValue(states, a);
        const iteration = cssListValue(iterations, a);
        const timeline = cssListValue(timelines, a);
        const scrollLinked = marked || timeline.includes("scroll") || timeline.includes("view");
        if ((name !== "none" && name !== "") || scrollLinked) {
          animations.push({
            selector: cssPath(el),
            playState,
            iterationCount: iteration,
            scrollLinked,
          });
        }
      }
    }
    const clips: ReducedMotionClip[] = [];
    const videos = view.document.querySelectorAll("video");
    for (let i = 0; i < videos.length; i += 1) {
      const el = videos[i];
      if (el === undefined) continue;
      clips.push({
        selector: cssPath(el),
        paused: el.paused,
        muted: el.muted,
        autoplay: el.autoplay || el.hasAttribute("autoplay"),
      });
    }
    const sections: ReducedMotionSection[] = [];
    const sectionNodes = view.document.querySelectorAll("section, main, [data-section]");
    for (let i = 0; i < sectionNodes.length; i += 1) {
      const el = sectionNodes[i];
      if (el === undefined) continue;
      const style = view.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const visible =
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity) > 0 &&
        rect.height > 0;
      sections.push({
        selector: cssPath(el),
        visible,
        text: el.innerText.replace(/\s+/g, " ").trim(),
      });
    }
    const pointerFollow = view.document.querySelector("[data-pointer-follow]") !== null;
    const idleDrift = view.document.querySelector("[data-idle-drift]") !== null;
    const loopingAmbient = view.document.querySelector("[data-ambient-loop], .ambient-loop") !== null;
    let pinnedScene = false;
    const sceneNodes = view.document.querySelectorAll("[data-scene], .scene, canvas");
    for (let i = 0; i < sceneNodes.length; i += 1) {
      const el = sceneNodes[i];
      if (el === undefined) continue;
      const style = view.getComputedStyle(el);
      if (style.position === "fixed" || style.position === "sticky") pinnedScene = true;
    }
    return {
      prefersReducedMotion: media.matches,
      animations,
      clips,
      sections,
      pointerFollow,
      idleDrift,
      loopingAmbient,
      pinnedScene,
      documentOrder: true,
    };

    function cssPath(el: ReducedEl): string {
      if (el.id) return `#${el.id}`;
      const cls = classToken(el);
      if (cls !== "") return `${el.tagName.toLowerCase()}.${cls}`;
      return el.tagName.toLowerCase();
    }

    function classToken(el: ReducedEl): string {
      const attr = el.getAttribute("class");
      const raw = attr !== null && attr.trim() !== "" ? attr : typeof el.className === "string" ? el.className : "";
      return raw.trim().split(/\s+/).filter((part) => part !== "")[0] ?? "";
    }

    function splitCssList(value: string): string[] {
      return value.split(",").map((part) => part.trim()).filter((part) => part !== "");
    }

    function cssListValue(list: readonly string[], index: number): string {
      if (list.length === 0) return "";
      return list[index % list.length] ?? "";
    }
  });
}

export async function inspectReducedMotionHtml(
  html: string,
  options: { assets?: Readonly<Record<string, Buffer | string>>; browser?: Browser } = {},
): Promise<ReducedMotionHandoverReport> {
  const assets = options.assets ?? {};
  const site = Object.keys(assets).length === 0 ? null : await serveHtml(html, assets);
  const run = async (browser: Browser): Promise<ReducedMotionHandoverReport> => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    try {
      if (site === null) {
        await page.setContent(html, { waitUntil: "load" });
      } else {
        await blockExternal(page);
        await page.goto(site.url, { waitUntil: "load" });
      }
      return evaluateReducedMotionHandover(await measureReducedMotionHandover(page));
    } finally {
      await context.close();
    }
  };
  try {
    if (options.browser !== undefined) return await run(options.browser);
    return await withChromium(run);
  } finally {
    if (site !== null) await site.close();
  }
}

interface ReducedEl {
  id: string;
  className: string | { baseVal?: string };
  tagName: string;
  innerText: string;
  paused: boolean;
  muted: boolean;
  autoplay: boolean;
  getAttribute: (name: string) => string | null;
  hasAttribute: (name: string) => boolean;
  getBoundingClientRect: () => { height: number };
}

interface ReducedView {
  matchMedia: (query: string) => { matches: boolean };
  document: {
    querySelectorAll: (selector: string) => { length: number; [index: number]: ReducedEl | undefined };
    querySelector: (selector: string) => ReducedEl | null;
  };
  getComputedStyle: (el: ReducedEl) => {
    display: string;
    visibility: string;
    opacity: string;
    animationName: string;
    animationPlayState: string;
    animationIterationCount: string;
    animationTimeline: string;
    position: string;
  };
}
