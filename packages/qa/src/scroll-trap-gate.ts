/**
 * Spec 036a Part 6. Touch scroll must not be trapped on canvas, video, or
 * interactive scene chrome. pan-y is allowed. Declared horizontal drags still
 * have to let a vertical swipe move the page.
 */

import type { Browser, Page } from "playwright";
import { blockExternal, serveHtml, withDesignBrowser } from "./design-gate-browser.ts";
import { check, type DesignCheck, type DesignGateReport } from "./design-gate-status.ts";
import type { GateEl, GateView } from "./design-gate-view.ts";
import { SCENE_SIZED_SHARE, SCROLL_TRAP_VIEWPORTS } from "./design-gate-thresholds.ts";

export interface ScrollTrapOptions {
  assets?: Readonly<Record<string, Buffer | string>>;
  browser?: Browser;
}

export async function inspectScrollTrapHtml(html: string, options: ScrollTrapOptions = {}): Promise<DesignGateReport> {
  const site = await serveHtml(html, options.assets ?? {});
  const run = async (browser: Browser): Promise<DesignGateReport> => {
    const checks: DesignCheck[] = [];
    for (const viewport of SCROLL_TRAP_VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 1,
      });
      try {
        const page = await context.newPage();
        await blockExternal(page);
        await page.addInitScript(() => {
          const view = globalThis as unknown as GateView;
          const proto = view.EventTarget.prototype;
          const original = proto.addEventListener;
          proto.addEventListener = function (
            this: unknown,
            type: string,
            listener: unknown,
            options?: boolean | { passive?: boolean },
          ) {
            const passive = typeof options === "object" && options !== null ? options.passive === true : false;
            if ((type === "touchmove" || type === "wheel") && !passive) {
              view.__hhNonPassive = [...(view.__hhNonPassive ?? []), type];
            }
            return original.call(this, type, listener, options);
          };
        });
        await page.goto(site.url, { waitUntil: "load" });
        checks.push(...(await judgeScrollTrap(page, viewport)));
      } finally {
        await context.close();
      }
    }
    return { checks };
  };
  try {
    if (options.browser !== undefined) return await run(options.browser);
    return await withDesignBrowser(run);
  } finally {
    await site.close();
  }
}

