/**
 * Offline compile of the saved logo, font pairing, section picks, and transition clip.
 * Imagine and Grok stay off.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  approvedRendererBlock,
  compileApprovedBuildInputs,
  transitionClipRel,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const FONT_SAMPLE = "Fraunces for headlines, Source Sans 3 for body text.";
const CHANGE_NOTE = "Make the welcome line shorter.";
const OPENING_CAPTION = "A wide opening picture carries the first line.";
const MENU_CAPTION = "The menu sits in a calm list under the heading.";

test("approvedRendererBlock includes the saved logo, font sample, section picks, change notes, and clip", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-slice-build-inputs-"));
  try {
    mkdirSync(path.join(dir, ".hitchhiker", "brand"), { recursive: true });
    mkdirSync(path.join(dir, ".hitchhiker", "section-design"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify([
        { id: "Q-01", value: "Sunrise Bakery", status: "ANSWERED" },
        { id: "Q-02", value: "Sourdough bread for offices", status: "ANSWERED" },
        { id: "Q-09", value: "Home, Menu, Contact", status: "ANSWERED" },
      ])}\n`,
    );
    writeFileSync(
      path.join(dir, ".hitchhiker", "SITE-BRIEF.md"),
      "# Site Brief\n\n## Pages\n\nHome, Menu, Contact\n\n## Limits\n\nDo not invent contact details.\n",
    );
    writeFileSync(path.join(dir, ".hitchhiker", "brand", "logo.png"), PNG);
    writeFileSync(
      path.join(dir, ".hitchhiker", "brand", "font-pairing.json"),
      `${JSON.stringify({ display: "Fraunces", body: "Source Sans 3", sample: FONT_SAMPLE }, null, 2)}\n`,
    );
    writeFileSync(path.join(dir, ".hitchhiker", "section-design", "opening-1-a.png"), PNG);
    writeFileSync(path.join(dir, ".hitchhiker", "section-design", "menu-1-a.png"), PNG);
    const clipRel = transitionClipRel("opening", "menu", "gentle-fade");
    writeFileSync(path.join(dir, clipRel), Buffer.from("clip-bytes"));
    writeFileSync(
      path.join(dir, ".hitchhiker", "section-design.json"),
      `${JSON.stringify(
        {
          sections: [
            { id: "opening", title: "Opening", purpose: "Welcome visitors to Sunrise Bakery", included: true },
            { id: "menu", title: "Menu", purpose: "Menu for Sunrise Bakery", included: true },
          ],
          designing: false,
          index: 1,
          options: [
            {
              id: "opening-1-a",
              letter: "A",
              title: "A · Full picture welcome",
              caption: OPENING_CAPTION,
              imageRel: ".hitchhiker/section-design/opening-1-a.png",
              prompt: "",
              status: "ready",
            },
            {
              id: "menu-1-a",
              letter: "A",
              title: "A · Menu list",
              caption: MENU_CAPTION,
              imageRel: ".hitchhiker/section-design/menu-1-a.png",
              prompt: "",
              status: "ready",
            },
          ],
          picks: [
            { sectionId: "opening", optionId: "opening-1-a", title: "A · Full picture welcome" },
            { sectionId: "menu", optionId: "menu-1-a", title: "A · Menu list" },
          ],
          seams: [{ from: "opening", to: "menu", transition: "gentle-fade" }],
          awaitingTransition: false,
          useEverywhere: null,
          built: false,
          stale: [],
          changeNote: CHANGE_NOTE,
          changeNoteSection: "menu",
          generation: 1,
          chosenTransition: "gentle-fade",
          imagineError: "",
          transitionNote: "",
        },
        null,
        2,
      )}\n`,
    );

    const inputs = compileApprovedBuildInputs(dir);
    assert.equal(inputs.logo.file, ".hitchhiker/brand/logo.png");
    assert.equal(inputs.font.sample, FONT_SAMPLE);
    assert.equal(inputs.sections.find((section) => section.id === "opening")?.image, ".hitchhiker/section-design/opening-1-a.png");
    assert.equal(inputs.sections.find((section) => section.id === "menu")?.image, ".hitchhiker/section-design/menu-1-a.png");
    assert.match(inputs.sections.find((section) => section.id === "opening")?.description ?? "", /wide opening picture/);
    assert.match(inputs.sections.find((section) => section.id === "menu")?.description ?? "", /calm list/);
    assert.equal(inputs.changeNote, CHANGE_NOTE);
    assert.match(inputs.sections.find((section) => section.id === "menu")?.description ?? "", /Change requested: Make the welcome line shorter/);
    assert.doesNotMatch(inputs.sections.find((section) => section.id === "opening")?.description ?? "", /Change requested/);
    assert.equal(inputs.transitions[0]?.clip, clipRel);

    const block = approvedRendererBlock(dir);
    assert.match(block, /\.hitchhiker\/brand\/logo\.png/);
    assert.match(block, new RegExp(FONT_SAMPLE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(block, /\.hitchhiker\/section-design\/opening-1-a\.png/);
    assert.match(block, /\.hitchhiker\/section-design\/menu-1-a\.png/);
    assert.match(block, /wide opening picture/);
    assert.match(block, /calm list/);
    assert.match(block, /Make the welcome line shorter/);
    assert.match(block, new RegExp(clipRel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

    const flowPath = path.join(dir, ".hitchhiker", "section-design.json");
    const flow = JSON.parse(readFileSync(flowPath, "utf8")) as { sections: Array<{ id: string }>; changeNoteSection: string };
    flow.sections = flow.sections.filter((section) => section.id !== "menu");
    flow.changeNoteSection = "menu";
    writeFileSync(flowPath, `${JSON.stringify(flow, null, 2)}\n`);
    const removedOwner = compileApprovedBuildInputs(dir);
    assert.ok(removedOwner.sections.every((section) => !section.description.includes("Change requested")));

  } finally {
    removeTempDir(dir);
  }
});
