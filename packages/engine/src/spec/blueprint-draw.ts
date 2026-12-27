/**
 * Desk and CLI entry for paid blueprint draws.
 * Assets load by file URL so the engine package does not depend on assets.
 * Tests inject fetch and a key. A missing key is a plain refusal.
 */

import { pathToFileURL } from "node:url";
import { packagedModule } from "../packaged-dir.ts";
import type { TransitionResolution } from "./scene-blueprints.ts";

export interface BlueprintDrawDeps {
  key?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  env?: Record<string, string | undefined>;
  confirmed?: boolean;
  sceneOptions?: number;
  resolution?: TransitionResolution;
  sectionId?: string;
  from?: string;
  to?: string;
}

export interface BlueprintQuoteView {
  usd: number;
  lines: string[];
  confirm: string;
}

interface DrawModule {
  quoteSceneBatch(projectDir: string, options?: { sceneOptions?: number; sectionId?: string }): BlueprintQuoteView;
  quoteTransitionBatch(
    projectDir: string,
    options?: { resolution?: TransitionResolution; from?: string; to?: string },
  ): BlueprintQuoteView;
  quoteSceneTweak(projectDir: string, sectionId: string, candidateFile: string): BlueprintQuoteView;
  generateSceneBatch(projectDir: string, deps?: BlueprintDrawDeps): Promise<unknown>;
  generateTransitionBatch(projectDir: string, deps?: BlueprintDrawDeps): Promise<unknown>;
  tweakSceneOption(
    projectDir: string,
    sectionId: string,
    candidateFile: string,
    feedback: string,
    deps?: BlueprintDrawDeps,
  ): Promise<string>;
}

export async function quoteBlueprintScenes(
  projectDir: string,
  options: { sceneOptions?: number; sectionId?: string } = {},
): Promise<BlueprintQuoteView> {
  const draw = await loadDraw();
  return draw.quoteSceneBatch(projectDir, options);
}

export async function quoteBlueprintTransitions(
  projectDir: string,
  options: { resolution?: TransitionResolution; from?: string; to?: string } = {},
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

export async function drawBlueprintScenes(projectDir: string, deps: BlueprintDrawDeps = {}): Promise<unknown> {
  const draw = await loadDraw();
  return draw.generateSceneBatch(projectDir, deps);
}

export async function drawBlueprintTransitions(projectDir: string, deps: BlueprintDrawDeps = {}): Promise<unknown> {
  const draw = await loadDraw();
  return draw.generateTransitionBatch(projectDir, deps);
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
    typeof mod.tweakSceneOption !== "function"
  ) {
    throw new Error("The Imagine blueprint modules did not load.");
  }
  return mod as DrawModule;
}
