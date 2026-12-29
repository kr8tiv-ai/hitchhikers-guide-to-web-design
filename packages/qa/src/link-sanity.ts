/**
 * Spec 036a Part 8. Primary actions, in-page anchors, and sections that
 * explain themselves. External links are checked for shape, not live reach.
 */

import type { Browser } from "playwright";
import { blockExternal, serveHtml, withDesignBrowser } from "./design-gate-browser.ts";
import { check, type DesignCheck, type DesignGateReport } from "./design-gate-status.ts";
import type { GateEl, GateView } from "./design-gate-view.ts";
import { checkLinks } from "./link-check.ts";

export interface LinkSanityOptions {
  assets?: Readonly<Record<string, Buffer | string>>;
  browser?: Browser;
  declaredSame?: readonly (readonly [string, string])[];
}

interface PrimaryAction {
  label: string;
  href: string;
  selector: string;
}

export async function inspectLinkSanityHtml(html: string, options: LinkSanityOptions = {}): Promise<DesignGateReport> {
  const site = await serveHtml(html, options.assets ?? {});
  const run = async (browser: Browser): Promise<DesignGateReport> => {
    const checks: DesignCheck[] = [];
    const links = await checkLinks(site.url, ["/"]);
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await context.newPage();
      await blockExternal(page);
      await page.goto(site.url, { waitUntil: "load" });
      const facts = await page.evaluate(() => {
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
          return cls ? `${el.tagName.toLowerCase()}.${cls}` : el.tagName.toLowerCase();
        };
        const primaries: PrimaryAction[] = list("a[data-primary], a.cta, button[data-primary]").map((el) => ({
          label: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
          href: el.tagName === "A" ? el.href : (el.getAttribute("href") ?? ""),
          selector: cssPath(el),
        }));
        const ids = list("[id]").map((el) => el.id);
        const dupes = ids.filter((id, index) => ids.indexOf(id) !== index);
        const anchors = list("a[href*='#']").map((el) => {
          const href = el.getAttribute("href") ?? "";
          const hash = href.includes("#") ? href.slice(href.indexOf("#") + 1) : "";
          const target = hash === "" ? null : doc.getElementById(hash);
          const heading = target?.querySelector("h1, h2, h3, h4, h5, h6") ?? null;
          const text = (target?.textContent ?? "").replace(/\s+/g, " ").trim();
          return {
            href,
            hash,
            selector: cssPath(el),
            exists: hash === "" || target !== null,
            heading: heading !== null,
            text,
          };
        });
        const externals = list("a[href^='http']").map((el) => ({
          href: el.href,
          selector: cssPath(el),
        }));
        return { primaries, dupes: [...new Set(dupes)], anchors, externals };

        interface PrimaryAction {
          label: string;
          href: string;
          selector: string;
        }
      });

      const declared = options.declaredSame ?? [];
      const byHref = new Map<string, PrimaryAction[]>();
      for (const action of facts.primaries) {
        const key = normalizeHref(action.href);
        const list = byHref.get(key) ?? [];
        list.push(action);
        byHref.set(key, list);
      }
      let duplicate: { href: string; a: PrimaryAction; b: PrimaryAction } | null = null;
      for (const [href, list] of byHref) {
        const labels = new Set(list.map((item) => item.label.toLowerCase()));
        if (list.length >= 2 && labels.size >= 2) {
          const allowed = declared.some((pair) => pair.includes(list[0]?.label ?? "") && pair.includes(list[1]?.label ?? ""));
          if (!allowed && list[0] !== undefined && list[1] !== undefined) {
            duplicate = { href, a: list[0], b: list[1] };
            break;
          }
        }
      }
      checks.push(
        duplicate === null
          ? check({
              id: "duplicate-primary",
              ruleId: "link.duplicate-primary",
              status: "pass",
              level: "hard",
              required: true,
              reason: "Visibly different primary actions go to different places.",
            })
          : check({
              id: "duplicate-primary",
              ruleId: "link.duplicate-primary",
              status: "fail",
              level: "hard",
              required: true,
              selector: `${duplicate.a.selector} ${duplicate.b.selector}`,
              measurement: { href: duplicate.href },
              reason: `${duplicate.a.label} and ${duplicate.b.label} both go to ${duplicate.href}.`,
            }),
      );

      const brokenPrimary = facts.primaries.find((action) => {
        const href = action.href;
        if (href.trim() === "" || href.startsWith("javascript:")) return true;
        if (links.broken.some((item) => href.includes(item) || item.includes(href))) return true;
        return false;
      });
      checks.push(
        brokenPrimary === undefined
          ? check({
              id: "primary-dest",
              ruleId: "link.primary-destination",
              status: "pass",
              level: "hard",
              required: true,
              reason: "Primary actions point at destinations that open.",
            })
          : check({
              id: "primary-dest",
              ruleId: "link.primary-destination",
              status: "fail",
              level: "hard",
              required: true,
              selector: brokenPrimary.selector,
              measurement: { href: brokenPrimary.href },
              reason: `${brokenPrimary.selector} goes to ${brokenPrimary.href}, which does not open.`,
            }),
      );

      const badAnchor = facts.anchors.find((item) => item.hash !== "" && (!item.exists || facts.dupes.includes(item.hash)));
      const missingId = facts.dupes[0];
      checks.push(
        badAnchor === undefined && missingId === undefined
          ? check({
              id: "anchor",
              ruleId: "link.anchor",
              status: "pass",
              level: "hard",
              required: true,
              reason: "In-page anchors land on a single existing id.",
            })
          : check({
              id: "anchor",
              ruleId: "link.anchor",
              status: "fail",
              level: "hard",
              required: true,
              selector: badAnchor?.selector ?? `#${missingId ?? ""}`,
              measurement: { hash: badAnchor?.hash ?? missingId ?? "", duplicate: missingId === undefined ? 0 : 1 },
              reason:
                missingId !== undefined
                  ? `Id ${missingId} is duplicated.`
                  : `${badAnchor?.selector ?? "a"} points at missing id ${badAnchor?.hash ?? ""}.`,
            }),
      );

      if (badAnchor === undefined && missingId === undefined) {
        const deep = facts.anchors.find((item) => item.hash !== "" && item.exists);
        if (deep !== undefined) {
          await page.goto(`${site.url}#${deep.hash}`, { waitUntil: "load" });
          const landed = await page.evaluate((id) => {
            const view = globalThis as unknown as GateView;
            const target = view.document.getElementById(id);
            if (target === null) return false;
            const rect = target.getBoundingClientRect();
            return rect.bottom > 0 && rect.top < view.innerHeight;
          }, deep.hash);
          await page.goBack().catch(() => undefined);
          if (!landed) {
            checks.push(
              check({
                id: "anchor-land",
                ruleId: "link.anchor",
                status: "fail",
                level: "hard",
                required: true,
                selector: `#${deep.hash}`,
                reason: `Deep link #${deep.hash} does not land on its target.`,
              }),
            );
          }
        }
      }

      const silent = facts.anchors.find((item) => item.exists && item.hash !== "" && !item.heading && item.text.length < 8);
      checks.push(
        silent === undefined
          ? check({
              id: "section-explains",
              ruleId: "link.section-explains",
              status: "pass",
              level: "warn",
              required: false,
              reason: "Linked sections have a heading or meaningful text.",
            })
          : check({
              id: "section-explains",
              ruleId: "link.section-explains",
              status: "fail",
              level: "warn",
              required: false,
              selector: `#${silent.hash}`,
              measurement: { textLength: silent.text.length },
              reason: `#${silent.hash} has no heading and no meaningful text.`,
            }),
      );

      for (const external of facts.externals) {
        const wellFormed = isWellFormedExternal(external.href);
        checks.push(
          check({
            id: `external-${external.selector}`,
            ruleId: "link.external-shape",
            status: wellFormed ? "pass" : "fail",
            level: "hard",
            required: true,
            selector: external.selector,
            measurement: { href: external.href },
            reason: wellFormed
              ? `${external.href} is a well-formed external link.`
              : `${external.href} is not a usable external link.`,
          }),
        );
      }
    } finally {
      await context.close();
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

function normalizeHref(href: string): string {
  try {
    const url = new URL(href);
    url.hash = "";
    return url.href.replace(/\/$/, "");
  } catch {
    return href.trim();
  }
}

function isWellFormedExternal(href: string): boolean {
  try {
    const url = new URL(href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (/example\.(com|org|net)$/i.test(url.hostname) && /placeholder|todo|your-/i.test(href)) return false;
    if (href.includes("TODO") || href.includes("placeholder")) return false;
    return url.hostname.length > 0;
  } catch {
    return false;
  }
}
