import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  applyFlowChoice,
  applyTasteChoice,
  approvePhase,
  assumedLabel,
  canStartPhase,
  continueTailored,
  dealTailored,
  editEarlierPhase,
  emptyFlow,
  emptyTaste,
  emptyTailored,
  everyChoiceHasDestination,
  flowValuesForBuild,
  loadGallery,
  pickLogo,
  recordImagineLogo,
  readFlow,
  readSiteBrief,
  readTaste,
  resumeAgrees,
  savePickedLogo,
  startLogoIdeas,
  writeFlow,
  writeTaste,
  writeTailored,
} from "../src/index.ts";
import { fileURLToPath } from "node:url";
import { removeTempDir } from "./remove-temp.ts";

const packFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "knowledge", "galleries", "curated.json");

test("every interview question and later choice has a destination", () => {
  assert.equal(everyChoiceHasDestination(), true);
});

test("a taste choice reaches the brief file and the saved taste", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-flow-brief-"));
  try {
    const taste = applyTasteChoice(emptyTaste(), "left");
    writeTaste(dir, taste);
    applyFlowChoice(dir, "taste-left", taste.traits.join(", "));
    const brief = readSiteBrief(dir) ?? "";
    assert.match(brief, /## Vibe/);
    assert.match(brief, /calm/);
    assert.match(flowValuesForBuild(dir).vibe, /calm/);
    assert.deepEqual(readTaste(dir).traits, taste.traits);
  } finally {
    removeTempDir(dir);
  }
});

test("assumed fields show an Assumed label", () => {
  assert.equal(assumedLabel({ id: "taste", label: "Taste", value: "Calm, natural, spacious", assumed: true }), "Assumed. Calm, natural, spacious");
  assert.equal(assumedLabel({ id: "taste", label: "Taste", value: "Calm", assumed: false }), "Calm");
});

test("a later phase cannot start before the earlier phase is approved", () => {
  let flow = emptyFlow();
  assert.equal(canStartPhase(flow, "taste"), false);
  flow = approvePhase(flow, "connect");
  flow = approvePhase(flow, "project");
  assert.equal(canStartPhase(flow, "taste"), true);
  flow = editEarlierPhase(flow, "project");
  assert.ok(flow.stale.includes("taste") || flow.phase === "project");
});

test("resume keeps chat, brief, and phase in agreement", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-resume-"));
  try {
    let flow = emptyFlow();
    flow = approvePhase(flow, "connect");
    flow = approvePhase(flow, "project");
    writeFlow(dir, flow);
    const saved = readFlow(dir);
    assert.equal(resumeAgrees(saved, saved.phase, saved.chatStep), true);
    const disk = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "design-flow.json"), "utf8")) as { phase: string };
    assert.equal(disk.phase, saved.phase);
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "flow.json")), false);
  } finally {
    removeTempDir(dir);
  }
});

test("gallery and logo choices write through to saved project files", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-choice-"));
  try {
    const pack = loadGallery(packFile);
    const dealt = dealTailored(emptyTailored(), pack, { answers: [{ id: "Q-02", value: "Farmland listings" }] });
    writeTailored(dir, continueTailored(dealt.state));
    const logo = startLogoIdeas(dir, "Finca Directa");
    const picture = Buffer.from("saved-logo");
    recordImagineLogo(dir, logo.options[0]?.id ?? "", picture, "png");
    pickLogo(dir, logo.options[0]?.id ?? "");
    savePickedLogo(dir);
    const tailored = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "tailored-gallery.json"), "utf8")) as { continued: boolean };
    assert.equal(tailored.continued, true);
    const kit = readFileSync(path.join(dir, ".hitchhiker", "brand", "logo.png"));
    assert.equal(kit.equals(picture), true);
  } finally {
    removeTempDir(dir);
  }
});
