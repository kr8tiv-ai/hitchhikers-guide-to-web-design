/**
 * One operation plan per typed Imagine action.
 * Variants are classified once. Paid quotes use prices.ts for new work only.
 * Cached work uses the same fingerprint checks as the draw itself.
 */

import { existsSync, readFileSync } from "node:fs";
import {
  BlueprintError,
  TRANSITION_SECONDS,
  actionTargets,
  approvedRevisionDigest,
  blueprintActionDigest,
  blueprintActionLabel,
  findSceneCandidateRel,
  paidApiOptedIn,
  readBlueprints,
  sceneApprovalHolds,
  sceneCacheHit,
  sceneCacheRel,
  sceneDrawCount,
  sceneInputHash,
  sceneSourcesFor,
  seamCacheHit,
  transitionCandidateRel,
  transitionDrawCount,
  transitionInputHash,
  transitionMotionKey,
  validateBlueprintAction,
  type BlueprintOperationPlan,
  type BlueprintTypedAction,
  type TransitionResolution,
} from "@hitchhiker/engine";
import { scenePrompt, seamBlueprintPrompt } from "./blueprint-prompts.ts";
import { generationFile, type GenerationRecord, type GenerationStatus } from "./generation-state.ts";
import {
  absFromRel,
  cacheRecordAllowsReuse,
  canReuseSlot,
  generationFingerprint,
  planningProviderName,
} from "./generation-reuse.ts";

import { quote, quoteEdit, stillImageUsd } from "./prices.ts";

const SCENE_MODEL = "grok-imagine-image" as const;
const TRANSITION_MODEL = "grok-imagine-video-1.5" as const;

export type VariantWork = "blocked" | "cached" | "pending" | "recoverable" | "needs-review" | "new";

export interface PlannedVariant {
  assetId: string;
  target: { kind: "scene"; sectionId: string } | { kind: "transition"; from: string; to: string };
  index: number;
  work: VariantWork;
  usd: number;
}

export type { BlueprintOperationPlan } from "@hitchhiker/engine";

const IN_PROGRESS: readonly GenerationStatus[] = ["queued", "reserved", "submitted", "generating", "downloading"];

export function planBlueprintGeneration(
  projectDir: string,
  action: BlueprintTypedAction,
  options: { explore?: boolean; sceneOptions?: number } = {},
): BlueprintOperationPlan {
  validateBlueprintAction(projectDir, action);
  const paid = paidApiOptedIn(projectDir);
  const records = readGenerationRecords(projectDir);
  const operations: PlannedVariant[] = [];
  for (const target of actionTargets(action)) {
    if (target.kind === "scene") {
      operations.push(
        ...planSceneVariants(projectDir, target.sectionId, records, paid, options.explore === true, options.sceneOptions),
      );
    } else {
      operations.push(
        ...planSeamVariants(
          projectDir,
          target.from,
          target.to,
          records,
          paid,
          options.explore === true,
          action.resolution,
        ),
      );
    }
  }
  const newOps = operations.filter((item) => item.work === "new");
  const micros = newOps.reduce((sum, item) => sum + Math.round(item.usd * 1_000_000), 0);
  const usd = paid ? micros / 1_000_000 : 0;
  const outputCount = operations.length;
  const costLine = paid
    ? `Estimated API cost: $${usd.toFixed(2)}. ${outputCount} output${outputCount === 1 ? "" : "s"}, ${newOps.length} new`
    : `$0 API cost (Grok subscription), ${outputCount} output${outputCount === 1 ? "" : "s"}`;
  return {
    action,
    operations,
    outputCount,
    newCount: newOps.length,
    usd,
    costLine,
    label: blueprintActionLabel(projectDir, action),
    digest: `${blueprintActionDigest(projectDir, action)}:${operations.map((item) => `${item.assetId}:${item.work}`).join(",")}`,
    revision: approvedRevisionDigest(projectDir),
  };
}

function planSceneVariants(
  projectDir: string,
  sectionId: string,
  records: GenerationRecord[],
  paid: boolean,
  explore: boolean,
  sceneOptions?: number,
): PlannedVariant[] {
  const doc = readBlueprints(projectDir);
  const section = doc.sections.find((item) => item.id === sectionId);
  const hero = doc.sections[0];
  const count = sceneOptions ?? sceneDrawCount(projectDir, sectionId, explore);
  const sources = sceneSourcesFor(projectDir, sectionId);
  const unit =
    sources.length === 0
      ? stillImageUsd(SCENE_MODEL, "default")
      : quoteEdit({
          kind: "edit",
          model: SCENE_MODEL,
          resolution: "default",
          prompt: "scene",
          count: 1,
          sources: sources.length,
        }).usd;
  const prompt = section === undefined ? "" : scenePrompt(projectDir, sectionId);
  const motionKey = transitionMotionKey(doc.transitionMotion);
  const planned: PlannedVariant[] = [];
  for (let index = 1; index <= count; index += 1) {
    const assetId = `scene:${sectionId}:${index}`;
    const saved = records.find((item) => item.assetId === assetId);
    const provider = slotProvider(projectDir, saved);
    let work: VariantWork = "new";
    if (section === undefined) work = "blocked";
    else if (hero !== undefined && section.id !== hero.id && !sceneApprovalHolds(projectDir, hero)) work = "blocked";
    else if (saved?.status === "needs-review") work = "needs-review";
    else {
      const cachedRel = sceneCacheRel(projectDir, sectionId, index);
      const existingRel =
        cachedRel !== "" && existsSync(absFromRel(projectDir, cachedRel))
          ? cachedRel
          : findSceneCandidateRel(projectDir, sectionId, index);
      const rel = existingRel ?? "";
      const inputHash = sceneInputHash({
        projectDir,
        mode: doc.mode,
        model: SCENE_MODEL,
        prompt,
        sources,
        index,
        motionKey,
      });
      const fingerprint = generationFingerprint(inputHash, provider, "image");
      const completedRel = saved?.status === "completed" && saved.file !== "" ? saved.file : rel;
      const hitRel = cachedRel !== "" ? cachedRel : completedRel;
      const cacheOk =
        sceneCacheHit(projectDir, sectionId, index, inputHash, rel) &&
        cacheRecordAllowsReuse(saved, fingerprint, provider);
      if (canReuseSlot(projectDir, saved, hitRel, inputHash, fingerprint, provider, "image", cacheOk)) work = "cached";
      else if (saved !== undefined && IN_PROGRESS.includes(saved.status)) work = saved.requestId !== "" ? "recoverable" : "pending";
      else if (saved?.status === "failed") work = "recoverable";
    }
    planned.push({
      assetId,
      target: { kind: "scene", sectionId },
      index,
      work,
      usd: paid && work === "new" ? unit : 0,
    });
  }
  return planned;
}

