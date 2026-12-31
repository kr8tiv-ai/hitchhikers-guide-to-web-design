/**
 * Visible section-by-section design. Reuses the section lineup and stores
 * a picked option plus a transition on every seam.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readSectionLineup, writeSectionLineup, type LineupSection } from "./section-lineup.ts";
import { mediaPlanFromAnswers } from "./media-plan.ts";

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
  prompt: string;
  status: "loading" | "ready" | "failed";
}

export interface SectionDesignContext {
  brandName: string;
  business: string;
  taste: string;
  logo: string;
  photos: string;
  earlier: string;
  changeNote: string;
}

export interface SectionPick {
  sectionId: string;
  optionId: string;
  title: string;
  /** The chosen layout, without the letter label. */
  look: string;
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
  generation: number;
  chosenTransition: SectionTransitionId | null;
  imagineError: string;
  transitionNote: string;
  /** Section the change note was written for. Empty when no note is waiting. */
  changeNoteSection: string;
  /** Real Imagine error for a transition clip. Empty when none failed. */
  transitionError: string;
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
    generation: 0,
    chosenTransition: null,
    imagineError: "",
    transitionNote: "",
    changeNoteSection: "",
    transitionError: "",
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
  const business = answerText(answers, "Q-02") || name;
  const action = answerText(answers, "Q-06") || "get in touch";
  const journey = answerText(answers, "Q-07");
  const pages = answerText(answers, "Q-09");
  const features = answerText(answers, "Q-10");
  const sections: SectionChoice[] = [
    { id: "opening", title: "Opening", purpose: openingCopy(name, business), included: true },
  ];
  const add = (id: string, title: string, purpose: string, included = true): void => {
    if (sections.some((section) => section.id === id)) return;
    sections.push({ id, title, purpose, included });
  };
  for (const page of pages.split(/,| and /).map((part) => part.trim()).filter((part) => part !== "" && !/^home$/i.test(part))) {
    add(slug(page), page, pageCopy(page, name));
  }
  if (/\b(?:search|filter)\b/.test(`${text} ${features}`)) {
    add("search", "Search and filters", "Find what this place offers.");
  }
  const namedMenu = sections.some((section) => section.id === "menu" || /^menus?$/i.test(section.title));
  const listingWords = namedMenu
    ? /\b(?:listing|listings|catalog|catalogue|products|shop)\b/
    : /\b(?:listing|listings|catalog|catalogue|menu|products|shop)\b/;
  if (listingWords.test(`${text} ${features}`)) {
    add("listings", "Listings", `What ${name} offers, in a short list.`);
  }
  const accountsAnswer = answerText(answers, "Q-11");
  if (
    /\b(?:account|accounts|sign in|login)\b/.test(`${text} ${features} ${accountsAnswer}`) &&
    !refusesAccounts(accountsAnswer) &&
    !refusesAccounts(text)
  ) {
    add("accounts", "Accounts", "Sign in and manage an account");
  }
  if (/\b(?:book|booking|appointment|reserve)\b/.test(text)) {
    add("booking", "Booking", `Book a time with ${name}.`);
  }
  add("how-it-works", "How it works", journey || `How a visitor can ${action}.`);
  add("about", "About", `Who runs ${name}.`, false);
  const blogAnswer = answers.find((answer) => answer.id === "Q-11");
  const blogText = `${blogAnswer?.value ?? ""} ${blogAnswer?.text ?? ""}`.trim().toLowerCase();
  if ((/\bblog\b/.test(text) || /^(?:yes|yep)\b/.test(blogText)) && !/\bno blog\b/.test(text) && !/^(?:no|nope)\b/.test(blogText)) {
    add("blog", "Blog", `Notes from ${name}.`);
  }
  add("contact", "Contact", `A short way to ${action}.`);
  add("footer", "Footer", "Links, languages, privacy and terms.");
  return sections;
}

