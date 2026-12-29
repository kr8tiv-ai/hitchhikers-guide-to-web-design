/**
 * Bakery section seed and Imagine retry. Offline: no Imagine calls.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  beginSectionDesign,
  failSectionImagine,
  readSectionFlow,
  retrySectionImagine,
  seedSectionsFromAnswers,
  startSectionChoice,
} from "../src/spec/section-design-flow.ts";
import { removeTempDir } from "./remove-temp.ts";

const BAKERY = [
  { id: "Q-01", value: "Sunrise Bakery" },
  { id: "Q-02", value: "Sourdough bread for offices" },
  { id: "Q-06", value: "Order a loaf" },
  { id: "Q-07", value: "A visitor reads the menu and orders" },
  { id: "Q-09", value: "Home, Menu, Contact" },
  { id: "Q-10", value: "A menu and online orders" },
  { id: "Q-11", value: "No accounts." },
];

test("Sunrise Bakery seed keeps Menu and Contact and skips Listings and Accounts", () => {
  const seeded = seedSectionsFromAnswers(BAKERY, "Sunrise Bakery");
  const text = seeded.map((section) => `${section.title} ${section.purpose}`).join(" ");
  assert.equal(seeded.some((section) => section.title === "Menu"), true);
  assert.equal(seeded.some((section) => section.title === "Contact"), true);
  assert.equal(seeded.some((section) => section.id === "listings" || section.title === "Listings"), false);
  assert.equal(seeded.some((section) => section.id === "accounts" || section.title === "Accounts"), false);
  assert.equal(/land|seller/i.test(text), false);
});

test("a negative accounts answer does not add Accounts", () => {
  for (const answer of ["No accounts.", "No sign in."]) {
    const seeded = seedSectionsFromAnswers(
      [
        { id: "Q-01", value: "Sunrise Bakery" },
        { id: "Q-09", value: "Home, Menu, Contact" },
        { id: "Q-10", value: "A menu and online orders" },
        { id: "Q-11", value: answer },
      ],
      "Sunrise Bakery",
    );
    assert.equal(
      seeded.some((section) => section.id === "accounts"),
      false,
      answer,
    );
  }
});

test("a named Menu page does not also add Listings just because answers mention menu", () => {
  const seeded = seedSectionsFromAnswers(BAKERY, "Sunrise Bakery");
  assert.equal(seeded.some((section) => section.id === "menu"), true);
  assert.equal(seeded.some((section) => section.id === "listings"), false);
});

test("retrySectionImagine puts failed options back to loading with their existing prompts", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-section-retry-"));
  try {
    startSectionChoice(dir, BAKERY, "Sunrise Bakery");
    const designed = beginSectionDesign(dir, "Sunrise Bakery");
    const prompts = designed.options.map((option) => option.prompt);
    assert.ok(prompts.length > 0);
    failSectionImagine(dir, "Grok Imagine could not draw this step.");
    const failed = readSectionFlow(dir);
    assert.equal(failed.options.every((option) => option.status === "failed"), true);
    const retried = retrySectionImagine(dir);
    assert.equal(retried.options.every((option) => option.status === "loading"), true);
    assert.deepEqual(
      retried.options.map((option) => option.prompt),
      prompts,
    );
    assert.equal(retried.imagineError, "");
  } finally {
    removeTempDir(dir);
  }
});
