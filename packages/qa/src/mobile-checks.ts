/**
 * Mobile polish on every device project, including WebKit (audit 8).
 * Outcomes only: overflow, hero viewport units, safe-area env(), tap size,
 * coarse-pointer CSS, video attributes, the disclosure menu, and body text.
 * A missing interactive-widget token is recorded and is not a failure.
 * saveData does not remove the video. Playback state and a fixed inset
 * pixel are not assertions.
 */

import {
  MOBILE_MIN_TAP_TARGET_PX,
  MOBILE_UNPIN_BELOW_PX,
  MOBILE_VIEWPORT_HEIGHT,
  MOBILE_VIEWPORT_WIDTH,
  defaultMobilePlan,
  type MobileChoreographyPlan,
} from "@hitchhiker/engine";
import type { Page } from "playwright";
import type { DeviceProject } from "./device-matrix.ts";
import { withChromium } from "./playwright-opener.ts";
import { TYPE_LINE_HEIGHT, TYPE_MEASURE_CH, TYPE_MIN_BODY_PX } from "./type-gate.ts";

export const TEXT_CHECK_WIDTHS = [375, 390, 430, 1440] as const;

/** Primary tap target. The juror floor uses the same 44px bar. */
export const PRIMARY_TARGET_MIN = 44;
const PRIMARY_MIN = PRIMARY_TARGET_MIN;
const INLINE_SPACED_MIN = 24;
const INSET_SIDES = ["top", "right", "bottom", "left"] as const;

export interface MenuScript {
  opened: boolean;
  closed: boolean;
  escapeClosed: boolean;
  focusTrapped: boolean;
  focusReturned: boolean;
  focusMovedIn: boolean;
  pageBehindHidden: boolean;
  ariaCurrent: boolean;
  skipLinkFirst: boolean;
  panelSafeArea: boolean;
  panelTargetMin: number;
}

export interface TargetBox {
  name: string;
  kind: "primary" | "inline";
  width: number;
  height: number;
  spaced: boolean;
}

export interface TextSample {
  width: number;
  bodyPx: number;
  lineHeight: number;
  measureCh: number;
}

export interface MobileDocument {
  html: string;
  css: string;
  fullBleedHero: boolean;
  scrollWidth: number;
  clientWidth: number;
  targets: readonly TargetBox[];
  pointer: "coarse" | "fine";
  emulatorMatchesPointer: boolean;
  menu: MenuScript;
  text: readonly TextSample[];
  autoplayBlocked: boolean;
  saveData: boolean;
}

export interface MobileReport {
  projectId: string;
  browser: DeviceProject["browser"];
  ok: boolean;
  problems: readonly string[];
  pointerEvidence: "media-feature" | "css-query";
  interactiveWidget: "present" | "absent";
}

export interface MobileRun {
  ok: boolean;
  problems: readonly string[];
  reports: readonly MobileReport[];
}

interface CssBlock {
  prelude: string;
  body: string;
  children: CssBlock[];
}

export function runMobileChecks(
  projects: readonly DeviceProject[],
  documentFor: (project: DeviceProject) => MobileDocument,
): MobileRun {
  const reports = projects.map((project) => evaluateMobile(project, documentFor(project)));
  const problems = reports.flatMap((report) => [...report.problems]);
  if (!projects.some((project) => project.browser === "webkit")) {
    problems.push(
      "WebKit is missing. iOS Safari is the P0 phone, so every mobile check runs in a WebKit project.",
    );
  }
  return { ok: problems.length === 0, problems, reports };
}

export function evaluateMobile(project: DeviceProject, doc: MobileDocument): MobileReport {
  const problems: string[] = [];
  const css = doc.css.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks = parseBlocks(css);
  checkOverflow(project, doc, problems);
  checkHero(doc, blocks, problems);
  checkSafeArea(doc, blocks, problems);
  checkTextSize(css, blocks, problems);
  checkTargets(doc.targets, problems);
  const pointerEvidence = checkPointer(project, doc, css, blocks, problems);
  checkVideo(doc, problems);
  checkMenu(doc, css, problems);
  checkText(doc.text, problems);
  const interactiveWidget = /interactive-widget\s*=\s*resizes-content/i.test(doc.html) ? "present" : "absent";
  return {
    projectId: project.id,
    browser: project.browser,
    ok: problems.length === 0,
    problems,
    pointerEvidence,
    interactiveWidget,
  };
}

function checkOverflow(project: DeviceProject, doc: MobileDocument, problems: string[]): void {
  if (doc.scrollWidth > doc.clientWidth + 1) {
    problems.push(
      `Horizontal overflow on ${project.id}: scrollWidth ${doc.scrollWidth} exceeds clientWidth ${doc.clientWidth}.`,
    );
  }
}

function checkHero(doc: MobileDocument, blocks: CssBlock[], problems: string[]): void {
  const hero = heroBodies(blocks).join(" ");
  if (hero.trim() === "") {
    problems.push("Hero is missing a height. Use a 100vh fallback before 100svh.");
    return;
  }
  const svhAt = hero.indexOf("100svh");
  const vhAt = bareVhIndex(hero);
  if (svhAt < 0) {
    problems.push("Hero is missing 100svh. Bare 100vh is only a fallback.");
  } else if (vhAt < 0 || vhAt > svhAt) {
    problems.push("Hero needs a 100vh fallback before 100svh.");
  }
  if (hero.includes("100dvh") && !doc.fullBleedHero) {
    problems.push("Hero uses 100dvh. That jump is only allowed on a full-bleed hero.");
  }
}