async function judgeScrollTrap(
  page: Page,
  viewport: { id: string; width: number; height: number },
): Promise<DesignCheck[]> {
  const viewName = `${viewport.width}x${viewport.height}`;
  const facts = await page.evaluate((share) => {
    const view = globalThis as unknown as GateView;
    const doc = view.document;
    const cssPath = (el: GateEl): string => {
      const seam = el.getAttribute("data-seam-clip");
      if (seam) return `video[data-seam-clip="${seam}"]`;
      if (el.id) return `#${el.id}`;
      const cls = (el.getAttribute("class") ?? "").trim().split(/\s+/).filter(Boolean)[0];
      return cls ? `${el.tagName.toLowerCase()}.${cls}` : el.tagName.toLowerCase();
    };
    const sized = (el: GateEl): boolean => {
      const rect = el.getBoundingClientRect();
      return rect.width >= view.innerWidth * share && rect.height >= view.innerHeight * share;
    };
    const traps: { selector: string; action: string }[] = [];
    const undeclared: { selector: string; action: string }[] = [];
    const nodes = doc.querySelectorAll("canvas, video, .scene, [data-scene], [data-horizontal-drag]");
    const list: GateEl[] = [];
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i];
      if (el !== undefined) list.push(el);
    }
    for (const el of list) {
      const action = view.getComputedStyle(el).touchAction;
      if (action === "none" && (el.tagName === "CANVAS" || sized(el) || el.classList.contains("scene"))) {
        traps.push({ selector: cssPath(el), action });
      }
      const horizontal = action.includes("pan-x") && !action.includes("pan-y") && action !== "auto" && action !== "manipulation";
      if (horizontal && el.getAttribute("data-horizontal-drag") === null) {
        undeclared.push({ selector: cssPath(el), action });
      }
    }
    const targets = list.map((el, index) => {
      const rect = el.getBoundingClientRect();
      return {
        selector: cssPath(el),
        index,
        x: rect.left + rect.width / 2,
        y: Math.min(view.innerHeight - 8, Math.max(8, rect.top + Math.min(rect.height / 2, 80))),
        declared: el.getAttribute("data-horizontal-drag") !== null,
      };
    });
    const canScroll = doc.documentElement.scrollHeight > view.innerHeight + 8;
    const nonPassive = (view.__hhNonPassive ?? []).length > 0;
    return { traps, undeclared, targets, canScroll, nonPassive };
  }, SCENE_SIZED_SHARE);

  const checks: DesignCheck[] = [];
  const trap = facts.traps[0];
  checks.push(
    trap === undefined
      ? check({
          id: `touch-action-${viewport.id}`,
          ruleId: "scroll-trap.touch-action",
          status: facts.targets.length === 0 ? "not-applicable" : "pass",
          level: "hard",
          required: true,
          viewport: viewName,
          reason:
            facts.targets.length === 0
              ? `No canvas, video, or scene overlay at ${viewName}.`
              : `Scene surfaces keep a vertical pan at ${viewName}.`,
        })
      : check({
          id: `touch-action-${viewport.id}`,
          ruleId: "scroll-trap.touch-action",
          status: "fail",
          level: "hard",
          required: true,
          viewport: viewName,
          selector: trap.selector,
          measurement: { touchAction: trap.action },
          reason: `${trap.selector} uses touch-action ${trap.action} at ${viewName}.`,
        }),
  );

  const swipeTargets =
    facts.targets.length > 0
      ? facts.targets
      : [{ selector: "body", index: -1, x: viewport.width / 2, y: viewport.height / 2, declared: false }];
  let target = swipeTargets[0] ?? { selector: "body", index: -1, x: viewport.width / 2, y: viewport.height / 2, declared: false };
  let before = 0;
  let after = 0;
  let trapped = false;
  for (const candidate of swipeTargets) {
    await scrollTargetIntoView(page, candidate.selector, candidate.index);
    const point = await targetPoint(page, candidate.selector, viewport, candidate.index);
    before = await settledScrollY(page);
    await swipeUp(page, point.x, point.y);
    after = await settledScrollY(page);
    const canScroll = await page.evaluate(() => {
      const view = globalThis as unknown as GateView;
      return view.scrollY + view.innerHeight < view.document.documentElement.scrollHeight - 2;
    });
    if (canScroll && after <= before + 1) {
      trapped = true;
      target = { ...candidate, x: point.x, y: point.y };
      break;
    }
    target = { ...candidate, x: point.x, y: point.y };
  }
  if (!trapped) {
    const landed = await landOnInPageScene(page);
    if (landed !== null) {
      await scrollTargetIntoView(page, landed.selector, landed.index);
      const point = await targetPoint(page, landed.selector, viewport, landed.index);
      before = await settledScrollY(page);
      await swipeUp(page, point.x, point.y);
      after = await settledScrollY(page);
      const canScroll = await page.evaluate(() => {
        const view = globalThis as unknown as GateView;
        return view.scrollY + view.innerHeight < view.document.documentElement.scrollHeight - 2;
      });
      if (canScroll && after <= before + 1) {
        trapped = true;
        target = { selector: landed.selector, index: landed.index, x: point.x, y: point.y, declared: false };
      }
    }
  }
  checks.push(
    trapped
      ? check({
          id: `swipe-${viewport.id}`,
          ruleId: "scroll-trap.swipe",
          status: "fail",
          level: "hard",
          required: true,
          viewport: viewName,
          selector: target.selector,
          measurement: { scrollBefore: before, scrollAfter: after },
          reason: `A vertical swipe over ${target.selector} left scrollY at ${after} at ${viewName}.`,
        })
      : check({
          id: `swipe-${viewport.id}`,
          ruleId: "scroll-trap.swipe",
          status: facts.canScroll ? "pass" : "not-applicable",
          level: "hard",
          required: true,
          viewport: viewName,
          selector: target.selector,
          measurement: { scrollBefore: before, scrollAfter: after },
          reason: facts.canScroll
            ? `A vertical swipe over ${swipeTargets.map((item) => item.selector).join(", ")} moved the page at ${viewName}.`
            : `The page cannot scroll further at ${viewName}.`,
        }),
  );

  const prevent = facts.nonPassive && trapped;
  checks.push(
    prevent || (facts.nonPassive && trap !== undefined)
      ? check({
          id: `prevent-${viewport.id}`,
          ruleId: "scroll-trap.prevent-default",
          status: "fail",
          level: "hard",
          required: true,
          viewport: viewName,
          selector: target.selector,
          measurement: { nonPassive: 1, scrollAfter: after },
          reason: `${target.selector} listens for vertical touch or wheel without passive and blocks scroll at ${viewName}.`,
        })
        : check({
            id: `prevent-${viewport.id}`,
            ruleId: "scroll-trap.prevent-default",
            status: "pass",
            level: "hard",
            required: true,
            viewport: viewName,
            reason: `Vertical movement is not cancelled at ${viewName}.`,
          }),
  );

  if (facts.nonPassive) {
    const blocked = await page.evaluate(() => {
      const view = globalThis as unknown as GateView;
      const nodes = view.document.querySelectorAll("canvas, video, .scene, [data-seam-clip]");
      for (let i = 0; i < nodes.length; i += 1) {
        const canvas = nodes[i];
        if (canvas === undefined) continue;
        const event = new view.Event("touchmove", { cancelable: true });
        canvas.dispatchEvent(event);
        const wheel = new view.Event("wheel", { cancelable: true });
        canvas.dispatchEvent(wheel);
        if (event.defaultPrevented || wheel.defaultPrevented) {
          const seam = canvas.getAttribute("data-seam-clip");
          return seam ? `video[data-seam-clip="${seam}"]` : canvas.id ? `#${canvas.id}` : canvas.tagName.toLowerCase();
        }
      }
      return "";
    });
    if (blocked !== "") {
      const existing = checks.find((item) => item.ruleId === "scroll-trap.prevent-default");
      if (existing !== undefined) {
        existing.status = "fail";
        existing.reason = `${blocked} calls preventDefault on vertical movement at ${viewName}.`;
        existing.selector = blocked;
      }
    }
  }

  const drag = facts.targets.find((item) => item.declared);
  if (drag !== undefined) {
    const y0 = await settledScrollY(page);
    await swipeUp(page, drag.x, drag.y);
    const y1 = await settledScrollY(page);
    const can = await page.evaluate(() => {
      const view = globalThis as unknown as GateView;
      return view.scrollY + view.innerHeight < view.document.documentElement.scrollHeight - 2;
    });
    checks.push(
      can && y1 <= y0 + 1
        ? check({
            id: `drag-${viewport.id}`,
            ruleId: "scroll-trap.vertical-on-drag",
            status: "fail",
            level: "hard",
            required: true,
            viewport: viewName,
            selector: drag.selector,
            measurement: { scrollBefore: y0, scrollAfter: y1 },
            reason: `Declared horizontal drag ${drag.selector} blocked vertical scroll at ${viewName}.`,
          })
        : check({
            id: `drag-${viewport.id}`,
            ruleId: "scroll-trap.vertical-on-drag",
            status: "pass",
            level: "hard",
            required: true,
            viewport: viewName,
            selector: drag.selector,
            reason: `Declared horizontal drag ${drag.selector} still allows vertical scroll at ${viewName}.`,
          }),
    );
  }

  const loose = facts.undeclared[0];
  if (loose !== undefined) {
    checks.push(
      check({
        id: `horizontal-${viewport.id}`,
        ruleId: "scroll-trap.horizontal-capture",
        status: "fail",
        level: "warn",
        required: false,
        viewport: viewName,
        selector: loose.selector,
        measurement: { touchAction: loose.action },
        reason: `${loose.selector} captures horizontal drag without a scene declaration at ${viewName}.`,
      }),
    );
  }

  return checks;
}

