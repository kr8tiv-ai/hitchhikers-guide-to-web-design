/**
 * Desk pages for taste, tailored gallery, logo ideas, and section design.
 * Each choice writes the brief, the saved flow, and the project files.
 */

import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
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
  clearTransitionError,
  compileApprovedBuildInputs,
  continueTailored,
  dealTailored,
  editEarlierPhase,
  emptyFlow,
  loadFacts,
  loadGallery,
  logoBriefFromAnswers,
  moreSectionOptions,
  ownerHasLogo,
  pickLogo,
  pickSectionOption,
  galleryMatchPending,
  showGalleryMatchNow,
  prepareTailoredGallery,
  readApprovedPreview,
  readBriefDesk,
  readBuildRun,
  readChatBuildProgress,
  readFlow,
  readFlowBuildJob,
  readLogoIdeas,
  readSectionFlow,
  readyForBuild,
  readSiteBrief,
  readTailored,
  readTaste,
  recordTailoredReaction,
  rememberTransition,
  rememberTransitionNote,
  retryLogoImagine,
  retrySectionImagine,
  sampleFontPairings,
  transitionClipRel,
  scheduleGalleryMatch,
  videoWanted,
  refineLogo,
  savedLogoFile,
  savePickedLogo,
  showMoreLogoIdeas,
  siteOutputReady,
  skipTailored,
  startLogoIdeas,
  startSectionChoice,
  finishBuiltSiteWithFilm,
  siteNeedsRebuild,
  siteBuildInFlight,
  siteBuildSettled,
  ensureChatBrief,
  setChatImagineDeps,
  startChatSiteBuild,
  tasteSummary,
  writeBriefHeading,
  toggleSection,
  useUploadedLogo,
  writeApprovedBuildInputs,
  writeFlow,
  writeFlowBuildJob,
  writeTaste,
  writeTailored,
  MOTION_STYLES,
  VIDEO_CHOICES,
  type FlowPhase,
  type GalleryEntry,
  type MotionStyle,
  type SectionTransitionId,
  type TasteChoice,
  type VideoChoice,
} from "@hitchhiker/engine";
import { packagedPackage } from "@hitchhiker/engine";
import { bindGuidedSampleBuild, isGuidedSampleProject, writeGuidedSampleSite } from "../guided-sample.ts";
import { parseMultipartForm } from "../server/uploads.ts";
import { galleryPreviewFile } from "./preview-file.ts";
import { awaitFlowImagine, flowImaginePending, scheduleFlowImagine } from "./flow-imagine.ts";
import { deskImagineDeps } from "../server/desk-imagine.ts";
import { prepareFlowBuild } from "./flow-build.ts";
import { renderLocked, renderLogoView, renderMotionVideoStep, renderSectionView, renderTailoredGallery, renderTasteView } from "./views.ts";

const FORM_LIMIT = 8 * 1024 * 1024;
// Include preparation and film assembly alongside the shared engine queue.
const buildingProjects = new Set<string>();

export function flowBuildPending(projectDir: string): boolean {
  return buildingProjects.has(path.resolve(projectDir)) || siteBuildInFlight(projectDir);
}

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

export function chatFlowPanel(projectDir: string): { step: number; part: string; html: string; gallery: boolean; imagine: boolean } | null {
  ensureFlow(projectDir);
  const taste = readTaste(projectDir);
  const gallery = readTailored(projectDir);
  const flow = readFlow(projectDir);
  if (!taste.done) {
    return { step: 3, part: "Part 3 of 6. Finding your taste", html: openTaste(projectDir, false), gallery: false, imagine: false };
  }
  if (!gallery.continued && !gallery.skipped) {
    return { step: 3, part: "Part 3 of 6. Four sites picked for you", html: openTailoredGallery(projectDir), gallery: true, imagine: false };
  }
  if (!flow.approved.includes("brand")) {
    const html = openLogo(projectDir);
    return { step: 4, part: "Part 4 of 6. Brand and look", html, gallery: false, imagine: html.includes('data-imagine="pending"') };
  }
  const html = openSections(projectDir);
  const building = html.includes('data-build="running"') || html.includes("data-build-progress");
  const motion = html.includes('data-phase="motion"') || html.includes('data-phase="video"') || html.includes('data-phase="opening"');
  return {
    step: building ? 6 : 5,
    part: building ? "Part 6 of 6. Build" : motion ? "Part 5 of 6. Motion and video" : "Part 5 of 6. Sections",
    html,
    gallery: false,
    imagine: html.includes('data-imagine="pending"') || html.includes('data-build="running"'),
  };
}

