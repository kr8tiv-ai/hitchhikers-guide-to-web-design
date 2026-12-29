/**
 * Spec 036b Part 1. Scene specs tied to approved references.
 * The layer plan owns assets and budgets. The scene spec owns direction.
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sha256File } from "./reference-shots.ts";
import { readBlueprints, sceneApprovalHolds } from "./scene-blueprints.ts";
import { readSectionLineup } from "./section-lineup.ts";
import {
  BLUEPRINT_LAYERS_REL,
  DEFAULT_REDUCED_MOTION,
  DEFAULT_THREE_D_FALLBACK,
  ensureBlueprintLayers,
  readBlueprintLayers,
  writeBlueprintLayers,
} from "./blueprint-layers.ts";

export const SCENE_SPEC_DIR = "spec/scenes";
export const SCENE_EVIDENCE_DIR = ".hitchhiker/qa/scenes";

export interface SceneSubject {
  id: string;
  description: string;
}

export interface SceneDriver {
  kind: "scroll" | "pointer" | "time";
  changes: string;
}

export interface CameraCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SceneContact {
  id: string;
  progress: number;
  note: string;
}

export interface SceneLight {
  named: string;
  azimuth: number;
  elevation: number;
  intensity: string;
}

export interface ScenePose {
  pose: string;
  position: string;
  visible: boolean;
}

export interface SceneTransition {
  from: string;
  to: string;
  start: number;
  end: number;
  kind: string;
}

export interface SceneFallback {
  webgl: string;
  model: string;
  video: string;
  reducedMotion: string;
}

export interface SceneMediaRef {
  path: string;
  sha256: string;
}

export interface SceneSpec {
  sectionId: string;
  route: string;
  subject: SceneSubject[];
  drivers: SceneDriver[];
  cameraCrop: {
    desktop: CameraCrop;
    tablet: CameraCrop;
    phone: CameraCrop;
    "phone-landscape": CameraCrop;
  };
  contactPoints: SceneContact[];
  lightDirection: SceneLight;
  entryPose: ScenePose;
  exitPose: ScenePose;
  transitions: SceneTransition[];
  fallback: SceneFallback;
  reference: SceneMediaRef;
  render: SceneMediaRef;
}

export interface EnsureSceneSpecOptions {
  revision?: string;
  renders?: Record<string, string>;
}

const DEFAULT_CROP: CameraCrop = { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };

function posix(rel: string): string {
  return rel.replaceAll("\\", "/");
}

function routeSlug(route: string): string {
  const trimmed = route.replace(/^\/+|\/+$/g, "");
  return trimmed === "" ? "home" : trimmed.replaceAll("/", "-");
}

function specJsonRel(route: string, sectionId: string): string {
  return `${SCENE_SPEC_DIR}/${routeSlug(route)}/${sectionId}.scene.json`;
}

function specMdRel(route: string, sectionId: string): string {
  return `${SCENE_SPEC_DIR}/${routeSlug(route)}/${sectionId}.scene.md`;
}

function hashIfPresent(projectDir: string, rel: string): string {
  if (rel === "") return "";
  const abs = path.join(projectDir, rel);
  return existsSync(abs) ? sha256File(abs) : "";
}

function findApprovedComp(projectDir: string, route: string): string {
  const slug = routeSlug(route);
  const candidates = [
    `reference/comps/${slug}/desktop.png`,
    `reference/comps/${slug}/approved.png`,
    "reference/comps/home/desktop.png",
  ];
  for (const rel of candidates) {
    if (existsSync(path.join(projectDir, rel))) return rel;
  }
  const dir = path.join(projectDir, "reference", "comps", slug);
  if (!existsSync(dir)) return "";
  const names = readdirSync(dir).filter((name) => /\.(png|jpe?g|webp)$/i.test(name));
  const first = names[0];
  return first === undefined ? "" : posix(path.join("reference", "comps", slug, first));
}

function defaultDrivers(scroll: boolean): SceneDriver[] {
  if (scroll) return [{ kind: "scroll", changes: "Camera and subject pose follow scroll progress." }];
  return [{ kind: "time", changes: "The section holds a still pose unless the visitor moves." }];
}

function renderMarkdown(spec: SceneSpec): string {
  const lines = [
    `# Scene spec ${spec.sectionId}`,
    "",
    `Route: ${spec.route}`,
    "",
    "## Subject",
    "",
    ...spec.subject.map((item) => `- ${item.id}: ${item.description}`),
    "",
    "## Drivers",
    "",
    ...spec.drivers.map((item) => `- ${item.kind}: ${item.changes}`),
    "",
    "## Camera crop",
    "",
    `- desktop: ${JSON.stringify(spec.cameraCrop.desktop)}`,
    `- tablet: ${JSON.stringify(spec.cameraCrop.tablet)}`,
    `- phone: ${JSON.stringify(spec.cameraCrop.phone)}`,
    `- phone-landscape: ${JSON.stringify(spec.cameraCrop["phone-landscape"])}`,
    "",
    "## Light",
    "",
    `${spec.lightDirection.named}, azimuth ${spec.lightDirection.azimuth}, elevation ${spec.lightDirection.elevation}, ${spec.lightDirection.intensity}`,
    "",
    "## Fallback",
    "",
    `- WebGL: ${spec.fallback.webgl}`,
    `- Model: ${spec.fallback.model}`,
    `- Video: ${spec.fallback.video}`,
    `- Reduced motion: ${spec.fallback.reducedMotion}`,
    "",
    "## Reference",
    "",
    `${spec.reference.path} sha256:${spec.reference.sha256}`,
    "",
    "## Render",
    "",
    spec.render.path === "" ? "No render evidence yet." : `${spec.render.path} sha256:${spec.render.sha256}`,
    "",
  ];
  return `${lines.join("\n")}\n`;
}

function copyEvidence(
  projectDir: string,
  revision: string,
  spec: SceneSpec,
): void {
  const folder = path.join(projectDir, SCENE_EVIDENCE_DIR, revision, spec.sectionId);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${spec.sectionId}.scene.json`), `${JSON.stringify(spec, null, 2)}\n`, "utf8");
  if (spec.reference.path !== "" && existsSync(path.join(projectDir, spec.reference.path))) {
    const ext = path.extname(spec.reference.path) || ".png";
    copyFileSync(path.join(projectDir, spec.reference.path), path.join(folder, `approved${ext}`));
  }
  if (spec.render.path !== "" && existsSync(path.join(projectDir, spec.render.path))) {
    const ext = path.extname(spec.render.path) || ".png";
    copyFileSync(path.join(projectDir, spec.render.path), path.join(folder, `render${ext}`));
  }
}

function buildSpec(
  projectDir: string,
  route: string,
  sectionId: string,
  title: string,
  purpose: string,
  referencePath: string,
  renderPath: string,
  transitions: SceneTransition[],
  scroll: boolean,
): SceneSpec {
  return {
    sectionId,
    route,
    subject: [{ id: sectionId, description: `${title}. ${purpose}`.trim() }],
    drivers: defaultDrivers(scroll),
    cameraCrop: {
      desktop: DEFAULT_CROP,
      tablet: DEFAULT_CROP,
      phone: { x: 0.04, y: 0.08, w: 0.92, h: 0.84 },
      "phone-landscape": { x: 0.08, y: 0.06, w: 0.84, h: 0.88 },
    },
    contactPoints: [],
    lightDirection: { named: "upper-left", azimuth: 315, elevation: 45, intensity: "medium" },
    entryPose: { pose: "enter", position: "start", visible: true },
    exitPose: { pose: "exit", position: "end", visible: true },
    transitions,
    fallback: {
      webgl: DEFAULT_THREE_D_FALLBACK,
      model: DEFAULT_THREE_D_FALLBACK,
      video: "Keep the poster still and live HTML when the video cannot play.",
      reducedMotion: DEFAULT_REDUCED_MOTION,
    },
    reference: { path: referencePath, sha256: hashIfPresent(projectDir, referencePath) },
    render: { path: renderPath, sha256: hashIfPresent(projectDir, renderPath) },
  };
}

/** Keep authored direction when the approved reference is unchanged. */
function keepOrBuild(
  projectDir: string,
  route: string,
  sectionId: string,
  title: string,
  purpose: string,
  referencePath: string,
  renderPath: string,
  transitions: SceneTransition[],
  scroll: boolean,
): SceneSpec {
  const existing = readSceneSpec(projectDir, route, sectionId);
  const hash = hashIfPresent(projectDir, referencePath);
  if (
    existing !== null &&
    existing.reference.path === referencePath &&
    (hash === "" || existing.reference.sha256 === hash)
  ) {
    const next: SceneSpec = { ...existing, reference: { path: referencePath, sha256: hash } };
    if (renderPath !== "") next.render = { path: renderPath, sha256: hashIfPresent(projectDir, renderPath) };
    return next;
  }
  return buildSpec(projectDir, route, sectionId, title, purpose, referencePath, renderPath, transitions, scroll);
}

