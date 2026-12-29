/**
 * Spec 036b. Production compare reruns Spec 036a gates for each section
 * prompt. The same exported route must reuse a finished report, and a changed
 * export must run the gates again.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runProductionDesignGates } from "../src/spec/comp-gate.ts";
import {
  defaultReviewProtocol,
  readReviewProtocol,
  writeReviewProtocol,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const POSTER =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

function pageHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Lake visit</title>
<link rel="stylesheet" href="./site.css">
</head>
<body>
  <a class="skip" href="#content">Skip to content</a>
  <header><nav><a href="#content">Home</a></nav></header>
  <main id="content" tabindex="-1">
    <h1>Book a lake visit</h1>
    <p data-pitch>Walk the quiet shore and keep the copy readable.</p>
    <img data-poster data-subject src="${POSTER}" alt="Still water" width="320" height="180">
    <p><a class="cta" data-primary href="#visit">Plan a visit</a></p>
    <section id="visit">
      <h2>Plan a visit</h2>
      <p>Hours stay on the page.</p>
    </section>
  </main>
  <footer>The shore path stays open.</footer>
</body>
</html>
`;
}

function pageCss(hit = 44): string {
  return `body { margin: 0; font: 17px/1.5 "Source Sans 3", sans-serif; }
:focus-visible { outline: 3px solid #1b1612; outline-offset: 2px; }
.skip { position: absolute; left: 8px; top: 8px; transform: translateY(-200%); min-width: ${hit}px; min-height: ${hit}px; }
.skip:focus { transform: none; }
nav a, a.cta { display: inline-flex; align-items: center; min-width: ${hit}px; min-height: ${hit}px; padding: 8px 12px; }
img, video, canvas { max-width: 100%; height: auto; max-height: 36vh; }
main, footer { padding: 16px; }
`;
}

function seed(dir: string, hit = 44): void {
  mkdirSync(path.join(dir, "dist"), { recursive: true });
  mkdirSync(path.join(dir, ".hitchhiker", "qa"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeFileSync(path.join(dir, "dist", "index.html"), pageHtml(), "utf8");
  writeFileSync(path.join(dir, "dist", "site.css"), pageCss(hit), "utf8");
  writeReviewProtocol(dir, defaultReviewProtocol("rev-1", false));
}

test("production design gates reuse a finished report until the export changes", { timeout: 180_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-036b-gate-cache-"));
  try {
    seed(dir);
    const first = await runProductionDesignGates(dir, "/");
    assert.equal(first.skipped, false, first.reason);
    const reportPath = path.join(dir, ".hitchhiker", "qa", "SITE-DESIGN-GATES.json");
    const written = JSON.parse(readFileSync(reportPath, "utf8")) as {
      hold?: boolean;
      outputDigest?: string;
      designDigest?: string;
      checks?: unknown[];
    };
    assert.equal(typeof written.outputDigest, "string");
    assert.notEqual(written.outputDigest, "");
    assert.equal(typeof written.designDigest, "string");
    assert.ok((written.checks?.length ?? 0) > 0);
    writeFileSync(
      reportPath,
      `${JSON.stringify({ ...written, cacheProbe: "keep" }, null, 2)}\n`,
      "utf8",
    );

    const second = await runProductionDesignGates(dir, "/");
    assert.equal(second.skipped, false, second.reason);
    const reused = JSON.parse(readFileSync(reportPath, "utf8")) as { cacheProbe?: string };
    assert.equal(reused.cacheProbe, "keep");
    assert.equal(readReviewProtocol(dir)?.passes.resilience.status, written.hold === true ? "pass" : "fail");

    writeFileSync(path.join(dir, "dist", "site.css"), pageCss(20), "utf8");
    const third = await runProductionDesignGates(dir, "/");
    const rerun = JSON.parse(readFileSync(reportPath, "utf8")) as { cacheProbe?: string; hold?: boolean };
    assert.equal(rerun.cacheProbe, undefined);
    assert.equal(rerun.hold, false);
    assert.equal(
      third.faults.some((fault) => fault.blocking && /hit/i.test(`${fault.ruleId ?? ""} ${fault.fault}`)),
      true,
      third.faults.map((fault) => `${fault.ruleId}: ${fault.fault}`).join(" "),
    );
  } finally {
    removeTempDir(dir);
  }
});

test("a skipped design-gate runner is not reused as a finished report", { timeout: 180_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-036b-gate-skip-"));
  try {
    seed(dir);
    const first = await runProductionDesignGates(dir, "/");
    assert.equal(first.skipped, false, first.reason);
    const reportPath = path.join(dir, ".hitchhiker", "qa", "SITE-DESIGN-GATES.json");
    const written = JSON.parse(readFileSync(reportPath, "utf8")) as Record<string, unknown>;
    writeFileSync(
      reportPath,
      `${JSON.stringify(
        {
          ...written,
          hold: false,
          checks: [
            {
              ruleId: "design.runner",
              status: "skipped",
              level: "hard",
              required: true,
              reason: "Chromium is missing.",
            },
          ],
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    const again = await runProductionDesignGates(dir, "/");
    assert.equal(again.skipped, false, again.reason);
    const rerun = JSON.parse(readFileSync(reportPath, "utf8")) as { checks?: Array<{ ruleId?: string }> };
    assert.equal(
      rerun.checks?.some((check) => check.ruleId === "design.runner"),
      false,
    );
    assert.ok((rerun.checks?.length ?? 0) > 1);
  } finally {
    removeTempDir(dir);
  }
});