async function scrollTargetIntoView(page: Page, selector: string, index: number): Promise<void> {
  await page.evaluate(
    ({ sel, at }) => {
      const view = globalThis as unknown as GateView;
      const el =
        at >= 0
          ? (view.document.querySelectorAll("canvas, video, .scene, [data-scene], [data-horizontal-drag]")[at] ?? null)
          : view.document.querySelector(sel);
      el?.scrollIntoView({ block: "center", inline: "nearest" });
    },
    { sel: selector, at: index },
  );
}

async function targetPoint(
  page: Page,
  selector: string,
  viewport: { width: number; height: number },
  index: number,
): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ({ sel, at, width, height }) => {
      const view = globalThis as unknown as GateView;
      const el =
        at >= 0
          ? (view.document.querySelectorAll("canvas, video, .scene, [data-scene], [data-horizontal-drag]")[at] ?? null)
          : view.document.querySelector(sel);
      if (el === null) return { x: width / 2, y: height / 2 };
      const rect = el.getBoundingClientRect();
      return {
        x: Math.min(width - 8, Math.max(8, rect.left + rect.width / 2)),
        y: Math.min(height - 8, Math.max(8, rect.top + Math.min(rect.height / 2, 80))),
      };
    },
    { sel: selector, at: index, width: viewport.width, height: viewport.height },
  );
}

