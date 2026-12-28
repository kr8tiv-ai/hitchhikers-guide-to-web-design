/**
 * Persistent visual identity extracted from the approved hero.
 * Later Imagine requests read this file so scenes, seams, and exports
 * keep the same art direction. Owner uploads are never rewritten here.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { samplePngPalette } from "../mood/analyze.ts";
import { designSectionBody, designTokenTree, type DesignTokenNode } from "./design-md-lint.ts";
import { sha256File } from "./reference-shots.ts";

export const VISUAL_IDENTITY_REL = ".hitchhiker/visual-identity.json";
export const VISUAL_IDENTITY_VERSION = 1;

export interface VisualIdentity {
  version: 1;
  sourceHeroFile: string;
  sourceHeroSha256: string;
  sourceCandidate: string;
  palette: string[];
  lighting: string;
  materials: string;
  camera: string;
  motion: string;
  texture: string;
  contrast: string;
  extractedAt: string;
  sha256: string;
}

export function readVisualIdentity(projectDir: string): VisualIdentity | null {
  const file = path.join(projectDir, VISUAL_IDENTITY_REL);
  if (!existsSync(file)) return null;
  try {
    return parseIdentity(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return null;
  }
}

export function visualIdentityHash(projectDir: string): string {
  const identity = readVisualIdentity(projectDir);
  if (identity === null) return "";
  const abs = path.join(projectDir, ...identity.sourceHeroFile.split("/"));
  if (!existsSync(abs)) return "";
  try {
    if (sha256File(abs) !== identity.sourceHeroSha256) return "";
  } catch {
    return "";
  }
  return identity.sha256;
}

export function visualIdentityHolds(projectDir: string): boolean {
  return visualIdentityHash(projectDir) !== "";
}

/**
 * Extract and persist identity from the locked hero.
 * A later reload reads the same file. A new hero approval rewrites it.
 */
export function persistVisualIdentity(
  projectDir: string,
  hero: { file: string; sha256: string; from: string },
  at = new Date().toISOString(),
): VisualIdentity {
  const identity = extractVisualIdentity(projectDir, hero, at);
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, VISUAL_IDENTITY_REL), `${JSON.stringify(identity, null, 2)}\n`, "utf8");
  return identity;
}

export function extractVisualIdentity(
  projectDir: string,
  hero: { file: string; sha256: string; from: string },
  at = new Date().toISOString(),
): VisualIdentity {
  const design = readDesign(projectDir);
  const heroAbs = path.join(projectDir, ...hero.file.split("/"));
  const sampled = existsSync(heroAbs) ? sampleHeroPalette(heroAbs) : [];
  const palette = uniqueHex([...designPalette(design), ...sampled]).slice(0, 8);
  const image = firstLine(designSectionBody(design, "Image direction") ?? "");
  const colors = firstLine(designSectionBody(design, "Colors") ?? "");
  const brand = firstLine(designSectionBody(design, "Brand idea") ?? "");
  const motion = firstLine(looseMotion(design));
  const draft: Omit<VisualIdentity, "sha256"> = {
    version: VISUAL_IDENTITY_VERSION,
    sourceHeroFile: hero.file,
    sourceHeroSha256: hero.sha256,
    sourceCandidate: hero.from,
    palette: palette.length > 0 ? palette : ["#1a1a1a", "#f4f1ea"],
    lighting: image === "" ? "Match the locked hero light." : image,
    materials: image === "" ? (brand === "" ? "Match the locked hero materials." : brand) : image,
    camera: "Desktop 16:9 first screen. Keep the locked hero framing.",
    motion: motion === "" ? "Keep the same pace as the locked hero." : motion,
    texture: image === "" ? "Match the locked hero surface and grain." : image,
    contrast: colors === "" ? "Keep the locked hero contrast." : colors,
    extractedAt: at,
  };
  return { ...draft, sha256: identityDigest(draft) };
}

export function visualIdentityPromptBlock(projectDir: string): string {
  const identity = readVisualIdentity(projectDir);
  if (identity === null || !visualIdentityHolds(projectDir)) return "";
  return [
    `Visual identity ${VISUAL_IDENTITY_REL} sha256:${identity.sha256}`,
    JSON.stringify(
      {
        palette: identity.palette,
        lighting: identity.lighting,
        materials: identity.materials,
        camera: identity.camera,
        motion: identity.motion,
        texture: identity.texture,
        contrast: identity.contrast,
        sourceHeroFile: identity.sourceHeroFile,
        sourceHeroSha256: identity.sourceHeroSha256,
        version: identity.version,
      },
      null,
      2,
    ),
    "Keep this palette, lighting, materials, camera, motion, texture, and contrast.",
  ].join("\n");
}

