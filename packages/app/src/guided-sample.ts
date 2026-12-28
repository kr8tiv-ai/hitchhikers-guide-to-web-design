/**
 * Isolated Mostly Towels guided sample.
 * Seeds a workspace from the existing towel brief, bundled stills, seam clips,
 * and a production layer manifest. Draws and builds stay local and spend $0.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  addOwnerReferenceBytes,
  addSceneCandidateBytes,
  approveRequiredSketches,
  ensureBlueprintLayers,
  featureRequirementId,
  pageRequirementId,
  planFromBrief,
  recordSceneCandidates,
  recordSeamCandidates,
  renderSiteBrief,
  sceneCandidateRel,
  sceneDrawCount,
  setProjectBuildRunner,
  setCompGateDeps,
  shippedRepoFile,
  syncBlueprintLineup,
  transitionCandidateRel,
  transitionDrawCount,
  updateSceneLayers,
  writeDesignExports,
  writeDesignLock,
  writeSectionLineup,
  type BuildSpawn,
  type SiteBrief,
} from "@hitchhiker/engine";
import { towelStill } from "./guided-sample-png.ts";

export const GUIDED_SAMPLE_KIND = "mostly-towels-guided-sample";
export const GUIDED_SAMPLE_SLUG = "mostly-towels-guided-sample";
export const GUIDED_SAMPLE_LABEL = "Try the Guided Sample (Mostly Towels)";
export const GUIDED_SAMPLE_MODE = "Guided Sample Mode ($0, no credentials required)";
export const GUIDED_SAMPLE_MARKER = ".hitchhiker/guided-sample.json";
export const GUIDED_SAMPLE_PREVIEW = "/guided-sample/preview/";

export const GUIDED_SECTIONS = [
  { id: "hero", title: "Hero", purpose: "Open the towel shop with cream cloth and live type." },
  { id: "shop", title: "Shop", purpose: "Show the folded towels a visitor can take home." },
  { id: "visit", title: "Visit", purpose: "Invite the visitor to pick a towel and stay dry." },
] as const;

export interface GuidedSampleState {
  kind: typeof GUIDED_SAMPLE_KIND;
  version: 1;
  describeDone: boolean;
  previewReady: boolean;
}

export interface GuidedSampleReturn {
  holding: boolean;
  dir: string;
}

let sampleReturn: GuidedSampleReturn | null = null;

const STUB_COMP_GATE = {
  preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
  shoot: async (req: { viewport: { width: number; height: number } }) => ({
    width: req.viewport.width,
    height: req.viewport.height,
  }),
  compare: async () => ({
    layout: 1,
    palette: 0,
    edge: [0, 0, 0, 0, 0, 0],
    width: 320,
    height: 68,
    shotWidth: 1440,
    leftInk: 40,
    rightInk: 40,
  }),
  think: async () => ({ faults: [] }),
  heroReview: async () => ({ verdict: "ship" as const, findings: [] }),
};

export function rememberGuidedSampleReturn(next: GuidedSampleReturn): void {
  sampleReturn = next;
}

export function takeGuidedSampleReturn(): GuidedSampleReturn | null {
  const current = sampleReturn;
  sampleReturn = null;
  return current;
}

export function guidedSampleSitesRoot(): string {
  const e2e = process.env.HH_E2E_PROJECT?.trim() ?? "";
  if (e2e !== "") return path.resolve(e2e);
  return os.homedir();
}

export function guidedSampleDir(): string {
  return path.join(guidedSampleSitesRoot(), "Hitchhiker Sites", GUIDED_SAMPLE_SLUG);
}

export function isGuidedSampleProject(projectDir: string): boolean {
  return readGuidedSampleState(projectDir) !== null;
}

export function readGuidedSampleState(projectDir: string): GuidedSampleState | null {
  const file = path.join(projectDir, GUIDED_SAMPLE_MARKER);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<GuidedSampleState>;
    if (raw.kind !== GUIDED_SAMPLE_KIND || raw.version !== 1) return null;
    return {
      kind: GUIDED_SAMPLE_KIND,
      version: 1,
      describeDone: raw.describeDone === true,
      previewReady: raw.previewReady === true,
    };
  } catch {
    return null;
  }
}

export function writeGuidedSampleState(projectDir: string, patch: Partial<GuidedSampleState>): GuidedSampleState {
  const current = readGuidedSampleState(projectDir) ?? {
    kind: GUIDED_SAMPLE_KIND,
    version: 1,
    describeDone: false,
    previewReady: false,
  };
  const next: GuidedSampleState = { ...current, ...patch, kind: GUIDED_SAMPLE_KIND, version: 1 };
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, GUIDED_SAMPLE_MARKER), `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return next;
}

export function markGuidedDescribeDone(projectDir: string): void {
  writeGuidedSampleState(projectDir, { describeDone: true });
}

/** Create or reset the isolated sample folder. Never writes a user project. */
export function seedGuidedSampleWorkspace(target = guidedSampleDir()): string {
  const dir = path.resolve(target);
  if (existsSync(dir) && !isGuidedSampleProject(dir) && !isEmptyDir(dir)) {
    throw new Error("The guided sample folder is already used by another project.");
  }
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
  mkdirSync(path.join(dir, ".hitchhiker", "prompts"), { recursive: true });
  const draft = guidedBrief();
  const brief = renderSiteBrief(draft);
  writeFileSync(path.join(dir, ".hitchhiker", "SITE-BRIEF.md"), brief, "utf8");
  writeFileSync(
    path.join(dir, ".hitchhiker", "sitemap.md"),
    "# Sitemap\n\n## Primary\n\n- Home at /\n  - Hero\n  - Shop\n  - Visit\n",
    "utf8",
  );
  writeFileSync(path.join(dir, ".hitchhiker", "wireframe.md"), "# Wireframe\n\n## Home\n\nHero, shop, then visit.\n", "utf8");
  const design = guidedDesignMarkdown();
  writeFileSync(path.join(dir, "DESIGN.md"), design, "utf8");
  writeDesignExports(dir, design);
  writeFileSync(
    path.join(dir, ".hitchhiker", "directions.json"),
    `${JSON.stringify({
      pickedId: "dir-towels",
      directions: [
        {
          id: "dir-towels",
          name: "Cream towels",
          description: "A calm towel shop.",
          citationId: "sample",
          title: "Cream towels",
          url: "https://example.com/mostly-towels",
          display: "Fraunces",
          body: "Instrument Sans",
          sectionOrder: ["hero", "shop", "visit"],
          hue: "#a87a4e",
        },
      ],
    })}\n`,
    "utf8",
  );
  writeFileSync(
    path.join(dir, ".hitchhiker", "design-stages.json"),
    `${JSON.stringify({
      sitemap: "Approved.",
      wireframe: "Approved.",
      styleGuide: "Approved.",
      direction: "Approved.",
      prebuild: "Approved.",
      warningsAck: true,
    })}\n`,
    "utf8",
  );
  writeFileSync(
    path.join(dir, ".hitchhiker", "brief-pending.json"),
    `${JSON.stringify({
      status: "approved",
      draft,
      buildStarted: false,
      planApproved: true,
      error: "",
      note: "",
      fallback: false,
    })}\n`,
    "utf8",
  );
  writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: false, browser: false })}\n`, "utf8");
  writeFileSync(path.join(dir, ".hitchhiker", "project.json"), `${JSON.stringify({ name: "Mostly Towels" }, null, 2)}\n`, "utf8");
  const refs = path.join(dir, "reference", "refs");
  mkdirSync(refs, { recursive: true });
  for (let index = 0; index < 6; index += 1) {
    writeFileSync(path.join(refs, `towel-${index}.png`), towelStill("reference"));
  }
  addOwnerReferenceBytes(dir, "mostly-towels-reference.png", towelStill("reference"), "verbatim", "Must appear as the folded cream towel.");
  writeDesignLock(dir, "dir-towels");
  writeSectionLineup(dir, [...GUIDED_SECTIONS]);
  approveRequiredSketches(dir, towelStill("hero"));
  writeCoveragePrompts(dir, brief);
  syncBlueprintLineup(dir);
  const layers = ensureBlueprintLayers(dir);
  writeFileSync(path.join(dir, ".hitchhiker", "blueprint-layers.json"), `${JSON.stringify(layers, null, 2)}\n`, "utf8");
  updateSceneLayers(dir, "hero", { glassPanels: { enabled: true, backdropBlurPx: 12, surfaceNotes: "Cream glass over the towel field." } });
  writeBundledAssets(dir);
  writeGuidedSampleState(dir, { describeDone: false, previewReady: false });
  return dir;
}

export function drawGuidedSampleScenes(projectDir: string, sectionId = "", explore = false): void {
  assertGuided(projectDir);
  const doc = syncBlueprintLineup(projectDir);
  const hero = doc.sections[0];
  const targets =
    sectionId.trim() !== ""
      ? doc.sections.filter((section) => section.id === sectionId)
      : hero !== undefined && !hero.approved
        ? [hero]
        : doc.sections.filter((section) => section.approved === undefined);
  for (const section of targets) {
    if (hero !== undefined && section.id !== hero.id && hero.approved === undefined) continue;
    const count = sceneDrawCount(projectDir, section.id, explore);
    const candidates = [];
    for (let index = 1; index <= count; index += 1) {
      const rel = sceneCandidateRel(section.id, index);
      const abs = path.join(projectDir, rel);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, stillForSection(section.id, index));
      candidates.push({ file: rel, sha256: "pending", prompt: `Guided sample ${section.id} option ${index}` });
    }
    recordSceneCandidates(projectDir, section.id, candidates);
  }
}

export function tweakGuidedSampleScene(projectDir: string, sectionId: string, candidateFile: string, changes: string): string {
  assertGuided(projectDir);
  const note = changes.trim();
  if (note === "") throw new Error("Say what should change.");
  const saved = addSceneCandidateBytes(
    projectDir,
    sectionId,
    stillForSection(sectionId, 1, true),
    ".png",
    `Guided sample tweak: ${note}`,
    { parentFile: candidateFile, editNote: note },
  );
  return saved.file;
}

export function drawGuidedSampleTransitions(projectDir: string, from = "", to = "", explore = false): void {
  assertGuided(projectDir);
  const doc = syncBlueprintLineup(projectDir);
  const clip = readFileSync(seamClipPath());
  const count = transitionDrawCount(projectDir, explore);
  for (const seam of doc.seams) {
    if (from.trim() !== "" && seam.from !== from) continue;
    if (to.trim() !== "" && seam.to !== to) continue;
    const candidates = [];
    for (let index = 1; index <= count; index += 1) {
      const rel = transitionCandidateRel(seam.from, seam.to, index);
      const abs = path.join(projectDir, rel);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, clip);
      candidates.push({ file: rel, sha256: "pending", prompt: `Guided sample ${seam.from} to ${seam.to}` });
    }
    recordSeamCandidates(projectDir, seam.from, seam.to, candidates, seam.prompt);
  }
}

export function bindGuidedSampleBuild(projectDir: string): void {
  if (!isGuidedSampleProject(projectDir)) return;
  setProjectBuildRunner(projectDir, guidedBuildSpawn(projectDir));
  setCompGateDeps(projectDir, STUB_COMP_GATE);
}

export function writeGuidedSampleSite(projectDir: string): void {
  const dist = path.join(projectDir, "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(path.join(dist, "index.html"), guidedSiteHtml(), "utf8");
  writeFileSync(path.join(dist, "site.css"), guidedSiteCss(), "utf8");
  writeFileSync(path.join(dist, "site.js"), guidedSiteJs(), "utf8");
  writeFileSync(path.join(projectDir, "index.html"), guidedSiteHtml(), "utf8");
}

export function writeGuidedCompareArtifacts(projectDir: string): void {
  const doc = syncBlueprintLineup(projectDir);
  doc.sections.forEach((section, index) => {
    const promptId = String(index + 2).padStart(3, "0");
    const shotRel = `qa/compare/${promptId}/${section.id}-desktop-shot.png`;
    const source = builtStill(section.id);
    mkdirSync(path.join(projectDir, "qa", "compare", promptId), { recursive: true });
    writeFileSync(path.join(projectDir, shotRel), source);
    mkdirSync(path.join(projectDir, ".hitchhiker", "qa"), { recursive: true });
    writeFileSync(
      path.join(projectDir, ".hitchhiker", "qa", `blueprint-compare-${promptId}.json`),
      `${JSON.stringify(
        {
          promptId,
          clean: true,
          repairRounds: 0,
          dimensions: {
            composition: "pass",
            spacing: "pass",
            typography: "pass",
            lighting: "pass",
            color: "pass",
            motion: "pass",
            responsiveness: "pass",
          },
          faults: [],
          composites: [],
          identity: null,
          ownerReview: "The built sections match the locked blueprints.",
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  });
  writeGuidedSampleState(projectDir, { previewReady: true });
}

