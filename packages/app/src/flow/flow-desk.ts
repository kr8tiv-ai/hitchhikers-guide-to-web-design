/**
 * Desk pages for taste, tailored gallery, logo ideas, and section design.
 * Each choice writes the brief, the saved flow, and the project files.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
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
  compileApprovedBuildInputs,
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
  galleryMatchPending,
  showGalleryMatchNow,
  prepareTailoredGallery,
  readApprovedPreview,
  readFlow,
  readFlowBuildJob,
  readLogoIdeas,
  readSectionFlow,
  readyForBuild,
  readSiteBrief,
  readTailored,
  readTaste,
  recordTailoredReaction,
  scheduleGalleryMatch,
  refineLogo,
  savedLogoFile,
  savePickedLogo,
  showMoreLogoIdeas,
  skipTailored,
  startApprovedFlowBuild,
  startLogoIdeas,
  startSectionChoice,
  finishBuiltSiteWithFilm,
  siteNeedsRebuild,
  siteOutputReady,
  readBuildRun,
  siteBuildSettled,
  startChatSiteBuild,
  tasteSummary,
  toggleSection,
  useUploadedLogo,
  writeApprovedSiteOutput,
  writeFlow,
  writeFlowBuildJob,
  writeTaste,
  writeTailored,
  type FlowPhase,
  type GalleryEntry,
  type SectionTransitionId,
  type TasteChoice,
} from "@hitchhiker/engine";
import { packagedPackage } from "@hitchhiker/engine";
import { bindGuidedSampleBuild, isGuidedSampleProject, writeGuidedSampleSite } from "../guided-sample.ts";
import { parseMultipartForm } from "../server/uploads.ts";
import { galleryPreviewFile } from "./preview-file.ts";
import { renderLocked, renderLogoView, renderSectionView, renderTailoredGallery, renderTasteView } from "./views.ts";

const FORM_LIMIT = 8 * 1024 * 1024;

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

export function chatFlowPanel(projectDir: string): { step: number; part: string; html: string; gallery: boolean } {
  ensureFlow(projectDir);
  const taste = readTaste(projectDir);
  const gallery = readTailored(projectDir);
  const flow = readFlow(projectDir);
  if (!taste.done) {
    return { step: 3, part: "Part 3 of 6. Finding your taste", html: openTaste(projectDir, false), gallery: false };
  }
  if (!gallery.continued && !gallery.skipped) {
    return { step: 3, part: "Part 3 of 6. Four sites picked for you", html: openTailoredGallery(projectDir), gallery: true };
  }
  if (!flow.approved.includes("brand")) {
    return { step: 4, part: "Part 4 of 6. Brand and look", html: openLogo(projectDir), gallery: false };
  }
  return { step: 5, part: "Part 5 of 6. Sections", html: openSections(projectDir), gallery: false };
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
  showGalleryMatchNow(projectDir, pack.entries);
  const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  const opened = prepareTailoredGallery(projectDir, pack.entries, answers);
  return renderTailoredGallery(opened.cards, opened.state, readTaste(projectDir), galleryMatchPending(projectDir));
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
  const saved = savedLogoFile(projectDir);
  return renderLogoView(logo, name, ownerHasLogo(logoAnswer), saved === null ? "" : "/saved-logo");
}

export function openSections(projectDir: string): string {
  const flow = ensureFlow(projectDir);
  if (!canStartPhase(flow, "sections") && flow.phase !== "sections") return renderLocked("sections");
  const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  const name = answers.find((answer) => answer.id === "Q-01")?.value || "your site";
  const state = startSectionChoice(projectDir, answers, name);
  const job = readFlowBuildJob(projectDir);
  return renderSectionView(
    state,
    name,
    job?.error ?? "",
    job?.jobId ?? "",
    siteOutputReady(projectDir),
    siteNeedsRebuild(projectDir).needed,
  );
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
  try {
    const next = await applyScope(projectDir, scope, form);
    res.writeHead(303, { location: form.from === "/" ? "/" : next });
    res.end();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "That choice could not be saved.";
    sendText(res, 400, message);
  }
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
  scheduleGalleryMatch(projectDir);
  applyFlowChoice(projectDir, `taste-${choice}`, tasteSummary(next));
  if (next.done) {
    let flow = ensureFlow(projectDir);
    if (!flow.approved.includes("taste")) flow = approvePhase(flow, "taste");
    writeFlow(projectDir, flow);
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
    const existing = existingReference(projectDir);
    applyFlowChoice(projectDir, "gallery-skip", existing === "" ? "Gallery skipped." : existing);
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
    if (form.bytes === undefined || form.bytes.length === 0) {
      throw new Error("Choose a logo file before uploading.");
    }
    const saved = useUploadedLogo(projectDir, form.filename === "" ? "logo.svg" : form.filename, form.bytes);
    applyFlowChoice(projectDir, "logo-upload", saved.pickedId ?? "logo.svg");
    return "/logo-ideas";
  } else if (form.action === "save") {
    const current = readLogoIdeas(projectDir);
    if (!current.uploaded) savePickedLogo(projectDir);
    const logo = compileApprovedBuildInputs(projectDir).logo;
    applyFlowChoice(projectDir, "logo-pick", logo.assetId === "" ? "logo.svg" : logo.assetId);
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
    const picked = readSectionFlow(projectDir);
    if (!picked.awaitingTransition && !readyForBuild(picked)) {
      beginSectionDesign(projectDir, name, tasteSummary(readTaste(projectDir)));
    }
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
      const job = startApprovedFlowBuild(projectDir);
      if (isGuidedSampleProject(projectDir)) {
        bindGuidedSampleBuild(projectDir);
        writeGuidedSampleSite(projectDir);
      } else {
        writeApprovedSiteOutput(projectDir);
        const dist = path.join(projectDir, "dist");
        if (existsSync(dist) && !statSync(dist).isDirectory()) {
          throw new Error("The site output folder is blocked. Remove the file named dist and retry.");
        }
        await startChatSiteBuild(projectDir);
        void settleChatBuild(projectDir);
      }
      approveNamed(projectDir, "sections");
      applyFlowChoice(projectDir, "section-pick", readSectionFlow(projectDir).picks.map((pick) => pick.title).join(", "));
      writeFlowBuildJob(
        projectDir,
        isGuidedSampleProject(projectDir) ? { ...job, jobId: "", error: "" } : { ...job, error: "" },
      );
      return "/sections";
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "The build could not start.";
      writeFlowBuildJob(projectDir, { jobId: "", revision: "", preview: "", error: message });
      return "/sections";
    }
  }
  return "/sections";
}

async function settleChatBuild(projectDir: string): Promise<void> {
  try {
    await siteBuildSettled(projectDir);
    const run = readBuildRun(projectDir);
    if (run !== null && (run.status === "failed" || run.status === "interrupted")) {
      const job = readFlowBuildJob(projectDir);
      writeFlowBuildJob(projectDir, {
        jobId: "",
        revision: job?.revision ?? "",
        preview: job?.preview ?? "",
        error: run.reason.trim() === "" ? "The site build did not finish." : run.reason,
      });
      return;
    }
    await finishBuiltSiteWithFilm(projectDir);
    const job = readFlowBuildJob(projectDir);
    writeFlowBuildJob(projectDir, {
      jobId: "",
      revision: job?.revision ?? "",
      preview: job?.preview ?? "",
      error: "",
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "The site build did not finish.";
    const job = readFlowBuildJob(projectDir);
    writeFlowBuildJob(projectDir, { jobId: "", revision: job?.revision ?? "", preview: job?.preview ?? "", error: message });
  }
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
  let flow = readFlow(projectDir);
  if (canStartPhase(flow, phase) || flow.phase === phase) flow = approvePhase(flow, phase);
  writeFlow(projectDir, flow);
}

function existingReference(projectDir: string): string {
  const brief = readSiteBrief(projectDir) ?? "";
  const match = /^##\s+References\s*$/im.exec(brief);
  if (match !== null && match.index !== undefined) {
    const rest = brief.slice(match.index + match[0].length);
    const next = rest.search(/\n##\s+/);
    const value = (next === -1 ? rest : rest.slice(0, next)).trim();
    if (value !== "" && value !== "Gallery skipped.") return value;
  }
  const answers = loadFacts(projectDir).answers;
  return answers.find((answer) => answer.id === "Q-18")?.value || answers.find((answer) => answer.id === "Q-04")?.value || "";
}

interface FormBody {
  csrf: string;
  action: string;
  value: string;
  note: string;
  title: string;
  filename: string;
  from: string;
  bytes?: Buffer;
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
  const body = Buffer.concat(chunks);
  const contentType = String(req.headers["content-type"] ?? "");
  if (contentType.toLowerCase().includes("multipart/form-data")) {
    const parsed = parseMultipartForm(body, contentType);
    if ("error" in parsed) {
      return {
        csrf: "",
        action: "upload",
        value: "",
        note: "",
        title: "",
        filename: "",
        from: "",
      };
    }
    const file = parsed.files[0];
    return {
      csrf: parsed.fields.csrf ?? "",
      action: parsed.fields.action ?? "",
      value: parsed.fields.value ?? "",
      note: parsed.fields.note ?? "",
      title: parsed.fields.title ?? "",
      filename: file?.filename ?? parsed.fields.filename ?? "",
      from: parsed.fields.from ?? "",
      ...(file === undefined ? {} : { bytes: file.data }),
    };
  }
  const params = new URLSearchParams(body.toString("utf8"));
  return {
    csrf: params.get("csrf") ?? "",
    action: params.get("action") ?? "",
    value: params.get("value") ?? "",
    note: params.get("note") ?? "",
    title: params.get("title") ?? "",
    filename: params.get("filename") ?? "",
    from: params.get("from") ?? "",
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

export function sendApprovedPreview(res: ServerResponse, projectDir: string): void {
  const html = readApprovedPreview(projectDir);
  if (html === null) {
    sendText(res, 404, "The approved preview is not ready.");
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(html);
}

export function sendSavedBrandLogo(res: ServerResponse, projectDir: string): void {
  const file = savedLogoFile(projectDir);
  if (file === null) {
    sendText(res, 404, "No saved logo is on the desk.");
    return;
  }
  const body = readFileSync(file);
  const type = file.endsWith(".svg")
    ? "image/svg+xml"
    : file.endsWith(".png")
      ? "image/png"
      : file.endsWith(".webp")
        ? "image/webp"
        : "image/jpeg";
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}
