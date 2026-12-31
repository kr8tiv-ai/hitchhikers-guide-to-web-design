/**
 * Isolated Mostly Towels guided sample.
 * Seeds a workspace from the existing towel brief, bundled stills, seam clips,
 * and a production layer manifest. Draws and builds stay local and spend $0.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  TRANSITION_PRESETS,
  addOwnerReferenceBytes,
  addSceneCandidateBytes,
  approveRequiredSketches,
  approvedRevisionDigest,
  ensureBlueprintLayers,
  featureRequirementId,
  pageRequirementId,
  planFromBrief,
  readBlueprints,
  readBuildRevision,
  recordSceneCandidates,
  recordSeamCandidates,
  renderSiteBrief,
  sceneCandidateRel,
  sceneDrawCount,
  setProjectBuildRunner,
  setCompGateDeps,
  shippedRepoFile,
  sitePreviewMime,
  syncBlueprintLineup,
  transitionCandidateRel,
  transitionDrawCount,
  updateSceneLayers,
  writeDesignExports,
  writeDesignLock,
  writeSectionLineup,
  type BuildSpawn,
  type BuildSpawnRequest,
  type SceneSectionState,
  type SeamState,
  type SiteBrief,
} from "@hitchhiker/engine";
import { towelStill } from "./guided-sample-png.ts";

export const GUIDED_SAMPLE_KIND = "mostly-towels-guided-sample";
export const GUIDED_SAMPLE_SLUG = "mostly-towels-guided-sample";
export const GUIDED_SAMPLE_LABEL = "Try the Guided Sample (Mostly Towels)";
export const GUIDED_SAMPLE_MODE = "Guided Sample Mode ($0, no credentials required)";
export const GUIDED_SAMPLE_MARKER = ".hitchhiker/guided-sample.json";
export const GUIDED_SAMPLE_PREVIEW = "/guided-sample/preview/";
export const GUIDED_CAPTURE_REL = ".hitchhiker/guided-capture.json";
export const GUIDED_COMPARE_REL = ".hitchhiker/guided-sample-compare.json";

export const GUIDED_SECTIONS = [
  { id: "hero", title: "Hero", purpose: "Open the towel shop with cream cloth and live type." },
  { id: "shop", title: "Shop", purpose: "Show the folded towels a visitor can take home." },
  { id: "visit", title: "Visit", purpose: "Invite the visitor to pick a towel and stay dry." },
] as const;

const PRESET_EDIT_PHRASES = [
  "warmer rim light and cleaner headline space",
  "warmer rim light",
  "cleaner headline space",
] as const;

const HERO_LAYOUTS = [
  { layout: "stack", crop: "left", tone: "cream", kicker: "Cotton towels" },
  { layout: "split", crop: "right", tone: "ink", kicker: "Folded and ready" },
  { layout: "center", crop: "top", tone: "warm", kicker: "A quiet cloth" },
  { layout: "wide", crop: "bottom", tone: "paper", kicker: "Stay dry" },
] as const;

export interface GuidedSampleState {
  kind: typeof GUIDED_SAMPLE_KIND;
  version: 1;
  describeDone: boolean;
  previewReady: boolean;
  builtRevision: string;
  headings: Record<string, string>;
}

export interface GuidedSampleReturn {
  holding: boolean;
  dir: string;
}

export interface GuidedSectionView {
  id: string;
  title: string;
  approvedFile: string;
  digest: string;
  variant: number;
  tweak: boolean;
  editNote: string;
  editKind: "none" | "preset" | "arbitrary";
  layout: string;
  crop: string;
  tone: string;
  kicker: string;
  imageRel: string;
  heading: string;
  body: string;
}

export interface GuidedSeamView {
  from: string;
  to: string;
  kind: "video" | "handover" | "none";
  preset: string;
  presetLabel: string;
  clipRel: string;
  stillRel: string;
}

export interface GuidedSampleView {
  revision: string;
  builtRevision: string;
  older: boolean;
  sections: GuidedSectionView[];
  seams: GuidedSeamView[];
  motionPreset: string;
  motionLabel: string;
}

export interface GuidedCaptureRecord {
  revision: string;
  kind: "real" | "none";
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
      builtRevision: typeof raw.builtRevision === "string" ? raw.builtRevision : "",
      headings: readHeadings(raw.headings),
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
    builtRevision: "",
    headings: {},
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
  writeMostlyTowelsInterview(dir);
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
  writeGuidedSampleState(dir, { describeDone: false, previewReady: false, builtRevision: "" });
  return dir;
}

export function drawGuidedSampleScenes(projectDir: string, sectionId = "", explore = false): void {
  assertGuided(projectDir);
  const doc = syncBlueprintLineup(projectDir);
  const hero = doc.sections[0];
  const targets =
    sectionId.trim() !== ""
      ? doc.sections.filter((section) => section.id === sectionId)
      : nextSceneDrawTargets(doc.sections, hero);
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
    { parentFile: candidateFile, editNote: note, provenance: "generated" },
  );
  return saved.file;
}

export function drawGuidedSampleTransitions(projectDir: string, from = "", to = "", explore = false): void {
  assertGuided(projectDir);
  const doc = syncBlueprintLineup(projectDir);
  const clip = readFileSync(seamClipPath());
  const count = transitionDrawCount(projectDir, explore);
  const seams =
    from.trim() !== "" || to.trim() !== ""
      ? doc.seams.filter((seam) => (from.trim() === "" || seam.from === from) && (to.trim() === "" || seam.to === to))
      : nextSeamDrawTargets(doc.seams);
  for (const seam of seams) {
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

export function buildGuidedSampleView(projectDir: string): GuidedSampleView {
  const doc = syncBlueprintLineup(projectDir);
  const revision = approvedRevisionDigest(projectDir);
  const state = readGuidedSampleState(projectDir);
  const builtRevision = state?.builtRevision || readBuildRevision(projectDir).built;
  const motion = doc.transitionMotion;
  const named = TRANSITION_PRESETS.find((preset) => preset.id === motion.preset);
  const sections = doc.sections.map((section) => sectionView(projectDir, section));
  const seams = doc.seams.map((seam) => seamView(doc.transitionMotion.preset, seam, sections));
  return {
    revision,
    builtRevision,
    older: builtRevision !== "" && revision !== "" && builtRevision !== revision,
    sections,
    seams,
    motionPreset: motion.preset,
    motionLabel: named?.label ?? motion.preset,
  };
}

export function writeGuidedSampleSite(projectDir: string): void {
  const view = buildGuidedSampleView(projectDir);
  const dist = path.join(projectDir, "dist");
  mkdirSync(path.join(dist, "assets"), { recursive: true });
  mkdirSync(path.join(dist, "seams"), { recursive: true });
  writeSiteAssets(projectDir, view);
  const html = guidedSiteHtml(view);
  writeFileSync(path.join(dist, "index.html"), html, "utf8");
  writeFileSync(path.join(dist, "site.css"), guidedSiteCss(view), "utf8");
  writeFileSync(path.join(dist, "site.js"), guidedSiteJs(), "utf8");
  writeFileSync(path.join(projectDir, "index.html"), html, "utf8");
  clearGuidedCompareShots(projectDir);
  writeGuidedSampleState(projectDir, { builtRevision: view.revision, previewReady: true });
}

export function writeGuidedCompareArtifacts(projectDir: string): void {
  const view = buildGuidedSampleView(projectDir);
  const capture = detectRealCapture(projectDir, view.builtRevision || view.revision);
  writeFileSync(path.join(projectDir, GUIDED_CAPTURE_REL), `${JSON.stringify(capture, null, 2)}\n`, "utf8");
  writeFileSync(
    path.join(projectDir, GUIDED_COMPARE_REL),
    `${JSON.stringify(
      {
        revision: view.revision,
        capture: capture.kind,
        simulated: capture.kind !== "real",
        dimensions: {
          composition: "simulated",
          spacing: "simulated",
          typography: "simulated",
          lighting: "simulated",
          color: "simulated",
          motion: "simulated",
          responsiveness: "simulated",
        },
        note:
          capture.kind === "real"
            ? "A matching capture of this revision is available."
            : "Capture is off. These checks are simulated. Open the live preview to inspect the built page.",
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  quarantineUnmeasuredSampleReports(projectDir);
  writeGuidedSampleState(projectDir, { previewReady: true });
}

export function quarantineUnmeasuredSampleReports(projectDir: string): void {
  if (!isGuidedSampleProject(projectDir)) return;
  const qa = path.join(projectDir, ".hitchhiker", "qa");
  if (!existsSync(qa)) return;
  const built = readGuidedSampleState(projectDir)?.builtRevision || readBuildRevision(projectDir).built;
  const capture = readGuidedCapture(projectDir);
  const measured = capture.kind === "real" && capture.revision !== "" && capture.revision === built && hasRealShot(projectDir);
  if (measured) return;
  const hold = path.join(projectDir, ".hitchhiker", "guided-sample-qa");
  mkdirSync(hold, { recursive: true });
  for (const name of readdirSafe(qa)) {
    if (!/^blueprint-compare-.+\.json$/.test(name)) continue;
    const from = path.join(qa, name);
    const to = path.join(hold, name);
    try {
      writeFileSync(to, readFileSync(from));
      rmSync(from, { force: true });
    } catch {
      // A later desk render can try again.
    }
  }
}

export function readGuidedCapture(projectDir: string): GuidedCaptureRecord {
  try {
    const raw = JSON.parse(readFileSync(path.join(projectDir, GUIDED_CAPTURE_REL), "utf8")) as Partial<GuidedCaptureRecord>;
    return {
      revision: typeof raw.revision === "string" ? raw.revision : "",
      kind: raw.kind === "real" ? "real" : "none",
    };
  } catch {
    return { revision: "", kind: "none" };
  }
}

export function currentGuidedShot(projectDir: string, sectionId: string): string {
  const built = readGuidedSampleState(projectDir)?.builtRevision || readBuildRevision(projectDir).built;
  const current = approvedRevisionDigest(projectDir);
  if (built === "" || current === "" || built !== current) return "";
  const capture = readGuidedCapture(projectDir);
  if (capture.kind === "real" && capture.revision !== "" && capture.revision !== built) return "";
  return findRealShot(projectDir, sectionId);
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

export function guidedSiteHtml(view: GuidedSampleView = defaultView()): string {
  const hero = view.sections.find((section) => section.id === "hero") ?? defaultSection("hero");
  const shop = view.sections.find((section) => section.id === "shop") ?? defaultSection("shop");
  const visit = view.sections.find((section) => section.id === "visit") ?? defaultSection("visit");
  const heroShop = view.seams.find((seam) => seam.from === "hero" && seam.to === "shop") ?? defaultSeam("hero", "shop");
  const shopVisit = view.seams.find((seam) => seam.from === "shop" && seam.to === "visit") ?? defaultSeam("shop", "visit");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Mostly Towels | Towels for the home</title>
  <meta name="description" content="Mostly Towels sells towels to hitchhikers who want to stay dry.">
  <link rel="stylesheet" href="./site.css">
</head>
<body data-revision="${escapeHtml(view.builtRevision || view.revision)}" data-motion="${escapeHtml(view.motionPreset)}">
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
    ${sectionMarkup(hero, true)}
    ${seamMarkup(heroShop)}
    ${sectionMarkup(shop, false)}
    ${seamMarkup(shopVisit)}
    ${sectionMarkup(visit, false)}
  </main>
  <footer>
    <p>Mostly Towels keeps the cloth, the hours, and the visit details in the page.</p>
  </footer>
  <script src="./site.js"></script>
</body>
</html>
`;
}

export function guidedSiteCss(view: GuidedSampleView = defaultView()): string {
  const hero = view.sections.find((section) => section.id === "hero") ?? defaultSection("hero");
  return `html, body { margin: 0; background: #f4ecdc; color: #2a2018; font-family: Georgia, serif; font-size: 16px; }
.skip { position: absolute; left: 8px; top: 8px; transform: translateY(-150%); min-width: 44px; min-height: 44px; padding: 0 12px; background: #f4ecdc; color: #2a2018; }
.skip:focus { transform: none; }
header { padding: 12px 16px; }
nav { display: flex; flex-wrap: wrap; gap: 8px; }
nav a, button, a.cta { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; padding: 0 12px; }
a.cta { margin-top: 8px; background: #f4ecdc; color: #2a2018; text-decoration: none; }
a:focus-visible, button:focus-visible { outline: 3px solid #2a2018; outline-offset: 2px; }
footer { padding: 24px 20px; }
section { min-height: 0; padding: 32px 20px; box-sizing: border-box; }
#hero, #shop, #visit { color: #f4ecdc; }
#hero { background: ${heroTone(hero.tone)}; }
#shop { background: #a87a4e; }
#shop.shop-tweak { background: #bc8450; }
#visit { background: #8d6844; }
.hero-layout { display: grid; gap: 20px; align-items: center; }
.hero-layout[data-hero-layout="stack"] { grid-template-columns: 1fr; }
.hero-layout[data-hero-layout="split"] { grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr); }
.hero-layout[data-hero-layout="center"] { justify-items: center; text-align: center; }
.hero-layout[data-hero-layout="wide"] { grid-template-columns: 1fr; }
.hero-layout img, .section-still { width: min(100%, 28rem); height: auto; display: block; }
img, video, .glass, .hero-layout, main, section { max-width: 100%; min-width: 0; box-sizing: border-box; }
h1, h2, p, a.cta { overflow-wrap: anywhere; }
.hero-layout[data-hero-crop="left"] img { object-fit: cover; object-position: left center; max-height: 16rem; }
.hero-layout[data-hero-crop="right"] img { object-fit: cover; object-position: right center; max-height: 18rem; }
.hero-layout[data-hero-crop="top"] img { object-fit: cover; object-position: center top; max-height: 14rem; }
.hero-layout[data-hero-crop="bottom"] img { object-fit: cover; object-position: center bottom; max-height: 20rem; width: 100%; }
.glass { max-width: 36rem; padding: 24px; border: 1px solid rgba(244, 236, 220, 0.45); background: rgba(244, 236, 220, 0.16); backdrop-filter: blur(12px); }
.sample-note { font-size: 0.95rem; }
.seam { min-height: 12rem; display: grid; place-items: center; background: #2a2018; color: #f4ecdc; padding: 16px; }
.seam video, .seam img { width: min(100%, 36rem); height: auto; touch-action: pan-y; }
.seam[data-motion-preset="cinematic-dolly"] { letter-spacing: 0.02em; }
.seam[data-motion-preset="refractive-glass"] { background: linear-gradient(90deg, #2a2018, #a87a4e, #2a2018); }
.seam[data-motion-preset="perspective-morph"] { transform: perspective(800px) rotateX(2deg); }
.seam[data-motion-preset="kinetic-mask"] { clip-path: inset(8% 6% 8% 6%); }
.seam[data-motion-preset="spatial-orbit"] { border-radius: 40% 12px; }
h1, h2 { margin: 0 0 12px; line-height: 1.2; }
h1 { font-size: ${hero.layout === "wide" ? "3rem" : "2.4rem"}; }
p { margin: 0 0 12px; max-width: 38rem; line-height: 1.5; }
@media (max-width: 767px) {
  section { min-height: 0; }
  .hero-layout[data-hero-layout="split"] { grid-template-columns: 1fr; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
  .seam video { display: none; }
  .seam img[data-still-fallback] { display: block; }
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
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
for (const video of document.querySelectorAll("video[data-seam-clip]")) {
  const still = video.parentElement ? video.parentElement.querySelector("[data-still-fallback]") : null;
  const showStill = () => {
    video.pause();
    video.removeAttribute("autoplay");
    if (still) still.hidden = false;
  };
  if (reducedMotion) {
    showStill();
    continue;
  }
  const play = video.play();
  if (play && typeof play.catch === "function") play.catch(showStill);
}
`;
}

export function guidedPreviewFile(projectDir: string, rel: string): { type: string; body: Buffer } | null {
  let decoded = rel;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return null;
  }
  const safe = decoded.replace(/^\/+/, "") || "index.html";
  if (safe.includes("\0") || safe.includes("\\") || safe.split("/").some((part) => part === ".." || part === "")) return null;
  if (path.isAbsolute(safe)) return null;
  const dist = path.resolve(projectDir, "dist");
  const file = path.resolve(dist, safe);
  const relative = path.relative(dist, file);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  if (existsSync(file)) {
    try {
      if (!statSync(file).isFile()) return null;
    } catch {
      return null;
    }
    return { type: sitePreviewMime(file), body: readFileSync(file) };
  }
  return missingAssetFallback(safe);
}

function guidedBuildSpawn(projectDir: string): BuildSpawn {
  return (request: BuildSpawnRequest) => {
    rememberGuidedEdit(projectDir, request);
    writeGuidedSampleSite(projectDir);
    writeGuidedCompareArtifacts(projectDir);
    return {
      pid: 22022,
      done: Promise.resolve({ code: 0, stdout: "built", stderr: "", errorCode: null }),
    };
  };
}

function readHeadings(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const headings: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string" && item.trim() !== "") headings[key] = item.trim();
  }
  return headings;
}

/** Apply an owner edit prompt to the saved sample heading, then the site rewrite keeps it. */
function rememberGuidedEdit(projectDir: string, request: BuildSpawnRequest): void {
  let prompt = "";
  for (const arg of request.args) {
    if (!arg.endsWith(".md") || !existsSync(arg)) continue;
    prompt = readFileSync(arg, "utf8");
    break;
  }
  const instruction = /Owner instruction:\s*(.+)/.exec(prompt)?.[1]?.trim() ?? "";
  if (instruction === "") return;
  const section = /Section:\s*([A-Za-z0-9_-]+)/.exec(prompt)?.[1]?.trim() || "hero";
  const said = /say\s+(.+)$/i.exec(instruction)?.[1]?.trim() ?? "";
  const heading = (said !== "" ? said : instruction).replace(/[.]+$/, "").trim();
  if (heading === "") return;
  const current = readGuidedSampleState(projectDir);
  writeGuidedSampleState(projectDir, { headings: { ...(current?.headings ?? {}), [section]: heading } });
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
        // Route makes each section prompt hash every approved scene. The build
        // handoff names the hero file first, so a shop or visit change would
        // otherwise leave the recorded task hashes unchanged.
        "Route: /",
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

function nextSceneDrawTargets(sections: SceneSectionState[], hero: SceneSectionState | undefined): SceneSectionState[] {
  if (hero !== undefined && hero.approved === undefined) return [hero];
  const waiting = sections.find((section) => {
    if (section.approved !== undefined) return false;
    return section.candidates.length === 0 || section.candidatesStale || section.stale;
  });
  return waiting === undefined ? [] : [waiting];
}

function nextSeamDrawTargets(seams: SeamState[]): SeamState[] {
  const waiting = seams.find((seam) => {
    if (seam.approved !== undefined) return false;
    return seam.candidates.length === 0 || seam.candidatesStale || seam.stale;
  });
  return waiting === undefined ? [] : [waiting];
}

function sectionView(projectDir: string, section: SceneSectionState): GuidedSectionView {
  const approvedFile = section.approved?.file ?? "";
  const candidate = section.candidates.find((item) => item.file === approvedFile || item.file === section.approved?.from);
  const parent = candidate?.parentFile
    ? section.candidates.find((item) => item.file === candidate.parentFile)
    : undefined;
  const source = parent ?? candidate;
  const variant = optionVariant(source?.file ?? approvedFile);
  const tweak = candidate?.parentFile !== undefined || (candidate?.editNote ?? "") !== "" || approvedFile.includes("/upload-");
  const editNote = candidate?.editNote ?? "";
  const layout = section.id === "hero" ? HERO_LAYOUTS[(Math.max(variant, 1) - 1) % HERO_LAYOUTS.length] : null;
  return {
    id: section.id,
    title: section.title,
    approvedFile,
    digest: section.approved?.sha256 ?? "",
    variant,
    tweak,
    editNote,
    editKind: editKind(editNote),
    layout: layout?.layout ?? (tweak ? "tweak" : "stack"),
    crop: layout?.crop ?? (tweak ? "right" : "left"),
    tone: layout?.tone ?? "cream",
    kicker: layout?.kicker ?? section.title,
    imageRel: `assets/${section.id}.png`,
    heading: savedHeading(projectDir, section.id) ?? (section.id === "hero" ? "Mostly Towels" : section.id === "shop" ? shopHeading(tweak) : "Take a towel and stay dry"),
    body: sectionBody(section.id, tweak, editNote),
  };
}

function savedHeading(projectDir: string, sectionId: string): string | null {
  const heading = readGuidedSampleState(projectDir)?.headings[sectionId]?.trim() ?? "";
  return heading === "" ? null : heading;
}

function seamView(preset: string, seam: SeamState, sections: GuidedSectionView[]): GuidedSeamView {
  const named = TRANSITION_PRESETS.find((item) => item.id === (seam.motion?.preset ?? preset));
  const kind = seam.approved?.kind === "handover" ? "handover" : seam.approved?.kind === "video" ? "video" : "none";
  const still = sections.find((section) => section.id === seam.from)?.imageRel ?? "assets/hero.png";
  return {
    from: seam.from,
    to: seam.to,
    kind,
    preset: named?.id ?? preset,
    presetLabel: named?.label ?? preset,
    clipRel: `seams/${seam.from}-${seam.to}.mp4`,
    stillRel: still,
  };
}

function writeSiteAssets(projectDir: string, view: GuidedSampleView): void {
  const dist = path.join(projectDir, "dist");
  writeFileSync(path.join(dist, "assets", "fallback.png"), towelStill("reference"));
  for (const section of view.sections) {
    const dest = path.join(dist, section.imageRel);
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, approvedStill(projectDir, section));
  }
  const clip = readFileSync(seamClipPath());
  for (const seam of view.seams) {
    if (seam.kind !== "video") continue;
    const dest = path.join(dist, seam.clipRel);
    mkdirSync(path.dirname(dest), { recursive: true });
    const source = approvedSeamClip(projectDir, seam);
    writeFileSync(dest, source ?? clip);
  }
}

