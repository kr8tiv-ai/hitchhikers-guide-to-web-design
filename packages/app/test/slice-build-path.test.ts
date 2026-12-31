/**
 * prepareFlowBuild copies the saved brand logo and chosen section images
 * into reference/ so the build gate can count them. Grok stays off.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { prepareFlowBuild } from "../src/flow/flow-build.ts";
import { removeTempDir } from "./remove-temp.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const LINE = "Sunrise Bakery sells sourdough bread for offices.";

function sampleBrief(): Record<string, string> {
  return {
    goal: LINE,
    visitor: LINE,
    action: LINE,
    offer: LINE,
    vibe: LINE,
    references: LINE,
    exists: LINE,
    protected: LINE,
    motion: LINE,
    limits: LINE,
    hosting: LINE,
    maintainer: LINE,
    pages: "Home, Menu, Contact",
    features: LINE,
    cadence: LINE,
    languages: LINE,
    imagery: LINE,
    budget: LINE,
    session: LINE,
    logo: LINE,
    palette: LINE,
    coverage: LINE,
  };
}

test("prepareFlowBuild copies the saved logo and chosen section images into reference", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-slice-build-path-"));
  try {
    mkdirSync(path.join(dir, ".hitchhiker", "brand"), { recursive: true });
    mkdirSync(path.join(dir, ".hitchhiker", "section-design"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify({
        version: 1,
        answers: [
          { id: "Q-01", value: "Sunrise Bakery", status: "ANSWERED" },
          { id: "Q-02", value: "Sourdough bread for offices", status: "ANSWERED" },
          { id: "Q-09", value: "Home, Menu, Contact", status: "ANSWERED" },
        ],
        cursor: 3,
        pushedIds: [],
      })}\n`,
    );
    writeFileSync(
      path.join(dir, ".hitchhiker", "brief-pending.json"),
      `${JSON.stringify({
        status: "approved",
        draft: sampleBrief(),
        buildStarted: false,
        planApproved: true,
        error: "",
        note: "",
        fallback: true,
      })}\n`,
    );
    writeFileSync(
      path.join(dir, ".hitchhiker", "SITE-BRIEF.md"),
      "# Site Brief\n\n## Pages\n\nHome, Menu, Contact\n\n## Limits\n\nDo not invent contact details.\n",
    );
    writeFileSync(path.join(dir, ".hitchhiker", "brand", "logo.png"), PNG);
    writeFileSync(path.join(dir, ".hitchhiker", "section-design", "opening-1-a.png"), PNG);
    writeFileSync(path.join(dir, ".hitchhiker", "section-design", "menu-1-b.png"), PNG);
    writeFileSync(path.join(dir, ".hitchhiker", "section-design", "opening-1-b.png"), PNG);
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
          options: [],
          picks: [
            { sectionId: "opening", optionId: "opening-1-a", title: "A · Full picture welcome" },
            { sectionId: "menu", optionId: "menu-1-b", title: "B · Menu list" },
          ],
          seams: [{ from: "opening", to: "menu", transition: "gentle-fade" }],
          awaitingTransition: false,
          changeNote: "",
          generation: 1,
        },
        null,
        2,
      )}\n`,
    );

    try {
      await prepareFlowBuild(dir);
    } catch {
      // The copy runs before the design gate. A later gate or Grok error is fine here.
    }

    const flowDir = path.join(dir, "reference", "flow");
    assert.equal(existsSync(flowDir), true);
    const copied = readdirSync(flowDir);
    assert.equal(copied.includes("brand-logo.png"), true);
    assert.equal(copied.includes("chosen-opening-opening-1-a.png"), true);
    assert.equal(copied.includes("chosen-menu-menu-1-b.png"), true);
    assert.equal(copied.some((name) => name.includes("opening-1-b")), false);
    assert.equal(existsSync(path.join(flowDir, "brand-logo.png")), true);
    assert.equal(existsSync(path.join(flowDir, "chosen-opening-opening-1-a.png")), true);
    assert.equal(existsSync(path.join(flowDir, "chosen-menu-menu-1-b.png")), true);
  } finally {
    removeTempDir(dir);
  }
});
