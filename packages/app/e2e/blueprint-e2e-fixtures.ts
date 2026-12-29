/**
 * Deterministic Imagine and Grok Build stubs for the blueprint end-to-end suite.
 * The signed-in CLI path stays local. Paid REST stays off. No live network.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  approveRequiredSketches,
  approveScene,
  chooseHandoverFallback,
  ensureBlueprintLayers,
  featureRequirementId,
  pageRequirementId,
  planFromBrief,
  recordSceneCandidates,
  renderSiteBrief,
  sceneCandidateRel,
  writeDesignExports,
  writeDesignLock,
  writeSectionLineup,
  type SiteBrief,
} from "@hitchhiker/engine";
import type { Page } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));

export const BLUEPRINT_SECTIONS = [
  { id: "hero", title: "Hero", purpose: "Open the still-lake visit." },
  { id: "story", title: "Story", purpose: "Walk the quiet path beside the lake." },
  { id: "offer", title: "Offer", purpose: "Invite the visitor to book a shoreline hour." },
] as const;

export const SECTION_COPY = {
  hero: {
    heading: "Still water at the lake",
    body: "A quiet first screen for the shoreline visit, with live type and a glass panel.",
  },
  story: {
    heading: "The path keeps the same light",
    body: "Walk the quiet path beside the lake and keep the copy readable on a phone.",
  },
  offer: {
    heading: "Book a shoreline hour",
    body: "Choose a still hour by the water. The words stay in the page, not in a picture.",
  },
} as const;

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const GATE_PNG = PNG_1X1;

export const STILL_DIR = ".e2e-blueprints";
export const IMAGINE_LOG = "e2e-imagine.log";
export const BUILD_LOG = "e2e-build.log";

export function briefDraft(): SiteBrief {
  const line = "The still-lake site helps a visitor book a shoreline hour.";
  return {
    goal: "Help a visitor book a shoreline hour beside the still lake.",
    visitor: "A first-time visitor who wants a quiet hour by the water.",
    action: "Book a shoreline hour from the offer section.",
    offer: "One shoreline hour, booked from the lake page.",
    vibe: "Still water, warm paper, and a deep green glass panel.",
    references: "Owner JPEG of the lake edge, marked must appear.",
    exists: "No live site yet. The owner has one JPEG of the lake.",
    protected: "Never invent a phone number or a street address.",
    motion: "Quiet fades only. Motion score 3. Reduced motion hands over.",
    limits: "No 3D scene. No paid Imagine API. Words stay live HTML.",
    hosting: "A static folder on this computer.",
    pages: "Home.",
    features: "A visit note the owner can read.",
    maintainer: "The owner updates the visit note.",
    cadence: "Once a month.",
    languages: "English.",
    imagery: "Owner JPEG first. Blueprint stills stay visual truth.",
    budget: "Keep the first load small. Hero image budget stays under 200KB.",
    session: "One sitting on the desk.",
    logo: "A wordmark in live type.",
    palette: "Paper #f4f1ea, ink #1a1a1a, lake green #1f6b4a.",
    coverage: line,
  };
}

export function designMarkdown(): string {
  return [
    "---",
    "colors:",
    '  ink: "#1a1a1a"',
    '  paper: "#f4f1ea"',
    '  accent: "#1f6b4a"',
    "---",
    "",
    "## Overview",
    "",
    "A still-lake visit with live type and a glass panel. The page names one signature technique: a still-lake fade.",
    "",
    "## Brand idea",
    "",
    "Still water holds one quiet visit.",
    "",
    "## Colors",
    "",
    "Ink #1a1a1a on paper #f4f1ea, with lake green #1f6b4a.",
    "",
    "## Typography",
    "",
    "Families: Fraunces and Instrument Sans.",
    "Ratio: 1.333 (perfect fourth).",
    "Type scale holds at 360, 390, 768, and 1440.",
    "",
    "## Layout",
    "",
    "A single column. Tap targets stay 44px. viewport-fit=cover and a safe-area inset.",
    "",
    "## Elevation",
    "",
    "A glass panel sits above the lake field.",
    "",
    "## Shapes",
    "",
    "A 12px glass corner.",
    "",
    "## Components",
    "",
    "One 44px button and a visit toggle.",
    "",
    "## Do's and Don'ts",
    "",
    "Keep the lake palette. No interaction is hover-only.",
    "",
    "## Image direction",
    "",
    "Owner photos come first. Generated stills may show the lake and may not show a stock scene.",
    "Hero image budget: 200KB.",
    "",
    "## Signature moments",
    "",
    "None locked yet.",
    "",
  ].join("\n");
}

export function siteHtml(broken = false): string {
  if (broken) {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Broken lake page</title>
  <style>
    html, body { margin: 0; background: #ff00aa; color: #ffffff; font-size: 16px; }
    section { min-height: 100vh; padding: 24px; }
    button, a { min-width: 44px; min-height: 44px; }
  </style>
</head>
<body>
  <main>
    <section id="hero" data-section="hero"><h1>Magenta mismatch</h1><p>This built hero does not match the locked lake blueprint.</p></section>
    <section id="story" data-section="story"><h2>Wrong story</h2><p>The story colours left the locked palette on purpose.</p></section>
    <section id="offer" data-section="offer"><h2>Wrong offer</h2><p>The offer colours left the locked palette on purpose.</p></section>
  </main>
</body>
</html>
`;
  }
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Still lake visit</title>
  <link rel="stylesheet" href="./site.css">
</head>
<body>
  <a class="skip" href="#hero">Skip to the lake</a>
  <header>
    <nav aria-label="Lake sections">
      <a href="#hero">Hero</a>
      <a href="#story">Story</a>
      <a href="#offer">Offer</a>
      <button type="button" id="visit-toggle" aria-expanded="false" aria-controls="visit-panel">Visit hours</button>
    </nav>
    <p id="visit-panel" hidden>Shoreline hours stay open from morning until the last still light.</p>
  </header>
  <main>
    <section id="hero" data-section="hero" tabindex="-1">
      <div class="glass">
        <h1>${SECTION_COPY.hero.heading}</h1>
        <p>${SECTION_COPY.hero.body}</p>
        <img data-poster src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQz/YCAAGBANUMoEQhAAAAAElFTkSuQmCC" alt="Still water at the lake" width="48" height="28">
        <p><a class="cta" data-primary href="#offer">Book a shoreline hour</a></p>
      </div>
    </section>
    <section id="story" data-section="story">
      <div class="glass">
        <h2>${SECTION_COPY.story.heading}</h2>
        <p>${SECTION_COPY.story.body}</p>
      </div>
    </section>
    <section id="offer" data-section="offer">
      <div class="glass">
        <h2>${SECTION_COPY.offer.heading}</h2>
        <p>${SECTION_COPY.offer.body}</p>
      </div>
    </section>
  </main>
  <footer>Shoreline hours stay on the page.</footer>
  <script src="./site.js"></script>
</body>
</html>
`;
}

export function siteCss(): string {
  return `html, body { margin: 0; background: #f4f1ea; color: #1a1a1a; font-family: Georgia, serif; font-size: 16px; }
:focus-visible { outline: 3px solid #1a1a1a; outline-offset: 2px; }
.skip { position: absolute; left: 8px; top: 8px; transform: translateY(-150%); min-width: 44px; min-height: 44px; padding: 0 12px; background: #f4f1ea; color: #1a1a1a; }
.skip:focus { transform: none; }
header { padding: 12px 16px; }
nav { display: flex; flex-wrap: wrap; gap: 8px; }
nav a, button, a.cta { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; padding: 0 12px; }
a.cta { color: inherit; }
img[data-poster] { display: block; width: 48px; max-width: 100%; height: 28px; margin-top: 8px; background: #1f6b4a; object-fit: cover; }
footer { padding: 16px; }
section { min-height: 100vh; padding: 32px 20px; box-sizing: border-box; }
#hero, #story, #offer { background: #1f6b4a; color: #f4f1ea; }
.glass { max-width: 36rem; padding: 24px; border: 1px solid rgba(244, 241, 234, 0.45); background: rgba(244, 241, 234, 0.16); backdrop-filter: blur(12px); }
h1, h2 { margin: 0 0 12px; line-height: 1.2; }
p { margin: 0; max-width: 38rem; line-height: 1.5; }
@media (max-width: 767px) {
  section { min-height: 70vh; }
  #hero { padding-top: 16px; padding-bottom: 16px; }
  #hero .glass { padding: 16px; }
  #hero img[data-poster] { width: 48px; height: 28px; margin-top: 8px; }
}
@media (max-height: 500px) {
  section { padding-top: 16px; padding-bottom: 16px; }
  img[data-poster] { width: 48px; height: 28px; margin-top: 8px; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
}
`;
}

/** Inline the built dist HTML with the CSS and JS that Grok Build actually wrote. */
export function builtSiteHtml(projectDir: string): string {
  const dist = path.join(projectDir, "dist");
  const htmlPath = path.join(dist, "index.html");
  if (!existsSync(htmlPath)) throw new Error("The built site is missing dist/index.html.");
  let html = readFileSync(htmlPath, "utf8");
  const cssPath = path.join(dist, "site.css");
  const jsPath = path.join(dist, "site.js");
  if (existsSync(cssPath)) {
    html = html.replace('<link rel="stylesheet" href="./site.css">', `<style>${readFileSync(cssPath, "utf8")}</style>`);
  }
  if (existsSync(jsPath)) {
    html = html.replace('<script src="./site.js"></script>', `<script>${readFileSync(jsPath, "utf8")}</script>`);
  }
  return html;
}

