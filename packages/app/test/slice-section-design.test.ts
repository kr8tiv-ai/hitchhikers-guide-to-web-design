/**
 * Offline bakery section-design checks. Imagine stays stubbed and unused.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { seedSectionsFromAnswers } from "@hitchhiker/engine";
import {
  beginSectionDesign,
  failSectionImagine,
  readSectionFlow,
  retrySectionImagine,
  startSectionChoice,
} from "../../engine/src/spec/section-design-flow.ts";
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

test("a first-time bakery user gets Menu and Contact without Listings or Accounts", () => {
  const seeded = seedSectionsFromAnswers(BAKERY, "Sunrise Bakery");
  const text = seeded.map((section) => `${section.title} ${section.purpose}`).join(" ");
  assert.equal(seeded.some((section) => section.title === "Menu"), true);
  assert.equal(seeded.some((section) => section.title === "Contact"), true);
  assert.equal(seeded.some((section) => section.id === "listings"), false);
  assert.equal(seeded.some((section) => section.id === "accounts"), false);
  assert.equal(/land|seller/i.test(text), false);
});

test("retrySectionImagine reloads failed bakery designs with the same prompts", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-app-section-retry-"));
  try {
    startSectionChoice(dir, BAKERY, "Sunrise Bakery");
    const designed = beginSectionDesign(dir, "Sunrise Bakery");
    const prompts = designed.options.map((option) => option.prompt);
    failSectionImagine(dir, "Grok Imagine could not draw this step.");
    assert.equal(readSectionFlow(dir).options.every((option) => option.status === "failed"), true);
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
