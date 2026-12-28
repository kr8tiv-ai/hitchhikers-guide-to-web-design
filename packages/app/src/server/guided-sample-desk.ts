/**
 * Guided sample chrome for the welcome desk and Blueprint Desk.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { blueprintNextAction, readBlueprints, readVisualIdentity, visualIdentityHolds } from "@hitchhiker/engine";
import { escapeHtml } from "../card.ts";
import {
  GUIDED_SAMPLE_LABEL,
  GUIDED_SAMPLE_MODE,
  GUIDED_SAMPLE_PREVIEW,
  isGuidedSampleProject,
  readGuidedSampleState,
} from "../guided-sample.ts";

export function renderGuidedSampleOffer(token: string): string {
  return `<div class="hh-empty hh-guided-offer" data-guided-sample-offer>
      <p class="hh-small">Walk the whole V1 path on Mostly Towels. No Grok login, no API key, no network, and $0 spend.</p>
      <form method="post" action="/api/project/guided-sample" class="hh-save-open" data-guided-sample-start>
        <input type="hidden" name="csrf" value="${escapeHtml(token)}" />
        <button class="hh-btn hh-btn--secondary" type="submit">${escapeHtml(GUIDED_SAMPLE_LABEL)}</button>
      </form>
    </div>`;
}

export function renderGuidedSampleChrome(projectDir: string, token: string): string {
  if (!isGuidedSampleProject(projectDir)) {
    return `<div class="hh-guided-entry" data-guided-sample-entry>
      <p>${escapeHtml(GUIDED_SAMPLE_MODE)}</p>
      <form method="post" action="/api/project/guided-sample">
        <input type="hidden" name="csrf" value="${escapeHtml(token)}" />
        <button class="hh-btn hh-btn--secondary" type="submit">${escapeHtml(GUIDED_SAMPLE_LABEL)}</button>
      </form>
    </div>`;
  }
  const state = readGuidedSampleState(projectDir);
  const stage = guidedStage(projectDir);
  const brief = readBrief(projectDir);
  const identity = visualIdentityHolds(projectDir) ? readVisualIdentity(projectDir) : null;
  const previewReady = state?.previewReady === true && existsSync(path.join(projectDir, "dist", "index.html"));
  return `<section class="hh-guided" data-guided-sample data-guided-stage="${escapeHtml(stage)}">
      <p class="hh-guided__mode" data-guided-sample-mode>${escapeHtml(GUIDED_SAMPLE_MODE)}</p>
      <ol class="hh-guided__steps" data-guided-steps>
        ${stepItem("describe", stage)}
        ${stepItem("imagine", stage)}
        ${stepItem("approve", stage)}
        ${stepItem("build", stage)}
        ${stepItem("preview", stage)}
      </ol>
      ${stage === "describe" ? renderDescribe(token, brief) : ""}
      ${identity === null ? "" : `<p data-guided-identity>Hero visual identity extracted. Palette: ${escapeHtml(identity.palette.join(", "))}</p>`}
      ${previewReady ? renderPreview(projectDir, token) : ""}
      <form method="post" action="/api/project/guided-sample">
        <input type="hidden" name="csrf" value="${escapeHtml(token)}" />
        <input type="hidden" name="reset" value="yes" />
        <button class="hh-btn hh-btn--secondary" type="submit">Reset the guided sample</button>
      </form>
    </section>`;
}

export function guidedStage(projectDir: string): "describe" | "imagine" | "approve" | "build" | "preview" {
  const state = readGuidedSampleState(projectDir);
  if (state === null || !state.describeDone) return "describe";
  if (state.previewReady || existsSync(path.join(projectDir, "spec", "SPEC.md"))) {
    if (existsSync(path.join(projectDir, "dist", "index.html"))) return "preview";
  }
  const next = blueprintNextAction(projectDir);
  if (next.stage === "imagine") return "imagine";
  if (next.stage === "approve") return "approve";
  if (next.stage === "build") return "build";
  if (next.stage === "preview") return "preview";
  return "imagine";
}

function renderDescribe(token: string, brief: string): string {
  return `<div class="hh-guided__describe" data-guided-describe>
      <h3>Describe</h3>
      <p>Mostly Towels is already described. Read the brief, then continue to Imagine.</p>
      <pre class="hh-guided__brief" data-guided-brief>${escapeHtml(brief)}</pre>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${escapeHtml(token)}" />
        <input type="hidden" name="action" value="guided-describe" />
        <button class="hh-btn hh-btn--primary" type="submit">Continue to Imagine</button>
      </form>
    </div>`;
}

function renderPreview(projectDir: string, token: string): string {
  const doc = readBlueprints(projectDir);
  const pairs = doc.sections
    .filter((section) => section.approved !== undefined)
    .map((section) => {
      const approved = section.approved?.file ?? "";
      const shot = findShot(projectDir, section.id);
      return `<article data-guided-compare="${escapeHtml(section.id)}">
        <h4>${escapeHtml(section.title)}</h4>
        <div class="hh-compare-pair" data-side-by-side="${escapeHtml(section.id)}">
          <figure>
            <img src="${sketchSrc(approved)}" alt="${escapeHtml(`${section.title} locked blueprint`)}" />
            <figcaption>Approved blueprint</figcaption>
          </figure>
          <figure>
            ${shot === "" ? "<p>No built screenshot yet.</p>" : `<img src="${sketchSrc(shot)}" alt="${escapeHtml(`${section.title} built section`)}" />`}
            <figcaption>Built section</figcaption>
          </figure>
        </div>
      </article>`;
    })
    .join("");
  return `<div class="hh-guided__preview" data-guided-preview>
      <h3>Preview</h3>
      <p>Side-by-side blueprint and built section, then the live Mostly Towels site.</p>
      ${pairs}
      <iframe class="hh-guided__frame" data-guided-preview-frame title="Mostly Towels preview" src="${escapeHtml(GUIDED_SAMPLE_PREVIEW)}"></iframe>
      <p><a class="hh-btn hh-btn--secondary" href="${escapeHtml(GUIDED_SAMPLE_PREVIEW)}" target="_blank" rel="noreferrer">Open the live preview</a></p>
      <form method="post" action="/api/project/guided-sample-exit">
        <input type="hidden" name="csrf" value="${escapeHtml(token)}" />
        <button class="hh-btn hh-btn--primary" type="submit">Start my real project</button>
      </form>
    </div>`;
}

function stepItem(id: string, current: string): string {
  const labels: Record<string, string> = {
    describe: "Describe",
    imagine: "Imagine",
    approve: "Approve",
    build: "Build",
    preview: "Preview",
  };
  const on = id === current ? ' aria-current="step"' : "";
  const currentClass = id === current ? " is-current" : "";
  return `<li class="hh-guided__step${currentClass}" data-guided-step="${id}"${on}>${labels[id] ?? id}</li>`;
}

function readBrief(projectDir: string): string {
  try {
    return readFileSync(path.join(projectDir, ".hitchhiker", "SITE-BRIEF.md"), "utf8");
  } catch {
    return "";
  }
}

function findShot(projectDir: string, sectionId: string): string {
  const root = path.join(projectDir, "qa", "compare");
  if (!existsSync(root)) return "";
  for (const folder of ["002", "003", "004", "005"]) {
    const rel = `qa/compare/${folder}/${sectionId}-desktop-shot.png`;
    if (existsSync(path.join(projectDir, rel))) return rel;
  }
  return "";
}

function sketchSrc(rel: string): string {
  return escapeHtml(`/desk/sketch?file=${encodeURIComponent(rel)}`);
}
