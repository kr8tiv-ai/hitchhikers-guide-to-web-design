/**
 * Scene and transition blueprint state.
 * Candidates are never approved automatically. Progress is written after
 * every step so a project resumes where it stopped.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { invalidateBlueprintCache, paidApiOptedIn } from "./blueprint-cache.ts";
import { designLockMatches } from "./design-lock.ts";
import { listOwnerReferences, rankedOwnerReferenceFiles } from "./owner-references.ts";
import { REFERENCE_IMAGE_EXTENSIONS, sha256File, sniffImageExtension } from "./reference-shots.ts";
import {
  SECTION_LINEUP_REL,
  ensureSectionLineup,
  isSafeSectionId,
  readSectionLineup,
  type LineupSection,
} from "./section-lineup.ts";
import {
  DEFAULT_TRANSITION_MOTION,
  isTransitionMotionMode,
  isTransitionPresetId,
  parseSeamMotionOverride,
  parseTransitionMotion,
  presetById,
  type SeamMotionOverride,
  type TransitionMotionStyle,
} from "./blueprint-motion.ts";
import { persistVisualIdentity, readVisualIdentity, visualIdentityHolds } from "./visual-identity.ts";
import { approvedRevisionDigest, readSiteBuildView } from "./build-revision.ts";
import { siteOutputReady } from "./site-output.ts";

export const BLUEPRINTS_REL = ".hitchhiker/blueprints.json";
export const SCENE_OPTIONS_DEFAULT = 4;
export const SCENE_OPTIONS_MAX = 5;
export const TRANSITION_OPTIONS = 3;
export const QUICK_SCENE_OPTIONS = 1;
export const QUICK_TRANSITION_OPTIONS = 1;
export const STUDIO_SCENE_OPTIONS = 4;
export const CINEMATIC_SCENE_OPTIONS = 5;
export const CINEMATIC_TRANSITION_OPTIONS = 3;
export const TRANSITION_SECONDS = 6;
export const MAX_IMAGINE_SOURCES = 5;

export type TransitionResolution = "480p" | "720p";
export type SeamLockKind = "video" | "handover";
export type BlueprintMode = "quick" | "studio" | "cinematic";

export interface BlueprintModeCounts {
  hero: number;
  scene: number;
  clips: number;
  resolution: TransitionResolution;
}

export interface BlueprintPreflight {
  mode: BlueprintMode;
  heroCandidates: number;
  dependentSceneCandidates: number;
  transitionClips: number;
  total: number;
  skippedApprovedScenes: number;
  skippedApprovedSeams: number;
  resolution: TransitionResolution;
}

export type BlueprintProvenance = "generated" | "imported";

export interface BlueprintCandidate {
  file: string;
  sha256: string;
  prompt: string;
  parentFile?: string;
  editNote?: string;
  provenance?: BlueprintProvenance;
}

export interface SceneApproval {
  file: string;
  sha256: string;
  from: string;
  approvedAt: string;
}

export interface SeamApproval {
  kind: SeamLockKind;
  file: string;
  sha256: string;
  from: string;
  approvedAt: string;
}

export interface SceneSectionState {
  id: string;
  title: string;
  purpose: string;
  candidates: BlueprintCandidate[];
  notes: string[];
  approved?: SceneApproval;
  history: SceneApproval[];
  stale: boolean;
  candidatesStale: boolean;
}

export interface SeamState {
  from: string;
  to: string;
  prompt: string;
  candidates: BlueprintCandidate[];
  notes: string[];
  approved?: SeamApproval;
  history: SeamApproval[];
  stale: boolean;
  candidatesStale: boolean;
  motion?: SeamMotionOverride;
}

export interface ReflexWaiverRecord {
  rule: string;
  sectionId: string;
  reason: string;
}

export interface BlueprintFile {
  version: 1;
  sceneOptions: number;
  transitionResolution: TransitionResolution;
  /** True when the saved mode is Studio or Cinematic. Quick stays false. */
  explore: boolean;
  mode: BlueprintMode;
  transitionMotion: TransitionMotionStyle;
  sections: SceneSectionState[];
  seams: SeamState[];
  /** Page-specific written reasons that waive a Reflex anti-slop tell. */
  reflexWaivers?: ReflexWaiverRecord[];
}

export type BlueprintStage = "describe" | "imagine" | "approve" | "build" | "preview";

export type BlueprintDrawTarget =
  | { kind: "scene"; sectionId: string }
  | { kind: "transition"; from: string; to: string };

export type BlueprintTypedAction =
  | {
      kind: "scene";
      sectionId: string;
      mode: BlueprintMode;
      variants: number;
      resolution: TransitionResolution;
    }
  | {
      kind: "transition";
      from: string;
      to: string;
      mode: BlueprintMode;
      variants: number;
      resolution: TransitionResolution;
    }
  | {
      kind: "batch";
      targets: BlueprintDrawTarget[];
      mode: BlueprintMode;
      variants: number;
      resolution: TransitionResolution;
    };

export interface BlueprintNextAction {
  stage: BlueprintStage;
  label: string;
  detail: string;
  revision: string;
  action?: BlueprintTypedAction;
}

export class BlueprintError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlueprintError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function sceneCandidateRel(sectionId: string, index: number, ext = ".png"): string {
  const safe = normalizeImageExt(ext);
  return `reference/scenes/${sectionId}/option-${index}${safe}`;
}

export { sniffImageExtension };

export function findSceneCandidateRel(projectDir: string, sectionId: string, index: number): string | null {
  const recorded = readBlueprints(projectDir)
    .sections.find((section) => section.id === sectionId)
    ?.candidates.find((item) => optionIndex(item.file) === index);
  if (recorded !== undefined && existsSync(absFromRel(projectDir, recorded.file))) return recorded.file;
  let newest: { rel: string; mtime: number } | null = null;
  for (const ext of [".png", ".jpg", ".jpeg", ".webp"]) {
    const rel = sceneCandidateRel(sectionId, index, ext);
    const abs = absFromRel(projectDir, rel);
    if (!existsSync(abs)) continue;
    const mtime = statSync(abs).mtimeMs;
    if (newest === null || mtime >= newest.mtime) newest = { rel, mtime };
  }
  return newest?.rel ?? null;
}

export function clearOtherSceneOptionFormats(projectDir: string, sectionId: string, index: number, keepRel: string): void {
  for (const ext of [".png", ".jpg", ".jpeg", ".webp"]) {
    const rel = sceneCandidateRel(sectionId, index, ext);
    if (rel === keepRel) continue;
    const abs = absFromRel(projectDir, rel);
    if (existsSync(abs)) unlinkSync(abs);
  }
}

export function sceneUploadRel(sectionId: string, index: number, ext: string): string {
  const safe = ext === ".jpeg" ? ".jpg" : ext;
  return `reference/scenes/${sectionId}/upload-${index}${safe}`;
}

export function transitionUploadRel(from: string, to: string, index: number): string {
  return `reference/transitions/${from}-${to}/upload-${index}.mp4`;
}

export function sniffMp4(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false;
  return bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
}

export function sceneApprovedRel(sectionId: string, ext = ".png"): string {
  const safe = ext.toLowerCase() === ".jpeg" ? ".jpg" : ext.toLowerCase();
  return `reference/scenes/${sectionId}/approved${safe}`;
}