function identityDigest(identity: Omit<VisualIdentity, "sha256">): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        version: identity.version,
        sourceHeroFile: identity.sourceHeroFile,
        sourceHeroSha256: identity.sourceHeroSha256,
        sourceCandidate: identity.sourceCandidate,
        palette: identity.palette,
        lighting: identity.lighting,
        materials: identity.materials,
        camera: identity.camera,
        motion: identity.motion,
        texture: identity.texture,
        contrast: identity.contrast,
      }),
    )
    .digest("hex");
}

function parseIdentity(raw: unknown): VisualIdentity | null {
  if (!isRecord(raw) || raw.version !== VISUAL_IDENTITY_VERSION) return null;
  if (typeof raw.sourceHeroFile !== "string" || typeof raw.sourceHeroSha256 !== "string") return null;
  if (typeof raw.sha256 !== "string" || raw.sha256 === "") return null;
  const identity: VisualIdentity = {
    version: 1,
    sourceHeroFile: raw.sourceHeroFile,
    sourceHeroSha256: raw.sourceHeroSha256,
    sourceCandidate: typeof raw.sourceCandidate === "string" ? raw.sourceCandidate : "",
    palette: Array.isArray(raw.palette) ? raw.palette.filter((item) => typeof item === "string") : [],
    lighting: typeof raw.lighting === "string" ? raw.lighting : "",
    materials: typeof raw.materials === "string" ? raw.materials : "",
    camera: typeof raw.camera === "string" ? raw.camera : "",
    motion: typeof raw.motion === "string" ? raw.motion : "",
    texture: typeof raw.texture === "string" ? raw.texture : "",
    contrast: typeof raw.contrast === "string" ? raw.contrast : "",
    extractedAt: typeof raw.extractedAt === "string" ? raw.extractedAt : "",
    sha256: raw.sha256,
  };
  return identity;
}

function designPalette(markdown: string): string[] {
  const colors = asMap(designTokenTree(markdown).colors);
  const found: string[] = [];
  if (colors !== null) {
    for (const node of Object.values(colors)) {
      if (typeof node !== "string") continue;
      const hex = normalizeHex(node);
      if (hex !== null) found.push(hex);
    }
  }
  const body = `${designSectionBody(markdown, "Colors") ?? ""}\n${markdown}`;
  for (const match of body.matchAll(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)) {
    const hex = normalizeHex(match[0] ?? "");
    if (hex !== null) found.push(hex);
  }
  return uniqueHex(found);
}

function sampleHeroPalette(abs: string): string[] {
  try {
    return samplePngPalette(readFileSync(abs), 5);
  } catch {
    return [];
  }
}

function uniqueHex(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const value of values) {
    const hex = normalizeHex(value);
    if (hex === null || seen.has(hex)) continue;
    seen.add(hex);
    kept.push(hex);
  }
  return kept;
}

function normalizeHex(value: string): string | null {
  const trimmed = value.trim();
  const short = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (short?.[1] !== undefined) {
    const [r, g, b] = short[1].split("");
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  const full = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (full?.[1] === undefined) return null;
  return `#${full[1].toLowerCase()}`;
}

function looseMotion(markdown: string): string {
  const named = designSectionBody(markdown, "Motion") ?? designSectionBody(markdown, "Motion principles");
  if (named !== null && named.trim() !== "") return named;
  const match = /\n## Motion[^\n]*\n([\s\S]*?)(?=\n## |$)/.exec(markdown.replace(/\r\n/g, "\n"));
  return match?.[1] ?? "";
}

function firstLine(text: string): string {
  return text.trim().split(/\r?\n/).find((line) => line.trim() !== "")?.trim() ?? "";
}

function readDesign(projectDir: string): string {
  try {
    return readFileSync(path.join(projectDir, "DESIGN.md"), "utf8");
  } catch {
    return "";
  }
}

function asMap(node: DesignTokenNode | undefined): { [key: string]: DesignTokenNode } | null {
  if (node === undefined || typeof node === "string") return null;
  return node;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
