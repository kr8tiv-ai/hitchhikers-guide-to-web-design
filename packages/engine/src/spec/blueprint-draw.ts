/**
 * Desk and CLI entry for paid blueprint draws.
 * Assets load by file URL so the engine package does not depend on assets.
 * Tests inject fetch and a key. A missing key is a plain refusal.
 */

import { pathToFileURL } from "node:url";
import { packagedModule } from "../packaged-dir.ts";
import type { SpawnLike } from "../ai/grok-cli.ts";
import type { BlueprintMode, BlueprintTypedAction, TransitionResolution } from "./scene-blueprints.ts";
import type { BlueprintOperationPlan } from "./generation-plan-types.ts";

export interface BlueprintDrawDeps {
  key?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  env?: Record<string, string | undefined>;
  confirmed?: boolean;
  /** Explicit paid API choice for this operation. Separate from a subscription yes. */
  paidConfirmed?: boolean;
  sceneOptions?: number;
  resolution?: TransitionResolution;
  sectionId?: string;
  from?: string;
  to?: string;
  explore?: boolean;
  mode?: BlueprintMode;
  spawn?: SpawnLike;
  browserDriver?: {
    submitStill(prompt: string): Promise<{ bytes: Uint8Array } | { handsBack: string }>;
    submitVideo?(prompt: string): Promise<{ bytes: Uint8Array } | { handsBack: string }>;
  };
}

export interface BlueprintQuoteView {
  usd: number;
  lines: string[];
  confirm: string;
}

interface DrawModule {
  quoteSceneBatch(
    projectDir: string,
    options?: { sceneOptions?: number; sectionId?: string; explore?: boolean },
  ): BlueprintQuoteView;
  quoteTransitionBatch(
    projectDir: string,
    options?: { resolution?: TransitionResolution; from?: string; to?: string; explore?: boolean },
  ): BlueprintQuoteView;
  quoteSceneTweak(projectDir: string, sectionId: string, candidateFile: string): BlueprintQuoteView;
  generateSceneBatch(projectDir: string, deps?: BlueprintDrawDeps): Promise<unknown>;
  generateTransitionBatch(projectDir: string, deps?: BlueprintDrawDeps): Promise<unknown>;
  reportImagineCapabilities?(
    projectDir: string,
    deps?: BlueprintDrawDeps,
  ): Promise<{ provider: string; detail: string; paid: boolean; lastFrame: boolean }>;
  tweakSceneOption(
    projectDir: string,
    sectionId: string,
    candidateFile: string,
    feedback: string,
    deps?: BlueprintDrawDeps,
  ): Promise<string>;
  generateAmbientAsset(
    projectDir: string,
    sectionId: string,
    deps?: BlueprintDrawDeps,
  ): Promise<{ file: string; sha256: string }>;
  planBlueprintGeneration(
    projectDir: string,
    action: BlueprintTypedAction,
    options?: { explore?: boolean; sceneOptions?: number },
  ): BlueprintOperationPlan;
  importSceneGlbAsset(
    projectDir: string,
    sectionId: string,
    sourceAbsPath: string,
  ): Promise<{ file: string; sha256: string; triangles: number }>;
}

export async function quoteBlueprintScenes(
  projectDir: string,
  options: { sceneOptions?: number; sectionId?: string; explore?: boolean } = {},
): Promise<BlueprintQuoteView> {
  const draw = await loadDraw();
  return draw.quoteSceneBatch(projectDir, options);
}

export async function quoteBlueprintTransitions(
  projectDir: string,
  options: { resolution?: TransitionResolution; from?: string; to?: string; explore?: boolean } = {},
): Promise<BlueprintQuoteView> {
  const draw = await loadDraw();
  return draw.quoteTransitionBatch(projectDir, options);
}

export async function quoteBlueprintTweak(
  projectDir: string,
  sectionId: string,
  candidateFile: string,
): Promise<BlueprintQuoteView> {
  const draw = await loadDraw();
  return draw.quoteSceneTweak(projectDir, sectionId, candidateFile);
}

export async function planBlueprintGeneration(
  projectDir: string,
  action: BlueprintTypedAction,
  options: { explore?: boolean; sceneOptions?: number } = {},
): Promise<BlueprintOperationPlan> {
  const draw = await loadDraw();
  return draw.planBlueprintGeneration(projectDir, action, options);
}

export async function drawBlueprintScenes(projectDir: string, deps: BlueprintDrawDeps = {}): Promise<unknown> {
  const draw = await loadDraw();
  return draw.generateSceneBatch(projectDir, deps);
}

export async function drawBlueprintTransitions(projectDir: string, deps: BlueprintDrawDeps = {}): Promise<unknown> {
  const draw = await loadDraw();
  return draw.generateTransitionBatch(projectDir, deps);
}

export async function reportBlueprintCapabilities(
  projectDir: string,
  deps: BlueprintDrawDeps = {},
): Promise<{ provider: string; detail: string; paid: boolean; lastFrame: boolean }> {
  const draw = await loadDraw();
  if (typeof draw.reportImagineCapabilities !== "function") {
    return {
      provider: "none",
      detail: "Signed-in Grok CLI. Paid API generation stays off until you choose it.",
      paid: false,
      lastFrame: false,
    };
  }
  return draw.reportImagineCapabilities(projectDir, deps);
}

export async function generateBlueprintAmbient(
  projectDir: string,
  sectionId: string,
  deps: BlueprintDrawDeps = {},
): Promise<{ file: string; sha256: string }> {
  const draw = await loadDraw();
  return draw.generateAmbientAsset(projectDir, sectionId, deps);
}

export async function importBlueprintGlb(
  projectDir: string,
  sectionId: string,
  sourceAbsPath: string,
): Promise<{ file: string; sha256: string; triangles: number }> {
  const draw = await loadDraw();
  return draw.importSceneGlbAsset(projectDir, sectionId, sourceAbsPath);
}

export async function tweakBlueprintScene(
  projectDir: string,
  sectionId: string,
  candidateFile: string,
  feedback: string,
  deps: BlueprintDrawDeps = {},
): Promise<string> {
  const draw = await loadDraw();
  return draw.tweakSceneOption(projectDir, sectionId, candidateFile, feedback, deps);
}

async function loadDraw(): Promise<DrawModule> {
  const href = pathToFileURL(packagedModule("assets", "src/blueprint-generate.ts")).href;
  const mod = (await import(href)) as Partial<DrawModule>;
  if (
    typeof mod.quoteSceneBatch !== "function" ||
    typeof mod.quoteTransitionBatch !== "function" ||
    typeof mod.quoteSceneTweak !== "function" ||
    typeof mod.generateSceneBatch !== "function" ||
    typeof mod.generateTransitionBatch !== "function" ||
    typeof mod.tweakSceneOption !== "function" ||
    typeof mod.generateAmbientAsset !== "function" ||
    typeof mod.importSceneGlbAsset !== "function" ||
    typeof mod.planBlueprintGeneration !== "function"
  ) {
    throw new Error("The Imagine blueprint modules did not load.");
  }
  return mod as DrawModule;
}