export function transitionCandidateRel(from: string, to: string, index: number): string {
  return `reference/transitions/${from}-${to}/option-${index}.mp4`;
}

export function transitionApprovedRel(from: string, to: string): string {
  return `reference/transitions/${from}-${to}/approved.mp4`;
}

export function readBlueprints(projectDir: string): BlueprintFile {
  const file = path.join(projectDir, BLUEPRINTS_REL);
  if (!existsSync(file)) return emptyBlueprints();
  try {
    return parseBlueprints(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return emptyBlueprints();
  }
}

export function writeBlueprints(projectDir: string, doc: BlueprintFile): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, BLUEPRINTS_REL), `${JSON.stringify(doc, null, 2)}\n`, "utf8");
}

export function syncBlueprintLineup(projectDir: string): BlueprintFile {
  const lineup = ensureSectionLineup(projectDir);
  const doc = readBlueprints(projectDir);
  const prior = new Map(doc.sections.map((section) => [section.id, section]));
  doc.sections = lineup.map((section) => {
    const stored = prior.get(section.id);
    if (stored === undefined) {
      return {
        id: section.id,
        title: section.title,
        purpose: section.purpose,
        candidates: [],
        notes: [],
        history: [],
        stale: false,
        candidatesStale: false,
      };
    }
    return {
      ...stored,
      title: section.title,
      purpose: section.purpose,
      history: stored.history ?? [],
      stale: stored.stale === true,
      candidatesStale: stored.candidatesStale === true,
    };
  });
  doc.seams = seamsFor(lineup, doc.seams);
  writeBlueprints(projectDir, doc);
  ensureVisualIdentity(projectDir, doc);
  return doc;
}

export function setSceneOptions(projectDir: string, count: number): BlueprintFile {
  if (!Number.isInteger(count) || count < SCENE_OPTIONS_DEFAULT || count > SCENE_OPTIONS_MAX) {
    throw new BlueprintError("Scene options must be 4 or 5.");
  }
  const doc = syncBlueprintLineup(projectDir);
  doc.sceneOptions = count;
  writeBlueprints(projectDir, doc);
  return doc;
}

export function isBlueprintMode(value: string): value is BlueprintMode {
  return value === "quick" || value === "studio" || value === "cinematic";
}

export function countsForMode(mode: BlueprintMode, sceneOptions = SCENE_OPTIONS_DEFAULT): BlueprintModeCounts {
  if (mode === "cinematic") {
    return {
      hero: CINEMATIC_SCENE_OPTIONS,
      scene: CINEMATIC_SCENE_OPTIONS,
      clips: CINEMATIC_TRANSITION_OPTIONS,
      resolution: "720p",
    };
  }
  if (mode === "studio") {
    return {
      hero: sceneOptions,
      scene: sceneOptions,
      clips: TRANSITION_OPTIONS,
      resolution: "480p",
    };
  }
  return {
    hero: sceneOptions,
    scene: QUICK_SCENE_OPTIONS,
    clips: QUICK_TRANSITION_OPTIONS,
    resolution: "480p",
  };
}

export function expandMode(mode: BlueprintMode): BlueprintMode {
  return mode === "quick" ? "studio" : "cinematic";
}

export function setBlueprintMode(projectDir: string, mode: BlueprintMode): BlueprintFile {
  if (!isBlueprintMode(mode)) throw new BlueprintError("Choose Quick, Studio, or Cinematic.");
  const doc = syncBlueprintLineup(projectDir);
  const previous = doc.mode;
  doc.mode = mode;
  doc.explore = mode !== "quick";
  doc.transitionResolution = countsForMode(mode, doc.sceneOptions).resolution;
  if (mode === "cinematic") doc.sceneOptions = CINEMATIC_SCENE_OPTIONS;
  else if (previous === "cinematic" || doc.sceneOptions < SCENE_OPTIONS_DEFAULT || doc.sceneOptions > SCENE_OPTIONS_MAX) {
    doc.sceneOptions = SCENE_OPTIONS_DEFAULT;
  }
  writeBlueprints(projectDir, doc);
  invalidateBlueprintCache(projectDir, {
    scenes: doc.sections.map((section) => section.id),
    seams: doc.seams.map((seam) => `${seam.from}-${seam.to}`),
    motion: true,
    exported: true,
  });
  return doc;
}

export function setBlueprintExplore(projectDir: string, explore: boolean): BlueprintFile {
  return setBlueprintMode(projectDir, explore ? "studio" : "quick");
}

export function sceneDrawCount(projectDir: string, sectionId: string, explore = false): number {
  const doc = syncBlueprintLineup(projectDir);
  const mode = explore ? expandMode(doc.mode) : doc.mode;
  const counts = countsForMode(mode, doc.sceneOptions);
  const hero = doc.sections[0];
  if (hero !== undefined && sectionId === hero.id) return counts.hero;
  return counts.scene;
}

export function transitionDrawCount(projectDir: string, explore = false): number {
  const doc = readBlueprints(projectDir);
  const mode = explore ? expandMode(doc.mode) : doc.mode;
  return countsForMode(mode, doc.sceneOptions).clips;
}

export function plannedBlueprintOutputs(
  projectDir: string,
  explore = false,
): { scenes: number; transitions: number; total: number } {
  const plan = preflightBlueprintPlan(projectDir, explore);
  return {
    scenes: plan.heroCandidates + plan.dependentSceneCandidates,
    transitions: plan.transitionClips,
    total: plan.total,
  };
}

export function preflightBlueprintPlan(projectDir: string, explore = false): BlueprintPreflight {
  const doc = syncBlueprintLineup(projectDir);
  const mode = explore ? expandMode(doc.mode) : doc.mode;
  const counts = countsForMode(mode, doc.sceneOptions);
  const hero = doc.sections[0];
  let heroCandidates = 0;
  let dependentSceneCandidates = 0;
  let skippedApprovedScenes = 0;
  if (hero !== undefined) {
    if (sceneApprovalHolds(projectDir, hero)) skippedApprovedScenes += 1;
    else heroCandidates = counts.hero;
    for (let index = 1; index < doc.sections.length; index += 1) {
      const section = doc.sections[index];
      if (section === undefined) continue;
      if (sceneApprovalHolds(projectDir, section)) {
        skippedApprovedScenes += 1;
        continue;
      }
      dependentSceneCandidates += counts.scene;
    }
  }
  let transitionClips = 0;
  let skippedApprovedSeams = 0;
  for (const seam of doc.seams) {
    if (seamApprovalHolds(projectDir, seam)) {
      skippedApprovedSeams += 1;
      continue;
    }
    transitionClips += counts.clips;
  }
  return {
    mode,
    heroCandidates,
    dependentSceneCandidates,
    transitionClips,
    total: heroCandidates + dependentSceneCandidates + transitionClips,
    skippedApprovedScenes,
    skippedApprovedSeams,
    resolution: counts.resolution,
  };
}

export function setTransitionResolution(projectDir: string, resolution: TransitionResolution): BlueprintFile {
  if (resolution !== "480p" && resolution !== "720p") {
    throw new BlueprintError("Transition resolution must be 480p or 720p.");
  }
  const doc = syncBlueprintLineup(projectDir);
  doc.transitionResolution = resolution;
  writeBlueprints(projectDir, doc);
  return doc;
}

