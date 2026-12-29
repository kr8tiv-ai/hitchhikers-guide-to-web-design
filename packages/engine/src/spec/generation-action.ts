/**
 * Typed Imagine actions. Dispatch uses ids, never the button label.
 * Unknown, nonadjacent, duplicate, and stale targets fail before any write.
 */

import { createHash } from "node:crypto";
import { approvedRevisionDigest } from "./build-revision.ts";
import {
  BlueprintError,
  assertReadyForSceneGeneration,
  assertReadyForTransitionGeneration,
  readBlueprints,
  sceneApprovalHolds,
  sceneDrawCount,
  seamApprovalHolds,
  syncBlueprintLineup,
  transitionDrawCount,
  type BlueprintMode,
  type BlueprintTypedAction,
  type TransitionResolution,
} from "./scene-blueprints.ts";

export type { BlueprintDrawTarget, BlueprintTypedAction } from "./scene-blueprints.ts";

export function sceneAction(
  projectDir: string,
  sectionId: string,
  explore = false,
): BlueprintTypedAction {
  const doc = syncBlueprintLineup(projectDir);
  return {
    kind: "scene",
    sectionId,
    mode: doc.mode,
    variants: sceneDrawCount(projectDir, sectionId, explore),
    resolution: doc.transitionResolution,
  };
}

export function transitionAction(
  projectDir: string,
  from: string,
  to: string,
  explore = false,
  resolution?: TransitionResolution,
): BlueprintTypedAction {
  const doc = syncBlueprintLineup(projectDir);
  return {
    kind: "transition",
    from,
    to,
    mode: doc.mode,
    variants: transitionDrawCount(projectDir, explore),
    resolution: resolution ?? doc.transitionResolution,
  };
}

export function remainingSceneBatchAction(projectDir: string, explore = false): BlueprintTypedAction | null {
  const doc = syncBlueprintLineup(projectDir);
  const hero = doc.sections[0];
  if (hero === undefined) return null;
  if (!sceneApprovalHolds(projectDir, hero)) return null;
  const targets = doc.sections
    .filter((section) => !sceneApprovalHolds(projectDir, section))
    .map((section) => ({ kind: "scene" as const, sectionId: section.id }));
  if (targets.length === 0) return null;
  const variants = targets.reduce((sum, target) => sum + sceneDrawCount(projectDir, target.sectionId, explore), 0);
  return {
    kind: "batch",
    targets,
    mode: doc.mode,
    variants,
    resolution: doc.transitionResolution,
  };
}

export function remainingSeamBatchAction(
  projectDir: string,
  explore = false,
  resolution?: TransitionResolution,
): BlueprintTypedAction | null {
  const doc = syncBlueprintLineup(projectDir);
  if (doc.sections.some((section) => !sceneApprovalHolds(projectDir, section))) return null;
  const targets = doc.seams
    .filter((seam) => !seamApprovalHolds(projectDir, seam))
    .map((seam) => ({ kind: "transition" as const, from: seam.from, to: seam.to }));
  if (targets.length === 0) return null;
  return {
    kind: "batch",
    targets,
    mode: doc.mode,
    variants: targets.length * transitionDrawCount(projectDir, explore),
    resolution: resolution ?? doc.transitionResolution,
  };
}

export function blueprintActionLabel(projectDir: string, action: BlueprintTypedAction): string {
  const doc = syncBlueprintLineup(projectDir);
  if (action.kind === "scene") {
    const section = doc.sections.find((item) => item.id === action.sectionId);
    const title = section?.title ?? action.sectionId;
    const hero = doc.sections[0];
    if (hero !== undefined && action.sectionId === hero.id && (section?.candidates.length ?? 0) === 0) {
      return "Draw hero options";
    }
    const verb = section?.stale === true || section?.candidatesStale === true ? "Redraw" : "Draw";
    const noun = action.variants === 1 ? "option" : "options";
    return `${verb} ${title}, ${action.variants} ${noun}`;
  }
  if (action.kind === "transition") {
    const noun = action.variants === 1 ? "clip" : "clips";
    return `Draw ${action.from} -> ${action.to}, ${action.variants} ${noun}`;
  }
  const scenes = action.targets.filter((target) => target.kind === "scene").length;
  const seams = action.targets.filter((target) => target.kind === "transition").length;
  if (scenes > 0 && seams === 0) return `Draw all remaining sections (${scenes})`;
  if (seams > 0 && scenes === 0) return `Draw all remaining transitions (${seams})`;
  return `Draw all remaining work (${action.targets.length})`;
}