export function guidedBrief(): SiteBrief {
  const line = "Mostly Towels sells towels to hitchhikers who want to stay dry.";
  return {
    goal: "Help a hitchhiker choose a calm towel and stay dry.",
    visitor: "A hitchhiker who wants a towel that feels quiet and useful.",
    action: "Pick a towel from the shop section.",
    offer: "Towels for hitchhikers, shown in cream and warm ink.",
    vibe: "Calm, cream, and a little improbable. Live type. No stock slogans.",
    references: "The folded cream towel picture, marked must appear.",
    exists: "No live site yet. The owner has one towel picture.",
    protected: "Never invent a phone number or a street address.",
    motion: "Quiet fades only. Motion score 3. Reduced motion hands over.",
    limits: "No 3D scene. No paid Imagine API. Words stay live HTML.",
    hosting: "A static folder on this computer.",
    pages: "Home.",
    features: "A visit note the owner can read.",
    maintainer: "The owner updates the visit note.",
    cadence: "Once a month.",
    languages: "English.",
    imagery: "The towel picture first. Blueprint stills stay visual truth.",
    budget: "Keep the first load small. Hero image budget stays under 200KB.",
    session: "One sitting on the desk.",
    logo: "A wordmark in live type.",
    palette: "Paper #f4ecdc, ink #2a2018, towel #a87a4e.",
    coverage: line,
  };
}