export function setSeamPrompt(projectDir: string, from: string, to: string, prompt: string): BlueprintFile {
  const words = prompt.trim();
  if (words === "") throw new BlueprintError("Write the motion for this seam.");
  const doc = syncBlueprintLineup(projectDir);
  const seam = requireSeam(doc, from, to);
  seam.prompt = words;
  seam.notes = [...seam.notes, words];
  writeBlueprints(projectDir, doc);
  invalidateBlueprintCache(projectDir, {
    seams: [`${from}-${to}`],
    exported: true,
  });
  return doc;
}

export function setTransitionMotionStyle(
  projectDir: string,
  input: {
    mode: string;
    preset?: string;
    custom?: string;
  },
): BlueprintFile {
  if (!isTransitionMotionMode(input.mode)) {
    throw new BlueprintError("Choose Keep consistent animations, or Use different animations per seam.");
  }
  const doc = syncBlueprintLineup(projectDir);
  const preset =
    input.preset !== undefined && isTransitionPresetId(input.preset) ? input.preset : doc.transitionMotion.preset;
  const custom = input.custom?.trim() ?? doc.transitionMotion.custom;
  const named = presetById(preset);
  doc.transitionMotion = {
    mode: input.mode,
    preset: custom !== "" && (input.preset === undefined || input.preset === "custom") ? "custom" : preset,
    custom,
    easing: named?.easing ?? doc.transitionMotion.easing,
    motionDirection: named?.motionDirection ?? doc.transitionMotion.motionDirection,
  };
  if (doc.transitionMotion.mode === "consistent" && doc.transitionMotion.preset !== "custom") {
    const locked = doc.seams.find((seam) => seam.approved !== undefined);
    if (locked !== undefined && locked.prompt.trim() !== "" && custom === "") {
      doc.transitionMotion.custom = "";
    }
  }
  writeBlueprints(projectDir, doc);
  invalidateBlueprintCache(projectDir, {
    seams: doc.seams.map((seam) => `${seam.from}-${seam.to}`),
    exported: true,
  });
  return doc;
}

export function setSeamMotionOverride(
  projectDir: string,
  from: string,
  to: string,
  input: { preset?: string; custom?: string },
): BlueprintFile {
  const doc = syncBlueprintLineup(projectDir);
  const seam = requireSeam(doc, from, to);
  const override: SeamMotionOverride = {};
  if (input.preset !== undefined && isTransitionPresetId(input.preset)) override.preset = input.preset;
  if (input.custom !== undefined && input.custom.trim() !== "") override.custom = input.custom.trim();
  if (override.custom !== undefined) seam.prompt = override.custom;
  if (override.preset !== undefined || override.custom !== undefined) seam.motion = override;
  writeBlueprints(projectDir, doc);
  invalidateBlueprintCache(projectDir, { seams: [`${from}-${to}`], exported: true });
  return doc;
}

export function blueprintNextAction(projectDir: string): BlueprintNextAction {
  const revision = approvedRevisionDigest(projectDir);
  const lineup = readSectionLineup(projectDir);
  if (lineup.length === 0) {
    return {
      stage: "describe",
      label: "Describe the sections",
      detail: "Write the ordered section lineup before Imagine draws.",
      revision,
    };
  }
  const doc = syncBlueprintLineup(projectDir);
  const hero = doc.sections[0];
  if (hero !== undefined && !sceneApprovalHolds(projectDir, hero) && hero.candidates.length === 0) {
    const action: BlueprintTypedAction = {
      kind: "scene",
      sectionId: hero.id,
      mode: doc.mode,
      variants: sceneDrawCount(projectDir, hero.id),
      resolution: doc.transitionResolution,
    };
    return {
      stage: "imagine",
      label: "Draw hero options",
      detail: "Imagine draws the hero first. Later sections wait until that picture is locked.",
      revision,
      action,
    };
  }
  const waitingScene = doc.sections.find((section) => !sceneApprovalHolds(projectDir, section));
  if (waitingScene !== undefined) {
    if (waitingScene.candidates.length === 0 || waitingScene.candidatesStale) {
      const variants = sceneDrawCount(projectDir, waitingScene.id);
      const verb = waitingScene.stale || waitingScene.candidatesStale ? "Redraw" : "Draw";
      const noun = variants === 1 ? "option" : "options";
      const action: BlueprintTypedAction = {
        kind: "scene",
        sectionId: waitingScene.id,
        mode: doc.mode,
        variants,
        resolution: doc.transitionResolution,
      };
      return {
        stage: "imagine",
        label: `${verb} ${waitingScene.title}, ${variants} ${noun}`,
        detail: waitingScene.stale
          ? "The hero changed. Rebuild this dependent section so the visual identity stays in sync."
          : "Draw the remaining scene options, then pick one.",
        revision,
        action,
      };
    }
    return {
      stage: "approve",
      label: `Approve ${waitingScene.title}`,
      detail: "Pick one scene. Nothing is approved until you say so.",
      revision,
    };
  }
  const waitingSeam = doc.seams.find((seam) => !seamApprovalHolds(projectDir, seam));
  if (waitingSeam !== undefined) {
    if (waitingSeam.candidates.length === 0 || waitingSeam.candidatesStale) {
      const variants = transitionDrawCount(projectDir);
      const noun = variants === 1 ? "clip" : "clips";
      const action: BlueprintTypedAction = {
        kind: "transition",
        from: waitingSeam.from,
        to: waitingSeam.to,
        mode: doc.mode,
        variants,
        resolution: doc.transitionResolution,
      };
      return {
        stage: "imagine",
        label: `Draw ${waitingSeam.from} -> ${waitingSeam.to}, ${variants} ${noun}`,
        detail: "Draw the transition between the two locked scenes.",
        revision,
        action,
      };
    }
    return {
      stage: "approve",
      label: `Approve ${waitingSeam.from} to ${waitingSeam.to}`,
      detail: "Pick one transition clip, or lock a designed handover.",
      revision,
    };
  }
  const view = readSiteBuildView(projectDir);
  if (view.missingApprovals.length > 0) {
    return {
      stage: "build",
      label: "Build",
      detail: view.missingApprovals[0] ?? "Approve the remaining design steps before the build.",
      revision,
    };
  }
  if (!siteOutputReady(projectDir)) {
    return {
      stage: "build",
      label: "Build",
      detail: "Every scene and seam is locked. Start the build when you are ready.",
      revision,
    };
  }
  if (view.olderRevision || view.nextLabel === "Rebuild") {
    return {
      stage: "build",
      label: "Rebuild",
      detail: "Approvals changed since the last build. The current preview is an older revision.",
      revision,
    };
  }
  return {
    stage: "preview",
    label: "Open live preview",
    detail: view.previewLabel === "" ? "The built site matches the approved revision." : view.previewLabel,
    revision,
  };
}

export function assertReadyForSceneGeneration(projectDir: string): LineupSection[] {
  if (!designLockMatches(projectDir)) {
    throw new BlueprintError("Lock DESIGN.md before Imagine draws scene blueprints.");
  }
  if (!existsSync(path.join(projectDir, "DESIGN.md"))) {
    throw new BlueprintError("DESIGN.md is missing.");
  }
  const lineup = ensureSectionLineup(projectDir);
  if (lineup.length === 0) {
    throw new BlueprintError(`Write an ordered section lineup in ${SECTION_LINEUP_REL} before Imagine draws.`);
  }
  if (readSectionLineup(projectDir).length === 0) {
    throw new BlueprintError(`Write an ordered section lineup in ${SECTION_LINEUP_REL} before Imagine draws.`);
  }
  syncBlueprintLineup(projectDir);
  return lineup;
}

