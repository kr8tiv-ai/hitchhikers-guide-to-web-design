/**
 * Spec 019: mobile choreography, reduced-motion handover, awkward layout,
 * and blueprint payload budgets. Fixture HTML only. No Lighthouse network.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { defaultMobilePlan } from "@hitchhiker/engine";
import {
  evaluateAwkwardLayout,
  inspectAlignmentFlipHtml,
  inspectMobileFixtureHtml,
  measureAwkwardLayout,
  measureMobileChoreography,
} from "../src/mobile-checks.ts";
import { evaluateReducedMotionHandover, inspectReducedMotionHtml } from "../src/reduced-motion.ts";
import {
  CSS_BUDGET_BYTES,
  INITIAL_TRANSFER_BUDGET_BYTES,
  JS_BUNDLE_BUDGET_BYTES,
  VIDEO_BUDGET_BYTES,
  evaluateBlueprintPerformance,
  scanBuiltOutput,
} from "../src/performance-gate.ts";
import { withChromium } from "../src/playwright-opener.ts";
import { removeTempDir } from "./remove-temp.ts";

const PIXEL =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const COMPLIANT = `<!doctype html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html, body { margin: 0; }
  main { padding: 16px; }
  button, a { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; }
  .pin-spacer { height: auto; }
  canvas { display: none; }
</style>
</head>
<body>
<main>
  <h1>Still water</h1>
  <p>Walk the quiet path beside the lake and keep the copy readable on a phone.</p>
  <button id="begin">Begin</button>
  <a id="path" href="#path">Path</a>
  <div class="pin-spacer" data-pin-spacer></div>
  <canvas id="scene" width="32" height="32"></canvas>
  <img data-webgl-fallback alt="Lake still" src="${PIXEL}" width="44" height="44">
</main>
</body>
</html>`;

test("compliant 390x844 fixture passes mobile choreography", { timeout: 120_000 }, async () => {
  const report = await inspectMobileFixtureHtml(COMPLIANT, defaultMobilePlan());
  assert.equal(report.choreography.ok, true, report.choreography.faults.map((fault) => fault.message).join("\n"));
  assert.equal(report.sample.viewportWidth, 390);
  assert.equal(report.sample.viewportHeight, 844);
  assert.ok(report.sample.scrollWidth <= report.sample.clientWidth);
});

test("horizontal overflow and 28px tap targets fail with selector and measurement", { timeout: 120_000 }, async () => {
  const overflow = await inspectMobileFixtureHtml(`<!doctype html>
<html><body style="margin:0">
  <div id="wide" style="width:720px;height:40px">Too wide for a phone</div>
  <button id="ok" style="width:44px;height:44px">Go</button>
</body></html>`);
  assert.equal(overflow.choreography.ok, false);
  const overflowFault = overflow.choreography.faults.find((fault) => fault.id === "horizontal-overflow");
  assert.ok(overflowFault);
  assert.match(overflowFault.selector, /wide|html|div/);
  assert.match(overflowFault.measurement, /scrollWidth/);
  assert.match(overflowFault.message, /scrollWidth/);
  assert.match(overflowFault.message, /clientWidth/);

  const taps = await inspectMobileFixtureHtml(`<!doctype html>
<html><body style="margin:0">
  <p>Readable copy stays on the page.</p>
  <button id="tiny" style="width:28px;height:28px;padding:0;border:0">Go</button>
</body></html>`);
  assert.equal(taps.choreography.ok, false);
  const tapFault = taps.choreography.faults.find((fault) => fault.id === "tap-target");
  assert.ok(tapFault);
  assert.equal(tapFault.selector, "#tiny");
  assert.match(tapFault.measurement, /28/);
  assert.match(tapFault.message, /#tiny/);
  assert.match(tapFault.message, /28/);
  assert.match(tapFault.message, /44/);
});

test("a tall pin spacer and a missing WebGL fallback fail on a phone", { timeout: 120_000 }, async () => {
  const pinned = await inspectMobileFixtureHtml(`<!doctype html>
<html><body style="margin:0">
  <p>Scene copy</p>
  <button style="width:44px;height:44px">Go</button>
  <div id="pin" class="pin-spacer" data-pin-spacer style="height:2400px"></div>
</body></html>`);
  assert.equal(pinned.choreography.ok, false);
  const pinFault = pinned.choreography.faults.find((fault) => fault.id === "pinned-spacer");
  assert.ok(pinFault);
  assert.match(pinFault.selector, /pin/);
  assert.match(pinFault.message, /2400|unpinBelowPx/);

  const webgl = await inspectMobileFixtureHtml(`<!doctype html>
<html><body style="margin:0">
  <p>Scene copy</p>
  <button style="width:44px;height:44px">Go</button>
  <canvas id="scene" width="200" height="200" style="display:block;width:200px;height:200px"></canvas>
</body></html>`);
  assert.equal(webgl.choreography.ok, false);
  const glFault = webgl.choreography.faults.find((fault) => fault.id === "webgl-fallback");
  assert.ok(glFault);
  assert.match(glFault.selector, /scene|canvas/);
});

test("awkward layout flags broken overflow and awkward wrapped, sticky, orphan, and upscaled faults", { timeout: 120_000 }, async () => {
  await withChromium(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await page.setContent(`<!doctype html>
<html><body style="margin:0">
  <div id="spill" style="width:640px">Overflowing band</div>
</body></html>`, { waitUntil: "load" });
      const broken = evaluateAwkwardLayout(await measureAwkwardLayout(page));
      assert.equal(broken.ok, false);
      assert.ok(broken.broken.some((fault) => fault.id === "horizontal-overflow"));

      await page.setContent(`<!doctype html>
<html><body style="margin:0;font:16px/20px sans-serif">
  <button id="wrap" style="width:72px;height:64px;white-space:normal">Book a visit today</button>
  <p id="narrow" style="width:48px;margin:0">One two three four five six seven eight</p>
  <div id="cards" class="grid" style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
    <div style="height:40px;background:#ddd">A</div>
    <div style="height:40px;background:#ddd">B</div>
    <div style="height:40px;background:#ddd">C</div>
  </div>
  <header id="bar" style="position:sticky;top:0;height:300px;background:#eee">Sticky tools</header>
  <h1 id="huge" style="margin:0;font-size:120px;line-height:120px;height:844px">Lake</h1>
  <img id="soft" alt="" src="${PIXEL}" style="width:180px;height:180px">
</body></html>`, { waitUntil: "load" });
      const awkward = evaluateAwkwardLayout(await measureAwkwardLayout(page));
      const ids = awkward.awkward.map((fault) => fault.id);
      assert.ok(ids.includes("wrapped-label"), ids.join(","));
      assert.ok(ids.includes("narrow-column"), ids.join(","));
      assert.ok(ids.includes("orphan-grid-item"), ids.join(","));
      assert.ok(ids.includes("sticky-third"), ids.join(","));
      assert.ok(ids.includes("heading-fills-viewport"), ids.join(","));
      assert.ok(ids.includes("upscaled-image"), ids.join(","));
      assert.ok(awkward.awkward.every((fault) => fault.severity === "awkward"));

      await page.setContent(`<!doctype html>
<html><body style="margin:0;font:16px/20px sans-serif">
  <button id="tap" style="min-width:44px;min-height:44px;padding:12px 16px;line-height:20px">Book</button>
</body></html>`, { waitUntil: "load" });
      const padded = evaluateAwkwardLayout(await measureAwkwardLayout(page));
      assert.equal(
        padded.awkward.some((fault) => fault.id === "wrapped-label"),
        false,
        padded.awkward.map((fault) => fault.message).join("\n"),
      );
    } finally {
      await page.close();
    }
  });
});

test("SVG class names do not throw during mobile or reduced-motion measurement", { timeout: 120_000 }, async () => {
  await withChromium(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await page.setContent(`<!doctype html>
<html><body style="margin:0">
  <svg class="mark" width="24" height="24"><circle cx="12" cy="12" r="10"></circle></svg>
  <button style="min-width:44px;min-height:44px">Go</button>
</body></html>`, { waitUntil: "load" });
      const sample = await measureMobileChoreography(page);
      assert.equal(sample.taps.some((tap) => tap.selector.includes("button")), true);
    } finally {
      await page.close();
    }
  });

  const svgMotion = await inspectReducedMotionHtml(`<!doctype html>
<html><head><style>
  @keyframes spin { to { transform: rotate(1turn); } }
  svg.mark { animation: spin 1s linear infinite; }
</style></head>
<body>
  <section id="hero"><h1>Still water</h1><svg class="mark" width="24" height="24"><circle cx="12" cy="12" r="10"></circle></svg></section>
</body></html>`);
  assert.equal(svgMotion.ok, false);
  assert.match(svgMotion.problems.join("\n"), /svg\.mark|continuous|animation/);
});

test("comma-separated CSS animations under reduced motion fail when any track stays infinite", () => {
  const report = evaluateReducedMotionHandover({
    prefersReducedMotion: true,
    animations: [
      {
        selector: ".stack",
        playState: "paused, running",
        iterationCount: "1, infinite",
        scrollLinked: false,
      },
    ],
    clips: [],
    sections: [{ selector: "#hero", visible: true, text: "Still water" }],
  });
  assert.equal(report.ok, false);
  assert.match(report.problems.join("\n"), /continuous|\.stack/);
});

test("an alignment flip between adjacent widths is flagged as awkward", { timeout: 120_000 }, async () => {
  const faults = await inspectAlignmentFlipHtml(`<!doctype html>
<html><head><style>
  h1 { text-align: center; }
  @media (min-width: 391px) { h1 { text-align: left; } }
</style></head>
<body><h1 id="title">Still water</h1></body></html>`, 390, 391);
  assert.ok(faults.some((fault) => fault.id === "alignment-flip" && fault.severity === "awkward"));
  assert.match(faults.map((fault) => fault.message).join("\n"), /#title|h1/);
});

test("reduced-motion handover passes a still fixture and fails infinite animation", { timeout: 120_000 }, async () => {
  const quiet = await inspectReducedMotionHtml(`<!doctype html>
<html><head><style>
  @keyframes spin { to { transform: rotate(1turn); } }
  .spin { animation: spin 1s linear infinite; }
  @media (prefers-reduced-motion: reduce) {
    .spin { animation: none; }
    video { display: block; }
  }
</style></head>
<body>
  <section id="hero"><h1>Still water</h1><p class="spin">Walk the quiet path.</p></section>
  <video id="clip" muted playsinline></video>
</body></html>`);
  assert.equal(quiet.ok, true, quiet.problems.join("\n"));

  const moving = await inspectReducedMotionHtml(`<!doctype html>
<html><head><style>
  @keyframes spin { to { transform: rotate(1turn); } }
  .spin { animation: spin 1s linear infinite; }
</style></head>
<body>
  <section id="hero"><h1>Still water</h1><p class="spin">Walk the quiet path.</p></section>
</body></html>`);
  assert.equal(moving.ok, false);
  assert.match(moving.problems.join("\n"), /continuous|animation|spin/);

  const stacked = await inspectReducedMotionHtml(`<!doctype html>
<html><head><style>
  @keyframes fade { to { opacity: 0.4; } }
  @keyframes spin { to { transform: rotate(1turn); } }
  .stack { animation: fade 1s linear 1, spin 1s linear infinite; }
</style></head>
<body>
  <section id="hero"><h1>Still water</h1><p class="stack">Walk the quiet path.</p></section>
</body></html>`);
  assert.equal(stacked.ok, false);
  assert.match(stacked.problems.join("\n"), /continuous|animation|stack/);
});

test("oversized built assets fail the weight gate and name the file", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-019-budget-"));
  try {
    mkdirSync(path.join(dir, "assets"), { recursive: true });
    writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>Lake</title>", "utf8");
    writeFileSync(path.join(dir, "app.js"), "console.log('ok');\n", "utf8");
    writeFileSync(path.join(dir, "app.css"), "body{margin:0}\n", "utf8");
    const video = path.join(dir, "assets", "hero-ambient.mp4");
    writeFileSync(video, Buffer.alloc(VIDEO_BUDGET_BYTES + 1));
    const scanned = scanBuiltOutput(dir);
    const result = evaluateBlueprintPerformance({ files: scanned.files, sources: scanned.sources });
    assert.equal(result.status, "BLOCKER");
    assert.match(result.reasons.join("\n"), /hero-ambient\.mp4/);
    assert.match(result.reasons.join("\n"), /ambient video budget/);

    const heavyJs = evaluateBlueprintPerformance({
      files: [{ path: "bundle.js", bytes: JS_BUNDLE_BUDGET_BYTES + 8 }],
    });
    assert.equal(heavyJs.status, "BLOCKER");
    assert.match(heavyJs.reasons.join("\n"), /bundle\.js/);

    const heavyCss = evaluateBlueprintPerformance({
      files: [{ path: "site.css", bytes: CSS_BUDGET_BYTES + 4 }],
    });
    assert.match(heavyCss.reasons.join("\n"), /site\.css/);

    const heavyTotal = evaluateBlueprintPerformance({
      files: [{ path: "hero.jpg", bytes: INITIAL_TRANSFER_BUDGET_BYTES + 10 }],
    });
    assert.match(heavyTotal.reasons.join("\n"), /hero\.jpg/);
  } finally {
    removeTempDir(dir);
  }
});

test("multiple independent rAF loops beside GSAP are caught", () => {
  const result = evaluateBlueprintPerformance({
    files: [{ path: "app.js", bytes: 120 }],
    sources: [
      {
        path: "app.js",
        text: [
          "import gsap from 'gsap';",
          "gsap.ticker.add(() => {});",
          "function loopA(t) { requestAnimationFrame(loopA); }",
          "function loopB(t) { requestAnimationFrame(loopB); }",
          "requestAnimationFrame(loopA);",
          "requestAnimationFrame(loopB);",
        ].join("\n"),
      },
    ],
  });
  assert.equal(result.status, "BLOCKER");
  assert.match(result.reasons.join("\n"), /requestAnimationFrame/);
  assert.match(result.reasons.join("\n"), /app\.js/);

  const single = evaluateBlueprintPerformance({
    files: [{ path: "motion.js", bytes: 80 }],
    sources: [
      {
        path: "motion.js",
        text: "import gsap from 'gsap';\ngsap.ticker.add((t) => t);\n",
      },
    ],
  });
  assert.equal(single.status, "PASS", single.reasons.join("\n"));
});

test("Core Web Vitals failures report beside blueprint compare reasons", () => {
  const result = evaluateBlueprintPerformance({
    files: [{ path: "index.html", bytes: 200 }],
    lighthouse: {
      audits: {
        "largest-contentful-paint": { numericValue: 2600 },
        "interaction-to-next-paint": { numericValue: 90 },
        "cumulative-layout-shift": { numericValue: 0.02 },
      },
    },
    compareReasons: ["hero spacing missed the locked scene"],
  });
  assert.equal(result.status, "BLOCKER");
  assert.match(result.reasons.join("\n"), /LCP/);
  assert.match(result.reasons.join("\n"), /Blueprint compare: hero spacing missed the locked scene/);
});
