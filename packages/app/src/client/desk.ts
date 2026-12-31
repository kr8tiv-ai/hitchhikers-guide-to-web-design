import type { Question } from "@hitchhiker/engine";

/** Same sentence as the engine billing error. The browser bundle cannot import the engine. */
export const BILLING_CARD =
  "Your Grok Build usage balance is used up. Top up your balance, then press Retry.";

/** The card shows the top-up sentence when a calm turn carried it and the box has no other error. */
export function billingCardError(
  session: { transcriptHtml?: string; statusHtml?: string } | null,
  current: string | null,
): string | null {
  if (current !== null && current.trim() !== "") return current;
  if (session === null) return null;
  const blob = `${session.transcriptHtml ?? ""}\n${session.statusHtml ?? ""}`;
  return blob.includes(BILLING_CARD) ? BILLING_CARD : null;
}
import type { AttachChipView, CardAssumption, CardChoiceSet, CardCounts, CardState, FontSampleView } from "../card.ts";
import {
  ANSWER_HINT,
  PLACEHOLDER_FALLBACK,
  buildChoicesForQuestion,
  escapeHtml,
  renderCard,
  renderChipItems,
  renderChoiceGroup,
  VOICE_SERVICE_NOTE,
} from "../card.ts";
import {
  MAX_ATTACH_FILES,
  type AnswerAttachment,
  addedFilesMessage,
  addedLinksMessage,
  collectLinks,
  fileCapError,
  formatBytes,
  kindsFor,
  linkLabel,
  linkTokens,
  pastedImageName,
  removedMessage,
  shortcutMissError,
  shortcutTarget,
  textIsOnlyLinks,
  uploadingMessage,
  urisFromList,
  validateFileMeta,
} from "./attach.ts";
import {
  engineForDesk,
  voiceChromeFor,
  VOICE_FALLBACK,
  type VoiceChrome,
  type VoiceDeskFlags,
  type VoiceEngineId,
} from "./voice-engine.ts";
import { applyToolsEvent, handleInstallClick, handleInstallKey, mountToolInstall } from "./tool-install.ts";
import { handleTourKey, mountTour, revealTour } from "./tour.ts";
import { hideOpenTips } from "./tooltip.ts";
import { joinWords, mergeTranscript, settleVoice, type TranscriptPiece } from "./voice-text.ts";
import {
  clearDraft,
  createDraftWriter,
  dropOtherQuestions,
  forgetProjectDraftsBefore,
  loadDraft,
  type DraftRecord,
  type DraftStorage,
  type DraftWriter,
} from "./draft-store.ts";

const DRAFT_SAVED = "Draft saved";
const DRAFT_RESTORED = "Draft restored";
const DRAFT_BLOCKED =
  "This browser would not save the draft. Your words are still here, and stay until you press Answer.";
const DRAFT_POST_GAP_MS = 2_000;

const START_INTERVIEW_LABEL = "Start the interview";
const EMPTY_CARD_TITLE = "No question yet.";

/**
 * The empty card becomes one button to the first question.
 * A card that already has an ask is left alone.
 */
export function replaceEmptyCard(html: string, questionId: string | null): string {
  if (!html.includes(EMPTY_CARD_TITLE)) return html;
  const id = questionId !== null && /^[A-Za-z0-9._-]{1,64}$/.test(questionId) ? questionId : "Q-01";
  const href = escapeHtml(`/?question=${encodeURIComponent(id)}`);
  return `<article class="hh-qcard"><p class="hh-empty__next"><a class="hh-btn hh-btn--primary" href="${href}">${START_INTERVIEW_LABEL}</a></p></article>`;
}

/** Shown on the mic when this browser has no speech recognition. */
export const TALK_NEEDS_CHROMIUM = "Talk needs Chrome or Edge";

const HOLD_BUTTON =
  /<button class="hh-btn hh-btn--secondary(?: hh-btn--listening)?" type="button" data-voice="hold"[^>]*>[\s\S]*?<\/button>/;

/** Accessible name for the desk panel that lists what the Guide carries forward. */
export const CONTEXT_LABEL = "What the Guide knows";

/**
 * Latest Guide line for the polite region.
 * Empty when the desk has not asked. A finished interview stays empty here
 * so the card heading is the only finished-interview line.
 */
export function guideTurnText(ask: string | null, done: boolean): string {
  if (ask !== null && ask !== "") return ask;
  if (done) return "";
  return "";
}

/** Writes the live status line and the open-required count from the latest session. */
export function paintLiveStatus(
  document: { querySelector(selector: string): { textContent?: string | null } | null },
  session: { routerLine: string; counts: { openRequired: number } | null },
): void {
  const router = document.querySelector("[data-router-status]");
  if (router !== null && session.routerLine !== "") router.textContent = session.routerLine;
  const open = document.querySelector("[data-open-required]");
  if (open !== null && session.counts !== null) {
    open.textContent = `${session.counts.openRequired} required still open`;
  }
}

/**
 * Moves the voice button beside the field and gives the question heading a focus target.
 * When speech is missing, the mic is disabled and names Chrome or Edge.
 * The Answer row keeps Answer, Suggest, and Skip.
 */
export function reshapeDeskCard(html: string, speech: boolean, chrome?: VoiceChrome): string {
  const match = HOLD_BUTTON.exec(html);
  if (match === null || match.index === undefined) return withQuestionTabIndex(html);
  let button = match[0];
  const without = html.slice(0, match.index) + html.slice(match.index + button.length);
  const status = chrome ?? voiceChromeFor(speech ? "web-speech" : "none");
  if (status.engine === "xai") button = disableTalk(button);
  else if (!speech || status.engine !== "web-speech") button = unsupportedTalk(button);
  return withQuestionTabIndex(placeBesideField(without, button, voiceStatusHtml(status)));
}

function unsupportedTalk(button: string): string {
  const openEnd = button.indexOf(">");
  if (openEnd < 0) return button;
  let open = button.slice(0, openEnd);
  if (!/\sdisabled(?:\s|=|$)/.test(open)) open += " disabled";
  return `${open}>${TALK_NEEDS_CHROMIUM}</button>`;
}

function disableTalk(button: string): string {
  const openEnd = button.indexOf(">");
  if (openEnd < 0) return button;
  let open = button.slice(0, openEnd);
  if (!/\sdisabled(?:\s|=|$)/.test(open)) open += " disabled";
  return `${open}>${button.slice(openEnd + 1)}`;
}

function voiceStatusHtml(chrome: VoiceChrome): string {
  const limit =
    chrome.engine === "xai"
      ? `<p class="hh-qcard__voice-help" data-voice-limit>xAI speech-to-text is on at the accepted rate. This desk does not send the microphone to a paid service. Type your answer, or choose Browser in Settings.</p>\n  `
      : chrome.engine === "local-whisper"
        ? `<p class="hh-qcard__voice-help" data-voice-limit>Local whisper is installed. This desk does not send the microphone to it. Type your answer.</p>\n  `
        : "";
  const fallback =
    chrome.fallback === null
      ? ""
      : `<p class="hh-qcard__voice-help" data-voice-fallback>${escapeHtml(chrome.fallback)}</p>\n  `;
  return `<div class="hh-qcard__voice" data-voice-status>\n  <p class="hh-qcard__voice-engine" data-voice-engine="${escapeHtml(chrome.engine)}">${escapeHtml(chrome.label)}</p>\n  <p class="hh-qcard__voice-help" data-voice-help>${escapeHtml(chrome.help)}</p>\n  ${limit}${fallback}</div>`;
}

function placeBesideField(html: string, button: string, chrome: string): string {
  const start = html.indexOf('<label class="hh-qcard__field">');
  const end = start < 0 ? -1 : html.indexOf("</label>", start);
  if (start < 0 || end < 0) return html;
  const close = end + "</label>".length;
  const label = html.slice(start, close);
  const entry = `<div class="hh-qcard__entry">\n    ${label}\n    ${button}\n  </div>`;
  return html.slice(0, start) + entry + chrome + html.slice(close);
}

function withQuestionTabIndex(html: string): string {
  return html.replaceAll(
    '<h2 class="hh-qcard__title" id="hh-card-ask">',
    '<h2 class="hh-qcard__title" id="hh-card-ask" tabindex="-1">',
  );
}

/**
 * Logo questions are the ones that write the logo anchors, plus DP-0.4,
 * which asks for a logo among the brand assets and lists upload.
 * Other upload questions stay text-only.
 */
const LOGO_WRITES = new Set(["BRAND.md#logo", "ASSETS.md#logo"]);

export function isLogoQuestion(question: {
  id: string;
  input?: readonly string[];
  writes?: readonly string[];
}): boolean {
  if (question.writes?.some((write) => LOGO_WRITES.has(write)) === true) return true;
  return (question.id === "DP-0.4" || question.id === "Q-04") && question.input?.includes("upload") === true;
}

/** Summary control. The restatement is not in the card until this opens. */
export const READ_THIS_IN = "Read this in\u2026";

/**
 * Same question as the desk comp, in German. Only DP-1.1 has this line.
 * It stays out of the card HTML until the toggle opens.
 */
const LOGO_GERMAN =
  "Falls Sie bereits ein geliebtes Firmenlogo besitzen, legen Sie die Datei hier ab und sagen Sie mir, welche Teile unantastbar bleiben, ob Sie damit zufrieden sind, oder ob die Firmenlogoentscheidung noch bis zur Markenphase warten soll.";

export function germanRestatement(questionId: string): string | null {
  return questionId === "DP-1.1" ? LOGO_GERMAN : null;
}

/** Panel inserted when the toggle opens. Absent from the first card HTML. */
export function languagePanel(questionId: string): string {
  const text = germanRestatement(questionId);
  if (text === null) {
    return `<p class="hh-qcard__body" data-restatement>This question is not restated in German.</p>`;
  }
  return `<p class="hh-kicker">Same question, in German</p>\n<p class="hh-qcard__body" lang="de" data-restatement>${escapeHtml(text)}</p>`;
}

const LOGO_HINT =
  "Drop a logo file here, or choose one. PNG, JPG, WEBP, GIF, SVG, or PDF. Up to 25 MB. It stays on this machine.";

/**
 * A short or narrow viewport would open a keyboard if the answer box took focus.
 * 1024x640 is short. A phone width is narrow. Otherwise the answer box is safe.
 */
export function questionFocusTarget(width: number, height: number): "draft" | "heading" {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return "heading";
  if (width < 720 || height < 700) return "heading";
  return "draft";
}

/** Same three lines as ANSWER_PROGRESS in the engine. The browser bundle does not import it. */
const ANSWER_PROGRESS_STAGES = ["Checking your answer", "Writing the next question", "Saving"] as const;

/**
 * Floor of the server Guide call cap, in seconds.
 * Same duration as GUIDE_CALL_TIMEOUT_MS. This desk does not abort the call.
 */
export const SERVER_GUIDE_TIMEOUT_S = 600;

/** Under a minute: `45s`. From 60s: `2 min 05 s`. No percentages. */
export function formatElapsed(elapsedSeconds: number): string | null {
  if (!Number.isInteger(elapsedSeconds) || elapsedSeconds < 0) return null;
  if (elapsedSeconds < 60) return `${elapsedSeconds}s`;
  const minutes = Math.floor(elapsedSeconds / 60);
  const rest = elapsedSeconds % 60;
  return `${minutes} min ${String(rest).padStart(2, "0")} s`;
}

/** Honest stage plus elapsed time. Unknown stages and fake percentages stay off the card. */
export function answerProgressLine(stage: string, elapsedSeconds: number): string | null {
  if (!(ANSWER_PROGRESS_STAGES as readonly string[]).includes(stage)) return null;
  const elapsed = formatElapsed(elapsedSeconds);
  if (elapsed === null) return null;
  return `${stage} · ${elapsed}`;
}

const BRIEF_PROGRESS_STAGE = "Drafting the Site Brief";

/** Stage plus elapsed time for the Site Brief. Other stages stay off this line. */
export function briefProgressLine(stage: string, elapsedSeconds: number): string | null {
  if (stage !== BRIEF_PROGRESS_STAGE) return null;
  const elapsed = formatElapsed(elapsedSeconds);
  if (elapsed === null) return null;
  return `${stage} · ${elapsed}`;
}

export const LONG_WAIT_NOTE =
  "This one is taking longer than usual. Your answer is saved; you can wait or leave the desk open and come back.";

/** One plain line under the progress line once a check has run for 120s. */
export function answerLongWaitNote(elapsedSeconds: number): string | null {
  if (!Number.isInteger(elapsedSeconds) || elapsedSeconds < 120) return null;
  return LONG_WAIT_NOTE;
}

export interface AnswerCheckReport {
  /** The server said this check failed. */
  callFailed: boolean;
  /** The server's own timeout has passed. */
  serverTimeoutPassed: boolean;
}

/**
 * Try again is offered from 300s only after the server reports failure
 * or its own timeout has passed. A check still inside that cap stays a wait.
 */
export function answerLongWaitRetry(elapsedSeconds: number, report: AnswerCheckReport): boolean {
  if (!Number.isInteger(elapsedSeconds) || elapsedSeconds < 300) return false;
  return report.callFailed === true || report.serverTimeoutPassed === true;
}

/**
 * A running call is not a failure. The clock uses the server's own cap.
 * Passing that cap does not cancel the call.
 */
export function answerCheckReport(input: {
  elapsedSeconds: number;
  jobStatus: "running" | "failed" | "done" | "unknown";
  serverError: string | null;
  serverTimeoutSeconds: number;
}): AnswerCheckReport {
  const error = input.serverError?.trim() ?? "";
  const timedOut = /took too long/i.test(error);
  const cap = input.serverTimeoutSeconds;
  const clockPassed =
    input.jobStatus !== "done" &&
    Number.isInteger(input.elapsedSeconds) &&
    input.elapsedSeconds >= 0 &&
    Number.isInteger(cap) &&
    cap >= 0 &&
    input.elapsedSeconds >= cap;
  return {
    callFailed: input.jobStatus === "failed" || timedOut,
    serverTimeoutPassed: timedOut || clockPassed,
  };
}

/** Note, then Try again, directly under the stage line. Empty when neither is due. */
export function answerWaitHtml(
  elapsedSeconds: number,
  report: AnswerCheckReport,
  options?: { inProgress?: boolean },
): string {
  const inProgress = options?.inProgress !== false;
  const note = inProgress ? answerLongWaitNote(elapsedSeconds) : null;
  const retry = answerLongWaitRetry(elapsedSeconds, report);
  const parts: string[] = [];
  if (note !== null) {
    parts.push(`    <p class="hh-qcard__long-wait" data-long-wait="1">${escapeHtml(note)}</p>\n`);
  }
  if (retry) {
    parts.push(
      `    <p class="hh-qcard__retry"><button type="button" class="hh-btn hh-btn--secondary" data-retry="answer" data-long-wait-retry="true">Try again</button></p>\n`,
    );
  }
  return parts.join("");
}

/** Matches the server cap in uploads.ts. The server still refuses a larger body. */
const LOGO_MAX_BYTES = 25 * 1024 * 1024;

const LOGO_ACCEPT =
  ".png,.jpg,.jpeg,.webp,.gif,.svg,.pdf,image/png,image/jpeg,image/webp,image/gif,image/svg+xml,application/pdf";

/** A logo saved in the Logo file slot. previewUrl is a client blob for SVG only. */
export interface LogoSlotView {
  originalName: string;
  safeName: string;
  bytes: number | null;
  previewUrl?: string;
}

/**
 * File input for logo questions, and a closed language toggle on every question.
 * The drop zone is before the composer: at 375 the composer sticks and this zone
 * scrolls with the question. At 1440 both stay in the 40rem read column.
 */
export function withInterviewExtras(
  html: string,
  question: { id: string; input?: readonly string[]; writes?: readonly string[] } | null,
  logoNote?: string,
  logo?: LogoSlotView | null,
): string {
  if (question === null) return html;
  if (!html.includes(`data-question-id="${escapeHtml(question.id)}"`)) return html;
  let next = html;
  if (germanRestatement(question.id) !== null && !next.includes("data-lang-toggle")) {
    next = insertBeforeComposer(next, languageToggle());
  }
  if (isLogoQuestion(question) && !next.includes("data-logo-drop")) {
    next = insertBeforeComposer(next, logoDropZone(logoNote, logo));
  }
  return next;
}

function languageToggle(): string {
  return `<details class="hh-qcard__lang" data-lang-toggle>\n    <summary>${READ_THIS_IN}</summary>\n  </details>\n  `;
}

function logoDropZone(logoNote?: string, logo?: LogoSlotView | null): string {
  const status = logoNote === undefined || logoNote === "" || logoNote === LOGO_HINT ? "" : logoNote;
  const choose = logo === undefined || logo === null ? "Choose logo" : "Replace";
  return `<div class="hh-qcard__drop hh-attach" data-logo-drop role="group" aria-labelledby="hh-logo-label" aria-describedby="hh-logo-status">
    <p class="hh-attach__label" id="hh-logo-label">Logo file</p>
    <p class="hh-attach__copy"><span class="hh-attach__fine">${escapeHtml(LOGO_HINT)}</span><span class="hh-attach__coarse">Choose a logo file. It stays on this machine.</span></p>
    <button class="hh-btn hh-btn--secondary hh-attach__button" type="button" data-logo-button>${choose}</button>
    <label class="hh-sr" for="hh-logo-file">Logo file</label>
    <input class="hh-attach__file" id="hh-logo-file" name="logo" type="file" accept="${LOGO_ACCEPT}" data-logo-file tabindex="-1" aria-describedby="hh-logo-status" />
    ${logoChip(logo)}<p class="hh-attach__live" id="hh-logo-status" data-logo-status>${escapeHtml(status)}</p>
  </div>
  `;
}

function logoChip(logo: LogoSlotView | null | undefined): string {
  if (logo === undefined || logo === null || logo.originalName === "") return "";
  const src = logoThumb(logo);
  const thumb = src === null ? "" : `<img class="hh-attach__thumb" alt="" src="${escapeHtml(src)}" />`;
  const size = logo.bytes === null ? "" : formatBytes(logo.bytes);
  const removeName = `Remove ${logo.originalName}`;
  return `<ul class="hh-attach__chips" data-logo-chips>
    <li class="hh-attach__chip" data-logo-chip>${thumb}<span class="hh-attach__name">${escapeHtml(logo.originalName)}</span><span class="hh-attach__meta">${escapeHtml(size)}</span><button class="hh-btn hh-btn--ghost" type="button" data-logo-remove aria-label="${escapeHtml(removeName)}">Remove</button></li>
  </ul>
  `;
}

/** Raster logos use the brand route. SVG uses a blob preview and is not served. */
function logoThumb(logo: LogoSlotView): string | null {
  const preview = logo.previewUrl;
  if (preview !== undefined && (preview.startsWith("blob:") || preview.startsWith("data:image/"))) return preview;
  if (/\.(?:png|jpe?g|webp|gif)$/i.test(logo.safeName)) return "/brand/logo";
  return null;
}

function insertBeforeComposer(html: string, block: string): string {
  const marker = '<div class="hh-qcard__composer"';
  const at = html.indexOf(marker);
  if (at < 0) {
    const end = html.lastIndexOf("</article>");
    if (end < 0) return html;
    return `${html.slice(0, end)}${block}${html.slice(end)}`;
  }
  return `${html.slice(0, at)}${block}${html.slice(at)}`;
}

/**
 * Desk page. Fetches the session, paints the card, and posts with the CSRF token.
 * Importing this module from Node does nothing: there is no document.
 */

type DepthName = Question["depth"][number];
type InputName = Question["input"][number];
type LevelName = NonNullable<Question["levels"]>["beginner"];

const DEPTHS: readonly DepthName[] = ["express", "standard", "deep"];
const INPUTS: readonly InputName[] = ["upload", "text", "voice", "choice"];
const LEVELS: readonly LevelName[] = ["explain", "terse"];
const DRAFT_KEPT = "The desk could not reach hh app. Your draft is still here. Try again.";
const EMPTY_ANSWER = "Write an answer or skip.";
const LOAD_FAILED = "The desk could not load the session.";
/** Quiet status after the event stream has failed this many times. */
export const DESK_OFFLINE =
  "The desk lost its connection to hh app. Is the PowerShell window still open?";
const STREAM_FAILURES = 3;

const STACK_LINE = /(?:^|\n)\s*at\s+\S+/;

/** One-line card failures stay a single sentence. A stack goes behind Details. */
function publicCardError(error: string): string {
  const text = error.replace(/\r\n/g, "\n").trim();
  if (!STACK_LINE.test(text) && !text.includes("\n")) {
    return `<p class="hh-error" role="alert">${escapeHtml(error)}</p>`;
  }
  const first = text.split("\n").find((line) => line.trim().length > 0 && !/^\s*at\s+\S+/.test(line)) ?? "";
  const summary = first.trim().length > 0 ? first.trim() : "Something on the desk did not finish.";
  return `<div class="hh-error" role="alert"><p>${escapeHtml(summary)}</p><p>Reload the desk and try that answer again.</p><details class="hh-details"><summary>Details</summary><pre class="hh-details__pre">${escapeHtml(text)}</pre></details></div>`;
}

/**
 * Click to talk. Chrome and Edge speech recognition fills the draft while
 * listening is on. Nothing is submitted: the person still presses Answer.
 * This desk does not store the audio and does not send it to hh app.
 * Chrome's Web Speech API sends the microphone audio to Google's speech service.
 */
/** How long a stop waits for the final result or onend before it keeps what it has. */
export const VOICE_STOP_WAIT_MS = 2500;
/** First delay before Chrome's own onend is started again. Doubles up to the ceiling. */
export const VOICE_RESTART_BASE_MS = 250;
export const VOICE_RESTART_MAX_MS = 2000;
/** Empty onend cycles in a row. A cycle that produces a result resets the count. */
export const VOICE_RESTART_CAP = 8;
export const VOICE_LABEL_IDLE = "Click to talk";
export const VOICE_LABEL_STOP = "Stop listening";
export const VOICE_LIVE_STARTED = "Listening started";
export const VOICE_LIVE_STOPPED = "Listening stopped";
export const VOICE_CAP_NOTICE = "Listening stopped. Click the voice button to continue.";
export const VOICE_LISTENING = "Listening. Click the button again when you are done.";
export const VOICE_HEARD = "Heard you. Check the words, then press Answer.";
export const VOICE_UNSUPPORTED = VOICE_FALLBACK;
export const VOICE_BLOCKED =
  "The microphone is blocked. Click the icon at the left of the address bar, allow the microphone, then click the voice button again.";
export const VOICE_FIRST_ALLOW =
  "If Chrome asks to use the microphone, press Allow. Then click the voice button and speak.";
/** A stop with no words. Not the microphone permission sentence. */
export const VOICE_RELEASE_EMPTY = "Nothing was heard. Click the voice button and try again.";
/** Speech started, then the service returned no words and no error. */
export const VOICE_NO_TRANSCRIPT =
  "Chrome heard you, but its speech service sent no words back. Check the internet connection, then try again, or type your answer.";
export const VOICE_SILENT = "Nothing was heard. Click the voice button and try again.";
export const VOICE_NO_MIC = "No microphone was found. Plug one in, or type your answer.";
export const VOICE_NETWORK =
  "Voice input could not reach the browser's speech service. Check the internet connection, or type your answer.";
export const VOICE_FAILED = "Voice input stopped. Try again, or type your answer.";

interface SpeechAlternativeLike {
  transcript: string;
}

interface SpeechResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechAlternativeLike;
}