export function assertReadyForTransitionGeneration(projectDir: string): BlueprintFile {
  assertReadyForSceneGeneration(projectDir);
  const doc = readBlueprints(projectDir);
  const missing = doc.sections.filter((section) => !sceneApprovalHolds(projectDir, section));
  if (missing.length > 0) {
    const names = missing.map((section) => section.id).join(", ");
    throw new BlueprintError(`Approve a scene for every section before transitions: ${names}.`);
  }
  if (doc.sections.length < 2) {
    throw new BlueprintError("Transitions need at least two approved sections.");
  }
  return doc;
}

/**
 * Sections Imagine may draw in this batch.
 * Later sections wait until the hero is locked, so that hero can travel
 * as reference 1. A batch with no section id skips every approved section,
 * including the locked hero. Pass a section id to redraw that section.
 */
export function sectionsForSceneDraw(projectDir: string, sectionId?: string): SceneSectionState[] {
  assertReadyForSceneGeneration(projectDir);
  const doc = syncBlueprintLineup(projectDir);
  const hero = doc.sections[0];
  if (hero === undefined) throw new BlueprintError("The lineup needs a hero section.");
  if (sectionId !== undefined) {
    const section = doc.sections.find((item) => item.id === sectionId);
    if (section === undefined) throw new BlueprintError("That section is not in the lineup.");
    if (section.id !== hero.id && !sceneApprovalHolds(projectDir, hero)) {
      throw new BlueprintError("Approve the hero scene before Imagine draws later sections.");
    }
    return [section];
  }
  if (!sceneApprovalHolds(projectDir, hero)) return [hero];
  return doc.sections.filter((section) => !sceneApprovalHolds(projectDir, section));
}