export function siteJs(): string {
  return `const toggle = document.getElementById("visit-toggle");
const panel = document.getElementById("visit-panel");
if (toggle && panel) {
  const setOpen = (open) => {
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    panel.hidden = !open;
  };
  toggle.addEventListener("click", () => setOpen(toggle.getAttribute("aria-expanded") !== "true"));
  toggle.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setOpen(toggle.getAttribute("aria-expanded") !== "true");
    }
  });
}
`;
}

export function seedBlueprintProject(projectDir: string): void {
  const hitch = path.join(projectDir, ".hitchhiker");
  mkdirSync(hitch, { recursive: true });
  mkdirSync(path.join(hitch, "assets"), { recursive: true });
  mkdirSync(path.join(hitch, "prompts"), { recursive: true });
  const draft = briefDraft();
  const brief = renderSiteBrief(draft);
  writeFileSync(path.join(hitch, "SITE-BRIEF.md"), brief);
  writeFileSync(
    path.join(hitch, "sitemap.md"),
    "# Sitemap\n\n## Primary\n\n- Home at /\n  - Hero\n  - Story\n  - Offer\n",
    "utf8",
  );
  writeFileSync(path.join(hitch, "wireframe.md"), "# Wireframe\n\n## Home\n\nHero, story, then offer.\n", "utf8");
  writeFileSync(path.join(projectDir, "DESIGN.md"), designMarkdown(), "utf8");
  writeDesignExports(projectDir, designMarkdown());
  writeFileSync(
    path.join(hitch, "directions.json"),
    `${JSON.stringify({
      pickedId: "dir-sample",
      directions: [
        {
          id: "dir-sample",
          name: "Still lake",
          description: "A quiet lake direction.",
          citationId: "sample",
          title: "Still lake",
          url: "https://example.com/still-lake",
          display: "Fraunces",
          body: "Instrument Sans",
          sectionOrder: ["hero", "story", "offer"],
          hue: "#1f6b4a",
        },
      ],
    })}\n`,
  );
  writeFileSync(
    path.join(hitch, "design-stages.json"),
    `${JSON.stringify({
      sitemap: "Approved.",
      wireframe: "Approved.",
      styleGuide: "Approved.",
      direction: "Approved.",
      prebuild: "Approved.",
      warningsAck: true,
    })}\n`,
  );
  writeFileSync(
    path.join(hitch, "brief-pending.json"),
    `${JSON.stringify({
      status: "approved",
      draft,
      buildStarted: false,
      planApproved: true,
      error: "",
      note: "",
      fallback: false,
    })}\n`,
  );
  writeFileSync(path.join(hitch, "assets", "media.json"), `${JSON.stringify({ api: false, browser: false })}\n`);
  const refs = path.join(projectDir, "reference", "refs");
  mkdirSync(refs, { recursive: true });
  for (let index = 0; index < 6; index += 1) {
    writeFileSync(path.join(refs, `shot-${index}.png`), GATE_PNG);
  }
  writeDesignLock(projectDir, "dir-sample");
  writeSectionLineup(projectDir, [...BLUEPRINT_SECTIONS]);
  approveRequiredSketches(projectDir, GATE_PNG);
  writeCoveragePrompts(projectDir, brief);
}