function answerText(answers: readonly SectionAnswer[], id: string): string {
  const found = answers.find((answer) => answer.id === id);
  return `${found?.value ?? ""} ${found?.text ?? ""}`.trim();
}

function refusesAccounts(value: string): boolean {
  const text = value.trim().toLowerCase();
  if (text === "") return false;
  if (/\bno(?:\s+\w+){0,3}\s+(?:accounts?|sign[\s-]?in|login)\b/.test(text)) return true;
  return /^(?:no|nope|none)\b/.test(text) && /\b(?:accounts?|sign[\s-]?in|login)\b/.test(text);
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

export function beginSectionDesign(
  projectDir: string,
  brandName: string,
  taste = "",
  context?: SectionDesignContext,
): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const included = state.sections.filter((section) => section.included);
  const current = included[state.index] ?? included[0];
  if (current === undefined) return state;
  const generation = state.generation > 0 && state.options.length > 0 ? state.generation : 1;
  const options = optionsFor(current, designFor(state, current, context ?? plainContext(brandName, taste)), generation);
  return writeSectionFlow(projectDir, {
    ...state,
    designing: true,
    index: Math.max(0, included.findIndex((section) => section.id === current.id)),
    options,
    generation,
    awaitingTransition: false,
    imagineError: "",
  });
}

export function readyForBuild(state: SectionFlowState): boolean {
  const active = state.sections.filter((section) => section.included);
  if (active.length === 0 || state.awaitingTransition) return false;
  if (!active.every((section) => state.picks.some((pick) => pick.sectionId === section.id))) return false;
  if (
    !active.every((section) => {
      const pick = state.picks.find((row) => row.sectionId === section.id);
      return pick !== undefined && pick.optionId.trim() !== "";
    })
  ) {
    return false;
  }
  return active.slice(1).every((next, index) => {
    const from = active[index];
    return from !== undefined && state.seams.some((seam) => seam.from === from.id && seam.to === next.id);
  });
}

export function pickSectionOption(projectDir: string, optionId: string): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const option = state.options.find((item) => item.id === optionId);
  const included = state.sections.filter((section) => section.included);
  const current = included[state.index];
  if (option === undefined || current === undefined) return state;
  const picks = state.picks.filter((pick) => pick.sectionId !== current.id);
  picks.push({
    sectionId: current.id,
    optionId: option.id,
    title: option.title,
    look: lookOf(option),
  });
  const allPicked = included.every((section) => picks.some((pick) => pick.sectionId === section.id));
  if (!allPicked) {
    const nextIndex = Math.min(state.index + 1, included.length - 1);
    return writeSectionFlow(projectDir, {
      ...state,
      picks,
      index: nextIndex,
      awaitingTransition: false,
      options: [],
      built: false,
    });
  }
  const seamsDone =
    included.length < 2 ||
    included.slice(1).every((next, index) => {
      const from = included[index];
      return from !== undefined && state.seams.some((seam) => seam.from === from.id && seam.to === next.id);
    });
  return writeSectionFlow(projectDir, {
    ...state,
    picks,
    index: 0,
    awaitingTransition: !seamsDone && included.length > 1,
    options: [],
    built: false,
    transitionError: "",
  });
}

export function moreSectionOptions(projectDir: string, brandName: string, context?: SectionDesignContext): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const included = state.sections.filter((section) => section.included);
  const current = included[state.index];
  if (current === undefined) return state;
  const generation = state.generation + 1;
  const options = optionsFor(current, designFor(state, current, context ?? plainContext(brandName, "")), generation);
  return writeSectionFlow(projectDir, { ...state, options, generation, imagineError: "" });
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
  const more = !everywhere && nextIndex < included.length - 1;
  return writeSectionFlow(projectDir, {
    ...state,
    seams,
    index: more ? nextIndex : state.index,
    awaitingTransition: more,
    useEverywhere: everywhere ? transition : state.useEverywhere,
    chosenTransition: transition,
    options: [],
    built: false,
  });
}

