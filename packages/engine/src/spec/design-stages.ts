/**
 * Sitemap, then a section wireframe, then DESIGN.md, then a direction,
 * then the look of the page sketches, then pre-build checks.
 *
 * The direction pick stays after the style guide so approving the wireframe still
 * writes DESIGN.md. A pick after that regenerates DESIGN.md from the brand kit
 * and the picked pair, then clears the style-guide approval so the guide is
 * approved again. The picked pair wins over the kit pair. The palette stays the
 * kit: a direction hue does not replace it.
 *
 * A change edits the artefact and leaves the stage waiting. Only an approval
 * records an approval. A blank answer is not an approval. This module does not
 * call a model and does not start a build. A style-guide approval asks the
 * render runner to draft. That does nothing until a design lock is on disk
 * and a desk runner is installed. 245a writes the lock and calls onDesignLocked
 * again if that write happens after this function returns.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { notePhaseFinished } from "../brand/decision-canvas.ts";
import { chooseDirection, onDirectionDealSaved, onDirectionPicked, readDirectionDeal } from "../brand/directions.ts";
import { writeVariantRanking } from "./variant-rank.ts";
import type { BrandAnswer } from "../brand/kit-from-interview.ts";
import { loadConfig } from "../config.ts";
import { planFromBrief, type BriefAnswer, type PlannedPage } from "./brief-plan.ts";
import { lintDesignMd } from "./design-md-lint.ts";
import { designLockMatches } from "./design-lock.ts";
import { onDesignMdWritten, writeDesignMd, type DesignFontChoice } from "./design-outputs.ts";
import { onDesignLocked } from "./page-renders.ts";
import { runPrebuildChecks, type PrebuildReport } from "./prebuild-checks.ts";
import { compsWaiting } from "./comps.ts";
import { countGateReferenceImages } from "./reference-shots.ts";
import { readSectionFlow, readyForBuild } from "./section-design-flow.ts";

export const SITEMAP_REL = ".hitchhiker/sitemap.md";
export const WIREFRAME_REL = ".hitchhiker/wireframe.md";
export const STAGE_APPROVALS_REL = ".hitchhiker/design-stages.json";

export type DesignStageName = "sitemap" | "wireframe" | "style-guide" | "direction" | "look-and-feel" | "prebuild";

export interface DesignStageRequest {
  brief: string;
  answers?: readonly BrandAnswer[];
  approval?: { stage: DesignStageName; text: string };
  /** A requested edit. This never records an approval and is never stored as the artefact. */
  change?: { stage: DesignStageName; text: string };
  /** Set only when the person picked a dealt direction. Blank is not a choice. */
  direction?: { id: string; reason: string; at?: string };
  /** Set when the person acknowledges pre-build warnings. */
  acknowledge?: boolean;
}

export interface DesignStageResult {
  wrote: "sitemap" | "wireframe" | "style-guide" | "none";
  sitemap: boolean;
  wireframe: boolean;
  designMd: boolean;
}

interface StageApprovals {
  sitemap?: string;
  wireframe?: string;
  styleGuide?: string;
  direction?: string;
  /** Recorded when every required sketch is approved. The build gate reads the sketches, not this string. */
  lookAndFeel?: string;
  prebuild?: string;
  warningsAck?: boolean;
}

interface SitemapPage {
  title: string;
  route: string;
  sections: string[];
  group: "primary" | "footer";
}

export interface DesignBuildGate {
  ok: boolean;
  reason: string;
  checks: PrebuildReport;
}

const FOOTER_TITLES = new Set(["privacy", "terms"]);
const PICK_REASON = "Pick a design direction before the build.";
type GateStage = "style-guide" | "direction" | "prebuild" | "build";