function writeCoveragePrompts(projectDir: string, brief: string): void {
  const planned = planFromBrief(brief);
  const all = planned.requirements.map((row) => row.id);
  if (all.length === 0) {
    all.push(pageRequirementId("home"), featureRequirementId("contact-form"));
  }
  const dir = path.join(projectDir, ".hitchhiker", "prompts");
  writeFileSync(
    path.join(dir, "001.md"),
    ["# Set up the still-lake project", "", "## Task", "", `Requirements: ${all.join(", ")}`, "", "Write the static lake page.", ""].join(
      "\n",
    ),
    "utf8",
  );
  BLUEPRINT_SECTIONS.forEach((section, index) => {
    const id = String(index + 2).padStart(3, "0");
    writeFileSync(
      path.join(dir, `${id}.md`),
      [
        `# ${section.title}`,
        "",
        "## Task",
        "",
        `Requirements: ${pageRequirementId("home")}`,
        `Scene blueprint: reference/scenes/${section.id}/approved.png sha256:pending`,
        "",
        `Build the ${section.id} section as live HTML.`,
        "",
      ].join("\n"),
      "utf8",
    );
  });
}

export async function writeOwnerJpeg(page: Page, dest: string): Promise<Buffer> {
  await page.setViewportSize({ width: 64, height: 64 });
  await page.setContent("<!doctype html><html><body style='margin:0;background:#1f6b4a'></body></html>");
  const bytes = Buffer.from(await page.screenshot({ type: "jpeg", quality: 80 }));
  writeFileSync(dest, bytes);
  return bytes;
}