export function guidedDesignMarkdown(): string {
  return [
    "---",
    "colors:",
    '  ink: "#2a2018"',
    '  paper: "#f4ecdc"',
    '  accent: "#a87a4e"',
    "---",
    "",
    "## Overview",
    "",
    "A calm towel shop with live type and a glass panel. The page names one signature technique: a cream towel fade.",
    "",
    "## Brand idea",
    "",
    "Mostly Towels keeps one quiet cloth ready.",
    "",
    "## Colors",
    "",
    "Ink #2a2018 on paper #f4ecdc, with towel #a87a4e.",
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
    "A glass panel sits above the towel field.",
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
    "Keep the towel palette. No interaction is hover-only.",
    "",
    "## Image direction",
    "",
    "Owner photos come first. Generated stills may show folded towels and may not show a stock scene.",
    "Hero image budget: 200KB.",
    "",
    "## Signature moments",
    "",
    "None locked yet.",
    "",
  ].join("\n");
}

export function guidedSiteHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Mostly Towels | Towels for the home</title>
  <meta name="description" content="Mostly Towels sells towels to hitchhikers who want to stay dry.">
  <link rel="stylesheet" href="./site.css">
</head>
<body>
  <a class="skip" href="#hero">Skip to the towels</a>
  <header>
    <nav aria-label="Towel sections">
      <a href="#hero">Hero</a>
      <a href="#shop">Shop</a>
      <a href="#visit">Visit</a>
      <button type="button" id="visit-toggle" aria-expanded="false" aria-controls="visit-panel">Visit hours</button>
    </nav>
    <p id="visit-panel" hidden>The towel shelf stays open from morning until the last dry hour.</p>
  </header>
  <main>
    <section id="hero" data-section="hero">
      <div class="glass">
        <p>Cotton towels</p>
        <h1>Mostly Towels</h1>
        <p>Towels for hitchhikers who want to stay dry, folded and ready.</p>
      </div>
    </section>
    <section id="shop" data-section="shop">
      <div class="glass">
        <h2>The shelf keeps the same cloth</h2>
        <p>Pick a cream towel. The words stay in the page, not in a picture.</p>
      </div>
    </section>
    <section id="visit" data-section="visit">
      <div class="glass">
        <h2>Take a towel and stay dry</h2>
        <p>Choose one quiet cloth. No phone number is invented here.</p>
      </div>
    </section>
  </main>
  <script src="./site.js"></script>