export function advanceDesignStages(projectDir: string, input: DesignStageRequest): DesignStageResult {
  const brief = input.brief;
  const answers = resolveAnswers(projectDir, input.answers);
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  recordChosenDirection(projectDir, input.direction);
  if (!hasValidPick(projectDir)) clearLostPick(projectDir);
  if (input.change !== undefined) return applyChange(projectDir, brief, answers, input.change.text);

  const sitemapPath = path.join(projectDir, SITEMAP_REL);
  const wireframePath = path.join(projectDir, WIREFRAME_REL);
  const designPath = path.join(projectDir, "DESIGN.md");
  const state = readApprovals(projectDir);

  if (!existsSync(sitemapPath)) {
    writeFileSync(sitemapPath, renderSitemap(projectDir, brief, answers), "utf8");
    refreshVariantRanking(projectDir);
    return result("sitemap", projectDir);
  }

  if (input.approval?.stage === "sitemap") recordText(state, "sitemap", input.approval.text);
  if (state.sitemap !== undefined) writeApprovals(projectDir, state);
  if (state.sitemap === undefined) return result("none", projectDir);

  if (!existsSync(wireframePath)) {
    writeFileSync(wireframePath, renderWireframe(projectDir, readFileSync(sitemapPath, "utf8"), brief, answers), "utf8");
    return result("wireframe", projectDir);
  }

  if (input.approval?.stage === "wireframe") recordText(state, "wireframe", input.approval.text);
  if (state.wireframe !== undefined) writeApprovals(projectDir, state);
  if (state.wireframe === undefined) return result("none", projectDir);

  if (!existsSync(designPath)) {
    writeDesignMd(projectDir, brief, answers, fontsFor(projectDir));
    return result("style-guide", projectDir);
  }

  const styleAccepted =
    input.approval?.stage === "style-guide" && designGateReason(projectDir, "style-guide") === "";
  if (styleAccepted && input.approval?.stage === "style-guide") recordText(state, "styleGuide", input.approval.text);
  if (state.styleGuide !== undefined) writeApprovals(projectDir, state);
  if (styleAccepted && state.styleGuide !== undefined) onDesignLocked(projectDir);
  if (state.styleGuide === undefined) return result("none", projectDir);

  if (input.approval?.stage === "direction" && designGateReason(projectDir, "direction") === "") {
    recordText(state, "direction", input.approval.text);
  }
  if (state.direction !== undefined) writeApprovals(projectDir, state);
  if (state.direction === undefined) return result("none", projectDir);

  if (input.approval?.stage === "look-and-feel" && compsWaiting(projectDir).length === 0) {
    recordText(state, "lookAndFeel", input.approval.text);
  }
  if (state.lookAndFeel !== undefined) writeApprovals(projectDir, state);

  if (input.approval?.stage === "prebuild" && designGateReason(projectDir, "prebuild") === "") {
    recordPrebuild(projectDir, state, brief, input);
  }
  if (state.prebuild !== undefined) writeApprovals(projectDir, state);
  return result("none", projectDir);
}

/**
 * Owner-facing reason the style guide, direction, prebuild, or build must wait.
 * Style-guide approval creates the lock, so a missing lock does not block that step.
 * This read does not clear approvals.
 */
export function designGateReason(projectDir: string, stage: GateStage): string {
  if (!hasValidPick(projectDir)) return PICK_REASON;
  const minimum = minReferenceImages(projectDir);
  if (countGateReferenceImages(projectDir) < minimum && !chosenFlowReferencesReady(projectDir)) {
    return `Add at least ${minimum} reference images before the build.`;
  }
  const designReason = designFileReason(projectDir);
  if (designReason !== "") return designReason;
  if (stage !== "style-guide" && !designLockMatches(projectDir)) return "DESIGN.md is not locked.";
  return "";
}

/** True only when every design stage is approved and no pre-build check fails. */
export function designReadyForBuild(projectDir: string, brief: string): DesignBuildGate {
  const state = readApprovals(projectDir);
  const checks = runPrebuildChecks(brief, projectDir);
  if (typeof brief !== "string") {
    const critique = checks.checks.find((check) => check.id === "critique");
    const reason =
      critique !== undefined && /missing/i.test(critique.detail) ? critique.detail : "The brief is missing.";
    return { ok: false, reason, checks };
  }
  if (chatFlowReady(projectDir)) return chatDesignReady(projectDir, brief, checks);
  if (!hasValidPick(projectDir)) {
    clearLostPick(projectDir);
    return { ok: false, reason: PICK_REASON, checks };
  }
  const references = designGateReason(projectDir, "build");
  if (references.startsWith("Add at least")) return { ok: false, reason: references, checks };
  if (state.sitemap === undefined) return { ok: false, reason: "Approve the sitemap before the build.", checks };
  if (state.wireframe === undefined) return { ok: false, reason: "Approve the wireframe before the build.", checks };
  if (state.styleGuide === undefined) return { ok: false, reason: "Approve the style guide before the build.", checks };
  if (state.direction === undefined) return { ok: false, reason: "Approve the direction before the build.", checks };
  const designReason = designFileReason(projectDir);
  if (designReason !== "") return { ok: false, reason: designReason, checks };
  if (!designLockMatches(projectDir)) return { ok: false, reason: "DESIGN.md is not locked.", checks };
  const failed = checks.checks.find((check) => check.status === "fail");
  if (failed !== undefined) return { ok: false, reason: failed.detail, checks };
  const warned = checks.checks.some((check) => check.status === "warn");
  if (warned && state.warningsAck !== true) {
    return { ok: false, reason: "Acknowledge the pre-build warnings before the build.", checks };
  }
  if (state.prebuild === undefined) return { ok: false, reason: "Approve the pre-build checks before the build.", checks };
  const missing = compsWaiting(projectDir)[0];
  if (missing !== undefined) {
    const title = missing.title.trim() === "" ? "This page" : missing.title;
    return {
      ok: false,
      reason: `Approve the ${missing.label} sketch for ${title} (${missing.route}) before the build.`,
      checks,
    };
  }
  return { ok: true, reason: "", checks };
}