function approvedStill(projectDir: string, section: GuidedSectionView): Buffer {
  if (section.approvedFile !== "") {
    const abs = path.join(projectDir, section.approvedFile);
    if (existsSync(abs)) return readFileSync(abs);
  }
  return stillForSection(section.id, section.variant || 1, section.tweak);
}

function approvedSeamClip(projectDir: string, seam: GuidedSeamView): Buffer | null {
  const doc = readBlueprints(projectDir);
  const found = doc.seams.find((item) => item.from === seam.from && item.to === seam.to);
  const rel = found?.approved?.file ?? "";
  if (rel === "" || !rel.endsWith(".mp4")) return null;
  const abs = path.join(projectDir, rel);
  if (!existsSync(abs)) return null;
  return readFileSync(abs);
}

function sectionMarkup(section: GuidedSectionView, hero: boolean): string {
  const tweakClass = section.tweak ? ` ${section.id}-tweak` : "";
  const note = editNoteMarkup(section);
  const image = `<img class="section-still" src="./${escapeHtml(section.imageRel)}" alt="${escapeHtml(`${section.title} towel still`)}" data-asset="${escapeHtml(section.id)}" onerror="this.onerror=null;this.src='./assets/fallback.png';">`;
  if (hero) {
    return `<section id="hero" tabindex="-1" data-section="hero" data-hero-variant="${section.variant}" data-hero-digest="${escapeHtml(section.digest)}" class="hero-${escapeHtml(section.layout)}${tweakClass}">
      <div class="hero-layout" data-hero-layout="${escapeHtml(section.layout)}" data-hero-crop="${escapeHtml(section.crop)}" data-hero-tone="${escapeHtml(section.tone)}">
        ${image}
        <div class="glass">
          <p>${escapeHtml(section.kicker)}</p>
          <h1>${escapeHtml(section.heading)}</h1>
          <p>${escapeHtml(section.body)}</p>
          <a class="cta" data-primary href="#shop">See the towels</a>
          ${note}
        </div>
      </div>
    </section>`;
  }
  return `<section id="${escapeHtml(section.id)}" data-section="${escapeHtml(section.id)}" data-variant="${section.variant}" data-digest="${escapeHtml(section.digest)}" class="${escapeHtml(section.id)}-${escapeHtml(section.layout)}${tweakClass}">
      ${image}
      <div class="glass">
        <h2>${escapeHtml(section.heading)}</h2>
        <p>${escapeHtml(section.body)}</p>
        ${note}
      </div>
    </section>`;
}

