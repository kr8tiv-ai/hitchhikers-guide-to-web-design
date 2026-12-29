/**
 * Spec 038. Quality checks read the saved site design report.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readGateReport } from "../src/gate-card.ts";
import { removeTempDir } from "./remove-temp.ts";

test("quality checks show current site design failures and keep a legacy report", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hh-038-gates-"));
  try {
    const qa = path.join(dir, ".hitchhiker", "qa");
    mkdirSync(qa, { recursive: true });
    writeFileSync(
      path.join(qa, "GATES.json"),
      `${JSON.stringify({
        head: "abc1234",
        results: [{ id: "fonts", status: "PASS", reason: "Fonts are in good shape.", evidence: {} }],
      })}\n`,
      "utf8",
    );
    writeFileSync(
      path.join(qa, "SITE-DESIGN-GATES.json"),
      `${JSON.stringify({
        hold: true,
        checks: [
          { id: "layout", status: "fail", level: "hard", required: true, reason: "The page overflows at 200 percent text size." },
          { id: "links", status: "fail", level: "warn", required: false, reason: "A link needs a look." },
        ],
      })}\n`,
      "utf8",
    );
    const report = readGateReport(dir);
    assert.ok(report);
    assert.equal(report.results.some((row) => row.id === "fonts" && row.status === "PASS"), true);
    assert.equal(report.results.some((row) => row.reason.includes("overflows at 200 percent") && row.status === "BLOCKER"), true);
    assert.equal(report.results.some((row) => row.reason.includes("link needs a look") && row.status === "FIX"), true);
  } finally {
    removeTempDir(dir);
  }
});

test("an older gate report is not shown as current", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hh-038-stale-"));
  try {
    mkdirSync(path.join(dir, ".git"), { recursive: true });
    writeFileSync(path.join(dir, ".git", "HEAD"), "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n", "utf8");
    mkdirSync(path.join(dir, ".hitchhiker", "qa"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "qa", "GATES.json"),
      `${JSON.stringify({
        head: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        results: [{ id: "fonts", status: "FIX", reason: "An older font check.", evidence: {} }],
      })}\n`,
      "utf8",
    );
    assert.equal(readGateReport(dir), null);
  } finally {
    removeTempDir(dir);
  }
});
