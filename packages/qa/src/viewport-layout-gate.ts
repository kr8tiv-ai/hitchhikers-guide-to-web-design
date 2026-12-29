/**
 * Spec 036a Part 5. Layout and accessibility across the layout viewport set.
 * Failures name the selector and the measurement.
 */

import type { Browser, Page } from "playwright";
import { LAYOUT_GATE_VIEWPORTS, type LayoutGateViewport } from "./device-matrix.ts";
import { blockExternal, serveHtml, withDesignBrowser } from "./design-gate-browser.ts";
import { check, type DesignCheck, type DesignGateReport } from "./design-gate-status.ts";
import type { GateEl, GateView } from "./design-gate-view.ts";
import {
  DESKTOP_HIT_TARGET_WARN_PX,
  HIT_TARGET_MIN_PX,
  OVERLAP_MIN_PX,
  SUBJECT_OUTSIDE_SHARE_MAX,
  TEXT_ZOOM_FACTOR,
} from "./design-gate-thresholds.ts";

export interface LayoutInspectOptions {
  assets?: Readonly<Record<string, Buffer | string>>;
  browser?: Browser;
}

interface Box {
  selector: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface LayoutSample {
  subject: (Box & { outsideShare: number; crop: string }) | null;
  overlaps: { a: string; b: string; px: number }[];
  footerOverlap: { footer: string; other: string; px: number } | null;
  covered: { selector: string; hit: string; x: number; y: number } | null;
  hiddenFocus: { selector: string; reason: string } | null;
  smallTarget: { selector: string; width: number; height: number } | null;
  zoom: {
    scrollWidth: number;
    clientWidth: number;
    paintedLeft: number;
    paintedRight: number;
    lost: boolean;
    overlap: boolean;
  };
  missingFocusRing: { selector: string } | null;
  skip: { present: boolean; moved: boolean; target: string };
}

export async function inspectLayoutHtml(html: string, options: LayoutInspectOptions = {}): Promise<DesignGateReport> {
  const site = await serveHtml(html, options.assets ?? {});
  const run = async (browser: Browser): Promise<DesignGateReport> => {
    const checks: DesignCheck[] = [];
    for (const touch of [false, true]) {
      const viewports = LAYOUT_GATE_VIEWPORTS.filter((viewport) => viewport.touch === touch);
      const first = viewports[0];
      if (first === undefined) continue;
      const context = await browser.newContext({
        viewport: { width: first.width, height: first.height },
        hasTouch: touch,
        isMobile: touch,
        deviceScaleFactor: 1,
      });
      try {
        const page = await context.newPage();
        await blockExternal(page);
        for (const viewport of viewports) {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await page.goto(site.url, { waitUntil: "load" });
          const sample = await measureLayout(page, viewport);
          checks.push(...judgeLayout(sample, viewport));
        }
      } finally {
        await context.close();
      }
    }
    return { checks, viewports: LAYOUT_GATE_VIEWPORTS };
  };
  try {
    if (options.browser !== undefined) return await run(options.browser);
    return await withDesignBrowser(run);
  } finally {
    await site.close();
  }
}

async function measureLayout(page: Page, viewport: LayoutGateViewport): Promise<LayoutSample> {
  const base = await page.evaluate(
    ({ outsideMax, overlapMin, hitMin }) => {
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
      const cssPath = (el: GateEl): string => {
        if (el.id) return `#${el.id}`;
        const cls = (el.getAttribute("class") ?? "").trim().split(/\s+/).filter(Boolean)[0];
        const tag = el.tagName.toLowerCase();
        return cls ? `${tag}.${cls}` : tag;
      };
      const visible = (el: GateEl): boolean => {
        const style = view.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          Number(style.opacity) > 0 &&
          rect.width > 0 &&
          rect.height > 0
        );
      };
      const boxOf = (el: GateEl): Box => {
        const rect = el.getBoundingClientRect();
        return { selector: cssPath(el), x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      };
      const subjectEl =
        doc.querySelector("[data-subject], [data-main-subject]") ??
        doc.querySelector("canvas, video, [data-poster], main img, img");
      let subject: LayoutSample["subject"] = null;
      if (subjectEl !== null) {
        const rect = subjectEl.getBoundingClientRect();
        const cropAttr = subjectEl.getAttribute("data-camera-crop");
        let crop = { x: 0, y: 0, w: view.innerWidth, h: view.innerHeight };
        if (cropAttr !== null) {
          const parts = cropAttr.split(",").map((part) => Number(part.trim()));
          if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
            crop = {
              x: (parts[0] ?? 0) * view.innerWidth,
              y: (parts[1] ?? 0) * view.innerHeight,
              w: (parts[2] ?? 1) * view.innerWidth,
              h: (parts[3] ?? 1) * view.innerHeight,
            };
          }
        }
        const area = Math.max(rect.width * rect.height, 1);
        const ix = Math.max(0, Math.min(rect.right, crop.x + crop.w) - Math.max(rect.left, crop.x));
        const iy = Math.max(0, Math.min(rect.bottom, crop.y + crop.h) - Math.max(rect.top, crop.y));
        const inside = ix * iy;
        const outsideShare = Math.max(0, 1 - inside / area);
        subject = { ...boxOf(subjectEl), outsideShare, crop: cropAttr ?? "viewport" };
        void outsideMax;
      }
      const controls = list("a, button, [role='button'], input, select, textarea").filter(
        (el) => visible(el) && el.closest("[inert]") === null,
      );
      const overlaps: { a: string; b: string; px: number }[] = [];
      for (let i = 0; i < controls.length; i += 1) {
        for (let j = i + 1; j < controls.length; j += 1) {
          const a = controls[i];
          const b = controls[j];
          if (a === undefined || b === undefined) continue;
          if (a.contains(b) || b.contains(a)) continue;
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          const ix = Math.max(0, Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left));
          const iy = Math.max(0, Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top));
          const px = Math.min(ix, iy);
          if (ix > overlapMin && iy > overlapMin) overlaps.push({ a: cssPath(a), b: cssPath(b), px });
        }
      }
      const footer = doc.querySelector("footer");
      let footerOverlap: LayoutSample["footerOverlap"] = null;
      if (footer !== null && visible(footer)) {
        const rf = footer.getBoundingClientRect();
        const closing = list("a.cta, [data-primary], button").filter(visible);
        for (const other of closing) {
          if (footer.contains(other)) continue;
          const ro = other.getBoundingClientRect();
          const ix = Math.max(0, Math.min(rf.right, ro.right) - Math.max(rf.left, ro.left));
          const iy = Math.max(0, Math.min(rf.bottom, ro.bottom) - Math.max(rf.top, ro.top));
          if (ix > overlapMin && iy > overlapMin) {
            footerOverlap = { footer: cssPath(footer), other: cssPath(other), px: Math.min(ix, iy) };
            break;
          }
        }
      }
      let covered: LayoutSample["covered"] = null;
      for (const control of controls) {
        const rect = control.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        if (x < 0 || y < 0 || x > view.innerWidth || y > view.innerHeight) continue;
        const hit = doc.elementFromPoint(x, y);
        if (hit === null) continue;
        if (hit === control || control.contains(hit)) continue;
        covered = { selector: cssPath(control), hit: cssPath(hit), x, y };
        break;
      }
      let smallTarget: LayoutSample["smallTarget"] = null;
      for (const control of controls) {
        if (control.classList.contains("skip")) continue;
        const rect = control.getBoundingClientRect();
        if (rect.width + 0.5 < hitMin || rect.height + 0.5 < hitMin) {
          smallTarget = { selector: cssPath(control), width: rect.width, height: rect.height };
          break;
        }
      }
      return {
        subject,
        overlaps,
        footerOverlap,
        covered,
        smallTarget,
        clientWidth: doc.documentElement.clientWidth,
      };

