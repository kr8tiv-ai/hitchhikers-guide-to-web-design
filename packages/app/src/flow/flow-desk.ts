/**
 * Desk pages for taste, tailored gallery, logo ideas, and section design.
 * Each choice writes the brief, the saved flow, and the project files.
 */

import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import {
  addSection,
  applyFlowChoice,
  applyTasteChoice,
  approvePhase,
  askSectionChange,
  beginSectionDesign,
  canStartPhase,
  chooseTransition,
  continueTailored,
  dealTailored,
  editEarlierPhase,
  emptyFlow,
  loadFacts,
  loadGallery,
  moreSectionOptions,
  ownerHasLogo,
  pickLogo,
  pickSectionOption,
  prepareTailoredGallery,
  readFlow,
  readLogoIdeas,
  readSectionFlow,
  readTailored,
  readTaste,
  recordTailoredReaction,
  refineLogo,
  refreshGalleryMatch,
  savePickedLogo,
  showMoreLogoIdeas,
  skipTailored,
  startLogoIdeas,
  startSectionChoice,
  startSiteBuild,
  tasteSummary,
  toggleSection,
  useUploadedLogo,
  writeFlow,
  writeTaste,
  writeTailored,
  type FlowPhase,
  type GalleryEntry,
  type SectionTransitionId,
  type TasteChoice,
} from "@hitchhiker/engine";
import { packagedPackage } from "@hitchhiker/engine";
import { galleryPreviewFile } from "./preview-file.ts";
import { renderLocked, renderLogoView, renderSectionView, renderTailoredGallery, renderTasteView } from "./views.ts";

const FORM_LIMIT = 1024 * 1024;

export function galleryPackEntries(): { entries: GalleryEntry[]; error: string | null } {
  const fromEnv = process.env.HH_GALLERY_FILE;
  const file =
    fromEnv !== undefined && fromEnv.trim() !== ""
      ? fromEnv
      : path.join(packagedPackage("knowledge"), "galleries", "curated.json");
  try {
    return { entries: loadGallery(file), error: null };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "The gallery pack could not be read.";
    return { entries: [], error: message };
  }
}

export function openTaste(projectDir: string, change: boolean): string {
  let flow = ensureFlow(projectDir);
  if (change) flow = writeFlow(projectDir, editEarlierPhase(flow, "taste"));
  if (!canStartPhase(flow, "taste") && flow.phase !== "taste") return renderLocked("taste");
  return renderTasteView(readTaste(projectDir), flow);
}

export function openTailoredGallery(projectDir: string): string {
  const flow = ensureFlow(projectDir);
  if (!canStartPhase(flow, "taste") && flow.phase !== "taste" && flow.phase !== "brand") {
    // Gallery stays reachable from the desk nav. A missing earlier approval still shows the four sites.
  }
  const pack = galleryPackEntries();
  if (pack.error !== null) {
    return `<section id="hh-gallery" data-phase="error"><h1 class="hh-headline">The gallery pack is invalid</h1><p>${escapeHtml(pack.error)}</p></section>`;
  }
  const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  refreshGalleryMatch(projectDir, pack.entries, answers);
  const opened = prepareTailoredGallery(projectDir, pack.entries, answers);
  return renderTailoredGallery(opened.cards, opened.state, readTaste(projectDir));
}

export function openLogo(projectDir: string): string {
  const flow = ensureFlow(projectDir);
  if (!canStartPhase(flow, "brand") && flow.phase !== "brand") return renderLocked("brand");
  const answers = loadFacts(projectDir).answers;
  const name = answers.find((answer) => answer.id === "Q-01")?.value || "your site";
  const logoAnswer = answers.find((answer) => answer.id === "Q-04")?.value ?? "";
  let logo = readLogoIdeas(projectDir);
  if (!ownerHasLogo(logoAnswer) && logo.options.length === 0 && !logo.uploaded) {
    logo = startLogoIdeas(projectDir, name);
  }
  return renderLogoView(logo, name, ownerHasLogo(logoAnswer));
}

export function openSections(projectDir: string): string {
  const flow = ensureFlow(projectDir);
  if (!canStartPhase(flow, "sections") && flow.phase !== "sections") return renderLocked("sections");
  const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  const name = answers.find((answer) => answer.id === "Q-01")?.value || "your site";
  const state = startSectionChoice(projectDir, answers, name);
  return renderSectionView(state, name);
}