function recordPrebuild(projectDir: string, state: StageApprovals, brief: string, input: DesignStageRequest): void {
  const report = runPrebuildChecks(brief, projectDir);
  if (input.acknowledge === true) state.warningsAck = true;
  const failed = report.checks.some((check) => check.status === "fail");
  const warned = report.checks.some((check) => check.status === "warn");
  if (failed || (warned && state.warningsAck !== true)) return;
  recordText(state, "prebuild", input.approval?.text ?? "");
}

function recordText(state: StageApprovals, key: keyof StageApprovals, text: string): void {
  const trimmed = text.trim();
  if (trimmed === "") return;
  if (key === "warningsAck") return;
  state[key] = trimmed;
}

function chatFlowReady(projectDir: string): boolean {
  if (existsSync(path.join(projectDir, ".hitchhiker", "chat-site-build.json"))) return true;
  try {
    const flow = readSectionFlow(projectDir);
    return readyForBuild(flow) && flow.picks.length > 0;
  } catch {
    return false;
  }
}

/** Chat builds already chose sections. Legacy designer checks must not block them. */
function chatDesignReady(projectDir: string, brief: string, checks: PrebuildReport): DesignBuildGate {
  if (brief.trim() === "") return { ok: false, reason: "The brief is missing.", checks };
  try {
    const flow = readSectionFlow(projectDir);
    if (!readyForBuild(flow) || flow.picks.length === 0) {
      return { ok: false, reason: "Choose a design for every section before the build.", checks };
    }
  } catch {
    return { ok: false, reason: "Choose a design for every section before the build.", checks };
  }
  const designReason = designFileReason(projectDir);
  if (designReason !== "") {
    return { ok: false, reason: "The site style guide could not be written. Press Build again.", checks };
  }
  if (!designLockMatches(projectDir)) {
    return { ok: false, reason: "The site style guide is not ready. Press Build again.", checks };
  }
  return { ok: true, reason: "", checks };
}

function hasValidPick(projectDir: string): boolean {
  if (chatFlowReady(projectDir)) return true;
  try {
    const deal = readDirectionDeal(projectDir);
    if (deal === null || deal.pickedId === null) return false;
    return deal.directions.some((direction) => direction.id === deal.pickedId);
  } catch {
    return false;
  }
}

function clearLostPick(projectDir: string): void {
  const state = readApprovals(projectDir);
  if (
    state.direction === undefined &&
    state.styleGuide === undefined &&
    state.prebuild === undefined &&
    state.lookAndFeel === undefined
  ) {
    return;
  }
  delete state.direction;
  delete state.styleGuide;
  delete state.lookAndFeel;
  delete state.prebuild;
  delete state.warningsAck;
  writeApprovals(projectDir, state);
  notePhaseFinished(
    projectDir,
    "Design direction",
    "The direction, style guide, and pre-build approvals were cleared because no direction is picked.",
    new Date().toISOString(),
  );
}

function minReferenceImages(projectDir: string): number {
  return loadConfig(projectDir).design.minReferenceImages;
}

/** A finished section flow can build from the logo and section pictures the person chose. */
function chosenFlowReferencesReady(projectDir: string): boolean {
  const flow = readSectionFlow(projectDir);
  if (!readyForBuild(flow) || flow.picks.length === 0) return false;
  const dest = path.join(projectDir, "reference", "flow");
  if (!existsSync(dest)) return false;
  return flow.picks.every((pick) =>
    ["png", "jpg", "jpeg", "webp"].some((ext) => existsSync(path.join(dest, `chosen-${pick.sectionId}-${pick.optionId}.${ext}`))),
  );
}

function designFileReason(projectDir: string): string {
  const designPath = path.join(projectDir, "DESIGN.md");
  if (!existsSync(designPath)) return "DESIGN.md is missing.";
  let markdown = "";
  try {
    markdown = readFileSync(designPath, "utf8");
  } catch {
    return "DESIGN.md is missing.";
  }
  const lint = lintDesignMd(markdown);
  if (!lint.ok) {
    return `DESIGN.md failed the style-guide check. ${lint.errors.map((error) => error.message).join(" ")}`;
  }
  return "";
}

function recordChosenDirection(projectDir: string, direction: DesignStageRequest["direction"]): void {
  if (direction === undefined) return;
  const id = direction.id.trim();
  const reason = direction.reason.trim();
  if (id === "" || reason === "") return;
  if (direction.at === undefined) chooseDirection(projectDir, id, reason);
  else chooseDirection(projectDir, id, reason, direction.at);
}