async function landOnInPageScene(page: Page): Promise<{ selector: string; index: number } | null> {
  return page.evaluate(() => {
    const view = globalThis as unknown as GateView;
    const links = view.document.querySelectorAll("nav a[href^='#'], a[href^='#']");
    for (let i = 0; i < links.length; i += 1) {
      const link = links[i];
      const href = link?.getAttribute("href") ?? "";
      const id = href.startsWith("#") ? href.slice(1) : "";
      if (id === "" || /skip/i.test(`${link?.className ?? ""} ${link?.textContent ?? ""}`)) continue;
      const target = view.document.getElementById(id);
      if (target === null) continue;
      target.scrollIntoView({ block: "start" });
      const seam = view.document.querySelector(`#${id} video, #${id} canvas, [data-seam="${id}"] video, video[data-seam-clip]`);
      if (seam === null) continue;
      const nodes = view.document.querySelectorAll("canvas, video, .scene, [data-scene], [data-horizontal-drag]");
      let index = -1;
      for (let n = 0; n < nodes.length; n += 1) {
        if (nodes[n] === seam) index = n;
      }
      const clip = seam.getAttribute("data-seam-clip");
      const selector = clip ? `video[data-seam-clip="${clip}"]` : seam.id ? `#${seam.id}` : seam.tagName.toLowerCase();
      return { selector, index };
    }
    return null;
  });
}

async function settledScrollY(page: Page): Promise<number> {
  let last = await page.evaluate(() => (globalThis as unknown as GateView).scrollY);
  for (let i = 0; i < 16; i += 1) {
    await page.waitForTimeout(40);
    const next = await page.evaluate(() => (globalThis as unknown as GateView).scrollY);
    if (Math.abs(next - last) < 1) return next;
    last = next;
  }
  return last;
}

async function swipeUp(page: Page, x: number, y: number): Promise<void> {
  const client = await page.context().newCDPSession(page);
  const startY = Math.min(y + 80, (page.viewportSize()?.height ?? 800) - 10);
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y: startY }],
  });
  for (let step = 1; step <= 6; step += 1) {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: startY - step * 24 }],
    });
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(50);
}