      interface Box {
        selector: string;
        x: number;
        y: number;
        width: number;
        height: number;
      }
      interface LayoutSample {
        subject: (Box & { outsideShare: number; crop: string }) | null;
        overlaps: { a: string; b: string; px: number }[];
        footerOverlap: { footer: string; other: string; px: number } | null;
        covered: { selector: string; hit: string; x: number; y: number } | null;
        smallTarget: { selector: string; width: number; height: number } | null;
      }
    },
    { outsideMax: SUBJECT_OUTSIDE_SHARE_MAX, overlapMin: OVERLAP_MIN_PX, hitMin: HIT_TARGET_MIN_PX },
  );

  const hiddenFocus = await findHiddenFocus(page);
  const missingFocusRing = await findMissingFocusRing(page);
  const skip = await measureSkip(page);
  await page.evaluate((factor) => {
    const view = globalThis as unknown as GateView;
    view.document.documentElement.style.fontSize = `${factor * 100}%`;
    view.document.documentElement.style.zoom = "";
  }, TEXT_ZOOM_FACTOR);
  const zoom = await page.evaluate((overlapMin) => {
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
    const root = doc.documentElement;
    const lost = list("h1, main, [data-pitch], a.cta, footer").some((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width === 0 || rect.height === 0;
    });
    const controls = list("a, button");
    let overlap = false;
    for (let i = 0; i < controls.length && !overlap; i += 1) {
      for (let j = i + 1; j < controls.length; j += 1) {
        const a = controls[i];
        const b = controls[j];
        if (a === undefined || b === undefined || a.contains(b) || b.contains(a)) continue;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const ix = Math.max(0, Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left));
        const iy = Math.max(0, Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top));
        if (ix > overlapMin && iy > overlapMin) overlap = true;
      }
    }
    let paintedLeft = 0;
    let paintedRight = 0;
    const consider = (left: number, right: number): void => {
      if (left < paintedLeft) paintedLeft = left;
      if (right > paintedRight) paintedRight = right;
    };
    for (const el of list("body, body *")) {
      const style = view.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      consider(rect.left, rect.right);
    }
    const walker = doc.createTreeWalker(doc.body, 4);
    let node = walker.nextNode();
    while (node !== null) {
      const text = node.textContent ?? "";
      const parent = node.parentElement;
      if (text.trim() !== "" && parent !== null) {
        const style = view.getComputedStyle(parent);
        if (style.display !== "none" && style.visibility !== "hidden") {
          const range = doc.createRange();
          range.selectNodeContents(node);
          const rects = range.getClientRects();
          for (let i = 0; i < rects.length; i += 1) {
            const rect = rects[i];
            if (rect === undefined || rect.width === 0) continue;
            consider(rect.left, rect.right);
          }
        }
      }
      node = walker.nextNode();
    }
    return {
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      paintedLeft,
      paintedRight,
      lost,
      overlap,
    };
  }, OVERLAP_MIN_PX);
  await page.evaluate(() => {
    const view = globalThis as unknown as GateView;
    view.document.documentElement.style.fontSize = "";
    view.document.documentElement.style.zoom = "";
  });

  void viewport;
  return {
    subject: base.subject,
    overlaps: base.overlaps,
    footerOverlap: base.footerOverlap,
    covered: base.covered,
    hiddenFocus,
    smallTarget: base.smallTarget,
    zoom,
    missingFocusRing,
    skip,
  };
}