export async function writeBlueprintStills(page: Page, projectDir: string): Promise<void> {
  const dir = path.join(projectDir, STILL_DIR);
  mkdirSync(dir, { recursive: true });
  writeBuiltSite(projectDir, false);
  const preview = await serveDist(projectDir);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(preview.url, { waitUntil: "load" });
    for (const section of BLUEPRINT_SECTIONS) {
      const shot = await page.locator(`#${section.id}`).screenshot({ type: "png", animations: "disabled" });
      writeFileSync(path.join(dir, `${section.id}.png`), shot);
    }
    await page.addStyleTag({ content: "#story { outline: 2px solid #1f6b4a; outline-offset: -2px; }" });
    const tweaked = await page.locator("#story").screenshot({ type: "png", animations: "disabled" });
    writeFileSync(path.join(dir, "story-tweak.png"), tweaked);
    writeFileSync(path.join(dir, "hero-tweak.png"), readFileSync(path.join(dir, "hero.png")));
    writeFileSync(path.join(dir, "offer-tweak.png"), readFileSync(path.join(dir, "offer.png")));
  } finally {
    await preview.close();
    // The stills are the blueprint pictures. The temporary dist is not a built site.
    rmSync(path.join(projectDir, "dist"), { recursive: true, force: true });
    rmSync(path.join(projectDir, "index.html"), { force: true });
  }
}