function writeSpec(projectDir: string, spec: SceneSpec, revision: string): string {
  const jsonRel = specJsonRel(spec.route, spec.sectionId);
  const mdRel = specMdRel(spec.route, spec.sectionId);
  mkdirSync(path.dirname(path.join(projectDir, jsonRel)), { recursive: true });
  writeFileSync(path.join(projectDir, jsonRel), `${JSON.stringify(spec, null, 2)}\n`, "utf8");
  writeFileSync(path.join(projectDir, mdRel), renderMarkdown(spec), "utf8");
  copyEvidence(projectDir, revision, spec);
  stampSceneSpecRel(projectDir, spec.sectionId, jsonRel);
  return jsonRel;
}

function stampSceneSpecRel(projectDir: string, sectionId: string, jsonRel: string): void {
  try {
    ensureBlueprintLayers(projectDir);
  } catch {
    return;
  }
  if (!existsSync(path.join(projectDir, BLUEPRINT_LAYERS_REL))) return;
  const doc = readBlueprintLayers(projectDir);
  const section = doc.sections.find((item) => item.sectionId === sectionId);
  if (section === undefined || section.sceneSpecRel === jsonRel) return;
  section.sceneSpecRel = jsonRel;
  writeBlueprintLayers(projectDir, doc);
}

