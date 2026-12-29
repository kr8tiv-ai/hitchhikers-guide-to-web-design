/**
 * Spec 036b pass 4 reads the Spec 036a site-design report.
 * A required skip is not a pass.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  applyDesignGateResilience,
  defaultReviewProtocol,
  resiliencePassFromDesignReport,
  writeReviewProtocol,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

test("pass 4 stays pending until the site-design report exists", () => {
  const protocol = defaultReviewProtocol("rev-1", true);
  assert.equal(protocol.passes.resilience.status, "pending");
  assert.match(protocol.passes.resilience.reason, /viewport, scroll, resilience/);
  assert.equal(resiliencePassFromDesignReport(null).status, "pending");
});

test("pass 4 fails when a required design check fails", () => {
  const pass = resiliencePassFromDesignReport({
    hold: false,
    checks: [{ ruleId: "viewport.hit-target", status: "fail", level: "hard", required: true, reason: "A hit target is under 44px." }],
  });
  assert.equal(pass.status, "fail");
  assert.match(pass.reason, /44px/);
});

test("pass 4 treats a required skip as skipped", () => {
  const pass = resiliencePassFromDesignReport({
    hold: false,
    checks: [{ ruleId: "design.runner", status: "skipped", level: "hard", required: true, reason: "Chromium is missing." }],
  });
  assert.equal(pass.status, "skipped");
  assert.match(pass.reason, /Chromium is missing/);
});

test("the desk protocol copies a holding site-design report onto pass 4", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-036b-pass4-"));
  try {
    writeReviewProtocol(dir, defaultReviewProtocol("rev-1", false));
    mkdirSync(path.join(dir, ".hitchhiker", "qa"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "qa", "SITE-DESIGN-GATES.json"),
      `${JSON.stringify({
        hold: true,
        checks: [{ ruleId: "viewport.hit-target", status: "pass", level: "hard", required: true, reason: "Hit targets meet 44px." }],
      })}\n`,
      "utf8",
    );
    const updated = applyDesignGateResilience(dir);
    assert.equal(updated?.passes.resilience.status, "pass");
  } finally {
    removeTempDir(dir);
  }
});
