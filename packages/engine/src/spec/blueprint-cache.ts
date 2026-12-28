/**
 * Content-hash cache for blueprint scenes, motion clips, transition
 * previews, and exported build specifications.
 * Cache metadata lives under .hitchhiker and reference cache folders.
 * Owner uploads and approved candidates are never deleted or rewritten here.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sha256File } from "./reference-shots.ts";
import { visualIdentityHash } from "./visual-identity.ts";

export const BLUEPRINT_CACHE_REL = ".hitchhiker/blueprint-cache.json";
export const PROMPT_TEMPLATE_VERSION = "blueprint-prompt-v5";
export const MOTION_PROMPT_TEMPLATE_VERSION = "motion-prompt-v3";

export interface SceneCacheEntry {
  hash: string;
  file: string;
}

export type SceneCacheValue = string | SceneCacheEntry;

export interface BlueprintCacheFile {
  version: 1;
  exportHash: string;
  scenes: Record<string, SceneCacheValue>;
  seams: Record<string, string>;
  motion: Record<string, string>;
}

export function hashBlueprintInput(parts: readonly string[]): string {
  const hash = createHash("sha256");
  for (const part of parts) {
    hash.update(part);
    hash.update("\0");
  }
  return hash.digest("hex");
}

export function fileContentHash(projectDir: string, rel: string): string {
  if (rel.trim() === "") return "";
  const abs = path.join(projectDir, ...rel.split("/"));
  if (!existsSync(abs)) return "";
  try {
    return sha256File(abs);
  } catch {
    return "";
  }
}

export function providerSettingsKey(projectDir: string): string {
  const file = path.join(projectDir, ".hitchhiker", "assets", "media.json");
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as {
      api?: unknown;
      browser?: unknown;
      order?: unknown;
    };
    const order = Array.isArray(raw.order) ? raw.order.filter((item) => typeof item === "string").join(",") : "grok-cli,browser,api";
    return `browser:${raw.browser === true ? "1" : "0"}|api:${raw.api === true ? "1" : "0"}|order:${order}`;
  } catch {
    return "browser:0|api:0|order:grok-cli,browser,api";
  }
}

export function paidApiOptedIn(projectDir: string): boolean {
  const file = path.join(projectDir, ".hitchhiker", "assets", "media.json");
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { api?: unknown };
    return raw.api === true;
  } catch {
    return false;
  }
}

export function readBlueprintCache(projectDir: string): BlueprintCacheFile {
  const file = path.join(projectDir, BLUEPRINT_CACHE_REL);
  if (!existsSync(file)) return emptyCache();
  try {
    return parseCache(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return emptyCache();
  }
}

export function writeBlueprintCache(projectDir: string, cache: BlueprintCacheFile): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, BLUEPRINT_CACHE_REL), `${JSON.stringify(cache, null, 2)}\n`, "utf8");
}

export function rememberSceneCache(
  projectDir: string,
  sectionId: string,
  index: number,
  inputHash: string,
  file = "",
): void {
  const cache = readBlueprintCache(projectDir);
  cache.scenes[sceneCacheKey(sectionId, index)] = file.trim() === "" ? inputHash : { hash: inputHash, file };
  writeBlueprintCache(projectDir, cache);
}

export function sceneCacheRel(projectDir: string, sectionId: string, index: number): string {
  const entry = readBlueprintCache(projectDir).scenes[sceneCacheKey(sectionId, index)];
  return sceneCacheFile(entry);
}

export function rememberSeamCache(projectDir: string, from: string, to: string, index: number, inputHash: string): void {
  const cache = readBlueprintCache(projectDir);
  cache.seams[seamCacheKey(from, to, index)] = inputHash;
  writeBlueprintCache(projectDir, cache);
}

export function rememberMotionCache(projectDir: string, key: string, inputHash: string): void {
  const cache = readBlueprintCache(projectDir);
  cache.motion[key] = inputHash;
  writeBlueprintCache(projectDir, cache);
}

export function rememberExportCache(projectDir: string, inputHash: string): void {
  const cache = readBlueprintCache(projectDir);
  cache.exportHash = inputHash;
  writeBlueprintCache(projectDir, cache);
}

export function sceneCacheHit(projectDir: string, sectionId: string, index: number, inputHash: string, rel: string): boolean {
  const cache = readBlueprintCache(projectDir);
  const entry = cache.scenes[sceneCacheKey(sectionId, index)];
  if (sceneCacheHash(entry) !== inputHash) return false;
  const cached = sceneCacheFile(entry);
  return fileReady(projectDir, cached !== "" ? cached : rel);
}

export function seamCacheHit(
  projectDir: string,
  from: string,
  to: string,
  index: number,
  inputHash: string,
  rel: string,
): boolean {
  const cache = readBlueprintCache(projectDir);
  if (cache.seams[seamCacheKey(from, to, index)] !== inputHash) return false;
  return fileReady(projectDir, rel);
}

export function motionCacheHit(projectDir: string, key: string, inputHash: string, rel: string): boolean {
  const cache = readBlueprintCache(projectDir);
  if (cache.motion[key] !== inputHash) return false;
  return fileReady(projectDir, rel);
}

export function exportCacheHolds(projectDir: string, inputHash: string): boolean {
  const cache = readBlueprintCache(projectDir);
  if (cache.exportHash === "" || cache.exportHash !== inputHash) return false;
  if (!fileReady(projectDir, "spec/SPEC.md")) return false;
  if (!fileReady(projectDir, "spec/DESIGN.md")) return false;
  if (!fileReady(projectDir, "spec/STACK.md")) return false;
  if (!fileReady(projectDir, "spec/LAYERS.json")) return false;
  if (!fileReady(projectDir, "spec/LAYERS.md")) return false;
  if (!lockedExportHashesHold(projectDir)) return false;
  return exportedPromptReady(projectDir);
}

export function sceneInputHash(input: {
  projectDir: string;
  mode: string;
  model: string;
  prompt: string;
  sources: readonly string[];
  index: number;
  motionKey?: string;
}): string {
  return hashBlueprintInput([
    PROMPT_TEMPLATE_VERSION,
    input.mode,
    input.model,
    input.prompt,
    visualIdentityHash(input.projectDir),
    providerSettingsKey(input.projectDir),
    input.motionKey ?? "",
    String(input.index),
    ...input.sources.map((rel) => `${rel}:${fileContentHash(input.projectDir, rel)}`),
  ]);
}

export function transitionInputHash(input: {
  projectDir: string;
  mode: string;
  model: string;
  prompt: string;
  fromFile: string;
  toFile: string;
  fromSha: string;
  toSha: string;
  resolution: string;
  index: number;
  motionKey?: string;
}): string {
  return hashBlueprintInput([
    PROMPT_TEMPLATE_VERSION,
    input.mode,
    input.model,
    input.prompt,
    input.fromFile,
    input.fromSha,
    input.toFile,
    input.toSha,
    input.resolution,
    visualIdentityHash(input.projectDir),
    providerSettingsKey(input.projectDir),
    input.motionKey ?? "",
    String(input.index),
  ]);
}

export function motionClipInputHash(input: {
  projectDir: string;
  prompt: string;
  sourceFile: string;
  model: string;
  seconds: number;
  resolution: string;
  mode: string;
}): string {
  return hashBlueprintInput([
    MOTION_PROMPT_TEMPLATE_VERSION,
    input.mode,
    input.model,
    input.prompt,
    input.sourceFile,
    fileContentHash(input.projectDir, input.sourceFile),
    String(input.seconds),
    input.resolution,
    visualIdentityHash(input.projectDir),
    providerSettingsKey(input.projectDir),
  ]);
}

export function ambientInputHash(input: {
  projectDir: string;
  sectionId: string;
  prompt: string;
  sourceFile: string;
  sourceSha: string;
  model: string;
  seconds: number;
  resolution: string;
  mode: string;
}): string {
  return hashBlueprintInput([
    MOTION_PROMPT_TEMPLATE_VERSION,
    "ambient",
    input.mode,
    input.model,
    input.sectionId,
    input.prompt,
    input.sourceFile,
    input.sourceSha,
    String(input.seconds),
    input.resolution,
    visualIdentityHash(input.projectDir),
    providerSettingsKey(input.projectDir),
  ]);
}

export function exportInputHash(input: {
  projectDir: string;
  mode: string;
  designSha: string;
  scenes: readonly { id: string; sha256: string }[];
  seams: readonly { from: string; to: string; sha256: string; kind: string; prompt?: string }[];
  layersHash?: string;
  motionKey?: string;
}): string {
  return hashBlueprintInput([
    PROMPT_TEMPLATE_VERSION,
    input.mode,
    input.designSha,
    visualIdentityHash(input.projectDir),
    providerSettingsKey(input.projectDir),
    input.layersHash ?? "",
    input.motionKey ?? "",
    ...input.scenes.map((scene) => `${scene.id}:${scene.sha256}`),
    ...input.seams.map((seam) => `${seam.from}>${seam.to}:${seam.kind}:${seam.sha256}:${seam.prompt ?? ""}`),
  ]);
}

/**
 * Drop cache keys for downstream artifacts. Files on disk stay put,
 * including owner uploads and approved candidates.
 */