export async function handleFlowPost(
  req: IncomingMessage,
  res: ServerResponse,
  projectDir: string,
  token: string,
  scope: string,
  tokensMatch: (left: string, right: string) => boolean,
): Promise<void> {
  const form = await readForm(req);
  if (form === null) {
    sendText(res, 413, "That request is too large.");
    return;
  }
  if (!tokensMatch(token, form.csrf)) {
    sendText(res, 403, "The desk refused this request. Reload the page.");
    return;
  }
  const next = await applyScope(projectDir, scope, form);
  res.writeHead(303, { location: next });
  res.end();
}

export function sendPreview(res: ServerResponse, id: string, projectDir: string): void {
  const file = galleryPreviewFile(id.replace(/\.jpg$/i, ""), projectDir);
  if (file === null) {
    sendText(res, 404, "That preview is not on the desk.");
    return;
  }
  const body = readFileSync(file);
  res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store" });
  res.end(body);
}

export function sendSectionImage(res: ServerResponse, name: string, projectDir: string): void {
  const safe = path.basename(name);
  const file = path.join(projectDir, ".hitchhiker", "section-design", safe);
  try {
    const body = readFileSync(file);
    res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" });
    res.end(body);
  } catch {
    sendText(res, 404, "That design is not ready.");
  }
}

async function applyScope(projectDir: string, scope: string, form: FormBody): Promise<string> {
  if (scope === "taste") return applyTaste(projectDir, form);
  if (scope === "gallery") return applyGallery(projectDir, form);
  if (scope === "logo") return applyLogo(projectDir, form);
  if (scope === "sections") return applySections(projectDir, form);
  return "/";
}

function applyTaste(projectDir: string, form: FormBody): string {
  const choice = form.action as TasteChoice;
  const next = writeTaste(projectDir, applyTasteChoice(readTaste(projectDir), choice, form.note));
  applyFlowChoice(projectDir, `taste-${choice}`, tasteSummary(next));
  if (next.done) {
    let flow = ensureFlow(projectDir);
    if (!flow.approved.includes("taste")) flow = approvePhase(flow, "taste");
    writeFlow(projectDir, flow);
    const pack = galleryPackEntries().entries;
    refreshGalleryMatch(
      projectDir,
      pack,
      loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value })),
    );
    return "/gallery";
  }
  return "/taste";
}

function applyGallery(projectDir: string, form: FormBody): string {
  const pack = galleryPackEntries().entries;
  let state = readTailored(projectDir);
  if (form.action === "love" || form.action === "not-for-me") {
    state = recordTailoredReaction(state, form.value, form.action);
    writeTailored(projectDir, state);
    applyFlowChoice(projectDir, form.action === "love" ? "gallery-love" : "gallery-not-for-me", form.value);
    return "/gallery";
  }
  if (form.action === "more") {
    const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
    const dealt = dealTailored(state, pack, { answers, traits: readTaste(projectDir).traits });
    writeTailored(projectDir, dealt.state);
    applyFlowChoice(projectDir, "gallery-more", dealt.cards.map((card) => card.name).join(", "));
    return "/gallery";
  }
  if (form.action === "skip") {
    writeTailored(projectDir, skipTailored(state));
    applyFlowChoice(projectDir, "gallery-skip", "Gallery skipped.");
    approveNamed(projectDir, "taste");
    return "/logo-ideas";
  }
  writeTailored(projectDir, continueTailored(state));
  const loved = readTailored(projectDir).picks.join(", ");
  applyFlowChoice(projectDir, "gallery-continue", loved === "" ? "No gallery sites chosen." : loved);
  approveNamed(projectDir, "taste");
  return "/logo-ideas";
}

function applyLogo(projectDir: string, form: FormBody): string {
  const name = loadFacts(projectDir).answers.find((answer) => answer.id === "Q-01")?.value || "your site";
  if (form.action === "pick") {
    pickLogo(projectDir, form.value);
    applyFlowChoice(projectDir, "logo-pick", form.value);
  } else if (form.action === "more") {
    showMoreLogoIdeas(projectDir, name);
    applyFlowChoice(projectDir, "logo-more", "Three more logo ideas.");
  } else if (form.action === "refine") {
    refineLogo(projectDir, name, form.note === "" ? "make it simpler" : form.note);
    applyFlowChoice(projectDir, "logo-refine", form.note === "" ? "make it simpler" : form.note);
  } else if (form.action === "upload") {
    useUploadedLogo(projectDir, form.filename === "" ? "logo.svg" : form.filename);
    applyFlowChoice(projectDir, "logo-upload", "Added");
    approveNamed(projectDir, "brand");
    return "/sections";
  } else if (form.action === "save") {
    savePickedLogo(projectDir);
    applyFlowChoice(projectDir, "logo-pick", "Logo saved in the branding kit.");
    approveNamed(projectDir, "brand");
    return "/sections";
  }
  return "/logo-ideas";
}

