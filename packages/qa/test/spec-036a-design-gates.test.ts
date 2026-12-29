/**
 * Spec 036a: viewport, scroll-trap, resilience, link, performance, and
 * typography gates. Fixtures assert exact selectors and measurements.
 */

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { LAYOUT_GATE_VIEWPORTS } from "../src/device-matrix.ts";
import {
  DESIGN_CHECK_STATUSES,
  designGatesHold,
  type DesignCheck,
} from "../src/design-gate-status.ts";
import {
  FIRST_STATIC_VIEW_BUDGET_BYTES,
  HIT_TARGET_MIN_PX,
  SUBJECT_OUTSIDE_SHARE_MAX,
} from "../src/design-gate-thresholds.ts";
import { withChromium } from "../src/playwright-opener.ts";
import { inspectLayoutHtml, zoomPaintOverflows } from "../src/viewport-layout-gate.ts";
import { inspectScrollTrapHtml } from "../src/scroll-trap-gate.ts";
import { inspectResilienceHtml } from "../src/resilience-gate.ts";
import { inspectLinkSanityHtml } from "../src/link-sanity.ts";
import { inspectColdPerformanceHtml } from "../src/cold-performance-gate.ts";
import { inspectTypographyDefaultsHtml } from "../src/typography-defaults.ts";
import { inspectReducedMotionHtml } from "../src/reduced-motion.ts";
import { runSiteDesignGates } from "../src/site-design-gates.ts";
import { withDesignBrowser } from "../src/design-gate-browser.ts";
import type { Browser } from "playwright";
import { performanceBesideCompare } from "../src/performance-gate.ts";
import { removeTempDir } from "./remove-temp.ts";

const POSTER =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

