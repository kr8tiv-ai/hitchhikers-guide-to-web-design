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
import { failSectionImagine, retrySectionImagine } from "../src/spec/section-design-flow.ts";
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

const BAKERY = [
  { id: "Q-01", value: "Sunrise Bakery" },
  { id: "Q-02", value: "Sourdough bread for offices" },
  { id: "Q-06", value: "Order a loaf" },
  { id: "Q-07", value: "A visitor reads the menu and orders" },
  { id: "Q-09", value: "Home, Menu, Contact" },
  { id: "Q-10", value: "A menu and online orders" },
  { id: "Q-11", value: "No accounts." },
];

test("a first-time bakery seed keeps Menu and Contact without Listings or Accounts", () => {
  const seeded = seedSectionsFromAnswers(BAKERY, "Sunrise Bakery");
  const text = seeded.map((section) => `${section.title} ${section.purpose}`).join(" ");
  assert.equal(seeded.some((section) => section.title === "Menu"), true);
  assert.equal(seeded.some((section) => section.title === "Contact"), true);
  assert.equal(seeded.some((section) => section.id === "listings"), false);
  assert.equal(seeded.some((section) => section.id === "accounts"), false);
  assert.equal(/land|seller/i.test(text), false);
});

test("retrySectionImagine restores failed section options to loading", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-section-045-retry-"));
  try {
    startSectionChoice(dir, BAKERY, "Sunrise Bakery");
    const designed = beginSectionDesign(dir, "Sunrise Bakery");
    const prompts = designed.options.map((option) => option.prompt);
    failSectionImagine(dir, "Imagine failed");
    const retried = retrySectionImagine(dir);
    assert.equal(retried.options.every((option) => option.status === "loading"), true);
    assert.deepEqual(
      retried.options.map((option) => option.prompt),
      prompts,
    );
  } finally {
    removeTempDir(dir);
  }
});