export function openTaste(projectDir: string, change: boolean): string {
  let flow = ensureFlow(projectDir);
  if (change) flow = writeFlow(projectDir, editEarlierPhase(flow, "taste"));
  if (!canStartPhase(flow, "taste") && flow.phase !== "taste") return renderLocked("taste", "/", "Return to the interview");
  return withFlowNotice(projectDir, renderTasteView(readTaste(projectDir), flow));
}

export function openTailoredGallery(projectDir: string): string {
  const flow = ensureFlow(projectDir);
  if (!canStartPhase(flow, "taste") && flow.phase !== "taste" && flow.phase !== "brand") {
    // Gallery stays reachable from the desk nav. A missing earlier approval still shows the four sites.
  }
  const pack = galleryPackEntries();
  if (pack.error !== null) {
    return `<section id="hh-gallery" data-phase="error"><h1 class="hh-headline">The gallery pack is invalid</h1><p>${escapeHtml(pack.error)}</p><p>Run pnpm --filter @hitchhiker/knowledge validate:gallery.</p></section>`;
  }
  showGalleryMatchNow(projectDir, pack.entries);
  const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  const opened = prepareTailoredGallery(projectDir, pack.entries, answers);
  return withFlowNotice(projectDir, renderTailoredGallery(opened.cards, opened.state, readTaste(projectDir), galleryMatchPending(projectDir)));
}

export function openLogo(projectDir: string): string {
  const flow = ensureFlow(projectDir);
  if (!canStartPhase(flow, "brand") && flow.phase !== "brand") return renderLocked("brand", "/taste", "Go back to taste");
  const answers = loadFacts(projectDir).answers;
  const name = answers.find((answer) => answer.id === "Q-01")?.value || "your site";
  const logoAnswer = answers.find((answer) => answer.id === "Q-04")?.value ?? "";
  let logo = readLogoIdeas(projectDir);
  if (!ownerHasLogo(logoAnswer) && logo.options.length === 0 && !logo.uploaded) {
    logo = startLogoIdeas(projectDir, logoBriefFromAnswers(answers, tasteSummary(readTaste(projectDir))));
  }
  if (logo.options.some((option) => option.status === "loading")) scheduleFlowImagine(projectDir);
  const saved = savedLogoFile(projectDir);
  if (saved !== null && !logo.uploaded && logo.options.length === 0) {
    logo = { ...logo, uploaded: true, hasLogo: true };
  }
  return renderLogoView(
    logo,
    name,
    ownerHasLogo(logoAnswer) || saved !== null,
    saved === null ? "" : "/saved-logo",
    chosenFontSample(projectDir),
    readFlowNotice(projectDir),
  );
}