export function invalidateBlueprintCache(
  projectDir: string,
  scope: { scenes?: readonly string[]; seams?: readonly string[]; motion?: boolean; exported?: boolean },
): BlueprintCacheFile {
  const cache = readBlueprintCache(projectDir);
  if (scope.scenes !== undefined) {
    for (const key of Object.keys(cache.scenes)) {
      if (scope.scenes.some((sectionId) => key.startsWith(`${sectionId}:`))) delete cache.scenes[key];
    }
  }
  if (scope.seams !== undefined) {
    for (const key of Object.keys(cache.seams)) {
      if (scope.seams.some((seam) => key.startsWith(`${seam}:`))) delete cache.seams[key];
    }
  }
  if (scope.motion === true) cache.motion = {};
  if (scope.exported === true) cache.exportHash = "";
  writeBlueprintCache(projectDir, cache);
  return cache;
}

export function sceneCacheKey(sectionId: string, index: number): string {
  return `${sectionId}:${index}`;
}

export function seamCacheKey(from: string, to: string, index: number): string {
  return `${from}-${to}:${index}`;
}

function fileReady(projectDir: string, rel: string): boolean {
  const abs = path.join(projectDir, ...rel.split("/"));
  if (!existsSync(abs)) return false;
  try {
    return readFileSync(abs).byteLength > 0;
  } catch {
    return false;
  }
}

