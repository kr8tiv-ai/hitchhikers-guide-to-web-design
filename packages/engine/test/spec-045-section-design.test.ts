import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addSection,
  beginSectionDesign,
  chooseTransition,
  clickToEditHint,
  pickSectionOption,
  readSectionFlow,
  seedSectionsFromAnswers,
  startSectionChoice,
  toggleSection,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const ANSWERS = [
  { id: "Q-01", value: "Finca Directa" },
  { id: "Q-02", value: "Farmland listings in Costa Rica" },
  { id: "Q-10", value: "Listings, search and filters" },
  { id: "Q-11", value: "Yes" },
];

test("the section list is seeded from interview answers and can be edited", () => {
  const seeded = seedSectionsFromAnswers(ANSWERS, "Finca Directa");
  assert.ok(seeded.some((section) => section.id === "opening" && section.included));
  assert.ok(seeded.some((section) => section.id === "listings" && section.included));
  assert.ok(seeded.some((section) => section.id === "footer" && section.included));
  assert.ok(seeded.some((section) => section.id === "blog" && section.included));
  const dir = mkdtempSync(path.join(tmpdir(), "hh-sections-"));
  try {
    startSectionChoice(dir, ANSWERS, "Finca Directa");
    toggleSection(dir, "about", true);
    addSection(dir, "Visit");
    const state = readSectionFlow(dir);
    assert.equal(state.sections.find((section) => section.id === "about")?.included, true);
    assert.equal(state.sections.some((section) => section.title === "Visit"), true);
  } finally {
    removeTempDir(dir);
  }
});

test("each section stores the picked option and each seam stores a transition", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-section-pick-"));
  try {
    startSectionChoice(dir, ANSWERS, "Finca Directa");
    const designed = beginSectionDesign(dir, "Finca Directa");
    assert.ok(designed.options.length >= 3 && designed.options.length <= 4);
    const option = designed.options[0];
    assert.ok(option);
    pickSectionOption(dir, option.id);
    chooseTransition(dir, "gentle-fade", false);
    const state = readSectionFlow(dir);
    assert.equal(state.picks[0]?.optionId, option.id);
    assert.equal(state.seams[0]?.transition, "gentle-fade");
    assert.match(clickToEditHint(), /Click any part/);
  } finally {
    removeTempDir(dir);
  }
});