function result(wrote: DesignStageResult["wrote"], projectDir: string): DesignStageResult {
  return {
    wrote,
    sitemap: existsSync(path.join(projectDir, SITEMAP_REL)),
    wireframe: existsSync(path.join(projectDir, WIREFRAME_REL)),
    designMd: existsSync(path.join(projectDir, "DESIGN.md")),
  };
}

function applyChange(projectDir: string, brief: string, answers: readonly BrandAnswer[], text: string): DesignStageResult {
  const sitemapPath = path.join(projectDir, SITEMAP_REL);
  if (!existsSync(sitemapPath)) {
    writeFileSync(sitemapPath, renderSitemap(projectDir, brief, answers), "utf8");
    refreshVariantRanking(projectDir);
  }
  const parsed = parseSitemap(readFileSync(sitemapPath, "utf8"));
  const base = parsed.length > 0 ? parsed : pagesFromBrief(projectDir, brief, answers);
  const edited = reviseSitemap(base, text);
  if (!edited.applied) return result("none", projectDir);
  writeFileSync(sitemapPath, renderSitemapPages(edited.pages), "utf8");
  writeApprovals(projectDir, {});
  removeIfExists(path.join(projectDir, WIREFRAME_REL));
  removeIfExists(path.join(projectDir, "DESIGN.md"));
  refreshVariantRanking(projectDir);
  return result("none", projectDir);
}

function refreshVariantRanking(projectDir: string): void {
  try {
    const deal = readDirectionDeal(projectDir);
    if (deal === null || deal.pickedId === null) return;
    const chosen = deal.directions.find((direction) => direction.id === deal.pickedId);
    if (chosen === undefined) return;
    writeVariantRanking(projectDir, chosen);
  } catch {
    // The pick stays. The next pick rewrites the ranking.
  }
}

function removeIfExists(file: string): void {
  if (existsSync(file)) rmSync(file);
}

function renderSitemap(projectDir: string, brief: string, answers: readonly BrandAnswer[]): string {
  return renderSitemapPages(pagesFromBrief(projectDir, brief, answers));
}

function renderSitemapPages(pages: readonly SitemapPage[]): string {
  const lines = ["# Sitemap", ""];
  const primary = pages.filter((page) => page.group !== "footer");
  const footer = pages.filter((page) => page.group === "footer");
  lines.push("## Primary", "");
  for (const page of primary) pushPage(lines, page);
  if (footer.length > 0) {
    lines.push("", "## Footer", "");
    for (const page of footer) pushPage(lines, page);
  }
  lines.push("");
  return lines.join("\n");
}

function pushPage(lines: string[], page: SitemapPage): void {
  lines.push(`- ${page.title} at ${page.route}`);
  for (const section of shownSections(page.sections)) lines.push(`  - ${section}`);
}

function renderWireframe(projectDir: string, sitemap: string, brief: string, answers: readonly BrandAnswer[]): string {
  const parsed = parseSitemap(sitemap);
  const pages = parsed.length > 0 ? parsed : pagesFromBrief(projectDir, brief, answers);
  const lines = ["# Wireframe", ""];
  for (const page of pages) {
    lines.push(`## ${page.title}`, "");
    for (const section of shownSections(page.sections)) lines.push(box(section), "");
  }
  return lines.join("\n");
}

function pagesFromBrief(projectDir: string, brief: string, answers: readonly BrandAnswer[]): SitemapPage[] {
  const planned = planFromBrief(brief, briefAnswers(answers));
  const direction = pickedHomeSections(projectDir);
  const corpus = briefCorpus(brief, answers);
  const chosen = chosenFlowSectionIds(projectDir);
  return planned.pages.map((page) => ({
    title: page.title,
    route: page.route,
    sections: page.id === "home" && chosen.length > 0 ? chosen : sectionsForPage(page, planned.features, direction, corpus),
    group: FOOTER_TITLES.has(page.title.toLowerCase()) ? "footer" : "primary",
  }));
}

/** Chosen chat-flow sections, in the order the person kept them. */
export function chosenFlowSectionIds(projectDir: string): string[] {
  const approved = path.join(projectDir, ".hitchhiker", "approved-build-inputs.json");
  if (existsSync(approved)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(approved, "utf8"));
      if (typeof parsed === "object" && parsed !== null && Array.isArray((parsed as { sections?: unknown }).sections)) {
        const ids = ((parsed as { sections: Array<{ id?: unknown }> }).sections)
          .map((section) => (typeof section.id === "string" ? section.id.trim() : ""))
          .filter((id) => id !== "");
        if (ids.length > 0) return ids;
      }
    } catch {
      // Fall through to the live section flow.
    }
  }
  try {
    return readSectionFlow(projectDir)
      .sections.filter((section) => section.included)
      .map((section) => section.id);
  } catch {
    return [];
  }
}

