/**
 * Console-error and failed-request gate (prompt 126).
 *
 * Zero console errors and zero failed requests, at 375, 768, 1440, and 1920.
 * A navigation crash counts as both, so a dead preview cannot pass.
 *
 * Chrome requests the linked icon after the load event. Network idle can
 * settle before that request starts, especially on Windows. Later widths can
 * also skip a cached icon. The gate waits until every same-origin icon URL
 * has a response or a failed request. If Chrome never asks for a declared
 * icon, the gate requests that URL itself so a missing /favicon.svg still
 * fails.
 */

import type { Browser, Page } from "playwright";
import { REVIEW_WIDTHS } from "./screenshots.ts";
import { withChromium } from "./playwright-opener.ts";

export interface ConsoleGateResult {
  errors: number;
  failedRequests: number;
  pass: boolean;
  details?: string[];
}

const ICON_SELECTOR =
  'link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]';
const ICON_WAIT_MS = 1_500;

function sameOrigin(pageUrl: string, requestUrl: string): boolean {
  try {
    return new URL(requestUrl).origin === new URL(pageUrl).origin;
  } catch {
    return false;
  }
}

function canonicalUrl(value: string): string {
  try {
    const parsed = new URL(value);
    parsed.hash = "";
    return parsed.href;
  } catch {
    return value;
  }
}

async function linkedIconUrls(page: Page, pageUrl: string): Promise<string[]> {
  const hrefs = await page
    .$$eval(ICON_SELECTOR, (nodes) =>
      nodes.map((node) => ("href" in node && typeof node.href === "string" ? node.href : "")).filter((href) => href.length > 0),
    )
    .catch(() => [] as string[]);
  return [...new Set(hrefs.map(canonicalUrl).filter((href) => sameOrigin(pageUrl, href)))];
}

async function waitForObservedIcons(page: Page, icons: string[], observed: Set<string>): Promise<void> {
  const deadline = Date.now() + ICON_WAIT_MS;
  while (icons.some((href) => !observed.has(href)) && Date.now() < deadline) {
    const remaining = Math.max(1, deadline - Date.now());
    await Promise.race([
      page.waitForEvent("response", { timeout: remaining }).catch(() => undefined),
      page.waitForEvent("requestfailed", { timeout: remaining }).catch(() => undefined),
    ]);
  }
}

async function measure(browser: Browser, url: string): Promise<ConsoleGateResult> {
  let errors = 0;
  let failedRequests = 0;
  const details: string[] = [];
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    for (const width of REVIEW_WIDTHS) {
      const page = await context.newPage();
      const observed = new Set<string>();
      page.on("console", (message) => {
        if (message.type() !== "error") return;
        errors += 1;
        const where = message.location().url;
        details.push(where.length > 0 ? `${message.text()} ${where}` : message.text());
      });
      page.on("pageerror", (error) => {
        errors += 1;
        details.push(error.message);
      });
      page.on("requestfailed", (request) => {
        observed.add(canonicalUrl(request.url()));
        if (!sameOrigin(url, request.url())) return;
        failedRequests += 1;
        const reason = request.failure()?.errorText ?? "request failed";
        details.push(`${reason} ${request.url()}`);
      });
      page.on("response", (response) => {
        observed.add(canonicalUrl(response.url()));
        if (response.status() < 400 || !sameOrigin(url, response.url())) return;
        failedRequests += 1;
        details.push(`${response.status()} ${response.url()}`);
      });
      try {
        await page.setViewportSize({ width, height: width < 768 ? 812 : 900 });
        const response = await page.goto(url, { waitUntil: "load", timeout: 8_000 });
        if (response === null || response.status() >= 400) {
          failedRequests += 1;
          errors += 1;
          details.push(`Navigation failed at ${width}px.`);
        }
        await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
        const icons = await linkedIconUrls(page, url);
        await waitForObservedIcons(page, icons, observed);
        for (const href of icons) {
          if (observed.has(href)) continue;
          try {
            const probe = await page.request.get(href, { timeout: 8_000 });
            observed.add(href);
            if (probe.status() >= 400 && sameOrigin(url, href)) {
              failedRequests += 1;
              details.push(`${probe.status()} ${href}`);
            }
          } catch {
            failedRequests += 1;
            details.push(`request failed ${href}`);
          }
        }
      } catch {
        errors += 1;
        failedRequests += 1;
        details.push(`Navigation failed at ${width}px.`);
      }
      await page.close();
    }
  } finally {
    await context.close();
  }
  return { errors, failedRequests, pass: errors === 0 && failedRequests === 0, details };
}

export async function runConsoleGate(url: string): Promise<ConsoleGateResult> {
  try {
    return await withChromium((browser) => measure(browser, url));
  } catch {
    return { errors: 1, failedRequests: 1, pass: false, details: ["Console gate failed closed."] };
  }
}