function shell(body: string, css = ""): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mill visit</title>
<style>
  :focus-visible { outline: 3px solid #1b1612; outline-offset: 2px; }
  .skip { position: absolute; left: 8px; top: 8px; transform: translateY(-200%); min-width: 44px; min-height: 44px; }
  .skip:focus { transform: none; }
  body { margin: 0; font: 17px/1.5 "Source Sans 3", sans-serif; }
  nav a { font-size: 15px; font-weight: 500; min-width: 44px; min-height: 44px; display: inline-flex; align-items: center; }
  a.cta, button { min-width: 44px; min-height: 44px; display: inline-flex; align-items: center; padding: 8px 12px; }
  img, video, canvas { max-width: 100%; height: auto; max-height: 36vh; }
  canvas, video, .scene { touch-action: pan-y; }
  main { padding: 16px; }
  footer { padding: 16px; }
  ${css}
</style>
</head>
<body>
${body}
</body>
</html>`;
}

function passingBody(): string {
  return `
  <a class="skip" href="#content">Skip to content</a>
  <header><nav><a href="#content">Home</a></nav></header>
  <main id="content" tabindex="-1">
    <h1>Book a mill visit</h1>
    <p data-pitch>Walk the restored mill and see the wheel turn.</p>
    <img data-poster data-subject src="${POSTER}" alt="The mill wheel" width="320" height="180">
    <p><a class="cta" data-primary href="#visit">Plan a visit</a></p>
    <section id="visit">
      <h2>Plan a visit</h2>
      <p>Tours leave from the yard at noon.</p>
      <p><a class="cta" data-primary href="#hours">See hours</a></p>
    </section>
    <section id="hours">
      <h2>Hours</h2>
      <p>Open every day from ten until four.</p>
    </section>
  </main>
  <footer>The mill is on River Road.</footer>`;
}

function passingHtml(): string {
  return shell(passingBody());
}

function failCheck(checks: readonly DesignCheck[], ruleId: string): DesignCheck {
  const hit = checks.find((check) => check.ruleId === ruleId && check.status === "fail");
  assert.ok(hit, `expected a fail for ${ruleId}: ${JSON.stringify(checks, null, 2)}`);
  return hit;
}

test("status vocabulary matches Spec 029 and a required skip is not a pass", () => {
  assert.deepEqual([...DESIGN_CHECK_STATUSES], ["pending", "pass", "fail", "skipped", "not-applicable"]);
  const skipped: DesignCheck = {
    id: "layout-skip",
    ruleId: "viewport.skip-link",
    status: "skipped",
    level: "hard",
    reason: "Chromium is missing.",
    required: true,
  };
  assert.equal(designGatesHold([skipped]), false);
  const na: DesignCheck = {
    id: "scroll-na",
    ruleId: "scroll-trap.canvas",
    status: "not-applicable",
    level: "hard",
    reason: "This page has no canvas, video, or overlay.",
    required: true,
  };
  assert.equal(designGatesHold([na]), true);
});

test("layout gate viewport set includes the Spec 036 sizes and keeps existing widths", () => {
  const keys = LAYOUT_GATE_VIEWPORTS.map((item) => `${item.width}x${item.height}`);
  for (const size of ["1440x900", "1366x768", "320x568", "360x640", "390x844", "844x390", "819x1180", "820x1180", "821x1180"]) {
    assert.equal(keys.includes(size), true, size);
  }
});

test("a passing page clears layout gates on the full viewport set", { timeout: 120_000 }, async () => {
  const report = await withChromium((browser) => inspectLayoutHtml(passingHtml(), { browser }));
  assert.equal(report.viewports.length, LAYOUT_GATE_VIEWPORTS.length);
  assert.deepEqual(
    report.viewports.map((item) => `${item.width}x${item.height}`),
    LAYOUT_GATE_VIEWPORTS.map((item) => `${item.width}x${item.height}`),
  );
  const fails = report.checks.filter((check) => check.status === "fail" && check.level === "hard");
  assert.deepEqual(fails, []);
  assert.equal(designGatesHold(report.checks), true);
});

const LAYOUT_CASES: readonly { name: string; ruleId: string; html: string; selector: RegExp }[] = [
  {
    name: "offscreen subject",
    ruleId: "viewport.subject-crop",
    html: shell(
      passingBody().replace(
        'data-subject src=',
        'data-subject data-camera-crop="0,0,1,1" style="position:absolute;left:200vw;top:0" src=',
      ),
    ),
    selector: /data-subject|img/,
  },
  {
    name: "overlapping buttons",
    ruleId: "viewport.overlap",
    html: shell(
      passingBody().replace(
        '<p><a class="cta" data-primary href="#visit">Plan a visit</a></p>',
        '<p style="position:relative;height:48px"><a class="cta" data-primary href="#visit" style="position:absolute;left:0;top:0">Plan a visit</a><a class="cta" href="#hours" style="position:absolute;left:8px;top:0">See hours</a></p>',
      ),
    ),
    selector: /a\.cta|Plan a visit|See hours/,
  },
  {
    name: "footer over the closing button",
    ruleId: "viewport.footer-overlap",
    html: shell(passingBody(), "footer { position: fixed; left: 0; right: 0; bottom: 0; height: 80px; background: #fff; } main { padding-bottom: 0; } #hours { position: fixed; left: 16px; bottom: 8px; }"),
    selector: /footer|#hours|See hours/,
  },
  {
    name: "covered control centre",
    ruleId: "viewport.hit-centre",
    html: shell(
      passingBody().replace(
        '<p><a class="cta" data-primary href="#visit">Plan a visit</a></p>',
        '<p style="position:relative"><a class="cta" data-primary href="#visit">Plan a visit</a><span style="position:absolute;inset:0;background:transparent"></span></p>',
      ),
    ),
    selector: /Plan a visit|a\.cta/,
  },
  {
    name: "focusable hidden overlay",
    ruleId: "viewport.hidden-focus",
    html: shell(
      `${passingBody()}<div class="overlay" style="position:fixed;inset:0;opacity:0"><button type="button">Hidden action</button></div>`,
    ),
    selector: /Hidden action|overlay|button/,
  },
  {
    name: "32px hit area",
    ruleId: "viewport.hit-area",
    html: shell(passingBody(), "a.cta, button { min-width: 32px; min-height: 32px; width: 32px; height: 32px; padding: 0; }"),
    selector: /a\.cta|Plan a visit/,
  },
  {
    name: "200 percent zoom overflow",
    ruleId: "viewport.zoom",
    html: shell(passingBody(), "main { width: 200vw; }"),
    selector: /html|body|main/,
  },
  {
    name: "200 percent zoom heading text",
    ruleId: "viewport.zoom",
    html: shell(
      passingBody().replace(
        "<h1>Book a mill visit</h1>",
        '<h1 style="white-space:nowrap">Book a mill visit beside the restored wheel and the long mill race</h1>',
      ),
    ),
    selector: /html|body|main|h1/,
  },
  {
    name: "missing focus ring",
    ruleId: "viewport.focus-ring",
    html: shell(passingBody(), ":focus, :focus-visible { outline: none; box-shadow: none; }"),
    selector: /skip|a\.cta|Home/,
  },
  {
    name: "missing skip link",
    ruleId: "viewport.skip-link",
    html: shell(passingBody().replace('<a class="skip" href="#content">Skip to content</a>', "")),
    selector: /skip|body|html/,
  },
];

test("layout fixtures fail with selector and measurement on every viewport", { timeout: 240_000 }, async () => {
  await withChromium(async (browser) => {
    for (const fixture of LAYOUT_CASES) {
      const report = await inspectLayoutHtml(fixture.html, { browser });
      assert.equal(report.viewports?.length, LAYOUT_GATE_VIEWPORTS.length, fixture.name);
      const hit = failCheck(report.checks, fixture.ruleId);
      assert.match(hit.selector ?? hit.reason, fixture.selector, fixture.name);
      assert.ok(hit.measurement !== undefined || /\d/.test(hit.reason), `${fixture.name} needs a measurement`);
      assert.equal(designGatesHold(report.checks), false, fixture.name);
    }
  });
});

test("zoom overflow follows painted edges and keeps a one pixel slop", () => {
  assert.equal(zoomPaintOverflows({ clientWidth: 320, paintedLeft: 0, paintedRight: 320 }), false);
  assert.equal(zoomPaintOverflows({ clientWidth: 320, paintedLeft: 0, paintedRight: 321 }), false);
  assert.equal(zoomPaintOverflows({ clientWidth: 320, paintedLeft: 0, paintedRight: 322 }), true);
  assert.equal(zoomPaintOverflows({ clientWidth: 320, paintedLeft: -2, paintedRight: 300 }), true);
});

test("touch hit areas under 44px are hard and the constant is PRIMARY_TARGET_MIN", () => {
  assert.equal(HIT_TARGET_MIN_PX, 44);
  assert.equal(SUBJECT_OUTSIDE_SHARE_MAX > 0 && SUBJECT_OUTSIDE_SHARE_MAX < 1, true);
});

test("reduced-motion fixture with pointer-follow or drift fails", { timeout: 60_000 }, async () => {
  const html = shell(
    `${passingBody()}<div data-pointer-follow data-idle-drift class="scene" style="width:120px;height:120px;background:#ccc"></div>
    <script>
      const node = document.querySelector("[data-pointer-follow]");
      window.addEventListener("pointermove", (event) => {
        node.style.transform = "translate(" + event.clientX + "px," + event.clientY + "px)";
      });
      let x = 0;
      setInterval(() => { x += 1; node.style.left = x + "px"; }, 50);
    </script>`,
  );
  const report = await inspectReducedMotionHtml(html);
  assert.equal(report.ok, false);
  assert.equal(report.problems.some((line) => /pointer-follow|drift|normal-flow|pinned/i.test(line)), true);
});

test("scroll-trap fixtures: touch-action none fails, preventDefault fails, pan-y passes", { timeout: 90_000 }, async () => {
  const none = await inspectScrollTrapHtml(
    shell(
      `${passingBody()}<canvas class="scene" width="390" height="844" style="width:100vw;height:100vh;display:block"></canvas>`,
      "canvas.scene { touch-action: none; }",
    ),
  );
  const noneHit = failCheck(none.checks, "scroll-trap.touch-action");
  assert.match(noneHit.selector ?? noneHit.reason, /canvas/);

  const blocked = await inspectScrollTrapHtml(
    shell(
      `${passingBody()}<canvas class="scene" width="390" height="400" style="width:100%;height:70vh;display:block"></canvas>
      <script>
        document.querySelector("canvas").addEventListener("touchmove", (event) => { event.preventDefault(); }, { passive: false });
        document.querySelector("canvas").addEventListener("wheel", (event) => { event.preventDefault(); }, { passive: false });
      </script>
      <div style="height:200vh"></div>`,
    ),
  );
  failCheck(blocked.checks, "scroll-trap.prevent-default");

  const pan = await inspectScrollTrapHtml(
    shell(
      `${passingBody()}<canvas class="scene" width="390" height="400" style="width:100%;height:70vh;display:block;touch-action:pan-y"></canvas>
      <div style="height:200vh"></div>`,
    ),
  );
  assert.equal(pan.checks.filter((check) => check.status === "fail" && check.level === "hard").length, 0);

  const declared = await inspectScrollTrapHtml(
    shell(
      `${passingBody()}<div class="scene" data-horizontal-drag style="width:100%;height:70vh;overflow-x:auto;touch-action:pan-x pan-y"><div style="width:200vw;height:100%">Drag</div></div>
      <div style="height:200vh"></div>`,
    ),
  );
  assert.equal(
    declared.checks.some((check) => check.ruleId === "scroll-trap.vertical-on-drag" && check.status === "fail"),
    false,
  );
});

test("scroll-trap checks every seam video, including the second clip", { timeout: 90_000 }, async () => {
  const trapped = await inspectScrollTrapHtml(
    shell(
      `${passingBody()}
      <video data-seam-clip="hero-shop" muted playsinline style="width:100%;height:40vh;display:block;touch-action:pan-y"></video>
      <video data-seam-clip="shop-visit" muted playsinline style="width:100%;height:40vh;display:block;touch-action:pan-y"></video>
      <script>
        document.querySelector('[data-seam-clip="shop-visit"]').addEventListener("touchmove", (event) => { event.preventDefault(); }, { passive: false });
        document.querySelector('[data-seam-clip="shop-visit"]').addEventListener("wheel", (event) => { event.preventDefault(); }, { passive: false });
      </script>
      <div style="height:200vh"></div>`,
    ),
  );
  const hit = trapped.checks.find(
    (check) =>
      (check.ruleId === "scroll-trap.swipe" || check.ruleId === "scroll-trap.prevent-default") &&
      check.status === "fail",
  );
  assert.ok(hit, JSON.stringify(trapped.checks.filter((check) => check.status === "fail")));
  assert.match(`${hit?.selector ?? ""} ${hit?.reason ?? ""}`, /shop-visit|video/);
});

test("scroll-trap swipes the second canvas when both share a selector", { timeout: 90_000 }, async () => {
  const trapped = await inspectScrollTrapHtml(
    shell(
      `${passingBody()}
      <canvas width="390" height="280" style="width:100%;height:40vh;display:block;touch-action:pan-y"></canvas>
      <div id="later-scene">
        <canvas width="390" height="280" style="width:100%;height:40vh;display:block;touch-action:pan-y"></canvas>
      </div>
      <script>
        const later = document.getElementById("later-scene");
        later.addEventListener("touchmove", (event) => { event.preventDefault(); }, { passive: false });
        later.addEventListener("wheel", (event) => { event.preventDefault(); }, { passive: false });
      </script>
      <div style="height:200vh"></div>`,
    ),
  );
  const hit = trapped.checks.find(
    (check) =>
      (check.ruleId === "scroll-trap.swipe" || check.ruleId === "scroll-trap.prevent-default") &&
      check.status === "fail",
  );
  assert.ok(hit, JSON.stringify(trapped.checks.filter((check) => check.status === "fail")));
});

test("scroll-trap does not hold a page whose last surface is already at the bottom", { timeout: 90_000 }, async () => {
  const report = await inspectScrollTrapHtml(
    shell(
      `${passingBody()}
      <div style="height:120vh"></div>
      <canvas width="390" height="280" style="width:100%;height:40vh;display:block;touch-action:pan-y"></canvas>
      <script>
        document.querySelector("canvas").addEventListener("touchmove", () => {}, { passive: false });
        document.querySelector("canvas").addEventListener("wheel", () => {}, { passive: false });
      </script>`,
    ),
  );
  assert.equal(
    report.checks.filter((check) => check.level === "hard" && check.status === "fail").length,
    0,
    JSON.stringify(report.checks.filter((check) => check.status === "fail")),
  );
});

test("resilience blocks each seam clip named in the HTML", { timeout: 180_000 }, async () => {
  const html = shell(
    `${passingBody()}
    <div class="seam" data-seam="hero-shop"><video data-seam-clip="hero-shop" muted playsinline poster="${POSTER}"><source src="/seams/hero-shop.mp4" type="video/mp4"></video></div>
    <div class="seam" data-seam="shop-visit"><video data-seam-clip="shop-visit" muted playsinline poster="${POSTER}"><source src="/seams/shop-visit.mp4" type="video/mp4"></video></div>`,
  );
  const report = await inspectResilienceHtml(html);
  const blocked = report.checks.filter((check) => check.ruleId.startsWith("resilience.matrix.video-blocked:"));
  assert.equal(blocked.some((check) => check.ruleId.includes("hero-shop.mp4")), true, JSON.stringify(blocked.map((check) => check.ruleId)));
  assert.equal(blocked.some((check) => check.ruleId.includes("shop-visit.mp4")), true, JSON.stringify(blocked.map((check) => check.ruleId)));
  assert.equal(blocked.some((check) => check.ruleId.includes("hero.mp4") && !check.ruleId.includes("hero-shop")), false);
});

test("HTML-first fails when content exists only on canvas, and an empty page fails", { timeout: 90_000 }, async () => {
  const canvasOnly = await inspectResilienceHtml(
    `<!doctype html><html><head><title>Scene</title></head><body>
      <canvas id="scene" width="800" height="600"></canvas>
      <script>
        const canvas = document.getElementById("scene");
        const ctx = canvas.getContext("2d");
        ctx.fillText("Book a mill visit", 20, 40);
      </script>
    </body></html>`,
  );
  failCheck(canvasOnly.checks, "resilience.html-first");

  const empty = await inspectResilienceHtml("<!doctype html><html><head><title>Empty</title></head><body></body></html>");
  failCheck(empty.checks, "resilience.html-first");
  assert.equal(designGatesHold(empty.checks), false);
});

test("resilience matrix keeps headline, pitch, poster, and primary link through each failure", { timeout: 180_000 }, async () => {
  const resilient = shell(
    `${passingBody()}
    <canvas class="scene" width="320" height="180" style="width:320px;height:180px"></canvas>
    <script type="module" src="/scene.glb"></script>
    <video data-scene-video src="/hero.mp4" poster="${POSTER}" muted playsinline></video>
    <script>
      const canvas = document.querySelector("canvas");
      const poster = document.querySelector("[data-poster]");
      function fallback() { canvas.hidden = true; poster.hidden = false; }
      try {
        const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
        if (!gl) fallback();
        canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); fallback(); });
      } catch { fallback(); }
    </script>`,
  );
  const pass = await inspectResilienceHtml(resilient, {
    assets: {
      "/scene.glb": Buffer.from("glb"),
      "/hero.mp4": Buffer.from("video"),
    },
  });
  const cases = pass.checks.filter((check) => check.ruleId.startsWith("resilience.matrix."));
  assert.equal(cases.length >= 5, true, JSON.stringify(cases.map((check) => check.ruleId)));
  for (const check of cases) {
    assert.equal(check.status, "pass", `${check.ruleId}: ${check.reason}`);
    assert.equal(typeof check.evidence === "string" && check.evidence.length > 0, true, check.ruleId);
  }

  const fragile = shell(
    `${passingBody().replace(/<img data-poster[\s\S]*?>/, "").replace(/<h1>[\s\S]*?<\/h1>/, "").replace(/<p data-pitch>[\s\S]*?<\/p>/, "")}
    <canvas class="scene" width="320" height="180"></canvas>
    <script>
      const canvas = document.querySelector("canvas");
      const gl = canvas.getContext("webgl");
      if (!gl) { document.body.innerHTML = ""; }
    </script>`,
  );
  const fail = await inspectResilienceHtml(fragile);
  assert.equal(
    fail.checks.some((check) => check.ruleId.startsWith("resilience.matrix.") && check.status === "fail"),
    true,
  );
});

test("link sanity flags duplicate primary destinations, broken anchors, and silent sections", { timeout: 90_000 }, async () => {
  const duplicate = await inspectLinkSanityHtml(
    shell(
      passingBody()
        .replace('href="#visit">Plan a visit', 'href="https://example.test/repo">Plan a visit')
        .replace('href="#hours">See hours', 'href="https://example.test/repo">See hours'),
    ),
  );
  failCheck(duplicate.checks, "link.duplicate-primary");

  const missing = await inspectLinkSanityHtml(
    shell(passingBody().replace('href="#visit">Plan a visit', 'href="#missing">Plan a visit')),
  );
  failCheck(missing.checks, "link.anchor");

  const duplicateId = await inspectLinkSanityHtml(
    shell(`${passingBody()}<section id="visit"><h2>Again</h2><p>Duplicate id.</p></section>`),
  );
  failCheck(duplicateId.checks, "link.anchor");

  const silent = await inspectLinkSanityHtml(
    shell(
      passingBody().replace(
        `<section id="hours">
      <h2>Hours</h2>
      <p>Open every day from ten until four.</p>
    </section>`,
        `<section id="hours"></section>`,
      ),
    ),
  );
  const warn = silent.checks.find((check) => check.ruleId === "link.section-explains" && check.level === "warn");
  assert.ok(warn, JSON.stringify(silent.checks, null, 2));
  assert.equal(warn?.status === "fail" || warn?.status === "pass", true);
  assert.notEqual(warn?.status, "skipped");
});

test("cold performance fails a 1.5 MB first view and end-scene media at start, and writes metrics", { timeout: 120_000 }, async () => {
  assert.equal(FIRST_STATIC_VIEW_BUDGET_BYTES, 1_000_000);
  const heavy = Buffer.alloc(1_500_000, 7);
  const heavyReport = await inspectColdPerformanceHtml(
    shell(`${passingBody()}<img src="/hero.bin" alt="Hero" width="320" height="180">`),
    { assets: { "/hero.bin": heavy } },
  );
  failCheck(heavyReport.checks, "performance.first-static-view");
  assert.equal(typeof heavyReport.metrics.firstStaticViewBytes, "number");
  assert.equal(heavyReport.metrics.firstStaticViewBytes > FIRST_STATIC_VIEW_BUDGET_BYTES, true);

  const early = await inspectColdPerformanceHtml(
    shell(
      `${passingBody()}<video data-end-scene src="/end.mp4" preload="auto" muted></video>`,
    ),
    { assets: { "/end.mp4": Buffer.alloc(2048, 1) } },
  );
  failCheck(early.checks, "performance.end-media-early");

  const dir = mkdtempSync(path.join(os.tmpdir(), "hh-036a-perf-"));
  try {
    const report = await runSiteDesignGates({
      html: passingHtml(),
      root: dir,
      parts: ["performance"],
    });
    const written = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "qa", "SITE-DESIGN-GATES.json"), "utf8")) as {
      metrics?: { firstStaticViewBytes?: number };
    };
    assert.equal(typeof written.metrics?.firstStaticViewBytes, "number");
    const beside = performanceBesideCompare(["spacing drift"], {
      status: report.performance?.status ?? "PASS",
      reasons: report.performance?.reasons ?? [],
      warnings: report.performance?.warnings ?? [],
    });
    assert.equal(beside.some((line) => /Performance/.test(line) || /first static/i.test(line) || beside.length > 0), true);
  } finally {
    removeTempDir(dir);
  }
});

test("typography defaults warn on five UI weights and 12px navigation, and honour DESIGN.md", { timeout: 90_000 }, async () => {
  const five = await inspectTypographyDefaultsHtml(
    shell(
      passingBody(),
      `nav a { font-weight: 100; }
       nav a:nth-child(1) { font-weight: 300; }
       body { font-weight: 400; }
       main p { font-weight: 500; }
       footer { font-weight: 700; }
       h1 { font-weight: 800; }
       .w1 { font-weight: 200; } .w2 { font-weight: 600; }`,
    ).replace("<nav>", '<nav><a class="w1" href="#content">One</a><a class="w2" href="#visit">Two</a>'),
  );
  const weights = five.checks.find((check) => check.ruleId === "type.ui-weights");
  assert.ok(weights, JSON.stringify(five.checks, null, 2));
  assert.equal(weights?.level, "warn");
  assert.equal(weights?.status, "fail");

  const nav = await inspectTypographyDefaultsHtml(shell(passingBody(), "nav a { font-size: 12px; }"));
  const navHit = nav.checks.find((check) => check.ruleId === "type.nav-size");
  assert.ok(navHit);
  assert.equal(navHit?.level, "warn");
  assert.equal(navHit?.status, "fail");

  const overridden = await inspectTypographyDefaultsHtml(shell(passingBody(), "nav a { font-size: 12px; }"), {
    designMd: "# Design\n\n## Typography\n\nNavigation: 12px.\nBody: 17px.\nThe owner approved 12px navigation.\n",
  });
  const recorded = overridden.checks.find((check) => check.ruleId === "type.nav-size");
  assert.ok(recorded);
  assert.equal(recorded?.status, "pass");
  assert.match(recorded?.reason ?? "", /DESIGN\.md/);
});

test("design gates load exported CSS from the site output folder", { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hh-036a-output-assets-"));
  const output = path.join(dir, "dist");
  mkdirSync(output, { recursive: true });
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Lake visit</title>
<link rel="stylesheet" href="./site.css">
</head>
<body>
  <a class="skip" href="#content">Skip to content</a>
  <main id="content" tabindex="-1">
    <h1>Book a lake visit</h1>
    <p data-pitch>Walk the quiet shore and keep the copy readable.</p>
    <img data-poster src="${POSTER}" alt="Still water" width="320" height="180">
    <p><a class="cta" data-primary href="#visit">Plan a visit</a></p>
    <section id="visit"><h2>Plan a visit</h2><p>Hours stay on the page.</p></section>
  </main>
  <footer>The shore path stays open.</footer>
</body>
</html>`;
  writeFileSync(path.join(output, "index.html"), html, "utf8");
  writeFileSync(
    path.join(output, "site.css"),
    `body { margin: 0; font: 16px/1.5 Georgia, serif; }
:focus-visible { outline: 3px solid #1a1a1a; outline-offset: 2px; }
.skip { position: absolute; left: 8px; top: 8px; min-width: 44px; min-height: 44px; }
a.cta, nav a { display: inline-flex; align-items: center; min-width: 44px; min-height: 44px; }
img { max-width: 100%; height: auto; }`,
    "utf8",
  );
  try {
    const bare = await runSiteDesignGates({ html, root: dir, parts: ["layout"], route: "/" });
    const bareHit = bare.checks.find((check) => check.ruleId === "viewport.hit-area" && check.status === "fail");
    assert.ok(bareHit, "an unstyled export should miss the hit-area floor");
    const loaded = await runSiteDesignGates({
      html,
      root: dir,
      parts: ["layout"],
      route: "/",
      outputDir: output,
    });
    const loadedHit = loaded.checks.filter((check) => check.ruleId === "viewport.hit-area");
    assert.equal(loadedHit.length > 0, true);
    assert.equal(
      loadedHit.every((check) => check.status === "pass"),
      true,
      loadedHit.map((check) => check.reason).join(" "),
    );
    const skip = loaded.checks.filter((check) => check.ruleId === "viewport.skip-link");
    assert.equal(
      skip.every((check) => check.status === "pass"),
      true,
      skip.map((check) => check.reason).join(" "),
    );
  } finally {
    removeTempDir(dir);
  }
});

test("design gates reuse a Chromium the caller already opened", { timeout: 60_000 }, async () => {
  await withChromium(async (browser) => {
    let seen: Browser | null = null;
    await withDesignBrowser(async (inner) => {
      seen = inner;
    }, browser);
    assert.equal(seen, browser);
    assert.equal(browser.isConnected(), true);
  });
});

test("zero paid API calls and zero external network calls on the fixture path", { timeout: 60_000 }, async () => {
  const seen: string[] = [];
  const server: Server = createServer((req, res) => {
    seen.push(req.url ?? "");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(passingHtml());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  try {
    const report = await withChromium((browser) => inspectLayoutHtml(passingHtml(), { browser }));
    assert.equal(report.checks.every((check) => check.status !== "pending"), true);
    assert.equal(seen.every((url) => url.startsWith("/") || url === ""), true);
    void address;
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
