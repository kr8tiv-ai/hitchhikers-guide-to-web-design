/**
 * Production layer plans for locked Imagine scenes and seams.
 * Blueprint pictures and clips stay visual truth. They are never page assets.
 * Words stay live HTML. Optional glass, ambient video, 3D, and shaders
 * each keep a fallback so a build can finish without them.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { invalidateBlueprintCache } from "./blueprint-cache.ts";
import { sha256File } from "./reference-shots.ts";
import {
  BlueprintError,
  readBlueprints,
  syncBlueprintLineup,
  type BlueprintFile,
} from "./scene-blueprints.ts";
import {
  defaultMobilePlan,
  mobileChecklistLines,
  mobilePlanProblems,
  parseMobilePlan,
  type MobileChoreographyPlan,
} from "./mobile-budget.ts";
import { isSafeSectionId } from "./section-lineup.ts";

export type { MobileChoreographyPlan, WebglOnMobile } from "./mobile-budget.ts";
export {
  BLUEPRINT_CLS_MAX,
  BLUEPRINT_CSS_BUDGET_BYTES,
  BLUEPRINT_GLB_BUDGET_BYTES,
  BLUEPRINT_INITIAL_TRANSFER_BUDGET_BYTES,
  BLUEPRINT_INP_MAX_MS,
  BLUEPRINT_JS_BUDGET_BYTES,
  BLUEPRINT_LCP_MAX_MS,
  BLUEPRINT_VIDEO_BUDGET_BYTES,
  DEFAULT_WEBGL_ON_MOBILE,
  MOBILE_MIN_TAP_TARGET_PX,
  MOBILE_REDUCED_MOTION_MODE,
  MOBILE_SINGLE_TICKER,
  MOBILE_UNPIN_BELOW_PX,
  MOBILE_VIEWPORT_HEIGHT,
  MOBILE_VIEWPORT_WIDTH,
  defaultMobilePlan,
  mobileChecklistLines,
  promptBudgetLines,
  stackBudgetMarkdown,
} from "./mobile-budget.ts";

export const BLUEPRINT_LAYERS_REL = ".hitchhiker/blueprint-layers.json";
export const SPEC_LAYERS_JSON_REL = "spec/LAYERS.json";
export const SPEC_LAYERS_MD_REL = "spec/LAYERS.md";
export const PRODUCTION_ASSETS_DIR = "assets/production";

export const DEFAULT_TYPOGRAPHY_NOTES = "Words stay live HTML from the brief. Never bake type into a picture or a clip.";
export const DEFAULT_THREE_D_FALLBACK = "Keep a still layout with live HTML when the model cannot load.";
export const DEFAULT_SHADER_FALLBACK = "Use CSS color, glass, and live HTML when the shader cannot run.";
export const DEFAULT_REDUCED_MOTION = "Honor prefers-reduced-motion with a still layout and instant state changes.";
export const DEFAULT_GLASS_BLUR_PX = 16;

export type ShaderKind = "webgl" | "three-curve" | "css-fallback";

export interface TypographyLayer {
  liveHtml: true;
  source: "brief";
  notes: string;
}

export interface GlassPanelsLayer {
  enabled: boolean;
  backdropBlurPx?: number;
  surfaceNotes?: string;
}

export interface AmbientVideoLayer {
  enabled: boolean;
  file?: string;
  sha256?: string;
  loop: boolean;
  muted: true;
  fallbackStill?: string;
}

export interface ThreeDLayer {
  enabled: boolean;
  glbFile?: string;
  sha256?: string;
  triangles?: number;
  curves?: string;
  fallback: string;
}

export interface ShaderLayer {
  enabled: boolean;
  kind?: ShaderKind;
  uniformNotes?: string;
  fallback: string;
}

export interface CameraAndScrollLayer {
  engine: "gsap-scrolltrigger";
  smoothScroll: "lenis";
  pin: boolean;
  scrub: boolean;
  reducedMotionFallback: string;
}

export interface SceneLayerPlan {
  sectionId: string;
  typography: TypographyLayer;
  glassPanels: GlassPanelsLayer;
  ambientVideo: AmbientVideoLayer;
  threeD: ThreeDLayer;
  shader: ShaderLayer;
  cameraAndScroll: CameraAndScrollLayer;
  mobile: MobileChoreographyPlan;
  sceneSpecRel?: string;
}

export interface SeamMotionPlan {
  from: string;
  to: string;
  cameraAndScroll: CameraAndScrollLayer;
  handover: string;
  mobile: MobileChoreographyPlan;
}

export interface BlueprintLayersFile {
  version: 1;
  sections: SceneLayerPlan[];
  seams: SeamMotionPlan[];
}

export interface SceneLayerPatch {
  typography?: Partial<TypographyLayer>;
  glassPanels?: Partial<GlassPanelsLayer>;
  ambientVideo?: Partial<AmbientVideoLayer>;
  threeD?: Partial<ThreeDLayer>;
  shader?: Partial<ShaderLayer>;
  cameraAndScroll?: Partial<CameraAndScrollLayer>;
  mobile?: Partial<MobileChoreographyPlan>;
  sceneSpecRel?: string;
}

export function ambientAssetRel(sectionId: string): string {
  return `${PRODUCTION_ASSETS_DIR}/${sectionId}-ambient.mp4`;
}

export function sceneGlbRel(sectionId: string): string {
  return `${PRODUCTION_ASSETS_DIR}/${sectionId}.glb`;
}

export function defaultSceneLayerPlan(sectionId: string): SceneLayerPlan {
  return {
    sectionId,
    typography: {
      liveHtml: true,
      source: "brief",
      notes: DEFAULT_TYPOGRAPHY_NOTES,
    },
    glassPanels: { enabled: false },
    ambientVideo: { enabled: false, loop: true, muted: true },
    threeD: { enabled: false, fallback: DEFAULT_THREE_D_FALLBACK },
    shader: { enabled: false, fallback: DEFAULT_SHADER_FALLBACK },
    cameraAndScroll: {
      engine: "gsap-scrolltrigger",
      smoothScroll: "lenis",
      pin: false,
      scrub: true,
      reducedMotionFallback: DEFAULT_REDUCED_MOTION,
    },
    mobile: defaultMobilePlan(),
  };
}

export function defaultSeamMotionPlan(from: string, to: string): SeamMotionPlan {
  return {
    from,
    to,
    cameraAndScroll: {
      engine: "gsap-scrolltrigger",
      smoothScroll: "lenis",
      pin: true,
      scrub: true,
      reducedMotionFallback: DEFAULT_REDUCED_MOTION,
    },
    handover: "Use a short scroll-linked crossfade or shared-element move. Keep live HTML.",
    mobile: defaultMobilePlan(),
  };
}

export function readBlueprintLayers(projectDir: string): BlueprintLayersFile {
  const file = path.join(projectDir, BLUEPRINT_LAYERS_REL);
  if (!existsSync(file)) return emptyLayers();
  try {
    return parseLayers(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return emptyLayers();
  }
}

export function writeBlueprintLayers(projectDir: string, doc: BlueprintLayersFile): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, BLUEPRINT_LAYERS_REL), `${JSON.stringify(doc, null, 2)}\n`, "utf8");
}

export function ensureBlueprintLayers(projectDir: string): BlueprintLayersFile {
  const lineup = syncBlueprintLineup(projectDir);
  const stored = readBlueprintLayers(projectDir);
  const priorSections = new Map(stored.sections.map((section) => [section.sectionId, section]));
  const priorSeams = new Map(stored.seams.map((seam) => [`${seam.from}>${seam.to}`, seam]));
  const next: BlueprintLayersFile = {
    version: 1,
    sections: lineup.sections.map((section) => priorSections.get(section.id) ?? defaultSceneLayerPlan(section.id)),
    seams: lineup.seams.map((seam) => priorSeams.get(`${seam.from}>${seam.to}`) ?? defaultSeamMotionPlan(seam.from, seam.to)),
  };
  writeBlueprintLayers(projectDir, next);
  return next;
}

export function updateSceneLayers(projectDir: string, sectionId: string, patch: SceneLayerPatch): SceneLayerPlan {
  if (!isSafeSectionId(sectionId)) throw new BlueprintError("That section is not in the lineup.");
  const doc = ensureBlueprintLayers(projectDir);
  const index = doc.sections.findIndex((section) => section.sectionId === sectionId);
  const current = doc.sections[index];
  if (current === undefined) throw new BlueprintError("That section is not in the lineup.");
  const next = applyScenePatch(current, patch);
  doc.sections[index] = next;
  writeBlueprintLayers(projectDir, doc);
  invalidateBlueprintCache(projectDir, { exported: true });
  return next;
}

export function attachSceneGlb(
  projectDir: string,
  sectionId: string,
  glbRel: string,
  extras: { sha256?: string; triangles?: number; curves?: string; fallback?: string } = {},
): SceneLayerPlan {
  const rel = normalizeRel(glbRel);
  if (rel === "") throw new BlueprintError("Name the GLB file for this section.");
  const abs = absFromRel(projectDir, rel);
  const sha256 = extras.sha256 ?? (existsSync(abs) ? sha256File(abs) : "");
  const threeD: Partial<ThreeDLayer> = {
    enabled: true,
    glbFile: rel,
    fallback: extras.fallback?.trim() || DEFAULT_THREE_D_FALLBACK,
  };
  if (sha256 !== "") threeD.sha256 = sha256;
  if (extras.triangles !== undefined) threeD.triangles = extras.triangles;
  if (extras.curves !== undefined && extras.curves.trim() !== "") threeD.curves = extras.curves.trim();
  return updateSceneLayers(projectDir, sectionId, { threeD });
}

export function attachAmbientVideo(
  projectDir: string,
  sectionId: string,
  fileRel: string,
  extras: { sha256?: string; fallbackStill?: string; loop?: boolean } = {},
): SceneLayerPlan {
  const rel = normalizeRel(fileRel);
  if (rel === "") throw new BlueprintError("Name the ambient clip for this section.");
  const abs = absFromRel(projectDir, rel);
  const sha256 = extras.sha256 ?? (existsSync(abs) ? sha256File(abs) : "");
  const ambientVideo: Partial<AmbientVideoLayer> = {
    enabled: true,
    file: rel,
    loop: extras.loop !== false,
    muted: true,
  };
  if (sha256 !== "") ambientVideo.sha256 = sha256;
  if (extras.fallbackStill !== undefined && extras.fallbackStill.trim() !== "") {
    ambientVideo.fallbackStill = extras.fallbackStill.trim();
  }
  return updateSceneLayers(projectDir, sectionId, { ambientVideo });
}

export function validateBlueprintLayers(projectDir: string): BlueprintLayersFile {
  const rawProblems = rawLayerProblems(projectDir);
  if (rawProblems.length > 0) throw new BlueprintError(rawProblems.join(" "));
  const doc = ensureBlueprintLayers(projectDir);
  const blueprints = readBlueprints(projectDir);
  const problems: string[] = [];
  for (const section of doc.sections) {
    problems.push(...sceneProblems(projectDir, section, blueprints));
  }
  for (const seam of doc.seams) {
    if (seam.cameraAndScroll.engine !== "gsap-scrolltrigger") {
      problems.push(`Seam ${seam.from} to ${seam.to} must use GSAP ScrollTrigger.`);
    }
    if (seam.cameraAndScroll.smoothScroll !== "lenis") {
      problems.push(`Seam ${seam.from} to ${seam.to} must use Lenis.`);
    }
    if (seam.cameraAndScroll.reducedMotionFallback.trim() === "") {
      problems.push(`Seam ${seam.from} to ${seam.to} needs a reduced-motion fallback.`);
    }
    problems.push(...mobilePlanProblems(`Seam ${seam.from} to ${seam.to}`, seam.mobile));
  }
  if (problems.length > 0) throw new BlueprintError(problems.join(" "));
  return doc;
}

export function layerSeparationChecklist(plan: SceneLayerPlan): string[] {
  const lines = [
    "Layer separation checklist:",
    `- Typography: live HTML from the brief. ${plan.typography.notes}`,
    plan.glassPanels.enabled
      ? `- Glass panels: CSS backdrop-filter${plan.glassPanels.backdropBlurPx === undefined ? "" : ` ${plan.glassPanels.backdropBlurPx}px`}.${plan.glassPanels.surfaceNotes === undefined || plan.glassPanels.surfaceNotes === "" ? "" : ` ${plan.glassPanels.surfaceNotes}`}`
      : "- Glass panels: off. Use solid surfaces from DESIGN.md.",
    plan.ambientVideo.enabled
      ? `- Ambient video: ${plan.ambientVideo.file ?? "(missing)"} sha256:${plan.ambientVideo.sha256 ?? ""} loop ${plan.ambientVideo.loop ? "on" : "off"}, muted. Fallback still: ${plan.ambientVideo.fallbackStill ?? "the locked scene as reference only, never as a page image"}.`
      : "- Ambient video: off.",
    plan.threeD.enabled
      ? `- 3D: ${plan.threeD.glbFile ?? "(missing)"} sha256:${plan.threeD.sha256 ?? ""}${plan.threeD.triangles === undefined ? "" : ` triangles:${plan.threeD.triangles}`}. Fallback: ${plan.threeD.fallback}`
      : `- 3D: off. Fallback: ${plan.threeD.fallback}`,
    plan.shader.enabled
      ? `- Shader: ${plan.shader.kind ?? "css-fallback"}. Fallback: ${plan.shader.fallback}${plan.shader.uniformNotes === undefined || plan.shader.uniformNotes === "" ? "" : ` ${plan.shader.uniformNotes}`}`
      : `- Shader: off. Fallback: ${plan.shader.fallback}`,
    `- Camera and scroll: ${plan.cameraAndScroll.engine}, ${plan.cameraAndScroll.smoothScroll}, pin ${plan.cameraAndScroll.pin ? "on" : "off"}, scrub ${plan.cameraAndScroll.scrub ? "on" : "off"}. ${plan.cameraAndScroll.reducedMotionFallback}`,
    ...mobileChecklistLines(plan.mobile),
    "The locked scene blueprint is visual truth only. Do not drop it in as a page image or a background video.",
    "Background plates, ambient videos, and transition clips: no interface, no text, no letters, no logos, no cards, no navigation, no duplicate of the foreground subject.",
  ];
  if (plan.sceneSpecRel !== undefined && plan.sceneSpecRel !== "") {
    lines.push(`Scene spec: ${plan.sceneSpecRel}`);
  }
  return lines;
}

export function seamMotionChecklist(plan: SeamMotionPlan): string[] {
  return [
    "Seam motion checklist:",
    `- Camera and scroll: ${plan.cameraAndScroll.engine}, ${plan.cameraAndScroll.smoothScroll}, pin ${plan.cameraAndScroll.pin ? "on" : "off"}, scrub ${plan.cameraAndScroll.scrub ? "on" : "off"}.`,
    `- Reduced motion: ${plan.cameraAndScroll.reducedMotionFallback}`,
    `- Handover: ${plan.handover}`,
    ...mobileChecklistLines(plan.mobile),
    "The locked transition clip is a motion blueprint. Do not dump it in as a background video.",
  ];
}

export function renderLayersMarkdown(doc: BlueprintLayersFile): string {
  const lines = [
    "# Production layers",
    "",
    "Locked scene and transition blueprints are visual and motion truth.",
    "They are never production page assets.",
    "Build each section from live HTML, CSS, optional ambient video, optional 3D, optional shaders, and GSAP with Lenis.",
    "",
    "## Sections",
    "",
  ];
  for (const section of doc.sections) {
    lines.push(`### ${section.sectionId}`, "", ...layerSeparationChecklist(section), "");
  }
  lines.push("## Seams", "");
  if (doc.seams.length === 0) lines.push("- none. One section needs no transition.", "");
  for (const seam of doc.seams) {
    lines.push(`### ${seam.from} to ${seam.to}`, "", ...seamMotionChecklist(seam), "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

function rawLayerProblems(projectDir: string): string[] {
  const file = path.join(projectDir, BLUEPRINT_LAYERS_REL);
  if (!existsSync(file)) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return ["The production layer manifest is not valid JSON."];
  }
  if (!isRecord(raw) || !Array.isArray(raw.sections)) return [];
  const problems: string[] = [];
  for (const item of raw.sections) {
    if (!isRecord(item) || typeof item.sectionId !== "string") continue;
    const id = item.sectionId;
    if (isRecord(item.typography) && item.typography.liveHtml !== true) {
      problems.push(`Section ${id} must keep live HTML typography.`);
    }
    if (isRecord(item.shader) && item.shader.enabled === true) {
      const fallback = typeof item.shader.fallback === "string" ? item.shader.fallback.trim() : "";
      if (fallback === "") problems.push(`Section ${id} enables a shader without a fallback.`);
    }
    if (isRecord(item.threeD) && item.threeD.enabled === true) {
      const fallback = typeof item.threeD.fallback === "string" ? item.threeD.fallback.trim() : "";
      if (fallback === "") problems.push(`Section ${id} enables 3D without a fallback.`);
    }
    if (isRecord(item.ambientVideo) && typeof item.ambientVideo.file === "string") {
      const rel = item.ambientVideo.file;
      if (rel.startsWith("reference/scenes/") || rel.startsWith("reference/transitions/")) {
        problems.push(
          `Section ${id} points ${rel} at a blueprint candidate or approved blueprint. Blueprints are visual truth, not page assets.`,
        );
      }
    }
  }
  return problems;
}

function sceneProblems(projectDir: string, section: SceneLayerPlan, blueprints: BlueprintFile): string[] {
  const problems: string[] = [];
  if (section.typography.liveHtml !== true) {
    problems.push(`Section ${section.sectionId} must keep live HTML typography.`);
  }
  if (section.typography.source !== "brief") {
    problems.push(`Section ${section.sectionId} typography must come from the brief.`);
  }
  if (section.ambientVideo.muted !== true) {
    problems.push(`Section ${section.sectionId} ambient video must stay muted.`);
  }
  if (section.shader.enabled && section.shader.fallback.trim() === "") {
    problems.push(`Section ${section.sectionId} enables a shader without a fallback.`);
  }
  if (section.threeD.enabled && section.threeD.fallback.trim() === "") {
    problems.push(`Section ${section.sectionId} enables 3D without a fallback.`);
  }
  if (section.cameraAndScroll.reducedMotionFallback.trim() === "") {
    problems.push(`Section ${section.sectionId} needs a reduced-motion fallback.`);
  }
  problems.push(...mobilePlanProblems(`Section ${section.sectionId}`, section.mobile));
  for (const rel of productionPaths(section)) {
    if (isBlueprintAsset(projectDir, rel, blueprints)) {
      problems.push(
        `Section ${section.sectionId} points ${rel} at a blueprint candidate or approved blueprint. Blueprints are visual truth, not page assets.`,
      );
    }
  }
  return problems;
}

function productionPaths(section: SceneLayerPlan): string[] {
  const paths: string[] = [];
  if (section.ambientVideo.file !== undefined && section.ambientVideo.file.trim() !== "") {
    paths.push(section.ambientVideo.file);
  }
  if (section.ambientVideo.fallbackStill !== undefined && section.ambientVideo.fallbackStill.trim() !== "") {
    paths.push(section.ambientVideo.fallbackStill);
  }
  if (section.threeD.glbFile !== undefined && section.threeD.glbFile.trim() !== "") {
    paths.push(section.threeD.glbFile);
  }
  return paths;
}

function isBlueprintAsset(projectDir: string, rel: string, blueprints: BlueprintFile): boolean {
  const normalized = normalizeRel(rel);
  if (normalized.startsWith("reference/scenes/") || normalized.startsWith("reference/transitions/")) return true;
  const known = new Set<string>();
  const hashes = new Set<string>();
  for (const section of blueprints.sections) {
    for (const candidate of section.candidates) {
      known.add(normalizeRel(candidate.file));
      if (candidate.sha256 !== "") hashes.add(candidate.sha256);
    }
    if (section.approved !== undefined) {
      known.add(normalizeRel(section.approved.file));
      if (section.approved.sha256 !== "") hashes.add(section.approved.sha256);
    }
  }
  for (const seam of blueprints.seams) {
    for (const candidate of seam.candidates) {
      known.add(normalizeRel(candidate.file));
      if (candidate.sha256 !== "") hashes.add(candidate.sha256);
    }
    if (seam.approved !== undefined) {
      known.add(normalizeRel(seam.approved.file));
      if (seam.approved.sha256 !== "") hashes.add(seam.approved.sha256);
    }
  }
  if (known.has(normalized)) return true;
  const abs = absFromRel(projectDir, normalized);
  if (!existsSync(abs)) return false;
  try {
    return hashes.has(sha256File(abs));
  } catch {
    return false;
  }
}

function applyScenePatch(current: SceneLayerPlan, patch: SceneLayerPatch): SceneLayerPlan {
  const typography: TypographyLayer = {
    liveHtml: true,
    source: "brief",
    notes: patch.typography?.notes?.trim() || current.typography.notes || DEFAULT_TYPOGRAPHY_NOTES,
  };
  const glassPanels: GlassPanelsLayer = {
    enabled: patch.glassPanels?.enabled ?? current.glassPanels.enabled,
  };
  const blur = patch.glassPanels?.backdropBlurPx ?? current.glassPanels.backdropBlurPx;
  if (glassPanels.enabled) glassPanels.backdropBlurPx = blur ?? DEFAULT_GLASS_BLUR_PX;
  else if (blur !== undefined) glassPanels.backdropBlurPx = blur;
  const surface = patch.glassPanels?.surfaceNotes ?? current.glassPanels.surfaceNotes;
  if (surface !== undefined && surface.trim() !== "") glassPanels.surfaceNotes = surface.trim();

  const ambientVideo: AmbientVideoLayer = {
    enabled: patch.ambientVideo?.enabled ?? current.ambientVideo.enabled,
    loop: patch.ambientVideo?.loop ?? current.ambientVideo.loop,
    muted: true,
  };
  const ambientFile = patch.ambientVideo?.file ?? current.ambientVideo.file;
  if (ambientFile !== undefined && ambientFile.trim() !== "") ambientVideo.file = normalizeRel(ambientFile);
  const ambientSha = patch.ambientVideo?.sha256 ?? current.ambientVideo.sha256;
  if (ambientSha !== undefined && ambientSha.trim() !== "") ambientVideo.sha256 = ambientSha;
  const fallbackStill = patch.ambientVideo?.fallbackStill ?? current.ambientVideo.fallbackStill;
  if (fallbackStill !== undefined && fallbackStill.trim() !== "") ambientVideo.fallbackStill = normalizeRel(fallbackStill);

  const threeD: ThreeDLayer = {
    enabled: patch.threeD?.enabled ?? current.threeD.enabled,
    fallback: (patch.threeD?.fallback ?? current.threeD.fallback).trim() || DEFAULT_THREE_D_FALLBACK,
  };
  const glbFile = patch.threeD?.glbFile ?? current.threeD.glbFile;
  if (glbFile !== undefined && glbFile.trim() !== "") threeD.glbFile = normalizeRel(glbFile);
  const glbSha = patch.threeD?.sha256 ?? current.threeD.sha256;
  if (glbSha !== undefined && glbSha.trim() !== "") threeD.sha256 = glbSha;
  const triangles = patch.threeD?.triangles ?? current.threeD.triangles;
  if (triangles !== undefined) threeD.triangles = triangles;
  const curves = patch.threeD?.curves ?? current.threeD.curves;
  if (curves !== undefined && curves.trim() !== "") threeD.curves = curves.trim();

  const shader: ShaderLayer = {
    enabled: patch.shader?.enabled ?? current.shader.enabled,
    fallback: (patch.shader?.fallback ?? current.shader.fallback).trim() || DEFAULT_SHADER_FALLBACK,
  };
  const kind = patch.shader?.kind ?? current.shader.kind;
  if (kind === "webgl" || kind === "three-curve" || kind === "css-fallback") shader.kind = kind;
  else if (shader.enabled) shader.kind = "css-fallback";
  const uniformNotes = patch.shader?.uniformNotes ?? current.shader.uniformNotes;
  if (uniformNotes !== undefined && uniformNotes.trim() !== "") shader.uniformNotes = uniformNotes.trim();

  const cameraAndScroll: CameraAndScrollLayer = {
    engine: "gsap-scrolltrigger",
    smoothScroll: "lenis",
    pin: patch.cameraAndScroll?.pin ?? current.cameraAndScroll.pin,
    scrub: patch.cameraAndScroll?.scrub ?? current.cameraAndScroll.scrub,
    reducedMotionFallback:
      (patch.cameraAndScroll?.reducedMotionFallback ?? current.cameraAndScroll.reducedMotionFallback).trim() ||
      DEFAULT_REDUCED_MOTION,
  };

  const mobile = mergeMobile(current.mobile, patch.mobile);

  const next: SceneLayerPlan = {
    sectionId: current.sectionId,
    typography,
    glassPanels,
    ambientVideo,
    threeD,
    shader,
    cameraAndScroll,
    mobile,
  };
  const sceneSpecRel = patch.sceneSpecRel ?? current.sceneSpecRel;
  if (sceneSpecRel !== undefined && sceneSpecRel.trim() !== "") next.sceneSpecRel = sceneSpecRel.trim();
  return next;
}

function mergeMobile(
  current: MobileChoreographyPlan,
  patch: Partial<MobileChoreographyPlan> | undefined,
): MobileChoreographyPlan {
  const next = defaultMobilePlan(patch?.webglOnMobile ?? current.webglOnMobile);
  return next;
}

function emptyLayers(): BlueprintLayersFile {
  return { version: 1, sections: [], seams: [] };
}

function parseLayers(raw: unknown): BlueprintLayersFile {
  if (!isRecord(raw) || raw.version !== 1) return emptyLayers();
  return {
    version: 1,
    sections: Array.isArray(raw.sections) ? raw.sections.map(parseSection).filter((row) => row !== null) : [],
    seams: Array.isArray(raw.seams) ? raw.seams.map(parseSeam).filter((row) => row !== null) : [],
  };
}

function parseSection(value: unknown): SceneLayerPlan | null {
  if (!isRecord(value) || typeof value.sectionId !== "string" || !isSafeSectionId(value.sectionId)) return null;
  const fallback = defaultSceneLayerPlan(value.sectionId);
  return applyScenePatch(fallback, {
    typography: parseTypography(value.typography),
    glassPanels: parseGlass(value.glassPanels),
    ambientVideo: parseAmbient(value.ambientVideo),
    threeD: parseThreeD(value.threeD),
    shader: parseShader(value.shader),
    cameraAndScroll: parseCamera(value.cameraAndScroll),
    mobile: parseMobilePlan(value.mobile),
    ...(typeof value.sceneSpecRel === "string" && value.sceneSpecRel.trim() !== ""
      ? { sceneSpecRel: value.sceneSpecRel.trim() }
      : {}),
  });
}

function parseSeam(value: unknown): SeamMotionPlan | null {
  if (!isRecord(value) || typeof value.from !== "string" || typeof value.to !== "string") return null;
  if (!isSafeSectionId(value.from) || !isSafeSectionId(value.to)) return null;
  const fallback = defaultSeamMotionPlan(value.from, value.to);
  const camera = parseCamera(value.cameraAndScroll);
  return {
    from: value.from,
    to: value.to,
    cameraAndScroll: {
      engine: "gsap-scrolltrigger",
      smoothScroll: "lenis",
      pin: camera.pin ?? fallback.cameraAndScroll.pin,
      scrub: camera.scrub ?? fallback.cameraAndScroll.scrub,
      reducedMotionFallback: camera.reducedMotionFallback?.trim() || fallback.cameraAndScroll.reducedMotionFallback,
    },
    handover: typeof value.handover === "string" && value.handover.trim() !== "" ? value.handover.trim() : fallback.handover,
    mobile: parseMobilePlan(value.mobile),
  };
}

function parseTypography(value: unknown): Partial<TypographyLayer> {
  if (!isRecord(value)) return {};
  const next: Partial<TypographyLayer> = { liveHtml: true, source: "brief" };
  if (typeof value.notes === "string") next.notes = value.notes;
  return next;
}

function parseGlass(value: unknown): Partial<GlassPanelsLayer> {
  if (!isRecord(value)) return {};
  const next: Partial<GlassPanelsLayer> = { enabled: value.enabled === true };
  if (typeof value.backdropBlurPx === "number" && Number.isFinite(value.backdropBlurPx)) {
    next.backdropBlurPx = value.backdropBlurPx;
  }
  if (typeof value.surfaceNotes === "string") next.surfaceNotes = value.surfaceNotes;
  return next;
}

function parseAmbient(value: unknown): Partial<AmbientVideoLayer> {
  if (!isRecord(value)) return {};
  const next: Partial<AmbientVideoLayer> = {
    enabled: value.enabled === true,
    loop: value.loop !== false,
    muted: true,
  };
  if (typeof value.file === "string") next.file = value.file;
  if (typeof value.sha256 === "string") next.sha256 = value.sha256;
  if (typeof value.fallbackStill === "string") next.fallbackStill = value.fallbackStill;
  return next;
}

function parseThreeD(value: unknown): Partial<ThreeDLayer> {
  if (!isRecord(value)) return {};
  const next: Partial<ThreeDLayer> = { enabled: value.enabled === true };
  if (typeof value.glbFile === "string") next.glbFile = value.glbFile;
  if (typeof value.sha256 === "string") next.sha256 = value.sha256;
  if (typeof value.triangles === "number" && Number.isFinite(value.triangles)) next.triangles = value.triangles;
  if (typeof value.curves === "string") next.curves = value.curves;
  if (typeof value.fallback === "string") next.fallback = value.fallback;
  return next;
}

function parseShader(value: unknown): Partial<ShaderLayer> {
  if (!isRecord(value)) return {};
  const next: Partial<ShaderLayer> = { enabled: value.enabled === true };
  if (value.kind === "webgl" || value.kind === "three-curve" || value.kind === "css-fallback") next.kind = value.kind;
  if (typeof value.uniformNotes === "string") next.uniformNotes = value.uniformNotes;
  if (typeof value.fallback === "string") next.fallback = value.fallback;
  return next;
}

function parseCamera(value: unknown): Partial<CameraAndScrollLayer> {
  if (!isRecord(value)) return {};
  const next: Partial<CameraAndScrollLayer> = {
    engine: "gsap-scrolltrigger",
    smoothScroll: "lenis",
  };
  if (typeof value.pin === "boolean") next.pin = value.pin;
  if (typeof value.scrub === "boolean") next.scrub = value.scrub;
  if (typeof value.reducedMotionFallback === "string") next.reducedMotionFallback = value.reducedMotionFallback;
  return next;
}

function normalizeRel(rel: string): string {
  return rel.trim().replaceAll("\\", "/").replace(/^\.\//, "");
}

function absFromRel(projectDir: string, rel: string): string {
  return path.join(projectDir, ...normalizeRel(rel).split("/"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