export function rememberTransition(projectDir: string, transition: SectionTransitionId): SectionFlowState {
  const state = readSectionFlow(projectDir);
  return writeSectionFlow(projectDir, { ...state, chosenTransition: transition });
}

export function rememberTransitionNote(projectDir: string, note: string): SectionFlowState {
  const state = readSectionFlow(projectDir);
  return writeSectionFlow(projectDir, { ...state, transitionNote: note.trim() });
}

export function goBackSection(projectDir: string, context = plainContext("the site", "")): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const included = state.sections.filter((section) => section.included);
  const ready = readyForBuild(state);
  if ((ready && included.length > 1) || (state.awaitingTransition && state.index > 0)) {
    // Return to the last pair the owner saw, including after "use everywhere".
    return writeSectionFlow(projectDir, {
      ...state, index: ready ? state.index : state.index - 1, awaitingTransition: true, options: [],
    });
  }
  const index = state.awaitingTransition || ready ? included.length - 1 : state.index - 1;
  const section = included[index];
  if (!section) {
    return writeSectionFlow(projectDir, { ...state, designing: false, index: 0, options: [], awaitingTransition: false });
  }
  // Reopen the saved set without ordering new images or overwriting the pick.
  const pick = state.picks.find((row) => row.sectionId === section.id);
  const generation = Number(pick?.optionId.slice(section.id.length + 1).split("-")[0]) || 1;
  const options = optionsFor(section, designFor(state, section, context), generation);
  for (const option of options) {
    if (pick?.optionId.startsWith(option.id + "-edit-")) {
      option.id = pick.optionId;
      option.title = pick.title;
      option.caption = pick.look;
    }
    const file = ["png", "jpg", "webp"].map((ext) => `.hitchhiker/section-design/${option.id}.${ext}`)
      .find((rel) => existsSync(path.join(projectDir, rel)));
    option.imageRel = file ?? "";
    option.status = file ? "ready" : "failed";
  }
  return writeSectionFlow(projectDir, {
    ...state,
    index,
    options,
    generation: Math.max(generation, state.generation),
    picks: state.picks.filter((row) => row.sectionId !== section.id),
    seams: state.seams.filter((row) => row.from !== section.id && row.to !== section.id),
    awaitingTransition: false,
    designing: true,
    imagineError: "",
    built: false,
    stale: state.stale.filter((item) => item !== "sections"),
  });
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
  return "Open Edit this design and describe the variation you want.";
}

export function askSectionChange(
  projectDir: string,
  note: string,
  context?: SectionDesignContext,
  optionId = "",
): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const text = note.trim();
  if (text === "") return state;
  const included = state.sections.filter((section) => section.included);
  const current = included[state.index];
  if (current === undefined) return writeSectionFlow(projectDir, { ...state, changeNote: text, built: false });
  const generation = state.generation + 1;
  const design = {
    ...designFor(state, current, context ?? plainContext("the site", "")),
    changeNote: text,
  };
  if (optionId !== "" && !state.options.some((option) => option.id === optionId)) return state;
  const options = optionId === ""
    ? optionsFor(current, design, generation)
    : state.options.map((option) => {
        if (option.id !== optionId) return option;
        const id = `${option.id}-edit-${generation}`;
        const revision = ` Change requested: ${text}.`;
        return {
          ...option,
          id,
          imageRel: `.hitchhiker/section-design/${id}.png`,
          prompt: `${option.prompt}${revision}`,
          status: "loading" as const,
        };
      });
  return writeSectionFlow(projectDir, {
    ...state,
    options,
    generation,
    changeNote: text,
    changeNoteSection: current.id,
    built: false,
    imagineError: "",
  });
}