export function parseBlueprintTypedAction(input: {
  kind?: string;
  sectionId?: string;
  from?: string;
  to?: string;
  targets?: string;
  mode?: string;
  variants?: string | number;
  resolution?: string;
}): BlueprintTypedAction | null {
  const kind = (input.kind ?? "").trim();
  if (kind === "") return null;
  const mode = parseMode(input.mode);
  const resolution = parseResolution(input.resolution);
  const variants = parseVariants(input.variants);
  if (kind === "scene") {
    const sectionId = (input.sectionId ?? "").trim();
    if (sectionId === "") throw new BlueprintError("Name the section to draw.");
    return { kind: "scene", sectionId, mode, variants, resolution };
  }
  if (kind === "transition") {
    const from = (input.from ?? "").trim();
    const to = (input.to ?? "").trim();
    if (from === "" || to === "") throw new BlueprintError("Name both ends of the transition.");
    return { kind: "transition", from, to, mode, variants, resolution };
  }
  if (kind === "batch") {
    const targets = parseTargets(input.targets ?? "");
    if (targets.length === 0) throw new BlueprintError("Name the batch targets.");
    return { kind: "batch", targets, mode, variants, resolution };
  }
  throw new BlueprintError("That Imagine action is not a scene, a transition, or a named batch.");
}

export function validateBlueprintAction(
  projectDir: string,
  action: BlueprintTypedAction,
  submitted: { revision?: string; planDigest?: string } = {},
): void {
  const revision = approvedRevisionDigest(projectDir);
  if ((submitted.revision ?? "").trim() !== "" && submitted.revision !== revision) {
    throw new BlueprintError("This draw is stale for the current project revision. Reload and confirm the new scope.");
  }
  const doc = syncBlueprintLineup(projectDir);
  if (action.mode !== doc.mode) {
    throw new BlueprintError("The Imagine mode changed. Review the new scope and confirm again.");
  }
  if (action.resolution !== "480p" && action.resolution !== "720p") {
    throw new BlueprintError("Transition resolution must be 480p or 720p.");
  }
  const confirming =
    (submitted.revision ?? "").trim() !== "" || (submitted.planDigest ?? "").trim() !== "";
  if (confirming && action.resolution !== doc.transitionResolution) {
    throw new BlueprintError("The transition resolution changed. Review the new scope and confirm again.");
  }
  if (action.kind === "scene") {
    assertReadyForSceneGeneration(projectDir);
    const section = doc.sections.find((item) => item.id === action.sectionId);
    if (section === undefined) throw new BlueprintError("That section is not in the lineup.");
    const hero = doc.sections[0];
    if (hero !== undefined && section.id !== hero.id && !sceneApprovalHolds(projectDir, hero)) {
      throw new BlueprintError("Approve the hero scene before Imagine draws later sections.");
    }
  } else if (action.kind === "transition") {
    const seam = doc.seams.find((item) => item.from === action.from && item.to === action.to);
    if (seam === undefined) throw new BlueprintError("That transition is not an adjacent seam in the lineup.");
    assertReadyForTransitionGeneration(projectDir);
  } else {
    const seen = new Set<string>();
    for (const target of action.targets) {
      const key = target.kind === "scene" ? `scene:${target.sectionId}` : `transition:${target.from}:${target.to}`;
      if (seen.has(key)) throw new BlueprintError("That batch names a duplicate target.");
      seen.add(key);
      if (target.kind === "scene") {
        validateBlueprintAction(projectDir, sceneAction(projectDir, target.sectionId));
      } else {
        validateBlueprintAction(projectDir, transitionAction(projectDir, target.from, target.to));
      }
    }
    const expected =
      action.targets.every((target) => target.kind === "scene")
        ? remainingSceneBatchAction(projectDir)
        : action.targets.every((target) => target.kind === "transition")
          ? remainingSeamBatchAction(projectDir)
          : null;
    if (expected === null || expected.kind !== "batch") {
      throw new BlueprintError("That batch does not match the remaining Imagine work.");
    }
    const expectedKeys = expected.targets.map(targetKey).sort().join(",");
    const gotKeys = action.targets.map(targetKey).sort().join(",");
    if (expectedKeys !== gotKeys) {
      throw new BlueprintError("That batch does not match the remaining Imagine work.");
    }
  }
  if ((submitted.planDigest ?? "").trim() !== "" && submitted.planDigest !== blueprintActionDigest(projectDir, action)) {
    throw new BlueprintError("The draw plan changed. Review the new scope and confirm again.");
  }
}