export function seedLockedBlueprints(projectDir: string): void {
  for (const section of BLUEPRINT_SECTIONS) {
    const rel = sceneCandidateRel(section.id, 1);
    mkdirSync(path.join(projectDir, "reference", "scenes", section.id), { recursive: true });
    writeFileSync(path.join(projectDir, rel), readFileSync(path.join(projectDir, STILL_DIR, `${section.id}.png`)));
    recordSceneCandidates(projectDir, section.id, [{ file: rel, sha256: "pending", prompt: section.id }]);
    approveScene(projectDir, section.id, rel);
  }
  chooseHandoverFallback(projectDir, "hero", "story");
  chooseHandoverFallback(projectDir, "story", "offer");
  ensureBlueprintLayers(projectDir);
}

export function sha256File(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

export function findOwnerJpeg(projectDir: string): string {
  const dir = path.join(projectDir, "references");
  const names = existsSync(dir) ? readdirSync(dir) : [];
  const jpeg = names.find((name) => name.endsWith(".jpg") || name.endsWith(".jpeg"));
  if (jpeg === undefined) throw new Error("The owner JPEG was not saved under references/.");
  return path.join(dir, jpeg);
}

export function startBlueprintDesk(projectDir: string, broken: boolean): ChildProcess {
  const serverFile = path.resolve(here, "../src/server/server.ts");
  const fixturesFile = path.resolve(here, "blueprint-e2e-fixtures.ts");
  return spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource()], {
    env: {
      ...process.env,
      HH_E2E_PROJECT: projectDir,
      HH_E2E_SERVER: pathToFileURL(serverFile).href,
      HH_E2E_FIXTURES: pathToFileURL(fixturesFile).href,
      HH_E2E_BROKEN: broken ? "1" : "0",
      XAI_API_KEY: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

function childSource(): string {
  return `
    const fixtures = await import(process.env.HH_E2E_FIXTURES);
    await fixtures.bootBlueprintDesk();
  `;
}

export async function bootBlueprintDesk(): Promise<void> {
  const projectDir = process.env.HH_E2E_PROJECT ?? "";
  const specifier = process.env.HH_E2E_SERVER ?? "";
  const broken = process.env.HH_E2E_BROKEN === "1";
  if (projectDir === "" || specifier === "") throw new Error("The blueprint e2e desk is missing its project.");
  const priorFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("http://localhost:")) {
      throw new Error("The blueprint e2e desk must not call the network.");
    }
    return priorFetch(input, init);
  }) as typeof fetch;

  const loaded = (await import(specifier)) as {
    startServer: (opts: { projectDir: string; open: boolean; buildSpawn: BuildSpawn }) => Promise<{ url: string }>;
    setDeskDrawSpawn: (projectDir: string, spawn: ImagineSpawn) => void;
  };
  const engine = (await import("@hitchhiker/engine")) as {
    setCompGateDeps: (projectDir: string, deps: Record<string, unknown>) => void;
  };

  loaded.setDeskDrawSpawn(projectDir, imagineSpawn(projectDir));
  const handle = await loaded.startServer({
    projectDir,
    open: false,
    buildSpawn: buildSpawn(projectDir, broken),
  });
  engine.setCompGateDeps(projectDir, {
    think: async () => ({ faults: [] }),
    heroReview: async () => ({ verdict: "ship", findings: [] }),
  });
  process.stdout.write(`${handle.url}\n`);
  await new Promise(() => undefined);
}

type ImagineSpawn = (request: {
  args: readonly string[];
  env: NodeJS.ProcessEnv;
}) => Promise<{ status: number; stdout: string; stderr: string; timedOut: boolean; errorCode: string | null }>;

type BuildSpawn = (request: { promptId: string; onOutput?: (chunk: string) => void }) => {
  pid: number;
  done: Promise<{ code: number; stdout: string; stderr: string; errorCode: null }>;
};

