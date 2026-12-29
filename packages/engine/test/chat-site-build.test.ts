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
  clearProjectBuildRunner,
  compileApprovedBuildInputs,
  ensureSiteBuild,
  loadQueue,
  planChatSiteBuild,
  prepareSiteBuild,
  readBuildRun,
  readChatBuildPlan,
  readChatBuildProgress,
  readDesignLock,
  readFlowBuildJob,
  routesFromPagesAnswer,
  setProjectBuildRunner,
  siteBuildSettled,
  writeApprovedBuildInputs,
  writeFlowBuildJob,
  type BuildSpawn,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const BRIEF = `# Site Brief

## Goal

Neighbourhood sourdough bakery and morning cafe in Edmonton

## Visitor

Neighbourhood locals One shared path.

## Offer

Pastries laminated and baked before the cafe opens The difference is still the slogan.

## Vibe

Warm, Natural Bright and airy

## References

The field is not stated yet.

## Pages

Home, Menu, Order, About, Contact Daily bake menu with loaf times, online pre-order for pickup, bakery story, and store hours One shared path.

## Coverage

Uncovered: Q-06a. Covered: Q-01, Q-09.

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
  writeFileSync(
    path.join(dir, ".hitchhiker", "tailored-gallery.json"),
    `${JSON.stringify({
      round: 1,
      shown: [],
      reactions: [
        { url: "https://tartinebakery.com", reaction: "love" },
        { url: "https://www.poilane.com", reaction: "love" },
      ],
      skipped: false,
      continued: true,
      picks: [],
    })}\n`,
  );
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
      ["shell", "section", "section", "motion", "features", "quality", "check"],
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
    assert.equal(plan.steps.find((step) => step.kind === "shell")?.effort, "medium");
    assert.equal(plan.steps.find((step) => step.kind === "check")?.effort, "medium");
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
    assert.match(progress.line, /Building 1 of 7/);
    const planned = planChatSiteBuild(dir);
    assert.equal(planned.steps.length, 7);
    const first = readFileSync(path.join(dir, ".hitchhiker", "prompts", "001.md"), "utf8");
    assert.match(first, /Create or edit only these files:/);
    assert.match(first, /Touch nothing else/);
    assert.match(first, /Do not take screenshots/);
    assert.match(first, /search the web/);
    assert.equal(first.includes("One shared path."), false);
    assert.equal(first.includes("The difference is still the slogan."), false);
    assert.equal(first.includes("The field is not stated yet."), false);
    assert.equal(first.includes("Uncovered:"), false);
    assert.equal(first.includes("A · Revised"), false);
    assert.match(first, /Warm, Natural Bright and airy/);
    assert.match(first, /tartinebakery\.com/);
    assert.match(first, /poilane\.com/);
    const tokens = readFileSync(path.join(dir, ".hitchhiker", "design", "tokens.json"), "utf8");
    assert.match(tokens, /"surface"/);
    assert.match(tokens, /"band"/);
    const brand = readFileSync(path.join(dir, ".hitchhiker", "brand", "BRAND.md"), "utf8");
    assert.match(brand, /Picked families: Boska and General Sans/);
    assert.equal(readDesignLock(dir)?.pickedId === "dir-lando-norris", false);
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
    const args = buildSpawnArgs(dir, prompt, undefined, { effort: "high", images: [image, logo], chat: true, maxTurns: 20 });
    assert.equal(args[args.indexOf("--effort") + 1], "high");
    assert.equal(args[args.indexOf("--max-turns") + 1], "20");
    assert.equal(args.includes("WebSearch(*)"), true);
    assert.equal(args.includes("WebFetch(*)"), true);
    const file = args[args.indexOf("--prompt-file") + 1];
    assert.ok(file?.endsWith(".json"));
    const blocks = JSON.parse(readFileSync(file ?? "", "utf8")) as Array<{ type: string; mimeType?: string; data?: string; text?: string }>;
    assert.equal(blocks[0]?.type, "text");
    assert.equal(blocks[0]?.text, "Match the attached design.\n");
    assert.equal(blocks[1]?.type, "image");
    assert.equal(blocks[1]?.mimeType, "image/jpeg");
    assert.equal(blocks[2]?.type, "image");
    const older = buildSpawnArgs(dir, prompt);
    assert.equal(older[older.indexOf("--effort") + 1], "xhigh");
    assert.equal(older[older.indexOf("--prompt-file") + 1], prompt);
  } finally {
    removeTempDir(dir);
  }
});

function writeShell(dir: string): void {
  mkdirSync(path.join(dir, "src", "layouts"), { recursive: true });
  mkdirSync(path.join(dir, "src", "components"), { recursive: true });
  mkdirSync(path.join(dir, "src", "pages"), { recursive: true });
  writeFileSync(path.join(dir, "src", "layouts", "Base.astro"), "<html><body><slot /></body></html>\n", "utf8");
  writeFileSync(path.join(dir, "src", "components", "Nav.astro"), "<nav>Home</nav>\n", "utf8");
  writeFileSync(
    path.join(dir, "src", "components", "Logo.astro"),
    `---\nconst alt = "Logo";\n---\n<img class="logo" src="/logo.png" alt={alt} />\n`,
    "utf8",
  );
  for (const page of ["index", "menu", "order", "about", "contact"]) {
    writeFileSync(path.join(dir, "src", "pages", `${page}.astro`), `<main>${page} from the bakery</main>\n`, "utf8");
  }
}

test("chat runner passes post-step checks when fonts are stacks and skips legacy drift", async () => {
  const dir = project();
  const prompts: string[] = [];
  const spawn: BuildSpawn = (request) => {
    const promptFile = request.args[request.args.indexOf("--prompt-file") + 1] ?? "";
    const raw = readFileSync(promptFile, "utf8");
    const text = promptFile.endsWith(".json") ? String((JSON.parse(raw) as Array<{ text?: string }>)[0]?.text ?? "") : raw;
    prompts.push(text);
    assert.equal(request.args[request.args.indexOf("--max-turns") + 1], "20");
    assert.equal(request.effort === "high" || request.effort === "medium", true);
    if (request.promptId === "001") writeShell(request.cwd);
    if (request.promptId === "002") {
      writeFileSync(path.join(request.cwd, "src", "components", "SectionOpening.astro"), "<section>Fresh loaves this morning</section>\n", "utf8");
    }
    if (request.promptId === "003") {
      writeFileSync(path.join(request.cwd, "src", "components", "SectionMenu.astro"), "<section>Today on the counter</section>\n", "utf8");
    }
    if (request.promptId === "004") {
      mkdirSync(path.join(request.cwd, "src", "scripts"), { recursive: true });
      writeFileSync(path.join(request.cwd, "src", "scripts", "motion.ts"), "export const motion = true;\n", "utf8");
      writeFileSync(path.join(request.cwd, "src", "styles", "motion.css"), "html { scroll-behavior: auto; }\n", "utf8");
    }
    if (request.promptId === "005") {
      writeFileSync(path.join(request.cwd, "src", "data", "copy.ts"), `export const copy = "Order a loaf for pickup.";\n`, "utf8");
    }
    if (request.promptId === "007") {
      mkdirSync(path.join(request.cwd, "dist"), { recursive: true });
      writeFileSync(path.join(request.cwd, "dist", "index.html"), "<main>Sunrise Bakery</main>\n", "utf8");
    }
    request.onOutput?.("Wrote the step files");
    return { pid: 424242, done: Promise.resolve({ code: 0, stdout: "", stderr: "", errorCode: null }) };
  };
  setProjectBuildRunner(dir, spawn);
  try {
    await prepareSiteBuild(dir, BRIEF);
    const fonts = readFileSync(path.join(dir, "src", "styles", "fonts.css"), "utf8");
    assert.match(fonts, /"Boska", "Iowan Old Style"/);
    await ensureSiteBuild(dir);
    await siteBuildSettled(dir);
    const queue = await loadQueue(dir);
    assert.equal(queue?.items.every((item) => item.status === "passed"), true);
    assert.equal(prompts.some((text) => text.includes("Design drift failed")), false);
    assert.equal(readBuildRun(dir)?.status, "passed");
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("a small chat check failure sends one short repair instead of the whole step", async () => {
  const dir = project();
  const seen: string[] = [];
  let repairs = 0;
  const spawn: BuildSpawn = (request) => {
    const promptFile = request.args[request.args.indexOf("--prompt-file") + 1] ?? "";
    const raw = readFileSync(promptFile, "utf8");
    const text = promptFile.endsWith(".json") ? String((JSON.parse(raw) as Array<{ text?: string }>)[0]?.text ?? "") : raw;
    seen.push(text);
    if (text.includes("Fix only these problems.")) {
      repairs += 1;
      const fonts = path.join(request.cwd, "src", "styles", "fonts.css");
      writeFileSync(fonts, readFileSync(fonts, "utf8").replace(/--font-display:[^;]+;/, '--font-display: "Boska", Georgia, serif;'), "utf8");
      return { pid: 424242, done: Promise.resolve({ code: 0, stdout: "", stderr: "", errorCode: null }) };
    }
    if (request.promptId === "001" && repairs === 0 && seen.filter((row) => row.includes("Build the page shell")).length === 1) {
      writeShell(request.cwd);
      writeFileSync(
        path.join(request.cwd, "src", "styles", "fonts.css"),
        ':root { --font-display: "Comic Sans MS", sans-serif; --font-body: "General Sans", sans-serif; }\n',
        "utf8",
      );
    } else if (request.promptId === "001") {
      writeShell(request.cwd);
    }
    if (request.promptId === "002") {
      writeFileSync(path.join(request.cwd, "src", "components", "SectionOpening.astro"), "<section>Fresh loaves this morning</section>\n", "utf8");
    }
    if (request.promptId === "003") {
      writeFileSync(path.join(request.cwd, "src", "components", "SectionMenu.astro"), "<section>Today on the counter</section>\n", "utf8");
    }
    if (request.promptId === "004") {
      mkdirSync(path.join(request.cwd, "src", "scripts"), { recursive: true });
      writeFileSync(path.join(request.cwd, "src", "scripts", "motion.ts"), "export const motion = true;\n", "utf8");
      writeFileSync(path.join(request.cwd, "src", "styles", "motion.css"), "html { scroll-behavior: auto; }\n", "utf8");
    }
    if (request.promptId === "005") {
      writeFileSync(path.join(request.cwd, "src", "data", "copy.ts"), `export const copy = "Order a loaf for pickup.";\n`, "utf8");
    }
    if (request.promptId === "007") {
      mkdirSync(path.join(request.cwd, "dist"), { recursive: true });
      writeFileSync(path.join(request.cwd, "dist", "index.html"), "<main>Sunrise Bakery</main>\n", "utf8");
    }
    return { pid: 424242, done: Promise.resolve({ code: 0, stdout: "", stderr: "", errorCode: null }) };
  };
  setProjectBuildRunner(dir, spawn);
  try {
    await prepareSiteBuild(dir, BRIEF);
    await ensureSiteBuild(dir);
    await siteBuildSettled(dir);
    assert.equal(repairs, 1);
    assert.equal(seen.some((text) => text.startsWith("Fix only these problems.")), true);
    const repair = seen.find((text) => text.includes("Fix only these problems.")) ?? "";
    assert.equal(repair.includes("## Site Brief"), false);
    assert.equal((await loadQueue(dir))?.items[0]?.status, "passed");
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("a dead chat build is marked failed so the desk can offer the build again", async () => {
  const dir = project();
  try {
    await prepareSiteBuild(dir, BRIEF);
    writeFlowBuildJob(dir, { jobId: "started", revision: "", preview: "", error: "" });
    writeFileSync(
      path.join(dir, ".hitchhiker", "build-run.json"),
      `${JSON.stringify({
        promptId: "001",
        status: "running",
        model: "grok-4.7-build-fast",
        effort: "medium",
        startedAt: "2026-10-13T00:00:00.000Z",
        elapsedMs: 10,
        lastLines: ["Building"],
        filesWritten: [],
        reason: "",
        pid: 999999,
      })}\n`,
      "utf8",
    );
    const run = readBuildRun(dir);
    assert.equal(run?.status, "failed");
    assert.match(run?.reason ?? "", /stopped before it finished/);
    assert.match(readFlowBuildJob(dir)?.error ?? "", /stopped before it finished/);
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
