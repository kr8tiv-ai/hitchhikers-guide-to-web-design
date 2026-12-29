/**
 * Chat-flow build plan: short queue, chosen sections, Q-09 routes, image attach.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  advanceDesignStages,
  buildSpawnArgs,
  compileApprovedBuildInputs,
  planChatSiteBuild,
  prepareSiteBuild,
  readChatBuildPlan,
  readChatBuildProgress,
  routesFromPagesAnswer,
  writeApprovedBuildInputs,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const BRIEF = `# Site Brief

## Goal

Neighbourhood sourdough bakery and morning cafe in Edmonton

## Pages

Home, Menu, Order, About, Contact Daily bake menu with loaf times, online pre-order for pickup, bakery story, and store hours One shared path.

## Features

Online pre-order for pickup and weekly bake-list newsletter

## Motion

Slow drift
`;

function project(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-chat-site-build-"));
  mkdirSync(path.join(dir, ".hitchhiker", "brand"), { recursive: true });
  mkdirSync(path.join(dir, ".hitchhiker", "section-design"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "interview.json"),
    `${JSON.stringify({
      version: 1,
      answers: [
        { id: "Q-01", value: "Sunrise Bakery", status: "ANSWERED" },
        { id: "Q-02", value: "Neighbourhood sourdough bakery and morning cafe in Edmonton", status: "ANSWERED" },
        { id: "Q-07", value: "Daily bake menu with loaf times, online pre-order for pickup, bakery story, and store hours", status: "ANSWERED" },
        { id: "Q-09", value: "Home, Menu, Order, About, Contact", status: "ANSWERED" },
        { id: "Q-10", value: "Online pre-order for pickup and weekly bake-list newsletter", status: "ANSWERED" },
        { id: "Q-21", value: "Slow drift", status: "ANSWERED" },
        { id: "Q-22", value: "Make videos with Grok Imagine", status: "ANSWERED" },
        { id: "Q-22a", value: "Fresh sourdough loaves pulled steaming from a warm stone deck oven in morning sunlight", status: "ANSWERED" },
      ],
    })}\n`,
  );
  writeFileSync(path.join(dir, ".hitchhiker", "SITE-BRIEF.md"), BRIEF);
  writeFileSync(path.join(dir, ".hitchhiker", "brand", "logo.png"), PNG);
  writeFileSync(
    path.join(dir, ".hitchhiker", "brand", "font-pairing.json"),
    `${JSON.stringify({ display: "Boska", body: "General Sans", sample: "Boska for headlines, General Sans for body text." }, null, 2)}\n`,
  );
  writeFileSync(path.join(dir, ".hitchhiker", "section-design", "opening-1-a-edit-2.png"), PNG);
  writeFileSync(path.join(dir, ".hitchhiker", "section-design", "menu-1-b.png"), PNG);
  writeFileSync(
    path.join(dir, ".hitchhiker", "section-design.json"),
    `${JSON.stringify(
      {
        sections: [
          { id: "opening", title: "Opening", purpose: "Welcome visitors", included: true },
          { id: "menu", title: "Menu", purpose: "Daily bake menu", included: true },
        ],
        designing: false,
        index: 1,
        options: [
          {
            id: "opening-1-a-edit-2",
            letter: "A",
            title: "A · Revised",
            caption: "Warm sunrise loaves",
            imageRel: ".hitchhiker/section-design/opening-1-a-edit-2.png",
            prompt: "",
            status: "ready",
          },
          {
            id: "menu-1-b",
            letter: "B",
            title: "B · Photo grid",
            caption: "A grid of pictures",
            imageRel: ".hitchhiker/section-design/menu-1-b.png",
            prompt: "",
            status: "ready",
          },
        ],
        picks: [
          { sectionId: "opening", optionId: "opening-1-a-edit-2", title: "A · Revised" },
          { sectionId: "menu", optionId: "menu-1-b", title: "B · Photo grid" },
        ],
        seams: [{ from: "opening", to: "menu", transition: "gentle-fade" }],
        awaitingTransition: false,
        useEverywhere: "gentle-fade",
        built: false,
        stale: [],
        changeNote: "",
        generation: 1,
        chosenTransition: "gentle-fade",
        imagineError: "",
        transitionNote: "",
      },
      null,
      2,
    )}\n`,
  );
  return dir;
}

test("routes come from Q-09 and stay clean page names", () => {
  assert.deepEqual(routesFromPagesAnswer("Home, Menu, Order, About, Contact"), ["Home", "Menu", "Order", "About", "Contact"]);
  const dir = project();
  try {
    const inputs = compileApprovedBuildInputs(dir);
    assert.deepEqual(inputs.routes, ["Home", "Menu", "Order", "About", "Contact"]);
    assert.equal(inputs.routes.some((route) => /loaf times|shared path|pre-order/i.test(route)), false);
  } finally {
    removeTempDir(dir);
  }
});

test("sitemap lists every chosen section in order", () => {
  const dir = project();
  try {
    writeApprovedBuildInputs(dir);
    const opened = advanceDesignStages(dir, { brief: BRIEF });
    assert.equal(opened.wrote, "sitemap");
    const sitemap = readFileSync(path.join(dir, ".hitchhiker", "sitemap.md"), "utf8");
    assert.match(sitemap, /opening/);
    assert.match(sitemap, /menu/);
    assert.equal(sitemap.includes("hero") && !sitemap.includes("opening"), false);
    const openingAt = sitemap.indexOf("opening");
    const menuAt = sitemap.indexOf("menu");
    assert.ok(openingAt >= 0 && menuAt > openingAt);
  } finally {
    removeTempDir(dir);
  }
});

test("chat build plan is a short queue with one step per chosen section", async () => {
  const dir = project();
  try {
    const ids = await prepareSiteBuild(dir, BRIEF);
    const plan = readChatBuildPlan(dir);
    assert.ok(plan);
    assert.equal(ids.length, plan.steps.length);
    assert.ok(plan.steps.length >= 6 && plan.steps.length <= 10);
    assert.deepEqual(
      plan.steps.map((step) => step.kind),
      ["tokens", "shell", "section", "section", "motion", "features", "quality", "check"],
    );
    assert.equal(plan.steps.filter((step) => step.kind === "section").map((step) => step.sectionId).join(","), "opening,menu");
    const titles = plan.steps.map((step) => step.title).join("\n");
    assert.match(titles, /Opening/);
    assert.match(titles, /Menu/);
    const promptText = ids.map((id) => readFileSync(path.join(dir, ".hitchhiker", "prompts", `${id}.md`), "utf8")).join("\n");
    assert.equal(/REQ-DEPLOY|REQ-HANDOFF|REQ-LAUNCH|REQ-PRELAUNCH|REQ-POST-DEPLOY/.test(promptText), false);
    assert.equal(plan.steps.some((step) => /deploy|handoff|launch kit/i.test(step.title)), false);
    assert.match(promptText, /Do not paste a design screenshot/);
    assert.match(promptText, /clean photography without baked-in text/);
    const opening = plan.steps.find((step) => step.sectionId === "opening");
    const menu = plan.steps.find((step) => step.sectionId === "menu");
    assert.ok(opening && menu);
    assert.equal(opening.effort, "high");
    assert.equal(plan.steps.find((step) => step.kind === "check")?.effort, "low");
    assert.ok(opening.images.some((file) => file.endsWith("opening-1-a-edit-2.png")));
    assert.ok(opening.images.some((file) => file.endsWith("logo.png")));
    assert.ok(menu.images.some((file) => file.endsWith("menu-1-b.png")));
    assert.equal(existsSync(path.join(dir, "src", "data", "routes.ts")), true);
    assert.equal(existsSync(path.join(dir, "src", "data", "sections.ts")), true);
    assert.equal(existsSync(path.join(dir, "src", "data", "requirements.ts")), true);
    assert.equal(existsSync(path.join(dir, "public", "logo.png")), true);
    assert.equal(existsSync(path.join(dir, "public", "logo.svg")), false);
    const fonts = readFileSync(path.join(dir, "src", "styles", "fonts.css"), "utf8");
    assert.match(fonts, /Boska/);
    assert.match(fonts, /General Sans/);
    const logo = readFileSync(path.join(dir, "src", "components", "Logo.astro"), "utf8");
    assert.match(logo, /\/logo\.png/);
    assert.equal(logo.includes("base64"), false);
    const sitemap = readFileSync(path.join(dir, ".hitchhiker", "sitemap.md"), "utf8");
    assert.match(sitemap, /opening/);
    assert.match(sitemap, /menu/);
    const progress = readChatBuildProgress(dir);
    assert.ok(progress);
    assert.match(progress.line, /Building 1 of 8/);
    const planned = planChatSiteBuild(dir);
    assert.equal(planned.steps.length, 8);
  } finally {
    removeTempDir(dir);
  }
});

test("spawn args attach chosen images the same way grok-cli passes them", () => {
  const dir = project();
  try {
    const prompt = path.join(dir, "section.md");
    writeFileSync(prompt, "Match the attached design.\n", "utf8");
    const image = path.join(dir, ".hitchhiker", "section-design", "opening-1-a-edit-2.png");
    const logo = path.join(dir, ".hitchhiker", "brand", "logo.png");
    const args = buildSpawnArgs(dir, prompt, undefined, { effort: "high", images: [image, logo] });
    assert.equal(args[args.indexOf("--effort") + 1], "high");
    const file = args[args.indexOf("--prompt-file") + 1];
    assert.ok(file?.endsWith(".json"));
    const blocks = JSON.parse(readFileSync(file ?? "", "utf8")) as Array<{ type: string; mimeType?: string; data?: string; text?: string }>;
    assert.equal(blocks[0]?.type, "text");
    assert.equal(blocks[0]?.text, "Match the attached design.\n");
    assert.equal(blocks[1]?.type, "image");
    assert.equal(blocks[1]?.mimeType, "image/png");
    assert.equal(blocks[2]?.type, "image");
    const older = buildSpawnArgs(dir, prompt);
    assert.equal(older[older.indexOf("--effort") + 1], "xhigh");
    assert.equal(older[older.indexOf("--prompt-file") + 1], prompt);
  } finally {
    removeTempDir(dir);
  }
});

test("the older build path still writes the long prompt queue", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-old-site-build-"));
  try {
    const ids = await prepareSiteBuild(dir, "## Goal\n\nThe site helps a visitor book a visit.\n");
    assert.ok(ids.length > 10);
    const first = readFileSync(path.join(dir, ".hitchhiker", "prompts", "001.md"), "utf8");
    assert.match(first, /effort: xhigh/);
  } finally {
    removeTempDir(dir);
  }
});