/** Rewrite sitemap and wireframe from the chosen sections. Used by the chat build. */
export function writeChosenSitemap(projectDir: string, brief: string, answers: readonly BrandAnswer[] = []): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  const sitemap = renderSitemap(projectDir, brief, answers);
  writeFileSync(path.join(projectDir, SITEMAP_REL), sitemap, "utf8");
  writeFileSync(path.join(projectDir, WIREFRAME_REL), renderWireframe(projectDir, sitemap, brief, answers), "utf8");
}

const SECTION_KEYWORDS: readonly { id: string; pattern: RegExp }[] = [
  { id: "grid", pattern: /\bgrid\b/i },
  { id: "map", pattern: /\bmap\b/i },
  { id: "filters", pattern: /\bfilters?\b/i },
  { id: "gallery", pattern: /\bgallery\b/i },
  { id: "specs", pattern: /\bspecs?\b/i },
  { id: "inquiry", pattern: /\binquir(?:y|ies)\b/i },
  { id: "steps", pattern: /\bsteps?\b/i },
  { id: "glossary", pattern: /\bglossary\b/i },
  { id: "caretaker-program", pattern: /\bcaretaker program\b/i },
  { id: "sign-up", pattern: /\bsign-up\b/i },
  { id: "hero", pattern: /\bhero\b/i },
  { id: "story", pattern: /\bstory\b/i },
  { id: "visit", pattern: /\bvisit\b/i },
  { id: "cards", pattern: /\bcards?\b/i },
  { id: "essay", pattern: /\bessay\b/i },
];

function pickedHomeSections(projectDir: string): readonly string[] {
  try {
    const deal = readDirectionDeal(projectDir);
    if (deal?.pickedId === null || deal?.pickedId === undefined) return [];
    const picked = deal.directions.find((direction) => direction.id === deal.pickedId);
    return picked?.sectionOrder ?? [];
  } catch {
    return [];
  }
}

function pageNote(page: PlannedPage): string {
  return page.contentSources
    .filter((source) => source !== "src/data/routes.ts" && source !== "src/data/copy.ts")
    .join(" ");
}

function noteSlice(pageId: string, note: string): string {
  const at = note.search(/detail page/i);
  if (at < 0) return note;
  if (pageId === "farms") return note.slice(0, at);
  if (pageId === "farm-detail") return note.slice(at);
  return note;
}

function keywordsIn(note: string): string[] {
  const hits: { id: string; at: number }[] = [];
  for (const keyword of SECTION_KEYWORDS) {
    const match = keyword.pattern.exec(note);
    if (match?.index === undefined) continue;
    hits.push({ id: keyword.id, at: match.index });
  }
  hits.sort((left, right) => left.at - right.at);
  const ids: string[] = [];
  for (const hit of hits) {
    if (!ids.includes(hit.id)) ids.push(hit.id);
  }
  return ids;
}

function featureSections(pageId: string, features: readonly string[]): string[] {
  const ids: string[] = [];
  for (const feature of features) {
    const name = feature.toLowerCase();
    if (pageId === "farms" && /filter/.test(name)) ids.push("filters");
    if ((pageId === "farms" || pageId === "farm-detail") && /\bmap\b/.test(name)) ids.push("map");
    if (pageId === "farm-detail" && /\bgallery\b/.test(name)) ids.push("gallery");
    if (pageId === "farm-detail" && /inquir/.test(name)) ids.push("inquiry");
    if (pageId === "live-on-the-land" && /caretaker/.test(name)) ids.push("caretaker-program");
    if (pageId === "live-on-the-land" && /sign-up/.test(name)) ids.push("sign-up");
    if (pageId === "contact" && /contact form/.test(name)) ids.push("contact-form");
    if (pageId === "blog" && /\bguide\b/.test(name)) ids.push("guide-list");
    if (pageId === "blog" && /\bblog\b/.test(name) && !/\bguide\b/.test(name)) ids.push("posts");
  }
  return ids;
}

/**
 * Sections the owner reads. A `${slug}-main` placeholder from the plan
 * never becomes a sitemap or wireframe id. A page with no brief detail
 * gets a name from its purpose, then from its title.
 */
function sectionsForPage(
  page: PlannedPage,
  features: readonly string[],
  homeDirection: readonly string[],
  corpus: string,
): string[] {
  const merged: string[] = [];
  const add = (id: string): void => {
    const next = id.trim().replace(/-main$/i, "");
    if (next !== "" && !merged.includes(next)) merged.push(next);
  };
  if (page.id === "home") {
    for (const section of homeDirection) add(section);
  }
  for (const section of keywordsIn(noteSlice(page.id, pageNote(page)))) add(section);
  for (const section of featureSections(page.id, features)) add(section);
  for (const section of purposeSections(page, corpus)) add(section);
  for (const section of page.sections) {
    if (/-main$/i.test(section.trim())) continue;
    add(section);
  }
  if (merged.length === 0) add(sectionFromPurpose(page.title));
  const ids = merged.length > 0 ? merged : ["overview"];
  return placeFiltersBeforeResults(ids);
}