export function recordSectionImage(projectDir: string, optionId: string, bytes: Buffer, ext = "png"): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const safe = ext === "jpg" || ext === "jpeg" || ext === "webp" ? (ext === "jpeg" ? "jpg" : ext) : "png";
  const rel = `.hitchhiker/section-design/${optionId}.${safe}`;
  mkdirSync(path.join(projectDir, ".hitchhiker", "section-design"), { recursive: true });
  writeFileSync(path.join(projectDir, rel), bytes);
  const options = state.options.map((option) =>
    option.id === optionId ? { ...option, imageRel: rel, status: "ready" as const } : option,
  );
  return writeSectionFlow(projectDir, { ...state, options, imagineError: "" });
}

export function failSectionImagine(projectDir: string, message: string): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const options = state.options.map((option) => (option.status === "ready" ? option : { ...option, status: "failed" as const }));
  return writeSectionFlow(projectDir, { ...state, options, imagineError: message });
}

export function failTransitionImagine(projectDir: string, message: string): SectionFlowState {
  const state = readSectionFlow(projectDir);
  return writeSectionFlow(projectDir, { ...state, transitionError: message });
}

export function clearTransitionError(projectDir: string): SectionFlowState {
  const state = readSectionFlow(projectDir);
  if (state.transitionError === "") return state;
  return writeSectionFlow(projectDir, { ...state, transitionError: "" });
}

export function retrySectionImagine(projectDir: string): SectionFlowState {
  const state = readSectionFlow(projectDir);
  const options = state.options.map((option) =>
    option.status === "failed" ? { ...option, status: "loading" as const } : option,
  );
  return writeSectionFlow(projectDir, { ...state, options, imagineError: "" });
}

export function sectionDesignPending(state: SectionFlowState): boolean {
  return state.designing && !state.awaitingTransition && state.options.some((option) => option.status === "loading");
}

export function videoWanted(answers: readonly SectionAnswer[]): boolean {
  // Only the owner's video choice can request generated previews. They may
  // mention video in their business description or use Imagine just for stills.
  return mediaPlanFromAnswers(answers).imagineJobs;
}

export function transitionClipRel(from: string, to: string, transition: string): string {
  return `.hitchhiker/section-design/transition-${from}-${to}-${transition}.mp4`;
}

function plainContext(brandName: string, taste: string): SectionDesignContext {
  return { brandName, business: brandName, taste, logo: "", photos: "", earlier: "", changeNote: "" };
}

function openingCopy(name: string, business: string): string {
  const place = shortBusiness(business, name);
  return place === name ? `The first screen for ${name}.` : `${place}, on the first screen.`;
}

function pageCopy(page: string, name: string): string {
  return `${page} at ${name}.`;
}

function shortBusiness(business: string, name: string): string {
  const trimmed = business.trim();
  if (trimmed === "" || trimmed.toLowerCase() === name.toLowerCase()) return name;
  const cut = trimmed.split(/[.!?]/)[0]?.trim() ?? trimmed;
  return cut.length > 72 ? name : cut;
}

function lookOf(option: SectionOption): string {
  const caption = option.caption.trim();
  if (caption !== "") return caption;
  return option.title.replace(/^[A-D]\s*[·.]\s*/u, "").replace(/\s*·\s*Revised$/u, "").trim();
}

function designFor(
  state: SectionFlowState,
  section: SectionChoice,
  context: SectionDesignContext,
): SectionDesignContext {
  const earlier = state.picks
    .map((pick) => {
      const title = state.sections.find((row) => row.id === pick.sectionId)?.title ?? pick.sectionId;
      const look = (pick.look ?? "").trim() || lookFromTitle(pick.title);
      return look === "" ? "" : `${title}: ${look}`;
    })
    .filter((line) => line !== "")
    .join(" ");
  const note =
    state.changeNoteSection === section.id ? (context.changeNote.trim() || state.changeNote.trim()) : "";
  return { ...context, earlier, changeNote: note };
}

function lookFromTitle(title: string): string {
  return title.replace(/^[A-D]\s*[·.]\s*/u, "").replace(/\s*·\s*Revised$/u, "").trim();
}