</body>
</html>
`;
}

export function guidedSiteCss(): string {
  return `html, body { margin: 0; background: #f4ecdc; color: #2a2018; font-family: Georgia, serif; font-size: 16px; }
.skip { position: absolute; left: 8px; top: 8px; transform: translateY(-150%); min-width: 44px; min-height: 44px; padding: 0 12px; background: #f4ecdc; color: #2a2018; }
.skip:focus { transform: none; }
header { padding: 12px 16px; }
nav { display: flex; flex-wrap: wrap; gap: 8px; }
nav a, button { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; padding: 0 12px; }
section { min-height: 100vh; padding: 32px 20px; box-sizing: border-box; }
#hero, #shop, #visit { background: #a87a4e; color: #f4ecdc; }
.glass { max-width: 36rem; padding: 24px; border: 1px solid rgba(244, 236, 220, 0.45); background: rgba(244, 236, 220, 0.16); backdrop-filter: blur(12px); }
h1, h2 { margin: 0 0 12px; line-height: 1.2; }
p { margin: 0 0 12px; max-width: 38rem; line-height: 1.5; }
@media (max-width: 767px) {
  section { min-height: 70vh; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
}
`;
}

export function guidedSiteJs(): string {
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

export function guidedPreviewFile(projectDir: string, rel: string): { type: string; body: Buffer } | null {
  const safe = rel.replace(/^\/+/, "") || "index.html";
  if (safe.includes("..") || path.isAbsolute(safe)) return null;
  const dist = path.join(projectDir, "dist");
  const file = path.resolve(dist, safe);
  if (!file.startsWith(dist) || !existsSync(file)) return null;
  const ext = path.extname(file);
  const type =
    ext === ".css" ? "text/css; charset=utf-8" : ext === ".js" ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8";
  return { type, body: readFileSync(file) };
}

function guidedBuildSpawn(projectDir: string): BuildSpawn {
  return () => {
    writeGuidedSampleSite(projectDir);
    writeGuidedCompareArtifacts(projectDir);
    return {
      pid: 22022,
      done: Promise.resolve({ code: 0, stdout: "built", stderr: "", errorCode: null }),
    };
  };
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
    ["# Set up the Mostly Towels project", "", "## Task", "", `Requirements: ${all.join(", ")}`, "", "Write the static towel page.", ""].join(
      "\n",
    ),
    "utf8",
  );
  GUIDED_SECTIONS.forEach((section, index) => {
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

function writeBundledAssets(projectDir: string): void {
  const root = path.join(projectDir, ".hitchhiker", "guided-assets");
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, "hero.png"), towelStill("hero"));
  writeFileSync(path.join(root, "shop.png"), towelStill("shop"));
  writeFileSync(path.join(root, "visit.png"), towelStill("visit"));
  writeFileSync(path.join(root, "hero-tweak.png"), towelStill("hero-tweak"));
  writeFileSync(path.join(root, "shop-tweak.png"), towelStill("shop-tweak"));
  writeFileSync(path.join(root, "visit-tweak.png"), towelStill("visit-tweak"));
  writeFileSync(path.join(root, "seam.mp4"), readFileSync(seamClipPath()));
}

function stillForSection(sectionId: string, variant: number, tweak = false): Buffer {
  if (sectionId === "shop") return towelStill(tweak ? "shop-tweak" : "shop", variant);
  if (sectionId === "visit") return towelStill(tweak ? "visit-tweak" : "visit", variant);
  return towelStill(tweak ? "hero-tweak" : "hero", variant);
}

/** Page-like still of the built sample section. Distinct from the locked blueprint. */
function builtStill(sectionId: string): Buffer {
  if (sectionId === "shop") return towelStill("shop-built");
  if (sectionId === "visit") return towelStill("visit-built");
  return towelStill("hero-built");
}

function seamClipPath(): string {
  return shippedRepoFile("samples/mostly-towels/seam.mp4");
}

function assertGuided(projectDir: string): void {
  if (!isGuidedSampleProject(projectDir)) throw new Error("This step is only for the guided sample.");
}

function isEmptyDir(dir: string): boolean {
  try {
    return readdirSync(dir).length === 0;
  } catch {
    return false;
  }
}