export function sceneSpecPromptLines(projectDir: string, sectionId: string, route = "/"): string[] {
  const spec = readSceneSpec(projectDir, routeSlug(route), sectionId) ?? readSceneSpec(projectDir, "home", sectionId);
  const rel = specJsonRel(route, sectionId);
  const lines = [
    "Read the scene spec before you write code.",
    `Scene spec: ${rel}`,
    "Background plates, ambient videos, and transition clips are generated separately from interface mockups.",
    "No interface, no text, no letters, no logos, no cards, no navigation, no duplicate of the foreground subject.",
    "Foreground subjects, type, and UI stay live layers on top. Words stay live HTML.",
    "When the signed-in Grok CLI cannot pin a last frame, import a hand-made transition clip for that seam.",
  ];
  if (spec !== null) {
    lines.push(`Subject: ${spec.subject.map((item) => item.description).join("; ")}`);
    lines.push(`Drivers: ${spec.drivers.map((item) => item.kind).join(", ")}`);
    lines.push(`Fallback: ${spec.fallback.webgl}`);
  }
  return lines;
}

export function ensureSceneSpecs(projectDir: string, options: EnsureSceneSpecOptions = {}): string[] {
  const revision = options.revision?.trim() || "current";
  const written: string[] = [];
  const blueprints = readBlueprints(projectDir);
  const approved = blueprints.sections.filter((section) => sceneApprovalHolds(projectDir, section) && section.approved !== undefined);
  if (approved.length > 0) {
    try {
      ensureBlueprintLayers(projectDir);
    } catch {
      // Layer plans are optional when a project has not exported yet.
    }
    for (const section of approved) {
      const incoming = blueprints.seams.find((seam) => seam.to === section.id);
      const outgoing = blueprints.seams.find((seam) => seam.from === section.id);
      const transitions: SceneTransition[] = [];
      if (incoming !== undefined) {
        transitions.push({ from: incoming.from, to: incoming.to, start: 0, end: 0.2, kind: "handover" });
      }
      if (outgoing !== undefined) {
        transitions.push({ from: outgoing.from, to: outgoing.to, start: 0.8, end: 1, kind: "camera move" });
      }
      const renderPath = options.renders?.[section.id] ?? "";
      const spec = keepOrBuild(
        projectDir,
        "/",
        section.id,
        section.title,
        section.purpose,
        section.approved?.file ?? "",
        renderPath,
        transitions,
        true,
      );
      written.push(writeSpec(projectDir, spec, revision));
    }
    return written;
  }
  const lineup = readSectionLineup(projectDir);
  const referencePath = findApprovedComp(projectDir, "/");
  for (const section of lineup) {
    const spec = keepOrBuild(
      projectDir,
      "/",
      section.id,
      section.title,
      section.purpose,
      referencePath,
      options.renders?.[section.id] ?? "",
      [],
      false,
    );
    written.push(writeSpec(projectDir, spec, revision));
  }
  return written;
}

export function readSceneSpec(projectDir: string, route: string, sectionId: string): SceneSpec | null {
  const file = path.join(projectDir, specJsonRel(route, sectionId));
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as SceneSpec;
  } catch {
    return null;
  }
}

export function sceneSpecHolds(projectDir: string, route: string, sectionId: string): boolean {
  const spec = readSceneSpec(projectDir, route, sectionId);
  if (spec === null) return false;
  if (spec.reference.path === "") return spec.subject.length > 0;
  const abs = path.join(projectDir, spec.reference.path);
  if (!existsSync(abs)) return false;
  return spec.reference.sha256 === sha256File(abs);
}

export function verifySceneSpecs(projectDir: string): { ok: boolean; reason: string } {
  const blueprints = readBlueprints(projectDir);
  const approved = blueprints.sections.filter((section) => sceneApprovalHolds(projectDir, section) && section.approved !== undefined);
  const targets =
    approved.length > 0
      ? approved.map((section) => ({ id: section.id, file: section.approved?.file ?? "", sha256: section.approved?.sha256 ?? "" }))
      : readSectionLineup(projectDir).map((section) => ({ id: section.id, file: "", sha256: "" }));
  for (const target of targets) {
    const spec = readSceneSpec(projectDir, "home", target.id);
    if (spec === null) return { ok: false, reason: `Scene spec for ${target.id} is missing.` };
    if (target.file !== "") {
      const abs = path.join(projectDir, target.file);
      if (!existsSync(abs)) return { ok: false, reason: `Approved reference for ${target.id} is missing.` };
      const current = sha256File(abs);
      if (spec.reference.sha256 !== current || spec.reference.path !== target.file) {
        return { ok: false, reason: `Scene spec reference hash for ${target.id} does not match the current approval.` };
      }
    }
  }
  return { ok: true, reason: "" };
}