export interface SpeechResultEventLike {
  resultIndex: number;
  results: { readonly length: number; [index: number]: SpeechResultLike };
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export interface VoiceInvariant {
  constructed: number;
  live: number;
  handlers: number;
}

/** Development counter only. The desk never branches on it, and the page does not show it. */
function voiceDebugEnabled(): boolean {
  try {
    return typeof process !== "undefined" && process.env.NODE_ENV !== "production";
  } catch {
    return false;
  }
}

const voiceDebug = voiceDebugEnabled();
const trackedRecs: SpeechRecognitionLike[] = [];
const liveRecs = new Set<SpeechRecognitionLike>();

export function readVoiceInvariant(): VoiceInvariant {
  let handlers = 0;
  if (voiceDebug) {
    for (const rec of trackedRecs) {
      if (rec.onstart !== null) handlers += 1;
      if (rec.onspeechstart !== null) handlers += 1;
      if (rec.onresult !== null) handlers += 1;
      if (rec.onerror !== null) handlers += 1;
      if (rec.onend !== null) handlers += 1;
    }
  }
  return { constructed: trackedRecs.length, live: liveRecs.size, handlers };
}

export function resetVoiceInvariant(): void {
  trackedRecs.length = 0;
  liveRecs.clear();
}

function trackConstructed(rec: SpeechRecognitionLike): void {
  if (!voiceDebug) return;
  trackedRecs.push(rec);
}

function markLive(rec: SpeechRecognitionLike): void {
  if (!voiceDebug) return;
  liveRecs.add(rec);
}

function markDead(rec: SpeechRecognitionLike): void {
  if (!voiceDebug) return;
  liveRecs.delete(rec);
}

export interface SessionView {
  question: Question | null;
  pushback: string | null;
  done: boolean;
  mapHtml: string;
  transcriptHtml: string;
  statusHtml: string;
  /** Router sentence from the saved answers. Empty when this session has no project. */
  routerLine: string;
  counts: CardCounts | null;
  assumption: CardAssumption | null;
  required: boolean;
  mastCompact: boolean;
  mastLine: string;
  /** Null when this session has no picks. forId is the question they belong to. */
  choices: CardChoiceSet | null;
  /** Stable id for this project. Never a path. Empty when the session omitted it. */
  projectKey: string;
  /** Unsent text for the current question, from the project folder. */
  storedDraft: { text: string; savedAt: string; step: number } | null;
  /** Files already stored for the current question. Paths stay relative. */
  savedFiles: SavedFileView[];
  /** Set when a restart cleared drafts. Local rows older than this are dropped. */
  draftsClearedAt: string | null;
  answerDraft: string | null;
  /** Logo file slot. Null when the session has no saved logo. */
  logoFile: { originalName: string; safeName: string; bytes: number | null } | null;
  /** Phase lead-in and recap, already split from the question. */
  lead: string;
  /** Extra sentences under the question. Empty when there are none. */
  help: string;
  /** Null until the interview is finished. Then idle, drafting, pending, or approved. */
  briefStatus?: "idle" | "drafting" | "pending" | "approved" | "revising" | null;
  /** Set while a Guide job for this desk is still running. Reload reattaches to it. */
  guideJob?: { id: string; status: "running" } | null;
  /** Last project-file write. The save line paints this without a reload. */
  saveStatus?: { ok: boolean; savedAt: string | null; place: string; error: string | null } | null;
  /** Dealt font pairs for the card on screen. */
  fontSamples?: FontSampleView[];
  answersHtml?: string;
  stepsHtml?: string;
  partHtml?: string;
  projectName?: string;
  summary?: string;
  summaryLines?: Array<{ id: string; label: string; value: string }>;
  interviewNext?: string;
  reviewNote?: string;
  flowHtml?: string;
}

interface SavedFileView {
  path: string;
  originalName: string;
  size: number;
  type: string;
}

interface DeskElement {
  innerHTML: string;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  querySelector(selector: string): DeskElement | null;
  parentElement: DeskElement | null;
  value?: string;
  disabled?: boolean;
  textContent?: string | null;
  /** Present on `<input type="file">`. Absent on every other control. */
  files?: ArrayLike<File>;
  open?: boolean;
  setPointerCapture?(pointerId: number): void;
  insertAdjacentHTML?(position: "beforebegin" | "afterbegin" | "beforeend" | "afterend", html: string): void;
  remove?(): void;
  outerHTML?: string;
  focus?(options?: { preventScroll?: boolean }): void;
  scrollIntoView?(options?: {
    block?: "start" | "center" | "end" | "nearest";
    inline?: "start" | "center" | "end" | "nearest";
    behavior?: "auto" | "smooth";
  }): void;
  getBoundingClientRect?(): { top: number; bottom?: number };
  /** Set on real elements. The desk harness omits it. */
  tagName?: string;
  /** Present on `<dialog>`. The desk harness omits both. */
  showModal?(): void;
  close?(): void;
  /** Present on a real button and file input. The harness omits it. */
  click?(): void;
  /** Present on a real file input. The harness omits it. */
  showPicker?(): void;
}

interface DeskEvent {
  target: DeskElement | null;
  preventDefault(): void;
  key?: string;
  repeat?: boolean;
  button?: number;
  pointerId?: number;
  shiftKey?: boolean;
  /** True while an IME composition is open. Enter must not submit. */
  isComposing?: boolean;
  dataTransfer?: {
    files?: ArrayLike<File>;
    types?: ArrayLike<string>;
    getData?: (type: string) => string;
  } | null;
  clipboardData?: {
    files?: ArrayLike<File>;
    items?: ArrayLike<{ type: string; getAsFile?: () => File | null }>;
    getData?: (type: string) => string;
  } | null;
}

/**
 * A live refresh replaces the map markup. On a phone the list sits in a
 * disclosure, and that refresh used to close it. Keep it open when the
 * person had opened it.
 *
 * The first client paint repeats the server list. Writing innerHTML anyway
 * detaches the summary and the phase name between a visibility check and
 * the box read. Leave the nodes in place when the list is the same.
 */
function replaceMap(map: DeskElement, html: string): void {
  if (sameMapMarkup(map.innerHTML, html)) return;
  const fold = map.querySelector(".hh-map-fold");
  const wasOpen = fold !== null && (fold.open === true || fold.getAttribute("open") !== null);
  map.innerHTML = wasOpen ? bornOpenFold(html) : html;
  if (!wasOpen) return;
  const next = map.querySelector(".hh-map-fold");
  if (next === null) return;
  next.open = true;
  next.setAttribute("open", "");
}

function sameMapMarkup(current: string, next: string): boolean {
  if (current === next) return true;
  const left = mapMarkupKey(current);
  const right = mapMarkupKey(next);
  return left !== null && left === right;
}

/**
 * The nav's innerHTML is the browser's serialization of the server string.
 * Parse both, drop only the disclosure's open flag, and ignore spacing.
 * A harness with no document falls back to the raw string compare above.
 */
function mapMarkupKey(html: string): string | null {
  if (typeof document === "undefined" || typeof document.createElement !== "function") return null;
  try {
    const holder = document.createElement.call(document, "div");
    holder.innerHTML = html;
    for (const fold of holder.querySelectorAll(".hh-map-fold")) fold.removeAttribute("open");
    return holder.innerHTML.replace(/\s+/g, " ").trim();
  } catch {
    return null;
  }
}

/** A real phase change must not paint a closed frame before open is restored. */
function bornOpenFold(html: string): string {
  return html.replace(
    /<details class="hh-map-fold"(?![^>]*\bopen\b)/,
    '<details class="hh-map-fold" open',
  );
}

/** The draft and the choice list. Typing there closes a tip without a second document listener. */
function inAnswer(target: DeskElement | null): boolean {
  let node = target;
  const seen = new Set<DeskElement>();
  while (node !== null && !seen.has(node)) {
    seen.add(node);
    if (node.getAttribute("id") === "hh-card-draft") return true;
    if (node.getAttribute("data-choices") !== null) return true;
    node = node.parentElement;
  }
  return false;
}

interface DeskParent {
  appendChild(node: DeskElement): void;
}

interface DeskWindow {
  confirm?(message: string): boolean;
  addEventListener(type: string, listener: (event?: DeskEvent) => void): void;
  removeEventListener(type: string, listener: (event?: DeskEvent) => void): void;
  /** Absent on harness windows that only stub storage. */
  innerWidth?: number;
  innerHeight?: number;
  scrollBy?(x: number, y: number): void;
  performance?: {
    getEntriesByType?(type: string): Array<{ type?: string }>;
  };
}

interface DeskDocument {
  querySelector(selector: string): DeskElement | null;
  addEventListener(type: string, listener: (event: DeskEvent) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: DeskEvent) => void, capture?: boolean): void;
  createElement?(tag: string): DeskElement;
  body?: DeskParent;
  /** Present on a browser document. Harnesses omit it. */
  defaultView?: DeskWindow | null;
  /** Present on a browser document. Harnesses omit it. */
  activeElement?: DeskElement | null;
  visibilityState?: string;
}

interface DeskMessage {
  data: string;
}

interface DeskSource {
  addEventListener(
    type: "session" | "tools" | "guide-note" | "answer-progress" | "brief-progress",
    listener: (event: DeskMessage) => void,
  ): void;
  addEventListener(type: "error", listener: () => void): void;
  close(): void;
}

export interface DeskEnv {
  document: DeskDocument;
  EventSource: new (url: string) => DeskSource;
  fetch: typeof fetch;
  /** Chrome's SpeechRecognition (or webkitSpeechRecognition). Absent in Firefox. */
  SpeechRecognition?: (new () => SpeechRecognitionLike) | null;
  /** Page language for recognition, e.g. navigator.language. */
  lang?: string;
}

interface TurnInput {
  questionId: string;
  text?: string;
  assumed?: boolean;
  attachments?: AnswerAttachment[];
  confirmOwnerReplace?: true;
  baseRevision?: string;
}

type TurnResult = { ok: true; session: SessionView } | { ok: false; error: string; ownerReplaceRevision?: string };

interface HeldChip {
  id: string;
  kind: "file" | "link";
  label: string;
  detail: string;
  removeName: string;
  previewUrl?: string;
  error?: string;
  ready: boolean;
  retry: boolean;
  path?: string;
  url?: string;
  size?: number;
  type?: string;
  originalName?: string;
}

export function parseSession(value: unknown): SessionView | null {
  if (!isRecord(value)) return null;
  const question = value.question === null ? null : asQuestion(value.question);
  if (value.question !== null && question === null) return null;
  const pushback = value.pushback === null || value.pushback === undefined
    ? null
    : typeof value.pushback === "string"
      ? value.pushback
      : null;
  if (value.pushback !== null && value.pushback !== undefined && typeof value.pushback !== "string") {
    return null;
  }
  const fontSamples = parseFontSamples(value.fontSamples);
  return {
    question,
    pushback,
    done: value.done === true || question === null,
    mapHtml: typeof value.mapHtml === "string" ? value.mapHtml : "",
    transcriptHtml: typeof value.transcriptHtml === "string" ? value.transcriptHtml : "",
    statusHtml: typeof value.statusHtml === "string" ? value.statusHtml : "",
    routerLine: typeof value.routerLine === "string" ? value.routerLine : "",
    counts: parseCounts(value.counts),
    assumption: parseAssumption(value.assumption),
    required: value.required === true,
    mastCompact: value.mastCompact === true,
    mastLine: typeof value.mastLine === "string" ? value.mastLine : "",
    choices: parseChoices(value.choices),
    projectKey: parseProjectKey(value.projectKey),
    storedDraft: parseStoredDraft(value.draft),
    savedFiles: parseSavedFiles(value.savedFiles),
    draftsClearedAt: typeof value.draftsClearedAt === "string" && value.draftsClearedAt.trim() !== ""
      ? value.draftsClearedAt
      : null,
    answerDraft: typeof value.answerDraft === "string" && value.answerDraft.trim() !== "" ? value.answerDraft : null,
    logoFile: parseLogoFile(value.logoFile),
    lead: typeof value.lead === "string" ? value.lead : "",
    help: typeof value.help === "string" ? value.help : "",
    briefStatus: parseBriefStatus(value.briefStatus),
    guideJob: parseGuideJob(value.guideJob),
    saveStatus: parseSaveStatus(value.saveStatus),
    answersHtml: typeof value.answersHtml === "string" ? value.answersHtml : "",
    stepsHtml: typeof value.stepsHtml === "string" ? value.stepsHtml : "",
    partHtml: typeof value.partHtml === "string" ? value.partHtml : "",
    projectName: typeof value.projectName === "string" ? value.projectName : "",
    summary: typeof value.summary === "string" ? value.summary : "",
    summaryLines: parseSummaryLines(value.summaryLines),
    interviewNext: typeof value.interviewNext === "string" ? value.interviewNext : "",
    reviewNote: typeof value.reviewNote === "string" ? value.reviewNote : "",
    flowHtml: typeof value.flowHtml === "string" ? value.flowHtml : "",
    ...(fontSamples === undefined ? {} : { fontSamples }),
  };
}

function parseSummaryLines(value: unknown): Array<{ id: string; label: string; value: string }> {
  if (!Array.isArray(value)) return [];
  const lines: Array<{ id: string; label: string; value: string }> = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== "string" || typeof item.label !== "string" || typeof item.value !== "string") continue;
    lines.push({ id: item.id, label: item.label, value: item.value });
  }
  return lines;
}

function parseSaveStatus(
  value: unknown,
): { ok: boolean; savedAt: string | null; place: string; error: string | null } | null {
  if (!isRecord(value)) return null;
  const savedAt = typeof value.savedAt === "string" ? value.savedAt : null;
  const place = typeof value.place === "string" ? value.place : "";
  const error = typeof value.error === "string" ? value.error : null;
  return { ok: value.ok === true, savedAt, place, error };
}

function parseFontSamples(value: unknown): FontSampleView[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const samples: FontSampleView[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    if (typeof item.adjectives !== "string" || typeof item.display !== "string" || typeof item.pair !== "string") continue;
    const body = typeof item.body === "string" ? item.body : item.display;
    samples.push({ adjectives: item.adjectives, display: item.display, body, pair: item.pair });
  }
  return samples.length > 0 ? samples : undefined;
}

function parseGuideJob(value: unknown): { id: string; status: "running" } | null {
  if (!isRecord(value) || value.status !== "running" || typeof value.id !== "string") return null;
  const id = value.id.trim();
  if (id === "") return null;
  return { id, status: "running" };
}

function parseBriefStatus(value: unknown): "idle" | "drafting" | "pending" | "approved" | "revising" | null {
  if (
    value === "idle" ||
    value === "drafting" ||
    value === "pending" ||
    value === "approved" ||
    value === "revising"
  ) {
    return value;
  }
  return null;
}

function parseLogoFile(value: unknown): SessionView["logoFile"] {
  if (!isRecord(value) || typeof value.safeName !== "string" || typeof value.originalName !== "string") return null;
  if (value.safeName.trim() === "" || value.originalName.trim() === "") return null;
  const bytes = typeof value.bytes === "number" && Number.isFinite(value.bytes) && value.bytes >= 0 ? value.bytes : null;
  return { originalName: value.originalName, safeName: value.safeName, bytes };
}

function turnFailure(payload: unknown, status: number): TurnResult {
  const error = isRecord(payload) && typeof payload.error === "string" && payload.error.trim() !== "" ? payload.error : DRAFT_KEPT;
  const revision = isRecord(payload) ? payload.ownerReplaceRevision : undefined;
  if (status === 409 && typeof revision === "string" && revision.trim() !== "") {
    return { ok: false, error, ownerReplaceRevision: revision };
  }
  return { ok: false, error };
}

export async function postTurn(
  action: "answer" | "suggest" | "skip",
  token: string,
  input: TurnInput,
  fetcher: typeof fetch = fetch,
): Promise<TurnResult> {
  const body: TurnInput = { questionId: input.questionId };
  if (input.text !== undefined) body.text = input.text;
  if (input.assumed === true) body.assumed = true;
  if (action === "answer" && input.confirmOwnerReplace === true && input.baseRevision) {
    body.confirmOwnerReplace = true;
    body.baseRevision = input.baseRevision;
  }
  if (input.attachments !== undefined && input.attachments.length > 0) body.attachments = input.attachments;
  let response: Response;
  try {
    response = await fetcher(`/api/${action}`, {
      method: "POST",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        "x-hh-csrf": token,
        "x-hh-project": typeof document === "undefined" ? "" : readProjectSession(document as unknown as DeskDocument),
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: DRAFT_KEPT };
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) return turnFailure(payload, response.status);
  if (!isRecord(payload)) return { ok: false, error: DRAFT_KEPT };
  const direct = parseSession(payload.session);
  if (direct !== null) return { ok: true, session: direct };
  if (typeof payload.jobId === "string" && payload.jobId.trim() !== "") {
    return pollGuideJob(payload.jobId, fetcher);
  }
  return { ok: false, error: DRAFT_KEPT };
}

const GUIDE_JOB_WAIT_MS = 20 * 60 * 1000;

async function pollGuideJob(
  jobId: string,
  fetcher: typeof fetch,
): Promise<TurnResult> {
  const deadline = Date.now() + GUIDE_JOB_WAIT_MS;
  while (Date.now() < deadline) {
    let response: Response;
    try {
      response = await fetcher(`/api/guide-job/${jobId}`, { cache: "no-store" });
    } catch {
      return { ok: false, error: DRAFT_KEPT };
    }
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!isRecord(payload)) return { ok: false, error: DRAFT_KEPT };
    if (payload.status === "running") {
      await wait(40);
      continue;
    }
    if (payload.status === "failed" || (typeof payload.httpStatus === "number" && payload.httpStatus >= 400)) {
      return turnFailure(payload, typeof payload.httpStatus === "number" ? payload.httpStatus : response.status);
    }
    const session = parseSession(payload.session);
    if (session === null) return { ok: false, error: DRAFT_KEPT };
    return { ok: true, session: { ...session, guideJob: null } };
  }
  return { ok: false, error: DRAFT_KEPT };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const ref = timer as { unref?: () => void };
    if (typeof ref.unref === "function") ref.unref();
  });
}

function wantsTour(doc: DeskDocument): boolean {
  const view = doc.defaultView as { location?: { search?: string } } | null | undefined;
  const search = view?.location?.search;
  if (typeof search !== "string" || search.length === 0) return false;
  return new URLSearchParams(search).get("tour") === "1";
}

function clearSplashCover(doc: DeskDocument): void {
  for (let guard = 0; guard < 8; guard += 1) {
    const cover = doc.querySelector("[data-splash-cover]");
    if (cover === null) return;
    cover.removeAttribute("data-splash-cover");
  }
}

