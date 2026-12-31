/**
 * Per-section background choice. The desk UI writes this file later.
 * The chat build reads it and copies the chosen file into public/sections.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const SECTION_MEDIA_REL = ".hitchhiker/section-media.json";

export interface SectionMediaChoice {
  kind: "image" | "video";
  file: string;
}

export type SectionMediaMap = Record<string, SectionMediaChoice>;

export function readSectionMedia(projectDir: string): SectionMediaMap {
  const file = path.join(projectDir, SECTION_MEDIA_REL);
  if (!existsSync(file)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: SectionMediaMap = {};
    for (const [sectionId, value] of Object.entries(parsed as Record<string, unknown>)) {
      const choice = asChoice(value);
      if (sectionId.trim() === "" || choice === null) continue;
      out[sectionId] = choice;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeSectionMedia(projectDir: string, choices: SectionMediaMap): SectionMediaMap {
  const clean: SectionMediaMap = {};
  for (const [sectionId, value] of Object.entries(choices)) {
    const choice = asChoice(value);
    if (sectionId.trim() === "" || choice === null) continue;
    clean[sectionId] = choice;
  }
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, SECTION_MEDIA_REL), `${JSON.stringify(clean, null, 2)}\n`, "utf8");
  return clean;
}

function asChoice(value: unknown): SectionMediaChoice | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const kind = record.kind === "video" ? "video" : record.kind === "image" ? "image" : null;
  const file = typeof record.file === "string" ? record.file.replaceAll("\\", "/").replace(/^\.\//, "").trim() : "";
  if (kind === null || file === "" || file.startsWith("/") || file.split("/").includes("..")) return null;
  return { kind, file };
}