function seamMarkup(seam: GuidedSeamView): string {
  if (seam.kind === "none") return "";
  const still = `<img src="./${escapeHtml(seam.stillRel)}" alt="" data-still-fallback hidden>`;
  if (seam.kind === "handover") {
    return `<div class="seam" data-seam="${escapeHtml(`${seam.from}-${seam.to}`)}" data-seam-kind="handover" data-motion-preset="${escapeHtml(seam.preset)}">
      <p>Designed handover from ${escapeHtml(seam.from)} to ${escapeHtml(seam.to)}. ${escapeHtml(seam.presetLabel)}.</p>
      ${still.replace(" hidden", "")}
    </div>`;
  }
  return `<div class="seam" data-seam="${escapeHtml(`${seam.from}-${seam.to}`)}" data-seam-kind="video" data-motion-preset="${escapeHtml(seam.preset)}">
      <p>${escapeHtml(seam.presetLabel)}</p>
      <video data-seam-clip="${escapeHtml(`${seam.from}-${seam.to}`)}" muted playsinline autoplay loop poster="./${escapeHtml(seam.stillRel)}">
        <source src="./${escapeHtml(seam.clipRel)}" type="video/mp4">
      </video>
      ${still}
    </div>`;
}

function editNoteMarkup(section: GuidedSectionView): string {
  if (section.editNote.trim() === "") return "";
  const honest =
    section.editKind === "preset"
      ? `Preset tweak recorded: ${section.editNote}. The bundled tweak still is shown. Live type stays in the page.`
      : `Owner note: ${section.editNote}`;
  return `<p class="sample-note" data-edit-note="${escapeHtml(section.id)}">${escapeHtml(honest)}</p>`;
}