function purposeSections(page: PlannedPage, corpus: string): string[] {
  const ids: string[] = [];
  const note = `${page.title}\n${pageNote(page)}`;
  if (page.id === "contact" || /\bcontact\b/i.test(page.title)) ids.push("contact-form");
  if (page.id === "blog" || /^blog$/i.test(page.title.trim())) {
    ids.push(/\bguides?\b/i.test(corpus) ? "guide-list" : "posts");
  }
  if (page.id === "privacy" || page.id === "terms") ids.push("policy");
  if (page.id === "about") ids.push("story");
  if (/\bcaretaker program\b/i.test(note)) ids.push("caretaker-program");
  return ids;
}

function sectionFromPurpose(title: string): string {
  const slug = pageSlug(title);
  if (slug === "" || slug === "home") return "hero";
  if (slug === "contact") return "contact-form";
  if (slug === "about") return "story";
  if (slug === "privacy" || slug === "terms") return "policy";
  if (slug === "blog") return "posts";
  return slug;
}

/** Drop a placeholder suffix so an old sitemap cannot show `about-main`. */
function shownSections(sections: readonly string[]): string[] {
  const ids: string[] = [];
  for (const section of sections) {
    const next = section.trim().replace(/-main$/i, "");
    if (next === "" || ids.includes(next)) continue;
    ids.push(next);
  }
  return placeFiltersBeforeResults(ids.length > 0 ? ids : ["overview"]);
}

/** Filters come before a grid or a map of results. Other sections keep their order. */
function placeFiltersBeforeResults(sections: readonly string[]): string[] {
  const filterAt = sections.indexOf("filters");
  if (filterAt < 0) return [...sections];
  const firstResult = sections.findIndex((id) => id === "grid" || id === "map");
  if (firstResult < 0 || filterAt < firstResult) return [...sections];
  const next = sections.filter((id) => id !== "filters");
  const insertAt = next.findIndex((id) => id === "grid" || id === "map");
  next.splice(insertAt, 0, "filters");
  return next;
}

function parseSitemap(text: string): SitemapPage[] {
  const pages: SitemapPage[] = [];
  let group: SitemapPage["group"] = "primary";
  let current: SitemapPage | null = null;
  for (const line of text.split(/\n/)) {
    const trimmed = line.trim();
    if (/^##\s+footer\b/i.test(trimmed)) {
      group = "footer";
      current = null;
      continue;
    }
    if (/^##\s+primary\b/i.test(trimmed)) {
      group = "primary";
      current = null;
      continue;
    }
    if (/^- /.test(line)) {
      const match = /^- (.+?) at (\S+)\s*$/.exec(trimmed);
      if (match?.[1] === undefined || match[2] === undefined) continue;
      current = { title: match[1].trim(), route: match[2].trim(), sections: [], group };
      pages.push(current);
      continue;
    }
    if (current !== null && /^\s+-\s+/.test(line)) current.sections.push(line.replace(/^\s+-\s+/, "").trim());
  }
  return pages;
}

function reviseSitemap(pages: readonly SitemapPage[], text: string): { pages: SitemapPage[]; applied: boolean } {
  const commands = text
    .split(/\n+|(?<=\.)\s+/)
    .map((part) => part.trim().replace(/\.+$/, "").trim())
    .filter((part) => part !== "");
  let next = pages.map((page) => ({ ...page, sections: [...page.sections] }));
  let applied = false;
  for (const command of commands) {
    const revised = reviseOne(next, command);
    if (revised === null) continue;
    next = revised;
    applied = true;
  }
  return { pages: next, applied };
}

function reviseOne(pages: SitemapPage[], command: string): SitemapPage[] | null {
  const under = /^(?:please\s+)?(?:add|insert)\s+(?:an?\s+)?(.+?)\s+page\s+under\s+(.+)$/i.exec(command);
  if (under?.[1] !== undefined && under[2] !== undefined) return addPage(pages, under[1], under[2]);
  const add = /^(?:please\s+)?(?:add|insert)\s+(?:an?\s+)?(.+?)\s+page$/i.exec(command);
  if (add?.[1] !== undefined) return addPage(pages, add[1], "");
  const rename = /^rename\s+(.+?)\s+to\s+(.+)$/i.exec(command);
  if (rename?.[1] !== undefined && rename[2] !== undefined) return renamePage(pages, rename[1], rename[2]);
  const move = /^move\s+(.+?)\s+(?:under|below|into)\s+(.+)$/i.exec(command);
  if (move?.[1] !== undefined && move[2] !== undefined) return movePage(pages, move[1], move[2]);
  const remove = /^(?:please\s+)?(?:remove|delete|drop)\s+(?:the\s+)?(.+?)(?:\s+page)?$/i.exec(command);
  if (remove?.[1] !== undefined) return removePage(pages, remove[1]);
  return null;
}

