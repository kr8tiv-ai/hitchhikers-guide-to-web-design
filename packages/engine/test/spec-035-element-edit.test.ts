/**
 * Spec 035. Bounded click-to-edit on one preview element, with accept and revert.
 * Offline: disposable projects, stub Grok CLI runner, no paid API.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  ELEMENT_EDITS_REL,
  acceptElementEdit,
  clearProjectBuildRunner,
  designLockMatches,
  outputDigest,
  paidApiOptedIn,
  readBuildRevision,
  readElementEditHistory,
  ensureSiteBuild,
  recordElementEdit,
  revertElementEdit,
  runElementEdit,
  setElementEditGateHook,
  setProjectBuildRunner,
  writeBuildRevision,
  writeDesignLock,
  type BuildSpawn,
  type ElementEditTarget,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

// Spec 036a reruns the design gates on Accept. These Spec 035 cases stub that
// rerun so they stay about apply, accept, and revert.
setElementEditGateHook(async () => undefined);

const WHEN = "2026-12-29T01:00:00.000Z";
const BEFORE_BUTTON = "Visit hours";
const AFTER_BUTTON = "Book a Call";

function sha(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function pageHtml(button: string): string {
  return `<!doctype html><html><body><section id="hero" data-section="hero"><h1>Still water</h1><button type="button" id="visit-toggle">${button}</button></section></body></html>\n`;
}

function seedProject(dir: string, button = BEFORE_BUTTON): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  mkdirSync(path.join(dir, "dist"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeFileSync(path.join(dir, "index.html"), pageHtml(button), "utf8");
  writeFileSync(path.join(dir, "dist", "index.html"), pageHtml(button), "utf8");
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
    textSnippet: BEFORE_BUTTON,
    outerHtmlSnippet: `<button type="button" id="visit-toggle">${BEFORE_BUTTON}</button>`,
    sectionId: "hero",
    boundingBox: { x: 12, y: 24, width: 120, height: 44 },
  };
}

function promptFile(args: readonly string[]): string {
  const at = args.indexOf("--prompt-file");
  const file = at >= 0 ? args[at + 1] : undefined;
  if (typeof file !== "string" || file.trim() === "") throw new Error("The stub runner needs a prompt file.");
  return file;
}

function stubRunner(dir: string, calls: string[]): BuildSpawn {
  return (request) => {
    const prompt = readFileSync(promptFile(request.args), "utf8");
    calls.push(prompt);
    if (paidApiOptedIn(dir)) throw new Error("The subscription path must not opt into the paid API.");
    if (request.command !== "grok") throw new Error("Element edits stay on the Grok CLI runner.");
    const instruction = /Owner instruction:\s*(.+)/.exec(prompt)?.[1] ?? prompt;
    const next = /Shorter hours/.test(instruction) ? "Shorter hours" : /Book a Call/.test(instruction) ? AFTER_BUTTON : BEFORE_BUTTON;
    writeFileSync(path.join(dir, "index.html"), pageHtml(next), "utf8");
    writeFileSync(path.join(dir, "dist", "index.html"), pageHtml(next), "utf8");
    return {
      pid: 35035,
      done: Promise.resolve({ code: 0, stdout: "edited", stderr: "", errorCode: null }),
    };
  };
}

test("a click-to-edit request records history and runs one bounded Grok CLI edit", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-035-apply-"));
  const calls: string[] = [];
  try {
    seedProject(dir);
    setProjectBuildRunner(dir, stubRunner(dir, calls));
    const recorded = recordElementEdit(dir, { ...target(), instruction: "Change button text to Book a Call" }, WHEN);
    assert.equal(recorded.status, "requested");
    assert.equal(recorded.selector, "#visit-toggle");
    assert.equal(existsSync(path.join(dir, ELEMENT_EDITS_REL)), true);
    const applied = await runElementEdit(dir, recorded.id);
    assert.equal(applied.status, "applied");
    assert.equal(calls.length, 1);
    assert.match(calls[0] ?? "", /#visit-toggle/);
    assert.match(calls[0] ?? "", /Change button text to Book a Call/);
    assert.match(calls[0] ?? "", /hero/);
    assert.match(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), /Book a Call/);
    assert.equal(paidApiOptedIn(dir), false);
    const history = readElementEditHistory(dir);
    assert.equal(history.length, 1);
    assert.equal(history[0]?.status, "applied");
    assert.equal(typeof history[0]?.backupRef, "string");
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("Accept keeps the edited bytes and updates the built revision record", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-035-accept-"));
  const calls: string[] = [];
  try {
    seedProject(dir);
    const beforeDigest = outputDigest(dir);
    setProjectBuildRunner(dir, stubRunner(dir, calls));
    const recorded = recordElementEdit(dir, { ...target(), instruction: "Change button text to Book a Call" }, WHEN);
    await runElementEdit(dir, recorded.id);
    const accepted = await acceptElementEdit(dir, recorded.id);
    assert.equal(accepted.status, "accepted");
    const revision = readBuildRevision(dir);
    assert.equal(revision.outputDigest, outputDigest(dir));
    assert.notEqual(revision.outputDigest, beforeDigest);
    assert.match(readFileSync(path.join(dir, "index.html"), "utf8"), /Book a Call/);
    assert.equal(designLockMatches(dir), true);
    assert.equal(readFileSync(path.join(dir, "DESIGN.md"), "utf8").includes("Book a Call"), false);
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("Revert restores exact pre-edit source and output bytes and keeps both history rows", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-035-revert-"));
  const calls: string[] = [];
  try {
    seedProject(dir);
    setProjectBuildRunner(dir, stubRunner(dir, calls));
    const first = recordElementEdit(dir, { ...target(), instruction: "Change button text to Book a Call" }, WHEN);
    await runElementEdit(dir, first.id);
    await acceptElementEdit(dir, first.id);

    const sourceBefore = sha(path.join(dir, "index.html"));
    const outputBefore = sha(path.join(dir, "dist", "index.html"));
    const revisionBefore = readBuildRevision(dir);
    const second = recordElementEdit(
      dir,
      { ...target(), textSnippet: AFTER_BUTTON, instruction: "Change button text to Shorter hours" },
      WHEN,
    );
    await runElementEdit(dir, second.id);
    assert.match(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), /Shorter hours/);
    const reverted = await revertElementEdit(dir, second.id);
    assert.equal(reverted.status, "reverted");
    assert.equal(sha(path.join(dir, "index.html")), sourceBefore);
    assert.equal(sha(path.join(dir, "dist", "index.html")), outputBefore);
    assert.equal(readBuildRevision(dir).outputDigest, revisionBefore.outputDigest);
    const history = readElementEditHistory(dir);
    assert.equal(history.length, 2);
    assert.equal(history[0]?.status, "accepted");
    assert.equal(history[1]?.status, "reverted");
    assert.equal(calls.length, 2);
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("element edits serialize with the build runner and never start a paid API call", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-035-serial-"));
  let running = 0;
  let maxRunning = 0;
  try {
    seedProject(dir);
    mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: false })}\n`, "utf8");
    setProjectBuildRunner(dir, (request) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      const prompt = readFileSync(promptFile(request.args), "utf8");
      if (/xai|api\.x\.ai|paid api/i.test(prompt) && !/do not call/i.test(prompt)) {
        throw new Error("The element edit prompt asked for a paid API.");
      }
      writeFileSync(path.join(dir, "index.html"), pageHtml(AFTER_BUTTON), "utf8");
      writeFileSync(path.join(dir, "dist", "index.html"), pageHtml(AFTER_BUTTON), "utf8");
      return {
        pid: 35036,
        done: new Promise((resolve) => {
          setTimeout(() => {
            running -= 1;
            resolve({ code: 0, stdout: "edited", stderr: "", errorCode: null });
          }, 40);
        }),
      };
    });
    const first = recordElementEdit(dir, { ...target(), instruction: "Change button text to Book a Call" }, WHEN);
    const second = recordElementEdit(dir, { ...target(), instruction: "Change button text to Book a Call" }, WHEN);
    const started = runElementEdit(dir, first.id);
    await assert.rejects(() => runElementEdit(dir, second.id), /already running|wait/i);
    await started;
    assert.equal(maxRunning, 1);
    assert.equal(paidApiOptedIn(dir), false);
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("a site build waits its turn while an element edit is writing the project", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-035-queue-"));
  try {
    seedProject(dir);
    setProjectBuildRunner(dir, (request) => {
      const prompt = readFileSync(promptFile(request.args), "utf8");
      writeFileSync(path.join(dir, "index.html"), pageHtml(AFTER_BUTTON), "utf8");
      writeFileSync(path.join(dir, "dist", "index.html"), pageHtml(AFTER_BUTTON), "utf8");
      return {
        pid: 35039,
        done: new Promise((resolve) => {
          setTimeout(() => resolve({ code: 0, stdout: prompt.slice(0, 12), stderr: "", errorCode: null }), 50);
        }),
      };
    });
    const recorded = recordElementEdit(dir, { ...target(), instruction: "Change button text to Book a Call" }, WHEN);
    const started = runElementEdit(dir, recorded.id);
    await assert.rejects(() => ensureSiteBuild(dir), /element edit/i);
    await started;
    assert.match(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), /Book a Call/);
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("Revert refuses to wipe a later project change", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-035-stale-"));
  const calls: string[] = [];
  try {
    seedProject(dir);
    setProjectBuildRunner(dir, stubRunner(dir, calls));
    const recorded = recordElementEdit(dir, { ...target(), instruction: "Change button text to Book a Call" }, WHEN);
    await runElementEdit(dir, recorded.id);
    writeFileSync(path.join(dir, "later-note.txt"), "owner uploaded this after the edit\n", "utf8");
    await assert.rejects(() => revertElementEdit(dir, recorded.id), /later work/i);
    assert.equal(readFileSync(path.join(dir, "later-note.txt"), "utf8"), "owner uploaded this after the edit\n");
    assert.match(readFileSync(path.join(dir, "index.html"), "utf8"), /Book a Call/);
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});