function sectionBody(sectionId: string, tweak: boolean, editNote: string): string {
  if (sectionId === "hero") {
    return tweak
      ? "Towels for hitchhikers who want to stay dry, with the approved hero tweak kept as a note."
      : "Towels for hitchhikers who want to stay dry, folded and ready.";
  }
  if (sectionId === "shop") {
    if (tweak && editNote !== "") return "Pick a cream towel. The approved shop tweak is on this shelf. The words stay in the page, not in a picture.";
    return "Pick a cream towel. The words stay in the page, not in a picture.";
  }
  return "Choose one quiet cloth. No phone number is invented here.";
}

function shopHeading(tweak: boolean): string {
  return tweak ? "The shelf shows the approved tweak" : "The shelf keeps the same cloth";
}

function optionVariant(file: string): number {
  const matched = /option-(\d+)/.exec(file);
  if (matched?.[1] !== undefined) return Number(matched[1]);
  return 1;
}

function editKind(note: string): "none" | "preset" | "arbitrary" {
  const trimmed = note.trim().toLowerCase();
  if (trimmed === "") return "none";
  if (PRESET_EDIT_PHRASES.some((phrase) => trimmed === phrase || trimmed.includes(phrase))) return "preset";
  return "arbitrary";
}

function detectRealCapture(projectDir: string, revision: string): GuidedCaptureRecord {
  if (revision !== "" && hasRealShot(projectDir)) return { revision, kind: "real" };
  return { revision, kind: "none" };
}