/** Wire the current document. Returns a cleanup, or does nothing outside a browser. */
export function mountDesk(env: DeskEnv): () => void {
  const token = readToken(env.document);
  let view: SessionView | null = null;
  let draft = "";
  /** The next paint empties the box. A pushback must not keep the answer just sent. */
  let dropLiveDraft = false;
  let error: string | null = null;
  let pending = false;
  /** Latest choice pressed while the suggest POST is still pending. */
  let choiceWait: string | null = null;
  /** Draft text when that click was parked. A later edit is the person's own words. */
  let choiceWaitSeen: string | null = null;
  /** Label of the choice selected on this card. Sent only when Answer is pressed. */
  let selectedChoiceLabel: string | null = null;
  let ready = false;
  let source: DeskSource | null = null;
  /** Stage named by the server while an answer POST is in flight. */
  let progressStage: string | null = null;
  let progressLine: string | null = null;
  let progressStarted = 0;
  let progressTimer: ReturnType<typeof setInterval> | null = null;
  /** Elapsed seconds kept after a failed check so Try again can still appear. */
  let answerElapsedHeld = 0;
  /** The server said this check failed, or the turn came back as an error. */
  let answerCallFailed = false;
  /** Error text from the server, when it sent one. */
  let answerServerError: string | null = null;
  /** Keep Try again on the card after the check returns. */
  let answerWaitHeld = false;
  /** Question the open check belongs to. A later card does not inherit the button. */
  let answerWaitQuestionId: string | null = null;
  /** Re-send this answer once when the in-flight check ends in failure. */
  let retryQueued = false;
  let briefTimer: ReturnType<typeof setInterval> | null = null;
  let briefStarted = 0;
  let briefPosted = false;
  let briefAutoDone = false;
  let notice: string | null = null;
  let streamFailures = 0;
  let connection: string | null = null;
  let listening = false;
  /** The person clicked to listen and has not clicked to stop. */
  let toggled = false;
  let voiceSession = false;
  let voiceDisclosed = false;
  let recognition: SpeechRecognitionLike | null = null;
  /** Recognizer that may still deliver a final after stop, until the late window closes. */
  let lateRec: SpeechRecognitionLike | null = null;
  /** Recognizer Chrome ended. The next beginRecognition retires it without a second abort. */
  let restartRec: SpeechRecognitionLike | null = null;
  /** Heard text from recognizers that already ended during this dictation. */
  let recognizerBase = "";
  /** onend ran. A recognizer that never ended is an orphan and is retired on the next start. */
  const endedRecs = new WeakSet<SpeechRecognitionLike>();
  let stopTimer: ReturnType<typeof setTimeout> | null = null;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let stopWait: { rec: SpeechRecognitionLike; resolve: () => void } | null = null;
  let stopping: Promise<void> | null = null;
  let committed = false;
  let heardStart = false;
  let voiceBase = "";
  /** Words the person typed during this dictation. Voice output is not included. */
  let voiceTyped = "";
  /** Last value this dictation wrote, or the base at start. Echoes of it are not typing. */
  let lastWritten = "";
  let voiceFinal = "";
  let voiceInterim = "";
  let voiceError: string | null = null;
  let userTouched = false;
  let promotedUtterance = "";
  let emptyRestarts = 0;
  let softErrorTries = 0;
  let restartDelay = VOICE_RESTART_BASE_MS;
  let cycleHeard = false;
  /** This click heard speechstart. A restart keeps it. The next click clears it. */
  let speechHeard = false;
  let capHit = false;
  /** Bumped on each click-to-talk. Handlers from an older id ignore the new session. */
  let voiceEpoch = 0;
  let voiceLive: DeskElement | null = null;
  let skipConfirm = false;
  /** True while Suggest must not replace the question card. */
  let cardHold = false;
  /** The suggestion on screen, plus the next session waiting for Answer. */
  let suggestHold: { questionId: string; suggestion: string; session: SessionView } | null = null;
  /** Other was picked. The next submit is the user's own words, even if the text matches. */
  let ownWords = false;
  const editing = new Set<string>();
  let logoSaved: { id: string; text: string } | null = null;
  let logoBlob: string | null = null;
  /**
   * Logo the person picked or removed on the question now showing.
   * Every paint reads this, including a paint that arrives before the upload
   * responds. A session snapshot does not clear it. It clears when the
   * question changes, or when the person removes the file.
   */
  let logoChoice: {
    questionId: string;
    originalName: string;
    /** Null until the upload responds. */
    safeName: string | null;
    bytes: number | null;
    removed: boolean;
  } | null = null;
  /** A newer skip, or a stream event that moved the card, retires an older poll. */
  let turnGen = 0;
  /** A newer pick or remove retires an upload that is still in flight. */
  let logoEpoch = 0;
  let chips: HeldChip[] = [];
  let linkDraft = "";
  let attachLive = "";
  let uploadingLabel: string | null = null;
  let chipSeq = 0;
  let chipQuestionId: string | null = null;
  let dragDepth = 0;
  const filesById = new Map<string, File>();
  /** In-flight saves for the current question. Answer stays locked while this is above zero. */
  let uploadsInFlight = 0;
  /** Bumped when the question changes so a late save cannot paint the next card. */
  let uploadEpoch = 0;
  let projectKey = "";
  let pageTyped = false;
  let offerOnFocus: string | null = null;
  let draftNote: string | null = null;
  let draftFade = false;
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  let writer: DraftWriter | null = null;
  let writerQuestionId: string | null = null;
  let lastDraftPost = 0;
  let draftPostTimer: ReturnType<typeof setTimeout> | null = null;
  let draftPostBody: string | null = null;
  const postedQuestions = new Set<string>();
  let filesSeededFor: string | null = null;

  const onClick = (event: DeskEvent): void => {
    revealSkipTarget(event);
    if (isDeskLink(event.target)) flushLeaving();
    if (readMarked(event.target, "data-restart-open") !== null) {
      event.preventDefault();
      env.document.querySelector("[data-restart-dialog]")?.showModal?.();
      return;
    }
    if (readMarked(event.target, "data-restart-cancel") !== null) {
      event.preventDefault();
      env.document.querySelector("[data-restart-dialog]")?.close?.();
      return;
    }
    if (handleInstallClick(env, event)) return;
    if (isVoiceTarget(event.target)) {
      event.preventDefault();
      toggleVoice();
      return;
    }
    const details = langDetails(event.target);
    if (details !== null) queueMicrotask(() => syncLanguage(details));
    const saveId = readMarked(event.target, "data-edit-save");
    if (saveId !== null) {
      event.preventDefault();
      void saveEdit(saveId);
      return;
    }
    const undoKind = readMarked(event.target, "data-undo");
    if (undoKind !== null) {
      event.preventDefault();
      void postUndo();
      return;
    }
    const answersToggle = readMarked(event.target, "data-answers-toggle");
    if (answersToggle !== null) {
      event.preventDefault();
      const side = env.document.querySelector("[data-answers-list]");
      if (side !== null) {
        if (side.getAttribute("data-open") === "true") side.removeAttribute("data-open");
        else side.setAttribute("data-open", "true");
      }
      return;
    }
    const editId = readMarked(event.target, "data-edit");
    if (editId !== null) {
      event.preventDefault();
      toggleEdit(editId);
      const form = editNode(editId, "data-edit-form");
      if (form !== null && typeof form.scrollIntoView === "function") form.scrollIntoView({ block: "nearest" });
      return;
    }
    const revisitId = readMarked(event.target, "data-revisit");
    if (revisitId !== null) {
      event.preventDefault();
      void postGuideNote("/api/revisit", revisitId, "");
      return;
    }
    const keepId = readMarked(event.target, "data-keep-answer");
    if (keepId !== null) {
      event.preventDefault();
      void postGuideNote("/api/guide-note", keepId, "keep");
      return;
    }
    const guideRetryId = readMarked(event.target, "data-guide-retry");
    if (guideRetryId !== null) {
      event.preventDefault();
      void postGuideNote("/api/guide-note", guideRetryId, "retry");
      return;
    }
    const skipCheckId = readMarked(event.target, "data-guide-skip");
    if (skipCheckId !== null) {
      event.preventDefault();
      void postGuideNote("/api/guide-note", skipCheckId, "skip");
      return;
    }
    const fontSample = readMarked(event.target, "data-font-sample");
    if (fontSample !== null) {
      event.preventDefault();
      applyFontSample(fontSample);
      return;
    }
    const videoChoice = readMarked(event.target, "data-video-choice");
    if (videoChoice !== null) {
      const upload = region()?.querySelector(".hh-upload");
      const list = region()?.querySelector("[data-added-list]");
      const show = videoChoice === "I will upload my own videos";
      if (upload instanceof HTMLElement) upload.hidden = !show;
      if (list instanceof HTMLElement) list.hidden = !show;
    }
    const treeButton = readMarked(event.target, "data-tree-button");
    if (treeButton !== null) {
      event.preventDefault();
      applyTreeButton(treeButton);
      return;
    }
    const choiceId = readMarked(event.target, "data-choice-id");
    if (choiceId !== null) {
      event.preventDefault();
      void pickChoice(choiceId);
      return;
    }
    if (readMarked(event.target, "data-retry") === "suggest") {
      event.preventDefault();
      const id = suggestHold?.questionId ?? view?.question?.id ?? null;
      if (id !== null) void requestSuggestion(id);
      return;
    }
    if (readMarked(event.target, "data-retry") === "answer") {
      event.preventDefault();
      if (hasMark(event.target, "data-long-wait-retry")) {
        void retryLongWait();
        return;
      }
      void submit("answer");
      return;
    }
    if (hasMark(event.target, "data-attach-button")) {
      event.preventDefault();
      openFilePicker("[data-attach-file]");
      return;
    }
    if (hasMark(event.target, "data-logo-button")) {
      event.preventDefault();
      openFilePicker("[data-logo-file]");
      return;
    }
    if (hasMark(event.target, "data-logo-remove")) {
      event.preventDefault();
      void removeLogo();
      return;
    }
    if (hasMark(event.target, "data-attach-add")) {
      event.preventDefault();
      addLinkFromField();
      return;
    }
    const removeId = readMarked(event.target, "data-attach-remove");
    if (removeId !== null) {
      event.preventDefault();
      removeChip(removeId);
      return;
    }
    const attachRetryId = readMarked(event.target, "data-attach-retry");
    if (attachRetryId !== null) {
      event.preventDefault();
      retryChip(attachRetryId);
      return;
    }
    if (readMarked(event.target, "data-action") === "draft-brief") {
      event.preventDefault();
      if (!briefPosted) void postBrief();
      return;
    }
    const action = readAction(event.target);
    if (action === null) return;
    event.preventDefault();
    void submit(action);
  };
  const onInput = (event: DeskEvent): void => {
    const target = event.target;
    if (inAnswer(target)) hideOpenTips();
    if (target !== null && target.getAttribute("data-attach-url") !== null) {
      linkDraft = target.value ?? "";
      return;
    }
    if (target === null || target.getAttribute("id") !== "hh-card-draft") return;
    const next = target.value ?? "";
    // A repaint can detach the node Playwright filled. The live box still needs the words.
    const live = region()?.querySelector("#hh-card-draft");
    if (live !== null && live !== undefined && live !== target && typeof live.value === "string" && live.value !== next) {
      live.value = next;
    }
    // patchDraft, repaint, and restore write lastWritten. That echo is not typing.
    if (voiceSession && next === lastWritten) return;
    draft = next;
    pageTyped = true;
    if (selectedChoiceLabel !== null && next.trim() !== selectedChoiceLabel.trim()) {
      selectedChoiceLabel = null;
      ownWords = true;
    }
    offerOnFocus = null;
    rememberDraft(false);
    if (voiceSession) userTouched = true;
    if (suggestHold !== null) {
      if (draft.trim() === suggestHold.suggestion.trim()) showAssumed(suggestHold.suggestion);
      else hideAssumed();
    }
    if (skipConfirm) {
      skipConfirm = false;
      const note = region()?.querySelector("[data-skip-confirm]");
      if (note !== null && note !== undefined && "textContent" in note) note.textContent = "";
    }
    syncAnswerLock();
  };

  const onKeyDown = (event: DeskEvent): void => {
    if (handleTourKey(env.document, event)) return;
    if (handleInstallKey(env, event)) return;
    // Escape stops listening from the button or the draft. Idle Escape stays with choices.
    if (
      event.key === "Escape" &&
      voiceActive() &&
      (isVoiceTarget(event.target) || isDraftTarget(event.target))
    ) {
      event.preventDefault();
      void stopVoice();
      return;
    }
    if (isTypingTarget(event.target)) {
      if (
        event.target !== null &&
        event.target.getAttribute("data-attach-url") !== null &&
        event.key === "Enter" &&
        event.shiftKey !== true &&
        event.isComposing !== true
      ) {
        event.preventDefault();
        addLinkFromField();
        return;
      }
      if (isDraftTarget(event.target) && event.key === "Enter") {
        // Shift+Enter is a newline. An open IME composition is not a submit.
        if (event.shiftKey === true || event.isComposing === true) return;
        event.preventDefault();
        void submit("answer");
      }
      return;
    }
    if (choicesOpen()) {
      const key = event.key ?? "";
      if (key === "Escape") {
        event.preventDefault();
        focusField();
        return;
      }
      const letter = letterChoice(key);
      if (letter !== null && choiceNode(letter) !== null) {
        event.preventDefault();
        void pickChoice(letter);
        return;
      }
      if (insideChoices(event.target)) {
        if (key === "ArrowDown" || key === "ArrowRight") {
          event.preventDefault();
          moveChoice(1);
          return;
        }
        if (key === "ArrowUp" || key === "ArrowLeft") {
          event.preventDefault();
          moveChoice(-1);
          return;
        }
        if (key === "Enter" || key === " ") {
          event.preventDefault();
          const current = currentChoiceId();
          if (current !== null) void pickChoice(current);
          return;
        }
      }
      // Arrow moves the radios, then focus can land back on Suggest.
      // That button's Enter would no-op while a suggestion is open.
      if (key === "Enter" && enterPicksSlippedChoice(event.target)) {
        event.preventDefault();
        const current = currentChoiceId();
        if (current !== null) void pickChoice(current);
        return;
      }
    }
    if (event.key !== " " && event.key !== "Enter") return;
    if (!isVoiceTarget(event.target)) return;
    // One toggle per press. preventDefault so the key does not also click.
    event.preventDefault();
    if (event.repeat === true) return;
    toggleVoice();
  };
  const onContextMenu = (event: DeskEvent): void => {
    // A long press on a phone opens a menu. The voice button is a toggle, not a hold.
    if (isVoiceTarget(event.target)) event.preventDefault();
  };
  const onPageHide = (): void => {
    stopImmediately();
    flushLeaving();
  };
  const onVisibility = (): void => {
    if (env.document.visibilityState === "hidden") {
      stopImmediately();
      flushLeaving();
    }
  };
  const revealSkipTarget = (event: DeskEvent): void => {
    let node = event.target;
    let link: DeskElement | null = null;
    while (node !== null) {
      const cls = node.getAttribute("class") ?? "";
      if (cls.split(/\s+/).includes("hh-skip")) {
        link = node;
        break;
      }
      node = node.parentElement;
    }
    if (link === null) return;
    const view = env.document.defaultView ?? null;
    queueMicrotask(() => {
      const heading = env.document.querySelector("#hh-card-ask");
      if (heading === null || view === null || typeof heading.getBoundingClientRect !== "function") return;
      const top = heading.getBoundingClientRect().top;
      if (typeof top !== "number" || typeof view.scrollBy !== "function") return;
      // The skip test wants the question heading in the upper part of the screen.
      if (top >= 400) view.scrollBy(0, Math.ceil(top - 180));
      else if (top < 72) view.scrollBy(0, Math.floor(top - 96));
    });
  };
  const onFocusIn = (event: DeskEvent): void => {
    if (!isDraftTarget(event.target) || offerOnFocus === null) return;
    const field = event.target;
    if (field === null) return;
    const value = typeof field.value === "string" ? field.value : draft;
    if (value.trim() !== "") return;
    draft = offerOnFocus;
    offerOnFocus = null;
    field.value = draft;
    syncAnswerLock();
    showDraftNote(DRAFT_RESTORED, false);
  };

  const onChange = (event: DeskEvent): void => {
    const target = event.target;
    if (target === null) return;
    if (target.getAttribute("data-attach-file") !== null) {
      const picked = filesFrom(target.files);
      if (typeof target.value === "string") target.value = "";
      if (picked.length > 0) void addIncomingFiles(picked);
      return;
    }
    if (target.getAttribute("data-motion-upload") !== null) {
      const file = firstFile(target.files);
      if (file === null) return;
      void uploadMotionFile(file, target);
      return;
    }
    if (target.getAttribute("data-logo-file") === null) return;
    const file = firstFile(target.files);
    if (file === null) return;
    void uploadLogo(file);
  };
  const onDragEnter = (event: DeskEvent): void => {
    if (attachZone(event.target) === null) return;
    event.preventDefault();
    dragDepth += 1;
    setDrag(true);
  };
  const onDragLeave = (event: DeskEvent): void => {
    if (attachZone(event.target) === null) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) setDrag(false);
  };
  const onDragOver = (event: DeskEvent): void => {
    if (dropHost(event.target) === null && attachZone(event.target) === null) return;
    event.preventDefault();
  };
  const onDrop = (event: DeskEvent): void => {
    if (dropHost(event.target) !== null) {
      event.preventDefault();
      const file = firstFile(event.dataTransfer?.files);
      if (file === null) return;
      void uploadLogo(file);
      return;
    }
    if (attachZone(event.target) === null) return;
    event.preventDefault();
    dragDepth = 0;
    setDrag(false);
    void receiveDrop(event);
  };
  const onPaste = (event: DeskEvent): void => {
    if (isDraftTarget(event.target)) {
      const field = event.target;
      queueMicrotask(() => {
        if (field !== null && typeof field.value === "string") {
          draft = field.value;
          syncAnswerLock();
        }
      });
    }
    if (!insideQuestion(event.target)) return;
    const questionId = view?.question?.id;
    const kinds = questionId === undefined ? null : kindsFor(questionId);
    if (kinds === null) return;
    const images = kinds.includes("images") || kinds.includes("files") ? pastedImages(event) : [];
    if (images.length > 0) {
      event.preventDefault();
      void addIncomingFiles(images);
      return;
    }
    if (!kinds.includes("links")) return;
    const text = pasteText(event);
    if (text === null || !textIsOnlyLinks(text)) return;
    event.preventDefault();
    addLinkParts(linkTokens(text));
  };
  const onWindowDrag = (event?: DeskEvent): void => {
    event?.preventDefault();
  };
  const onToggle = (event: DeskEvent): void => {
    const details = langDetails(event.target);
    if (details === null) return;
    // The open flag is settled by the time the click task yields.
    queueMicrotask(() => syncLanguage(details));
  };

  env.document.addEventListener("click", onClick);
  env.document.addEventListener("input", onInput);
  env.document.addEventListener("compositionend", onInput);
  env.document.addEventListener("change", onChange);
  env.document.addEventListener("dragenter", onDragEnter);
  env.document.addEventListener("dragleave", onDragLeave);
  env.document.addEventListener("dragover", onDragOver);
  env.document.addEventListener("drop", onDrop);
  env.document.addEventListener("paste", onPaste);
  // toggle does not bubble. Capture still sees it when the summary opens.
  env.document.addEventListener("toggle", onToggle, true);
  env.document.addEventListener("keydown", onKeyDown);
  env.document.addEventListener("contextmenu", onContextMenu);
  env.document.addEventListener("visibilitychange", onVisibility);
  env.document.addEventListener("focusin", onFocusIn);
  let splashDismissed = false;
  let splashFromSkip = false;
  /** Cover was already gone at mount. Reload can restore a scroll that dismissed the cue. */
  let cueAlreadyGone = false;
  let tourRevealTimer: ReturnType<typeof setTimeout> | null = null;
  // Create project and Replay tour land on /?tour=1. That request owns the viewport.
  const tourRequested = wantsTour(env.document);
  const liveQuestion = (): boolean =>
    env.document.querySelector('[data-region="question"][data-live="true"]') !== null;
  // Skip to the app focuses this link before the cue moves focus to the desk heading.
  const skipLinkFocused = (): boolean => {
    const active = env.document.activeElement;
    if (active === null || active === undefined || typeof active.getAttribute !== "function") return false;
    return active.getAttribute("href") === "#desk-heading";
  };
  const questionHeadingInView = (): boolean => {
    const heading = env.document.querySelector("#hh-card-ask");
    if (heading === null || typeof heading.getBoundingClientRect !== "function") return false;
    const height = env.document.defaultView?.innerHeight;
    if (typeof height !== "number") return false;
    const top = heading.getBoundingClientRect().top;
    return top >= 0 && top < height;
  };
  const revealTourSoon = (): void => {
    // The cue pins the heading for 120ms. Reveal after that so the two scrolls
    // do not fight. The landing is instant: a smooth scroll can stall before
    // the plate is on screen. A second pass covers a late pin. Reduced motion
    // uses the same instant call.
    // Skip to the app, and a reload that already left the question on screen,
    // must not pull #hh-card-ask above the fold. Enter the Guide still brings the plate up.
    // Checked when the timer fires: the session can mark the question live during the wait.
    if (tourRevealTimer !== null) clearTimeout(tourRevealTimer);
    const reveal = (): void => {
      if (tourRequested) {
        revealTour(env.document, "auto");
        return;
      }
      if (splashFromSkip && liveQuestion()) return;
      if (cueAlreadyGone && (liveQuestion() || questionHeadingInView())) return;
      revealTour(env.document, "auto");
    };
    tourRevealTimer = setTimeout(() => {
      reveal();
      tourRevealTimer = setTimeout(() => {
        tourRevealTimer = null;
        reveal();
      }, 240);
    }, 180);
  };
  const onSplashDismissed = (): void => {
    // The cue scrolls #desk-heading into view and focuses it. Replaying the
    // card placement pulls that heading back down the page.
    splashDismissed = true;
    splashFromSkip = skipLinkFocused();
    revealTourSoon();
  };
  env.document.addEventListener("hh-splash-dismissed", onSplashDismissed);
  // Create project and Replay tour land on /?tour=1. Drop the splash cover so
  // Escape can close the tour, then bring the plate into view and focus it.
  if (tourRequested) {
    clearSplashCover(env.document);
    splashDismissed = true;
    revealTour(env.document, undefined, true);
  }
  // Enter can dismiss the cue before this module mounts. The event is already gone.
  // Reload can also drop the cover without that event, after scroll restoration
  // has already put the question on screen. The plate must not win that race.
  if (
    env.document.querySelector("[data-splash]") !== null &&
    env.document.querySelector("[data-splash-cover]") === null
  ) {
    splashDismissed = true;
    cueAlreadyGone = true;
    revealTourSoon();
  }
  const deskWindow = env.document.defaultView ?? null;
  if (deskWindow !== null) {
    deskWindow.addEventListener("pagehide", onPageHide);
    deskWindow.addEventListener("beforeunload", onPageHide);
    deskWindow.addEventListener("dragover", onWindowDrag);
    deskWindow.addEventListener("drop", onWindowDrag);
  }
  markTalkSupport();
  const stopTools = mountToolInstall(env);
  const stopTour = mountTour(env.document);
  void load();

  return () => {
    if (tourRevealTimer !== null) clearTimeout(tourRevealTimer);
    env.document.removeEventListener("hh-splash-dismissed", onSplashDismissed);
    stopTour();
    stopTools();
    env.document.removeEventListener("click", onClick);
    env.document.removeEventListener("input", onInput);
    env.document.removeEventListener("compositionend", onInput);
    env.document.removeEventListener("change", onChange);
    env.document.removeEventListener("dragenter", onDragEnter);
    env.document.removeEventListener("dragleave", onDragLeave);
    env.document.removeEventListener("dragover", onDragOver);
    env.document.removeEventListener("drop", onDrop);
    env.document.removeEventListener("paste", onPaste);
    env.document.removeEventListener("toggle", onToggle, true);
    env.document.removeEventListener("keydown", onKeyDown);
    env.document.removeEventListener("contextmenu", onContextMenu);
    env.document.removeEventListener("visibilitychange", onVisibility);
    env.document.removeEventListener("focusin", onFocusIn);
    if (deskWindow !== null) {
      deskWindow.removeEventListener("pagehide", onPageHide);
      deskWindow.removeEventListener("beforeunload", onPageHide);
      deskWindow.removeEventListener("dragover", onWindowDrag);
      deskWindow.removeEventListener("drop", onWindowDrag);
    }
    if (noteTimer !== null) clearTimeout(noteTimer);
    if (draftPostTimer !== null) clearTimeout(draftPostTimer);
    writer?.stop();
    releaseChips();
    cancelVoice();
    stopAnswerProgress();
    source?.close();
  };

  function readDraft(): void {
    const field = region()?.querySelector("#hh-card-draft");
    if (field !== null && field !== undefined && typeof field.value === "string") draft = field.value;
  }

  function browserStorage(): DraftStorage | null {
    const host = env.document.defaultView as { localStorage?: DraftStorage } | null | undefined;
    if (host == null) return null;
    try {
      const storage = host.localStorage;
      if (storage == null) return null;
      void storage.length;
      return storage;
    } catch {
      return null;
    }
  }

  function browserLifecycle(): {
    addEventListener(type: string, listener: () => void): void;
    removeEventListener(type: string, listener: () => void): void;
    hidden(): boolean;
  } {
    const doc = env.document;
    const win = env.document.defaultView ?? null;
    return {
      addEventListener(type: string, listener: () => void): void {
        if (type === "visibilitychange") {
          doc.addEventListener(type, listener);
          return;
        }
        win?.addEventListener(type, listener);
      },
      removeEventListener(type: string, listener: () => void): void {
        if (type === "visibilitychange") {
          doc.removeEventListener(type, listener);
          return;
        }
        win?.removeEventListener(type, listener);
      },
      hidden(): boolean {
        return doc.visibilityState === "hidden";
      },
    };
  }

  function ensureWriter(): void {
    const id = view?.question?.id ?? null;
    const storage = browserStorage();
    if (id === null || storage === null || !/^[a-f0-9]{32}$/.test(projectKey)) return;
    if (writer !== null && writerQuestionId === id) return;
    if (writer !== null) {
      writer.stop();
      writer = null;
    }
    writerQuestionId = id;
    const step = view?.counts?.index ?? 0;
    writer = createDraftWriter({
      storage,
      projectKey,
      questionId: id,
      step,
      now: () => Date.now(),
      schedule(fn, ms) {
        const handle = setTimeout(fn, ms);
        return { cancel: () => clearTimeout(handle) };
      },
      lifecycle: browserLifecycle(),
      onResult(result) {
        if (result.text.trim() === "") {
          if (postedQuestions.has(result.questionId)) {
            queueDraftPost(
              {
                questionId: result.questionId,
                text: "",
                step: result.step,
                savedAt: new Date(result.savedAt).toISOString(),
                pushback: null,
                choices: null,
              },
              false,
            );
          }
          return;
        }
        postedQuestions.add(result.questionId);
        if (!result.ok) showDraftNote(DRAFT_BLOCKED, false);
        else showDraftNote(DRAFT_SAVED, true);
        queueDraftPost(draftBody(result.questionId, result.text, result.step, result.savedAt), false);
      },
    });
  }

  function draftBody(questionId: string, text: string, step: number, savedAt: number): {
    questionId: string;
    text: string;
    step: number;
    savedAt: string;
    pushback?: string | null;
    choices?: CardChoiceSet | null;
  } {
    const body: {
      questionId: string;
      text: string;
      step: number;
      savedAt: string;
      pushback?: string | null;
      choices?: CardChoiceSet | null;
    } = { questionId, text, step, savedAt: new Date(savedAt).toISOString() };
    if (view?.question?.id === questionId) {
      body.pushback = view.pushback;
      body.choices = choicesForPost();
    }
    return body;
  }

  function choicesForPost(): CardChoiceSet | null {
    const set = view?.choices ?? null;
    const id = view?.question?.id;
    if (set === null || id === undefined || set.forId !== id) return null;
    return set;
  }

  function collapseLine(text: string): string {
    let out = "";
    let space = false;
    for (const ch of text.trim()) {
      if (ch === " " || ch === "\n" || ch === "\r" || ch === "\t") {
        space = out !== "";
        continue;
      }
      if (space) out += " ";
      space = false;
      out += ch;
    }
    return out;
  }

  function isHelperDraft(text: string): boolean {
    const line = collapseLine(text);
    if (line === "") return false;
    const question = view?.question ?? null;
    const fields = [question?.suggest, question?.why, question?.tip, ANSWER_HINT, PLACEHOLDER_FALLBACK];
    for (const field of fields) {
      const banned = collapseLine(field ?? "");
      if (banned !== "" && banned === line) return true;
    }
    return false;
  }

  function suggestionMoved(session: SessionView, questionId: string): boolean {
    return session.done || (session.question?.id ?? null) !== questionId;
  }

  function pauseDraftSave(): void {
    writer?.suspend();
  }

  function continueDraftSave(): void {
    writer?.resume();
  }

  function rememberDraft(immediate: boolean): void {
    try {
      ensureWriter();
      if (writer === null) return;
      // Helper, placeholder, hint, and why text are proposals. They are not a draft.
      if (isHelperDraft(draft)) {
        writer.clear();
        return;
      }
      writer.push(draft);
      if (immediate) writer.flush();
    } catch {
      // A blocked store must not stop typing.
    }
  }

  function flushLeaving(): void {
    try {
      readDraft();
      if (draft.trim() === "" && offerOnFocus !== null && offerOnFocus.trim() !== "") {
        const offered = offerOnFocus;
        draft = offered;
        rememberDraft(true);
        draft = "";
      } else {
        rememberDraft(true);
      }
      sendDraftNow();
    } catch {
      // Navigation still proceeds. The words stay in the box until then.
    }
  }

  function releaseDraft(questionId: string, post = true): void {
    if (draftPostTimer !== null) {
      clearTimeout(draftPostTimer);
      draftPostTimer = null;
    }
    draftPostBody = null;
    offerOnFocus = null;
    const savedHere = postedQuestions.has(questionId) || (writer !== null && writerQuestionId === questionId);
    if (writer !== null && writerQuestionId === questionId) {
      writer.clear();
      writer.stop();
      writer = null;
      writerQuestionId = null;
    } else {
      const storage = browserStorage();
      if (storage !== null && projectKey !== "") clearDraft(storage, projectKey, questionId);
    }
    // A session event can show the next card while the guide job still holds
    // the project lock. Posting the clear then returns 500. Remember the key
    // and post it after the job returns.
    if (savedHere) postedQuestions.add(questionId);
    if (!post) return;
    postedQuestions.add(questionId);
    if (savedHere) {
      queueDraftPost(
        {
          questionId,
          text: "",
          step: 0,
          savedAt: new Date().toISOString(),
          pushback: null,
          choices: null,
        },
        true,
      );
    }
  }

  function finishTurn(questionId: string, session: SessionView, keptText: string): void {
    const moved = session.done || session.question?.id !== questionId;
    if (moved) {
      releaseDraft(questionId);
      assignSession(session);
    } else if ((session.pushback ?? "") !== "") {
      holdDraftForPushback(session, keptText);
    } else {
      assignSession(session);
    }
    draft = "";
    dropLiveDraft = true;
    selectedChoiceLabel = null;
    draftNote = null;
    draftFade = false;
  }

  function holdDraftForPushback(session: SessionView, keptText: string): void {
    assignSession(session);
    if (keptText.trim() !== "") {
      offerOnFocus = keptText;
      publishShown(keptText);
    } else {
      offerOnFocus = null;
      publishShown(null);
    }
  }

  function publishShown(text: string | null): void {
    const id = view?.question?.id;
    if (id === undefined || token === null) return;
    const body: {
      questionId: string;
      text?: string;
      step: number;
      savedAt: string;
      pushback: string | null;
      choices: CardChoiceSet | null;
    } = {
      questionId: id,
      step: view?.counts?.index ?? 0,
      savedAt: new Date().toISOString(),
      pushback: view?.pushback ?? null,
      choices: choicesForPost(),
    };
    if (text !== null && text.trim() !== "") body.text = text;
    queueDraftPost(body, true);
  }

  function queueDraftPost(body: {
    questionId: string;
    text?: string;
    step: number;
    savedAt?: string;
    pushback?: string | null;
    choices?: CardChoiceSet | null;
  }, immediate: boolean): void {
    draftPostBody = JSON.stringify(body);
    if (immediate) {
      sendDraftNow();
      return;
    }
    if (draftPostTimer !== null) return;
    const elapsed = Date.now() - lastDraftPost;
    const wait = lastDraftPost === 0 ? 0 : Math.max(0, DRAFT_POST_GAP_MS - elapsed);
    draftPostTimer = setTimeout(() => {
      draftPostTimer = null;
      sendDraftNow();
    }, wait);
  }

  function sendDraftNow(): void {
    if (draftPostTimer !== null) {
      clearTimeout(draftPostTimer);
      draftPostTimer = null;
    }
    const body = draftPostBody;
    if (body === null || token === null) return;
    draftPostBody = null;
    lastDraftPost = Date.now();
    void env.fetch("/api/draft", {
      method: "POST",
      cache: "no-store",
      keepalive: true,
      headers: {
        "content-type": "application/json",
        "x-hh-csrf": token,
        "x-hh-project": readProjectSession(env.document),
      },
      body,
    }).catch(() => {
      // The browser copy is the primary. A missed post retries on the next change.
    });
  }

  function showDraftNote(text: string, fade: boolean): void {
    draftNote = text;
    draftFade = false;
    if (noteTimer !== null) {
      clearTimeout(noteTimer);
      noteTimer = null;
    }
    const node = region()?.querySelector("#hh-draft-status");
    if (node !== null && node !== undefined) {
      node.removeAttribute("data-draft-fade");
      if ("textContent" in node) node.textContent = "";
    }
    announceDraftNote(text);
    if (!fade || text === "") return;
    noteTimer = setTimeout(() => {
      noteTimer = null;
      if (draftNote !== text) return;
      draftFade = true;
      const live = region()?.querySelector("#hh-draft-status");
      if (live !== null && live !== undefined) live.setAttribute("data-draft-fade", "true");
    }, 2_000);
  }

  function announceDraftNote(text: string): void {
    const expected = text;
    queueMicrotask(() => {
      if (draftNote !== expected) return;
      const live = region()?.querySelector("#hh-draft-status");
      if (live !== null && live !== undefined && "textContent" in live) live.textContent = expected;
    });
  }

  function adoptSavedFiles(): void {
    const id = view?.question?.id;
    if (id === undefined) return;
    if (filesSeededFor === id) return;
    if (chips.length > 0) {
      filesSeededFor = id;
      return;
    }
    const files = view?.savedFiles ?? [];
    for (const file of files) {
      const prefix = `.hitchhiker/uploads/${id}/`;
      if (!file.path.startsWith(prefix) || file.path.includes("..")) continue;
      chipSeq += 1;
      chips.push({
        id: `s${chipSeq}`,
        kind: "file",
        label: file.originalName,
        detail: formatBytes(file.size),
        removeName: `Remove ${file.originalName}`,
        ready: true,
        retry: false,
        path: file.path,
        originalName: file.originalName,
        size: file.size,
        type: file.type,
      });
    }
    filesSeededFor = id;
  }

  function isDeskLink(start: DeskElement | null): boolean {
    let node = start;
    const seen = new Set<DeskElement>();
    while (node !== null && !seen.has(node)) {
      seen.add(node);
      if (typeof node.getAttribute !== "function") return false;
      if (node.tagName?.toLowerCase() === "a") {
        const href = node.getAttribute("href") ?? "";
        return href.startsWith("/") && !href.startsWith("//");
      }
      node = node.parentElement;
    }
    return false;
  }

  function voiceActive(): boolean {
    return voiceSession || toggled || recognition !== null || restartTimer !== null || stopping !== null;
  }

  function toggleVoice(): void {
    if (stopping !== null || toggled || voiceSession) {
      void stopVoice();
      return;
    }
    startVoice();
  }

  /**
   * One recognizer. Clear its four handlers, abort it if it never ended, and drop it.
   * A recognizer that already fired onend is not aborted again: the restart cap stays at zero aborts.
   */
  function retireRecognizer(rec: SpeechRecognitionLike | null): void {
    if (rec === null) return;
    const ended = endedRecs.has(rec);
    rec.onstart = null;
    rec.onspeechstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    if (!ended) {
      try {
        rec.abort();
      } catch {
        // Already ended or aborted.
      }
    }
    if (recognition === rec) recognition = null;
    if (lateRec === rec) lateRec = null;
    if (restartRec === rec) restartRec = null;
    markDead(rec);
  }

  function startVoice(): void {
    if (voiceSession || stopping !== null || toggled) return;
    if (view === null || view.question === null) return;
    readDraft();
    const engineNow = activeEngine();
    if (engineNow !== "web-speech") {
      notice = null;
      error = engineNow === "none" ? VOICE_UNSUPPORTED : null;
      paint();
      return;
    }
    const Recognition = env.SpeechRecognition ?? null;
    if (Recognition === null) {
      notice = null;
      error = VOICE_UNSUPPORTED;
      paint();
      return;
    }
    voiceEpoch += 1;
    const epoch = voiceEpoch;
    retireRecognizer(recognition);
    // A stop that never fired onend is still holding the microphone.
    if (lateRec !== null && !endedRecs.has(lateRec)) retireRecognizer(lateRec);
    if (restartRec !== null) retireRecognizer(restartRec);
    voiceBase = draft;
    voiceTyped = "";
    lastWritten = draft;
    voiceFinal = "";
    voiceInterim = "";
    recognizerBase = "";
    voiceError = null;
    heardStart = false;
    userTouched = false;
    promotedUtterance = "";
    emptyRestarts = 0;
    softErrorTries = 0;
    restartDelay = VOICE_RESTART_BASE_MS;
    cycleHeard = false;
    speechHeard = false;
    capHit = false;
    committed = false;
    voiceSession = true;
    toggled = true;
    listening = true;
    error = null;
    notice = VOICE_LISTENING;
    voiceDisclosed = true;
    announceVoice(VOICE_LIVE_STARTED);
    if (!patchListening()) paint();
    beginRecognition(epoch);
    if (recognition === null && restartTimer === null) commitVoice(null);
  }

  function beginRecognition(epoch: number = voiceEpoch): "started" | "idle" {
    if (!toggled || !voiceSession || committed) return "idle";
    retireRecognizer(recognition);
    if (restartRec !== null) retireRecognizer(restartRec);
    const Recognition = env.SpeechRecognition ?? null;
    if (Recognition === null) {
      voiceError = VOICE_UNSUPPORTED;
      return "idle";
    }
    if (voiceInterim !== "") {
      voiceFinal = joinWords(voiceFinal, voiceInterim);
      voiceInterim = "";
      applyHeardToDraft();
    }
    // A restart keeps earlier words. The next recognizer starts a new segment list.
    recognizerBase = voiceFinal.trim();
    promotedUtterance = "";
    cycleHeard = false;
    let rec: SpeechRecognitionLike;
    try {
      rec = new Recognition();
      trackConstructed(rec);
      rec.lang = env.lang ?? "en-US";
      rec.continuous = true;
      rec.interimResults = true;
    } catch {
      voiceError = VOICE_UNSUPPORTED;
      return "idle";
    }
    rec.onstart = () => {
      if (epoch !== voiceEpoch || recognition !== rec) return;
      heardStart = true;
    };
    rec.onspeechstart = () => {
      if (epoch !== voiceEpoch) return;
      if (recognition !== rec && lateRec !== rec) return;
      speechHeard = true;
    };
    rec.onresult = (event) => {
      if (epoch !== voiceEpoch) return;
      if (recognition !== rec && lateRec !== rec) return;
      applyResult(event);
    };
    rec.onerror = (event) => {
      if (epoch !== voiceEpoch) return;
      if (recognition !== rec && lateRec !== rec) return;
      const kind = event.error;
      if (kind === "not-allowed" || kind === "service-not-allowed") {
        voiceError = voiceMessage(kind, heardStart);
        toggled = false;
        return;
      }
      if (kind === "network" || kind === "aborted" || kind === "no-speech") {
        softErrorTries += 1;
        if (softErrorTries > 3) {
          voiceError = "Click the mic to try again.";
          toggled = false;
          return;
        }
        const line =
          kind === "network"
            ? "Lost the connection to Chrome's speech service. Trying again…"
            : kind === "aborted"
              ? "Listening stopped. Starting again…"
              : "Did not hear anything. Still listening.";
        notice = line;
        voiceError = null;
        const question = region();
        if (question !== null) patchNotice(question, line);
        announceVoice(line);
        retireRecognizer(rec);
        beginRecognition(epoch);
        return;
      }
      voiceError = voiceMessage(kind, heardStart);
      toggled = false;
    };
    rec.onend = () => {
      if (epoch !== voiceEpoch) return;
      endRecognition(rec);
    };
    recognition = rec;
    try {
      rec.start();
    } catch {
      voiceError = VOICE_FAILED;
      recognition = null;
      unhook(rec);
      markDead(rec);
      return "idle";
    }
    if (recognition === rec) markLive(rec);
    return recognition === rec ? "started" : "idle";
  }

  function applyResult(event: SpeechResultEventLike): void {
    const pieces = piecesFrom(event);
    if (pieces.length === 0) return;
    const eventOnly = mergeTranscript(pieces);
    if (eventOnly.heard === "") return;
    const folded = mergeTranscript(pieces, recognizerBase);
    voiceFinal = folded.finals;
    voiceInterim = folded.interim;
    if (eventOnly.finals !== "" || eventOnly.interim !== "") {
      if (eventOnly.finals !== "") promotedUtterance = "";
      cycleHeard = true;
      emptyRestarts = 0;
      softErrorTries = 0;
      restartDelay = VOICE_RESTART_BASE_MS;
    }
    applyHeardToDraft();
    if (eventOnly.finals !== "" && stopWait !== null) stopWait.resolve();
  }

  function stopVoice(): Promise<void> {
    if (stopping !== null) return stopping;
    if (!voiceSession && !toggled && recognition === null && restartTimer === null) return Promise.resolve();
    toggled = false;
    stopping = finishStop().finally(() => {
      stopping = null;
    });
    return stopping;
  }

  async function finishStop(): Promise<void> {
    toggled = false;
    clearRestartTimer();
    const rec = recognition;
    if (rec === null) {
      if (voiceSession && !committed) commitVoice(null);
      else resetVoiceSession(null);
      return;
    }
    promoteInterim();
    if (lateRec !== null && lateRec !== rec) retireRecognizer(lateRec);
    lateRec = rec;
    const ended = waitForStop(rec);
    try {
      rec.stop();
    } catch {
      // stop throws once the recognizer has already ended.
    }
    if (recognition === rec || stopWait?.rec === rec) await ended;
    const pending = promotedUtterance;
    const contributed = joinWords(voiceFinal, voiceInterim);
    const capped = capHit;
    const failed = voiceError !== null;
    if (voiceSession && !committed) commitVoice(rec);
    else resetVoiceSession(rec);
    sealLate(rec, pending, contributed, capped, failed);
  }

  function waitForStop(rec: SpeechRecognitionLike): Promise<void> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearStopTimer();
        if (stopWait?.rec === rec) stopWait = null;
        resolve();
      };
      stopWait = { rec, resolve: finish };
      stopTimer = setTimeout(() => {
        stopTimer = null;
        if (recognition === rec) {
          const heard = joinWords(voiceFinal, voiceInterim) !== "";
          if (!heard) {
            try {
              rec.abort();
            } catch {
              // abort throws once the recognizer has already ended.
            }
          }
          markDead(rec);
          recognition = null;
        }
        finish();
      }, VOICE_STOP_WAIT_MS);
    });
  }

  function endRecognition(rec: SpeechRecognitionLike): void {
    if (recognition !== rec) return;
    const heardCycle = cycleHeard;
    endedRecs.add(rec);
    recognition = null;
    markDead(rec);
    if (stopWait !== null && stopWait.rec === rec) {
      const wake = stopWait.resolve;
      stopWait = null;
      wake();
      return;
    }
    unhook(rec);
    if (lateRec === rec) lateRec = null;
    if (!voiceSession || committed) return;
    if (toggled && voiceError === null) {
      restartRec = rec;
      queueRestart(heardCycle);
      return;
    }
    commitVoice(rec);
  }

  function queueRestart(hadResult: boolean): void {
    if (restartTimer !== null || committed || !toggled || !voiceSession) return;
    if (hadResult) {
      emptyRestarts = 0;
      restartDelay = VOICE_RESTART_BASE_MS;
    } else {
      emptyRestarts += 1;
      if (emptyRestarts >= VOICE_RESTART_CAP) {
        capHit = true;
        toggled = false;
        commitVoice(null);
        return;
      }
    }
    const delay = restartDelay;
    if (!hadResult) restartDelay = Math.min(VOICE_RESTART_MAX_MS, restartDelay * 2);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (!toggled || !voiceSession || recognition !== null || committed || voiceError !== null) {
        if (voiceSession && !committed && voiceError !== null) commitVoice(recognition);
        return;
      }
      if (beginRecognition() !== "started") commitVoice(null);
    }, delay);
  }

  function promoteInterim(): void {
    if (voiceInterim.trim() === "") return;
    promotedUtterance = voiceInterim.trim();
    voiceFinal = joinWords(voiceFinal, voiceInterim);
    voiceInterim = "";
    applyHeardToDraft();
  }

  function applyHeardToDraft(): void {
    const heard = joinWords(voiceFinal, voiceInterim);
    if (heard === "" && !userTouched) return;
    const settled = settleCurrent();
    draft = settled.draft;
    lastWritten = draft;
    if (!patchDraft()) paint();
    rememberDraft(false);
  }

  /**
   * draft = base + words typed during dictation + heard, each once.
   * The textarea already holds the previous composition, so it is not the base.
   * A programmatic write leaves userTouched false and is ignored.
   */
  function settleCurrent(): { draft: string; heard: boolean } {
    readDraft();
    if (userTouched && draft !== lastWritten) absorbLiveEdit(draft);
    const typed = voiceTyped === "" ? voiceBase : joinWords(voiceBase, voiceTyped);
    return settleVoice({
      base: voiceBase,
      typed,
      final: voiceFinal,
      interim: voiceInterim,
    });
  }

  /**
   * A late final rewrote the box while this session is still listening.
   * Peel the current heard, then the typed delta, so the next settle
   * reproduces `next` from the fixed base instead of the pre-edit snapshot.
   */
  function adoptLateBase(next: string): void {
    const heardNow = joinWords(voiceFinal, voiceInterim).trim();
    const typed = voiceTyped.trim();
    let rest = next.trim();
    if (heardNow !== "" && (rest === heardNow || rest.endsWith(` ${heardNow}`))) {
      rest = rest === heardNow ? "" : rest.slice(0, rest.length - heardNow.length).trimEnd();
    }
    if (typed !== "" && (rest === typed || rest.endsWith(` ${typed}`))) {
      voiceBase = rest === typed ? "" : rest.slice(0, rest.length - typed.length).trimEnd();
    } else if (typed !== "") {
      voiceBase = rest;
      voiceTyped = "";
    } else {
      voiceBase = rest;
    }
    lastWritten = next;
  }

  function absorbLiveEdit(live: string): void {
    if (live === lastWritten) return;
    if (lastWritten !== "" && startsWithBoundary(live, lastWritten)) {
      voiceTyped = joinWords(voiceTyped, live.slice(lastWritten.length));
      lastWritten = live;
      return;
    }
    const heard = joinWords(voiceFinal, voiceInterim).trim();
    let rest = live.trim();
    if (heard !== "" && (rest === heard || rest.endsWith(` ${heard}`))) {
      rest = rest === heard ? "" : rest.slice(0, rest.length - heard.length).trimEnd();
    }
    // A delete or rewrite is the new base. The next dictation must not restore removed words.
    voiceBase = rest;
    voiceTyped = "";
    lastWritten = live;
  }

  function clearStopTimer(): void {
    if (stopTimer === null) return;
    clearTimeout(stopTimer);
    stopTimer = null;
  }

  function clearRestartTimer(): void {
    if (restartTimer === null) return;
    clearTimeout(restartTimer);
    restartTimer = null;
  }

  function unhook(rec: SpeechRecognitionLike): void {
    rec.onstart = null;
    rec.onspeechstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    if (lateRec === rec) lateRec = null;
  }

  function sealLate(
    rec: SpeechRecognitionLike,
    pending: string,
    contributed: string,
    capped: boolean,
    failed: boolean,
  ): void {
    let alive = true;
    let anchor = pending.trim();
    let heard = contributed.trim();
    const handler = (event: SpeechResultEventLike): void => {
      if (!alive) return;
      const incoming = finalsFrom(event);
      if (incoming === "") return;
      readDraft();
      const next = placeLateFinal(draft, heard, anchor, incoming);
      const changed = next !== draft;
      draft = next;
      heard = incoming.trim();
      anchor = "";
      // The newer session still recomposes from its snapshot. Fold this edit
      // into that snapshot or the next result puts the old base back.
      if (voiceSession) adoptLateBase(next);
      // A new session owns the notice. This result only edits its own utterance.
      // Heard you is only for a box that still has words.
      if (changed && !voiceSession && !capped && !failed) {
        if (draft.trim() === "") {
          notice = null;
          error = VOICE_RELEASE_EMPTY;
        } else {
          error = null;
          notice = VOICE_HEARD;
        }
      }
      if (!patchDraft()) paint();
      else syncAnswerLock();
      if (changed) rememberDraft(true);
      close();
    };
    const close = (): void => {
      if (!alive) return;
      alive = false;
      if (rec.onresult === handler) {
        rec.onstart = null;
        rec.onspeechstart = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
      }
      if (lateRec === rec) lateRec = null;
    };
    if (lateRec !== null && lateRec !== rec) retireRecognizer(lateRec);
    lateRec = rec;
    rec.onstart = null;
    rec.onspeechstart = null;
    rec.onerror = null;
    rec.onend = null;
    rec.onresult = handler;
    setTimeout(() => {
      close();
    }, VOICE_STOP_WAIT_MS);
  }

  /**
   * Drops every flag from the dictation that just ended.
   * The draft is left alone. `owner` is cleared only when it is still current,
   * so a newer recognizer is not dropped.
   */
  function resetVoiceSession(owner: SpeechRecognitionLike | null): void {
    if (recognition !== null && (owner === null || recognition === owner)) {
      markDead(recognition);
      recognition = null;
    }
    if (owner !== null) markDead(owner);
    recognizerBase = "";
    const waiter = stopWait;
    stopWait = null;
    clearStopTimer();
    clearRestartTimer();
    userTouched = false;
    voiceTyped = "";
    lastWritten = "";
    promotedUtterance = "";
    heardStart = false;
    emptyRestarts = 0;
    restartDelay = VOICE_RESTART_BASE_MS;
    cycleHeard = false;
    speechHeard = false;
    capHit = false;
    voiceError = null;
    voiceFinal = "";
    voiceInterim = "";
    voiceBase = "";
    voiceSession = false;
    toggled = false;
    listening = false;
    committed = true;
    if (waiter !== null) waiter.resolve();
  }

  function commitVoice(owner: SpeechRecognitionLike | null): void {
    if (committed || !voiceSession) return;
    committed = true;
    const settled = settleCurrent();
    draft = settled.draft;
    lastWritten = draft;
    const failure = voiceError;
    const capped = capHit;
    const heard = settled.heard;
    const silentService = speechHeard && !heard;
    resetVoiceSession(owner);
    if (failure !== null) {
      notice = null;
      error = failure;
    } else if (silentService) {
      notice = null;
      error = VOICE_NO_TRANSCRIPT;
    } else if (capped) {
      error = null;
      notice = VOICE_CAP_NOTICE;
    } else if (heard && draft.trim() !== "") {
      error = null;
      notice = VOICE_HEARD;
    } else {
      notice = null;
      error = VOICE_RELEASE_EMPTY;
    }
    const extra = notice ?? error ?? "";
    announceVoice(extra === "" ? VOICE_LIVE_STOPPED : `${VOICE_LIVE_STOPPED}. ${extra}`);
    paint();
    rememberDraft(true);
  }

  /** Page hide and unmount. Keeps heard words and does not abort when any were heard. */
  function stopImmediately(): void {
    if (!voiceSession && !toggled && recognition === null && restartTimer === null) return;
    const rec = recognition;
    toggled = false;
    promoteInterim();
    const pending = promotedUtterance;
    const contributed = joinWords(voiceFinal, voiceInterim);
    const heard = contributed !== "";
    const capped = capHit;
    const failed = voiceError !== null;
    if (rec !== null && recognition === rec) recognition = null;
    if (rec !== null) {
      try {
        if (heard) rec.stop();
        else rec.abort();
      } catch {
        // Already ended.
      }
    }
    if (stopWait !== null) {
      const wake = stopWait.resolve;
      stopWait = null;
      wake();
    }
    if (voiceSession && !committed) commitVoice(rec);
    else resetVoiceSession(rec);
    if (rec !== null) sealLate(rec, pending, contributed, capped, failed);
  }

  function cancelVoice(): void {
    if (voiceActive()) {
      stopImmediately();
      return;
    }
    clearStopTimer();
    clearRestartTimer();
  }

  function patchListening(): boolean {
    const question = region();
    if (question === null) return false;
    const button = question.querySelector('[data-voice="hold"]');
    if (button === null) return false;
    button.innerHTML = `<span class="hh-voice-pulse" data-voice-pulse aria-hidden="true"></span>${VOICE_LABEL_STOP}`;
    button.setAttribute("aria-pressed", "true");
    const cls = button.getAttribute("class") ?? "";
    if (!cls.split(/\s+/).includes("hh-btn--listening")) {
      button.setAttribute("class", `${cls} hh-btn--listening`.trim());
    }
    if (!patchNotice(question, VOICE_LISTENING)) return false;
    if (!patchVoiceNote(question)) return false;
    const errorNode = question.querySelector("[data-card-error]");
    if (errorNode !== null && "textContent" in errorNode) errorNode.textContent = "";
    const field = question.querySelector("#hh-card-draft");
    if (field !== null) {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    }
    return true;
  }

  function patchDraft(): boolean {
    const question = region();
    if (question === null) return false;
    const field = question.querySelector("#hh-card-draft");
    if (field === null || typeof field.value !== "string") return false;
    field.value = draft;
    syncAnswerLock();
    if (notice !== null && !patchNotice(question, notice)) return false;
    return true;
  }

  function syncAnswerLock(): void {
    const button = region()?.querySelector('[data-action="answer"]');
    if (button === null || button === undefined) return;
    const locked = answerLocked(pending);
    button.disabled = locked;
    if (locked) button.setAttribute("disabled", "");
    else button.removeAttribute("disabled");
  }

  function blankDraftField(): void {
    const field = region()?.querySelector("#hh-card-draft");
    if (field === null || field === undefined || typeof field.value !== "string") return;
    field.value = "";
  }

  /** After a paint, the textarea shows the live draft and Answer follows that text. */
  function alignDraftField(): void {
    const field = region()?.querySelector("#hh-card-draft");
    if (field !== null && field !== undefined && typeof field.value === "string" && field.value !== draft) {
      // An empty draft must not erase words the person already put in the box.
      if (draft.trim() !== "" || field.value.trim() === "") field.value = draft;
      else {
        draft = field.value;
        pageTyped = true;
        rememberDraft(false);
      }
    }
    syncAnswerLock();
  }

  function announceVoice(text: string): void {
    const doc = env.document;
    if (typeof doc.createElement !== "function" || doc.body === undefined) return;
    try {
      if (voiceLive === null) {
        const node = doc.createElement("div");
        node.setAttribute("class", "hh-guide-live");
        node.setAttribute("data-voice-live", "");
        node.setAttribute("role", "status");
        node.setAttribute("aria-live", "polite");
        doc.body.appendChild(node);
        voiceLive = node;
      }
      if ("textContent" in voiceLive) voiceLive.textContent = text;
    } catch {
      voiceLive = null;
    }
  }

  function patchNotice(question: DeskElement, text: string): boolean {
    let node = question.querySelector("[data-card-notice]");
    if (node === null) {
      const anchor = question.querySelector(".hh-qcard__actions");
      if (anchor === null || typeof anchor.insertAdjacentHTML !== "function") return false;
      anchor.insertAdjacentHTML(
        "beforebegin",
        `<p class="hh-qcard__notice" role="status" data-card-notice></p>`,
      );
      node = question.querySelector("[data-card-notice]");
    }
    if (node === null || !("textContent" in node)) return false;
    node.textContent = text;
    return true;
  }

  function patchVoiceNote(question: DeskElement): boolean {
    if (!voiceDisclosed) return true;
    if (question.querySelector("[data-voice-note]") !== null) return true;
    const anchor = question.querySelector(".hh-qcard__actions");
    if (anchor === null || typeof anchor.insertAdjacentHTML !== "function") return false;
    anchor.insertAdjacentHTML(
      "afterend",
      `<p class="hh-qcard__voice-note" data-voice-note>${escapeHtml(VOICE_SERVICE_NOTE)}</p>`,
    );
    return question.querySelector("[data-voice-note]") !== null;
  }

  function region(): DeskElement | null {
    return env.document.querySelector('[data-region="question"]');
  }

  async function load(): Promise<void> {
    const question = region();
    if (token === null || question === null) return;
    let payload: unknown;
    try {
      const response = await env.fetch("/api/session", { cache: "no-store" });
      payload = await response.json();
      if (!response.ok) throw new Error(LOAD_FAILED);
    } catch {
      error = LOAD_FAILED;
      paint();
      return;
    }
    const session = parseSession(payload);
    if (session === null) {
      error = LOAD_FAILED;
      paint();
      return;
    }
    const typed = question.querySelector("#hh-card-draft");
    const existingId = question.querySelector("[data-question-id]")?.getAttribute("data-question-id") ?? null;
    const typedValue = typed?.value ?? "";
    projectKey = session.projectKey;
    const questionId = session.question?.id ?? null;
    const storage = browserStorage();
    if (storage !== null && projectKey !== "" && questionId !== null) {
      const clearedAt = session.draftsClearedAt === null ? Number.NaN : Date.parse(session.draftsClearedAt);
      if (!Number.isNaN(clearedAt)) forgetProjectDraftsBefore(storage, projectKey, clearedAt);
      dropOtherQuestions(storage, projectKey, questionId);
    }
    const sameCard = session.question !== null && session.question.id === existingId;
    const keepField = pageTyped || (typedValue.trim() !== "" && sameCard);
    assignSession(session);
    if (keepField) {
      draft = typedValue;
    } else if (!voiceSession && (typed?.value ?? "").trim() === "") {
      const local =
        storage !== null && projectKey !== "" && questionId !== null
          ? loadDraft(storage, projectKey, questionId, Date.now())
          : null;
      const chosen = newerDraft(local, session.storedDraft);
      if (chosen !== null && chosen.trim() !== "") {
        draft = chosen;
        draftNote = DRAFT_RESTORED;
        draftFade = false;
      }
    }
    error = null;
    paint();
    placeQuestion();
    if (draftNote === DRAFT_RESTORED) announceDraftNote(DRAFT_RESTORED);
    if (keepField && draft.trim() !== "") rememberDraft(false);
    question.setAttribute("data-live", "true");
    ready = true;
    source = new env.EventSource("/api/events");
    source.addEventListener("session", (event) => {
      if (!ready) return;
      streamFailures = 0;
      const recover = connection !== null;
      connection = null;
      applyStream(event.data);
      if (recover) paint();
    });
    source.addEventListener("error", () => {
      streamFailures += 1;
      if (streamFailures < STREAM_FAILURES || connection !== null) return;
      connection = DESK_OFFLINE;
      paint();
    });
    source.addEventListener("tools", (event) => {
      applyToolsEvent(event.data);
    });
    source.addEventListener("guide-note", (event) => {
      paintGuideNote(event.data);
    });
    source.addEventListener("answer-progress", (event) => {
      applyAnswerProgress(event.data);
    });
    source.addEventListener("brief-progress", (event) => {
      applyBriefProgress(event.data);
    });
    if (session.guideJob?.status === "running") void followGuideJob(session.guideJob.id);
  }

  /** Words typed after the stream already painted this turn's card. The same sentence still counts. */
  function textTypedDuringTurn(questionId: string, session: SessionView): string {
    const nextId = session.question?.id ?? null;
    const shown = region()?.querySelector("[data-question-id]")?.getAttribute("data-question-id") ?? "";
    const cardAlready =
      nextId !== null && nextId !== questionId && (view?.question?.id === nextId || shown === nextId);
    const pushbackAlready =
      (session.pushback ?? "") !== "" &&
      session.question?.id === questionId &&
      (view?.question?.id === questionId || shown === questionId) &&
      (view?.pushback ?? "") === (session.pushback ?? "");
    if (!cardAlready && !pushbackAlready) return "";
    readDraft();
    return draft;
  }

  /**
   * Words already in the box on the card this turn is showing, other than the
   * answer just sent. A late paint must not wipe them. The same sentence is
   * kept by textTypedDuringTurn; copying it here would put a pushback's
   * cleared line back in the box.
   */
  function unmatchedFieldText(submitted: string): string {
    const field = region()?.querySelector("#hh-card-draft");
    if (field === null || field === undefined || typeof field.value !== "string") return "";
    const text = field.value;
    if (text.trim() === "" || text === submitted) return "";
    const shown = region()?.querySelector("[data-question-id]")?.getAttribute("data-question-id") ?? "";
    const current = view?.question?.id ?? "";
    if (shown === "" || shown !== current) return "";
    return text;
  }

  async function followGuideJob(jobId: string): Promise<void> {
    const questionId = view?.question?.id ?? "";
    const submitted = draft;
    const gen = turnGen;
    pending = true;
    error = null;
    paint();
    const result = await pollGuideJob(jobId, env.fetch);
    if (gen !== turnGen) return;
    if (!result.ok) {
      error = result.error;
      pending = false;
      paint();
      return;
    }
    const typedNow = textTypedDuringTurn(questionId, result.session);
    finishTurn(questionId, result.session, submitted);
    const extra = typedNow.trim() !== "" ? typedNow : unmatchedFieldText(submitted);
    if (extra.trim() !== "") draft = extra;
    error = null;
    pending = false;
    paint();
    focusNewQuestion();
  }

  async function postGuideNote(path: string, questionId: string, action: string): Promise<void> {
    if (token === null) return;
    const response = await env.fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-hh-csrf": token, "x-hh-project": readProjectSession(env.document) },
      body: JSON.stringify(action === "" ? { questionId } : { questionId, action }),
    });
    if (!response.ok) return;
    const payload: unknown = await response.json();
    if (!isRecord(payload) || !isRecord(payload.session)) return;
    applyStream(JSON.stringify(payload.session));
  }

  function paintGuideNote(raw: string): void {
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isRecord(payload) || typeof payload.questionId !== "string") return;
    const host = env.document.querySelector("[data-guide-notes]");
    if (host === null) return;
    const status = typeof payload.status === "string" ? payload.status : "";
    const existing = host.querySelector(`[data-guide-note="${payload.questionId}"]`);
    if (status === "kept" || (typeof payload.message === "string" && payload.message === "")) {
      existing?.remove?.();
      return;
    }
    const ask = typeof payload.ask === "string" ? payload.ask : payload.questionId;
    const message = typeof payload.message === "string" ? payload.message : "";
    const busy = status === "checking" ? ` aria-busy="true"` : "";
    const actions =
      status === "open"
        ? `<button class="hh-btn hh-btn--secondary" type="button" data-revisit="${escapeHtml(payload.questionId)}">Revisit</button><button class="hh-btn hh-btn--ghost" type="button" data-keep-answer="${escapeHtml(payload.questionId)}">Keep my answer</button>`
        : `<button class="hh-btn hh-btn--secondary" type="button" data-guide-retry="${escapeHtml(payload.questionId)}">Retry</button><button class="hh-btn hh-btn--ghost" type="button" data-guide-skip="${escapeHtml(payload.questionId)}">Skip check, keep my answer</button>`;
    const html = `<article class="hh-guide-note" data-guide-note="${escapeHtml(payload.questionId)}" data-note-status="${escapeHtml(status)}"${busy}><p>The Guide has a thought about your answer to "${escapeHtml(ask)}"</p><p>${escapeHtml(message)}</p>${actions}</article>`;
    if (existing !== null && existing !== undefined && existing.outerHTML !== undefined) existing.outerHTML = html;
    else host.insertAdjacentHTML?.("beforeend", html);
  }

  function applyStream(raw: string): void {
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }
    const session = parseSession(payload);
    if (session === null || view === null) return;
    absorbLiveStatus(session);
    if (cardHold) {
      if (view.question === null) return;
      const questionId = suggestHold?.questionId ?? view.question.id;
      if (
        suggestHold !== null &&
        signature(session) === signature(suggestHold.session) &&
        session.transcriptHtml === suggestHold.session.transcriptHtml
      ) {
        return;
      }
      // The stream arrives before the POST body. Park the suggestion on this card.
      placeSuggestion(session, questionId);
      return;
    }
    if (signature(session) === signature(view)) return;
    if (voiceActive()) {
      const next = session;
      streamMoved(next);
      void (async () => {
        await stopVoice();
        if (view === null || signature(next) === signature(view)) return;
        const kept = draft;
        const leavingId = view.question?.id ?? null;
        const same = leavingId !== null && next.question?.id === leavingId;
        // The stream can show the next card before the turn POST drops the old key.
        if (!same && leavingId !== null) releaseDraft(leavingId, false);
        assignSession(next);
        draft = kept.trim() === "" ? "" : kept;
        error = null;
        pending = false;
        skipConfirm = false;
        if (!same) {
          draftNote = null;
          draftFade = false;
        }
        paint();
        if (same && draft.trim() !== "") rememberDraft(true);
      })();
      return;
    }
    const leavingId = view.question?.id ?? null;
    const arrivingId = session.question?.id ?? null;
    const sameQuestion = leavingId !== null && leavingId === arrivingId;
    const pushbackArrived =
      ready &&
      sameQuestion &&
      (session.pushback ?? "") !== "" &&
      session.pushback !== view.pushback;
    if (pushbackArrived) {
      readDraft();
      const kept = draft.trim() !== "" ? draft : (offerOnFocus ?? "");
      if (kept.trim() !== "") {
        offerOnFocus = kept;
        draft = kept;
        rememberDraft(true);
      } else {
        offerOnFocus = null;
      }
      streamMoved(session);
      assignSession(session);
      draft = "";
      dropLiveDraft = true;
      error = null;
      notice = null;
      pending = false;
      skipConfirm = false;
      draftNote = null;
      draftFade = false;
      paint();
      publishShown(kept.trim() === "" ? null : kept);
      return;
    }
    // The stream can show the next card before the turn POST drops the old key.
    if (!sameQuestion && leavingId !== null) releaseDraft(leavingId, false);
    // A late session event must not wipe words the person just typed on this card.
    readDraft();
    const typed = sameQuestion ? draft : "";
    streamMoved(session);
    assignSession(session);
    draft = typed.trim() !== "" ? typed : session.answerDraft !== null ? session.answerDraft : "";
    error = null;
    notice = null;
    pending = false;
    skipConfirm = false;
    if (!sameQuestion) {
      draftNote = null;
      draftFade = false;
    }
    paint();
  }

  async function submit(action: "answer" | "suggest" | "skip"): Promise<void> {
    if (pending || token === null || view === null || view.question === null) return;
    if (voiceActive()) await stopVoice();
    readDraft();
    if (action === "suggest") {
      if (suggestHold !== null) return;
      await requestSuggestion(view.question.id);
      return;
    }
    if (action === "answer" && suggestHold !== null) {
      await acceptSuggestion();
      return;
    }
    if (action === "skip" && suggestHold !== null) {
      suggestHold = null;
      cardHold = false;
      ownWords = false;
    }
    if (action === "answer" && uploadingLabel !== null) return;
    if (action === "answer" && draft.trim() === "" && !hasReadyChip()) {
      error = EMPTY_ANSWER;
      paint();
      return;
    }
    if (action === "skip" && view.required && !skipConfirm) {
      skipConfirm = true;
      paint();
      return;
    }
    skipConfirm = false;
    const questionId = view.question.id;
    const submitted = draft;
    const gen = ++turnGen;
    pending = true;
    // The debounce would POST /api/draft while this turn holds the project lock.
    pauseDraftSave();
    error = null;
    notice = null;
    let advance = false;
    let focusChoices = false;
    try {
      if (action === "answer") startAnswerProgress();
      else paint();
      const attachments = action === "answer" ? attachmentPayload() : [];
      const result = await postTurn(
        action,
        token,
        action === "answer"
          ? {
              questionId,
              text: submitted,
              ...(attachments.length > 0 ? { attachments } : {}),
              ...(answerIsChoice() ? { assumed: true } : {}),
            }
          : { questionId },
        env.fetch,
      );
      if (gen !== turnGen) return;
      if (!result.ok) {
        error = result.error;
        return;
      }
      // The stream may already be showing the next card or the pushback. Keep words typed there.
      const typedNow = textTypedDuringTurn(questionId, result.session);
      finishTurn(questionId, result.session, submitted);
      const extra = typedNow.trim() !== "" ? typedNow : unmatchedFieldText(submitted);
      if (extra.trim() !== "") draft = extra;
      error = null;
      ownWords = false;
      advance = true;
      focusChoices =
        result.session.question?.id === questionId &&
        result.session.pushback !== null &&
        result.session.choices?.forId === questionId;
    } catch {
      if (gen !== turnGen) return;
      error = DRAFT_KEPT;
    } finally {
      if (gen !== turnGen) {
        // The stream, or a newer submit, already owns the card. Do not clear its pending.
        stopAnswerProgress();
      } else {
        const again = action === "answer" ? releaseAnswerCheck(advance) : false;
        if (action !== "answer") {
          pending = false;
          if (writer !== null) continueDraftSave();
          stopAnswerProgress();
          paint();
        }
        if (advance) {
          // A fill may already be in the box the stream painted. Leave that focus.
          // A pushback parks the words until the person focuses the box. Do not take it.
          if (draftFocused() && offerOnFocus === null) focusField();
          else if (focusChoices) focusChoiceGroup();
          else if (!draftFocused()) focusNewQuestion();
        }
        // Same words, same server model and effort. Never a second call beside a live one.
        if (again) void submit("answer");
      }
    }
  }

  async function requestSuggestion(questionId: string): Promise<void> {
    if (token === null) return;
    pending = true;
    pauseDraftSave();
    choiceWait = null;
    choiceWaitSeen = null;
    error = null;
    notice = null;
    cardHold = true;
    clearSuggestNotice();
    setBusy(true);
    let result: { ok: true; session: SessionView } | { ok: false; error: string };
    try {
      result = await postTurn("suggest", token, { questionId }, env.fetch);
    } catch {
      result = { ok: false, error: DRAFT_KEPT };
    }
    pending = false;
    if (writer !== null) continueDraftSave();
    if (!result.ok) {
      // A session event may already have placed the suggestion. Do not paint over it.
      if (suggestHold !== null) {
        setBusy(false);
        resumeChoice();
        return;
      }
      choiceWait = null;
      choiceWaitSeen = null;
      cardHold = false;
      showSuggestFailure(result.error);
      setBusy(false);
      return;
    }
    placeSuggestion(result.session, questionId);
    resumeChoice();
  }

  async function acceptSuggestion(): Promise<void> {
    if (suggestHold === null || token === null) return;
    readDraft();
    if (draft.trim() === "") {
      showFieldError(EMPTY_ANSWER);
      return;
    }
    const held = suggestHold;
    if (!ownWords && draft.trim() === held.suggestion.trim() && suggestionMoved(held.session, held.questionId)) {
      releaseDraft(held.questionId);
      suggestHold = null;
      cardHold = false;
      ownWords = false;
      assignSession(held.session);
      draft = "";
      draftNote = null;
      draftFade = false;
      error = null;
      notice = null;
      pending = false;
      paint();
      focusNewQuestion();
      return;
    }
    pending = true;
    pauseDraftSave();
    error = null;
    notice = null;
    setBusy(true);
    startAnswerProgress();
    let advance = false;
    try {
      const result = await postTurn(
        "answer",
        token,
        { questionId: held.questionId, text: draft, ...(answerIsChoice() ? { assumed: true } : {}) },
        env.fetch,
      );
      if (!result.ok) {
        showFieldError(result.error);
        return;
      }
      finishTurn(held.questionId, result.session, draft);
      suggestHold = null;
      cardHold = false;
      ownWords = false;
      error = null;
      advance = true;
    } catch {
      showFieldError(DRAFT_KEPT);
    } finally {
      const again = releaseAnswerCheck(advance);
      if (again) void submit("answer");
      else if (advance) focusNewQuestion();
      else setBusy(false);
    }
  }

  function suggestionText(session: SessionView, questionId: string): string {
    const assumed = session.assumption;
    if (assumed !== null && assumed.kind === "suggested") {
      return assumed.value.trim().replace(/^ASSUMED:\s*/i, "");
    }
    if (view !== null && view.question !== null && view.question.id === questionId) {
      return (view.question.suggest ?? "").trim().replace(/^ASSUMED:\s*/i, "");
    }
    return "";
  }

  function placeSuggestion(session: SessionView, questionId: string): void {
    const incoming = suggestionText(session, questionId);
    const previous = suggestHold;
    const suggestion = incoming !== "" ? incoming : (previous?.suggestion ?? "");
    const keptOwn =
      draft.trim() !== "" &&
      (previous === null || draft.trim() !== previous.suggestion.trim());
    const offered =
      session.choices !== null &&
      session.choices.forId === questionId &&
      session.choices.items.length >= 2;
    suggestHold = {
      questionId,
      suggestion: keptOwn && previous !== null ? previous.suggestion : suggestion,
      session,
    };
    cardHold = true;
    // A typed draft stays. Two or more choices are the proposal, so the helper is not written in.
    if (!keptOwn && !offered) {
      draft = suggestion;
      const field = region()?.querySelector("#hh-card-draft");
      if (field !== null && field !== undefined) field.value = suggestion;
      if (suggestion !== "") showAssumed(suggestion);
      else hideAssumed();
      clearFieldError();
      if (suggestion.trim() !== "") rememberDraft(true);
    } else if (keptOwn) {
      hideAssumed();
    }
    const transcript = env.document.querySelector('[data-region="transcript"]');
    if (transcript !== null) transcript.innerHTML = session.transcriptHtml;
    if (mountChoices(session, questionId)) {
      focusChoiceGroup();
      revealChoices();
    }
    clearSuggestNotice();
    if (!pending) setBusy(false);
  }

  function mountChoices(session: SessionView, questionId: string): boolean {
    const ask = session.question?.id === questionId ? (session.question.ask ?? "") : "";
    const set = buildChoicesForQuestion(questionId, ask, session.pushback, session.choices);
    if (set === null) return false;
    const article = region()?.querySelector(`[data-question-id="${questionId}"]`);
    if (article === null || article === undefined) return false;
    const stale = article.querySelector("[data-choices]");
    if (stale !== null && stale.getAttribute("data-choices-for") !== questionId) stale.remove?.();
    if (article.querySelector("[data-choices]") !== null) return false;
    const html = renderChoiceGroup(set);
    if (html === "") return false;
    const composer = article.querySelector(".hh-qcard__composer");
    if (composer !== null && typeof composer.insertAdjacentHTML === "function") {
      composer.insertAdjacentHTML("afterbegin", html);
    } else {
      const ask = article.querySelector("#hh-card-ask");
      if (ask === null || typeof ask.insertAdjacentHTML !== "function") return false;
      ask.insertAdjacentHTML("afterend", html);
    }
    return article.querySelector("[data-choices]") !== null;
  }

  function focusChoiceGroup(): void {
    const first = choiceNodeByTab() ?? region()?.querySelector("[data-choice-id]");
    if (first !== null && first !== undefined && typeof first.focus === "function") first.focus();
  }

  function revealChoices(): void {
    if (env.document.querySelector("[data-tour]") !== null) return;
    const group = region()?.querySelector("[data-choices]");
    if (group === null || group === undefined) return;
    const host = group as DeskElement & { querySelectorAll?: (selector: string) => ArrayLike<DeskElement> };
    const choices = host.querySelectorAll?.("[data-choice-id]");
    const last = choices !== undefined && choices.length > 0 ? choices[choices.length - 1] : group;
    if (last === null || last === undefined || typeof last.getBoundingClientRect !== "function") return;
    const box = last.getBoundingClientRect();
    const height = env.document.defaultView?.innerHeight;
    if (typeof box.bottom !== "number" || typeof height !== "number") return;
    if (box.bottom <= height - 1) return;
    if (typeof last.scrollIntoView === "function") last.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function focusField(): void {
    const field = region()?.querySelector("#hh-card-draft");
    if (field !== null && field !== undefined && typeof field.focus === "function") field.focus({ preventScroll: true });
  }

  function announceChoices(text: string): void {
    const node = region()?.querySelector("[data-choices-live]");
    if (node !== null && node !== undefined && "textContent" in node) node.textContent = text;
  }

  function showSuggestFailure(message: string): void {
    error = null;
    notice = message;
    clearFieldError();
    const question = region();
    if (question === null) return;
    patchNotice(question, message);
    let retry = question.querySelector('[data-retry="suggest"]');
    if (retry === null) {
      const html = `<p class="hh-qcard__retry"><button type="button" class="hh-btn hh-btn--secondary" data-retry="suggest">Retry</button></p>`;
      const noticeNode = question.querySelector("[data-card-notice]");
      if (noticeNode !== null && typeof noticeNode.insertAdjacentHTML === "function") {
        noticeNode.insertAdjacentHTML("afterend", html);
      } else {
        question.querySelector(".hh-qcard__actions")?.insertAdjacentHTML?.("beforebegin", html);
      }
      retry = question.querySelector('[data-retry="suggest"]');
    }
    retry?.removeAttribute("hidden");
  }

  function clearSuggestNotice(): void {
    notice = null;
    const question = region();
    if (question === null) return;
    const node = question.querySelector("[data-card-notice]");
    if (node !== null && "textContent" in node) node.textContent = "";
    const retry = question.querySelector('[data-retry="suggest"]');
    if (retry !== null) {
      retry.setAttribute("hidden", "");
      const wrap = retry.parentElement;
      if (wrap !== null && wrap.getAttribute("class") === "hh-qcard__retry") wrap.setAttribute("hidden", "");
    }
  }

  function resumeChoice(): void {
    const id = choiceWait;
    const seen = choiceWaitSeen;
    choiceWait = null;
    choiceWaitSeen = null;
    if (id === null || pending || token === null || !choicesOpen()) return;
    void pickChoice(id, seen);
  }

  function answerIsChoice(): boolean {
    if (ownWords || selectedChoiceLabel === null) return false;
    return draft.trim() === selectedChoiceLabel.trim();
  }

  async function postUndo(): Promise<void> {
    if (token === null || pending) return;
    pending = true;
    setBusy(true);
    try {
      const response = await env.fetch("/api/undo", {
        method: "POST",
        cache: "no-store",
        headers: { "content-type": "application/json", "x-hh-csrf": token, "x-hh-project": readProjectSession(env.document) },
        body: JSON.stringify({ kind: "answer" }),
      });
      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      const session = isRecord(payload) ? parseSession(payload.session) : null;
      if (!response.ok || session === null) {
        showFieldError(isRecord(payload) && typeof payload.error === "string" ? payload.error : DRAFT_KEPT);
        return;
      }
      assignSession(session);
      error = null;
    } catch {
      showFieldError(DRAFT_KEPT);
    } finally {
      pending = false;
      setBusy(false);
      paint();
    }
  }

  async function pickChoice(id: string, seen: string | null = null): Promise<void> {
    if (token === null) return;
    if (pending) {
      // The session stream shows choices before the suggest POST settles.
      if (choicesOpen()) {
        readDraft();
        choiceWait = id;
        choiceWaitSeen = draft;
      }
      return;
    }
    choiceWait = null;
    choiceWaitSeen = null;
    if (voiceActive()) await stopVoice();
    if (id === "other" && seen !== null) {
      readDraft();
      if (draft !== seen) {
        keepOtherDraft(draft);
        return;
      }
    }
    selectChoice(id);
  }

  /** Other arrived after the person had already started writing. Keep those words. */
  function keepOtherDraft(text: string): void {
    ownWords = true;
    selectedChoiceLabel = null;
    offerOnFocus = null;
    draft = text;
    const field = region()?.querySelector("#hh-card-draft");
    if (field !== null && field !== undefined) field.value = text;
    markChoice("other");
    rememberDraft(true);
    hideAssumed();
    syncAnswerLock();
    announceChoices("Write your own answer.");
    focusField();
  }

  /** Fills the draft from a tree button. Multi questions keep every pressed label. */
  function applyTreeButton(label: string): void {
    const group = region()?.querySelector("[data-tree-buttons]");
    const multi = group?.getAttribute("data-tree-multi") === "true";
    ownWords = true;
    selectedChoiceLabel = null;
    offerOnFocus = null;
    if (!multi) {
      draft = label;
    } else {
      const current = draft
        .split(/,| and /i)
        .map((part) => part.trim())
        .filter((part) => part !== "");
      const lower = label.toLowerCase();
      const exclusive = /^(none of these|nothing yet|i am starting from nothing)$/i.test(label);
      let next = exclusive ? [label] : current.filter((part) => !/^(none of these|nothing yet|i am starting from nothing)$/i.test(part));
      const at = next.findIndex((part) => part.toLowerCase() === lower);
      if (!exclusive) {
        if (at >= 0) next.splice(at, 1);
        else next.push(label);
      }
      draft = next.join(", ");
    }
    const field = region()?.querySelector("#hh-card-draft");
    if (field !== null && field !== undefined) field.value = draft;
    const host = group as (DeskElement & { querySelectorAll?: (selector: string) => ArrayLike<DeskElement> }) | null;
    const buttons = host?.querySelectorAll?.("[data-tree-button]") ?? [];
    const chosen = new Set(
      draft
        .split(/,| and /i)
        .map((part) => part.trim().toLowerCase())
        .filter((part) => part !== ""),
    );
    for (let index = 0; index < buttons.length; index += 1) {
      const node = buttons[index];
      if (node === undefined) continue;
      const value = node.getAttribute("data-tree-button") ?? "";
      node.setAttribute("aria-pressed", chosen.has(value.toLowerCase()) ? "true" : "false");
    }
    rememberDraft(true);
    syncAnswerLock();
  }

  /** Fills the draft with a font pairing. Nothing is sent until Answer. */
  function applyFontSample(label: string): void {
    ownWords = true;
    selectedChoiceLabel = null;
    offerOnFocus = null;
    draft = label;
    const field = region()?.querySelector("#hh-card-draft");
    if (field !== null && field !== undefined) field.value = label;
    const root = region();
    for (let index = 0; index < 6; index += 1) {
      const node = root?.querySelector(`.hh-type-sample[data-pair="${index}"]`) ?? null;
      if (node === null) continue;
      const on = node.getAttribute("data-font-sample") === label;
      node.setAttribute("aria-pressed", on ? "true" : "false");
    }
    rememberDraft(true);
    syncAnswerLock();
  }

  /** Marks one radio and fills the draft. Nothing is sent until Answer. */
  function selectChoice(id: string): void {
    if (id === "other") {
      ownWords = true;
      selectedChoiceLabel = null;
      offerOnFocus = null;
      draft = "";
      const field = region()?.querySelector("#hh-card-draft");
      if (field !== null && field !== undefined) field.value = "";
      markChoice("other");
      rememberDraft(true);
      hideAssumed();
      syncAnswerLock();
      announceChoices("Write your own answer.");
      focusField();
      return;
    }
    const node = choiceNode(id);
    if (node === null) return;
    const label = node.getAttribute("data-choice-label") ?? "";
    if (label.trim() === "") return;
    ownWords = false;
    selectedChoiceLabel = label;
    draft = label;
    const field = region()?.querySelector("#hh-card-draft");
    if (field !== null && field !== undefined) field.value = label;
    markChoice(id);
    showAssumed(label);
    announceChoices(`Selected: ${label}`);
    rememberDraft(true);
    syncAnswerLock();
  }

  function markChoice(id: string): void {
    for (const item of ["A", "B", "C", "D", "other"]) {
      const node = choiceNode(item);
      if (node === null) continue;
      const on = item === id;
      node.setAttribute("aria-checked", on ? "true" : "false");
      node.setAttribute("tabindex", on ? "0" : "-1");
    }
  }

  function choiceNode(id: string): DeskElement | null {
    return region()?.querySelector(`[data-choice-id="${id}"]`) ?? null;
  }

  function choiceNodeByTab(): DeskElement | null {
    return region()?.querySelector('[data-choice-id][tabindex="0"]') ?? null;
  }

  function choicesOpen(): boolean {
    return region()?.querySelector("[data-choices]") !== null;
  }

  function currentChoiceId(): string | null {
    return choiceNodeByTab()?.getAttribute("data-choice-id") ?? null;
  }

  function moveChoice(delta: number): void {
    const ids = ["A", "B", "C", "D", "other"];
    const nodes: DeskElement[] = [];
    for (const id of ids) {
      const node = choiceNode(id);
      if (node !== null) nodes.push(node);
    }
    if (nodes.length === 0) return;
    let index = 0;
    for (let cursor = 0; cursor < nodes.length; cursor += 1) {
      if (nodes[cursor]?.getAttribute("tabindex") === "0") index = cursor;
    }
    const next = (index + delta + nodes.length) % nodes.length;
    for (let cursor = 0; cursor < nodes.length; cursor += 1) {
      const node = nodes[cursor];
      if (node === undefined) continue;
      const on = cursor === next;
      node.setAttribute("tabindex", on ? "0" : "-1");
      node.setAttribute("aria-checked", on ? "true" : "false");
    }
    const target = nodes[next];
    if (target !== undefined && typeof target.focus === "function") target.focus();
  }

  function showAssumed(text: string): void {
    const question = region();
    if (question === null) return;
    const clean = text.trim().replace(/^ASSUMED:\s*/i, "");
    const line = `Assumed: ${clean}`;
    const existing = question.querySelector("#hh-card-assumed");
    if (existing !== null) {
      existing.removeAttribute("hidden");
      existing.setAttribute("data-assumed", "suggested");
      existing.setAttribute("class", "hh-qcard__assumed");
      if ("textContent" in existing) existing.textContent = line;
      return;
    }
    const ask = question.querySelector("#hh-card-ask");
    if (ask === null || typeof ask.insertAdjacentHTML !== "function") return;
    ask.insertAdjacentHTML(
      "beforebegin",
      `<p class="hh-qcard__assumed" id="hh-card-assumed" data-assumed="suggested">${escapeHtml(line)}</p>`,
    );
  }

  function hideAssumed(): void {
    const node = region()?.querySelector("#hh-card-assumed");
    if (node === null || node === undefined) return;
    node.removeAttribute("data-assumed");
    node.setAttribute("hidden", "");
    node.setAttribute("class", "hh-qcard__assumed");
    if ("textContent" in node) node.textContent = "";
  }

  function showFieldError(message: string): void {
    error = message;
    const node = region()?.querySelector("[data-card-error]");
    if (node === null || node === undefined) return;
    if ("textContent" in node) node.textContent = message;
    node.setAttribute("role", "alert");
    node.setAttribute("class", "hh-error hh-qcard__error");
    const field = region()?.querySelector("#hh-card-draft");
    if (field === null || field === undefined) return;
    field.setAttribute("aria-invalid", "true");
    const described = field.getAttribute("aria-describedby") ?? "";
    if (!described.split(/\s+/).includes("hh-card-error")) {
      field.setAttribute("aria-describedby", `${described} hh-card-error`.trim());
    }
  }

  function clearFieldError(): void {
    error = null;
    const node = region()?.querySelector("[data-card-error]");
    if (node === null || node === undefined) return;
    if ("textContent" in node) node.textContent = "";
    node.removeAttribute("role");
    node.setAttribute("class", "hh-qcard__error");
    const field = region()?.querySelector("#hh-card-draft");
    if (field !== null && field !== undefined) field.removeAttribute("aria-invalid");
  }

  function setBusy(on: boolean): void {
    const question = region();
    if (question === null) return;
    const article = question.querySelector("[data-question-id]");
    if (article !== null) {
      if (on) article.setAttribute("aria-busy", "true");
      else article.removeAttribute("aria-busy");
    }
    for (const name of ["answer", "suggest", "skip"] as const) {
      const button = question.querySelector(`[data-action="${name}"]`);
      if (button === null) continue;
      const lock = name === "answer" ? answerLocked(on) : on;
      button.disabled = lock;
      if (lock) button.setAttribute("disabled", "");
      else button.removeAttribute("disabled");
    }
    const voice = question.querySelector('[data-voice="hold"]');
    if (voice === null) {
      if (!on) alignDraftField();
      return;
    }
    if ((voice.textContent ?? "") === TALK_NEEDS_CHROMIUM) {
      alignDraftField();
      return;
    }
    voice.disabled = false;
    voice.removeAttribute("disabled");
    alignDraftField();
  }

  function firstFile(list: ArrayLike<File> | undefined): File | null {
    if (list === undefined || list.length < 1) return null;
    return list[0] ?? null;
  }

  function markedHost(start: DeskElement | null, name: string): DeskElement | null {
    let node = start;
    const seen = new Set<DeskElement>();
    while (node !== null && !seen.has(node)) {
      seen.add(node);
      if (typeof node.getAttribute !== "function") return null;
      if (node.getAttribute(name) !== null) return node;
      node = node.parentElement;
    }
    return null;
  }

  function dropHost(start: DeskElement | null): DeskElement | null {
    return markedHost(start, "data-logo-drop");
  }

  function langDetails(start: DeskElement | null): DeskElement | null {
    return markedHost(start, "data-lang-toggle");
  }

  function currentQuestionId(): string | null {
    return (
      view?.question?.id ??
      region()?.querySelector("[data-question-id]")?.getAttribute("data-question-id") ??
      null
    );
  }

  /** The German line is inserted here, so the first card HTML does not contain it. */
  function syncLanguage(details: DeskElement): void {
    const open = details.open === true || details.getAttribute("open") !== null;
    if (!open) return;
    if (details.querySelector("[data-restatement]") !== null) return;
    const id = currentQuestionId() ?? "";
    details.insertAdjacentHTML?.("beforeend", languagePanel(id));
  }

  /** The picked logo wins over whatever logoFile a snapshot carried. */
  function withLogoChoice(session: SessionView): SessionView {
    if (logoChoice === null) return session;
    const id = session.question?.id ?? null;
    if (id === null || logoChoice.questionId !== id) return session;
    if (logoChoice.removed) return { ...session, logoFile: null };
    return {
      ...session,
      logoFile: {
        originalName: logoChoice.originalName,
        safeName: logoChoice.safeName ?? "",
        bytes: logoChoice.bytes ?? session.logoFile?.bytes ?? null,
      },
    };
  }

  function assignSession(session: SessionView): void {
    const arriving = session.question?.id ?? null;
    if (logoChoice !== null && logoChoice.questionId !== arriving) {
      logoChoice = null;
      logoEpoch += 1;
    }
    view = withLogoChoice(session);
  }

  /** The event stream already showed this card. The turn that left it must not paint over it. */
  function streamMoved(session: SessionView): void {
    const leaving = view?.question?.id ?? null;
    const arriving = session.question?.id ?? null;
    if (leaving !== arriving) turnGen += 1;
  }

  function logoUploadCurrent(epoch: number, questionId: string): boolean {
    return epoch === logoEpoch && view?.question?.id === questionId;
  }

  async function uploadMotionFile(file: File, input: DeskElement): Promise<void> {
    const question = view?.question ?? null;
    if (question === null || question.id !== "Q-22" || token === null) return;
    const body = new FormData();
    body.append("file", file, file.name);
    try {
      const response = await env.fetch("/api/attach/Q-22", {
        method: "POST",
        cache: "no-store",
        headers: { "x-hh-csrf": token, "x-hh-project": readProjectSession(env.document) },
        body,
      });
      const payload = (await response.json()) as { files?: Array<{ ok?: boolean; originalName?: string }> };
      const saved = (payload.files ?? []).find((row) => row.ok === true);
      const list = region()?.querySelector("[data-added-list]");
      if (response.ok && saved !== undefined && list !== null && list !== undefined && typeof list.insertAdjacentHTML === "function") {
        const name = saved.originalName && saved.originalName !== "" ? saved.originalName : file.name;
        list.insertAdjacentHTML("beforeend", `<li><span>${escapeHtml(name)}</span> <strong>Added</strong></li>`);
      }
    } catch {
      // The interview answer still records the video choice.
    }
    if (typeof input.value === "string") input.value = "";
  }

  async function uploadLogo(file: File): Promise<void> {
    const question = view?.question ?? null;
    if (question === null || !isLogoQuestion(question) || token === null) return;
    if (file.size === 0) {
      logoSaved = { id: question.id, text: "File is empty." };
      paint();
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      logoSaved = { id: question.id, text: "File is over 25 MB." };
      paint();
      return;
    }
    const leaf = file.name.split(/[/\\]/).pop() ?? "";
    const picked = leaf !== "" ? leaf : "logo";
    const epoch = ++logoEpoch;
    logoChoice = {
      questionId: question.id,
      originalName: picked,
      safeName: null,
      bytes: file.size,
      removed: false,
    };
    if (view !== null) view = withLogoChoice(view);
    paint();
    const body = new FormData();
    body.append("file", file, file.name);
    let response: Response;
    try {
      response = await env.fetch("/api/upload", {
        method: "POST",
        cache: "no-store",
        headers: {
          "x-hh-csrf": token,
          "x-hh-project": readProjectSession(env.document),
          "x-hh-question": question.id,
        },
        body,
      });
    } catch {
      if (!logoUploadCurrent(epoch, question.id)) return;
      logoSaved = { id: question.id, text: "The logo did not save. Try again." };
      paint();
      return;
    }
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!logoUploadCurrent(epoch, question.id)) return;
    if (!response.ok) {
      const message =
        isRecord(payload) && typeof payload.error === "string"
          ? payload.error
          : "The logo did not save. Try again.";
      logoSaved = { id: question.id, text: message };
      paint();
      return;
    }
    const safeName = isRecord(payload) && typeof payload.safeName === "string" ? payload.safeName : "";
    if (safeName === "" || !/^[A-Za-z0-9._/-]{1,120}$/.test(safeName)) {
      logoSaved = { id: question.id, text: "The logo did not save. Try again." };
      paint();
      return;
    }
    const originalName = isRecord(payload) && typeof payload.originalName === "string" ? payload.originalName : "";
    const shown = originalName !== "" ? originalName : safeName;
    const line = `Logo file: ${shown}`;
    if (!draft.includes(line)) draft = draft.trim() === "" ? line : `${draft.trim()}\n${line}`;
    logoSaved = { id: question.id, text: `Saved as ${shown}.` };
    rememberLogoPreview(file);
    logoChoice = {
      questionId: question.id,
      originalName: shown,
      safeName,
      bytes: isRecord(payload) && typeof payload.bytes === "number" ? payload.bytes : file.size,
      removed: false,
    };
    if (view !== null) view = withLogoChoice(view);
    paint();
    rememberDraft(true);
  }

  function rememberLogoPreview(file: File): void {
    if (logoBlob !== null && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(logoBlob);
    }
    logoBlob = null;
    if (!/\.svg$/i.test(file.name)) return;
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return;
    try {
      logoBlob = URL.createObjectURL(file);
    } catch {
      logoBlob = null;
    }
  }

  async function removeLogo(): Promise<void> {
    const question = view?.question ?? null;
    if (question === null || token === null) return;
    const epoch = ++logoEpoch;
    let response: Response;
    try {
      response = await env.fetch("/api/logo/remove", {
        method: "POST",
        cache: "no-store",
        headers: { "x-hh-csrf": token, "x-hh-project": readProjectSession(env.document) },
      });
    } catch {
      if (!logoUploadCurrent(epoch, question.id)) return;
      logoSaved = { id: question.id, text: "The logo did not leave the slot. Try again." };
      paint();
      return;
    }
    if (!logoUploadCurrent(epoch, question.id)) return;
    if (!response.ok) {
      logoSaved = { id: question.id, text: "The logo did not leave the slot. Try again." };
      paint();
      return;
    }
    if (logoBlob !== null && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(logoBlob);
    }
    logoBlob = null;
    logoSaved = null;
    logoChoice = {
      questionId: question.id,
      originalName: "",
      safeName: null,
      bytes: null,
      removed: true,
    };
    if (view !== null) view = withLogoChoice(view);
    draft = draft
      .split("\n")
      .filter((line) => !line.startsWith("Logo file:"))
      .join("\n")
      .trim();
    paint();
  }

  function openFilePicker(selector: string): void {
    const input = region()?.querySelector(selector);
    if (input === null || input === undefined) return;
    if (typeof input.showPicker === "function") {
      try {
        input.showPicker();
        return;
      } catch {
        // click still opens the picker when showPicker is refused.
      }
    }
    input.click?.();
  }

  function answerLocked(busy: boolean): boolean {
    const field = region()?.querySelector("#hh-card-draft");
    const text = field !== null && field !== undefined && typeof field.value === "string" ? field.value : draft;
    return busy || uploadingLabel !== null || (text.trim() === "" && !hasReadyChip());
  }

  function hasReadyChip(): boolean {
    return chips.some((chip) => chip.ready && chip.error === undefined);
  }

  function attachmentPayload(): AnswerAttachment[] {
    const out: AnswerAttachment[] = [];
    for (const chip of chips) {
      if (!chip.ready || chip.error !== undefined) continue;
      if (
        chip.kind === "file" &&
        chip.path !== undefined &&
        chip.originalName !== undefined &&
        chip.size !== undefined &&
        chip.type !== undefined
      ) {
        out.push({
          kind: "file",
          path: chip.path,
          originalName: chip.originalName,
          size: chip.size,
          type: chip.type,
        });
        continue;
      }
      if (chip.kind === "link" && chip.url !== undefined) out.push({ kind: "link", url: chip.url });
    }
    return out;
  }

  function syncAttachQuestion(): void {
    const id = view?.question?.id ?? null;
    if (id === chipQuestionId) return;
    uploadEpoch += 1;
    uploadsInFlight = 0;
    releaseChips();
    chipQuestionId = id;
    filesSeededFor = null;
    linkDraft = "";
    attachLive = "";
    uploadingLabel = null;
    dragDepth = 0;
  }

  function attachSnapshot(): CardState["attach"] {
    const id = view?.question?.id;
    if (id === undefined || kindsFor(id) === null) return undefined;
    const viewChips: AttachChipView[] = chips.map((chip) => ({
      id: chip.id,
      kind: chip.kind,
      label: chip.label,
      detail: chip.detail,
      removeName: chip.removeName,
      ...(chip.previewUrl === undefined ? {} : { previewUrl: chip.previewUrl }),
      ...(chip.error === undefined ? {} : { error: chip.error }),
      ready: chip.ready,
      ...(chip.retry ? { retry: true } : {}),
    }));
    return { linkDraft, uploading: uploadingLabel, live: attachLive, chips: viewChips };
  }

  function attachSpread(): { attach: NonNullable<CardState["attach"]> } | Record<string, never> {
    const attach = attachSnapshot();
    if (attach === undefined) return {};
    return { attach };
  }

  function releaseChips(): void {
    for (const chip of chips) revokePreview(chip.previewUrl);
    chips = [];
    filesById.clear();
  }

  function readLinkField(): void {
    const field = region()?.querySelector("[data-attach-url]");
    if (field !== null && field !== undefined && typeof field.value === "string") linkDraft = field.value;
  }

  function rememberBeforePaint(): void {
    readDraft();
    readLinkField();
  }

  /**
   * Chip list and the attach status line only.
   * Replacing the card would drop the typed draft and detach the drop zone.
   */
  function patchAttach(): boolean {
    const question = region();
    if (question === null) return false;
    const zone = question.querySelector("[data-attach-zone]");
    if (zone === null) return false;
    const snap = attachSnapshot();
    if (snap === undefined) return false;
    const items = renderChipItems(snap.chips);
    const list = zone.querySelector("[data-attach-chips]");
    if (list !== null) {
      list.innerHTML = items;
    } else if (items !== "") {
      const anchor = zone.querySelector("[data-attach-live]");
      if (anchor === null || typeof anchor.insertAdjacentHTML !== "function") return false;
      anchor.insertAdjacentHTML(
        "beforebegin",
        `<ul class="hh-attach__chips" data-attach-chips>\n${items}\n  </ul>\n  `,
      );
    }
    const live = zone.querySelector("[data-attach-live]");
    if (live === null || !("textContent" in live)) return false;
    live.textContent = snap.live;
    const errorIds = snap.chips
      .filter((chip) => chip.error !== undefined)
      .map((chip) => `hh-attach-err-${chip.id}`);
    zone.setAttribute("aria-describedby", ["hh-attach-live", ...errorIds].join(" "));
    const link = zone.querySelector("[data-attach-url]");
    if (link !== null && typeof link.value === "string" && link.value !== snap.linkDraft) {
      link.value = snap.linkDraft;
      link.setAttribute("value", snap.linkDraft);
    }
    const fileInput = zone.querySelector("[data-attach-file]");
    if (fileInput !== null && typeof fileInput.value === "string" && fileInput.value !== "") {
      fileInput.value = "";
    }
    syncAnswerLock();
    return true;
  }

  function showAttach(): void {
    rememberBeforePaint();
    if (!patchAttach()) paint();
  }

  function addLinkFromField(): void {
    rememberBeforePaint();
    const id = view?.question?.id;
    if (id === undefined || kindsFor(id)?.includes("links") !== true) return;
    const parts = linkTokens(linkDraft);
    if (parts.length === 0) return;
    const before = linkUrls();
    const result = collectLinks(before, parts);
    for (const url of result.added) chips.push(linkChip(url));
    const messages: string[] = [];
    if (result.added.length > 0) messages.push(addedLinksMessage(result.added.map((url) => linkLabel(url))));
    if (result.errors.length > 0 && result.errors[0] !== undefined) messages.push(result.errors[0]);
    if (messages.length > 0) attachLive = messages.join(" ");
    if (result.errors.length === 0 && result.added.length > 0) {
      linkDraft = "";
      const field = region()?.querySelector("[data-attach-url]");
      if (field !== null && field !== undefined && typeof field.value === "string") {
        field.value = "";
        field.setAttribute("value", "");
      }
    }
    showAttach();
  }

  function addLinkParts(parts: readonly string[]): void {
    rememberBeforePaint();
    const result = collectLinks(linkUrls(), parts);
    for (const url of result.added) chips.push(linkChip(url));
    const messages: string[] = [];
    if (result.added.length > 0) messages.push(addedLinksMessage(result.added.map((url) => linkLabel(url))));
    if (result.errors.length > 0 && result.errors[0] !== undefined) messages.push(result.errors[0]);
    if (messages.length > 0) attachLive = messages.join(" ");
    showAttach();
  }

  function linkUrls(): string[] {
    const urls: string[] = [];
    for (const chip of chips) {
      if (chip.kind === "link" && chip.url !== undefined && chip.error === undefined) urls.push(chip.url);
    }
    return urls;
  }

  function linkChip(url: string): HeldChip {
    const label = linkLabel(url);
    chipSeq += 1;
    return {
      id: `a${chipSeq}`,
      kind: "link",
      label,
      detail: "",
      removeName: `Remove ${label}`,
      ready: true,
      retry: false,
      url,
    };
  }

  function removeChip(id: string): void {
    const index = chips.findIndex((chip) => chip.id === id);
    const chip = chips[index];
    if (chip === undefined) return;
    rememberBeforePaint();
    revokePreview(chip.previewUrl);
    filesById.delete(id);
    chips.splice(index, 1);
    attachLive = removedMessage(chip.label);
    showAttach();
    const next = chips[index] ?? chips[chips.length - 1];
    const focus =
      next === undefined
        ? region()?.querySelector("[data-attach-zone]")
        : region()?.querySelector(`[data-attach-remove="${next.id}"]`);
    focus?.focus?.();
  }

  function retryChip(id: string): void {
    const chip = chips.find((item) => item.id === id);
    if (chip === undefined || chip.retry !== true) return;
    delete chip.error;
    chip.ready = false;
    chip.retry = false;
    rememberBeforePaint();
    scheduleUploads([id]);
  }

  async function addIncomingFiles(list: readonly File[]): Promise<void> {
    const questionId = view?.question?.id;
    const kinds = questionId === undefined ? null : kindsFor(questionId);
    if (kinds === null || questionId === undefined) return;
    rememberBeforePaint();
    const messages: string[] = [];
    let added = 0;
    const toUpload: string[] = [];
    for (const file of list) {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      if ((ext === "url" || ext === "webloc") && kinds.includes("links")) {
        if (file.size > 65_536) {
          messages.push(shortcutMissError());
          chips.push(problemChip(file.name, shortcutMissError()));
          continue;
        }
        let text = "";
        try {
          text = await file.text();
        } catch {
          text = "";
        }
        const target = shortcutTarget(file.name, text);
        if (target === null || target === "") {
          messages.push(shortcutMissError());
          chips.push(problemChip(file.name, shortcutMissError()));
          continue;
        }
        const result = collectLinks(linkUrls(), [target]);
        for (const url of result.added) chips.push(linkChip(url));
        if (result.added.length > 0) messages.push(addedLinksMessage(result.added.map((url) => linkLabel(url))));
        if (result.errors[0] !== undefined) messages.push(result.errors[0]);
        continue;
      }
      if (readyFileCount() >= MAX_ATTACH_FILES) {
        messages.push(fileCapError());
        chips.push(problemChip(file.name, fileCapError()));
        continue;
      }
      const meta = validateFileMeta({ name: file.name, type: file.type, size: file.size }, kinds);
      if (!meta.ok) {
        messages.push(meta.error);
        chips.push(problemChip(file.name, meta.error));
        continue;
      }
      const chip = fileChip(file, meta.name);
      chips.push(chip);
      filesById.set(chip.id, file);
      toUpload.push(chip.id);
      added += 1;
    }
    if (toUpload.length > 0) {
      scheduleUploads(toUpload);
      return;
    }
    if (added > 0) messages.unshift(addedFilesMessage(added));
    if (messages.length > 0) attachLive = messages.join(" ");
    showAttach();
  }

  function readyFileCount(): number {
    return chips.filter((chip) => chip.kind === "file" && chip.error === undefined).length;
  }

  function problemChip(name: string, error: string): HeldChip {
    const label = name.split(/[/\\]/).pop() || "That file";
    chipSeq += 1;
    return {
      id: `a${chipSeq}`,
      kind: "file",
      label,
      detail: "",
      removeName: `Remove ${label}`,
      error,
      ready: false,
      retry: false,
    };
  }

  function fileChip(file: File, stored: string): HeldChip {
    const label = file.name.split(/[/\\]/).pop() || stored;
    chipSeq += 1;
    const previewUrl = objectUrl(file);
    return {
      id: `a${chipSeq}`,
      kind: "file",
      label,
      detail: formatBytes(file.size),
      removeName: `Remove ${label}`,
      ...(previewUrl === undefined ? {} : { previewUrl }),
      ready: false,
      retry: false,
      originalName: label,
      size: file.size,
      type: file.type,
    };
  }

  function scheduleUploads(ids: readonly string[]): void {
    const questionId = view?.question?.id ?? "";
    const pending: string[] = [];
    for (const id of ids) {
      if (id !== undefined) pending.push(id);
    }
    if (pending.length === 0 || questionId === "") return;
    // Send every file now. A queue would leave the next request unsent until
    // earlier saves return, so a later failure could name the wrong file.
    const epoch = uploadEpoch;
    uploadsInFlight += pending.length;
    uploadingLabel = uploadingMessage(1, pending.length);
    attachLive = uploadingLabel;
    showAttach();
    for (const id of pending) void finishUpload(id, questionId, epoch);
  }

  async function finishUpload(id: string, questionId: string, epoch: number): Promise<void> {
    let started = false;
    try {
      if (epoch !== uploadEpoch || view?.question?.id !== questionId) return;
      started = true;
      await uploadChip(id, questionId);
    } finally {
      if (!started || epoch !== uploadEpoch) return;
      uploadsInFlight = Math.max(0, uploadsInFlight - 1);
      if (view?.question?.id !== questionId) return;
      if (uploadsInFlight > 0) {
        showAttach();
        return;
      }
      uploadingLabel = null;
      const problems = chips.flatMap((chip) => (chip.error === undefined ? [] : [chip.error]));
      if (problems.length > 0) attachLive = problems.join(" ");
      else {
        const readyFiles = chips.filter((chip) => chip.kind === "file" && chip.ready).length;
        if (readyFiles > 0) attachLive = addedFilesMessage(readyFiles);
      }
      showAttach();
    }
  }

  async function uploadChip(id: string, questionId: string): Promise<void> {
    const chip = chips.find((item) => item.id === id);
    const file = filesById.get(id);
    if (chip === undefined || file === undefined || token === null) return;
    if (view?.question?.id !== questionId) return;
    const body = new FormData();
    body.append("file", file, file.name);
    let response: Response;
    try {
      response = await env.fetch(`/api/attach/${encodeURIComponent(questionId)}`, {
        method: "POST",
        cache: "no-store",
        headers: { "x-hh-csrf": token, "x-hh-project": readProjectSession(env.document) },
        body,
      });
    } catch {
      markUploadFailed(chip, `${chip.label} did not save. Try again.`);
      return;
    }
    if (view?.question?.id !== questionId) return;
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      markUploadFailed(chip, `${chip.label} did not save. Try again.`);
      return;
    }
    const row = firstAttachRow(payload);
    if (row === null || row.ok !== true) {
      const error =
        row !== null && row.ok === false && row.error !== ""
          ? row.error
          : `${chip.label} did not save. Try again.`;
      chip.error = error;
      chip.ready = false;
      chip.retry = row !== null && row.ok === false ? false : true;
      return;
    }
    if (!row.path.startsWith(`.hitchhiker/uploads/${questionId}/`) || row.path.includes("..")) {
      markUploadFailed(chip, `${chip.label} did not save. Try again.`);
      return;
    }
    chip.ready = true;
    delete chip.error;
    chip.retry = false;
    chip.path = row.path;
    chip.originalName = row.originalName === "" ? chip.label : row.originalName;
    chip.size = row.size;
    chip.type = row.type;
    chip.label = chip.originalName;
    chip.removeName = `Remove ${chip.label}`;
  }

  function markUploadFailed(chip: HeldChip, error: string): void {
    chip.error = error;
    chip.ready = false;
    chip.retry = true;
  }

  async function receiveDrop(event: DeskEvent): Promise<void> {
    const questionId = view?.question?.id;
    const kinds = questionId === undefined ? null : kindsFor(questionId);
    if (kinds === null) return;
    const transfer = event.dataTransfer;
    const files = filesFrom(transfer?.files);
    if (files.length > 0) await addIncomingFiles(files);
    if (!kinds.includes("links") || transfer?.getData === undefined) return;
    const parts = droppedLinkParts(transfer);
    if (parts.length > 0) addLinkParts(parts);
  }

  function setDrag(on: boolean): void {
    const zone = region()?.querySelector("[data-attach-zone]");
    if (zone === null || zone === undefined) return;
    const parts = (zone.getAttribute("class") ?? "").split(/\s+/).filter((part) => part !== "" && part !== "is-drag");
    if (on) parts.push("is-drag");
    zone.setAttribute("class", parts.join(" "));
  }

  function attachZone(start: DeskElement | null): DeskElement | null {
    return markedHost(start, "data-attach-zone");
  }

  function stopBriefProgress(): void {
    if (briefTimer !== null) clearInterval(briefTimer);
    briefTimer = null;
  }

  function startBriefProgress(): void {
    stopBriefProgress();
    briefStarted = Date.now();
    const tick = (): void => {
      const elapsed = Math.max(0, Math.floor((Date.now() - briefStarted) / 1000));
      const line = briefProgressLine(BRIEF_PROGRESS_STAGE, elapsed);
      if (line !== null) writeReading(line);
    };
    tick();
    briefTimer = setInterval(tick, 1000);
    const timer = briefTimer as { unref?: () => void };
    if (typeof timer.unref === "function") timer.unref();
  }

  function applyBriefProgress(raw: string): void {
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isRecord(payload) || typeof payload.stage !== "string") return;
    const elapsed = Math.max(0, Math.floor((Date.now() - briefStarted) / 1000));
    const line = briefProgressLine(payload.stage, elapsed);
    if (line === null) return;
    if (briefTimer === null) startBriefProgress();
    writeReading(line);
  }

  async function watchBrief(): Promise<void> {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (view?.briefStatus === "pending" || view?.briefStatus === "approved") {
        stopBriefProgress();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
      let response: Response;
      try {
        response = await env.fetch("/api/session", { cache: "no-store" });
      } catch {
        continue;
      }
      if (!response.ok) continue;
      let payload: unknown;
      try {
        payload = (await response.json()) as unknown;
      } catch {
        continue;
      }
      const session = parseSession(payload);
      if (session === null || view === null) continue;
      if (signature(session) === signature(view)) {
        absorbLiveStatus(session);
        continue;
      }
      assignSession(session);
      paint();
      if (session.briefStatus === "pending" || session.briefStatus === "approved") {
        stopBriefProgress();
        return;
      }
    }
  }

  async function postBrief(): Promise<void> {
    if (token === null || briefPosted) return;
    briefPosted = true;
    if (view !== null && view.done && (view.briefStatus === "idle" || view.briefStatus === null)) {
      view = { ...view, briefStatus: "drafting" };
    }
    paint();
    startBriefProgress();
    try {
      const response = await env.fetch("/api/brief/draft", {
        method: "POST",
        cache: "no-store",
        headers: { "content-type": "application/json", "x-hh-csrf": token, "x-hh-project": readProjectSession(env.document) },
        body: "{}",
      });
      if (!response.ok) {
        briefPosted = false;
        if (view !== null) view = { ...view, briefStatus: "idle" };
        stopBriefProgress();
        paint();
        return;
      }
      void watchBrief();
    } catch {
      briefPosted = false;
      if (view !== null) view = { ...view, briefStatus: "idle" };
      stopBriefProgress();
      paint();
    }
  }

  function maybeDraftBrief(): void {
    if (env.document.querySelector("[data-built-site]") !== null) {
      stopBriefProgress();
      return;
    }
    if (view?.briefStatus === "pending" || view?.briefStatus === "approved") {
      stopBriefProgress();
      return;
    }
    const auto = region()?.querySelector("[data-brief-auto='once']");
    if (auto === null || auto === undefined || token === null || briefPosted || briefAutoDone) return;
    briefAutoDone = true;
    void postBrief();
  }

  function paint(): void {
    if (view !== null) view = withLogoChoice(view);
    // A fill focuses the box, then inserts the words. Keep that focus across this paint.
    // A pushback parks those words until the person focuses the box. Do not take that focus.
    const returnToDraft = draftFocused() && offerOnFocus === null;
    if (dropLiveDraft) {
      dropLiveDraft = false;
      // Only the card still on screen. A new question renders its own empty box.
      const shown = region()?.querySelector("[data-question-id]")?.getAttribute("data-question-id") ?? "";
      const current = view?.question?.id ?? "";
      if (draft.trim() === "" && shown !== "" && shown === current) blankDraftField();
    }
    syncAttachQuestion();
    adoptSavedFiles();
    const question = region();
    if (question !== null && view !== null) {
      if (view.choices !== null && (view.question === null || view.choices.forId !== view.question.id)) {
        view = { ...view, choices: null };
      }
      const builtSite = env.document.querySelector("[data-built-site]") !== null;
      const state: CardState = {
        question: view.question,
        draft,
        pushback: view.pushback,
        error: billingCardError(view, error),
        done: view.done,
        pending,
        listening,
        notice,
        counts: view.counts,
        assumption: view.assumption,
        required: view.required,
        skipConfirm: skipConfirm && view.required,
        enterHint: true,
        choices:
          view.choices !== null && view.question !== null && view.choices.forId === view.question.id
            ? view.choices
            : null,
        ...(voiceDisclosed ? { voiceNote: true } : {}),
        ...attachSpread(),
        keepDraft: true,
        ...(pending && progressLine !== null ? { reading: progressLine } : {}),
        ...longWaitSpread(),
        ...(draftNote !== null && draftNote !== "" ? { draftNote, draftFade } : {}),
        ...(view.lead !== "" ? { lead: view.lead } : {}),
        ...(view.help !== "" ? { help: view.help } : {}),
        ...(!builtSite &&
        (view.flowHtml === undefined || view.flowHtml === "") &&
        (view.briefStatus === "idle" ||
          view.briefStatus === "drafting" ||
          view.briefStatus === "pending" ||
          view.briefStatus === "approved" ||
          view.briefStatus === "revising")
          ? { brief: { status: view.briefStatus } }
          : {}),
        ...(view.fontSamples !== undefined ? { fontSamples: view.fontSamples } : {}),
        ...(view.summary !== undefined && view.summary !== "" ? { summary: view.summary } : {}),
        ...(view.summaryLines !== undefined && view.summaryLines.length > 0 ? { summaryLines: view.summaryLines } : {}),
        ...(!builtSite && view.flowHtml !== undefined && view.flowHtml !== ""
          ? {}
          : !builtSite && view.interviewNext !== undefined && view.interviewNext !== ""
            ? { nextAction: view.interviewNext }
            : {}),
        ...(view.reviewNote !== undefined && view.reviewNote !== "" ? { reviewNote: view.reviewNote } : {}),
      };
      const engine = activeEngine();
      const card = reshapeDeskCard(
        replaceEmptyCard(renderCard(state), view.question?.id ?? null),
        speechReady() && engine === "web-speech",
        voiceChromeFor(engine),
      );
      const slot = view.logoFile;
      const fromSlot =
        slot !== null && slot.safeName !== "" ? `Saved as ${slot.originalName}.` : undefined;
      const saved =
        logoSaved !== null && view.question?.id === logoSaved.id ? logoSaved.text : fromSlot;
      const logo = slot === null || logoBlob === null ? slot : { ...slot, previewUrl: logoBlob };
      const flow = view.flowHtml === undefined || view.flowHtml === ""
        ? ""
        : view.flowHtml.replaceAll("{{csrf}}", token ?? "").replaceAll("{{from}}", "/");
      const painted = withInterviewExtras(card, view.question, saved, logo);
      const folded =
        flow !== "" && painted.includes('data-done="true"') && !painted.includes("data-summary-fold")
          ? `<details class="hh-summary-fold" data-summary-fold>\n    <summary>Project summary</summary>\n    ${painted}\n  </details>`
          : painted;
      const html = `${folded}${flow}`;
      const parkedNotes = parkFlowNotes(question);
      if (!keepFlowUpload(question, html) && !refillSameCard(question, html)) question.innerHTML = html;
      restoreFlowNotes(question, parkedNotes);
    } else if (question !== null && error !== null) {
      question.innerHTML = publicCardError(error);
    }
    const map = env.document.querySelector('[data-region="map"]');
    if (map !== null && view !== null) replaceMap(map, view.mapHtml);
    const transcript = env.document.querySelector('[data-region="transcript"]');
    const parkedEdits = parkEditFields();
    if (transcript !== null && view !== null) transcript.innerHTML = view.transcriptHtml;
    const status = env.document.querySelector('[data-region="status"]');
    if (status !== null && (view !== null || connection !== null)) {
      const base = view?.statusHtml ?? "";
      status.innerHTML =
        connection === null
          ? base
          : `<span>${escapeHtml(connection)}</span><a class="hh-btn hh-btn--ghost" href="/" data-tip="Loads the desk again.">Reload</a>${base}`;
    }
    const progress = env.document.querySelector("[data-progress]");
    if (progress !== null && view?.counts != null) {
      progress.textContent = view.done
        ? `Interview done (${view.counts.total} of ${view.counts.total})`
        : `Question ${view.counts.index} of ${view.counts.total}`;
    }
    if (view !== null) applyMast(env.document, view.mastCompact, view.mastLine);
    if (view !== null && view.answersHtml !== undefined && view.answersHtml !== "") {
      const answers = env.document.querySelector("[data-answers-root]");
      if (answers !== null) answers.outerHTML = view.answersHtml;
    }
    if (view !== null && view.stepsHtml !== undefined && view.stepsHtml !== "") {
      const steps = env.document.querySelector("[data-step-bar]");
      if (steps !== null) steps.outerHTML = view.stepsHtml;
    }
    if (view !== null && view.partHtml !== undefined) {
      const part = env.document.querySelector("[data-part-slot]");
      if (part !== null) part.innerHTML = view.partHtml;
    }
    paintSaveStatus(view?.saveStatus ?? null);
    settleFontSamples();
    applyEdits();
    restoreEditFields(parkedEdits);
    ensureMotion(env.document, view?.question?.id);
    syncGuideLive();
    alignDraftField();
    if (returnToDraft) focusField();
    ensureWriter();
    maybeDraftBrief();
    syncAnswerWait();
    if (view !== null) paintLiveStatus(env.document, view);
    const narrow = env.document.defaultView ?? null;
    if (narrow !== null && typeof narrow.innerWidth === "number" && narrow.innerWidth <= 720) {
      const heading = env.document.querySelector("#hh-card-ask");
      if (heading !== null) revealHeading(heading, narrow);
    }
  }

  function absorbLiveStatus(session: SessionView): void {
    if (view === null) return;
    view = {
      ...view,
      routerLine: session.routerLine !== "" ? session.routerLine : view.routerLine,
      ...(session.counts === null ? {} : { counts: session.counts }),
    };
    paintLiveStatus(env.document, view);
  }

  function formatSavedAt(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    const now = new Date();
    const hm = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
    const same =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
    if (same) return `Today ${hm}`;
    const day = new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(date);
    return `${day} ${hm}`;
  }

  function paintSaveStatus(status: SessionView["saveStatus"]): void {
    if (status === null || status === undefined) return;
    const node = env.document.querySelector("[data-save-status]");
    if (node === null) return;
    node.setAttribute("aria-live", "polite");
    if (status.ok === true && status.savedAt !== null && status.savedAt !== "") {
      const place = status.place === "" ? "" : ` · ${escapeHtml(status.place)}`;
      node.innerHTML = `Saved · <time datetime="${escapeHtml(status.savedAt)}" data-local-time>${escapeHtml(formatSavedAt(status.savedAt))}</time>${place}`;
      return;
    }
    if (status.ok !== true && status.error !== null && status.error !== "") {
      node.textContent = `Not saved · ${status.error}`;
    }
  }

  function settleFontSamples(): void {
    const root = region();
    if (root === null) return;
    const host = root as DeskElement & { querySelectorAll?: (selector: string) => ArrayLike<DeskElement> };
    const list = host.querySelectorAll?.("[data-font-sample]");
    if (list === undefined) return;
    for (let index = 0; index < list.length; index += 1) {
      const button = list[index];
      if (button === undefined) continue;
      const display = button.getAttribute("data-display") ?? "";
      // fonts.check is true for a missing family, because the fallback can draw the line.
      // A system stand-in must not hide the outline or skip the approximate-preview label.
      const loaded = displayFaceReady(display);
      if (loaded) {
        button.setAttribute("data-font-live", "true");
        button.removeAttribute("data-font-fallback");
        continue;
      }
      button.removeAttribute("data-font-live");
      if (button.getAttribute("data-specimen") === "outline") {
        button.removeAttribute("data-font-fallback");
        continue;
      }
      button.setAttribute("data-font-fallback", "approx");
    }
  }

  function displayFaceReady(display: string): boolean {
    if (display === "") return false;
    const create = env.document.createElement;
    if (create === undefined) return false;
    try {
      const canvas = create.call(env.document, "canvas") as DeskElement & {
        getContext?: (kind: string) => {
          font: string;
          measureText: (text: string) => { width: number };
        } | null;
      };
      const ctx = canvas.getContext?.("2d") ?? null;
      if (ctx === null) return false;
      const sample = "Find your calm";
      const family = display.replace(/["\\]/g, "");
      ctx.font = `700 72px "${family}", monospace`;
      const faced = ctx.measureText(sample).width;
      ctx.font = "700 72px monospace";
      const mono = ctx.measureText(sample).width;
      ctx.font = "700 72px sans-serif";
      const sans = ctx.measureText(sample).width;
      if (!Number.isFinite(faced) || faced <= 0) return false;
      return Math.abs(faced - mono) > 0.5 && Math.abs(faced - sans) > 0.5;
    } catch {
      return false;
    }
  }

  function speechReady(): boolean {
    return env.SpeechRecognition != null;
  }

  function deskFlags(): VoiceDeskFlags {
    return {
      xaiSetting: flag("data-xai-setting"),
      rateAccepted: flag("data-rate-accepted"),
      localWhisper: flag("data-local-whisper"),
    };
  }

  function flag(name: string): boolean {
    const node = region();
    if (node === null) return false;
    return node.getAttribute(name) === "true";
  }

  function activeEngine(): VoiceEngineId {
    return engineForDesk(deskFlags(), speechReady());
  }

  function markTalkSupport(): void {
    if (speechReady()) return;
    const button = region()?.querySelector('[data-voice="hold"]');
    if (button === null || button === undefined) return;
    button.setAttribute("disabled", "");
    if ("textContent" in button) button.textContent = TALK_NEEDS_CHROMIUM;
  }

  function syncGuideLive(): void {
    const node = env.document.querySelector("[data-guide-live]");
    if (node === null || !("textContent" in node)) return;
    const next = guideTurnText(view?.question?.ask ?? null, view?.done === true);
    if ((node.textContent ?? "") === next) return;
    node.textContent = next;
  }

  function stopAnswerProgress(): void {
    clearAnswerTimer();
    progressStage = null;
    progressLine = null;
    clearAnswerWait();
    retryQueued = false;
  }

  function elapsedAnswerSeconds(): number {
    return Math.max(0, Math.floor((Date.now() - progressStarted) / 1000));
  }

  function answerElapsedNow(): number {
    if (pending || progressTimer !== null) return elapsedAnswerSeconds();
    return answerElapsedHeld;
  }

  function answerReportNow(): AnswerCheckReport {
    const jobStatus =
      answerCallFailed || answerWaitHeld ? "failed" : pending || progressTimer !== null ? "running" : "unknown";
    return answerCheckReport({
      elapsedSeconds: answerElapsedNow(),
      jobStatus,
      serverError: answerServerError,
      serverTimeoutSeconds: SERVER_GUIDE_TIMEOUT_S,
    });
  }

  function longWaitSpread(): { longWaitHtml: string } | Record<string, never> {
    const html = answerWaitMarkup();
    return html === "" ? {} : { longWaitHtml: html };
  }

  function answerWaitMarkup(): string {
    const current = view?.question?.id ?? null;
    if (answerWaitQuestionId !== null && current !== answerWaitQuestionId) {
      if (!pending) clearAnswerWait();
      return "";
    }
    if (!pending && !answerWaitHeld) return "";
    return answerWaitHtml(answerElapsedNow(), answerReportNow(), { inProgress: pending });
  }

  function markAnswerFailure(message: string): void {
    answerCallFailed = true;
    answerServerError = message;
    answerElapsedHeld = elapsedAnswerSeconds();
    answerWaitHeld = true;
  }

  function clearAnswerWait(): void {
    answerElapsedHeld = 0;
    answerCallFailed = false;
    answerServerError = null;
    answerWaitHeld = false;
    answerWaitQuestionId = null;
  }

  function clearAnswerTimer(): void {
    if (progressTimer !== null) {
      clearInterval(progressTimer);
      progressTimer = null;
    }
  }

  /**
   * The check on screen has ended.
   * True means Try again asked for one more send of the same answer.
   * That send goes through the answer route, so model and effort stay the server's.
   */
  function releaseAnswerCheck(advance: boolean): boolean {
    if (advance) clearAnswerWait();
    else if (error !== null) markAnswerFailure(error);
    pending = false;
    if (writer !== null) continueDraftSave();
    clearAnswerTimer();
    progressStage = null;
    progressLine = null;
    const again = retryQueued && !advance;
    retryQueued = false;
    if (!again) paint();
    return again;
  }

  async function retryLongWait(): Promise<void> {
    if (!answerLongWaitRetry(answerElapsedNow(), answerReportNow())) return;
    if (pending) {
      // The server is still in this check. Re-send when it reports failure.
      // A second Guide call does not start beside a live one.
      retryQueued = true;
      return;
    }
    await submit("answer");
  }

  function syncAnswerWait(): void {
    const root = region();
    if (root === null) return;
    const reading = root.querySelector("[data-guide-reading]");
    if (reading === null || typeof reading.insertAdjacentHTML !== "function") return;
    const desired = answerWaitMarkup();
    const note = root.querySelector('[data-long-wait="1"]');
    const retry = root.querySelector("[data-long-wait-retry]");
    const have = `${note !== null ? "n" : ""}${retry !== null ? "r" : ""}`;
    const wantNote = desired.includes('data-long-wait="1"');
    const wantRetry = desired.includes("data-long-wait-retry");
    const want = `${wantNote ? "n" : ""}${wantRetry ? "r" : ""}`;
    const noteText = pending ? answerLongWaitNote(answerElapsedNow()) : null;
    const sameNote = note === null || noteText === null || note.textContent === noteText;
    if (have === want && sameNote) return;
    note?.remove?.();
    const wrap = retry?.parentElement ?? null;
    if (wrap !== null && wrap.getAttribute("class")?.includes("hh-qcard__retry") === true) wrap.remove?.();
    else retry?.remove?.();
    if (desired === "") return;
    reading.insertAdjacentHTML("afterend", desired);
  }

  function writeReading(line: string): void {
    const node = region()?.querySelector("[data-guide-reading]");
    if (node === null || node === undefined || !("textContent" in node)) return;
    node.textContent = line;
  }

  function startAnswerProgress(): void {
    stopAnswerProgress();
    progressStarted = Date.now();
    progressStage = "Checking your answer";
    answerWaitQuestionId = view?.question?.id ?? null;
    progressLine = answerProgressLine(progressStage, 0);
    paint();
    progressTimer = setInterval(() => {
      if (!pending || progressStage === null) return;
      const line = answerProgressLine(progressStage, elapsedAnswerSeconds());
      if (line === null) return;
      progressLine = line;
      writeReading(line);
      syncAnswerWait();
    }, 1000);
    const timer = progressTimer as { unref?: () => void };
    if (typeof timer.unref === "function") timer.unref();
  }

  function applyAnswerProgress(raw: string): void {
    if (!pending) return;
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isRecord(payload) || typeof payload.stage !== "string") return;
    const line = answerProgressLine(payload.stage, elapsedAnswerSeconds());
    if (line === null) return;
    progressStage = payload.stage;
    progressLine = line;
    writeReading(line);
    syncAnswerWait();
  }

  function focusNewQuestion(): void {
    // The next card can already be on screen. Do not take the box a fill is using.
    if (draftFocused()) return;
    const heading = region()?.querySelector("#hh-card-ask");
    if (heading === null || heading === undefined) return;
    if (heading.getAttribute("tabindex") !== "-1") heading.setAttribute("tabindex", "-1");
    if (typeof heading.focus === "function") heading.focus({ preventScroll: true });
  }

  function draftFocused(): boolean {
    const active = env.document.activeElement;
    if (active === null || active === undefined || typeof active.getAttribute !== "function") return false;
    return active.getAttribute("id") === "hh-card-draft";
  }

  /**
   * Bring the question into view without pinning it to the top of the page.
   * A browser document focuses the answer box, or the heading when that box
   * would open a keyboard. Harnesses omit defaultView, so they keep focus.
   * The tour is not a focus target.
   * While the splash still covers the viewport, keep the landing in place.
   * Once the cue has focused the desk heading, that landing stays put.
   * A late session response must not scroll the card over it.
   */
  function splashCovers(): boolean {
    return env.document.querySelector("[data-splash-cover]") !== null;
  }

  function appHeadingFocused(): boolean {
    const active = env.document.activeElement;
    if (active === null || active === undefined || typeof active.getAttribute !== "function") return false;
    return active.getAttribute("id") === "desk-heading";
  }

  function placeQuestion(): void {
    if (splashCovers()) return;
    // A session that arrives after the cue, including one that missed
    // hh-splash-dismissed because the desk mounted late, must not scroll
    // the card over the heading the cue just focused.
    if (splashDismissed || appHeadingFocused()) {
      splashDismissed = true;
      return;
    }
    const question = region();
    if (question === null) return;
    const heading = question.querySelector("#hh-card-ask");
    if (heading === null) return;
    const view = env.document.defaultView ?? null;
    revealHeading(heading, view);
    if (view === null || typeof view.innerWidth !== "number" || typeof view.innerHeight !== "number") return;
    const draft = question.querySelector("#hh-card-draft");
    const useDraft = questionFocusTarget(view.innerWidth, view.innerHeight) === "draft" && draft !== null;
    const target = useDraft && draft !== null ? draft : heading;
    if (!useDraft && heading.getAttribute("tabindex") !== "-1") heading.setAttribute("tabindex", "-1");
    const navigation = view.performance?.getEntriesByType?.("navigation")?.[0] as { type?: string } | undefined;
    if (navigation?.type === "reload" && typeof target.focus === "function") target.focus({ preventScroll: true });
    revealHeading(heading, view);
  }

  function revealHeading(heading: DeskElement, view: DeskWindow | null): void {
    // The tour owns the viewport while it is open. Scrolling the question hides it.
    if (env.document.querySelector("[data-tour]") !== null) return;
    const box = typeof heading.getBoundingClientRect === "function" ? heading.getBoundingClientRect() : null;
    const height = view?.innerHeight;
    const alreadyVisible =
      box !== null &&
      typeof box.top === "number" &&
      typeof box.bottom === "number" &&
      typeof height === "number" &&
      box.top >= 0 &&
      box.bottom <= height;
    // scrollIntoView moves the next Tab start even when the heading is already on screen.
    if (!alreadyVisible && typeof heading.scrollIntoView === "function") {
      heading.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if (view === null || typeof heading.getBoundingClientRect !== "function") return;
    const top = heading.getBoundingClientRect().top;
    if (top < 0 && typeof view.scrollBy === "function") view.scrollBy(0, Math.floor(top));
    if (typeof view.innerWidth !== "number" || view.innerWidth > 720) return;
    const composer = env.document.querySelector("[data-chat-composer]");
    if (composer === null || typeof composer.getBoundingClientRect !== "function") return;
    const limit = composer.getBoundingClientRect().top - 12;
    let card: DeskElement | null = heading;
    while (card !== null && card.getAttribute("data-question-id") === null) card = card.parentElement;
    const why = card === null ? null : card.querySelector(".hh-qcard__why");
    const whyBox = why !== null && typeof why.getBoundingClientRect === "function" ? why.getBoundingClientRect() : null;
    const headingBox = heading.getBoundingClientRect();
    const blockBottom =
      whyBox !== null && typeof whyBox.bottom === "number" && whyBox.bottom > headingBox.top
        ? whyBox.bottom
        : headingBox.bottom;
    const floor = typeof blockBottom === "number" ? blockBottom : headingBox.bottom;
    if (typeof floor === "number" && floor > limit && typeof view.scrollBy === "function") {
      view.scrollBy(0, Math.ceil(floor - limit));
    }
  }

  function revealEdit(form: DeskElement): void {
    let node: DeskElement | null = form;
    while (node !== null) {
      if (node.tagName === "DETAILS") node.open = true;
      if (node.getAttribute("data-region") === "transcript") node.setAttribute("data-editing", "true");
      node = node.parentElement;
    }
    const field = form.querySelector("textarea");
    field?.focus?.({ preventScroll: true });
    form.scrollIntoView?.({ block: "nearest" });
  }

  function toggleEdit(id: string): void {
    if (!isQuestionId(id)) return;
    if (editing.has(id)) editing.delete(id);
    else editing.add(id);
    const form = editNode(id, "data-edit-form");
    if (form === null) return;
    if (editing.has(id)) {
      form.removeAttribute("hidden");
      revealEdit(form);
    } else {
      form.setAttribute("hidden", "");
    }
  }

  function applyEdits(): void {
    for (const id of editing) {
      const form = editNode(id, "data-edit-form");
      if (form === null) continue;
      const opening = form.getAttribute("hidden") !== null;
      form.removeAttribute("hidden");
      if (opening) revealEdit(form);
      else markTranscriptEditing(form);
    }
  }

  function parkEditFields(): Map<string, string> {
    const parked = new Map<string, string>();
    for (const id of editing) {
      const field = editNode(id, "data-edit-field");
      if (field !== null && typeof field.value === "string") parked.set(id, field.value);
    }
    return parked;
  }

  function restoreEditFields(parked: Map<string, string>): void {
    for (const [id, value] of parked) {
      const field = editNode(id, "data-edit-field");
      if (field !== null && typeof field.value === "string") field.value = value;
    }
  }

  function markTranscriptEditing(form: DeskElement): void {
    let node: DeskElement | null = form;
    while (node !== null) {
      if (node.tagName === "DETAILS") node.open = true;
      if (node.getAttribute("data-region") === "transcript") node.setAttribute("data-editing", "true");
      node = node.parentElement;
    }
  }

  async function saveEdit(id: string): Promise<void> {
    if (pending || token === null || view === null || !isQuestionId(id)) return;
    const field = editNode(id, "data-edit-field");
    const text = field !== null && typeof field.value === "string" ? field.value : "";
    if (text.trim() === "") {
      error = EMPTY_ANSWER;
      paint();
      return;
    }
    pending = true;
    pauseDraftSave();
    error = null;
    notice = null;
    try {
      let result = await postTurn("answer", token, { questionId: id, text }, env.fetch);
      if (!result.ok && result.ownerReplaceRevision !== undefined) {
        if (!editing.has(id) || editNode(id, "data-edit-field")?.value !== text) return;
        const replace = deskWindow?.confirm?.(
          "Saving this answer will replace your direct edit in the Site Brief. Replace that edit? Cancel keeps your draft here.",
        );
        if (replace !== true) return;
        result = await postTurn("answer", token, {
          questionId: id, text, confirmOwnerReplace: true, baseRevision: result.ownerReplaceRevision,
        }, env.fetch);
      }
      if (!result.ok) {
        error = result.error;
        return;
      }
      assignSession(result.session);
      editing.delete(id);
      error = null;
    } catch {
      error = DRAFT_KEPT;
    } finally {
      pending = false;
      if (writer !== null) continueDraftSave();
      paint();
    }
  }

  function editNode(id: string, attribute: "data-edit-form" | "data-edit-field"): DeskElement | null {
    const transcript = env.document.querySelector('[data-region="transcript"]');
    if (transcript === null) return null;
    return transcript.querySelector(`[${attribute}="${id}"]`);
  }
}

function applyMast(document: DeskDocument, compact: boolean, line: string): void {
  const full = document.querySelector("[data-mast-full]");
  const text = document.querySelector("[data-mast-line]");
  if (full === null || text === null) return;
  if ("textContent" in text) text.textContent = line;
  const header = document.querySelector(".hh-mast");
  if (compact) {
    full.setAttribute("hidden", "");
    text.removeAttribute("hidden");
    header?.setAttribute("data-mast", "line");
  } else {
    full.removeAttribute("hidden");
    text.setAttribute("hidden", "");
    header?.removeAttribute("data-mast");
  }
}

function isDraftTarget(start: DeskElement | null): boolean {
  return start !== null && start.getAttribute("id") === "hh-card-draft";
}

function filesFrom(list: ArrayLike<File> | undefined): File[] {
  if (list === undefined) return [];
  const out: File[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const file = list[index];
    if (file !== undefined) out.push(file);
  }
  return out;
}

function pastedImages(event: DeskEvent): File[] {
  const data = event.clipboardData;
  const out: File[] = [];
  const take = (file: File | null | undefined, mime: string): void => {
    if (file === null || file === undefined) return;
    const type = file.type !== "" ? file.type : mime;
    if (!type.startsWith("image/")) return;
    try {
      out.push(new File([file], pastedImageName(type, Date.now() + out.length), { type }));
    } catch {
      // Leave the clipboard alone when this runtime cannot rename a file.
    }
  };
  if (data?.files !== undefined) {
    for (let index = 0; index < data.files.length; index += 1) take(data.files[index], "");
  }
  if (out.length === 0 && data?.items !== undefined) {
    for (let index = 0; index < data.items.length; index += 1) {
      const item = data.items[index];
      if (item === undefined || !item.type.startsWith("image/")) continue;
      take(item.getAsFile?.() ?? null, item.type);
    }
  }
  return out;
}

function pasteText(event: DeskEvent): string | null {
  const data = event.clipboardData;
  if (data?.getData === undefined) return null;
  try {
    return data.getData("text/plain");
  } catch {
    return null;
  }
}

function objectUrl(file: File): string | undefined {
  if (!file.type.startsWith("image/")) return undefined;
  const create = globalThis.URL?.createObjectURL;
  if (typeof create !== "function") return undefined;
  try {
    // A detached createObjectURL throws Illegal invocation and drops the thumbnail.
    return create.call(globalThis.URL, file);
  } catch {
    return undefined;
  }
}

function revokePreview(url: string | undefined): void {
  if (url === undefined) return;
  const revoke = globalThis.URL?.revokeObjectURL;
  if (typeof revoke !== "function") return;
  try {
    revoke.call(globalThis.URL, url);
  } catch {
    // Already revoked, or this runtime has no object URLs.
  }
}

function droppedLinkParts(transfer: {
  types?: ArrayLike<string>;
  getData?: (type: string) => string;
}): string[] {
  if (transfer.getData === undefined) return [];
  const types: string[] = [];
  if (transfer.types !== undefined) {
    for (let index = 0; index < transfer.types.length; index += 1) {
      const item = transfer.types[index];
      if (item !== undefined) types.push(item);
    }
  }
  const read = (type: string): string => transfer.getData?.(type) ?? "";
  if (types.length === 0 || types.includes("text/uri-list")) {
    try {
      const parts = urisFromList(read("text/uri-list"));
      if (parts.length > 0) return parts;
    } catch {
      // text/plain is the fallback when the browser refuses uri-list.
    }
  }
  try {
    const plain = read("text/plain");
    if (textIsOnlyLinks(plain)) return linkTokens(plain);
  } catch {
    return [];
  }
  return [];
}

function firstAttachRow(payload: unknown): {
  ok: boolean;
  path: string;
  originalName: string;
  size: number;
  type: string;
  error: string;
} | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
  const files = (payload as { files?: unknown }).files;
  if (!Array.isArray(files) || files[0] === undefined) return null;
  const row = files[0];
  if (typeof row !== "object" || row === null || Array.isArray(row)) return null;
  const record = row as Record<string, unknown>;
  if (record.ok === true) {
    if (typeof record.path !== "string" || record.path.includes("\\") || record.path.includes("..")) return null;
    return {
      ok: true,
      path: record.path,
      originalName: typeof record.originalName === "string" ? record.originalName : "",
      size: typeof record.size === "number" ? record.size : 0,
      type: typeof record.type === "string" ? record.type : "",
      error: "",
    };
  }
  return {
    ok: false,
    path: "",
    originalName: "",
    size: 0,
    type: "",
    error: typeof record.error === "string" ? record.error : "",
  };
}

