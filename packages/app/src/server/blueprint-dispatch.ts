/**
 * Dispatch Imagine draws by typed action. Labels never choose the work.
 */

import {
  BlueprintError,
  actionTargets,
  blueprintNextAction,
  drawBlueprintScenes,
  drawBlueprintTransitions,
  parseBlueprintTypedAction,
  remainingSceneBatchAction,
  remainingSeamBatchAction,
  sceneAction,
  syncBlueprintLineup,
  transitionAction,
  validateBlueprintAction,
  type BlueprintDrawDeps,
  type BlueprintTypedAction,
} from "@hitchhiker/engine";
import { drawGuidedSampleScenes, drawGuidedSampleTransitions, isGuidedSampleProject } from "../guided-sample.ts";

export interface TypedDrawFields {
  kind?: string;
  sectionId?: string;
  from?: string;
  to?: string;
  targets?: string;
  mode?: string;
  variants?: string;
  resolution?: string;
  revision?: string;
  planDigest?: string;
  explore?: boolean;
}

export function resolveTypedDrawAction(
  projectDir: string,
  fields: TypedDrawFields,
  fallback: "next" | "scenes" | "transitions",
): BlueprintTypedAction {
  const submitted = parseBlueprintTypedAction({
    ...(fields.kind === undefined ? {} : { kind: fields.kind }),
    ...(fields.sectionId === undefined ? {} : { sectionId: fields.sectionId }),
    ...(fields.from === undefined ? {} : { from: fields.from }),
    ...(fields.to === undefined ? {} : { to: fields.to }),
    ...(fields.targets === undefined ? {} : { targets: fields.targets }),
    ...(fields.mode === undefined ? {} : { mode: fields.mode }),
    ...(fields.variants === undefined ? {} : { variants: fields.variants }),
    ...(fields.resolution === undefined ? {} : { resolution: fields.resolution }),
  });
  const action = submitted ?? fallbackAction(projectDir, fields, fallback);
  validateBlueprintAction(projectDir, action, {
    ...(fields.revision === undefined || fields.revision.trim() === "" ? {} : { revision: fields.revision }),
    ...(fields.planDigest === undefined || fields.planDigest.trim() === "" ? {} : { planDigest: fields.planDigest }),
  });
  return action;
}

export async function drawTypedBlueprintAction(
  projectDir: string,
  action: BlueprintTypedAction,
  options: { paid: boolean; explore?: boolean; imagine?: BlueprintDrawDeps },
): Promise<void> {
  const guided = isGuidedSampleProject(projectDir);
  if (guided && options.paid) {
    throw new BlueprintError("The guided sample stays on bundled stills. Paid API generation stays off.");
  }
  const explore = options.explore === true;
  for (const target of actionTargets(action)) {
    if (target.kind === "scene") {
      if (guided) {
        drawGuidedSampleScenes(projectDir, target.sectionId, explore);
      } else {
        await drawBlueprintScenes(projectDir, {
          ...(options.imagine ?? {}),
          sectionId: target.sectionId,
          ...(explore ? { explore: true } : {}),
        });
      }
      continue;
    }
    if (guided) {
      drawGuidedSampleTransitions(projectDir, target.from, target.to, explore);
    } else {
      await drawBlueprintTransitions(projectDir, {
        ...(options.imagine ?? {}),
        from: target.from,
        to: target.to,
        ...(explore ? { explore: true } : {}),
        ...(action.resolution === "480p" || action.resolution === "720p" ? { resolution: action.resolution } : {}),
      });
    }
  }
}

function fallbackAction(
  projectDir: string,
  fields: TypedDrawFields,
  fallback: "next" | "scenes" | "transitions",
): BlueprintTypedAction {
  const explore = fields.explore === true;
  if (fallback === "next") {
    const next = blueprintNextAction(projectDir);
    if (next.stage !== "imagine" || next.action === undefined) {
      throw new BlueprintError(next.detail);
    }
    return next.action;
  }
  if (fallback === "scenes") {
    const sectionId = (fields.sectionId ?? "").trim();
    if (sectionId !== "") return sceneAction(projectDir, sectionId, explore);
    const remaining = remainingSceneBatchAction(projectDir, explore);
    if (remaining !== null) return remaining;
    const hero = syncBlueprintLineup(projectDir).sections[0];
    if (hero === undefined) throw new BlueprintError("The lineup needs a hero section.");
    return sceneAction(projectDir, hero.id, explore);
  }
  const from = (fields.from ?? "").trim();
  const to = (fields.to ?? "").trim();
  const resolution = fields.resolution === "480p" || fields.resolution === "720p" ? fields.resolution : undefined;
  if (from !== "" && to !== "") return transitionAction(projectDir, from, to, explore, resolution);
  const remaining = remainingSeamBatchAction(projectDir, explore, resolution);
  if (remaining === null) throw new BlueprintError("Approve every scene before Imagine draws transitions.");
  return remaining;
}