export function openSections(projectDir: string): string {
  const flow = ensureFlow(projectDir);
  if (!canStartPhase(flow, "sections") && flow.phase !== "sections") {
    const href = flow.approved.includes("taste") ? "/logo-ideas" : "/taste";
    return renderLocked("sections", href, flow.approved.includes("taste") ? "Go back to the logo" : "Go back to taste");
  }
  const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  const name = answers.find((answer) => answer.id === "Q-01")?.value || "your site";
  const state = startSectionChoice(projectDir, answers, name);
  if (state.options.some((option) => option.status === "loading") || state.awaitingTransition || state.seams.length > 0) {
    scheduleFlowImagine(projectDir);
  }
  const job = readFlowBuildJob(projectDir);
  const run = readBuildRun(projectDir);
  const brief = readBriefDesk(projectDir);
  const started = job !== null && job.jobId !== "build";
  const error =
    job?.error ||
    (run?.status === "failed" ? run.reason : "") ||
    (started && brief.error !== "" && !siteOutputReady(projectDir) ? brief.error : "");
  const busy = flowBuildPending(projectDir) || run?.status === "running" || run?.status === "queued";
  const failed = error !== "" || run?.status === "failed" || run?.status === "interrupted";
  const unfinished = brief.buildStarted && run?.status !== "passed";
  const siteReady = siteOutputReady(projectDir) && !busy && !failed && !unfinished;
  const motion =
    readyForBuild(state) && !siteReady && error === "" && !busy && !unfinished && !buildInFlight(job, run, brief.buildStarted)
      ? missingMotionStep(projectDir)
      : "";
  if (motion !== "") {
    return withFlowNotice(projectDir, renderMotionVideoStep(motion));
  }
  const line = buildProgressLine(projectDir, run, brief.buildStarted, error, siteReady);
  const transitionPending = state.awaitingTransition && videoWanted(answers) && flowImaginePending(projectDir);
  return withFlowNotice(
    projectDir,
    renderSectionView(
      state,
      name,
      error,
      run?.promptId || (job?.jobId && job.jobId !== "build" ? job.jobId : ""),
      line,
      siteReady,
      projectDir,
      transitionPending,
      siteNeedsRebuild(projectDir).needed,
    ),
  );
}

function buildInFlight(
  job: ReturnType<typeof readFlowBuildJob>,
  run: ReturnType<typeof readBuildRun>,
  buildStarted: boolean,
): boolean {
  if (job !== null && job.jobId !== "" && job.error === "") return true;
  if (run !== null && run.status !== "failed") return true;
  return buildStarted;
}

function isMotionStyle(value: string): value is MotionStyle {
  return (MOTION_STYLES as readonly string[]).includes(value);
}

function isVideoChoice(value: string): value is VideoChoice {
  return (VIDEO_CHOICES as readonly string[]).includes(value);
}

function missingMotionStep(projectDir: string): "motion" | "video" | "opening" | "" {
  const answers = loadFacts(projectDir).answers;
  const text = (id: string): string => answers.find((answer) => answer.id === id)?.value.trim() ?? "";
  if (text("Q-21") === "") return "motion";
  const video = text("Q-22");
  if (video === "") return "video";
  if (/photos only|no video/i.test(video)) return "";
  if (/grok imagine|upload my own|video/i.test(video) && text("Q-22a") === "") return "opening";
  return "";
}

function saveInterviewAnswer(projectDir: string, id: string, value: string): void {
  const file = path.join(projectDir, ".hitchhiker", "interview.json");
  mkdirSync(path.dirname(file), { recursive: true });
  let parsed: unknown = { version: 1, cursor: 0, pushedIds: [], answers: [] };
  if (existsSync(file)) {
    try {
      parsed = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      parsed = { version: 1, cursor: 0, pushedIds: [], answers: [] };
    }
  }
  const row = { id, status: "ANSWERED", value };
  if (Array.isArray(parsed)) {
    const next = parsed.filter((item) => !(typeof item === "object" && item !== null && (item as { id?: unknown }).id === id));
    next.push(row);
    writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    return;
  }
  const record = typeof parsed === "object" && parsed !== null ? (parsed as { answers?: unknown; version?: unknown; cursor?: unknown; pushedIds?: unknown }) : {};
  const answers = Array.isArray(record.answers) ? record.answers.filter((item) => !(typeof item === "object" && item !== null && (item as { id?: unknown }).id === id)) : [];
  answers.push(row);
  writeFileSync(
    file,
    `${JSON.stringify({ version: 1, cursor: typeof record.cursor === "number" ? record.cursor : answers.length, pushedIds: Array.isArray(record.pushedIds) ? record.pushedIds : [], answers }, null, 2)}\n`,
    "utf8",
  );
}