function checkSafeArea(doc: MobileDocument, blocks: CssBlock[], problems: string[]): void {
  const fixed = fixedBodies(blocks);
  if (fixed.length === 0) {
    problems.push("Fixed or sticky UI is missing, so safe-area insets were not applied.");
    return;
  }
  const union = fixed.join(" ");
  const missing = INSET_SIDES.filter((side) => !union.includes(`env(safe-area-inset-${side})`));
  if (missing.length > 0) {
    problems.push(
      `Fixed and sticky UI is missing env(safe-area-inset-${missing.join(", env(safe-area-inset-")}).`,
    );
  }
  if (!/viewport-fit\s*=\s*cover/i.test(doc.html)) {
    problems.push("The viewport meta is missing viewport-fit=cover.");
  }
}

function checkTextSize(css: string, blocks: CssBlock[], problems: string[]): void {
  if (!/text-size-adjust\s*:\s*100%/.test(css)) {
    problems.push("text-size-adjust is not 100%.");
  }
  if (rootUsesAntialiased(blocks)) {
    problems.push("The root sets -webkit-font-smoothing to antialiased.");
  }
}

function checkTargets(targets: readonly TargetBox[], problems: string[]): void {
  if (targets.length === 0) {
    problems.push("No tap targets were measured.");
    return;
  }
  for (const target of targets) {
    const min = target.kind === "inline" && target.spaced ? INLINE_SPACED_MIN : PRIMARY_MIN;
    if (target.width < min || target.height < min) {
      problems.push(`${target.name} is ${target.width} by ${target.height}. Minimum is ${min}.`);
    }
  }
}