function clearGuidedCompareShots(projectDir: string): void {
  rmSync(path.join(projectDir, "qa", "compare"), { recursive: true, force: true });
}

function hasRealShot(projectDir: string): boolean {
  return GUIDED_SECTIONS.some((section) => findRealShot(projectDir, section.id) !== "");
}

function findRealShot(projectDir: string, sectionId: string): string {
  const root = path.join(projectDir, "qa", "compare");
  if (!existsSync(root)) return "";
  for (const folder of readdirSafe(root)) {
    const rel = `qa/compare/${folder}/${sectionId}-desktop-shot.png`;
    const abs = path.join(projectDir, rel);
    if (!existsSync(abs)) continue;
    try {
      const bytes = readFileSync(abs);
      if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return rel;
    } catch {
      // Keep looking.
    }
  }
  return "";
}

function missingAssetFallback(safe: string): { type: string; body: Buffer } | null {
  const ext = path.extname(safe).toLowerCase();
  if (ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".webp" || ext === ".gif") {
    return { type: "image/png", body: towelStill("reference") };
  }
  if (ext === ".mp4" || ext === ".webm") {
    try {
      return { type: "video/mp4", body: readFileSync(seamClipPath()) };
    } catch {
      return null;
    }
  }
  return null;
}

function defaultView(): GuidedSampleView {
  return {
    revision: "",
    builtRevision: "",
    older: false,
    sections: [defaultSection("hero"), defaultSection("shop"), defaultSection("visit")],
    seams: [defaultSeam("hero", "shop"), defaultSeam("shop", "visit")],
    motionPreset: "cinematic-dolly",
    motionLabel: "Cinematic Camera Dolly & Depth Pull",
  };
}