function optionsFor(section: LineupSection | SectionChoice, context: SectionDesignContext, generation: number): SectionOption[] {
  const letters = ["A", "B", "C", "D"];
  const layouts = layoutsFor(section, generation);
  const opening = section.id === "opening";
  return letters.map((letter, index) => {
    const layout = layouts[index] ?? layouts[0] ?? { title: letter, caption: section.purpose };
    const change = context.changeNote.trim() === "" ? "" : ` Change requested: ${context.changeNote.trim()}.`;
    const prompt = [
      `Website section design for ${context.brandName}.`,
      `Business: ${context.business}.`,
      `Section: ${section.title}. ${section.purpose}`,
      `Layout: ${layout.title}. ${layout.caption}.`,
      `Taste: ${context.taste || "calm and clear"}.`,
      opening
        ? context.logo === ""
          ? "No logo file yet."
          : `Use this logo: ${context.logo}.`
        : "Do not repeat the full site header or the logo. Design only this section.",
      context.photos === "" ? "" : `Photos: ${context.photos}.`,
      context.earlier === "" ? "" : `Earlier designs: ${context.earlier}`,
      change,
      "Show the page layout as a designed screen. Keep words readable. No browser chrome.",
    ]
      .filter((part) => part !== "")
      .join(" ");
    return {
      id: `${section.id}-${generation}-${letter.toLowerCase()}`,
      letter,
      title: `${letter} · ${layout.title}`,
      caption: layout.caption,
      imageRel: `.hitchhiker/section-design/${section.id}-${generation}-${letter.toLowerCase()}.png`,
      prompt,
      status: "loading" as const,
    };
  });
}

function layoutsFor(section: LineupSection | SectionChoice, generation: number): Array<{ title: string; caption: string }> {
  const purpose = section.purpose;
  const sets = layoutSets(section.id, section.title, purpose);
  return sets[(Math.max(generation, 1) - 1) % sets.length] ?? sets[0] ?? [];
}