export function lockedBlueprintHashesHold(projectDir: string): boolean {
  const doc = readBlueprints(projectDir);
  for (const section of doc.sections) {
    if (section.approved === undefined) return false;
    const abs = absFromRel(projectDir, section.approved.file);
    if (!existsSync(abs)) return false;
    try {
      if (sha256File(abs) !== section.approved.sha256) return false;
    } catch {
      return false;
    }
  }
  for (const seam of doc.seams) {
    if (seam.approved === undefined) return false;
    const abs = absFromRel(projectDir, seam.approved.file);
    if (!existsSync(abs)) return false;
    try {
      if (sha256File(abs) !== seam.approved.sha256) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export function sceneSourcesFor(projectDir: string, sectionId: string): string[] {
  const doc = syncBlueprintLineup(projectDir);
  const sources: string[] = [];
  const hero = doc.sections[0];
  if (hero !== undefined && hero.id !== sectionId && sceneApprovalHolds(projectDir, hero) && hero.approved !== undefined) {
    sources.push(hero.approved.file);
  }
  for (const file of rankedOwnerReferenceFiles(projectDir)) {
    if (sources.length >= MAX_IMAGINE_SOURCES) break;
    if (!sources.includes(file)) sources.push(file);
  }
  return sources.slice(0, MAX_IMAGINE_SOURCES);
}

export function recordSceneCandidates(
  projectDir: string,
  sectionId: string,
  candidates: readonly BlueprintCandidate[],
): BlueprintFile {
  const doc = syncBlueprintLineup(projectDir);
  const section = requireSection(doc, sectionId);
  section.candidates = candidates.map((item) => hashedCandidate(projectDir, item));
  section.candidatesStale = false;
  writeBlueprints(projectDir, doc);
  return doc;
}

export function addSceneCandidateBytes(
  projectDir: string,
  sectionId: string,
  bytes: Uint8Array,
  ext: string,
  prompt = "Uploaded by the owner.",
  lineage: { parentFile?: string; editNote?: string; provenance?: BlueprintProvenance } = {},
): BlueprintCandidate {
  if (bytes.byteLength === 0) throw new BlueprintError("That scene upload is empty.");
  const sniffed = sniffImageExtension(bytes);
  if (sniffed === null) throw new BlueprintError("A scene upload must be a png, jpg, or webp.");
  const named = ext.toLowerCase() === ".jpeg" ? ".jpg" : ext.toLowerCase();
  if (!(REFERENCE_IMAGE_EXTENSIONS as readonly string[]).includes(named) && named !== sniffed) {
    throw new BlueprintError("A scene upload must be a png, jpg, or webp.");
  }
  const doc = syncBlueprintLineup(projectDir);
  const section = requireSection(doc, sectionId);
  const index = section.candidates.filter((item) => item.file.includes("/upload-")).length + 1;
  const rel = sceneUploadRel(sectionId, index, sniffed);
  const abs = absFromRel(projectDir, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, bytes);
  const provenance = lineage.provenance ?? (prompt === "Uploaded by the owner." ? "imported" : "generated");
  const candidate: BlueprintCandidate = { file: rel, sha256: sha256File(abs), prompt, provenance };
  const parentFile = lineage.parentFile?.trim() ?? "";
  const editNote = lineage.editNote?.trim() ?? "";
  if (parentFile !== "") candidate.parentFile = parentFile;
  if (editNote !== "") candidate.editNote = editNote;
  section.candidates = [...section.candidates, candidate];
  section.candidatesStale = false;
  writeBlueprints(projectDir, doc);
  return candidate;
}

export function addTransitionCandidateBytes(
  projectDir: string,
  from: string,
  to: string,
  bytes: Uint8Array,
  prompt = "Imported by the owner.",
): BlueprintCandidate {
  if (bytes.byteLength === 0) throw new BlueprintError("That transition upload is empty.");
  if (!sniffMp4(bytes)) throw new BlueprintError("A transition upload must be an mp4 clip.");
  if (!isSafeSectionId(from) || !isSafeSectionId(to)) throw new BlueprintError("That seam is not in the lineup.");
  assertReadyForTransitionGeneration(projectDir);
  const doc = syncBlueprintLineup(projectDir);
  const seam = requireSeam(doc, from, to);
  const index = seam.candidates.filter((item) => item.file.includes("/upload-")).length + 1;
  const rel = transitionUploadRel(from, to, index);
  const abs = absFromRel(projectDir, rel);
  const root = path.resolve(projectDir);
  const resolved = path.resolve(abs);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new BlueprintError("That seam is not in the lineup.");
  }
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, bytes);
  const candidate: BlueprintCandidate = {
    file: rel,
    sha256: sha256File(abs),
    prompt,
    provenance: "imported",
  };
  seam.candidates = [...seam.candidates, candidate];
  seam.candidatesStale = false;
  writeBlueprints(projectDir, doc);
  return candidate;
}

export function approveScene(projectDir: string, sectionId: string, candidateFile: string, at = new Date().toISOString()): SceneApproval {
  const doc = syncBlueprintLineup(projectDir);
  const section = requireSection(doc, sectionId);
  if (section.candidatesStale) throw new BlueprintError("Redraw this section before approving a scene.");
  const candidate = section.candidates.find((item) => item.file === candidateFile);
  if (candidate === undefined) throw new BlueprintError("Pick one of the scene options for this section.");
  const source = absFromRel(projectDir, candidate.file);
  if (!existsSync(source)) throw new BlueprintError("That scene option is missing.");
  const approvedRel = sceneApprovedRel(sectionId, path.extname(candidate.file));
  const approvedAbs = absFromRel(projectDir, approvedRel);
  mkdirSync(path.dirname(approvedAbs), { recursive: true });
  const previous = section.approved;
  if (previous !== undefined) {
    const archived = archiveSceneApproval(projectDir, sectionId, previous);
    if (previous.sha256 !== sha256File(source)) {
      section.history = [...(section.history ?? []), archived];
    }
  }
  clearApprovedSceneFiles(projectDir, sectionId, approvedRel);
  copyFileSync(source, approvedAbs);
  const approval: SceneApproval = {
    file: approvedRel,
    sha256: sha256File(approvedAbs),
    from: candidate.file,
    approvedAt: at,
  };
  section.approved = approval;
  section.stale = false;
  section.candidatesStale = false;
  const hero = doc.sections[0];
  const heroPictureChanged =
    hero !== undefined && hero.id === sectionId && previous !== undefined && previous.sha256 !== approval.sha256;
  const firstHeroLock = hero !== undefined && hero.id === sectionId && previous === undefined;
  if (heroPictureChanged) markDownstreamStale(projectDir, doc, sectionId);
  else if (hero === undefined || hero.id !== sectionId) invalidateSeamsTouching(projectDir, doc, sectionId);
  writeBlueprints(projectDir, doc);
  if (heroPictureChanged || firstHeroLock) {
    persistVisualIdentity(projectDir, approval, at);
  }
  if (heroPictureChanged) {
    invalidateBlueprintCache(projectDir, {
      scenes: doc.sections.filter((item) => item.id !== sectionId).map((item) => item.id),
      seams: doc.seams.map((seam) => `${seam.from}-${seam.to}`),
      motion: true,
      exported: true,
    });
  } else {
    invalidateBlueprintCache(projectDir, {
      seams: doc.seams
        .filter((seam) => seam.from === sectionId || seam.to === sectionId)
        .map((seam) => `${seam.from}-${seam.to}`),
      exported: true,
    });
  }
  return approval;
}

export function revertSceneApproval(projectDir: string, sectionId: string, at = new Date().toISOString()): SceneApproval {
  const doc = syncBlueprintLineup(projectDir);
  const section = requireSection(doc, sectionId);
  const previous = section.history?.at(-1);
  if (previous === undefined) throw new BlueprintError("There is no previous scene version to restore.");
  const sourceRel = restoreSceneSnapshot(projectDir, previous);
  const sourceAbs = absFromRel(projectDir, sourceRel);
  if (!section.candidates.some((item) => item.file === sourceRel)) {
    section.candidates = [
      ...section.candidates,
      { file: sourceRel, sha256: sha256File(sourceAbs), prompt: "Restored previous version." },
    ];
  }
  section.history = section.history.slice(0, -1);
  section.candidatesStale = false;
  writeBlueprints(projectDir, doc);
  return approveScene(projectDir, sectionId, sourceRel, at);
}

export function recordSeamCandidates(
  projectDir: string,
  from: string,
  to: string,
  candidates: readonly BlueprintCandidate[],
  prompt: string,
): BlueprintFile {
  const doc = syncBlueprintLineup(projectDir);
  const seam = requireSeam(doc, from, to);
  seam.candidates = candidates.map((item) => hashedCandidate(projectDir, item));
  seam.candidatesStale = false;
  if (prompt.trim() !== "") seam.prompt = prompt.trim();
  writeBlueprints(projectDir, doc);
  return doc;
}

export function approveTransition(
  projectDir: string,
  from: string,
  to: string,
  candidateFile: string,
  at = new Date().toISOString(),
): SeamApproval {
  const doc = syncBlueprintLineup(projectDir);
  const seam = requireSeam(doc, from, to);
  if (seam.candidatesStale) throw new BlueprintError("Redraw this transition before approving a clip.");
  const candidate = seam.candidates.find((item) => item.file === candidateFile);
  if (candidate === undefined) throw new BlueprintError("Pick one of the transition options for this seam.");
  const source = absFromRel(projectDir, candidate.file);
  if (!existsSync(source)) throw new BlueprintError("That transition option is missing.");
  const approvedRel = transitionApprovedRel(from, to);
  const approvedAbs = absFromRel(projectDir, approvedRel);
  mkdirSync(path.dirname(approvedAbs), { recursive: true });
  if (seam.approved !== undefined) {
    const archived = archiveSeamApproval(projectDir, from, to, seam.approved);
    if (seam.approved.sha256 !== sha256File(source)) {
      seam.history = [...(seam.history ?? []), archived];
    }
  }
  copyFileSync(source, approvedAbs);
  const approval: SeamApproval = {
    kind: "video",
    file: approvedRel,
    sha256: sha256File(approvedAbs),
    from: candidate.file,
    approvedAt: at,
  };
  seam.approved = approval;
  seam.stale = false;
  seam.candidatesStale = false;
  writeBlueprints(projectDir, doc);
  invalidateBlueprintCache(projectDir, { exported: true });
  return approval;
}

export function revertSeamApproval(
  projectDir: string,
  from: string,
  to: string,
  at = new Date().toISOString(),
): SeamApproval {
  const doc = syncBlueprintLineup(projectDir);
  const seam = requireSeam(doc, from, to);
  const previous = seam.history?.at(-1);
  if (previous === undefined) throw new BlueprintError("There is no previous transition version to restore.");
  seam.history = seam.history.slice(0, -1);
  if (previous.kind === "handover") {
    writeBlueprints(projectDir, doc);
    return chooseHandoverFallback(projectDir, from, to, at);
  }
  const sourceRel = restoreSeamSnapshot(projectDir, previous);
  const sourceAbs = absFromRel(projectDir, sourceRel);
  if (!seam.candidates.some((item) => item.file === sourceRel)) {
    seam.candidates = [
      ...seam.candidates,
      { file: sourceRel, sha256: sha256File(sourceAbs), prompt: seam.prompt },
    ];
  }
  seam.candidatesStale = false;
  writeBlueprints(projectDir, doc);
  return approveTransition(projectDir, from, to, sourceRel, at);
}

export function chooseHandoverFallback(
  projectDir: string,
  from: string,
  to: string,
  at = new Date().toISOString(),
): SeamApproval {
  const doc = syncBlueprintLineup(projectDir);
  const seam = requireSeam(doc, from, to);
  const rel = `reference/transitions/${from}-${to}/handover.md`;
  const abs = absFromRel(projectDir, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  const body = [
    `# Handover ${from} to ${to}`,
    "",
    "Designed handover. No generated clip.",
    "Use a short scroll-linked crossfade or shared-element move between the two locked scenes.",
    "Keep live HTML. Do not paste either scene in as a background image.",
    "",
  ].join("\n");
  writeFileSync(abs, body, "utf8");
  const approval: SeamApproval = {
    kind: "handover",
    file: rel,
    sha256: sha256File(abs),
    from: rel,
    approvedAt: at,
  };
  if (seam.approved !== undefined && seam.approved.sha256 !== approval.sha256) {
    seam.history = [...(seam.history ?? []), archiveSeamApproval(projectDir, from, to, seam.approved)];
  }
  seam.approved = approval;
  seam.stale = false;
  seam.candidatesStale = false;
  writeBlueprints(projectDir, doc);
  invalidateBlueprintCache(projectDir, { exported: true });
  return approval;
}

export function sceneApprovalHolds(projectDir: string, section: SceneSectionState): boolean {
  if (section.stale === true) return false;
  const approved = section.approved;
  if (approved === undefined) return false;
  const abs = absFromRel(projectDir, approved.file);
  if (!existsSync(abs)) return false;
  try {
    return sha256File(abs) === approved.sha256;
  } catch {
    return false;
  }
}

export function seamApprovalHolds(projectDir: string, seam: SeamState): boolean {
  if (seam.stale === true) return false;
  const approved = seam.approved;
  if (approved === undefined) return false;
  const abs = absFromRel(projectDir, approved.file);
  if (!existsSync(abs)) return false;
  try {
    return sha256File(abs) === approved.sha256;
  } catch {
    return false;
  }
}

export function blueprintsReadyForExport(projectDir: string): boolean {
  try {
    assertReadyForSceneGeneration(projectDir);
  } catch {
    return false;
  }
  const doc = readBlueprints(projectDir);
  if (doc.sections.length === 0) return false;
  if (doc.sections.some((section) => !sceneApprovalHolds(projectDir, section))) return false;
  if (doc.sections.length === 1) return true;
  return doc.seams.every((seam) => seamApprovalHolds(projectDir, seam));
}

/** Estimates that match the assets price card dated 2026-12-27. */
export function estimateSceneBatch(
  projectDir: string,
  sectionId?: string,
  explore = false,
): { usd: number; lines: string[] } {
  const sections = sectionsForSceneDraw(projectDir, sectionId);
  const lines: string[] = [];
  let micros = 0;
  for (const section of sections) {
    const count = sceneDrawCount(projectDir, section.id, explore);
    const sources = sceneSourcesFor(projectDir, section.id).length;
    const part = sources === 0 ? count * 20_000 : count * (20_000 + sources * 2_000);
    micros += part;
    lines.push(`${section.id}: ${count} options, ${sources} inputs, $${(part / 1_000_000).toFixed(3)}`);
  }
  return { usd: micros / 1_000_000, lines };
}

export function estimateTransitionBatch(
  projectDir: string,
  resolution?: TransitionResolution,
  explore = false,
  from?: string,
  to?: string,
): { usd: number; lines: string[] } {
  const doc = syncBlueprintLineup(projectDir);
  const picked = resolution ?? doc.transitionResolution;
  const perSecond = picked === "720p" ? 140_000 : 80_000;
  const lines: string[] = [];
  let micros = 0;
  const clips = transitionDrawCount(projectDir, explore);
  const selected = from !== undefined && to !== undefined;
  for (const seam of doc.seams) {
    if (selected) {
      if (seam.from !== from || seam.to !== to) continue;
    } else if (seamApprovalHolds(projectDir, seam)) {
      continue;
    }
    const part = clips * (TRANSITION_SECONDS * perSecond + 2 * 10_000);
    micros += part;
    lines.push(`${seam.from} to ${seam.to}: ${clips} clips, $${(part / 1_000_000).toFixed(3)}`);
  }
  return { usd: micros / 1_000_000, lines };
}

/** Remaining unapproved work for the saved mode, using the same price card as the batch quotes. */
export function estimatePreflightCost(
  projectDir: string,
  explore = false,
): { usd: number; lines: string[] } {
  const doc = syncBlueprintLineup(projectDir);
  const mode = explore ? expandMode(doc.mode) : doc.mode;
  const counts = countsForMode(mode, doc.sceneOptions);
  const lines: string[] = [];
  let micros = 0;
  const hero = doc.sections[0];
  for (const section of doc.sections) {
    if (sceneApprovalHolds(projectDir, section)) continue;
    const count = hero !== undefined && section.id === hero.id ? counts.hero : counts.scene;
    const sources = sceneSourcesFor(projectDir, section.id).length;
    const part = sources === 0 ? count * 20_000 : count * (20_000 + sources * 2_000);
    micros += part;
    lines.push(`${section.id}: ${count} options, ${sources} inputs, $${(part / 1_000_000).toFixed(3)}`);
  }
  const perSecond = doc.transitionResolution === "720p" ? 140_000 : 80_000;
  const clips = counts.clips;
  for (const seam of doc.seams) {
    if (seamApprovalHolds(projectDir, seam)) continue;
    const part = clips * (TRANSITION_SECONDS * perSecond + 2 * 10_000);
    micros += part;
    lines.push(`${seam.from} to ${seam.to}: ${clips} clips, $${(part / 1_000_000).toFixed(3)}`);
  }
  return { usd: micros / 1_000_000, lines };
}

export function blueprintStatusLines(projectDir: string): string[] {
  const locked = designLockMatches(projectDir);
  const lineup = readSectionLineup(projectDir);
  const refs = listOwnerReferences(projectDir);
  const doc = readBlueprints(projectDir);
  const lines = [
    locked ? "DESIGN.md is locked." : "DESIGN.md is not locked.",
    lineup.length === 0 ? "No section lineup yet." : `Lineup: ${lineup.map((section) => section.id).join(" -> ")}`,
    refs.length === 0 ? "No owner reference images yet." : `${refs.length} owner reference image${refs.length === 1 ? "" : "s"}.`,
  ];
  for (const section of doc.sections) {
    const state = sceneApprovalHolds(projectDir, section)
      ? "approved"
      : section.candidates.length === 0
        ? "waiting"
        : "ready to pick";
    lines.push(`Scene ${section.id}: ${state}`);
  }
  lines.push(`Mode: ${doc.mode}`);
  if (locked && lineup.length > 0) {
    const plan = preflightBlueprintPlan(projectDir);
    lines.push(`Hero candidates: ${plan.heroCandidates}`);
    lines.push(`Dependent scene candidates: ${plan.dependentSceneCandidates}`);
    lines.push(`Transition clips: ${plan.transitionClips}`);
    lines.push(`Total outputs: ${plan.total}`);
    lines.push(
      paidApiOptedIn(projectDir)
        ? `Estimated API cost: $${estimatePreflightCost(projectDir).usd.toFixed(2)}`
        : "$0 API cost (Grok subscription)",
    );
  }
  const identity = readVisualIdentity(projectDir);
  lines.push(
    identity === null || !visualIdentityHolds(projectDir)
      ? "Visual identity: waiting for the hero approval."
      : `Visual identity: ${identity.sha256}`,
  );
  for (const seam of doc.seams) {
    const state = seamApprovalHolds(projectDir, seam)
      ? seam.approved?.kind === "handover"
        ? "handover"
        : "approved"
      : seam.candidates.length === 0
        ? "waiting"
        : "ready to pick";
    lines.push(`Seam ${seam.from} to ${seam.to}: ${state}`);
  }
  return lines;
}

export function defaultSeamPrompt(from: LineupSection | SceneSectionState, to: LineupSection | SceneSectionState): string {
  return [
    `A continuous camera move from the ${from.title} scene into the ${to.title} scene.`,
    "Keep the same light, palette, and materials. No readable text.",
    "The clip is a motion blueprint for the scroll transition, not a background video.",
  ].join(" ");
}

function emptyBlueprints(): BlueprintFile {
  return {
    version: 1,
    sceneOptions: SCENE_OPTIONS_DEFAULT,
    transitionResolution: "480p",
    explore: false,
    mode: "quick",
    transitionMotion: { ...DEFAULT_TRANSITION_MOTION },
    sections: [],
    seams: [],
    reflexWaivers: [],
  };
}

function parseBlueprints(raw: unknown): BlueprintFile {
  const empty = emptyBlueprints();
  if (!isRecord(raw) || raw.version !== 1) return empty;
  const sceneOptions =
    typeof raw.sceneOptions === "number" && raw.sceneOptions >= SCENE_OPTIONS_DEFAULT && raw.sceneOptions <= SCENE_OPTIONS_MAX
      ? raw.sceneOptions
      : SCENE_OPTIONS_DEFAULT;
  const transitionResolution = raw.transitionResolution === "720p" ? "720p" : "480p";
  const mode = parseMode(raw.mode, raw.explore === true);
  const explore = mode !== "quick";
  const sections = Array.isArray(raw.sections) ? raw.sections.map(parseSection).filter((row) => row !== null) : [];
  const seams = Array.isArray(raw.seams) ? raw.seams.map(parseSeam).filter((row) => row !== null) : [];
  return {
    version: 1,
    sceneOptions,
    transitionResolution,
    explore,
    mode,
    transitionMotion: parseTransitionMotion(raw.transitionMotion),
    sections,
    seams,
    reflexWaivers: parseReflexWaivers(raw.reflexWaivers),
  };
}

function parseReflexWaivers(value: unknown): ReflexWaiverRecord[] {
  if (!Array.isArray(value)) return [];
  const rows: ReflexWaiverRecord[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    if (typeof item.rule !== "string" || typeof item.sectionId !== "string" || typeof item.reason !== "string") continue;
    if (item.rule.trim() === "" || item.reason.trim() === "") continue;
    rows.push({ rule: item.rule.trim(), sectionId: item.sectionId.trim(), reason: item.reason.trim() });
  }
  return rows;
}

/** Record a page-specific written reason that waives one Reflex tell. */
export function recordReflexWaiver(projectDir: string, waiver: ReflexWaiverRecord): BlueprintFile {
  if (waiver.reason.trim() === "") throw new BlueprintError("Write the reason before waiving a Reflex check.");
  const doc = readBlueprints(projectDir);
  const next = [...(doc.reflexWaivers ?? [])].filter(
    (item) => !(item.rule === waiver.rule && item.sectionId === waiver.sectionId),
  );
  next.push({ rule: waiver.rule.trim(), sectionId: waiver.sectionId.trim(), reason: waiver.reason.trim() });
  doc.reflexWaivers = next;
  writeBlueprints(projectDir, doc);
  return doc;
}

function parseMode(value: unknown, explore: boolean): BlueprintMode {
  if (value === "studio" || value === "cinematic" || value === "quick") return value;
  return explore ? "studio" : "quick";
}

function parseSection(value: unknown): SceneSectionState | null {
  if (!isRecord(value) || typeof value.id !== "string" || !isSafeSectionId(value.id)) return null;
  const section: SceneSectionState = {
    id: value.id,
    title: typeof value.title === "string" ? value.title : value.id,
    purpose: typeof value.purpose === "string" ? value.purpose : "",
    candidates: Array.isArray(value.candidates) ? value.candidates.map(parseCandidate).filter((row) => row !== null) : [],
    notes: Array.isArray(value.notes) ? value.notes.filter((note) => typeof note === "string") : [],
    history: Array.isArray(value.history) ? value.history.map(parseSceneApproval).filter((row) => row !== null) : [],
    stale: value.stale === true,
    candidatesStale: value.candidatesStale === true,
  };
  const approved = parseSceneApproval(value.approved);
  if (approved !== null) section.approved = approved;
  return section;
}

function parseSeam(value: unknown): SeamState | null {
  if (!isRecord(value) || typeof value.from !== "string" || typeof value.to !== "string") return null;
  if (!isSafeSectionId(value.from) || !isSafeSectionId(value.to)) return null;
  const seam: SeamState = {
    from: value.from,
    to: value.to,
    prompt: typeof value.prompt === "string" ? value.prompt : "",
    candidates: Array.isArray(value.candidates) ? value.candidates.map(parseCandidate).filter((row) => row !== null) : [],
    notes: Array.isArray(value.notes) ? value.notes.filter((note) => typeof note === "string") : [],
    history: Array.isArray(value.history) ? value.history.map(parseSeamApproval).filter((row) => row !== null) : [],
    stale: value.stale === true,
    candidatesStale: value.candidatesStale === true,
  };
  const approved = parseSeamApproval(value.approved);
  if (approved !== null) seam.approved = approved;
  const motion = parseSeamMotionOverride(value.motion);
  if (motion !== undefined) seam.motion = motion;
  return seam;
}

function parseCandidate(value: unknown): BlueprintCandidate | null {
  if (!isRecord(value) || typeof value.file !== "string" || value.file.trim() === "") return null;
  const candidate: BlueprintCandidate = {
    file: value.file,
    sha256: typeof value.sha256 === "string" ? value.sha256 : "",
    prompt: typeof value.prompt === "string" ? value.prompt : "",
  };
  if (typeof value.parentFile === "string" && value.parentFile.trim() !== "") candidate.parentFile = value.parentFile;
  if (typeof value.editNote === "string" && value.editNote.trim() !== "") candidate.editNote = value.editNote;
  if (value.provenance === "generated" || value.provenance === "imported") candidate.provenance = value.provenance;
  return candidate;
}

function parseSceneApproval(value: unknown): SceneApproval | null {
  if (!isRecord(value)) return null;
  if (typeof value.file !== "string" || typeof value.sha256 !== "string" || typeof value.from !== "string") return null;
  return {
    file: value.file,
    sha256: value.sha256,
    from: value.from,
    approvedAt: typeof value.approvedAt === "string" ? value.approvedAt : "",
  };
}

function parseSeamApproval(value: unknown): SeamApproval | null {
  if (!isRecord(value)) return null;
  if (value.kind !== "video" && value.kind !== "handover") return null;
  if (typeof value.file !== "string" || typeof value.sha256 !== "string" || typeof value.from !== "string") return null;
  return {
    kind: value.kind,
    file: value.file,
    sha256: value.sha256,
    from: value.from,
    approvedAt: typeof value.approvedAt === "string" ? value.approvedAt : "",
  };
}

function seamsFor(lineup: readonly LineupSection[], prior: readonly SeamState[]): SeamState[] {
  const seams: SeamState[] = [];
  for (let index = 0; index < lineup.length - 1; index += 1) {
    const from = lineup[index];
    const to = lineup[index + 1];
    if (from === undefined || to === undefined) continue;
    const stored = prior.find((seam) => seam.from === from.id && seam.to === to.id);
    if (stored !== undefined) {
      seams.push({
        ...stored,
        history: stored.history ?? [],
        stale: stored.stale === true,
        candidatesStale: stored.candidatesStale === true,
      });
      continue;
    }
    seams.push({
      from: from.id,
      to: to.id,
      prompt: defaultSeamPrompt(from, to),
      candidates: [],
      notes: [],
      history: [],
      stale: false,
      candidatesStale: false,
    });
  }
  return seams;
}

function requireSection(doc: BlueprintFile, sectionId: string): SceneSectionState {
  const section = doc.sections.find((item) => item.id === sectionId);
  if (section === undefined) throw new BlueprintError("That section is not in the lineup.");
  return section;
}

function requireSeam(doc: BlueprintFile, from: string, to: string): SeamState {
  const seam = doc.seams.find((item) => item.from === from && item.to === to);
  if (seam === undefined) throw new BlueprintError("That seam is not in the lineup.");
  return seam;
}

function invalidateSeamsTouching(projectDir: string, doc: BlueprintFile, sectionId: string): void {
  for (const seam of doc.seams) {
    if (seam.from !== sectionId && seam.to !== sectionId) continue;
    if (seam.approved !== undefined) {
      seam.history = [...(seam.history ?? []), archiveSeamApproval(projectDir, seam.from, seam.to, seam.approved)];
    }
    delete seam.approved;
    seam.candidates = [];
    seam.stale = true;
    seam.candidatesStale = true;
  }
}

function markDownstreamStale(projectDir: string, doc: BlueprintFile, heroId: string): void {
  for (const section of doc.sections) {
    if (section.id === heroId) continue;
    if (section.approved !== undefined || section.candidates.length > 0) {
      section.stale = true;
      section.candidatesStale = true;
    }
  }
  for (const seam of doc.seams) {
    if (seam.approved !== undefined) {
      seam.history = [...(seam.history ?? []), archiveSeamApproval(projectDir, seam.from, seam.to, seam.approved)];
    }
    delete seam.approved;
    seam.candidates = [];
    seam.stale = true;
    seam.candidatesStale = true;
  }
}

function optionIndex(file: string): number | null {
  const match = /\/(?:option|upload)-(\d+)\./.exec(file);
  if (match?.[1] === undefined) return null;
  const index = Number(match[1]);
  return Number.isInteger(index) ? index : null;
}

function archiveSceneApproval(projectDir: string, sectionId: string, approval: SceneApproval): SceneApproval {
  const sourceRel = snapshotSourceRel(projectDir, approval.file, approval.from, approval.sha256);
  if (sourceRel === null) return approval;
  const ext = path.extname(sourceRel) || ".png";
  const rel = `.hitchhiker/blueprints/history/scenes/${sectionId}/${approval.sha256}${ext === ".jpeg" ? ".jpg" : ext}`;
  copySnapshot(projectDir, sourceRel, rel, approval.sha256);
  return { ...approval, file: rel };
}

function archiveSeamApproval(projectDir: string, from: string, to: string, approval: SeamApproval): SeamApproval {
  const sourceRel = snapshotSourceRel(projectDir, approval.file, approval.from, approval.sha256);
  if (sourceRel === null) return approval;
  const ext = approval.kind === "handover" ? ".md" : path.extname(sourceRel) || ".mp4";
  const rel = `.hitchhiker/blueprints/history/seams/${from}-${to}/${approval.sha256}${ext}`;
  copySnapshot(projectDir, sourceRel, rel, approval.sha256);
  return { ...approval, file: rel };
}

function snapshotSourceRel(projectDir: string, file: string, from: string, sha256: string): string | null {
  for (const rel of [file, from]) {
    if (rel.trim() === "") continue;
    const abs = absFromRel(projectDir, rel);
    if (!existsSync(abs)) continue;
    try {
      if (sha256File(abs) === sha256) return rel;
    } catch {
      // Try the other recorded path.
    }
  }
  return null;
}

function copySnapshot(projectDir: string, sourceRel: string, destRel: string, sha256: string): void {
  const destAbs = absFromRel(projectDir, destRel);
  mkdirSync(path.dirname(destAbs), { recursive: true });
  if (!existsSync(destAbs) || sha256File(destAbs) !== sha256) {
    copyFileSync(absFromRel(projectDir, sourceRel), destAbs);
  }
  if (sha256File(destAbs) !== sha256) {
    throw new BlueprintError("The approval history snapshot does not match the locked picture.");
  }
}

function restoreSceneSnapshot(projectDir: string, previous: SceneApproval): string {
  const snapshotRel = verifiedSnapshotRel(projectDir, previous.file, previous.from, previous.sha256);
  if (previous.from !== "" && previous.from.startsWith("reference/scenes/")) {
    const fromAbs = absFromRel(projectDir, previous.from);
    mkdirSync(path.dirname(fromAbs), { recursive: true });
    copyFileSync(absFromRel(projectDir, snapshotRel), fromAbs);
    if (sha256File(fromAbs) !== previous.sha256) {
      throw new BlueprintError("The previous scene version is missing.");
    }
    return previous.from;
  }
  return snapshotRel;
}

function restoreSeamSnapshot(projectDir: string, previous: SeamApproval): string {
  const snapshotRel = verifiedSnapshotRel(projectDir, previous.file, previous.from, previous.sha256);
  if (previous.from !== "" && previous.from.startsWith("reference/transitions/")) {
    const fromAbs = absFromRel(projectDir, previous.from);
    mkdirSync(path.dirname(fromAbs), { recursive: true });
    copyFileSync(absFromRel(projectDir, snapshotRel), fromAbs);
    if (sha256File(fromAbs) !== previous.sha256) {
      throw new BlueprintError("The previous transition version is missing.");
    }
    return previous.from;
  }
  return snapshotRel;
}

function verifiedSnapshotRel(projectDir: string, file: string, from: string, sha256: string): string {
  for (const rel of [file, from]) {
    if (rel.trim() === "") continue;
    const abs = absFromRel(projectDir, rel);
    if (!existsSync(abs)) continue;
    try {
      if (sha256File(abs) === sha256) return rel;
    } catch {
      // Keep looking for bytes that still match the history hash.
    }
  }
  throw new BlueprintError("The previous version is missing.");
}

function normalizeImageExt(ext: string): ".png" | ".jpg" | ".webp" {
  const lower = ext.toLowerCase();
  if (lower === ".jpg" || lower === ".jpeg") return ".jpg";
  if (lower === ".webp") return ".webp";
  return ".png";
}

function hashedCandidate(projectDir: string, item: BlueprintCandidate): BlueprintCandidate {
  const abs = absFromRel(projectDir, item.file);
  if (!existsSync(abs)) return { ...item };
  return { ...item, sha256: sha256File(abs) };
}

function clearApprovedSceneFiles(projectDir: string, sectionId: string, keepRel: string): void {
  for (const ext of [".png", ".jpg", ".jpeg", ".webp"]) {
    const rel = sceneApprovedRel(sectionId, ext);
    if (rel === keepRel) continue;
    const abs = absFromRel(projectDir, rel);
    if (existsSync(abs)) unlinkSync(abs);
  }
}

function absFromRel(projectDir: string, rel: string): string {
  return path.join(projectDir, ...rel.split("/"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function ensureVisualIdentity(projectDir: string, doc: BlueprintFile): void {
  const hero = doc.sections[0];
  if (hero === undefined || hero.approved === undefined || !sceneApprovalHolds(projectDir, hero)) return;
  if (visualIdentityHolds(projectDir)) return;
  persistVisualIdentity(projectDir, hero.approved, hero.approved.approvedAt || new Date().toISOString());
}
