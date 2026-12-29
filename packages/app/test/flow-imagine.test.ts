/**
 * The live Imagine path is called, and the owner's words change the next pictures.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  askSectionChange,
  beginSectionDesign,
  logoBriefFromAnswers,
  moreSectionOptions,
  readLogoIdeas,
  readSectionFlow,
  refineLogo,
  showMoreLogoIdeas,
  startLogoIdeas,
  startSectionChoice,
} from "@hitchhiker/engine";
import {
  awaitFlowImagine,
  clearFlowImagineCalls,
  flowImagineCalls,
  liveFlowImagineAllowed,
  scheduleFlowImagine,
  setFlowImagineProvider,
} from "../src/flow/flow-imagine.ts";
import { removeTempDir } from "./remove-temp.ts";

const ANSWERS = [
  { id: "Q-01", value: "Northwind Bakery" },
  { id: "Q-02", value: "Sourdough bread for offices" },
  { id: "Q-06", value: "Order a loaf" },
  { id: "Q-09", value: "Home, Menu, Contact" },
  { id: "Q-10", value: "A menu and online orders" },
  { id: "Q-15", value: "Warm and plain" },
];

test("section suggestions follow the business and Imagine draws each choice", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-imagine-flow-"));
  const prompts: string[] = [];
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify({ version: 1, answers: ANSWERS.map((answer) => ({ ...answer, status: "ANSWERED" })), cursor: ANSWERS.length, pushedIds: [] }, null, 2)}\n`,
    );
    setFlowImagineProvider(dir, {
      async generateImage(req) {
        prompts.push(req.prompt);
        return [{ b64: Buffer.from(`png:${req.prompt}`).toString("base64") }];
      },
    });
    clearFlowImagineCalls();
    const brief = logoBriefFromAnswers(ANSWERS, "Warm and plain");
    startLogoIdeas(dir, brief);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    const logos = readLogoIdeas(dir);
    assert.equal(logos.options.every((option) => option.status === "ready"), true);
    assert.equal(prompts.length, 3);
    assert.match(prompts[0] ?? "", /Northwind Bakery/);
    assert.match(prompts[0] ?? "", /Sourdough bread/);
    const firstLogo = readFileSync(path.join(dir, logos.options[0]?.imageRel ?? ""));
    refineLogo(dir, brief, "make the mark round");
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    assert.match(readLogoIdeas(dir).options[0]?.prompt ?? "", /make the mark round/);
    const refined = readFileSync(path.join(dir, readLogoIdeas(dir).options[0]?.imageRel ?? ""));
    assert.notEqual(refined.equals(firstLogo), true);
    const beforeMore = readLogoIdeas(dir).options.map((option) => option.id).join(",");
    showMoreLogoIdeas(dir, brief);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    assert.notEqual(readLogoIdeas(dir).options.map((option) => option.id).join(","), beforeMore);

    const sections = startSectionChoice(dir, ANSWERS, "Northwind Bakery");
    assert.equal(sections.sections.some((section) => /land|farm/i.test(section.purpose)), false);
    assert.equal(sections.sections.some((section) => section.title === "Menu"), true);
    const designed = beginSectionDesign(dir, "Northwind Bakery", "Warm and plain", {
      brandName: "Northwind Bakery",
      business: "Sourdough bread for offices",
      taste: "Warm and plain",
      logo: "logo.png",
      photos: "Bread on a wooden board",
      earlier: "",
      changeNote: "",
    });
    assert.equal(new Set(designed.options.map((option) => option.caption)).size, 4);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    assert.equal(readSectionFlow(dir).options.every((option) => option.status === "ready"), true);
    const opening = readFileSync(path.join(dir, readSectionFlow(dir).options[0]?.imageRel ?? ""));
    moreSectionOptions(dir, "Northwind Bakery", {
      brandName: "Northwind Bakery",
      business: "Sourdough bread for offices",
      taste: "Warm and plain",
      logo: "logo.png",
      photos: "Bread on a wooden board",
      earlier: "",
      changeNote: "",
    });
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    const more = readFileSync(path.join(dir, readSectionFlow(dir).options[0]?.imageRel ?? ""));
    assert.notEqual(more.equals(opening), true);
    askSectionChange(dir, "put the loaf on the left", {
      brandName: "Northwind Bakery",
      business: "Sourdough bread for offices",
      taste: "Warm and plain",
      logo: "logo.png",
      photos: "Bread on a wooden board",
      earlier: "",
      changeNote: "",
    });
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    assert.match(readSectionFlow(dir).options[0]?.prompt ?? "", /put the loaf on the left/);
    assert.equal(flowImagineCalls().some((call) => call.prompt.includes("Northwind Bakery")), true);
    assert.equal(liveFlowImagineAllowed({ HH_CASSETTE: "replay" }), false);
    assert.equal(liveFlowImagineAllowed({}), true);
  } finally {
    setFlowImagineProvider(dir, null);
    removeTempDir(dir);
  }
});