function imagineSpawn(projectDir: string): ImagineSpawn {
  return async (request) => {
    if (request.env.XAI_API_KEY !== undefined && request.env.XAI_API_KEY !== "") {
      throw new Error("The stubbed Grok CLI must not receive a paid API key.");
    }
    const promptAt = request.args.indexOf("--prompt-file");
    const promptFile = promptAt >= 0 ? request.args[promptAt + 1] : undefined;
    if (typeof promptFile !== "string") throw new Error("The Imagine stub needs a prompt file.");
    const text = readFileSync(promptFile, "utf8");
    appendLog(projectDir, IMAGINE_LOG, text);
    const imageDest = /Save the image bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
    const videoDest = /Save the video bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
    if (videoDest !== "") {
      mkdirSync(path.dirname(videoDest), { recursive: true });
      writeFileSync(videoDest, Buffer.from("ftypisom-e2e-clip"));
    } else if (imageDest !== "") {
      mkdirSync(path.dirname(imageDest), { recursive: true });
      writeFileSync(imageDest, stillForPrompt(projectDir, text));
    } else {
      throw new Error("The Imagine stub did not find a save path.");
    }
    return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
  };
}

function stillForPrompt(projectDir: string, text: string): Buffer {
  const section = sectionFromPrompt(text);
  const tweak = /Change request:|option to change/i.test(text);
  const file = path.join(projectDir, STILL_DIR, `${section}${tweak ? "-tweak" : ""}.png`);
  if (existsSync(file)) return readFileSync(file);
  const fallback = path.join(projectDir, STILL_DIR, `${section}.png`);
  if (existsSync(fallback)) return readFileSync(fallback);
  return PNG_1X1;
}

function sectionFromPrompt(text: string): string {
  const named = /Section:\s*([A-Za-z0-9-]+)/.exec(text)?.[1]?.toLowerCase() ?? "";
  if (named === "hero" || named === "story" || named === "offer") return named;
  if (/\bstory\b/i.test(text)) return "story";
  if (/\boffer\b/i.test(text)) return "offer";
  return "hero";
}

function buildSpawn(projectDir: string, broken: boolean): BuildSpawn {
  return (request) => {
    request.onOutput?.(`Building ${request.promptId} from the locked spec.`);
    appendLog(projectDir, BUILD_LOG, request.promptId);
    writeBuiltSite(projectDir, broken);
    return {
      pid: 20020,
      done: Promise.resolve({ code: 0, stdout: "built", stderr: "", errorCode: null }),
    };
  };
}

export function writeBuiltSite(projectDir: string, broken: boolean): void {
  const dist = path.join(projectDir, "dist");
  mkdirSync(dist, { recursive: true });
  const html = siteHtml(broken);
  writeFileSync(path.join(dist, "index.html"), html, "utf8");
  writeFileSync(path.join(projectDir, "index.html"), html, "utf8");
  if (!broken) {
    writeFileSync(path.join(dist, "site.css"), siteCss(), "utf8");
    writeFileSync(path.join(dist, "site.js"), siteJs(), "utf8");
  }
}

function appendLog(projectDir: string, name: string, text: string): void {
  const file = path.join(projectDir, ".hitchhiker", name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${existsSync(file) ? readFileSync(file, "utf8") : ""}${text}\n---\n`, "utf8");
}

export function readUrl(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`desk did not print a URL\n${stderr}`)), 20_000);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
      const line = stdout.split(/\n/).find((item) => item.startsWith("http://127.0.0.1:"));
      if (line !== undefined) {
        clearTimeout(timer);
        resolve(line.trim());
      }
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`desk exited ${code ?? "null"}\n${stderr}\n${stdout}`));
    });
  });
}

export async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 5_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export async function serveDist(projectDir: string): Promise<{ url: string; close: () => Promise<void> }> {
  const dist = path.join(projectDir, "dist");
  const server: Server = createServer((req, res) => {
    const raw = req.url === undefined || req.url === "/" ? "/index.html" : req.url.split("?")[0] ?? "/index.html";
    const rel = raw.replace(/^\/+/, "");
    const file = path.resolve(dist, rel);
    if (!file.startsWith(dist)) {
      res.writeHead(403);
      res.end();
      return;
    }
    try {
      const bytes = readFileSync(file);
      const ext = path.extname(file);
      const type = ext === ".css" ? "text/css" : ext === ".js" ? "text/javascript" : "text/html; charset=utf-8";
      res.writeHead(200, { "content-type": type });
      res.end(bytes);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("The built site preview did not bind.");
  return {
    url: `http://127.0.0.1:${address.port}/`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