function exportedPromptReady(projectDir: string): boolean {
  const dir = path.join(projectDir, "spec", "prompts");
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return false;
  }
  const prompts = names.filter((name) => name.endsWith(".md") && fileReady(projectDir, `spec/prompts/${name}`));
  if (prompts.length === 0) return false;
  const expected = expectedPromptCount(projectDir);
  return expected === 0 || prompts.length >= expected;
}

function expectedPromptCount(projectDir: string): number {
  const file = path.join(projectDir, ".hitchhiker", "blueprints.json");
  if (!existsSync(file)) return 0;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { sections?: unknown; seams?: unknown };
    const sections = Array.isArray(raw.sections) ? raw.sections.length : 0;
    const seams = Array.isArray(raw.seams) ? raw.seams.length : 0;
    return sections + seams;
  } catch {
    return 0;
  }
}

function lockedExportHashesHold(projectDir: string): boolean {
  const file = path.join(projectDir, ".hitchhiker", "blueprints.json");
  if (!existsSync(file)) return false;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as {
      sections?: { approved?: { file?: unknown; sha256?: unknown }; stale?: unknown }[];
      seams?: { approved?: { file?: unknown; sha256?: unknown }; stale?: unknown }[];
    };
    const sections = Array.isArray(raw.sections) ? raw.sections : [];
    const seams = Array.isArray(raw.seams) ? raw.seams : [];
    if (sections.length === 0) return false;
    for (const section of sections) {
      if (section.stale === true) return false;
      if (!approvalHashHolds(projectDir, section.approved)) return false;
    }
    for (const seam of seams) {
      if (seam.stale === true) return false;
      if (!approvalHashHolds(projectDir, seam.approved)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function approvalHashHolds(projectDir: string, approved: { file?: unknown; sha256?: unknown } | undefined): boolean {
  if (approved === undefined || typeof approved.file !== "string" || typeof approved.sha256 !== "string") return false;
  const abs = path.join(projectDir, ...approved.file.split("/"));
  if (!existsSync(abs)) return false;
  try {
    return sha256File(abs) === approved.sha256;
  } catch {
    return false;
  }
}

function emptyCache(): BlueprintCacheFile {
  return { version: 1, exportHash: "", scenes: {}, seams: {}, motion: {} };
}

function parseCache(raw: unknown): BlueprintCacheFile {
  const empty = emptyCache();
  if (!isRecord(raw) || raw.version !== 1) return empty;
  return {
    version: 1,
    exportHash: typeof raw.exportHash === "string" ? raw.exportHash : "",
    scenes: sceneMap(raw.scenes),
    seams: stringMap(raw.seams),
    motion: stringMap(raw.motion),
  };
}

function stringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const next: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") next[key] = item;
  }
  return next;
}

function sceneMap(value: unknown): Record<string, SceneCacheValue> {
  if (!isRecord(value)) return {};
  const next: Record<string, SceneCacheValue> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") {
      next[key] = item;
      continue;
    }
    if (isRecord(item) && typeof item.hash === "string" && typeof item.file === "string" && item.file.trim() !== "") {
      next[key] = { hash: item.hash, file: item.file };
    }
  }
  return next;
}

function sceneCacheHash(entry: SceneCacheValue | undefined): string {
  if (typeof entry === "string") return entry;
  if (entry !== undefined) return entry.hash;
  return "";
}

function sceneCacheFile(entry: SceneCacheValue | undefined): string {
  if (entry !== undefined && typeof entry !== "string") return entry.file;
  return "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