function buildProgressLine(
  projectDir: string,
  run: ReturnType<typeof readBuildRun>,
  buildStarted: boolean,
  error: string,
  siteReady: boolean,
): string {
  if (siteReady || error !== "") return "";
  const chat = readChatBuildProgress(projectDir);
  if (chat !== null && chat.line.trim() !== "") return chat.line;
  if (flowBuildPending(projectDir) && run === null) return "Preparing photos";
  if (run !== null && run.status !== "failed") {
    const detail = readableBuildDetail(run.lastLines.at(-1)?.trim() ?? "", run.promptId);
    if (run.status === "queued") return detail === "" ? "The site build is waiting to start." : `The site build is waiting to start. ${detail}`;
    if (run.status === "running") return detail === "" ? "Building the site." : `Building the site. ${detail}`;
    return detail === "" ? "Building the site." : `Building the site. ${detail}`;
  }
  if (buildStarted) return "Building the site.";
  return "";
}

function readableBuildDetail(detail: string, promptId: string): string {
  if (detail === "" || detail === promptId) return "";
  if (/^\d+$/.test(detail)) return "";
  return detail;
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
  clearFlowNotice(projectDir);
  try {
    const next = await applyScope(projectDir, scope, form);
    res.writeHead(303, { location: form.from === "/" ? "/" : next });
    res.end();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "That choice could not be saved.";
    if (message === "Choose a logo file before uploading.") {
      sendText(res, 400, "Choose a logo file before uploading.");
      return;
    }
    writeFlowNotice(projectDir, message);
    const back = form.from === "/" ? "/" : scope === "logo" ? "/logo-ideas" : scope === "sections" ? "/sections" : `/${scope}`;
    res.writeHead(303, { location: back });
    res.end();
  }
}

export function sendPreview(res: ServerResponse, id: string, projectDir: string): void {
  const file = galleryPreviewFile(id.replace(/\.jpg$/i, ""), projectDir);
  if (file === null) {
    sendText(res, 404, "That preview is not on the desk.");
    return;
  }
  const body = readFileSync(file);
  res.writeHead(200, { "content-type": mimeFor(file), "cache-control": "no-store" });
  res.end(body);
}

export function sendSectionImage(res: ServerResponse, name: string, projectDir: string): void {
  sendProjectImage(res, path.join(projectDir, ".hitchhiker", "section-design", path.basename(name)), "That design is not ready.");
}

export function sendLogoIdea(res: ServerResponse, name: string, projectDir: string): void {
  sendProjectImage(res, path.join(projectDir, ".hitchhiker", "logo-ideas", path.basename(name)), "That logo is not ready.");
}

function sendProjectImage(res: ServerResponse, file: string, missing: string): void {
  try {
    const body = readFileSync(file);
    res.writeHead(200, { "content-type": mimeFor(file), "cache-control": "no-store" });
    res.end(body);
  } catch {
    sendText(res, 404, missing);
  }
}

