/**
 * Chat-flow build plan: short queue, chosen sections, Q-09 routes, image attach.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  advanceDesignStages,
  buildSpawnArgs,
  clearProjectBuildRunner,
  chatCloseFindings,
  compileApprovedBuildInputs,
  ensureSiteBuild,
  loadQueue,
  planChatSiteBuild,
  prepareChatSectionMedia,
  prepareSiteBuild,
  readBuildRun,
  readChatBuildPlan,
  readChatBuildProgress,
  readBriefDesk,
  readDesignLock,
  readFlowBuildJob,
  readSectionMedia,
  routesFromPagesAnswer,
  setChatImagineDeps,
  setChatImagineProvider,
  setChatMediaRunner,
  setChromiumProbe,
  setCompGateDeps,
  retrySiteBuild,
  setProjectBuildRunner,
  siteBuildSettled,
  startChatSiteBuild,
  writeApprovedBuildInputs,
  writeFlowBuildJob,
  writeSectionMedia,
  type BuildSpawn,
} from "../src/index.ts";
import { contrastRatio } from "../src/brand/kit-from-interview.ts";
import { explicitChatNoChanges, finishChatSiteBuild } from "../src/guide/chat-site-build.ts";
import { chatSectionVideoRel } from "../src/guide/chat-section-media.ts";
import { designDriftFindings } from "../src/spec/design-drift.ts";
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
      ["shell", "section", "section", "motion", "features", "quality"],
    );
    assert.equal(plan.steps.filter((step) => step.kind === "section").map((step) => step.sectionId).join(","), "opening,menu");
    const titles = plan.steps.map((step) => step.title).join("\n");
    assert.match(titles, /Opening/);
    assert.match(titles, /Menu/);
    const promptText = ids.map((id) => readFileSync(path.join(dir, ".hitchhiker", "prompts", `${id}.md`), "utf8")).join("\n");
    assert.equal(/REQ-DEPLOY|REQ-HANDOFF|REQ-LAUNCH|REQ-PRELAUNCH|REQ-POST-DEPLOY/.test(promptText), false);
    assert.equal(plan.steps.some((step) => /deploy|handoff|launch kit/i.test(step.title)), false);
    assert.match(promptText, /self-contained Astro component/);
    assert.match(promptText, /scoped CSS/);
    assert.match(promptText, /\/sections\/opening-1\.png/);
    assert.equal(/REQ-CHAT-SECTION|REQ-STRUCT-|REQ-COPY-|REQ-IMAGE-/.test(promptText), false);
    assert.equal(promptText.includes("Generate or reuse clean photography"), false);
    const opening = plan.steps.find((step) => step.sectionId === "opening");
    const menu = plan.steps.find((step) => step.sectionId === "menu");
    assert.ok(opening && menu);
    assert.equal(opening.files.join(","), "src/components/SectionOpening.astro");
    assert.equal(opening.effort, "high");
    assert.equal(plan.steps.find((step) => step.kind === "shell")?.effort, "medium");
    assert.equal(plan.steps.find((step) => step.kind === "quality")?.effort, "medium");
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
    assert.match(progress.line, /Building 1 of 6/);
    const planned = planChatSiteBuild(dir);
    assert.equal(planned.steps.length, 6);
    assert.equal(existsSync(path.join(dir, "public", "sections", "opening-1.webp")), false);
    assert.equal(existsSync(path.join(dir, "public", "sections", "opening-1.png")), false);
    assert.equal(existsSync(path.join(dir, "public", "sections", "menu-1.png")), false);
    const first = readFileSync(path.join(dir, ".hitchhiker", "prompts", "001.md"), "utf8");
    assert.match(first, /Return the file contents directly as JSON/);
    assert.match(first, /## tokens.css/);
    assert.match(first, /--color-paper/);
    assert.equal(first.includes("Create or edit only these files:"), false);
    assert.equal(first.includes("Touch nothing else"), false);
    assert.equal(first.includes("take screenshots"), false);
    assert.equal(first.includes("search the web"), false);
    assert.equal(first.includes("REQ-"), false);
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
    const args = buildSpawnArgs(dir, prompt, undefined, { effort: "high", images: [image, logo], chat: true, maxTurns: 1 });
    assert.equal(args[args.indexOf("--effort") + 1], "high");
    assert.equal(args[args.indexOf("--max-turns") + 1], "1");
    assert.equal(args[args.indexOf("--tools") + 1], "read_file");
    assert.equal(args[args.indexOf("--disallowed-tools") + 1], "read_file,search_tool,use_tool");
    assert.equal(args.includes("--json-schema"), true);
    assert.equal(args[args.indexOf("--output-format") + 1], "json");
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

function shellFiles(): Array<{ path: string; content: string }> {
  return [
    {
      path: "src/layouts/Base.astro",
      content: '<html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" /></head><body><slot /></body></html>\n',
    },
    { path: "src/components/Nav.astro", content: "<nav>Home</nav>\n" },
    { path: "src/components/Logo.astro", content: `---\nconst alt = "Logo";\n---\n<img class="logo" src="/logo.png" alt={alt} />\n` },
    ...["menu", "order", "about", "contact"].map((page) => ({
      path: `src/pages/${page}.astro`,
      content: `<main>${page} from the bakery</main>\n`,
    })),
  ];
}

function filesForPrompt(promptId: string): Array<{ path: string; content: string }> {
  if (promptId === "001") return shellFiles();
  if (promptId === "002") return [{ path: "src/components/SectionOpening.astro", content: "<section>Fresh loaves this morning</section>\n" }];
  if (promptId === "003") return [{ path: "src/components/SectionMenu.astro", content: "<section>Today on the counter</section>\n" }];
  if (promptId === "004") {
    return [
      { path: "src/scripts/motion.ts", content: "export const motion = true;\n" },
      { path: "src/styles/motion.css", content: "html { scroll-behavior: auto; }\n" },
    ];
  }
  if (promptId === "005") return [{ path: "src/data/copy.ts", content: `export const copy = "Order a loaf for pickup.";\n` }];
  return [];
}

function chatReply(files: Array<{ path: string; content: string }>): { pid: number; done: Promise<{ code: number; stdout: string; stderr: string; errorCode: null }> } {
  return { pid: 424242, done: Promise.resolve({ code: 0, stdout: JSON.stringify({ files }), stderr: "", errorCode: null }) };
}

test("only an explicit no-change result counts as an empty visual review", () => {
  assert.equal(explicitChatNoChanges(""), false);
  assert.equal(explicitChatNoChanges("Files were not returned"), false);
  assert.equal(explicitChatNoChanges(JSON.stringify({ files: [{}] })), false);
  assert.equal(explicitChatNoChanges(JSON.stringify({ structured_output: { files: [] } })), true);
});

function offlineReview(dir: string, views: string[] = []): void {
  setCompGateDeps(dir, {
    preview: async () => ({ url: "http://127.0.0.1:1234/", port: 1234, close: async () => {} }),
    shoot: async ({ view, out, viewport }) => {
      views.push(view);
      writeFileSync(out, PNG);
      return viewport;
    },
  });
}

test("a missing browser stops only the visual review and retry captures both views", async () => {
  const dir = project();
  const calls: string[] = [];
  const views: string[] = [];
  setProjectBuildRunner(dir, (req) => {
    calls.push(req.promptId);
    return chatReply(filesForPrompt(req.promptId));
  });
  setChromiumProbe(() => false, dir);
  try {
    await prepareSiteBuild(dir, BRIEF);
    const quality = readChatBuildPlan(dir)?.steps.find((step) => step.kind === "quality");
    assert.ok(quality);
    await ensureSiteBuild(dir);
    await siteBuildSettled(dir);
    assert.equal(readBuildRun(dir)?.status, "failed");
    assert.match(readBuildRun(dir)?.reason ?? "", /Visual review could not run.*Chromium/);
    assert.equal(existsSync(path.join(dir, "dist", "index.html")), true);
    const queue = await loadQueue(dir);
    assert.equal(queue?.items.find((item) => item.id === quality.id)?.status, "failed");
    assert.ok(queue?.items.filter((item) => item.id !== quality.id).every((item) => item.status === "passed"));
    assert.equal(calls.includes(quality.id), false);
    const count = calls.length;
    let closed = false;
    setCompGateDeps(dir, {
      preview: async () => ({ url: "http://127.0.0.1:1234/", port: 1234, close: async () => { closed = true; } }),
      shoot: async () => { throw new Error("no capture"); },
    });
    await retrySiteBuild(dir, quality.id);
    await siteBuildSettled(dir);
    assert.equal(closed, true);
    assert.equal(readBuildRun(dir)?.status, "failed");
    assert.match(readBuildRun(dir)?.reason ?? "", /desktop and phone screenshots/);
    assert.equal(calls.length, count);
    offlineReview(dir, views);
    await retrySiteBuild(dir, quality.id);
    await siteBuildSettled(dir);
    assert.deepEqual(views, ["desktop", "mobile"]);
    assert.deepEqual(calls.slice(count), [quality.id]);
    assert.equal(readBuildRun(dir)?.status, "passed");
  } finally {
    setChromiumProbe(null, dir);
    setCompGateDeps(dir, null);
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("chat runner passes post-step checks when fonts are stacks and skips legacy drift", async (t) => {
  const dir = project();
  offlineReview(dir);
  t.after(() => setCompGateDeps(dir, null));
  const prompts: string[] = [];
  const spawn: BuildSpawn = (request) => {
    const promptFile = request.args[request.args.indexOf("--prompt-file") + 1] ?? "";
    const raw = readFileSync(promptFile, "utf8");
    const text = promptFile.endsWith(".json") ? String((JSON.parse(raw) as Array<{ text?: string }>)[0]?.text ?? "") : raw;
    prompts.push(text);
    assert.equal(request.args[request.args.indexOf("--max-turns") + 1], "1");
    assert.equal(request.args[request.args.indexOf("--tools") + 1], "read_file");
    assert.equal(request.args[request.args.indexOf("--disallowed-tools") + 1], "read_file,search_tool,use_tool");
    assert.equal(request.effort === "high" || request.effort === "medium", true);
    if (request.promptId === "001") {
      mkdirSync(path.join(request.cwd, "reference", "comps"), { recursive: true });
      writeFileSync(path.join(request.cwd, "reference", "comps", "home.png"), PNG);
    }
    return chatReply(filesForPrompt(request.promptId));
  };
  setProjectBuildRunner(dir, spawn);
  try {
    await prepareSiteBuild(dir, BRIEF);
    const fonts = readFileSync(path.join(dir, "src", "styles", "fonts.css"), "utf8");
    assert.match(fonts, /--font-display: "Boska";/);
    await ensureSiteBuild(dir);
    await siteBuildSettled(dir);
    const queue = await loadQueue(dir);
    assert.equal(queue?.items.every((item) => item.status === "passed"), true, readBuildRun(dir)?.reason);
    assert.equal(prompts.some((text) => text.includes("Design drift failed")), false);
    assert.equal(readBuildRun(dir)?.status, "passed");
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("a missing section file is sent back once for a corrected file", async (t) => {
  const dir = project();
  offlineReview(dir);
  t.after(() => setCompGateDeps(dir, null));
  const seen: string[] = [];
  let corrections = 0;
  const spawn: BuildSpawn = (request) => {
    const promptFile = request.args[request.args.indexOf("--prompt-file") + 1] ?? "";
    const raw = readFileSync(promptFile, "utf8");
    const text = promptFile.endsWith(".json") ? String((JSON.parse(raw) as Array<{ text?: string }>)[0]?.text ?? "") : raw;
    seen.push(text);
    if (text.includes("Return corrected file contents")) {
      corrections += 1;
      return chatReply(filesForPrompt(request.promptId));
    }
    if (request.promptId === "002" && corrections === 0) return chatReply([]);
    return chatReply(filesForPrompt(request.promptId));
  };
  setProjectBuildRunner(dir, spawn);
  try {
    await prepareSiteBuild(dir, BRIEF);
    await ensureSiteBuild(dir);
    await siteBuildSettled(dir);
    assert.equal(corrections, 1);
    const repair = seen.find((text) => text.includes("Return corrected file contents")) ?? "";
    assert.match(repair, /SectionOpening\.astro is missing/);
    assert.equal(repair.includes("## Site Brief"), false);
    assert.equal((await loadQueue(dir))?.items.find((item) => item.id === "002")?.status, "passed");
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

test("chat fonts follow DESIGN.md when no pairing was saved", async () => {
  const dir = project();
  try {
    rmSync(path.join(dir, ".hitchhiker", "brand", "font-pairing.json"), { force: true });
    writeFileSync(
      path.join(dir, "DESIGN.md"),
      `---
typography:
  display:
    fontFamily: "General Sans"
  body:
    fontFamily: "General Sans"
---

## Typography

Families: General Sans.
`,
    );
    await prepareSiteBuild(dir, BRIEF);
    const fonts = readFileSync(path.join(dir, "src", "styles", "fonts.css"), "utf8");
    assert.match(fonts, /--font-display: "General Sans";/);
    assert.match(fonts, /--font-body: "General Sans";/);
    assert.equal(fonts.includes("Fraunces"), false);
    const fontFindings = designDriftFindings(dir).filter((finding) => finding.includes("fonts.css"));
    assert.deepEqual(fontFindings, []);
  } finally {
    removeTempDir(dir);
  }
});

function bakeryProject(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-chat-bakery-"));
  const fixture = bakeryFixtureDir();
  if (fixture !== "") {
    cpSync(fixture, dir, { recursive: true });
  } else {
    cpSync(project(), dir, { recursive: true });
    writeBakeryImages(dir);
  }
  for (const rel of [
    "DESIGN.md",
    "VISUAL-CONSTITUTION.md",
    "VISUAL-TRUTH.md",
    "src",
    "public",
    "dist",
    ".hitchhiker/queue.json",
    ".hitchhiker/prompts",
    ".hitchhiker/build-run.json",
    ".hitchhiker/flow-build-job.json",
    ".hitchhiker/design-lock.json",
    ".hitchhiker/chat-build-plan.json",
    ".hitchhiker/chat-build-progress.json",
  ]) {
    rmSync(path.join(dir, rel), { recursive: true, force: true });
  }
  const pendingPath = path.join(dir, ".hitchhiker", "brief-pending.json");
  if (existsSync(pendingPath)) {
    const pending = JSON.parse(readFileSync(pendingPath, "utf8")) as Record<string, unknown>;
    pending.buildStarted = false;
    pending.error = "";
    writeFileSync(pendingPath, `${JSON.stringify(pending, null, 2)}\n`, "utf8");
  } else {
    writeFileSync(
      pendingPath,
      `${JSON.stringify({
        status: "approved",
        draft: {
          goal: "Neighbourhood sourdough bakery and morning cafe in Edmonton",
          visitor: "Neighbourhood locals",
          action: "Order bread for pickup",
          offer: "Pastries laminated and baked before the cafe opens",
          vibe: "Warm, Natural Bright and airy",
          references: "https://tartinebakery.com/\nhttps://www.poilane.com/",
          exists: "I am starting from nothing",
          protected: "The field is not stated yet.",
          motion: "Slow drift",
          limits: "Privacy, Terms",
          hosting: "The field is not stated yet.",
          maintainer: "The field is not stated yet.",
          pages: "Home, Menu, Order, About, Contact",
          features: "Online pre-order for pickup and weekly bake-list newsletter",
          cadence: "No",
          languages: "English",
          imagery: "Make videos with Grok Imagine Fresh sourdough loaves",
          budget: "The field is not stated yet.",
          session: "Sunrise Bakery",
          logo: "Yes, make logo ideas",
          palette: "Suggest colors for me",
          coverage: "Covered: Q-01, Q-09.",
        },
        buildStarted: false,
        planApproved: true,
        error: "",
        fallback: true,
      })}\n`,
      "utf8",
    );
  }
  return dir;
}

function bakeryFixtureDir(): string {
  const candidates = [
    "/tmp/bakery-fixture",
    "/home/ubuntu/.cursor/projects/agent-repos-hitchhikers-guide-to-web-design/uploads/bakery-fixture_4a15.zip",
  ];
  if (existsSync("/tmp/bakery-fixture/.hitchhiker/interview.json")) return "/tmp/bakery-fixture";
  const zip = candidates[1] ?? "";
  if (zip !== "" && existsSync(zip)) {
    const dest = mkdtempSync(path.join(tmpdir(), "hh-bakery-fixture-"));
    const unzip = spawnSync("unzip", ["-q", zip, "-d", dest], { encoding: "utf8" });
    if (unzip.status === 0 && existsSync(path.join(dest, ".hitchhiker", "interview.json"))) return dest;
    const nested = path.join(dest, "bakery-fixture");
    if (existsSync(path.join(nested, ".hitchhiker", "interview.json"))) return nested;
  }
  return "";
}

function writeBakeryImages(dir: string): void {
  const files = [
    path.join(dir, ".hitchhiker", "brand", "logo.png"),
    path.join(dir, ".hitchhiker", "section-design", "opening-1-a-edit-2.png"),
    path.join(dir, ".hitchhiker", "section-design", "menu-1-b.png"),
  ];
  for (const file of files) {
    mkdirSync(path.dirname(file), { recursive: true });
    const made = spawnSync(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=0xfef9f3:s=96x96",
        "-vf",
        "drawbox=x=0:y=0:w=28:h=96:color=0x190200:t=fill,drawbox=x=68:y=0:w=28:h=96:color=0x5e6548:t=fill",
        "-frames:v",
        "1",
        file,
      ],
      { encoding: "utf8" },
    );
    if (made.status !== 0) writeFileSync(file, PNG);
  }
}

function hexDistance(left: string, right: string): number {
  const parse = (hex: string) => {
    const value = Number.parseInt(hex.slice(1), 16);
    return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
  };
  const a = parse(left);
  const b = parse(right);
  return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
}

function chatSpawn(): BuildSpawn {
  return (request) => chatReply(filesForPrompt(request.promptId));
}

test("chat build starts from a bakery project with no DESIGN.md and finishes the queue", async (t) => {
  const dir = bakeryProject();
  offlineReview(dir);
  t.after(() => setCompGateDeps(dir, null));
  try {
    assert.equal(existsSync(path.join(dir, "DESIGN.md")), false);
    const blocked = await startChatSiteBuild(dir);
    assert.equal(blocked.buildStarted, false);
    assert.match(blocked.error, /could not start|not ready|Press Build again|Grok|runner|build/i);
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "queue.json")), false);
    assert.match(readFlowBuildJob(dir)?.error ?? "", /could not start|not ready|Press Build again|Grok|runner|build/i);
    assert.equal(readBriefDesk(dir).buildStarted, false);

    setProjectBuildRunner(dir, chatSpawn());
    const started = await startChatSiteBuild(dir);
    assert.equal(started.error, "");
    assert.equal(started.buildStarted, true);
    const design = readFileSync(path.join(dir, "DESIGN.md"), "utf8");
    assert.match(design, /44px/);
    assert.match(design, /viewport-fit=cover/);
    assert.match(design, /safe-area/);
    assert.match(design, /360/);
    assert.match(design, /390/);
    assert.match(design, /768/);
    assert.match(design, /1440/);
    const paper = /paper:\s*"(#[0-9a-fA-F]{6})"/.exec(design)?.[1]?.toLowerCase() ?? "";
    const ink = /ink:\s*"(#[0-9a-fA-F]{6})"/.exec(design)?.[1]?.toLowerCase() ?? "";
    const accent = /accent:\s*"(#[0-9a-fA-F]{6})"/.exec(design)?.[1]?.toLowerCase() ?? "";
    assert.notEqual(accent, "");
    assert.notEqual(accent, "#2c0d00");
    assert.ok(hexDistance(accent, ink) >= 48);
    assert.ok(hexDistance(accent, paper) >= 48);
    assert.ok(contrastRatio(accent, paper) >= 3);
    const layout = readFileSync(path.join(dir, "src", "layouts", "Base.astro"), "utf8");
    assert.match(layout, /viewport-fit=cover/);
    const tokens = readFileSync(path.join(dir, "src", "styles", "tokens.css"), "utf8");
    assert.match(tokens, /44px/);
    assert.match(tokens, /safe-area-inset/);
    assert.match(tokens, /360/);
    assert.match(tokens, /1440/);
    assert.equal(readDesignLock(dir)?.pickedId, "chat-flow");
    await siteBuildSettled(dir);
    const queue = await loadQueue(dir);
    assert.equal(queue?.items.every((item) => item.status === "passed"), true, readBuildRun(dir)?.reason);
    assert.equal(readBuildRun(dir)?.status, "passed");
    assert.equal(existsSync(path.join(dir, "dist", "index.html")), true);
  } finally {
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("opening notes stay on opening and a chosen background skips generation", async () => {
  const dir = project();
  const flowPath = path.join(dir, ".hitchhiker", "section-design.json");
  const flow = JSON.parse(readFileSync(flowPath, "utf8")) as {
    options: Array<{ id: string; caption: string }>;
    changeNote: string;
  };
  flow.options = flow.options.filter((option) => option.id !== "opening-1-a-edit-2");
  flow.changeNote = "Add warm golden sunrise light across the sourdough loaves and keep the headline crisp.";
  writeFileSync(flowPath, `${JSON.stringify(flow, null, 2)}\n`, "utf8");
  mkdirSync(path.join(dir, ".hitchhiker", "uploads", "Q-22"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "uploads", "Q-22", "loaves.png"), PNG);
  writeSectionMedia(dir, {
    opening: { kind: "image", file: ".hitchhiker/uploads/Q-22/loaves.png" },
  });
  let generated = 0;
  setChatMediaRunner(async () => {
    generated += 1;
    return false;
  });
  try {
    assert.deepEqual(readSectionMedia(dir).opening, { kind: "image", file: ".hitchhiker/uploads/Q-22/loaves.png" });
    const inputs = compileApprovedBuildInputs(dir);
    const opening = inputs.sections.find((section) => section.id === "opening");
    const menu = inputs.sections.find((section) => section.id === "menu");
    assert.match(opening?.description ?? "", /Welcome visitors/);
    assert.match(opening?.description ?? "", /Change requested: Add warm golden sunrise/);
    assert.notEqual((opening?.description ?? "").trim(), "");
    assert.notEqual((opening?.description ?? "").trim(), ".");
    assert.equal((menu?.description ?? "").includes("Change requested"), false);
    await prepareSiteBuild(dir, BRIEF);
    const prompt = readFileSync(path.join(dir, ".hitchhiker", "prompts", "002.md"), "utf8");
    assert.equal(prompt.includes("Design notes: ."), false);
    assert.match(prompt, /Welcome visitors/);
    assert.match(prompt, /Change requested: Add warm golden sunrise/);
    const menuPrompt = readFileSync(path.join(dir, ".hitchhiker", "prompts", "003.md"), "utf8");
    assert.match(menuPrompt, /- Menu: A grid of pictures/);
    assert.equal(/- Menu:[^\n]*Change requested/.test(menuPrompt), false);
    assert.equal(existsSync(path.join(dir, "public", "sections", "opening-1.png")), true);
    assert.equal(generated, 0);
  } finally {
    setChatMediaRunner(null);
    removeTempDir(dir);
  }
});

test("a Q-22 video becomes the section background with a poster still", async () => {
  const dir = project();
  mkdirSync(path.join(dir, ".hitchhiker", "uploads", "Q-22"), { recursive: true });
  const source = path.join(dir, "opening-source.mp4");
  if (existsSync("/tmp/section-bg.mp4")) cpSync("/tmp/section-bg.mp4", source);
  else {
    const made = spawnSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=black:s=32x32:d=1", "-pix_fmt", "yuv420p", source], { encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
  }
  cpSync(source, path.join(dir, ".hitchhiker", "uploads", "Q-22", "opening.mp4"));
  try {
    await prepareSiteBuild(dir, BRIEF);
    assert.equal(existsSync(path.join(dir, "public", "sections", "opening-bg.mp4")), true);
    assert.equal(existsSync(path.join(dir, "public", "sections", "opening-1.png")), true);
    const prompt = readFileSync(path.join(dir, ".hitchhiker", "prompts", "002.md"), "utf8");
    assert.match(prompt, /opening-bg\.mp4/);
    assert.match(prompt, /muted, looped, and inline/);
    assert.match(prompt, /prefers reduced motion/);
  } finally {
    removeTempDir(dir);
  }
});

test("a photos-only rebuild ignores video choices and clears only copied backgrounds", async () => {
  const dir = project();
  const file = ".hitchhiker/uploads/Q-22/opening.mp4";
  const upload = path.join(dir, file);
  const interview = path.join(dir, ".hitchhiker", "interview.json");
  const background = path.join(dir, "public", "sections", "opening-bg.mp4");
  const own = path.join(dir, "public", "sections", "menu-bg.webm");
  try {
    mkdirSync(path.dirname(upload), { recursive: true });
    writeFileSync(upload, "video bytes");
    await prepareChatSectionMedia(dir);
    assert.equal(readFileSync(background, "utf8"), "video bytes");
    writeFileSync(own, "owner video");
    writeSectionMedia(dir, { opening: { kind: "video", file } });
    writeFileSync(interview, readFileSync(interview, "utf8").replace("Make videos with Grok Imagine", "Photos only, no video"));
    assert.equal(chatSectionVideoRel(dir, "opening"), "");
    await prepareSiteBuild(dir, BRIEF);
    assert.equal(existsSync(background), false);
    assert.equal(existsSync(path.join(dir, "public", "sections", "menu-bg.mp4")), false);
    assert.equal(readFileSync(upload, "utf8"), "video bytes");
    assert.equal(readFileSync(own, "utf8"), "owner video");
    for (const id of ["002", "003"]) {
      assert.doesNotMatch(readFileSync(path.join(dir, ".hitchhiker", "prompts", id + ".md"), "utf8"), /-bg\.(mp4|webm)/);
    }
  } finally {
    removeTempDir(dir);
  }
});

test("chat close ignores install artifacts, accepts token fonts, and dedupes findings", async () => {
  const dir = project();
  try {
    await prepareSiteBuild(dir, BRIEF);
    writeFileSync(
      path.join(dir, "src", "styles", "tokens.css"),
      readFileSync(path.join(dir, "src", "styles", "tokens.css"), "utf8").replace(
        /--font-display:[^;]+;/,
        "--font-display: var(--font-display);",
      ),
      "utf8",
    );
    const findings = chatCloseFindings(dir, "001", [".pnpm-store/v3/files/00/abc", "node_modules/astro/package.json", "src/layouts/Base.astro", "reference/comps/home.png"]);
    assert.equal(findings.some((row) => row.includes("reference/comps")), false);
    assert.equal(findings.some((row) => row.includes(".pnpm-store")), false);
    assert.equal(findings.some((row) => /must use Boska|must start with Boska/.test(row)), false);
    const repeated = chatCloseFindings(dir, "001", ["secret.txt", "secret.txt"]);
    assert.equal(repeated.filter((row) => row.includes("secret.txt")).length, 1);
  } finally {
    removeTempDir(dir);
  }
});

test("desk start generates section photos before the first model step", async (t) => {
  const dir = bakeryProject();
  offlineReview(dir);
  t.after(() => setCompGateDeps(dir, null));
  const calls: string[] = [];
  const modelPrompts: string[] = [];
  let photosReadyAtFirstStep = false;
  let sawPreparing = false;
  mkdirSync(path.join(dir, "public", "sections"), { recursive: true });
  writeFileSync(path.join(dir, "public", "sections", "opening-1.webp"), PNG);
  setChatImagineProvider(dir, {
    async generateImage(req) {
      calls.push(req.prompt);
      if (readChatBuildProgress(dir)?.line === "Preparing photos") sawPreparing = true;
      const destDir = path.join(dir, ".hitchhiker", "assets", "cli-out");
      mkdirSync(destDir, { recursive: true });
      writeFileSync(path.join(destDir, `${calls.length}.png`), PNG);
      return [{}];
    },
    async editImage(req) {
      calls.push(req.prompt);
      if (readChatBuildProgress(dir)?.line === "Preparing photos") sawPreparing = true;
      const destDir = path.join(dir, ".hitchhiker", "assets", "cli-out");
      mkdirSync(destDir, { recursive: true });
      writeFileSync(path.join(destDir, `${calls.length}.png`), PNG);
      return { images: [{}] };
    },
  });
  const spawn: BuildSpawn = (request) => {
    if (modelPrompts.length === 0) {
      photosReadyAtFirstStep =
        existsSync(path.join(dir, "public", "sections", "opening-1.png")) &&
        existsSync(path.join(dir, "public", "sections", "menu-1.png")) &&
        existsSync(path.join(dir, "public", "sections", "menu-4.png"));
    }
    const promptFile = request.args[request.args.indexOf("--prompt-file") + 1] ?? "";
    if (promptFile !== "" && existsSync(promptFile)) modelPrompts.push(readFileSync(promptFile, "utf8"));
    return chatSpawn()(request);
  };
  setProjectBuildRunner(dir, spawn);
  try {
    const started = await startChatSiteBuild(dir);
    assert.equal(started.buildStarted, true);
    await siteBuildSettled(dir);
    assert.equal(sawPreparing, true);
    assert.equal(photosReadyAtFirstStep, true);
    assert.equal(existsSync(path.join(dir, "public", "sections", "opening-1.webp")), false);
    assert.ok(calls.length >= 5);
    assert.equal(new Set(calls).size, calls.length);
    const joined = calls.join("\n");
    assert.match(joined, /Sunrise Bakery/);
    assert.match(joined, /Neighbourhood sourdough bakery/);
    assert.match(joined, /Fresh sourdough loaves/);
    assert.match(joined, /Welcome visitors|Opening|Warm sunrise loaves/);
    assert.match(joined, /clean photograph of the subject/);
    assert.match(joined, /same light and palette/);
    assert.match(joined, /No text, logo/);
    assert.match(joined, /distinct from the other photographs/);
    const log = readFileSync(path.join(dir, ".hitchhiker", "chat-media.log"), "utf8");
    assert.match(log, /call opening/);
    assert.match(log, /call menu/);
    const openingPrompt = readFileSync(path.join(dir, ".hitchhiker", "prompts", "002.md"), "utf8");
    assert.match(openingPrompt, /\/sections\/opening-1\.png is 1x1/);
    assert.equal(readBuildRun(dir)?.status, "passed");
  } finally {
    setChatImagineProvider(dir, null);
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("each section receives its own picture when the provider only writes shared output files", async () => {
  const dir = project();
  const out = path.join(dir, ".hitchhiker", "assets", "cli-out");
  mkdirSync(out, { recursive: true });
  const issued = new Map<string, Buffer>();
  setChatImagineProvider(dir, {
    async generateImage({ prompt }) {
      const index = /photograph (\d+) of/.exec(prompt)?.[1];
      const name = index === undefined ? "opening-1.png" : `menu-${index}.png`;
      // A unique marker after the PNG distinguishes the five otherwise identical test images.
      const bytes = Buffer.concat([PNG, Buffer.from(name)]);
      issued.set(name, bytes);
      writeFileSync(path.join(out, `${issued.size}.png`), bytes);
      await new Promise((resolve) => setImmediate(resolve));
      return [{}];
    },
  });
  try {
    await prepareChatSectionMedia(dir, { generate: true });
    assert.equal(issued.size, 5);
    for (const [name, expected] of issued) {
      assert.deepEqual(readFileSync(path.join(dir, "public", "sections", name)), expected, name);
    }
  } finally {
    setChatImagineProvider(dir, null);
    removeTempDir(dir);
  }
});

test("section photos share one browser profile even across independently resolved providers", async (t) => {
  const dir = project();
  const assets = path.join(dir, ".hitchhiker", "assets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(path.join(assets, "media.json"), JSON.stringify({ browser: true }));
  let active = 0;
  let peak = 0;
  let calls = 0;
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  setChatImagineDeps(dir, {
    browserDriver: {
      async openImagine() {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setImmediate(resolve));
      },
      async submitStill() {
        calls += 1;
        t.mock.timers.tick(3100);
        active -= 1;
        return { bytes: PNG };
      },
    },
  });
  try {
    await prepareChatSectionMedia(dir, { generate: true });
    assert.equal(peak, 1, "Chromium cannot launch two sessions with the same profile");
    assert.equal(calls, 5);
    assert.equal(active, 0);
  } finally {
    setChatImagineDeps(dir, null);
    removeTempDir(dir);
  }
});

test("a blocked photo job waits for other CLI writes before offering Retry", async () => {
  const dir = project();
  let calls = 0;
  let finished = 0;
  setChatImagineDeps(dir, {
    async spawn(request) {
      const prompt = readFileSync(request.args[request.args.indexOf("--prompt-file") + 1]!, "utf8");
      const file = /^Save the image bytes to (.+)$/m.exec(prompt)?.[1];
      assert.ok(file);
      if (++calls === 1) {
        return { status: 1, stderr: "No auth credentials for cli-chat-proxy", stdout: "", timedOut: false, errorCode: null };
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
      writeFileSync(file, PNG);
      finished += 1;
      return { status: 0, stderr: "", stdout: "", timedOut: false, errorCode: null };
    },
  });
  try {
    await assert.rejects(prepareChatSectionMedia(dir, { generate: true }), /grok login/);
    assert.equal(calls, 5);
    assert.equal(finished, 4);
    await prepareChatSectionMedia(dir, { generate: true });
    assert.equal(calls, 6, "Retry generates only the one missing photo");
  } finally {
    setChatImagineDeps(dir, null);
    removeTempDir(dir);
  }
});

test("a blocked Imagine account stops photo retries and preserves the recovery message", async () => {
  const dir = bakeryProject();
  let attempts = 0;
  setChatImagineProvider(dir, {
    async generateImage() {
      attempts += 1;
      throw Object.assign(new Error("Wait for your media credits to reset."), { name: "ImagineHandsBack" });
    },
  });
  try {
    await assert.rejects(prepareChatSectionMedia(dir, { generate: true }), /credits to reset/);
    assert.equal(attempts, 1);
  } finally {
    setChatImagineProvider(dir, null);
    removeTempDir(dir);
  }
});

test("photo generation fails twice with Retry and does not ship a design crop", async () => {
  const dir = bakeryProject();
  let attempts = 0;
  mkdirSync(path.join(dir, "public", "sections"), { recursive: true });
  writeFileSync(path.join(dir, "public", "sections", "opening-1.webp"), PNG);
  setChatImagineProvider(dir, {
    async generateImage() {
      attempts += 1;
      throw new Error("Imagine is unavailable.");
    },
    async editImage() {
      attempts += 1;
      throw new Error("Imagine is unavailable.");
    },
  });
  setProjectBuildRunner(dir, chatSpawn());
  try {
    const started = await startChatSiteBuild(dir);
    assert.equal(started.buildStarted, true);
    await siteBuildSettled(dir);
    assert.ok(attempts >= 2);
    assert.equal(readBuildRun(dir)?.status, "failed");
    assert.match(readBuildRun(dir)?.reason ?? "", /section photos could not be made/);
    assert.match(readBuildRun(dir)?.reason ?? "", /Retry/);
    assert.match(readFlowBuildJob(dir)?.error ?? "", /Retry/);
    assert.equal(existsSync(path.join(dir, "public", "sections", "opening-1.webp")), false);
    assert.equal(existsSync(path.join(dir, "public", "sections", "opening-1.png")), false);
    const log = readFileSync(path.join(dir, ".hitchhiker", "chat-media.log"), "utf8");
    assert.match(log, /fail opening/);
  } finally {
    setChatImagineProvider(dir, null);
    clearProjectBuildRunner(dir);
    removeTempDir(dir);
  }
});

test("a failed chat rebuild cannot pass by reusing the previous preview", () => {
  const dir = project();
  try {
    mkdirSync(path.join(dir, "node_modules", "astro"), { recursive: true });
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    const page = path.join(dir, "dist", "index.html");
    writeFileSync(page, "<main>Previous preview</main>");
    writeFileSync(path.join(dir, "fail.cjs"), "process.exit(1)");
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ scripts: { build: "node fail.cjs" } }));
    assert.throws(() => finishChatSiteBuild(dir, true), /build did not finish/i);
    assert.equal(readFileSync(page, "utf8"), "<main>Previous preview</main>");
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
