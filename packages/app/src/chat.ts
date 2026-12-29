/**
 * Chat shell helpers for Spec 041.
 * Layout, step bar, answers list, settings homes, and the built-site actions.
 */

import { escapeHtml } from "./card.ts";

export const CHAT_STEPS = [
  { n: 1, id: "connect", label: "Connect", short: "Connect" },
  { n: 2, id: "project", label: "Your project", short: "Project" },
  { n: 3, id: "taste", label: "Taste", short: "Taste" },
  { n: 4, id: "brand", label: "Brand and look", short: "Brand" },
  { n: 5, id: "sections", label: "Sections", short: "Sections" },
  { n: 6, id: "build", label: "Build", short: "Build" },
  { n: 7, id: "publish", label: "Publish", short: "Publish" },
] as const;

export type ChatStepId = (typeof CHAT_STEPS)[number]["id"];

export interface ChatAnswer {
  id: string;
  label: string;
  value: string;
}

export interface ChatShellInput {
  projectName: string;
  questionId: string | null;
  part: string;
  done: boolean;
  siteReady: boolean;
  answers: readonly ChatAnswer[];
  token: string;
  connected: boolean;
}

const TASTE_IDS = new Set(["Q-14", "Q-18"]);
const BRAND_IDS = new Set(["Q-15", "Q-16", "Q-17", "Q-19", "Q-20", "Q-21", "Q-22", "Q-04a"]);

export function formatPartLabel(part: string): string {
  const trimmed = part.trim();
  if (trimmed === "") return "";
  return trimmed.replace(/\.\s+/, " · ");
}

export function currentChatStep(input: {
  questionId: string | null;
  done: boolean;
  siteReady: boolean;
  flowStep?: number;
}): number {
  if (input.siteReady) return 6;
  if (input.flowStep !== undefined) return input.flowStep;
  if (input.done) return 5;
  const id = input.questionId ?? "";
  if (TASTE_IDS.has(id)) return 3;
  if (BRAND_IDS.has(id) || /^Q-2[0-4]/.test(id)) return 4;
  return 2;
}

export function renderStepBar(current: number): string {
  const items = CHAT_STEPS.map((step, index) => {
    const state = step.n < current ? "done" : step.n === current ? "now" : "";
    const mark = step.n < current ? "✓" : String(step.n);
    const sep = index === 0 ? "" : `<span class="hh-step-sep" aria-hidden="true"></span>`;
    return `${sep}<span class="hh-step ${state}" data-step="${step.id}"><span class="hh-step__n">${mark}</span><span class="hh-step__label">${escapeHtml(step.label)}</span><span class="hh-step__short">${escapeHtml(step.short)}</span></span>`;
  });
  return `<nav class="hh-steps" data-step-bar tabindex="0" aria-label="Project steps">${items.join("")}</nav>`;
}

const SIDEBAR_IDS = ["Q-01", "Q-02", "Q-05", "Q-06", "Q-04", "Q-15", "Q-04a", "Q-21", "Q-22", "Q-12"] as const;

function answerRow(answer: ChatAnswer): string {
  return `<div class="hh-ans" data-answer-row="${escapeHtml(answer.id)}">
        <div class="hh-ans__q">${escapeHtml(answer.label)}</div>
        <div class="hh-ans__a"><span>${escapeHtml(answer.value)}</span><button type="button" class="hh-ans__edit" data-edit="${escapeHtml(answer.id)}">Edit</button></div>
      </div>`;
}

export function renderAnswersList(answers: readonly ChatAnswer[]): string {
  const byId = new Map(answers.map((answer) => [answer.id, answer]));
  const primary = SIDEBAR_IDS.map((id) => byId.get(id)).filter((answer) => answer !== undefined);
  const primaryIds = new Set(primary.map((answer) => answer.id));
  const rest = answers.filter((answer) => !primaryIds.has(answer.id));
  const shown = primary.length > 0 ? primary : answers;
  const rows =
    shown.length === 0
      ? `<p class="hh-side__empty">Answers appear here after you send one.</p>`
      : shown.map((answer) => answerRow(answer)).join("\n");
  const more =
    primary.length > 0 && rest.length > 0
      ? `<details class="hh-side__more" data-more-answers><summary>More answers</summary>${rest.map((answer) => answerRow(answer)).join("\n")}</details>`
      : "";
  return `<div data-answers-root role="region" aria-label="Your answers">
    <aside class="hh-side" data-answers-list>
      <h2 class="hh-side__title">Your answers</h2>
      ${rows}
      ${more}
      <p class="hh-side__foot">Click any earlier answer to change it.</p>
    </aside>
    <div class="hh-ansbar">
      <span>Your answers · ${answers.length} saved</span>
      <button type="button" class="hh-ansbar__edit" data-answers-toggle="open" data-answers-open>View and edit</button>
    </div>
    </div>`;
}

export function renderPartDivider(part: string): string {
  const label = formatPartLabel(part);
  if (label === "") return "";
  return `<div class="hh-sect" data-interview-part><span class="hh-sect__line"></span><span class="hh-sect__lab">${escapeHtml(label)}</span><span class="hh-sect__line"></span></div>`;
}