export function blueprintActionDigest(projectDir: string, action: BlueprintTypedAction): string {
  const doc = readBlueprints(projectDir);
  const hash = createHash("sha256");
  hash.update(approvedRevisionDigest(projectDir));
  hash.update("\0");
  hash.update(JSON.stringify(action));
  hash.update("\0");
  hash.update(doc.mode);
  hash.update("\0");
  hash.update(doc.transitionResolution);
  for (const section of doc.sections) {
    hash.update(`\0${section.id}:${section.candidates.length}:${section.candidatesStale ? 1 : 0}:${section.approved?.sha256 ?? ""}`);
  }
  for (const seam of doc.seams) {
    hash.update(`\0${seam.from}:${seam.to}:${seam.candidates.length}:${seam.candidatesStale ? 1 : 0}:${seam.approved?.sha256 ?? ""}`);
  }
  return hash.digest("hex");
}

export function currentProjectRevision(projectDir: string): string {
  return approvedRevisionDigest(projectDir);
}

export function actionTargets(action: BlueprintTypedAction): Array<
  { kind: "scene"; sectionId: string } | { kind: "transition"; from: string; to: string }
> {
  if (action.kind === "scene") return [{ kind: "scene", sectionId: action.sectionId }];
  if (action.kind === "transition") return [{ kind: "transition", from: action.from, to: action.to }];
  return action.targets;
}

function parseMode(value: string | undefined): BlueprintMode {
  if (value === "quick" || value === "studio" || value === "cinematic") return value;
  throw new BlueprintError("Choose Quick, Studio, or Cinematic.");
}

function parseResolution(value: string | undefined): TransitionResolution {
  if (value === "480p" || value === "720p") return value;
  throw new BlueprintError("Transition resolution must be 480p or 720p.");
}

function parseVariants(value: string | number | undefined): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) throw new BlueprintError("Name the output count for this draw.");
  return parsed;
}

function parseTargets(raw: string): Array<{ kind: "scene"; sectionId: string } | { kind: "transition"; from: string; to: string }> {
  const parts = raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
  return parts.map((part) => {
    if (part.startsWith("scene:")) {
      const sectionId = part.slice("scene:".length).trim();
      if (sectionId === "") throw new BlueprintError("Name the section to draw.");
      return { kind: "scene" as const, sectionId };
    }
    if (part.startsWith("transition:")) {
      const rest = part.slice("transition:".length);
      const split = rest.indexOf(":");
      if (split <= 0) throw new BlueprintError("Name both ends of the transition.");
      return { kind: "transition" as const, from: rest.slice(0, split), to: rest.slice(split + 1) };
    }
    throw new BlueprintError("That batch target is not a scene or a transition.");
  });
}

function targetKey(target: { kind: "scene"; sectionId: string } | { kind: "transition"; from: string; to: string }): string {
  return target.kind === "scene" ? `scene:${target.sectionId}` : `transition:${target.from}:${target.to}`;
}

export function encodeBatchTargets(action: BlueprintTypedAction): string {
  if (action.kind !== "batch") return "";
  return action.targets.map(targetKey).join(",");
}
