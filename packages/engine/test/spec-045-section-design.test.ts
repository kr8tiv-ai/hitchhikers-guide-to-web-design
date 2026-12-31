import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addSection,
  askSectionChange,
  beginSectionDesign,
  chooseTransition,
  clickToEditHint,
  failTransitionImagine,
  goBackSection,
  pickSectionOption,
  readSectionFlow,
  recordSectionImage,
  seedSectionsFromAnswers,
  startSectionChoice,
  toggleSection,
  videoWanted,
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

test("only an Imagine video choice can request generated transition previews", () => {
  const other = [{ id: "Q-02", value: "A film and video studio using Grok Imagine for stills" }];
  assert.equal(videoWanted(other), false);
  assert.equal(videoWanted([...other, { id: "Q-22", value: "I will upload my own videos" }]), false);
  assert.equal(videoWanted([...other, { id: "Q-22", value: "Photos only, no video" }]), false);
  assert.equal(videoWanted([...other, { id: "Q-22", value: "Make videos with Grok Imagine." }]), true);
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
    const afterFirst = readSectionFlow(dir);
    assert.equal(afterFirst.awaitingTransition, false);
    const included = afterFirst.sections.filter((section) => section.included);
    for (let index = 1; index < included.length; index += 1) {
      const next = beginSectionDesign(dir, "Finca Directa");
      for (const row of next.options) recordSectionImage(dir, row.id, Buffer.from(row.id));
      pickSectionOption(dir, next.options[0]?.id ?? "");
    }
    const afterAll = readSectionFlow(dir);
    assert.equal(afterAll.awaitingTransition, included.length > 1);
    chooseTransition(dir, "gentle-fade", true);
    const state = readSectionFlow(dir);
    assert.equal(state.picks[0]?.optionId, option.id);
    assert.equal(state.seams[0]?.transition, "gentle-fade");
    const previousPair = goBackSection(dir);
    assert.equal(previousPair.awaitingTransition, true);
    assert.equal(previousPair.index, 0);
    assert.deepEqual(previousPair.picks, state.picks);
    const previousDesign = goBackSection(dir);
    assert.equal(previousDesign.index, included.length - 1);
    assert.equal(previousDesign.options.length, 4);
    assert.ok(previousDesign.options.every(row => row.status === "ready"));
    assert.equal(previousDesign.options[0]?.id, state.picks.at(-1)?.optionId);
    assert.match(clickToEditHint(), /Edit this design/);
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

test("targeted section change revises D while preserving its design and A-C", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-section-045-targeted-change-"));
  try {
    startSectionChoice(dir, BAKERY, "Sunrise Bakery");
    const designed = beginSectionDesign(dir, "Sunrise Bakery");
    const selected = designed.options.find((option) => option.letter === "D");
    assert.ok(selected);
    const changed = askSectionChange(dir, "make the type larger", undefined, selected.id);
    const revised = changed.options.find((option) => option.letter === "D");
    assert.ok(revised);
    assert.notEqual(revised.id, selected.id);
    assert.match(revised.id, /-edit-/);
    assert.equal(revised.imageRel, `.hitchhiker/section-design/${revised.id}.png`);
    assert.equal(revised.letter, selected.letter);
    assert.equal(revised.title, selected.title);
    assert.equal(revised.caption, selected.caption);
    assert.match(revised.prompt, /make the type larger/);
    assert.equal(revised.prompt.startsWith(selected.prompt), true);
    assert.equal(revised.status, "loading");
    for (const letter of ["A", "B", "C"]) {
      assert.deepEqual(changed.options.find((option) => option.letter === letter), designed.options.find((option) => option.letter === letter));
    }
  } finally {
    removeTempDir(dir);
  }
});

test("section prompts use the chosen look and keep change notes on one section", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-section-045-prompt-"));
  try {
    startSectionChoice(dir, BAKERY, "Sunrise Bakery");
    const opening = beginSectionDesign(dir, "Sunrise Bakery", "Warm and plain", {
      brandName: "Sunrise Bakery",
      business: "Neighbourhood sourdough bakery and morning cafe in Edmonton",
      taste: "Warm and plain",
      logo: "logo.png",
      photos: "",
      earlier: "A · Revised",
      changeNote: "put the loaf on the left",
    });
    assert.equal(opening.options[0]?.prompt.includes("Welcome visitors to"), false);
    assert.equal(opening.options[0]?.prompt.includes("Earlier picks"), false);
    assert.match(opening.options[0]?.prompt ?? "", /Use this logo/);
    pickSectionOption(dir, opening.options[0]?.id ?? "");
    const look = readSectionFlow(dir).picks[0]?.look ?? "";
    assert.equal(look.includes("A ·"), false);
    const menu = beginSectionDesign(dir, "Sunrise Bakery", "Warm and plain", {
      brandName: "Sunrise Bakery",
      business: "Neighbourhood sourdough bakery and morning cafe in Edmonton",
      taste: "Warm and plain",
      logo: "logo.png",
      photos: "",
      earlier: "A · Revised",
      changeNote: "put the loaf on the left",
    });
    const menuPrompt = menu.options[0]?.prompt ?? "";
    assert.match(menuPrompt, /Do not repeat the full site header or the logo/);
    assert.equal(menuPrompt.includes("Use this logo"), false);
    assert.equal(menuPrompt.includes("A · Revised"), false);
    assert.equal(menuPrompt.includes("Earlier picks"), false);
    assert.match(menuPrompt, new RegExp(look.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.equal(menuPrompt.includes("put the loaf on the left"), false);
    askSectionChange(dir, "make the type larger");
    const changed = readSectionFlow(dir);
    assert.equal(changed.changeNoteSection, "menu");
    assert.match(changed.options[0]?.prompt ?? "", /make the type larger/);
    failTransitionImagine(dir, "Video is unavailable while Grok privacy mode or zero data retention is on. Turn off privacy mode in Grok, or set up the storage bucket Grok describes.");
    assert.match(readSectionFlow(dir).transitionError, /privacy mode/);
  } finally {
    removeTempDir(dir);
  }
});
