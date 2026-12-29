/**
 * Visible section-by-section design. Reuses the section lineup and stores
 * a picked option plus a transition on every seam.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readSectionLineup, writeSectionLineup, type LineupSection } from "./section-lineup.ts";

export const SECTION_FLOW_REL = ".hitchhiker/section-design.json";

export const SECTION_TRANSITIONS = [
  { id: "gentle-fade", label: "Gentle fade", caption: "One fades into the next" },
  { id: "slide-up", label: "Slide up", caption: "The next section rises" },
  { id: "slow-zoom", label: "Slow zoom", caption: "The photo eases closer" },
  { id: "none", label: "No transition", caption: "A clean cut" },
] as const;

export type SectionTransitionId = (typeof SECTION_TRANSITIONS)[number]["id"];

export interface SectionChoice {
  id: string;
  title: string;
  purpose: string;
  included: boolean;
}

export interface SectionOption {
  id: string;
  letter: string;
  title: string;
  caption: string;
  imageRel: string;
}

export interface SectionPick {
  sectionId: string;
  optionId: string;
  title: string;
}

export interface SeamPick {
  from: string;
  to: string;
  transition: SectionTransitionId;
}

export interface SectionFlowState {
  sections: SectionChoice[];
  designing: boolean;
  index: number;
  options: SectionOption[];
  picks: SectionPick[];
  seams: SeamPick[];
  awaitingTransition: boolean;
  useEverywhere: SectionTransitionId | null;
  built: boolean;
  stale: string[];
  changeNote: string;
}

export interface SectionAnswer {
  id: string;
  value?: string;
  text?: string;
}

export function emptySectionFlow(): SectionFlowState {
  return {
    sections: [],
    designing: false,
    index: 0,
    options: [],
    picks: [],
    seams: [],
    awaitingTransition: false,
    useEverywhere: null,
    built: false,
    stale: [],
    changeNote: "",
  };
}

export function readSectionFlow(projectDir: string): SectionFlowState {
  const file = path.join(projectDir, SECTION_FLOW_REL);
  if (!existsSync(file)) return emptySectionFlow();
  try {
    return parseFlow(JSON.parse(readFileSync(file, "utf8"))) ?? emptySectionFlow();
  } catch {
    return emptySectionFlow();
  }
}

export function writeSectionFlow(projectDir: string, state: SectionFlowState): SectionFlowState {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, SECTION_FLOW_REL), `${JSON.stringify(state, null, 2)}\n`, "utf8");
  const included = state.sections.filter((section) => section.included);
  if (included.length > 0) {
    writeSectionLineup(
      projectDir,
      included.map((section) => ({ id: section.id, title: section.title, purpose: section.purpose })),
    );
  }
  return state;
}

export function seedSectionsFromAnswers(answers: readonly SectionAnswer[], projectName = "the site"): SectionChoice[] {
  const text = answers.map((answer) => `${answer.value ?? ""} ${answer.text ?? ""}`).join(" ").toLowerCase();
  const name = projectName.trim() === "" ? "the site" : projectName.trim();
  const sections: SectionChoice[] = [
    { id: "opening", title: "Opening", purpose: "Full-screen welcome with the main message", included: true },
  ];
  if (/\b(?:search|filter|listing|farm|land)\b/.test(text)) {
    sections.push({
      id: "search",
      title: "Search and filters",
      purpose: "Find land by region, size and price",
      included: true,
    });
    sections.push({
      id: "listings",
      title: "Listings",
      purpose: "Cards with photos, video and price",
      included: true,
    });
  }
  sections.push({
    id: "how-it-works",
    title: "How it works",
    purpose: "Steps for visitors",
    included: true,
  });
  sections.push({
    id: "about",
    title: "About",
    purpose: `Who runs ${name} and why`,
    included: false,
  });
  const blogAnswer = answers.find((answer) => answer.id === "Q-11");
  const blogText = `${blogAnswer?.value ?? ""} ${blogAnswer?.text ?? ""}`.trim().toLowerCase();
  if ((/\bblog\b/.test(text) || /^(?:yes|yep)\b/.test(blogText)) && !/\bno blog\b/.test(text) && !/^(?:no|nope)\b/.test(blogText)) {
    sections.push({
      id: "blog",
      title: "Blog",
      purpose: "Notes and guides for visitors",
      included: true,
    });
  }
  sections.push({
    id: "contact",
    title: "Contact",
    purpose: "A simple way to reach a seller",
    included: true,
  });
  sections.push({
    id: "footer",
    title: "Footer",
    purpose: "Links, languages, privacy and terms",
    included: true,
  });
  return sections;
}

export function startSectionChoice(projectDir: string, answers: readonly SectionAnswer[], projectName: string): SectionFlowState {
  const existing = readSectionFlow(projectDir);
  if (existing.sections.length > 0) return existing;
  const lineup = readSectionLineup(projectDir);
  const sections =
    lineup.length > 0
      ? lineup.map((section) => ({ ...section, included: true }))
      : seedSectionsFromAnswers(answers, projectName);
  return writeSectionFlow(projectDir, { ...emptySectionFlow(), sections });
}

export function toggleSection(projectDir: string, id: string, included: boolean): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const sections = state.sections.map((section) => (section.id === id ? { ...section, included } : section));
  return writeSectionFlow(projectDir, markLater({ ...state, sections, designing: false }, "sections"));
}

export function addSection(projectDir: string, title: string): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const id = slug(title);
  if (state.sections.some((section) => section.id === id)) return state;
  const footer = state.sections.findIndex((section) => section.id === "footer");
  const next = [...state.sections];
  const row: SectionChoice = { id, title: title.trim() || id, purpose: `Cover ${title.trim() || id}.`, included: true };
  if (footer >= 0) next.splice(footer, 0, row);
  else next.push(row);
  return writeSectionFlow(projectDir, markLater({ ...state, sections: next }, "sections"));
}

export function beginSectionDesign(projectDir: string, brandName: string, taste = ""): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const included = state.sections.filter((section) => section.included);
  const current = included[state.index] ?? included[0];
  if (current === undefined) return state;
  const options = optionsFor(current, brandName, 1, taste);
  persistOptions(projectDir, options, brandName, taste);
  return writeSectionFlow(projectDir, {
    ...state,
    designing: true,
    index: Math.max(0, included.findIndex((section) => section.id === current.id)),
    options,
    awaitingTransition: false,
  });
}

export function pickSectionOption(projectDir: string, optionId: string): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const option = state.options.find((item) => item.id === optionId);
  const included = state.sections.filter((section) => section.included);
  const current = included[state.index];
  if (option === undefined || current === undefined) return state;
  const picks = state.picks.filter((pick) => pick.sectionId !== current.id);
  picks.push({ sectionId: current.id, optionId: option.id, title: option.title });
  const last = state.index >= included.length - 1;
  return writeSectionFlow(projectDir, {
    ...state,
    picks,
    awaitingTransition: !last,
    built: false,
  });
}

export function moreSectionOptions(projectDir: string, brandName: string): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const included = state.sections.filter((section) => section.included);
  const current = included[state.index];
  if (current === undefined) return state;
  const options = optionsFor(current, brandName, state.options.length + 1);
  persistOptions(projectDir, options, brandName);
  return writeSectionFlow(projectDir, { ...state, options });
}

export function chooseTransition(
  projectDir: string,
  transition: SectionTransitionId,
  everywhere: boolean,
): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const included = state.sections.filter((section) => section.included);
  const from = included[state.index];
  const to = included[state.index + 1];
  if (from === undefined) return state;
  let seams = state.seams.filter((seam) => seam.from !== from.id);
  if (to !== undefined) seams.push({ from: from.id, to: to.id, transition });
  if (everywhere) {
    seams = [];
    for (let index = 0; index < included.length - 1; index += 1) {
      const left = included[index];
      const right = included[index + 1];
      if (left !== undefined && right !== undefined) seams.push({ from: left.id, to: right.id, transition });
    }
  }
  const nextIndex = state.index + 1;
  const done = nextIndex >= included.length;
  return writeSectionFlow(projectDir, {
    ...state,
    seams,
    index: done ? state.index : nextIndex,
    awaitingTransition: false,
    useEverywhere: everywhere ? transition : state.useEverywhere,
    options: [],
    built: done,
  });
}

export function goBackSection(projectDir: string): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const index = Math.max(0, state.index - 1);
  writeSectionFlow(projectDir, {
    ...state,
    index,
    awaitingTransition: false,
    designing: true,
    built: false,
    stale: state.stale.filter((item) => item !== "sections"),
  });
  return beginSectionDesign(projectDir, "the site");
}

export function sectionProgress(state: SectionFlowState): { current: number; total: number; title: string } {
  const included = state.sections.filter((section) => section.included);
  const current = included[state.index];
  return {
    current: Math.min(state.index + 1, Math.max(included.length, 1)),
    total: included.length,
    title: current?.title ?? "Opening",
  };
}

export function clickToEditHint(): string {
  return "Click any part of a design to change it.";
}

export function askSectionChange(projectDir: string, note: string): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const text = note.trim();
  if (text === "") return state;
  return writeSectionFlow(projectDir, { ...state, changeNote: text, built: false });
}

function optionsFor(section: LineupSection | SectionChoice, brandName: string, generation: number, taste = ""): SectionOption[] {
  const letters = ["A", "B", "C", "D"];
  const titles = ["Full-screen picture", "Words and coast", "Bright and open", "Big type"];
  const captions = ["Film behind the headline", "Split layout, calm type", "Light, open, photo first", "Editorial, large headline"];
  return letters.map((letter, index) => ({
    id: `${section.id}-${generation}-${letter.toLowerCase()}`,
    letter,
    title: `${letter} · ${titles[index] ?? letter}`,
    caption: `${captions[index] ?? section.purpose}. ${brandName}${taste === "" ? "" : `. ${taste}`}`,
    imageRel: `.hitchhiker/section-design/${section.id}-${generation}-${letter.toLowerCase()}.svg`,
  }));
}

function persistOptions(projectDir: string, options: readonly SectionOption[], brandName: string, taste = ""): void {
  const dir = path.join(projectDir, ".hitchhiker", "section-design");
  mkdirSync(dir, { recursive: true });
  const logo = existsSync(path.join(projectDir, ".hitchhiker", "brand", "logo.svg"));
  for (const option of options) {
    const file = path.join(projectDir, option.imageRel);
    writeFileSync(file, optionSvg(option, brandName, taste, logo), "utf8");
  }
}

function optionSvg(option: SectionOption, brandName: string, taste: string, hasLogo: boolean): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" role="img" aria-label="${escapeXml(option.title)}">
  <rect width="640" height="360" fill="#1b3a2a"/>
  <rect x="0" y="220" width="640" height="140" fill="#0f2419"/>
  <text x="40" y="56" fill="#d7e4d8" font-family="sans-serif" font-size="16">${escapeXml(brandName)}${hasLogo ? " · logo" : ""}</text>
  <text x="40" y="100" fill="#f4f1ea" font-family="Georgia, serif" font-size="32">${escapeXml(option.title)}</text>
  <text x="40" y="140" fill="#d7e4d8" font-family="sans-serif" font-size="18">${escapeXml(option.caption)}</text>
  <text x="40" y="176" fill="#d7e4d8" font-family="sans-serif" font-size="16">${escapeXml(taste)}</text>
</svg>
`;
}

function markLater(state: SectionFlowState, reason: string): SectionFlowState {
  const stale = state.stale.includes(reason) ? state.stale : [...state.stale, reason];
  return { ...state, stale, picks: [], seams: [], built: false };
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
}

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function parseFlow(value: unknown): SectionFlowState | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.sections)) return null;
  return {
    sections: record.sections.flatMap((item) => {
      if (typeof item !== "object" || item === null) return [];
      const row = item as Record<string, unknown>;
      if (typeof row.id !== "string" || typeof row.title !== "string") return [];
      return [
        {
          id: row.id,
          title: row.title,
          purpose: typeof row.purpose === "string" ? row.purpose : "",
          included: row.included !== false,
        },
      ];
    }),
    designing: record.designing === true,
    index: typeof record.index === "number" ? record.index : 0,
    options: Array.isArray(record.options)
      ? record.options.flatMap((item) => {
          if (typeof item !== "object" || item === null) return [];
          const row = item as Record<string, unknown>;
          if (typeof row.id !== "string") return [];
          return [
            {
              id: row.id,
              letter: typeof row.letter === "string" ? row.letter : "A",
              title: typeof row.title === "string" ? row.title : row.id,
              caption: typeof row.caption === "string" ? row.caption : "",
              imageRel: typeof row.imageRel === "string" ? row.imageRel : "",
            },
          ];
        })
      : [],
    picks: Array.isArray(record.picks)
      ? record.picks.flatMap((item) => {
          if (typeof item !== "object" || item === null) return [];
          const row = item as Record<string, unknown>;
          if (typeof row.sectionId !== "string" || typeof row.optionId !== "string") return [];
          return [{ sectionId: row.sectionId, optionId: row.optionId, title: typeof row.title === "string" ? row.title : "" }];
        })
      : [],
    seams: Array.isArray(record.seams)
      ? record.seams.flatMap((item) => {
          if (typeof item !== "object" || item === null) return [];
          const row = item as Record<string, unknown>;
          if (typeof row.from !== "string" || typeof row.to !== "string") return [];
          const transition = SECTION_TRANSITIONS.some((entry) => entry.id === row.transition)
            ? (row.transition as SectionTransitionId)
            : "gentle-fade";
          return [{ from: row.from, to: row.to, transition }];
        })
      : [],
    awaitingTransition: record.awaitingTransition === true,
    useEverywhere: SECTION_TRANSITIONS.some((entry) => entry.id === record.useEverywhere)
      ? (record.useEverywhere as SectionTransitionId)
      : null,
    built: record.built === true,
    stale: Array.isArray(record.stale) ? record.stale.filter((item): item is string => typeof item === "string") : [],
    changeNote: typeof record.changeNote === "string" ? record.changeNote : "",
  };
}