async function applySections(projectDir: string, form: FormBody): Promise<string> {
  const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  const name = answers.find((answer) => answer.id === "Q-01")?.value || "your site";
  startSectionChoice(projectDir, answers, name);
  if (form.action === "toggle") {
    const state = readSectionFlow(projectDir);
    const current = state.sections.find((section) => section.id === form.value);
    toggleSection(projectDir, form.value, current?.included !== true);
    applyFlowChoice(projectDir, "section-toggle", form.value);
  } else if (form.action === "add") {
    addSection(projectDir, form.title);
    applyFlowChoice(projectDir, "section-add", form.title);
  } else if (form.action === "design") {
    beginSectionDesign(projectDir, name, tasteSummary(readTaste(projectDir)));
  } else if (form.action === "pick") {
    pickSectionOption(projectDir, form.value);
    applyFlowChoice(projectDir, "section-pick", form.value);
  } else if (form.action === "more") {
    moreSectionOptions(projectDir, name);
    applyFlowChoice(projectDir, "section-more", "Four more designs.");
  } else if (form.action === "change" || form.action === "edit") {
    askSectionChange(projectDir, form.note === "" ? "Change this design." : form.note);
    applyFlowChoice(projectDir, "section-change", form.note === "" ? "Change this design." : form.note);
  } else if (form.action === "transition" || form.action === "everywhere") {
    const transition = (form.value || "gentle-fade") as SectionTransitionId;
    chooseTransition(projectDir, transition, form.action === "everywhere");
    applyFlowChoice(projectDir, form.action === "everywhere" ? "transition-everywhere" : "transition-pick", transition);
    const state = readSectionFlow(projectDir);
    if (!state.built && !state.awaitingTransition) beginSectionDesign(projectDir, name, tasteSummary(readTaste(projectDir)));
  } else if (form.action === "back") {
    const { goBackSection } = await import("@hitchhiker/engine");
    goBackSection(projectDir);
  } else if (form.action === "build") {
    try {
      await startSiteBuild(projectDir);
    } catch {
      // The section picks stay saved even when the build cannot start yet.
    }
    approveNamed(projectDir, "sections");
    applyFlowChoice(projectDir, "section-pick", readSectionFlow(projectDir).picks.map((pick) => pick.title).join(", "));
    return "/";
  }
  return "/sections";
}

function ensureFlow(projectDir: string) {
  let flow = readFlow(projectDir);
  if (flow.approved.length === 0 && flow.phase === "connect") {
    const answers = loadFacts(projectDir).answers;
    if (answers.length > 0) {
      flow = approvePhase(approvePhase(emptyFlow(), "connect"), "project");
      writeFlow(projectDir, flow);
    }
  }
  return flow;
}

function approveNamed(projectDir: string, phase: FlowPhase): void {
  let flow = ensureFlow(projectDir);
  const index = ["connect", "project", "taste", "brand", "sections", "build", "publish"].indexOf(phase);
  for (const earlier of ["connect", "project", "taste", "brand", "sections", "build", "publish"].slice(0, index)) {
    if (!flow.approved.includes(earlier as FlowPhase)) flow = approvePhase(flow, earlier as FlowPhase);
  }
  if (canStartPhase(flow, phase) || flow.phase === phase) flow = approvePhase(flow, phase);
  writeFlow(projectDir, flow);
}

interface FormBody {
  csrf: string;
  action: string;
  value: string;
  note: string;
  title: string;
  filename: string;
}

async function readForm(req: IncomingMessage): Promise<FormBody | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > FORM_LIMIT) return null;
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  const params = new URLSearchParams(raw);
  return {
    csrf: params.get("csrf") ?? "",
    action: params.get("action") ?? "",
    value: params.get("value") ?? "",
    note: params.get("note") ?? "",
    title: params.get("title") ?? "",
    filename: params.get("filename") ?? "",
  };
}

function sendText(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(`${text}\n`);
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export async function saveUploadedLogo(projectDir: string, filename: string, bytes: Buffer): Promise<void> {
  const dir = path.join(projectDir, ".hitchhiker", "brand");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, path.basename(filename)), bytes);
}