function isTypingTarget(start: DeskElement | null): boolean {
  if (start === null) return false;
  if (start.getAttribute("id") === "hh-card-draft") return true;
  if (start.getAttribute("data-edit-field") !== null) return true;
  if (start.getAttribute("data-logo-file") !== null) return true;
  if (start.getAttribute("data-attach-url") !== null) return true;
  if (start.getAttribute("data-attach-file") !== null) return true;
  return false;
}

function isAttachControl(start: DeskElement | null): boolean {
  if (start === null) return false;
  return (
    start.getAttribute("data-attach-button") !== null ||
    start.getAttribute("data-attach-add") !== null ||
    start.getAttribute("data-attach-remove") !== null ||
    start.getAttribute("data-attach-retry") !== null ||
    start.getAttribute("data-attach-url") !== null ||
    start.getAttribute("data-attach-file") !== null ||
    start.getAttribute("data-attach-zone") !== null ||
    start.getAttribute("data-logo-button") !== null ||
    start.getAttribute("data-logo-remove") !== null ||
    start.getAttribute("data-logo-drop") !== null
  );
}

function letterChoice(key: string): "A" | "B" | "C" | "D" | null {
  if (key === "a" || key === "A") return "A";
  if (key === "b" || key === "B") return "B";
  if (key === "c" || key === "C") return "C";
  if (key === "d" || key === "D") return "D";
  return null;
}