function addPage(pages: SitemapPage[], rawTitle: string, rawParent: string): SitemapPage[] | null {
  const title = cleanTitle(rawTitle);
  if (title === "") return null;
  if (pages.some((page) => sameTitle(page.title, title))) return pages;
  const parent = cleanTitle(rawParent);
  const parentIndex = pages.findIndex((page) => sameTitle(page.title, parent));
  const group = parentIndex >= 0 ? pages[parentIndex]?.group ?? groupFor(title) : groupFor(title);
  const page = makePage(title, group);
  const copy = [...pages];
  if (parentIndex >= 0) copy.splice(parentIndex + 1, 0, page);
  else copy.push(page);
  return copy;
}

function removePage(pages: SitemapPage[], rawTitle: string): SitemapPage[] | null {
  const title = cleanTitle(rawTitle);
  if (title === "" || !pages.some((page) => sameTitle(page.title, title))) return null;
  return pages.filter((page) => !sameTitle(page.title, title));
}

function renamePage(pages: SitemapPage[], rawFrom: string, rawTo: string): SitemapPage[] | null {
  const from = cleanTitle(rawFrom);
  const to = cleanTitle(rawTo);
  if (from === "" || to === "") return null;
  const index = pages.findIndex((page) => sameTitle(page.title, from));
  const current = index >= 0 ? pages[index] : undefined;
  if (current === undefined) return null;
  if (pages.some((page, place) => place !== index && sameTitle(page.title, to))) return null;
  const copy = pages.map((page) => ({ ...page, sections: [...page.sections] }));
  const target = copy[index];
  if (target === undefined) return null;
  target.title = to;
  target.route = routeFor(to);
  target.group = groupFor(to);
  return copy;
}

function movePage(pages: SitemapPage[], rawTitle: string, rawParent: string): SitemapPage[] | null {
  const title = cleanTitle(rawTitle);
  const parent = cleanTitle(rawParent);
  const index = pages.findIndex((page) => sameTitle(page.title, title));
  const current = index >= 0 ? pages[index] : undefined;
  if (current === undefined || parent === "") return null;
  const copy = pages.filter((_, place) => place !== index).map((page) => ({ ...page, sections: [...page.sections] }));
  const parentIndex = copy.findIndex((page) => sameTitle(page.title, parent));
  const moved = { ...current, sections: [...current.sections], group: parentIndex >= 0 ? copy[parentIndex]?.group ?? current.group : current.group };
  if (FOOTER_TITLES.has(moved.title.toLowerCase())) moved.group = "footer";
  if (parentIndex >= 0) copy.splice(parentIndex + 1, 0, moved);
  else copy.push(moved);
  return copy;
}

function makePage(title: string, group: SitemapPage["group"]): SitemapPage {
  return {
    title,
    route: routeFor(title),
    sections: [sectionFromPurpose(title)],
    group: FOOTER_TITLES.has(title.toLowerCase()) ? "footer" : group,
  };
}

