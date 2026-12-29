/**
 * Spec 036b Part 11. Accepted corrections become regression lessons.
 * Lessons never write DESIGN.md.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  acceptCorrection,
  acceptElementEdit,
  acceptSectionRepair,
  lessonsForRepair,
  outputDigest,
  readLessons,
  readSectionRepairLatest,
  recheckLessons,
  recordElementEdit,
  recordSectionRepair,
  runElementEdit,
  setProjectBuildRunner,
  clearProjectBuildRunner,
  writeBuildRevision,
  writeDesignLock,
  writeReviewProtocol,
  type BuildSpawn,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-036b-lessons-"));
}

test("accepting a repair saves clips, evidence, and a one-sentence note", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
    writeDesignLock(dir, "quiet", "2026-12-29T01:00:00.000Z");
    const before = readFileSync(path.join(dir, "DESIGN.md"), "utf8");
    mkdirSync(path.join(dir, "clips"), { recursive: true });
    writeFileSync(path.join(dir, "clips", "forward.webm"), Buffer.from("forward-clip"));
    writeFileSync(path.join(dir, "clips", "reverse.webm"), Buffer.from("reverse-clip"));
    writeFileSync(path.join(dir, "clips", "before.png"), PNG);
    writeFileSync(path.join(dir, "clips", "after.png"), PNG);
    const saved = await acceptCorrection(dir, {
      route: "/",
      sectionId: "hero",
      ruleId: "motion.fade-on-screen",
      sectionKind: "hero",
      note: "The hero subject faded on screen. The camera now carries it out of crop.",
      hard: true,
      forwardClip: "clips/forward.webm",
      reverseClip: "clips/reverse.webm",
      beforeEvidence: "clips/before.png",
      afterEvidence: "clips/after.png",
    });
    assert.equal(saved.note.includes("."), true);
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "lessons", "lessons.json")), true);
    assert.equal(existsSync(path.join(dir, "docs", "LESSONS-LEARNED.md")), true);
    const lessons = readLessons(dir);
    assert.equal(lessons.length, 1);
    assert.equal(lessons[0]?.ruleId, "motion.fade-on-screen");
    assert.equal(existsSync(path.join(dir, lessons[0]?.forwardClip ?? "")), true);
    assert.equal(existsSync(path.join(dir, lessons[0]?.reverseClip ?? "")), true);
    const markdown = readFileSync(path.join(dir, "docs", "LESSONS-LEARNED.md"), "utf8");
    assert.match(markdown, /hero/);
    assert.match(markdown, /faded on screen/);
    assert.equal(readFileSync(path.join(dir, "DESIGN.md"), "utf8"), before);
  } finally {
    removeTempDir(dir);
  }
});

test("a later repair prompt for the same rule includes that lesson", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, "clips"), { recursive: true });
    writeFileSync(path.join(dir, "clips", "forward.webm"), Buffer.from("f"));
    writeFileSync(path.join(dir, "clips", "reverse.webm"), Buffer.from("r"));
    writeFileSync(path.join(dir, "clips", "before.png"), PNG);
    writeFileSync(path.join(dir, "clips", "after.png"), PNG);
    await acceptCorrection(dir, {
      route: "/",
      sectionId: "hero",
      ruleId: "plate.baked-text",
      sectionKind: "hero",
      note: "The plate had baked letters. The background was regenerated with no text.",
      hard: true,
      forwardClip: "clips/forward.webm",
      reverseClip: "clips/reverse.webm",
      beforeEvidence: "clips/before.png",
      afterEvidence: "clips/after.png",
    });
    const prompt = lessonsForRepair(dir, { ruleId: "plate.baked-text", sectionKind: "hero" });
    assert.match(prompt, /baked letters/);
    assert.equal(prompt.split("\n").filter((line) => line.trim() !== "").length <= 6, true);
  } finally {
    removeTempDir(dir);
  }
});

test("accepting a Spec 032 repair saves a lesson with the revision recordings", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n", "utf8");
    writeDesignLock(dir, "quiet", "2026-12-29T01:00:00.000Z");
    const before = readFileSync(path.join(dir, "DESIGN.md"), "utf8");
    mkdirSync(path.join(dir, ".hitchhiker", "qa", "review", "rev-1"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "qa", "review", "rev-1", "forward.webm"), Buffer.from("fwd"));
    writeFileSync(path.join(dir, ".hitchhiker", "qa", "review", "rev-1", "reverse.webm"), Buffer.from("rev"));
    mkdirSync(path.join(dir, "qa", "compare", "repairs", "r1"), { recursive: true });
    writeFileSync(path.join(dir, "qa", "compare", "repairs", "r1", "before-desktop.png"), PNG);
    writeFileSync(path.join(dir, "qa", "compare", "repairs", "r1", "after-desktop.png"), PNG);
    writeReviewProtocol(dir, {
      revision: "rev-1",
      motionRequired: true,
      recordings: {
        forward: ".hitchhiker/qa/review/rev-1/forward.webm",
        reverse: ".hitchhiker/qa/review/rev-1/reverse.webm",
      },
      passes: {
        movement: { status: "pending", reason: "Confirm the movement reads before polish." },
        composition: { status: "pending", reason: "Compare the built scene with the approved reference." },
        comprehension: { status: "pending", reason: "Answer the five-second questions." },
        resilience: { status: "pending", reason: "Run the viewport, scroll, resilience, link, performance, and type gates." },
      },
    });
    const recorded = recordSectionRepair(dir, {
      sectionId: "hero",
      dimension: "motion",
      note: "The hero subject faded on screen. The camera now carries it out of crop.",
    });
    const repaired = {
      ...recorded,
      status: "repaired",
      before: {
        desktopShot: "qa/compare/repairs/r1/before-desktop.png",
        mobileShot: "qa/compare/repairs/r1/before-desktop.png",
        dimensions: {},
        outputDigest: "before",
      },
      after: {
        desktopShot: "qa/compare/repairs/r1/after-desktop.png",
        mobileShot: "qa/compare/repairs/r1/after-desktop.png",
        dimensions: {},
        outputDigest: "after",
      },
    };
    writeFileSync(path.join(dir, ".hitchhiker", "qa", "section-repair.json"), `${JSON.stringify(repaired, null, 2)}\n`, "utf8");
    writeFileSync(
      path.join(dir, ".hitchhiker", "qa", "section-repairs.json"),
      `${JSON.stringify({ requests: [repaired] }, null, 2)}\n`,
      "utf8",
    );
    assert.equal(readSectionRepairLatest(dir)?.status, "repaired");
    const accepted = await acceptSectionRepair(dir, recorded.id);
    assert.equal(accepted.status, "accepted");
    const lessons = readLessons(dir);
    assert.equal(lessons.length, 1);
    assert.equal(lessons[0]?.sectionId, "hero");
    assert.equal(existsSync(path.join(dir, lessons[0]?.forwardClip ?? "")), true);
    assert.equal(existsSync(path.join(dir, lessons[0]?.reverseClip ?? "")), true);
    assert.match(lessonsForRepair(dir, { ruleId: "motion", sectionKind: "hero" }), /faded on screen/);
    assert.equal(readFileSync(path.join(dir, "DESIGN.md"), "utf8"), before);
  } finally {
    removeTempDir(dir);
  }
});

test("accepting a Spec 035 element edit saves a lesson and leaves DESIGN.md unchanged", async () => {
  const dir = tempDir();
  const calls: string[] = [];
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
    writeDesignLock(dir, "quiet", "2026-12-29T01:00:00.000Z");
    const before = readFileSync(path.join(dir, "DESIGN.md"), "utf8");
    const html = `<!doctype html><html><body><section id="hero" data-section="hero"><button type="button" id="visit-toggle">Visit hours</button></section></body></html>\n`;
    writeFileSync(path.join(dir, "index.html"), html, "utf8");
    writeFileSync(path.join(dir, "dist", "index.html"), html, "utf8");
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
    mkdirSync(path.join(dir, ".hitchhiker", "qa", "review", "rev-1"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "qa", "review", "rev-1", "forward.webm"), Buffer.from("forward-clip"));
    writeFileSync(path.join(dir, ".hitchhiker", "qa", "review", "rev-1", "reverse.webm"), Buffer.from("reverse-clip"));
    writeReviewProtocol(dir, {
      revision: "rev-1",
      motionRequired: true,
      recordings: {
        forward: ".hitchhiker/qa/review/rev-1/forward.webm",
        reverse: ".hitchhiker/qa/review/rev-1/reverse.webm",
      },
      passes: {
        movement: { status: "pending", reason: "Confirm the movement reads before polish." },
        composition: { status: "pending", reason: "Compare the built scene with the approved reference." },
        comprehension: { status: "pending", reason: "Answer the five-second questions." },
        resilience: { status: "pending", reason: "Run the viewport, scroll, resilience, link, performance, and type gates." },
      },
    });
    const runner: BuildSpawn = (request) => {
      const at = request.args.indexOf("--prompt-file");
      const file = at >= 0 ? request.args[at + 1] : undefined;
      if (typeof file !== "string") throw new Error("The stub runner needs a prompt file.");
      calls.push(readFileSync(file, "utf8"));
      const next = html.replace("Visit hours", "Book a Call");
      writeFileSync(path.join(dir, "index.html"), next, "utf8");
      writeFileSync(path.join(dir, "dist", "index.html"), next, "utf8");
      return { pid: 36036, done: Promise.resolve({ code: 0, stdout: "edited", stderr: "", errorCode: null }) };
    };
    setProjectBuildRunner(dir, runner);
    const recorded = recordElementEdit(dir, {
      route: "/",
      selector: "#visit-toggle",
      tagName: "button",
      textSnippet: "Visit hours",
      outerHtmlSnippet: `<button type="button" id="visit-toggle">Visit hours</button>`,
      sectionId: "hero",
      boundingBox: { x: 12, y: 24, width: 120, height: 44 },
      instruction: "Change button text to Book a Call",
    });
    await runElementEdit(dir, recorded.id);
    assert.match(calls[0] ?? "", /Lesson /);
    const accepted = await acceptElementEdit(dir, recorded.id);
    assert.equal(accepted.status, "accepted");
    const lessons = readLessons(dir);
    assert.equal(lessons.length, 1);
    assert.equal(lessons[0]?.sectionId, "hero");
    assert.equal(lessons[0]?.ruleId, "element");
    assert.match(lessons[0]?.note ?? "", /Book a Call\./);
    assert.equal(existsSync(path.join(dir, lessons[0]?.forwardClip ?? "")), true);
    assert.equal(existsSync(path.join(dir, lessons[0]?.reverseClip ?? "")), true);
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "qa", "scene-review.json")), false);
    assert.equal(readFileSync(path.join(dir, "DESIGN.md"), "utf8"), before);
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("a returning defect is flagged and DESIGN.md stays unchanged", async () => {
  const dir = tempDir();
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n", "utf8");
    mkdirSync(path.join(dir, "clips"), { recursive: true });
    writeFileSync(path.join(dir, "clips", "forward.webm"), Buffer.from("f"));
    writeFileSync(path.join(dir, "clips", "reverse.webm"), Buffer.from("r"));
    writeFileSync(path.join(dir, "clips", "before.png"), PNG);
    writeFileSync(path.join(dir, "clips", "after.png"), PNG);
    await acceptCorrection(dir, {
      route: "/",
      sectionId: "hero",
      ruleId: "lighting.separation",
      sectionKind: "hero",
      note: "The subject sat on a matching background. Contrast was restored.",
      hard: true,
      forwardClip: "clips/forward.webm",
      reverseClip: "clips/reverse.webm",
      beforeEvidence: "clips/before.png",
      afterEvidence: "clips/after.png",
    });
    const hits = recheckLessons(dir, [
      { route: "/", sectionId: "hero", ruleId: "lighting.separation", status: "fail" },
    ]);
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.blocking, true);
    assert.equal(readFileSync(path.join(dir, "DESIGN.md"), "utf8"), "# Design\n");
  } finally {
    removeTempDir(dir);
  }
});
