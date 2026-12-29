/**
 * Spec 036b Part 13. Failures become repair targets with route and section.
 * Required skipped checks never count as passes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  repairTargetsFromChecks,
  sceneReviewHolds,
  type SceneReviewCheck,
} from "../src/index.ts";

function check(partial: Partial<SceneReviewCheck> & Pick<SceneReviewCheck, "ruleId" | "status">): SceneReviewCheck {
  return {
    required: true,
    applicable: true,
    revision: "rev",
    outputDigest: "out",
    route: "/",
    sectionId: "hero",
    viewport: "1440x900",
    dimension: "motion",
    reason: "",
    evidence: "qa/scenes/rev/hero/frame.png",
    measured: "0.2",
    expected: "0.04",
    fix: "Match the reverse pose to the forward pose.",
    blocking: partial.status === "fail" || partial.status === "skipped",
    ...partial,
  };
}

test("every failure is a repair target with route and section", () => {
  const targets = repairTargetsFromChecks([
    check({ ruleId: "motion.reversibility", status: "fail", reason: "Poses differ." }),
    check({ ruleId: "plate.baked-text", status: "warn", dimension: "composition", blocking: false, reason: "Low confidence." }),
  ]);
  assert.equal(targets.length, 2);
  for (const target of targets) {
    assert.equal(target.route, "/");
    assert.equal(target.sectionId, "hero");
    assert.equal(typeof target.ruleId, "string");
    assert.equal(typeof target.measured, "string");
    assert.equal(typeof target.expected, "string");
    assert.equal(typeof target.fix, "string");
    assert.equal(typeof target.evidence, "string");
  }
  assert.equal(targets[0]?.blocking, true);
  assert.equal(targets[1]?.blocking, false);
});

test("required skipped checks never count as passes", () => {
  const holds = sceneReviewHolds({
    revision: "rev",
    outputDigest: "out",
    checks: [check({ ruleId: "motion.recording", status: "skipped", reason: "ffmpeg missing" })],
  });
  assert.equal(holds, false);
});

test("a holding report for one route does not cover another route", () => {
  const home = check({ ruleId: "motion.recording", status: "pass", blocking: false, route: "/" });
  const aboutFail = check({ ruleId: "motion.reversibility", status: "fail", route: "/about", reason: "Poses differ." });
  assert.equal(sceneReviewHolds({ revision: "rev", outputDigest: "out", checks: [home] }), true);
  assert.equal(sceneReviewHolds({ revision: "rev", outputDigest: "out", checks: [home, aboutFail] }), false);
});

test("not-applicable required checks do not block", () => {
  const holds = sceneReviewHolds({
    revision: "rev",
    outputDigest: "out",
    checks: [
      check({
        ruleId: "motion.recording",
        status: "not-applicable",
        applicable: false,
        blocking: false,
        reason: "This page has no motion.",
      }),
    ],
  });
  assert.equal(holds, true);
});
