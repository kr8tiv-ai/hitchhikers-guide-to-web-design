/**
 * Ordered section lineup for Imagine scene blueprints.
 * sections.md is the editable file. Structured state is derived from it.
 * The first section is the hero. Later Imagine calls use that locked hero.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { listPrimaryPages } from "./page-renders.ts";
import { slugify } from "./reference-shots.ts";

export const SECTION_LINEUP_REL = "sections.md";

export interface LineupSection {
  id: string;
  title: string;
  purpose: string;
}

export class SectionLineupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SectionLineupError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

const SECTION_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isSafeSectionId(value: string): boolean {
  return SECTION_ID.test(value);
}

export function readSectionLineup(projectDir: string): LineupSection[] {
  const file = path.join(projectDir, SECTION_LINEUP_REL);
  if (!existsSync(file)) return [];
  return parseSectionLineup(readFileSync(file, "utf8"));
}

export function parseSectionLineup(markdown: string): LineupSection[] {
  const sections: LineupSection[] = [];
  const seen = new Set<string>();
  let current: LineupSection | null = null;
  for (const raw of markdown.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(raw);
    if (heading !== null) {
      if (current !== null) sections.push(finishSection(current, seen));
      const token = (heading[1] ?? "").trim();
      const id = slugify(token);
      current = { id, title: token, purpose: "" };
      continue;
    }
    if (current === null) continue;
    const title = /^title:\s*(.+?)\s*$/i.exec(raw);
    if (title !== null) {
      current.title = (title[1] ?? "").trim() || current.title;
      continue;
    }
    const purpose = /^purpose:\s*(.+?)\s*$/i.exec(raw);
    if (purpose !== null) {
      current.purpose = (purpose[1] ?? "").trim();
    }
  }
  if (current !== null) sections.push(finishSection(current, seen));
  return sections;
}

export function renderSectionLineup(sections: readonly LineupSection[]): string {
  const lines = [
    "# Section lineup",
    "",
    "Edit this list before Imagine draws. Order is the scroll order.",
    "The first section is the hero. Lock DESIGN.md before any paid draw.",
    "",
  ];
  for (const section of sections) {
    lines.push(`## ${section.id}`, "", `title: ${section.title}`, `purpose: ${section.purpose}`, "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function writeSectionLineup(projectDir: string, sections: readonly LineupSection[]): LineupSection[] {
  const clean = sections.map((section, index) => cleanSection(section, index));
  assertUnique(clean);
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(path.join(projectDir, SECTION_LINEUP_REL), renderSectionLineup(clean), "utf8");
  return clean;
}

/** Seed from the home sitemap when sections.md is missing. Does not overwrite an edit. */
export function ensureSectionLineup(projectDir: string): LineupSection[] {
  const existing = readSectionLineup(projectDir);
  if (existing.length > 0) return existing;
  const seeded = seedFromSitemap(projectDir);
  if (seeded.length === 0) return [];
  return writeSectionLineup(projectDir, seeded);
}

export function seedFromSitemap(projectDir: string): LineupSection[] {
  const pages = listPrimaryPages(projectDir);
  const home = pages.find((page) => page.route === "/") ?? pages[0];
  if (home === undefined) return [];
  const names = home.sections.length > 0 ? home.sections : [home.title || "Hero"];
  const used = new Set<string>();
  return names.map((name, index) => {
    let id = slugify(name) || `section-${index + 1}`;
    if (index === 0 && (id === "" || id === "home")) id = "hero";
    let unique = id;
    let n = 2;
    while (used.has(unique)) {
      unique = `${id}-${n}`;
      n += 1;
    }
    used.add(unique);
    return {
      id: unique,
      title: name.trim() === "" ? unique : name.trim(),
      purpose: index === 0 ? "Open the visit." : `Carry the visitor through ${name.trim() || unique}.`,
    };
  });
}

export function moveLineupSection(projectDir: string, id: string, direction: "up" | "down"): LineupSection[] {
  const sections = ensureSectionLineup(projectDir);
  const index = sections.findIndex((section) => section.id === id);
  if (index < 0) throw new SectionLineupError("That section is not in the lineup.");
  const swap = direction === "up" ? index - 1 : index + 1;
  if (swap < 0 || swap >= sections.length) return sections;
  const next = [...sections];
  const current = next[index];
  const other = next[swap];
  if (current === undefined || other === undefined) return sections;
  next[index] = other;
  next[swap] = current;
  return writeSectionLineup(projectDir, next);
}

export function upsertLineupSection(projectDir: string, section: LineupSection): LineupSection[] {
  const sections = ensureSectionLineup(projectDir);
  const clean = cleanSection(section, sections.length);
  const index = sections.findIndex((item) => item.id === clean.id);
  const next = [...sections];
  if (index < 0) next.push(clean);
  else next[index] = clean;
  return writeSectionLineup(projectDir, next);
}

export function removeLineupSection(projectDir: string, id: string): LineupSection[] {
  const sections = ensureSectionLineup(projectDir);
  const next = sections.filter((section) => section.id !== id);
  if (next.length === sections.length) throw new SectionLineupError("That section is not in the lineup.");
  if (next.length === 0) throw new SectionLineupError("The lineup needs at least one section.");
  return writeSectionLineup(projectDir, next);
}

function finishSection(section: LineupSection, seen: Set<string>): LineupSection {
  const clean = cleanSection(section, seen.size);
  if (seen.has(clean.id)) throw new SectionLineupError(`Section id ${clean.id} is listed twice.`);
  seen.add(clean.id);
  return clean;
}

function cleanSection(section: LineupSection, index: number): LineupSection {
  const id = slugify(section.id);
  if (!isSafeSectionId(id)) {
    throw new SectionLineupError(`Section ${index + 1} needs a short id of letters, numbers, and hyphens.`);
  }
  const title = section.title.trim() === "" ? id : section.title.trim();
  return { id, title, purpose: section.purpose.trim() };
}

function assertUnique(sections: readonly LineupSection[]): void {
  const seen = new Set<string>();
  for (const section of sections) {
    if (seen.has(section.id)) throw new SectionLineupError(`Section id ${section.id} is listed twice.`);
    seen.add(section.id);
  }
  if (sections.length === 0) throw new SectionLineupError("The lineup needs at least one section.");
}