async function applyScope(projectDir: string, scope: string, form: FormBody): Promise<string> {
  const blocked = lockedRedirect(projectDir, scope);
  if (blocked !== "") return blocked;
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
    scheduleGalleryMatch(projectDir, "taste");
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
  const answers = loadFacts(projectDir).answers;
  const brief = logoBriefFromAnswers(answers, tasteSummary(readTaste(projectDir)));
  if (form.action === "pick") {
    pickLogo(projectDir, form.value);
    applyFlowChoice(projectDir, "logo-pick", form.value);
  } else if (form.action === "more") {
    showMoreLogoIdeas(projectDir, brief);
    scheduleFlowImagine(projectDir);
    applyFlowChoice(projectDir, "logo-more", "Three more logo ideas.");
  } else if (form.action === "retry") {
    retryLogoImagine(projectDir);
    scheduleFlowImagine(projectDir);
  } else if (form.action === "font") {
    saveFontPairing(projectDir, form.value);
  } else if (form.action === "refine") {
    if (form.note.trim() === "") throw new Error("Write what should change before refining the logo.");
    refineLogo(projectDir, brief, form.note);
    scheduleFlowImagine(projectDir);
    applyFlowChoice(projectDir, "logo-refine", form.note);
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
    beginSectionDesign(projectDir, name, tasteSummary(readTaste(projectDir)), designContext(projectDir, name));
    scheduleFlowImagine(projectDir);
  } else if (form.action === "pick") {
    pickSectionOption(projectDir, form.value);
    applyFlowChoice(projectDir, "section-pick", form.value);
    const picked = readSectionFlow(projectDir);
    for (const seam of picked.seams) {
      for (const transition of ["gentle-fade", "slide-up", "slow-zoom", "none"]) {
        const clip = path.join(projectDir, transitionClipRel(seam.from, seam.to, transition));
        if (existsSync(clip)) unlinkSync(clip);
      }
    }
    if (picked.awaitingTransition || picked.seams.length > 0) scheduleFlowImagine(projectDir);
    if (!picked.awaitingTransition && !readyForBuild(picked)) {
      beginSectionDesign(projectDir, name, tasteSummary(readTaste(projectDir)), designContext(projectDir, name));
      scheduleFlowImagine(projectDir);
    }
  } else if (form.action === "more") {
    moreSectionOptions(projectDir, name, designContext(projectDir, name));
    scheduleFlowImagine(projectDir);
    applyFlowChoice(projectDir, "section-more", "Four more designs.");
  } else if (form.action === "retry") {
    retrySectionImagine(projectDir);
    scheduleFlowImagine(projectDir);
  } else if (form.action === "transition-retry") {
    clearTransitionError(projectDir);
    scheduleFlowImagine(projectDir);
  } else if (form.action === "motion") {
    if (!isMotionStyle(form.value)) throw new Error("Pick how the site should move.");
    saveInterviewAnswer(projectDir, "Q-21", `${form.value}.`);
  } else if (form.action === "video") {
    if (!isVideoChoice(form.value)) throw new Error("Pick where video should come from.");
    saveInterviewAnswer(projectDir, "Q-22", form.value);
  } else if (form.action === "opening") {
    if (form.note.trim() === "") throw new Error("Write what the opening video should show.");
    saveInterviewAnswer(projectDir, "Q-22a", form.note.trim());
  } else if (form.action === "change" || form.action === "edit") {
    if (form.note.trim() === "") throw new Error("Write what should change before editing the design.");
    askSectionChange(projectDir, form.note, designContext(projectDir, name), form.action === "edit" ? form.value : "");
    scheduleFlowImagine(projectDir);
    applyFlowChoice(projectDir, "section-change", form.note);
  } else if (form.action === "transition-note") {
    rememberTransitionNote(projectDir, form.note);
    scheduleFlowImagine(projectDir);
  } else if (form.action === "transition" || form.action === "everywhere") {
    if (form.note.trim() !== "") rememberTransitionNote(projectDir, form.note);
    const transition = form.value as SectionTransitionId;
    if (transition !== "gentle-fade" && transition !== "slide-up" && transition !== "slow-zoom" && transition !== "none") {
      throw new Error("Pick a transition before using it.");
    }
    rememberTransition(projectDir, transition);
    chooseTransition(projectDir, transition, form.action === "everywhere");
    applyFlowChoice(projectDir, form.action === "everywhere" ? "transition-everywhere" : "transition-pick", transition);
    const state = readSectionFlow(projectDir);
    if (!state.built && !state.awaitingTransition && !readyForBuild(state)) {
      beginSectionDesign(projectDir, name, tasteSummary(readTaste(projectDir)), designContext(projectDir, name));
      scheduleFlowImagine(projectDir);
    }
  } else if (form.action === "back") {
    const { goBackSection } = await import("@hitchhiker/engine");
    goBackSection(projectDir);
    beginSectionDesign(projectDir, name, tasteSummary(readTaste(projectDir)), designContext(projectDir, name));
    scheduleFlowImagine(projectDir);
  } else if (form.action === "build") {
    if (flowBuildPending(projectDir)) return "/sections";
    if (!readyForBuild(readSectionFlow(projectDir))) {
      throw new Error("Pick a design for each section and a transition between neighbouring sections before building.");
    }
    const missing = missingMotionStep(projectDir);
    if (missing !== "") throw new Error("Choose motion and video before building the site.");
    const key = path.resolve(projectDir);
    let handedOff = false;
    buildingProjects.add(key);
    try {
      const dist = path.join(projectDir, "dist");
      if (existsSync(dist) && !statSync(dist).isDirectory()) {
        throw new Error("The site output folder is blocked. Remove the file named dist and retry.");
      }
      if (isGuidedSampleProject(projectDir)) {
        bindGuidedSampleBuild(projectDir);
        writeGuidedSampleSite(projectDir);
        writeFlowBuildJob(projectDir, { jobId: "", revision: "", preview: "", error: "" });
      } else {
        ensureChatBrief(projectDir);
        applySavedFlowBrief(projectDir);
        writeApprovedBuildInputs(projectDir);
        await prepareFlowBuild(projectDir);
        applySavedFlowBrief(projectDir);
        writeApprovedBuildInputs(projectDir);
        writeFlowBuildJob(projectDir, { jobId: "started", revision: "", preview: "", error: "" });
        setChatImagineDeps(projectDir, await deskImagineDeps(projectDir));
        const started = await startChatSiteBuild(projectDir);
        if (started.error !== "" && !started.buildStarted) throw new Error(started.error);
        applySavedFlowBrief(projectDir);
        writeApprovedBuildInputs(projectDir);
        // Let the browser follow the live job while the queue and film finish.
        handedOff = true;
        void settleChatBuild(projectDir).finally(() => buildingProjects.delete(key));
      }
      approveNamed(projectDir, "sections");
      applyFlowChoice(projectDir, "section-pick", readSectionFlow(projectDir).picks.map((pick) => pick.title).join(", "));
      return "/sections";
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "The build could not start.";
      writeFlowBuildJob(projectDir, { jobId: "", revision: "", preview: "", error: message });
      return "/sections";
    } finally {
      if (!handedOff) buildingProjects.delete(key);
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

function applySavedFlowBrief(projectDir: string): void {
  const taste = readTaste(projectDir);
  if (taste.done) writeBriefHeading(projectDir, "Vibe", tasteSummary(taste));
  const gallery = readTailored(projectDir);
  if (gallery.continued || gallery.skipped) {
    const loved = gallery.reactions.filter((row) => row.reaction === "love").map((row) => row.url);
    const references = loved.length > 0 ? loved.join("\n") : gallery.skipped ? "Gallery skipped." : gallery.picks.join("\n");
    if (references.trim() !== "") writeBriefHeading(projectDir, "References", references);
  }
  if (savedLogoFile(projectDir) !== null) writeBriefHeading(projectDir, "Logo", "The saved logo is in the branding kit.");
}

function designContext(projectDir: string, brandName: string) {
  const answers = loadFacts(projectDir).answers;
  const value = (id: string): string => answers.find((answer) => answer.id === id)?.value ?? "";
  const flow = readSectionFlow(projectDir);
  return {
    brandName,
    business: value("Q-02") || brandName,
    taste: tasteSummary(readTaste(projectDir)),
    logo: savedLogoFile(projectDir) ?? "",
    photos: value("Q-13") || value("Q-23"),
    earlier: flow.picks.map((pick) => pick.title).join(", "),
    changeNote: flow.changeNote,
  };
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

function mimeFor(file: string): string {
  if (file.endsWith(".png")) return "image/png";
  if (file.endsWith(".webp")) return "image/webp";
  if (file.endsWith(".jpg") || file.endsWith(".jpeg")) return "image/jpeg";
  if (file.endsWith(".mp4")) return "video/mp4";
  if (file.endsWith(".webm")) return "video/webm";
  if (file.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function lockedRedirect(projectDir: string, scope: string): string {
  const flow = ensureFlow(projectDir);
  if (scope === "logo" && !canStartPhase(flow, "brand") && flow.phase !== "brand") return "/taste";
  if (scope === "sections" && !canStartPhase(flow, "sections") && flow.phase !== "sections") {
    return flow.approved.includes("taste") ? "/logo-ideas" : "/taste";
  }
  if (scope === "gallery" && !readTaste(projectDir).done && !flow.approved.includes("taste")) return "/taste";
  return "";
}

function chosenFontSample(projectDir: string): string {
  const file = path.join(projectDir, ".hitchhiker", "brand", "font-pairing.json");
  if (!existsSync(file)) return "";
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return "";
    const sample = (parsed as { sample?: unknown }).sample;
    return typeof sample === "string" ? sample : "";
  } catch {
    return "";
  }
}

function saveFontPairing(projectDir: string, id: string): void {
  const pair = sampleFontPairings().find((item) => String(item.id) === id.trim());
  if (pair === undefined) throw new Error("Pick one of the font pairings.");
  const brand = path.join(projectDir, ".hitchhiker", "brand");
  mkdirSync(brand, { recursive: true });
  writeFileSync(path.join(brand, "font-pairing.json"), `${JSON.stringify(pair, null, 2)}\n`, "utf8");
  const kitPath = path.join(brand, "brand-kit.json");
  if (existsSync(kitPath)) {
    try {
      const kit: unknown = JSON.parse(readFileSync(kitPath, "utf8"));
      if (typeof kit === "object" && kit !== null && !Array.isArray(kit)) {
        writeFileSync(kitPath, `${JSON.stringify({ ...kit, typeNames: [pair.display, pair.body] }, null, 2)}\n`, "utf8");
      }
    } catch {
      // The pairing file is the source of truth when the kit cannot be updated.
    }
  } else {
    writeFileSync(
      kitPath,
      `${JSON.stringify(
        {
          why: "",
          archetype: "",
          stories: { s25: "", s100: "", s300: "" },
          voiceItems: [],
          logoSet: null,
          images: [],
          purpose: "",
          positioning: "",
          taglines: [],
          palette: { paper: "#ffffff", ink: "#111111", signal: "#111111" },
          typeNames: [pair.display, pair.body],
          logoSvg: null,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  }
}

function writeFlowNotice(projectDir: string, message: string): void {
  writeFileSync(path.join(projectDir, ".hitchhiker", "flow-notice.txt"), message, "utf8");
}

function withFlowNotice(projectDir: string, html: string): string {
  const notice = readFlowNotice(projectDir);
  if (notice === "") return html;
  return `<p class="hh-error">${escapeHtml(notice)}</p>${html}`;
}

function readFlowNotice(projectDir: string): string {
  const file = path.join(projectDir, ".hitchhiker", "flow-notice.txt");
  if (!existsSync(file)) return "";
  return readFileSync(file, "utf8").trim();
}

function clearFlowNotice(projectDir: string): void {
  const file = path.join(projectDir, ".hitchhiker", "flow-notice.txt");
  if (!existsSync(file)) return;
  writeFileSync(file, "", "utf8");
}

function sendText(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(`${text}\n`);
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export { awaitFlowImagine, flowImaginePending };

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