/** True when painted text or an element box leaves the viewport after 200% zoom. */
export function zoomPaintOverflows(zoom: {
  clientWidth: number;
  paintedLeft: number;
  paintedRight: number;
}): boolean {
  return zoom.paintedRight > zoom.clientWidth + 1 || zoom.paintedLeft < -1;
}

async function findHiddenFocus(page: Page): Promise<LayoutSample["hiddenFocus"]> {
  return page.evaluate(() => {
    const view = globalThis as unknown as GateView;
    const doc = view.document;
    const nodes = doc.querySelectorAll("a[href], button, input, select, textarea, [tabindex]");
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i];
      if (el === undefined) continue;
      const tabIndex = el.getAttribute("tabindex");
      if (tabIndex === "-1") continue;
      if (el.getAttribute("disabled") !== null) continue;
      const style = view.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const overlay = el.closest("[aria-hidden='true'], [inert], .overlay, [data-overlay]");
      const skip = el.classList.contains("skip") || /skip/i.test(el.textContent ?? "");
      const parked = style.position === "fixed" || style.position === "absolute";
      const offscreen =
        !skip &&
        parked &&
        (rect.bottom < 0 || rect.right < 0 || rect.top > view.innerHeight || rect.left > view.innerWidth);
      const hidden =
        style.display === "none" ||
        style.visibility === "hidden" ||
        Number(style.opacity) === 0 ||
        rect.width === 0 ||
        rect.height === 0 ||
        overlay !== null ||
        offscreen;
      if (!hidden) continue;
      const cls = (el.getAttribute("class") ?? "").trim().split(/\s+/).filter(Boolean)[0];
      const selector = el.id ? `#${el.id}` : cls ? `${el.tagName.toLowerCase()}.${cls}` : el.tagName.toLowerCase();
      const reason =
        overlay !== null
          ? "inside an inactive overlay"
          : rect.width === 0 || rect.height === 0
            ? "zero size"
            : "not visible";
      return { selector: `${selector}${el.textContent ? ` ${el.textContent.trim()}` : ""}`, reason };
    }
    return null;
  });
}