function defaultSection(id: string): GuidedSectionView {
  const layout = id === "hero" ? HERO_LAYOUTS[0] : null;
  return {
    id,
    title: id === "hero" ? "Hero" : id === "shop" ? "Shop" : "Visit",
    approvedFile: "",
    digest: "",
    variant: 1,
    tweak: false,
    editNote: "",
    editKind: "none",
    layout: layout?.layout ?? "stack",
    crop: layout?.crop ?? "left",
    tone: layout?.tone ?? "cream",
    kicker: layout?.kicker ?? id,
    imageRel: `assets/${id}.png`,
    heading: id === "hero" ? "Mostly Towels" : id === "shop" ? "The shelf keeps the same cloth" : "Take a towel and stay dry",
    body: sectionBody(id, false, ""),
  };
}

function defaultSeam(from: string, to: string): GuidedSeamView {
  return {
    from,
    to,
    kind: "none",
    preset: "cinematic-dolly",
    presetLabel: "Cinematic Camera Dolly & Depth Pull",
    clipRel: `seams/${from}-${to}.mp4`,
    stillRel: `assets/${from}.png`,
  };
}

function heroTone(tone: string): string {
  if (tone === "ink") return "#2a2018";
  if (tone === "warm") return "#bc8450";
  if (tone === "paper") return "#c4a07a";
  return "#a87a4e";
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Halfway interview so the chat can restore Mostly Towels without a Grok login. */
function writeMostlyTowelsInterview(dir: string): void {
  const answers = [
    ["Q-01", "Mostly Towels"],
    ["Q-02", "A towel shop for hitchhikers who want to stay dry."],
    ["Q-03", "A first site for this shop."],
    ["Q-04", "I am starting from nothing"],
    ["Q-04a", "No, use a wordmark for now"],
    ["Q-05", "Hitchhikers and home cooks"],
    ["Q-05a", "One shared path"],
    ["Q-06", "Buy a towel"],
    ["Q-07", "A visitor picks a towel and stays dry"],
    ["Q-08", "A calm shop visit."],
    ["Q-09", "Home, Shop, Visit"],
    ["Q-10", "A catalog of towels. No accounts."],
    ["Q-11", "No"],
    ["Q-12", "English"],
  ].map(([id, value]) => ({ id, status: "ANSWERED", value }));
  writeFileSync(
    path.join(dir, ".hitchhiker", "interview.json"),
    `${JSON.stringify({ version: 1, answers, cursor: answers.length, pushedIds: [] }, null, 2)}\n`,
    "utf8",
  );
}
