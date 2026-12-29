/**
 * Spec 036a with Spec 035. An accepted click-to-edit is a revision round, so
 * the site design gates rerun for that route and section. Preview scripts stay
 * off the exported site.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  acceptElementEdit,
  clearProjectBuildRunner,
  outputDigest,
  recordElementEdit,
  runElementEdit,
  setProjectBuildRunner,
  writeBuildRevision,
  writeDesignLock,
  type BuildSpawn,
  type ElementEditTarget,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-29T03:00:00.000Z";
const BEFORE = "Visit hours";
const AFTER = "Book a Call";

function pageHtml(button: string, leakPreview = false): string {
  const leak = leakPreview
    ? `<script src="/client/preview-inspector.js" defer data-hh-preview-inspector="1"></script>`
    : "";
  return `<!doctype html><html lang="en"><body><section id="hero" data-section="hero"><h1>Still water</h1><button type="button" id="visit-toggle">${button}</button></section>${leak}</body></html>\n`;
}

function seedProject(dir: string, leakPreview = false): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  mkdirSync(path.join(dir, "dist"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeFileSync(path.join(dir, "index.html"), pageHtml(BEFORE, leakPreview), "utf8");
  writeFileSync(path.join(dir, "dist", "index.html"), pageHtml(BEFORE, leakPreview), "utf8");
  writeBuildRevision(dir, {
    exported: "rev-1",
    queued: "rev-1",
    built: "rev-1",
    verified: "rev-1",
    outputDigest: outputDigest(dir),
    outputDir: "dist",
    generation: 1,
    taskHashes: {},
    builtTaskHashes: {},
  });
}

function target(): ElementEditTarget {
  return {
    route: "/",
    selector: "#visit-toggle",
    tagName: "button",
    textSnippet: BEFORE,
    outerHtmlSnippet: `<button type="button" id="visit-toggle">${BEFORE}</button>`,
    sectionId: "hero",
    boundingBox: { x: 12, y: 24, width: 120, height: 44 },
  };
}

function stubRunner(dir: string, leakPreview = false): BuildSpawn {
  return (request) => {
    const at = request.args.indexOf("--prompt-file");
    const file = at >= 0 ? request.args[at + 1] : undefined;
    if (typeof file !== "string") throw new Error("The stub runner needs a prompt file.");
    writeFileSync(path.join(dir, "index.html"), pageHtml(AFTER, leakPreview), "utf8");
    writeFileSync(path.join(dir, "dist", "index.html"), pageHtml(AFTER, leakPreview), "utf8");
    return {
      pid: 36036,
      done: Promise.resolve({ code: 0, stdout: "edited", stderr: "", errorCode: null }),
    };
  };
}

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...walkFiles(abs));
    else out.push(abs);
  }
  return out;
}

test("accepting a click-to-edit reruns the design gates for that route and section", { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-036a-accept-gates-"));
  try {
    seedProject(dir);
    setProjectBuildRunner(dir, stubRunner(dir));
    const recorded = recordElementEdit(dir, { ...target(), instruction: "Change button text to Book a Call" }, WHEN);
    await runElementEdit(dir, recorded.id);
    const accepted = await acceptElementEdit(dir, recorded.id);
    assert.equal(accepted.status, "accepted");
    const reportPath = path.join(dir, ".hitchhiker", "qa", "SITE-DESIGN-GATES.json");
    assert.equal(existsSync(reportPath), true, "accepted edits must write the design-gate report");
    const report = JSON.parse(readFileSync(reportPath, "utf8")) as {
      route?: string;
      sectionId?: string;
      editId?: string;
      hold?: boolean;
      checks?: { route?: string; sectionId?: string; status?: string; ruleId?: string }[];
    };
    assert.equal(report.route, "/");
    assert.equal(report.sectionId, "hero");
    assert.equal(report.editId, recorded.id);
    assert.equal(Array.isArray(report.checks) && report.checks.length > 0, true);
    assert.equal(report.checks?.every((check) => check.route === "/" && check.sectionId === "hero"), true);
    assert.equal(typeof report.hold, "boolean");
    const exported = readFileSync(path.join(dir, "dist", "index.html"), "utf8");
    assert.equal(exported.includes("preview-inspector"), false);
    assert.equal(exported.includes("data-hh-preview-inspector"), false);
    for (const file of walkFiles(path.join(dir, "dist"))) {
      const text = readFileSync(file, "utf8");
      assert.equal(text.includes("preview-inspector"), false, file);
      assert.equal(text.includes("data-hh-preview-inspector"), false, file);
    }
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("a preview inspector that reached the exported site fails the design gates", { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-036a-preview-leak-"));
  try {
    seedProject(dir, true);
    setProjectBuildRunner(dir, stubRunner(dir, true));
    const recorded = recordElementEdit(dir, { ...target(), instruction: "Change button text to Book a Call" }, WHEN);
    await runElementEdit(dir, recorded.id);
    await acceptElementEdit(dir, recorded.id);
    const report = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "qa", "SITE-DESIGN-GATES.json"), "utf8")) as {
      hold?: boolean;
      checks?: { ruleId?: string; status?: string; level?: string }[];
    };
    const leak = report.checks?.find((check) => check.ruleId === "preview.exported-script");
    assert.equal(leak?.status, "fail");
    assert.equal(leak?.level, "hard");
    assert.equal(report.hold, false);
    assert.match(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), /data-hh-preview-inspector/);
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});