function cleanTitle(raw: string): string {
  return raw.replace(/^["']|["']$/g, "").replace(/\s+/g, " ").trim();
}

function sameTitle(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function groupFor(title: string): SitemapPage["group"] {
  return FOOTER_TITLES.has(title.toLowerCase()) ? "footer" : "primary";
}

function routeFor(title: string): string {
  if (title.toLowerCase() === "home") return "/";
  const slug = pageSlug(title);
  return slug === "" ? "/" : `/${slug}`;
}

function pageSlug(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function box(label: string): string {
  const text = label.replace(/[|]/g, "/");
  const width = Math.max(8, text.length);
  const bar = `+${"-".repeat(width + 2)}+`;
  return `${bar}\n| ${text.padEnd(width, " ")} |\n${bar}`;
}

function briefCorpus(brief: string, answers: readonly BrandAnswer[]): string {
  const parts = [brief];
  for (const answer of answers) {
    if (answer.status === "SKIPPED" || answer.status === "NOT_APPLICABLE" || answer.status === "UNANSWERED") continue;
    const value = answer.value.trim();
    if (value !== "") parts.push(value);
  }
  return parts.join("\n");
}

function briefAnswers(answers: readonly BrandAnswer[]): BriefAnswer[] {
  return answers.map((answer, index) => ({
    id: answer.id ?? `stage-${index + 1}`,
    value: answer.value,
    ...(answer.status === undefined ? {} : { status: answer.status }),
  }));
}

function resolveAnswers(projectDir: string, provided: readonly BrandAnswer[] | undefined): BrandAnswer[] {
  if (provided !== undefined && provided.length > 0) return [...provided];
  return loadInterviewAnswers(projectDir);
}

function loadInterviewAnswers(projectDir: string): BrandAnswer[] {
  const file = path.join(projectDir, ".hitchhiker", "interview.json");
  if (!existsSync(file)) return [];
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    const list = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.answers)
        ? parsed.answers
        : [];
    const answers: BrandAnswer[] = [];
    for (const item of list) {
      if (!isRecord(item) || typeof item.id !== "string" || typeof item.value !== "string") continue;
      const answer: BrandAnswer = { id: item.id, value: item.value };
      if (typeof item.status === "string") answer.status = item.status;
      answers.push(answer);
    }
    return answers;
  } catch {
    return [];
  }
}

function fontsFor(projectDir: string): DesignFontChoice | null {
  try {
    const deal = readDirectionDeal(projectDir);
    if (deal?.pickedId === null || deal?.pickedId === undefined) return null;
    const picked = deal.directions.find((direction) => direction.id === deal.pickedId);
    if (picked === undefined || picked.display.trim() === "" || picked.body.trim() === "") return null;
    return { display: picked.display.trim(), body: picked.body.trim(), source: "picked direction" };
  } catch {
    return null;
  }
}

/**
 * A pick rewrites the style guide from the kit and the picked pair.
 * Sitemap and wireframe approvals stay. The guide is approved again.
 * A missing DESIGN.md is left alone so a pick before the guide does nothing.
 */
function refreshStyleGuideAfterDirection(projectDir: string): void {
  try {
    const designPath = path.join(projectDir, "DESIGN.md");
    if (!existsSync(designPath)) return;
    let brief = "";
    try {
      brief = readFileSync(path.join(projectDir, ".hitchhiker", "SITE-BRIEF.md"), "utf8");
    } catch {
      brief = "";
    }
    const answers = loadInterviewAnswers(projectDir);
    writeDesignMd(projectDir, brief, answers, fontsFor(projectDir));
    const state = readApprovals(projectDir);
    if (
      state.styleGuide === undefined &&
      state.prebuild === undefined &&
      state.lookAndFeel === undefined &&
      state.warningsAck !== true
    ) {
      return;
    }
    delete state.styleGuide;
    delete state.lookAndFeel;
    delete state.prebuild;
    delete state.warningsAck;
    writeApprovals(projectDir, state);
  } catch {
    // A lint failure must not undo the saved pick.
  }
}

function readApprovals(projectDir: string): StageApprovals {
  const file = path.join(projectDir, STAGE_APPROVALS_REL);
  if (!existsSync(file)) return {};
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(parsed)) throw new Error("design-stages.json must be an object.");
  const state: StageApprovals = {};
  if (typeof parsed.sitemap === "string" && parsed.sitemap.trim() !== "") state.sitemap = parsed.sitemap;
  if (typeof parsed.wireframe === "string" && parsed.wireframe.trim() !== "") state.wireframe = parsed.wireframe;
  if (typeof parsed.styleGuide === "string" && parsed.styleGuide.trim() !== "") state.styleGuide = parsed.styleGuide;
  if (typeof parsed.direction === "string" && parsed.direction.trim() !== "") state.direction = parsed.direction;
  if (typeof parsed.lookAndFeel === "string" && parsed.lookAndFeel.trim() !== "") state.lookAndFeel = parsed.lookAndFeel;
  if (typeof parsed.prebuild === "string" && parsed.prebuild.trim() !== "") state.prebuild = parsed.prebuild;
  if (parsed.warningsAck === true) state.warningsAck = true;
  return state;
}

function writeApprovals(projectDir: string, state: StageApprovals): void {
  const body: StageApprovals = {};
  if (state.sitemap !== undefined) body.sitemap = state.sitemap;
  if (state.wireframe !== undefined) body.wireframe = state.wireframe;
  if (state.styleGuide !== undefined) body.styleGuide = state.styleGuide;
  if (state.direction !== undefined) body.direction = state.direction;
  if (state.lookAndFeel !== undefined) body.lookAndFeel = state.lookAndFeel;
  if (state.prebuild !== undefined) body.prebuild = state.prebuild;
  if (state.warningsAck === true) body.warningsAck = true;
  writeFileSync(path.join(projectDir, STAGE_APPROVALS_REL), `${JSON.stringify(body, null, 2)}\n`, "utf8");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

onDirectionPicked(refreshStyleGuideAfterDirection);

onDirectionDealSaved((projectDir, deal) => {
  if (deal.pickedId !== null && deal.directions.some((direction) => direction.id === deal.pickedId)) return;
  clearLostPick(projectDir);
});

onDesignMdWritten((projectDir) => {
  const state = readApprovals(projectDir);
  if (state.styleGuide === undefined) return;
  delete state.styleGuide;
  writeApprovals(projectDir, state);
});