async function findMissingFocusRing(page: Page): Promise<LayoutSample["missingFocusRing"]> {
  return page.evaluate(() => {
    const view = globalThis as unknown as GateView;
    const nodes = view.document.querySelectorAll("a[href], button, input, select, textarea, [tabindex]");
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i];
      if (el === undefined) continue;
      if (el.getAttribute("tabindex") === "-1") continue;
      if (el.getAttribute("disabled") !== null) continue;
      if (el.closest("[inert], [aria-hidden='true']") !== null) continue;
      el.focus?.({ focusVisible: true });
      const style = view.getComputedStyle(el);
      const outline = Number.parseFloat(style.outlineWidth) || 0;
      const ring =
        (style.outlineStyle !== "none" && outline >= 1) ||
        (style.boxShadow !== "none" && style.boxShadow !== "");
      if (ring) continue;
      const cls = (el.getAttribute("class") ?? "").trim().split(/\s+/).filter(Boolean)[0];
      const selector = el.id ? `#${el.id}` : cls ? `${el.tagName.toLowerCase()}.${cls}` : el.tagName.toLowerCase();
      return { selector };
    }
    return null;
  });
}

async function measureSkip(page: Page): Promise<LayoutSample["skip"]> {
  const present = await page.evaluate(() => {
    const view = globalThis as unknown as GateView;
    const nodes = view.document.querySelectorAll("a[href^='#']");
    for (let i = 0; i < nodes.length; i += 1) {
      const link = nodes[i];
      if (link === undefined) continue;
      if (/skip/i.test(`${link.className} ${link.textContent ?? ""}`)) return true;
    }
    return false;
  });
  if (!present) return { present: false, moved: false, target: "" };
  await page.evaluate(() => {
    const view = globalThis as unknown as GateView;
    const active = view.document.activeElement;
    if (active !== null) active.blur();
  });
  await page.keyboard.press("Tab");
  const onSkip = await page.evaluate(() => {
    const view = globalThis as unknown as GateView;
    const el = view.document.activeElement;
    return el !== null && el.tagName === "A" && /skip/i.test(`${el.className} ${el.textContent ?? ""}`);
  });
  if (onSkip) await page.keyboard.press("Enter");
  else {
    await page.evaluate(() => {
      const view = globalThis as unknown as GateView;
      const nodes = view.document.querySelectorAll("a[href^='#']");
      for (let i = 0; i < nodes.length; i += 1) {
        const item = nodes[i];
        if (item === undefined) continue;
        if (/skip/i.test(`${item.className} ${item.textContent ?? ""}`)) {
          item.click();
          break;
        }
      }
    });
  }
  return page.evaluate(() => {
    const view = globalThis as unknown as GateView;
    const active = view.document.activeElement;
    const hash = view.location.hash.replace(/^#/, "");
    const target = hash === "" ? null : view.document.getElementById(hash);
    const moved =
      target !== null &&
      (active === target || (active !== null && target.contains(active)) || target.contains(view.document.activeElement));
    return { present: true, moved: Boolean(moved), target: hash === "" ? "none" : `#${hash}` };
  });
}

function judgeLayout(sample: LayoutSample, viewport: LayoutGateViewport): DesignCheck[] {
  const view = `${viewport.width}x${viewport.height}`;
  const checks: DesignCheck[] = [];
  if (sample.subject !== null && sample.subject.outsideShare > SUBJECT_OUTSIDE_SHARE_MAX) {
    checks.push(
      check({
        id: `subject-crop-${viewport.id}`,
        ruleId: "viewport.subject-crop",
        status: "fail",
        level: "hard",
        required: true,
        viewport: view,
        selector: sample.subject.selector,
        measurement: {
          outsideShare: Number(sample.subject.outsideShare.toFixed(3)),
          allowed: SUBJECT_OUTSIDE_SHARE_MAX,
          width: sample.subject.width,
          height: sample.subject.height,
        },
        reason: `${sample.subject.selector} sits outside its crop by ${sample.subject.outsideShare.toFixed(3)} at ${view}.`,
      }),
    );
  } else {
    checks.push(
      check({
        id: `subject-crop-${viewport.id}`,
        ruleId: "viewport.subject-crop",
        status: sample.subject === null ? "not-applicable" : "pass",
        level: "hard",
        required: true,
        viewport: view,
        reason:
          sample.subject === null
            ? `No main subject was marked at ${view}.`
            : `${sample.subject.selector} stays inside its crop at ${view}.`,
      }),
    );
  }

  const overlap = sample.overlaps[0];
  checks.push(
    overlap === undefined
      ? check({
          id: `overlap-${viewport.id}`,
          ruleId: "viewport.overlap",
          status: "pass",
          level: "hard",
          required: true,
          viewport: view,
          reason: `Controls do not overlap at ${view}.`,
        })
      : check({
          id: `overlap-${viewport.id}`,
          ruleId: "viewport.overlap",
          status: "fail",
          level: "hard",
          required: true,
          viewport: view,
          selector: `${overlap.a} ${overlap.b}`,
          measurement: { overlapPx: overlap.px },
          reason: `${overlap.a} overlaps ${overlap.b} by ${overlap.px.toFixed(1)}px at ${view}.`,
        }),
  );

  checks.push(
    sample.footerOverlap === null
      ? check({
          id: `footer-${viewport.id}`,
          ruleId: "viewport.footer-overlap",
          status: "pass",
          level: "hard",
          required: true,
          viewport: view,
          reason: `The footer does not cover a control at ${view}.`,
        })
      : check({
          id: `footer-${viewport.id}`,
          ruleId: "viewport.footer-overlap",
          status: "fail",
          level: "hard",
          required: true,
          viewport: view,
          selector: `${sample.footerOverlap.footer} ${sample.footerOverlap.other}`,
          measurement: { overlapPx: sample.footerOverlap.px },
          reason: `${sample.footerOverlap.footer} overlaps ${sample.footerOverlap.other} by ${sample.footerOverlap.px.toFixed(1)}px at ${view}.`,
        }),
  );

  checks.push(
    sample.covered === null
      ? check({
          id: `hit-centre-${viewport.id}`,
          ruleId: "viewport.hit-centre",
          status: "pass",
          level: "hard",
          required: true,
          viewport: view,
          reason: `Control centres receive the pointer at ${view}.`,
        })
      : check({
          id: `hit-centre-${viewport.id}`,
          ruleId: "viewport.hit-centre",
          status: "fail",
          level: "hard",
          required: true,
          viewport: view,
          selector: sample.covered.selector,
          measurement: { x: sample.covered.x, y: sample.covered.y, hit: sample.covered.hit },
          reason: `${sample.covered.selector} centre hits ${sample.covered.hit} at ${view}.`,
        }),
  );

  checks.push(
    sample.hiddenFocus === null
      ? check({
          id: `hidden-focus-${viewport.id}`,
          ruleId: "viewport.hidden-focus",
          status: "pass",
          level: "hard",
          required: true,
          viewport: view,
          reason: `Tab stops stay visible at ${view}.`,
        })
      : check({
          id: `hidden-focus-${viewport.id}`,
          ruleId: "viewport.hidden-focus",
          status: "fail",
          level: "hard",
          required: true,
          viewport: view,
          selector: sample.hiddenFocus.selector,
          measurement: { reason: sample.hiddenFocus.reason },
          reason: `${sample.hiddenFocus.selector} is a hidden focus stop (${sample.hiddenFocus.reason}) at ${view}.`,
        }),
  );

  if (sample.smallTarget !== null) {
    const hard = viewport.touch || sample.smallTarget.width < DESKTOP_HIT_TARGET_WARN_PX;
    checks.push(
      check({
        id: `hit-area-${viewport.id}`,
        ruleId: "viewport.hit-area",
        status: "fail",
        level: viewport.touch ? "hard" : "warn",
        required: viewport.touch,
        viewport: view,
        selector: sample.smallTarget.selector,
        measurement: {
          width: sample.smallTarget.width,
          height: sample.smallTarget.height,
          min: HIT_TARGET_MIN_PX,
        },
        reason: `${sample.smallTarget.selector} is ${sample.smallTarget.width.toFixed(1)}x${sample.smallTarget.height.toFixed(1)} CSS px at ${view}. Minimum is ${HIT_TARGET_MIN_PX}.`,
      }),
    );
    void hard;
  } else {
    checks.push(
      check({
        id: `hit-area-${viewport.id}`,
        ruleId: "viewport.hit-area",
        status: "pass",
        level: viewport.touch ? "hard" : "warn",
        required: viewport.touch,
        viewport: view,
        reason: `Hit areas meet ${HIT_TARGET_MIN_PX}px at ${view}.`,
      }),
    );
  }

  const zoomBad = zoomPaintOverflows(sample.zoom) || sample.zoom.lost || sample.zoom.overlap;
  checks.push(
    zoomBad
      ? check({
          id: `zoom-${viewport.id}`,
          ruleId: "viewport.zoom",
          status: "fail",
          level: "hard",
          required: true,
          viewport: view,
          selector: "html",
          measurement: {
            scrollWidth: sample.zoom.scrollWidth,
            clientWidth: sample.zoom.clientWidth,
            lost: sample.zoom.lost ? 1 : 0,
          },
          reason: `200% text zoom overflows or hides content at ${view}: scrollWidth ${sample.zoom.scrollWidth}, clientWidth ${sample.zoom.clientWidth}, painted edge ${sample.zoom.paintedRight.toFixed(1)}.`,
        })
      : check({
          id: `zoom-${viewport.id}`,
          ruleId: "viewport.zoom",
          status: "pass",
          level: "hard",
          required: true,
          viewport: view,
          reason: `200% text zoom keeps content at ${view}.`,
        }),
  );

  checks.push(
    sample.missingFocusRing === null
      ? check({
          id: `focus-ring-${viewport.id}`,
          ruleId: "viewport.focus-ring",
          status: "pass",
          level: "hard",
          required: true,
          viewport: view,
          reason: `Keyboard focus is visible at ${view}.`,
        })
      : check({
          id: `focus-ring-${viewport.id}`,
          ruleId: "viewport.focus-ring",
          status: "fail",
          level: "hard",
          required: true,
          viewport: view,
          selector: sample.missingFocusRing.selector,
          measurement: { outline: 0 },
          reason: `${sample.missingFocusRing.selector} has no visible focus indicator at ${view}.`,
        }),
  );

  const skipOk = sample.skip.present && sample.skip.moved;
  checks.push(
    skipOk
      ? check({
          id: `skip-${viewport.id}`,
          ruleId: "viewport.skip-link",
          status: "pass",
          level: "hard",
          required: true,
          viewport: view,
          reason: `The skip link moves focus to ${sample.skip.target} at ${view}.`,
        })
      : check({
          id: `skip-${viewport.id}`,
          ruleId: "viewport.skip-link",
          status: "fail",
          level: "hard",
          required: true,
          viewport: view,
          selector: sample.skip.present ? sample.skip.target || "a.skip" : "body",
          measurement: { present: sample.skip.present ? 1 : 0, moved: sample.skip.moved ? 1 : 0 },
          reason: sample.skip.present
            ? `The skip link does not move focus to a real target at ${view}.`
            : `No skip link to the main content at ${view}.`,
        }),
  );

  return checks;
}