function layoutSets(id: string, title: string, purpose: string): Array<Array<{ title: string; caption: string }>> {
  const name = title.toLowerCase();
  if (id === "opening") {
    return [
      [
        { title: "Full picture welcome", caption: `A wide opening picture carries the first line. ${purpose}` },
        { title: "Split welcome", caption: `The welcome sits beside the main picture. ${purpose}` },
        { title: "Quiet headline", caption: `A large welcome line with one clear action. ${purpose}` },
        { title: "Stacked arrival", caption: `Picture, welcome, then the first action in a calm stack. ${purpose}` },
      ],
      [
        { title: "Captioned arrival", caption: `A magazine lead with a short caption under the picture. ${purpose}` },
        { title: "Two-beat welcome", caption: `The welcome, then the reason to stay. ${purpose}` },
        { title: "Narrow opening", caption: `One centred column for the first screen. ${purpose}` },
        { title: "Action band", caption: `The opening ends on the visitor action. ${purpose}` },
      ],
    ];
  }
  if (id === "listings" || id === "menu" || id === "search") {
    return [
      [
        { title: "Card row", caption: `Each offer sits in its own card. ${purpose}` },
        { title: "Photo grid", caption: `A grid of pictures with a short line under each. ${purpose}` },
        { title: "Filter beside list", caption: `Filters on one side and the offers on the other. ${purpose}` },
        { title: "Featured first", caption: `One featured offer, then the rest in a quieter row. ${purpose}` },
      ],
      [
        { title: "Wide catalogue", caption: `A full-width catalogue with even gaps. ${purpose}` },
        { title: "Index and detail", caption: `A short index beside the chosen offer. ${purpose}` },
        { title: "Stacked offers", caption: `Offers stacked with the picture above the words. ${purpose}` },
        { title: "Compact list", caption: `A tight list for scanning many offers. ${purpose}` },
      ],
    ];
  }
  if (id === "contact" || id === "booking" || id === "accounts") {
    return [
      [
        { title: "Form beside note", caption: `The form sits beside a short note. ${purpose}` },
        { title: "Centred form", caption: `One centred form with quiet space around it. ${purpose}` },
        { title: "Steps then form", caption: `Two short steps, then the form. ${purpose}` },
        { title: "Split sign-in", caption: `A welcome line on one side and the form on the other. ${purpose}` },
      ],
      [
        { title: "Quiet close", caption: `A short close with the action at the end. ${purpose}` },
        { title: "Card form", caption: `The form sits in one clear card. ${purpose}` },
        { title: "Two columns", caption: `Details on the left and the action on the right. ${purpose}` },
        { title: "Band form", caption: `A full-width band holding the form. ${purpose}` },
      ],
    ];
  }
  if (id === "footer") {
    return [
      [
        { title: "Link columns", caption: `Footer links in calm columns. ${purpose}` },
        { title: "Compact bar", caption: `One short bar with the legal links. ${purpose}` },
        { title: "Stacked legal", caption: `Languages, privacy and terms in a short stack. ${purpose}` },
        { title: "Name and links", caption: `The site name beside the footer links. ${purpose}` },
      ],
      [
        { title: "Quiet footer", caption: `A narrow footer with generous space. ${purpose}` },
        { title: "Two rows", caption: `Links on the first row and legal lines on the second. ${purpose}` },
        { title: "Centred close", caption: `A centred close under the last section. ${purpose}` },
        { title: "Side note", caption: `A short note beside the footer links. ${purpose}` },
      ],
    ];
  }
  return [
    [
      { title: `${title} picture lead`, caption: `A wide picture leads the ${name} section. ${purpose}` },
      { title: `${title} split`, caption: `Words and picture share the ${name} section. ${purpose}` },
      { title: `${title} stack`, caption: `The ${name} details sit in a calm stack. ${purpose}` },
      { title: `${title} action`, caption: `The ${name} section ends on one clear action. ${purpose}` },
    ],
    [
      { title: `${title} cards`, caption: `The ${name} content sits in a row of cards. ${purpose}` },
      { title: `${title} column`, caption: `One centred column for ${name}. ${purpose}` },
      { title: `${title} index`, caption: `A short index beside the ${name} content. ${purpose}` },
      { title: `${title} band`, caption: `A full-width band for ${name}. ${purpose}` },
    ],
  ];
}

function markLater(state: SectionFlowState, reason: string): SectionFlowState {
  const stale = state.stale.includes(reason) ? state.stale : [...state.stale, reason];
  return { ...state, stale, picks: [], seams: [], built: false };
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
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
              prompt: typeof row.prompt === "string" ? row.prompt : "",
              status: row.status === "ready" || row.status === "failed" || row.status === "loading" ? row.status : "loading",
            },
          ];
        })
      : [],
    picks: Array.isArray(record.picks)
      ? record.picks.flatMap((item) => {
          if (typeof item !== "object" || item === null) return [];
          const row = item as Record<string, unknown>;
          if (typeof row.sectionId !== "string" || typeof row.optionId !== "string") return [];
          return [{
            sectionId: row.sectionId,
            optionId: row.optionId,
            title: typeof row.title === "string" ? row.title : "",
            look: typeof row.look === "string" ? row.look : "",
          }];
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
    generation: typeof record.generation === "number" ? record.generation : 0,
    chosenTransition: SECTION_TRANSITIONS.some((entry) => entry.id === record.chosenTransition)
      ? (record.chosenTransition as SectionTransitionId)
      : null,
    imagineError: typeof record.imagineError === "string" ? record.imagineError : "",
    transitionNote: typeof record.transitionNote === "string" ? record.transitionNote : "",
    changeNoteSection: typeof record.changeNoteSection === "string" ? record.changeNoteSection : "",
    transitionError: typeof record.transitionError === "string" ? record.transitionError : "",
  };
}