function planSeamVariants(
  projectDir: string,
  from: string,
  to: string,
  records: GenerationRecord[],
  paid: boolean,
  explore: boolean,
  resolution: TransitionResolution,
): PlannedVariant[] {
  const doc = readBlueprints(projectDir);
  const left = doc.sections.find((section) => section.id === from);
  const right = doc.sections.find((section) => section.id === to);
  const seam = doc.seams.find((item) => item.from === from && item.to === to);
  const clips = transitionDrawCount(projectDir, explore);
  const unit = quote({
    kind: "video",
    model: TRANSITION_MODEL,
    resolution,
    seconds: TRANSITION_SECONDS,
    prompt: "seam",
    inputs: 2,
  }).usd;
  const ready = left?.approved !== undefined && right?.approved !== undefined;
  const prompt = ready ? seamBlueprintPrompt(projectDir, from, to) : "";
  const planned: PlannedVariant[] = [];
  for (let index = 1; index <= clips; index += 1) {
    const assetId = `seam:${from}:${to}:${index}`;
    const saved = records.find((item) => item.assetId === assetId);
    const provider = slotProvider(projectDir, saved);
    let work: VariantWork = "new";
    if (left === undefined || right === undefined || seam === undefined) work = "blocked";
    else if (!sceneApprovalHolds(projectDir, left) || !sceneApprovalHolds(projectDir, right)) work = "blocked";
    else if (saved?.status === "needs-review") work = "needs-review";
    else if (left.approved === undefined || right.approved === undefined) work = "blocked";
    else {
      const rel = transitionCandidateRel(from, to, index);
      const inputHash = transitionInputHash({
        projectDir,
        mode: doc.mode,
        model: TRANSITION_MODEL,
        prompt,
        fromFile: left.approved.file,
        toFile: right.approved.file,
        fromSha: left.approved.sha256,
        toSha: right.approved.sha256,
        resolution,
        index,
        motionKey: transitionMotionKey(doc.transitionMotion, seam.motion),
      });
      const fingerprint = generationFingerprint(inputHash, provider, "video");
      const cacheOk =
        seamCacheHit(projectDir, from, to, index, inputHash, rel) &&
        cacheRecordAllowsReuse(saved, fingerprint, provider);
      if (canReuseSlot(projectDir, saved, rel, inputHash, fingerprint, provider, "video", cacheOk)) work = "cached";
      else if (saved !== undefined && IN_PROGRESS.includes(saved.status)) work = saved.requestId !== "" ? "recoverable" : "pending";
      else if (saved?.status === "failed") work = "recoverable";
    }
    planned.push({
      assetId,
      target: { kind: "transition", from, to },
      index,
      work,
      usd: paid && work === "new" ? unit : 0,
    });
  }
  return planned;
}

function slotProvider(projectDir: string, saved: GenerationRecord | undefined): string {
  if (paidApiOptedIn(projectDir)) return "api";
  if (saved?.provider === "browser" || saved?.provider === "grok-cli") return saved.provider;
  return planningProviderName(projectDir);
}

function readGenerationRecords(projectDir: string): GenerationRecord[] {
  const file = generationFile(projectDir);
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { assets?: GenerationRecord[] };
    return Array.isArray(raw.assets) ? raw.assets : [];
  } catch {
    return [];
  }
}

export function quoteFromPlan(plan: BlueprintOperationPlan): { usd: number; lines: string[]; confirm: string } {
  if (plan.operations.some((item) => item.work === "needs-review")) {
    throw new BlueprintError(
      "This Imagine submission needs review. The request may already have been sent. Nothing was submitted again.",
    );
  }
  const lines = [plan.costLine, ...plan.operations.map((item) => `${item.assetId}: ${item.work}`)];
  return {
    usd: plan.usd,
    lines,
    confirm: plan.usd > 0 ? `This draw costs about $${plan.usd.toFixed(2)}. Pass --yes to spend.` : "Pass --yes to draw.",
  };
}