function insideChoices(start: DeskElement | null): boolean {
  return insideAttribute(start, "data-choices");
}

function insideQuestion(start: DeskElement | null): boolean {
  let node = start;
  const seen = new Set<DeskElement>();
  while (node !== null && !seen.has(node)) {
    seen.add(node);
    if (typeof node.getAttribute !== "function") return false;
    if (node.getAttribute("data-region") === "question") return true;
    node = node.parentElement;
  }
  return false;
}

function insideAttribute(start: DeskElement | null, name: string): boolean {
  let node = start;
  const seen = new Set<DeskElement>();
  while (node !== null && !seen.has(node)) {
    seen.add(node);
    if (typeof node.getAttribute !== "function") return false;
    if (node.getAttribute(name) !== null) return true;
    node = node.parentElement;
  }
  return false;
}

/**
 * Enter confirms the highlighted choice when focus is no longer on a radio.
 * Answer, Skip, the voice button, and the tour's own buttons keep their keys.
 */
function enterPicksSlippedChoice(start: DeskElement | null): boolean {
  if (start === null || insideChoices(start)) return false;
  if (isVoiceTarget(start)) return false;
  if (isAttachControl(start)) return false;
  const action = readAction(start);
  if (action === "answer" || action === "skip") return false;
  if (tourControl(start)) return false;
  if (insideQuestion(start) || insideAttribute(start, "data-tour")) return true;
  const tag = (start.tagName ?? "").toUpperCase();
  return tag === "BODY" || tag === "HTML";
}