export function renderSettingsMenu(token: string): string {
  const csrf = escapeHtml(token);
  return `<details class="hh-settings-menu" data-settings-menu>
      <summary class="hh-iconbtn" aria-label="Settings"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg><span class="hh-settings-menu__word">Settings</span></summary>
      <div class="hh-settings-menu__panel">
        <form method="post" action="/api/project/save"><input type="hidden" name="csrf" value="${csrf}" /><button type="submit">Save</button></form>
        <a href="/settings">Settings and voice</a>
        <a href="/gates">Quality checks</a>
        <a href="/context">Project files</a>
        <a href="/brand">Brand kit</a>
        <a href="/approve">Project summary and plan</a>
        <a href="/hh-dashboard">Build details</a>
        <a href="/gallery">Gallery</a>
        <a href="/motion">Motion previews</a>
        <a href="/tools">Install tools</a>
        <a href="/hh-dashboard">Download the site</a>
        <form method="post" action="/api/project/guided-sample"><input type="hidden" name="csrf" value="${csrf}" /><button type="submit">Try a sample project</button></form>
        <a href="/approve">Project document</a>
        <a href="/?tour=1">Replay tour</a>
      </div>
    </details>`;
}

export function renderBuiltSiteActions(previewHref: string): string {
  const preview = escapeHtml(previewHref);
  return `<section class="hh-built hh-live-preview" data-built-site data-live-preview-panel>
      <div class="hh-built__bar">
        <span class="hh-built__dots" aria-hidden="true"><i></i><i></i><i></i></span>
        <span class="hh-built__url">Site preview</span>
        <span class="hh-built__views"><a class="hh-btn hh-btn--secondary" href="${preview}">Desktop</a><a class="hh-btn hh-btn--secondary" href="${preview}">Phone</a></span>
      </div>
      <div class="hh-live-preview__stage hh-built__stage">
        <iframe class="hh-built__frame hh-live-preview__frame" data-live-preview title="Live website preview" src="${preview}"></iframe>
        <aside class="hh-live-preview__panel" data-preview-edit-panel hidden>
          <p data-preview-edit-state>Select an element in the preview.</p>
          <p><strong data-preview-target-label></strong></p>
          <p data-preview-target-selector></p>
          <p data-preview-target-snippet></p>
          <div class="hh-live-preview__compare" data-preview-compare hidden>
            <p>Before: <span data-preview-before></span></p>
            <p>After: <span data-preview-after></span></p>
          </div>
          <label>What should change here?
            <textarea data-preview-instruction rows="3" maxlength="2000"></textarea>
          </label>
          <p class="hh-live-preview__actions">
            <button type="button" class="hh-btn hh-btn--primary" data-preview-apply>Apply change</button>
            <button type="button" class="hh-btn hh-btn--secondary" data-preview-cancel>Cancel</button>
            <button type="button" class="hh-btn hh-btn--primary" data-preview-accept hidden>Accept</button>
            <button type="button" class="hh-btn hh-btn--secondary" data-preview-revert hidden>Revert</button>
            <button type="button" class="hh-btn hh-btn--secondary" data-preview-retry hidden>Retry</button>
          </p>
          <p data-preview-edit-error hidden></p>
        </aside>
      </div>
      <div class="hh-built__actions">
        <button type="button" class="hh-btn hh-btn--secondary" data-preview-select data-edit-site aria-pressed="false">Edit this site</button>
        <a class="hh-btn hh-btn--secondary" href="/sections" data-change-section>Change a section</a>
        <a class="hh-btn hh-btn--primary" href="/approve?publish=confirm" data-publish-site>Publish site</a>
      </div>
      <script type="module" src="/client/preview-edit.js"></script>
    </section>`;
}

export function renderPublishConfirm(input: {
  token: string;
  hostLine: string;
  costLine: string;
  previewHref: string;
  backendHtml?: string;
}): string {
  return `<section class="hh-publish" data-publish-confirm>
      <h1>Confirm the host and publish</h1>
      <p>Publishing sends the built site to the host you confirm. Nothing is sent until you approve this step.</p>
      <p data-launch-host>${escapeHtml(input.hostLine)}</p>
      <p data-launch-cost>${escapeHtml(input.costLine)}</p>
      ${input.backendHtml ?? ""}
      <p><a href="${escapeHtml(input.previewHref)}">Open preview</a></p>
      <form method="post" action="/approve" data-publish-form>
        <input type="hidden" name="csrf" value="${escapeHtml(input.token)}" />
        <input type="hidden" name="action" value="publish" />
        <label class="hh-publish__confirm"><input type="checkbox" name="confirmHost" value="yes" required /> I confirm this host and approve the publish.</label>
        <button class="hh-btn hh-btn--primary" type="submit" data-publish-approve>Confirm the host and publish</button>
      </form>
    </section>`;
}

export function answerLabel(id: string, ask: string): string {
  const labels: Record<string, string> = {
    "Q-01": "Project name",
    "Q-02": "What it is",
    "Q-05": "Who visits",
    "Q-06": "Main action",
    "Q-04": "Already have",
    "Q-15": "Taste",
    "Q-04a": "Logo",
    "Q-21": "Motion",
    "Q-22": "Video",
    "Q-12": "Languages",
  };
  if (labels[id] !== undefined) return labels[id] ?? ask;
  const clean = ask.replace(/\?+$/, "").trim();
  return clean.length > 42 ? `${clean.slice(0, 40)}…` : clean || id;
}
