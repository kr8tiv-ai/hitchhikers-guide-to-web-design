/**
 * Interview Q-14 and Q-18 carry into taste and gallery state.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  carryInterviewFlow,
  readTailored,
  readTaste,
  tasteChoiceFromInterview,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

function writeAnswers(dir: string, answers: Array<{ id: string; status: string; value: string }>): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "interview.json"),
    `${JSON.stringify({ version: 1, answers, cursor: answers.length, pushedIds: [] }, null, 2)}\n`,
  );
}

test("tasteChoiceFromInterview maps skip, sides, both, and neither", () => {
  assert.equal(tasteChoiceFromInterview({ id: "Q-14", status: "SKIPPED", value: "Skip taste finding." }), "skip");
  assert.equal(tasteChoiceFromInterview({ id: "Q-14", value: "I like A" }), "left");
  assert.equal(tasteChoiceFromInterview({ id: "Q-14", value: "I like B" }), "right");
  assert.equal(tasteChoiceFromInterview({ id: "Q-14", value: "Both" }), "both");
  assert.equal(tasteChoiceFromInterview({ id: "Q-14", value: "Neither" }), "neither");
  assert.equal(tasteChoiceFromInterview(null), null);
});

test("skipping Q-14 and Q-18 marks taste assumed and the gallery skipped", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-carry-skip-"));
  try {
    writeAnswers(dir, [
      { id: "Q-01", status: "ANSWERED", value: "Rise Bakery" },
      { id: "Q-14", status: "SKIPPED", value: "Skip taste finding." },
      { id: "Q-18", status: "SKIPPED", value: "Skip the gallery." },
    ]);
    const carried = carryInterviewFlow(dir);
    assert.equal(carried.taste, "skipped");
    assert.equal(carried.gallery, "skipped");
    const taste = readTaste(dir);
    const gallery = readTailored(dir);
    assert.equal(taste.done, true);
    assert.equal(taste.assumed, true);
    assert.equal(gallery.skipped, true);
  } finally {
    removeTempDir(dir);
  }
});

test("an inline Q-14 pick and Q-18 Love finish both later steps", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-carry-pick-"));
  try {
    writeAnswers(dir, [
      { id: "Q-01", status: "ANSWERED", value: "Rise Bakery" },
      { id: "Q-02", status: "ANSWERED", value: "A neighborhood bakery for bread and pastry." },
      { id: "Q-14", status: "ANSWERED", value: "I like A" },
      { id: "Q-18", status: "ANSWERED", value: "Love Olson Kundig" },
    ]);
    const carried = carryInterviewFlow(dir);
    assert.equal(carried.taste, "picked");
    assert.equal(carried.gallery, "reacted");
    const taste = readTaste(dir);
    const gallery = readTailored(dir);
    assert.equal(taste.done, true);
    assert.equal(taste.skipped, false);
    assert.ok(taste.traits.includes("calm"));
    assert.equal(gallery.continued, true);
    assert.equal(gallery.skipped, false);
  } finally {
    removeTempDir(dir);
  }
});