function tourControl(start: DeskElement | null): boolean {
  let node = start;
  const seen = new Set<DeskElement>();
  while (node !== null && !seen.has(node)) {
    seen.add(node);
    if (typeof node.getAttribute !== "function") return false;
    const tag = (node.tagName ?? "").toUpperCase();
    if (
      tag === "BUTTON" ||
      tag === "A" ||
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      tag === "SUMMARY"
    ) {
      return insideAttribute(node, "data-tour");
    }
    if (node.getAttribute("data-tour") !== null) return false;
    node = node.parentElement;
  }
  return false;
}

interface ParkedFlowNote {
  action: string;
  value: string;
  text: string;
}

/** Keep words the owner typed into a flow form when the desk repaints. */
function parkFlowNotes(region: DeskElement): ParkedFlowNote[] {
  const host = region as DeskElement & { querySelectorAll?: (selector: string) => ArrayLike<DeskElement> };
  const inputs = host.querySelectorAll?.('form input[name="note"]') ?? [];
  const parked: ParkedFlowNote[] = [];
  for (const input of Array.from(inputs)) {
    const text = typeof input.value === "string" ? input.value : "";
    if (text.trim() === "") continue;
    const form = input.parentElement?.parentElement ?? input.parentElement;
    const action = form?.querySelector('input[name="action"]')?.getAttribute("value") ?? "";
    const value = form?.querySelector('input[name="value"]')?.getAttribute("value") ?? "";
    parked.push({ action, value, text });
  }
  return parked;
}