function checkPointer(
  project: DeviceProject,
  doc: MobileDocument,
  css: string,
  blocks: CssBlock[],
  problems: string[],
): "media-feature" | "css-query" {
  const hasCoarse = /@media\b[^{]*pointer\s*:\s*coarse/i.test(css);
  const hasFine = /@media\b[^{]*(?:hover\s*:\s*hover|pointer\s*:\s*fine)/i.test(css);
  if (doc.pointer === "coarse" && (!hasCoarse || !hasFine)) {
    problems.push(
      `Pointer on ${project.id} needs a pointer: coarse query and a (hover: hover) or (pointer: fine) query. The emulator match is not the layout.`,
    );
  }
  if (doc.pointer === "coarse") {
    if (hoverOnly(blocks)) {
      problems.push(`Hover-only content stays hidden until :hover under pointer: coarse on ${project.id}.`);
    }
    if (customCursor(blocks)) {
      problems.push(`A custom cursor is set under pointer: coarse on ${project.id}.`);
    }
  }
  return doc.emulatorMatchesPointer ? "media-feature" : "css-query";
}

function checkVideo(doc: MobileDocument, problems: string[]): void {
  if (/data-video-omitted\s*=\s*["']phone["']/i.test(doc.html)) {
    problems.push("The video was omitted on a phone. Keep the file and the poster.");
  }
  const tags = doc.html.match(/<video\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (!hasBooleanAttr(tag, "muted")) problems.push("Video is missing muted.");
    if (!hasBooleanAttr(tag, "playsinline")) problems.push("Video is missing playsinline.");
    const poster = /\bposter\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1];
    if (poster === undefined || poster.trim() === "") problems.push("Video is missing a poster.");
  }
  if (doc.autoplayBlocked && !videoControl(doc.html)) {
    problems.push("Autoplay is blocked. Keep the poster and a control.");
  }
}

function checkMenu(doc: MobileDocument, css: string, problems: string[]): void {
  if (/role\s*=\s*["']menu["']/i.test(doc.html)) {
    problems.push('The nav uses role="menu". Site navigation is a disclosure, not an application menu.');
  }
  if (!/<button\b/i.test(doc.html) && !/aria-expanded\s*=/i.test(doc.html)) {
    problems.push("The menu button is missing.");
  }
  if (!/aria-current\s*=\s*["']page["']/i.test(doc.html)) {
    problems.push('The current page is missing aria-current="page".');
  }
  if (!skipLinkLeads(doc.html)) {
    problems.push("The skip link is not first.");
  }
  const menu = doc.menu;
  if (!menu.opened) problems.push("The menu did not open.");
  if (!menu.closed) problems.push("The menu did not close.");
  if (!menu.escapeClosed) problems.push("Escape did not close the menu.");
  if (!menu.focusTrapped) problems.push("Focus is not trapped in the open menu.");
  if (!menu.focusReturned) problems.push("Focus did not return to the menu button.");
  if (!menu.focusMovedIn) problems.push("Focus did not move into the menu panel.");
  if (!menu.pageBehindHidden) problems.push("The page behind the menu is not hidden.");
  if (!menu.ariaCurrent) problems.push('The menu script did not see aria-current="page".');
  if (!menu.skipLinkFirst) problems.push("The skip link is not first in the menu script.");
  if (menu.pageBehindHidden && !/\binert\b/i.test(doc.html) && !/aria-hidden\s*=\s*["']true["']/i.test(doc.html)) {
    problems.push("The page behind the menu is not inert or aria-hidden.");
  }
  if (!menu.panelSafeArea || !/env\(safe-area-inset-/.test(css)) {
    problems.push("The menu panel is missing a safe-area inset.");
  }
  if (menu.panelTargetMin < PRIMARY_MIN) {
    problems.push(`Panel targets are ${menu.panelTargetMin}px. Minimum is ${PRIMARY_MIN}.`);
  }
}

function checkText(samples: readonly TextSample[], problems: string[]): void {
  for (const width of TEXT_CHECK_WIDTHS) {
    const sample = samples.find((item) => item.width === width);
    if (sample === undefined) {
      problems.push(`Body text was not measured at ${width}.`);
      continue;
    }
    if (sample.bodyPx < TYPE_MIN_BODY_PX) {
      problems.push(`Body is ${sample.bodyPx.toFixed(2)}px at ${sample.width}. Minimum is ${TYPE_MIN_BODY_PX}px.`);
    }
    if (sample.lineHeight + 1e-6 < TYPE_LINE_HEIGHT.min || sample.lineHeight - 1e-6 > TYPE_LINE_HEIGHT.max) {
      problems.push(
        `Body line-height is ${sample.lineHeight.toFixed(2)} at ${sample.width}. Required range is ${TYPE_LINE_HEIGHT.min} to ${TYPE_LINE_HEIGHT.max}.`,
      );
    }
    if (sample.measureCh + 0.05 < TYPE_MEASURE_CH.min || sample.measureCh - 0.05 > TYPE_MEASURE_CH.max) {
      problems.push(
        `Measure is ${sample.measureCh.toFixed(1)}ch at ${sample.width}. Required range is ${TYPE_MEASURE_CH.min} to ${TYPE_MEASURE_CH.max}.`,
      );
    }
  }
}

function skipLinkLeads(html: string): boolean {
  const skip = html.search(/<a\b[^>]*(?:class\s*=\s*["'][^"']*\bskip\b[^"']*["']|href\s*=\s*["']#content["'])/i);
  const first = html.search(/<(?:button|nav)\b/i);
  return skip >= 0 && (first < 0 || skip < first);
}

function videoControl(html: string): boolean {
  if (/data-video-control\b/i.test(html)) return true;
  const tags = html.match(/<video\b[^>]*>/gi) ?? [];
  return tags.some((tag) => hasBooleanAttr(tag, "controls"));
}

function hasBooleanAttr(tag: string, name: string): boolean {
  return new RegExp(`(?:^|\\s)${name}(?:\\s|=|>|/)`, "i").test(tag);
}

function bareVhIndex(css: string): number {
  const match = /(?<![\w-])100vh\b/.exec(css);
  return match === null ? -1 : match.index;
}

function heroBodies(blocks: CssBlock[]): string[] {
  const out: string[] = [];
  for (const block of blocks) {
    if (block.prelude.startsWith("@")) out.push(...heroBodies(block.children));
    else if (/\bhero\b/i.test(block.prelude)) out.push(block.body);
  }
  return out;
}

function fixedBodies(blocks: CssBlock[]): string[] {
  const out: string[] = [];
  for (const block of blocks) {
    if (block.prelude.startsWith("@")) out.push(...fixedBodies(block.children));
    else if (/position\s*:\s*(?:fixed|sticky)\b/i.test(block.body)) out.push(block.body);
  }
  return out;
}

function rootUsesAntialiased(blocks: CssBlock[]): boolean {
  for (const block of blocks) {
    if (block.prelude.startsWith("@")) {
      if (rootUsesAntialiased(block.children)) return true;
      continue;
    }
    const root = /(?:^|,)\s*(?::root|html|body)\b/i.test(block.prelude);
    if (root && /-webkit-font-smoothing\s*:\s*antialiased/i.test(block.body)) return true;
  }
  return false;
}

function isFineMedia(prelude: string): boolean {
  return prelude.startsWith("@") && /hover\s*:\s*hover|pointer\s*:\s*fine/i.test(prelude);
}

function hoverOnly(blocks: CssBlock[]): boolean {
  let hidden = false;
  let revealed = false;
  const walk = (list: CssBlock[]): void => {
    for (const block of list) {
      if (isFineMedia(block.prelude)) continue;
      if (block.prelude.startsWith("@")) {
        walk(block.children);
        continue;
      }
      const hover = /:hover\b/i.test(block.prelude);
      if (!hover && /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?\b/i.test(block.body)) {
        hidden = true;
      }
      if (
        hover &&
        /display\s*:\s*(?:block|flex|grid)\b|visibility\s*:\s*visible|opacity\s*:\s*(?:1\b|0\.[1-9])/i.test(block.body)
      ) {
        revealed = true;
      }
    }
  };
  walk(blocks);
  return hidden && revealed;
}

function customCursor(blocks: CssBlock[]): boolean {
  for (const block of blocks) {
    if (isFineMedia(block.prelude)) continue;
    if (block.prelude.startsWith("@")) {
      if (customCursor(block.children)) return true;
      continue;
    }
    if (/cursor\s*:\s*(?:none|url\s*\()/i.test(block.body)) return true;
  }
  return false;
}

function parseBlocks(css: string): CssBlock[] {
  const blocks: CssBlock[] = [];
  let cursor = 0;
  while (cursor < css.length) {
    const open = css.indexOf("{", cursor);
    if (open < 0) break;
    const prelude = css.slice(cursor, open).trim();
    let depth = 1;
    let end = open + 1;
    while (end < css.length && depth > 0) {
      const char = css[end];
      if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      end += 1;
    }
    const inner = css.slice(open + 1, end - 1);
    const atRule = prelude.startsWith("@");
    blocks.push({
      prelude,
      body: atRule ? "" : inner.trim(),
      children: atRule ? parseBlocks(inner) : [],
    });
    cursor = end;
  }
  return blocks;
}

export interface JurorMobileInput {
  scrollWidth: number;
  clientWidth: number;
  controls: readonly { width: number; height: number }[];
  textPx: readonly number[];
  hoverOnlyControls: number;
  videos: readonly { autoplay: boolean; muted: boolean }[];
}

export interface JurorMobileRow {
  id: "horizontal-overflow" | "control-under-44" | "text-under-16" | "hover-only-control" | "video-autoplay-sound";
  yes: boolean;
  evidence: string;
}

/** Yes or no rows from mobile measurements. Evidence names Playwright. */
export function jurorMobileEvidence(input: JurorMobileInput): {
  overflow: JurorMobileRow;
  control: JurorMobileRow;
  text: JurorMobileRow;
  hover: JurorMobileRow;
  video: JurorMobileRow;
} {
  const overflow = input.scrollWidth > input.clientWidth;
  const small = input.controls.find(
    (control) => control.width < PRIMARY_TARGET_MIN || control.height < PRIMARY_TARGET_MIN,
  );
  const smallText = input.textPx.find((size) => size < TYPE_MIN_BODY_PX);
  const hover = input.hoverOnlyControls > 0;
  const loud = input.videos.find((video) => video.autoplay && !video.muted);
  return {
    overflow: {
      id: "horizontal-overflow",
      yes: !overflow,
      evidence: overflow
        ? `Playwright measured scroll width ${input.scrollWidth} against client width ${input.clientWidth}.`
        : `Playwright measured no horizontal overflow at client width ${input.clientWidth}.`,
    },
    control: {
      id: "control-under-44",
      yes: small === undefined,
      evidence: small === undefined
        ? `Playwright measured no control under ${PRIMARY_TARGET_MIN}px.`
        : `Playwright measured a control at ${small.width} by ${small.height}, under ${PRIMARY_TARGET_MIN}px.`,
    },
    text: {
      id: "text-under-16",
      yes: smallText === undefined,
      evidence: smallText === undefined
        ? `Playwright measured no text under ${TYPE_MIN_BODY_PX}px.`
        : `Playwright measured text at ${smallText}px, under ${TYPE_MIN_BODY_PX}px.`,
    },
    hover: {
      id: "hover-only-control",
      yes: !hover,
      evidence: hover
        ? `Playwright found ${input.hoverOnlyControls} hover-only control.`
        : "Playwright found no hover-only control.",
    },
    video: {
      id: "video-autoplay-sound",
      yes: loud === undefined,
      evidence: loud === undefined
        ? "Playwright found no video that autoplays with sound."
        : "Playwright found a video that autoplays with sound.",
    },
  };
}

export const MOBILE_CHOREOGRAPHY_VIEWPORT = {
  width: MOBILE_VIEWPORT_WIDTH,
  height: MOBILE_VIEWPORT_HEIGHT,
} as const;

/** Pinned spacers taller than this multiple of the phone viewport fail when unpinBelowPx is active. */
export const MOBILE_PIN_SPACER_MAX_RATIO = 1.25;

export type LayoutFaultSeverity = "broken" | "awkward";

export interface LayoutFault {
  id: string;
  severity: LayoutFaultSeverity;
  selector: string;
  measurement: string;
  message: string;
}

export interface MobileTapSample {
  selector: string;
  width: number;
  height: number;
}

export interface MobilePinSample {
  selector: string;
  height: number;
}

export interface MobileWebglSample {
  canvasSelector: string;
  canvasVisible: boolean;
  fallbackSelector: string;
  fallbackVisible: boolean;
  liveHtmlVisible: boolean;
}

export interface MobileChoreographySample {
  viewportWidth: number;
  viewportHeight: number;
  scrollWidth: number;
  clientWidth: number;
  overflowSelector: string;
  taps: readonly MobileTapSample[];
  pins: readonly MobilePinSample[];
  webgl: MobileWebglSample | null;
  plan: MobileChoreographyPlan;
}

export interface MobileChoreographyReport {
  ok: boolean;
  faults: readonly LayoutFault[];
}

export interface AwkwardTextSample {
  selector: string;
  width: number;
  lineCount: number;
  wordsPerLine: number;
}

export interface AwkwardControlSample {
  selector: string;
  lineCount: number;
  label: string;
}

export interface AwkwardGridSample {
  selector: string;
  columns: number;
  lastRowCount: number;
  previousRowCount: number;
}

export interface AwkwardStickySample {
  selector: string;
  height: number;
}

export interface AwkwardHeadingSample {
  selector: string;
  height: number;
}

export interface AwkwardImageSample {
  selector: string;
  renderedWidth: number;
  naturalWidth: number;
}

export interface AwkwardAlignSample {
  selector: string;
  textAlign: string;
}

export interface AwkwardLayoutSample {
  viewportWidth: number;
  viewportHeight: number;
  overflow: boolean;
  overflowSelector: string;
  controls: readonly AwkwardControlSample[];
  columns: readonly AwkwardTextSample[];
  grids: readonly AwkwardGridSample[];
  stickies: readonly AwkwardStickySample[];
  headings: readonly AwkwardHeadingSample[];
  images: readonly AwkwardImageSample[];
  aligns: readonly AwkwardAlignSample[];
}

export interface AwkwardLayoutReport {
  ok: boolean;
  broken: readonly LayoutFault[];
  awkward: readonly LayoutFault[];
  faults: readonly LayoutFault[];
}

export function evaluateMobileChoreography(sample: MobileChoreographySample): MobileChoreographyReport {
  const faults: LayoutFault[] = [];
  if (sample.scrollWidth > sample.clientWidth) {
    const selector = sample.overflowSelector.trim() === "" ? "html" : sample.overflowSelector;
    faults.push({
      id: "horizontal-overflow",
      severity: "broken",
      selector,
      measurement: `scrollWidth ${sample.scrollWidth} clientWidth ${sample.clientWidth}`,
      message: `${selector} overflows at ${sample.viewportWidth}x${sample.viewportHeight}: scrollWidth ${sample.scrollWidth} exceeds clientWidth ${sample.clientWidth}.`,
    });
  }
  const tapFloor = sample.plan.minTapTargetPx || MOBILE_MIN_TAP_TARGET_PX;
  for (const tap of sample.taps) {
    if (tap.width + 0.5 < tapFloor || tap.height + 0.5 < tapFloor) {
      faults.push({
        id: "tap-target",
        severity: "broken",
        selector: tap.selector,
        measurement: `${Math.round(tap.width)}x${Math.round(tap.height)}`,
        message: `${tap.selector} is ${Math.round(tap.width)} by ${Math.round(tap.height)} CSS pixels. Minimum is ${tapFloor} by ${tapFloor}.`,
      });
    }
  }
  const unpin = sample.plan.unpinBelowPx || MOBILE_UNPIN_BELOW_PX;
  if (sample.viewportWidth < unpin) {
    const maxPin = sample.viewportHeight * MOBILE_PIN_SPACER_MAX_RATIO;
    for (const pin of sample.pins) {
      if (pin.height > maxPin) {
        faults.push({
          id: "pinned-spacer",
          severity: "broken",
          selector: pin.selector,
          measurement: `${Math.round(pin.height)}px`,
          message: `${pin.selector} stays ${Math.round(pin.height)}px tall at ${sample.viewportWidth}px. unpinBelowPx ${unpin} requires a shortened or unpinned scene under ${Math.round(maxPin)}px.`,
        });
      }
    }
  }
  if (sample.plan.webglOnMobile === "fallback" && sample.webgl !== null && sample.webgl.canvasVisible) {
    if (!sample.webgl.fallbackVisible || !sample.webgl.liveHtmlVisible) {
      faults.push({
        id: "webgl-fallback",
        severity: "broken",
        selector: sample.webgl.canvasSelector,
        measurement: sample.webgl.fallbackVisible ? "fallback visible, live HTML missing" : "fallback missing",
        message: `${sample.webgl.canvasSelector} is visible at ${sample.viewportWidth}px while webglOnMobile is fallback. Show ${sample.webgl.fallbackSelector || "[data-webgl-fallback]"} and live HTML.`,
      });
    }
  }
  return { ok: faults.length === 0, faults };
}

/**
 * Between-breakpoint awkwardness checks.
 * Adapted from Jakub Krehel's Skills (https://github.com/jakubkrehel/skills, MIT).
 * Wide letter-spacing on tiny uppercase labels is out of scope here. That tell
 * stays with the anti-slop rules.
 */
export function evaluateAwkwardLayout(sample: AwkwardLayoutSample): AwkwardLayoutReport {
  const faults: LayoutFault[] = [];
  if (sample.overflow) {
    const selector = sample.overflowSelector.trim() === "" ? "html" : sample.overflowSelector;
    faults.push({
      id: "horizontal-overflow",
      severity: "broken",
      selector,
      measurement: `viewport ${sample.viewportWidth}`,
      message: `${selector} runs past the ${sample.viewportWidth}px viewport edge.`,
    });
  }
  for (const control of sample.controls) {
    if (control.lineCount >= 2) {
      faults.push({
        id: "wrapped-label",
        severity: "awkward",
        selector: control.selector,
        measurement: `${control.lineCount} lines`,
        message: `${control.selector} wraps "${control.label}" onto ${control.lineCount} lines.`,
      });
    }
  }
  for (const column of sample.columns) {
    if (column.lineCount >= 3 && column.wordsPerLine > 0 && column.wordsPerLine <= 1.35) {
      faults.push({
        id: "narrow-column",
        severity: "awkward",
        selector: column.selector,
        measurement: `${column.wordsPerLine.toFixed(2)} words per line`,
        message: `${column.selector} is squeezed to about one word per line (${column.wordsPerLine.toFixed(2)}).`,
      });
    }
  }
  for (const grid of sample.grids) {
    if (grid.columns >= 2 && grid.previousRowCount >= 2 && grid.lastRowCount === 1) {
      faults.push({
        id: "orphan-grid-item",
        severity: "awkward",
        selector: grid.selector,
        measurement: `last row ${grid.lastRowCount} of ${grid.columns} columns`,
        message: `${grid.selector} leaves a lone item on the final row of a ${grid.columns}-column grid.`,
      });
    }
  }
  const stickyFloor = sample.viewportHeight * 0.33;
  for (const bar of sample.stickies) {
    if (bar.height + 0.5 >= stickyFloor) {
      faults.push({
        id: "sticky-third",
        severity: "awkward",
        selector: bar.selector,
        measurement: `${Math.round(bar.height)}px of ${sample.viewportHeight}px`,
        message: `${bar.selector} is ${Math.round(bar.height)}px tall and consumes at least 33 percent of the ${sample.viewportHeight}px viewport.`,
      });
    }
  }
  for (const heading of sample.headings) {
    if (heading.height + 0.5 >= sample.viewportHeight) {
      faults.push({
        id: "heading-fills-viewport",
        severity: "awkward",
        selector: heading.selector,
        measurement: `${Math.round(heading.height)}px`,
        message: `${heading.selector} is ${Math.round(heading.height)}px tall and fills the ${sample.viewportHeight}px mobile viewport.`,
      });
    }
  }
  for (const image of sample.images) {
    if (image.naturalWidth > 0 && image.renderedWidth > image.naturalWidth * 1.5) {
      faults.push({
        id: "upscaled-image",
        severity: "awkward",
        selector: image.selector,
        measurement: `${Math.round(image.renderedWidth)}px from ${image.naturalWidth}px source`,
        message: `${image.selector} renders at ${Math.round(image.renderedWidth)}px from a ${image.naturalWidth}px source.`,
      });
    }
  }
  const broken = faults.filter((fault) => fault.severity === "broken");
  const awkward = faults.filter((fault) => fault.severity === "awkward");
  return { ok: broken.length === 0, broken, awkward, faults };
}

export function evaluateAlignmentFlip(
  before: { width: number; aligns: readonly AwkwardAlignSample[] },
  after: { width: number; aligns: readonly AwkwardAlignSample[] },
): LayoutFault[] {
  const faults: LayoutFault[] = [];
  const next = new Map(after.aligns.map((item) => [item.selector, item.textAlign]));
  for (const item of before.aligns) {
    const other = next.get(item.selector);
    if (other === undefined) continue;
    if (normalizeAlign(item.textAlign) !== normalizeAlign(other)) {
      faults.push({
        id: "alignment-flip",
        severity: "awkward",
        selector: item.selector,
        measurement: `${item.textAlign} at ${before.width}px, ${other} at ${after.width}px`,
        message: `${item.selector} flips from ${item.textAlign} at ${before.width}px to ${other} at ${after.width}px.`,
      });
    }
  }
  return faults;
}

export async function measureMobileChoreography(
  page: Page,
  plan: MobileChoreographyPlan = defaultMobilePlan(),
): Promise<MobileChoreographySample> {
  const measured = await page.evaluate(() => {
    const view = globalThis as unknown as BrowserView;
    const doc = view.document;
    const root = doc.documentElement;
    const clientWidth = root.clientWidth;
    const scrollWidth = Math.max(root.scrollWidth, doc.body.scrollWidth);
    let overflowSelector = "";
    if (scrollWidth > clientWidth) {
      const nodes = doc.querySelectorAll("body *");
      for (let i = 0; i < nodes.length; i += 1) {
        const el = nodes[i];
        if (el === undefined) continue;
        const rect = el.getBoundingClientRect();
        if (rect.right > clientWidth + 1 || rect.left < -1) {
          overflowSelector = cssPath(el);
          break;
        }
      }
    }
    const taps: MobileTapSample[] = [];
    const controls = doc.querySelectorAll("a, button, input, select, textarea, [role='button']");
    for (let i = 0; i < controls.length; i += 1) {
      const el = controls[i];
      if (el === undefined || hidden(view, el)) continue;
      const rect = el.getBoundingClientRect();
      taps.push({ selector: cssPath(el), width: rect.width, height: rect.height });
    }
    const pins: MobilePinSample[] = [];
    const pinNodes = doc.querySelectorAll(".pin-spacer, [data-pin-spacer], [data-pinned='true']");
    for (let i = 0; i < pinNodes.length; i += 1) {
      const el = pinNodes[i];
      if (el === undefined || hidden(view, el)) continue;
      pins.push({ selector: cssPath(el), height: el.getBoundingClientRect().height });
    }
    const canvas = doc.querySelector("canvas");
    let webgl: MobileWebglSample | null = null;
    if (canvas !== null) {
      const fallback = doc.querySelector("[data-webgl-fallback], [data-fallback-still], img.webgl-fallback");
      const live = doc.querySelector("h1, h2, p, main");
      webgl = {
        canvasSelector: cssPath(canvas),
        canvasVisible: !hidden(view, canvas),
        fallbackSelector: fallback === null ? "[data-webgl-fallback]" : cssPath(fallback),
        fallbackVisible: fallback !== null && !hidden(view, fallback),
        liveHtmlVisible: live !== null && !hidden(view, live) && live.innerText.trim() !== "",
      };
    }
    return {
      viewportWidth: view.innerWidth,
      viewportHeight: view.innerHeight,
      scrollWidth,
      clientWidth,
      overflowSelector,
      taps,
      pins,
      webgl,
    };

    function hidden(host: BrowserView, el: BrowserEl): boolean {
      const style = host.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return true;
      const rect = el.getBoundingClientRect();
      return rect.width < 1 && rect.height < 1;
    }

    function cssPath(el: BrowserEl): string {
      if (el.id) return `#${el.id}`;
      const cls = classToken(el);
      if (cls !== "") return `${el.tagName.toLowerCase()}.${cls}`;
      return el.tagName.toLowerCase();
    }

    function classToken(el: BrowserEl): string {
      const attr = el.getAttribute("class");
      const raw = attr !== null && attr.trim() !== "" ? attr : typeof el.className === "string" ? el.className : "";
      return raw.trim().split(/\s+/).filter((part) => part !== "")[0] ?? "";
    }
  });
  return { ...measured, plan };
}

export async function measureAwkwardLayout(page: Page): Promise<AwkwardLayoutSample> {
  return page.evaluate(() => {
    const view = globalThis as unknown as BrowserView;
    const doc = view.document;
    const clientWidth = doc.documentElement.clientWidth;
    const scrollWidth = Math.max(doc.documentElement.scrollWidth, doc.body.scrollWidth);
    let overflowSelector = "";
    if (scrollWidth > clientWidth) {
      const nodes = doc.querySelectorAll("body *");
      for (let i = 0; i < nodes.length; i += 1) {
        const el = nodes[i];
        if (el === undefined) continue;
        const rect = el.getBoundingClientRect();
        if (rect.right > clientWidth + 1 || rect.left < -1) {
          overflowSelector = cssPath(el);
          break;
        }
      }
    }
    const controls: AwkwardControlSample[] = [];
    const controlNodes = doc.querySelectorAll("button, nav a, [role='button']");
    for (let i = 0; i < controlNodes.length; i += 1) {
      const el = controlNodes[i];
      if (el === undefined || hidden(view, el)) continue;
      controls.push({
        selector: cssPath(el),
        lineCount: lineCount(view, el),
        label: el.innerText.replace(/\s+/g, " ").trim(),
      });
    }
    const columns: AwkwardTextSample[] = [];
    const textNodes = doc.querySelectorAll("p, li, .copy, [data-copy]");
    for (let i = 0; i < textNodes.length; i += 1) {
      const el = textNodes[i];
      if (el === undefined || hidden(view, el)) continue;
      const words = el.innerText.trim().split(/\s+/).filter((word) => word !== "");
      const lines = Math.max(1, lineCount(view, el));
      columns.push({
        selector: cssPath(el),
        width: el.getBoundingClientRect().width,
        lineCount: lines,
        wordsPerLine: words.length / lines,
      });
    }
    const grids: AwkwardGridSample[] = [];
    const gridNodes = doc.querySelectorAll("body *");
    for (let i = 0; i < gridNodes.length; i += 1) {
      const el = gridNodes[i];
      if (el === undefined || hidden(view, el)) continue;
      const style = view.getComputedStyle(el);
      if (style.display !== "grid" && style.display !== "inline-grid") continue;
      const kids: BrowserEl[] = [];
      for (let k = 0; k < el.children.length; k += 1) {
        const child = el.children[k];
        if (child !== undefined && !hidden(view, child)) kids.push(child);
      }
      if (kids.length < 3) continue;
      const rows = new Map<number, number>();
      for (const kid of kids) {
        const top = Math.round(kid.getBoundingClientRect().top);
        rows.set(top, (rows.get(top) ?? 0) + 1);
      }
      const counts = [...rows.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]);
      const last = counts[counts.length - 1] ?? 0;
      const previous = counts[counts.length - 2] ?? 0;
      const columnsCount = Math.max(...counts, 1);
      grids.push({
        selector: cssPath(el),
        columns: columnsCount,
        lastRowCount: last,
        previousRowCount: previous,
      });
    }
    const stickies: AwkwardStickySample[] = [];
    const stickyNodes = doc.querySelectorAll("body *");
    for (let i = 0; i < stickyNodes.length; i += 1) {
      const el = stickyNodes[i];
      if (el === undefined || hidden(view, el)) continue;
      const position = view.getComputedStyle(el).position;
      if (position !== "sticky" && position !== "fixed") continue;
      stickies.push({ selector: cssPath(el), height: el.getBoundingClientRect().height });
    }
    const headings: AwkwardHeadingSample[] = [];
    const headingNodes = doc.querySelectorAll("h1, h2");
    for (let i = 0; i < headingNodes.length; i += 1) {
      const el = headingNodes[i];
      if (el === undefined || hidden(view, el)) continue;
      headings.push({ selector: cssPath(el), height: el.getBoundingClientRect().height });
    }
    const images: AwkwardImageSample[] = [];
    const imageNodes = doc.querySelectorAll("img");
    for (let i = 0; i < imageNodes.length; i += 1) {
      const el = imageNodes[i];
      if (el === undefined || hidden(view, el)) continue;
      images.push({
        selector: cssPath(el),
        renderedWidth: el.getBoundingClientRect().width,
        naturalWidth: el.naturalWidth,
      });
    }
    const aligns: AwkwardAlignSample[] = [];
    const alignNodes = doc.querySelectorAll("h1, h2, nav, main, header");
    for (let i = 0; i < alignNodes.length; i += 1) {
      const el = alignNodes[i];
      if (el === undefined || hidden(view, el)) continue;
      aligns.push({ selector: cssPath(el), textAlign: view.getComputedStyle(el).textAlign });
    }
    return {
      viewportWidth: view.innerWidth,
      viewportHeight: view.innerHeight,
      overflow: scrollWidth > clientWidth,
      overflowSelector,
      controls,
      columns,
      grids,
      stickies,
      headings,
      images,
      aligns,
    };

    function hidden(host: BrowserView, el: BrowserEl): boolean {
      const style = host.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return true;
      const rect = el.getBoundingClientRect();
      return rect.width < 1 && rect.height < 1;
    }

    function cssPath(el: BrowserEl): string {
      if (el.id) return `#${el.id}`;
      const cls = classToken(el);
      if (cls !== "") return `${el.tagName.toLowerCase()}.${cls}`;
      return el.tagName.toLowerCase();
    }

    function classToken(el: BrowserEl): string {
      const attr = el.getAttribute("class");
      const raw = attr !== null && attr.trim() !== "" ? attr : typeof el.className === "string" ? el.className : "";
      return raw.trim().split(/\s+/).filter((part) => part !== "")[0] ?? "";
    }

    function lineCount(host: BrowserView, el: BrowserEl): number {
      const range = host.document.createRange();
      range.selectNodeContents(el);
      const rects = range.getClientRects();
      const tops = new Set<number>();
      for (let i = 0; i < rects.length; i += 1) {
        const rect = rects[i];
        if (rect === undefined || rect.width < 1 || rect.height < 1) continue;
        tops.add(Math.round(rect.top));
      }
      if (tops.size > 0) return tops.size;
      const style = host.getComputedStyle(el);
      const line = parseFloat(style.lineHeight);
      const font = parseFloat(style.fontSize);
      const leading = Number.isFinite(line) && line > 0 ? line : font * 1.2;
      if (!Number.isFinite(leading) || leading <= 0) return 1;
      const box = el.getBoundingClientRect();
      const padTop = parseFloat(style.paddingTop);
      const padBottom = parseFloat(style.paddingBottom);
      const content = box.height - (Number.isFinite(padTop) ? padTop : 0) - (Number.isFinite(padBottom) ? padBottom : 0);
      return Math.max(1, Math.round(content / leading));
    }
  });
}

export async function inspectMobileFixtureHtml(
  html: string,
  plan: MobileChoreographyPlan = defaultMobilePlan(),
): Promise<{
  choreography: MobileChoreographyReport;
  awkward: AwkwardLayoutReport;
  sample: MobileChoreographySample;
}> {
  return withChromium(async (browser) => {
    const page = await browser.newPage({ viewport: { ...MOBILE_CHOREOGRAPHY_VIEWPORT } });
    try {
      await page.setContent(html, { waitUntil: "load" });
      const sample = await measureMobileChoreography(page, plan);
      const awkwardSample = await measureAwkwardLayout(page);
      return {
        choreography: evaluateMobileChoreography(sample),
        awkward: evaluateAwkwardLayout(awkwardSample),
        sample,
      };
    } finally {
      await page.close();
    }
  });
}

export async function inspectAlignmentFlipHtml(
  html: string,
  beforeWidth: number,
  afterWidth: number,
  height = MOBILE_VIEWPORT_HEIGHT,
): Promise<LayoutFault[]> {
  return withChromium(async (browser) => {
    const page = await browser.newPage({ viewport: { width: beforeWidth, height } });
    try {
      await page.setViewportSize({ width: beforeWidth, height });
      await page.setContent(html, { waitUntil: "load" });
      const before = await measureAwkwardLayout(page);
      await page.setViewportSize({ width: afterWidth, height });
      await page.setContent(html, { waitUntil: "load" });
      const after = await measureAwkwardLayout(page);
      return evaluateAlignmentFlip(
        { width: beforeWidth, aligns: before.aligns },
        { width: afterWidth, aligns: after.aligns },
      );
    } finally {
      await page.close();
    }
  });
}

function normalizeAlign(value: string): string {
  const folded = value.trim().toLowerCase();
  if (folded === "start") return "left";
  if (folded === "end") return "right";
  return folded;
}

interface BrowserRect {
  width: number;
  height: number;
  top: number;
  left: number;
  right: number;
}

interface BrowserEl {
  id: string;
  className: string | { baseVal?: string };
  tagName: string;
  innerText: string;
  children: { length: number; [index: number]: BrowserEl | undefined };
  naturalWidth: number;
  getAttribute: (name: string) => string | null;
  getBoundingClientRect: () => BrowserRect;
}

interface BrowserView {
  innerWidth: number;
  innerHeight: number;
  document: {
    documentElement: { clientWidth: number; scrollWidth: number };
    body: { scrollWidth: number };
    querySelector: (selector: string) => BrowserEl | null;
    querySelectorAll: (selector: string) => { length: number; [index: number]: BrowserEl | undefined };
    createRange: () => {
      selectNodeContents: (el: BrowserEl) => void;
      getClientRects: () => { length: number; [index: number]: BrowserRect | undefined };
    };
  };
  getComputedStyle: (el: BrowserEl) => {
    display: string;
    visibility: string;
    opacity: string;
    position: string;
    lineHeight: string;
    fontSize: string;
    textAlign: string;
    paddingTop: string;
    paddingBottom: string;
  };
}
