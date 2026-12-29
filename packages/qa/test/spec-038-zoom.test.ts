/**
 * Spec 038. 200% text enlargement is measured on its own.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectLayoutHtml } from "../src/viewport-layout-gate.ts";

const POSTER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

function page(css: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Text zoom</title>
<style>
  :focus-visible { outline: 3px solid #1b1612; outline-offset: 2px; }
  .skip { position: absolute; left: 8px; top: 8px; transform: translateY(-200%); min-width: 44px; min-height: 44px; }
  .skip:focus { transform: none; }
  body { margin: 0; font: 17px/1.5 sans-serif; }
  nav a, a.cta { min-width: 44px; min-height: 44px; display: inline-flex; align-items: center; padding: 8px 12px; }
  img { max-width: 100%; height: auto; }
  main { padding: 16px; }
  ${css}
</style>
</head>
<body>
  <a class="skip" href="#content">Skip to content</a>
  <header><nav><a href="#content">Home</a></nav></header>
  <main id="content" tabindex="-1">
    <h1>Book a mill visit</h1>
    <p data-pitch>Walk the restored mill and see the wheel turn.</p>
    <img data-poster data-subject src="${POSTER}" alt="The mill wheel" width="320" height="180">
    <p><a class="cta" data-primary href="#visit">Plan a visit</a></p>
    ${body}
  </main>
  <footer>The mill is on River Road.</footer>
</body>
</html>`;
}

test("a page that fits at 200 percent text size passes the zoom check", { timeout: 120_000 }, async () => {
  const report = await inspectLayoutHtml(page("", `<section id="visit"><h2>Plan a visit</h2><p>Tours leave at noon.</p></section>`));
  const zoom = report.checks.filter((check) => check.ruleId === "viewport.zoom");
  assert.ok(zoom.length > 0);
  assert.deepEqual(
    zoom.filter((check) => check.status === "fail"),
    [],
  );
});

test("a page that overflows at 200 percent text size fails the zoom check", { timeout: 120_000 }, async () => {
  const report = await inspectLayoutHtml(
    page("p.wide { white-space: nowrap; }", `<p class="wide">This line stays on one row and runs past the edge of a narrow phone when the text is enlarged.</p>`),
  );
  const failed = report.checks.filter((check) => check.ruleId === "viewport.zoom" && check.status === "fail");
  assert.ok(failed.length > 0, JSON.stringify(report.checks.filter((check) => check.ruleId === "viewport.zoom"), null, 2));
});