function restoreFlowNotes(region: DeskElement, parked: readonly ParkedFlowNote[]): void {
  if (parked.length === 0) return;
  const host = region as DeskElement & { querySelectorAll?: (selector: string) => ArrayLike<DeskElement> };
  const inputs = host.querySelectorAll?.('form input[name="note"]') ?? [];
  for (const input of Array.from(inputs)) {
    const form = input.parentElement?.parentElement ?? input.parentElement;
    const action = form?.querySelector('input[name="action"]')?.getAttribute("value") ?? "";
    const value = form?.querySelector('input[name="value"]')?.getAttribute("value") ?? "";
    const match = parked.find((note) => note.action === action && note.value === value);
    if (match !== undefined && typeof input.value === "string" && input.value.trim() === "") input.value = match.text;
  }
}

/** Keep the native input attached while the file picker is open, too.
 * During that interval files is still empty and a repaint loses the choice. */
function keepFlowUpload(region: DeskElement, html: string): boolean {
  if (!html.includes('id="hh-logo"')) return false;
  const current = region.querySelector("#hh-logo");
  if (current === null) return false;
  const phase = current.getAttribute("data-phase");
  if (phase === null || !html.includes(`data-phase="${phase}"`)) return false;
  const input = current.querySelector('input[type="file"][name="logo"]');
  return input !== null && (phase === "upload" || (input.files?.length ?? 0) > 0);
}

/** Keep the article node when the question id did not change. */
function refillSameCard(region: DeskElement, html: string): boolean {
  const existing = region.querySelector("[data-question-id]");
  if (existing === null || existing.getAttribute("data-done") === "true") return false;
  const openAt = html.indexOf("<article");
  if (openAt < 0) return false;
  const openEnd = html.indexOf(">", openAt);
  const closeAt = html.lastIndexOf("</article>");
  if (openEnd < 0 || closeAt < openEnd) return false;
  const open = html.slice(openAt, openEnd);
  if (/data-done="true"/.test(open)) return false;
  const idMatch = /data-question-id="([^"]*)"/.exec(open);
  if (idMatch === null || decodeAttr(idMatch[1] ?? "") !== existing.getAttribute("data-question-id")) return false;
  // Same question: keep the textarea node. Replacing it drops a fill that already
  // holds the previous node, and Answer stays disabled on an empty box.
  const parked = existing.querySelector("#hh-card-draft");
  existing.innerHTML = html.slice(openEnd + 1, closeAt);
  keepDraftControl(existing, parked);
  const push = /data-pushback="([^"]*)"/.exec(open);
  if (push !== null) existing.setAttribute("data-pushback", decodeAttr(push[1] ?? ""));
  else existing.removeAttribute("data-pushback");
  if (/aria-busy="true"/.test(open)) existing.setAttribute("aria-busy", "true");
  else existing.removeAttribute("aria-busy");
  return true;
}

/** Put the previous answer box back so an in-flight fill still lands in the card. */
function keepDraftControl(article: DeskElement, parked: DeskElement | null): void {
  if (parked === null) return;
  const fresh = article.querySelector("#hh-card-draft");
  if (fresh === null || fresh === parked) return;
  const parkedValue = typeof parked.value === "string" ? parked.value : "";
  const freshValue = typeof fresh.value === "string" ? fresh.value : "";
  const swap = (fresh as { replaceWith?: (node: DeskElement) => void }).replaceWith;
  if (typeof swap === "function") {
    copyDraftAttrs(fresh, parked);
    if (freshValue.trim() !== "" && parkedValue !== freshValue && typeof parked.value === "string") parked.value = freshValue;
    swap.call(fresh, parked);
    return;
  }
  if (parkedValue.trim() === "" || freshValue.trim() !== "" || typeof fresh.value !== "string") return;
  fresh.value = parkedValue;
  if ("textContent" in fresh) fresh.textContent = parkedValue;
}

function copyDraftAttrs(from: DeskElement, to: DeskElement): void {
  const names = (from as { getAttributeNames?: () => string[] }).getAttributeNames;
  if (typeof names !== "function") return;
  const seen = new Set(names.call(from));
  for (const name of seen) {
    if (name === "id" || name === "value") continue;
    const value = from.getAttribute(name);
    if (value === null) to.removeAttribute(name);
    else to.setAttribute(name, value);
  }
  if (!seen.has("aria-invalid")) to.removeAttribute("aria-invalid");
  if (!seen.has("aria-describedby")) to.removeAttribute("aria-describedby");
}

function decodeAttr(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

function ensureMotion(document: DeskDocument, questionId: string | undefined): void {
  if (questionId === undefined || !questionId.startsWith("DP-6.")) return;
  if (document.querySelector('script[src="/client/motion.js"]') !== null) return;
  const create = document.createElement;
  const parent = document.body;
  if (typeof create !== "function" || parent === undefined) return;
  // A detached createElement throws Illegal invocation and skips the answer post.
  const script = create.call(document, "script");
  script.setAttribute("type", "module");
  script.setAttribute("src", "/client/motion.js");
  parent.appendChild(script);
}

function holdButton(start: DeskElement | null): DeskElement | null {
  let node = start;
  const seen = new Set<DeskElement>();
  while (node !== null && node !== undefined && !seen.has(node)) {
    seen.add(node);
    if (typeof node.getAttribute !== "function") return null;
    if (node.getAttribute("data-voice") === "hold") return node;
    node = node.parentElement;
  }
  return null;
}

function isVoiceTarget(start: DeskElement | null): boolean {
  const button = holdButton(start);
  if (button === null) return false;
  return button.getAttribute("disabled") === null;
}

function piecesFrom(event: SpeechResultEventLike): TranscriptPiece[] {
  const pieces: TranscriptPiece[] = [];
  for (let index = 0; index < event.results.length; index += 1) {
    const result = event.results[index];
    if (result === undefined || result.length === 0) continue;
    pieces.push({ transcript: result[0]?.transcript ?? "", isFinal: result.isFinal });
  }
  return pieces;
}

function finalsFrom(event: SpeechResultEventLike): string {
  return mergeTranscript(piecesFrom(event)).finals;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function startsWithBoundary(host: string, prefix: string): boolean {
  if (prefix === "") return false;
  if (!host.startsWith(prefix)) return false;
  if (host.length === prefix.length) return true;
  const next = host.charAt(prefix.length);
  return next === " " || next === "\n" || next === "\t";
}

/** Replace one whole-phrase occurrence. Null when the phrase is not in the draft. */
function replacePhrase(host: string, phrase: string, incoming: string): string | null {
  const needle = phrase.trim();
  const next = incoming.trim();
  if (needle === "" || next === "") return null;
  const match = new RegExp(`(^|\\s)${escapeRegExp(needle)}(?=\\s|$)`).exec(host);
  if (match === null) return null;
  const at = match.index + (match[1]?.length ?? 0);
  return `${host.slice(0, at)}${next}${host.slice(at + needle.length)}`;
}

/**
 * A late final edits the utterance that produced it.
 * It replaces that promoted interim in the current draft, or appends once.
 */
function placeLateFinal(current: string, contributed: string, pending: string, incoming: string): string {
  const next = incoming.trim();
  if (next === "") return current;
  const pendingText = pending.trim();
  if (pendingText !== "" && sameUtterance(pendingText, next)) {
    const replaced = replacePhrase(current, pendingText, next);
    if (replaced !== null) return replaced;
  }
  const heard = contributed.trim();
  if (heard !== "" && heard !== pendingText && sameUtterance(heard, next)) {
    const replaced = replacePhrase(current, heard, next);
    if (replaced !== null) return replaced;
  }
  if (replacePhrase(current, next, next) !== null) return current;
  return joinWords(current, next);
}

function sameUtterance(pending: string, incoming: string): boolean {
  const left = pending.trim();
  const right = incoming.trim();
  if (left === "" || right === "") return false;
  return left === right || right.startsWith(left) || left.startsWith(right);
}

/** Chrome's SpeechRecognition error codes, in words a person can act on. */
export function voiceMessage(code: string, started: boolean): string {
  if (code === "not-allowed" || code === "service-not-allowed") {
    return VOICE_BLOCKED;
  }
  if (code === "no-speech") return started ? VOICE_SILENT : VOICE_RELEASE_EMPTY;
  if (code === "audio-capture") return VOICE_NO_MIC;
  if (code === "network") return VOICE_NETWORK;
  if (code === "aborted") return VOICE_RELEASE_EMPTY;
  return VOICE_FAILED;
}

function signature(session: SessionView): string {
  return `${session.question?.id ?? ""}|${session.pushback ?? ""}|${session.done ? "1" : "0"}|${session.briefStatus ?? ""}`;
}

function readToken(document: DeskDocument): string | null {
  const meta = document.querySelector('meta[name="hh-csrf"]');
  const token = meta?.getAttribute("content") ?? "";
  return token.length === 0 ? null : token;
}

function readProjectSession(document: DeskDocument): string {
  const meta = document.querySelector('meta[name="hh-project-session"]');
  return meta?.getAttribute("content") ?? "";
}

function readAction(start: DeskElement | null): "answer" | "suggest" | "skip" | null {
  const action = readMarked(start, "data-action");
  if (action === "answer" || action === "suggest" || action === "skip") return action;
  return null;
}

function readMarked(start: DeskElement | null, name: string): string | null {
  let node = start;
  const seen = new Set<DeskElement>();
  while (node !== null && !seen.has(node)) {
    seen.add(node);
    if (typeof node.getAttribute !== "function") return null;
    const value = node.getAttribute(name);
    if (value !== null && value !== "") return value;
    node = node.parentElement;
  }
  return null;
}

/** True when the attribute is present, including a boolean attribute with an empty value. */
function hasMark(start: DeskElement | null, name: string): boolean {
  let node = start;
  const seen = new Set<DeskElement>();
  while (node !== null && !seen.has(node)) {
    seen.add(node);
    if (typeof node.getAttribute !== "function") return false;
    if (node.getAttribute(name) !== null) return true;
    node = node.parentElement;
  }
  return false;
}

function isQuestionId(value: string): boolean {
  return /^[A-Za-z0-9._-]{1,64}$/.test(value);
}

function asQuestion(value: unknown): Question | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || typeof value.ask !== "string" || typeof value.why !== "string") {
    return null;
  }
  const question: Question = {
    id: value.id,
    module: typeof value.module === "string" ? value.module : "",
    depth: stringList(value.depth).filter(isDepth),
    ask: value.ask,
    why: value.why,
    input: stringList(value.input).filter(isInput),
    skipDefault: typeof value.skipDefault === "string" ? value.skipDefault : "",
    writes: stringList(value.writes),
  };
  if (question.depth.length === 0) question.depth = ["deep"];
  if (question.input.length === 0) question.input = ["text"];
  if (typeof value.suggest === "string") question.suggest = value.suggest;
  if (typeof value.guidance === "string" && value.guidance.trim() !== "") question.guidance = value.guidance;
  const pushbackIf = stringList(value.pushbackIf);
  if (Array.isArray(value.pushbackIf)) question.pushbackIf = pushbackIf;
  const requiredFor = stringList(value.requiredFor);
  if (Array.isArray(value.requiredFor)) question.requiredFor = requiredFor;
  const followUps = asFollowUps(value.followUps);
  if (followUps !== null) question.followUps = followUps;
  const levels = asLevels(value.levels);
  if (levels !== null) question.levels = levels;
  const resources = asResources(value.resources);
  if (resources !== null) question.resources = resources;
  return question;
}

function asResources(value: unknown): NonNullable<Question["resources"]> | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const items: NonNullable<Question["resources"]> = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    if (typeof item.label !== "string" || item.label.trim() === "") return null;
    if (typeof item.note !== "string" || item.note.trim() === "") return null;
    const resource: NonNullable<Question["resources"]>[number] = {
      label: item.label,
      note: item.note,
    };
    if (Object.hasOwn(item, "url")) {
      if (typeof item.url !== "string" || !isHttpsUrl(item.url)) return null;
      resource.url = item.url;
    }
    items.push(resource);
  }
  return items;
}

function isHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && parsed.hostname !== "";
  } catch {
    return false;
  }
}

function asFollowUps(value: unknown): Array<{ id: string; ask: string }> | null {
  if (!Array.isArray(value)) return null;
  const items: Array<{ id: string; ask: string }> = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.ask !== "string") return null;
    items.push({ id: item.id, ask: item.ask });
  }
  return items;
}

function asLevels(value: unknown): { beginner: LevelName; pro: LevelName } | null {
  if (!isRecord(value) || !isLevel(value.beginner) || !isLevel(value.pro)) return null;
  return { beginner: value.beginner, pro: value.pro };
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const items: string[] = [];
  for (const item of value) {
    if (typeof item === "string") items.push(item);
  }
  return items;
}

function isDepth(value: string): value is DepthName {
  return (DEPTHS as readonly string[]).includes(value);
}

function isInput(value: string): value is InputName {
  return (INPUTS as readonly string[]).includes(value);
}

function isLevel(value: unknown): value is LevelName {
  return typeof value === "string" && (LEVELS as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseProjectKey(value: unknown): string {
  return typeof value === "string" && /^[a-f0-9]{32}$/.test(value) ? value : "";
}

function parseStoredDraft(value: unknown): { text: string; savedAt: string; step: number } | null {
  if (!isRecord(value)) return null;
  if (typeof value.text !== "string" || value.text.trim() === "") return null;
  if (typeof value.savedAt !== "string" || Number.isNaN(Date.parse(value.savedAt))) return null;
  if (typeof value.step !== "number" || !Number.isFinite(value.step)) return null;
  return { text: value.text, savedAt: value.savedAt, step: value.step };
}

function parseSavedFiles(value: unknown): SavedFileView[] {
  if (!Array.isArray(value)) return [];
  const files: SavedFileView[] = [];
  for (const item of value) {
    if (files.length >= 8 || !isRecord(item)) continue;
    if (typeof item.path !== "string" || typeof item.originalName !== "string") continue;
    if (typeof item.size !== "number" || !Number.isFinite(item.size) || item.size < 0) continue;
    if (typeof item.type !== "string") continue;
    const rel = item.path.replaceAll("\\", "/");
    if (!rel.startsWith(".hitchhiker/uploads/") || rel.includes("..")) continue;
    files.push({
      path: rel,
      originalName: item.originalName.slice(0, 120),
      size: item.size,
      type: item.type.slice(0, 120),
    });
  }
  return files;
}

/** The newer copy wins. A blank side is ignored. */
function newerDraft(
  local: DraftRecord | null,
  remote: { text: string; savedAt: string; step: number } | null,
): string | null {
  const localText = local !== null && local.text.trim() !== "" ? local : null;
  const remoteAt = remote === null ? Number.NaN : Date.parse(remote.savedAt);
  const remoteText = remote !== null && remote.text.trim() !== "" && !Number.isNaN(remoteAt) ? remote : null;
  if (localText === null) return remoteText === null ? null : remoteText.text;
  if (remoteText === null) return localText.text;
  return remoteAt > localText.savedAt ? remoteText.text : localText.text;
}

function parseChoices(value: unknown): CardChoiceSet | null {
  if (!isRecord(value)) return null;
  if (value.origin !== "model" && value.origin !== "fallback") return null;
  if (typeof value.forId !== "string" || value.forId.trim() === "") return null;
  if (!Array.isArray(value.items) || value.items.length < 1 || value.items.length > 4) return null;
  const ids = ["A", "B", "C", "D"] as const;
  const items: CardChoiceSet["items"] = [];
  for (let index = 0; index < value.items.length; index += 1) {
    const item = value.items[index];
    const id = ids[index];
    if (!isRecord(item) || id === undefined || item.id !== id) return null;
    if (typeof item.label !== "string" || item.label.trim() === "") return null;
    if (typeof item.why !== "string" || typeof item.source !== "string") return null;
    items.push({ id, label: item.label, why: item.why, source: item.source });
  }
  return { forId: value.forId, origin: value.origin, items };
}

function parseCounts(value: unknown): CardCounts | null {
  if (!isRecord(value)) return null;
  const { index, total, phase, openRequired, mode, modeNote } = value;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 1) return null;
  if (typeof total !== "number" || !Number.isInteger(total) || total < 1) return null;
  if (typeof phase !== "string" || phase.trim() === "") return null;
  if (typeof openRequired !== "number" || !Number.isInteger(openRequired) || openRequired < 0) return null;
  if (mode !== "express" && mode !== "standard" && mode !== "deep") return null;
  if (typeof modeNote !== "string" || modeNote.trim() === "") return null;
  return { index, total, phase, openRequired, mode, modeNote };
}

function parseAssumption(value: unknown): CardAssumption | null {
  if (!isRecord(value)) return null;
  if (typeof value.value !== "string" || value.value.trim() === "") return null;
  if (value.kind !== "suggested" && value.kind !== "skipped") return null;
  return { value: value.value, kind: value.kind };
}

function browserEnv(): DeskEnv | null {
  const root = globalThis as {
    document?: DeskDocument;
    EventSource?: new (url: string) => DeskSource;
    fetch?: typeof fetch;
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    navigator?: { language?: string };
  };
  const document = root.document;
  const Source = root.EventSource;
  if (document === undefined || typeof document.querySelector !== "function") return null;
  if (typeof Source !== "function") return null;
  // A detached window.fetch throws in the browser. Call it as a method.
  const boundFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);
  const Recognition = root.SpeechRecognition ?? root.webkitSpeechRecognition ?? null;
  const lang = root.navigator?.language ?? "en-US";
  return { document, EventSource: Source, fetch: boundFetch, SpeechRecognition: Recognition, lang };
}

const detected = browserEnv();
if (detected !== null) {
  mountDesk(detected);
  detected.document.querySelector("html")?.setAttribute("data-desk-ready", "");
  // Running chat builds have their own progress poller and reload on completion.
  if (detected.document.querySelector("[data-job]") !== null && detected.document.querySelector('[data-build="running"]') === null) {
    window.setTimeout(() => {
      window.location.reload();
    }, 1000);
  }
}
