/**
 * Guided sample chrome for the welcome desk and Blueprint Desk.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { approvedRevisionDigest, blueprintNextAction, readBlueprints, readBuildRevision, readSiteBuildView, readVisualIdentity, visualIdentityHolds } from "@hitchhiker/engine";
import { escapeHtml } from "../card.ts";
import {
  GUIDED_COMPARE_REL,
  GUIDED_SAMPLE_LABEL,
  GUIDED_SAMPLE_MODE,
  GUIDED_SAMPLE_PREVIEW,
  currentGuidedShot,
  isGuidedSampleProject,
  quarantineUnmeasuredSampleReports,
  readGuidedCapture,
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
  quarantineUnmeasuredSampleReports(projectDir);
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
  const view = readSiteBuildView(projectDir);
  const state = readGuidedSampleState(projectDir);
  const built = state?.builtRevision || readBuildRevision(projectDir).built;
  const current = approvedRevisionDigest(projectDir);
  const older = view.olderRevision || (built !== "" && current !== "" && built !== current);
  const capture = readGuidedCapture(projectDir);
  const measured =
    !older &&
    built !== "" &&
    doc.sections.some((section) => currentGuidedShot(projectDir, section.id) !== "") &&
    (capture.kind !== "real" || capture.revision === "" || capture.revision === built);
  const rev = encodeURIComponent((built || current).slice(0, 16));
  const frameSrc = `${GUIDED_SAMPLE_PREVIEW}?rev=${rev}`;
  const pairs = doc.sections
    .filter((section) => section.approved !== undefined)
    .map((section) => {
      const approved = section.approved?.file ?? "";
      const shot = measured ? currentGuidedShot(projectDir, section.id) : "";
      const builtFigure =
        shot === ""
          ? `<p data-illustrative-comparison>Illustrative comparison</p>
            <p><a href="${escapeHtml(GUIDED_SAMPLE_PREVIEW)}" target="_blank" rel="noreferrer">Open live preview</a></p>`
          : `<img src="${sketchSrc(shot)}" alt="${escapeHtml(`${section.title} built section`)}" />
            <figcaption>Built section</figcaption>`;
      return `<article data-guided-compare="${escapeHtml(section.id)}">
        <h4>${escapeHtml(section.title)}</h4>
        <div class="hh-compare-pair" data-side-by-side="${escapeHtml(section.id)}">
          <figure>
            <img src="${sketchSrc(approved)}" alt="${escapeHtml(`${section.title} locked blueprint`)}" />
            <figcaption>Approved blueprint</figcaption>
          </figure>
          <figure>
            ${builtFigure}
            ${shot === "" ? "<figcaption>Illustrative comparison</figcaption>" : ""}
          </figure>
        </div>
      </article>`;
    })
    .join("");
  const simulated = measured
    ? ""
    : `<p data-guided-simulated>These sample checks are simulated. Capture is off, so no dimension is marked as a measured pass.</p>
      <ul data-guided-simulated-checks>
        <li>composition simulated</li>
        <li>spacing simulated</li>
        <li>typography simulated</li>
        <li>lighting simulated</li>
        <li>color simulated</li>
        <li>motion simulated</li>
        <li>responsiveness simulated</li>
      </ul>`;
  const olderNote = older
    ? `<p data-older-revision>Showing an older revision until the new build finishes. Rebuild to refresh the live preview.</p>`
    : built === ""
      ? ""
      : `<p data-preview-revision>Previewing sample revision ${escapeHtml(built.slice(0, 12))}. Sample readiness is separate from verified production output.</p>`;
  const compareNote = readCompareNote(projectDir);
  return `<div class="hh-guided__preview" data-guided-preview>
      <h3>Preview</h3>
      <p>The live Mostly Towels site follows the approved choices. Side-by-side pictures stay honest about what was captured.</p>
      ${olderNote}
      ${compareNote}
      ${simulated}
      ${pairs}
      <iframe class="hh-guided__frame" data-guided-preview-frame title="Mostly Towels preview" src="${escapeHtml(frameSrc)}"></iframe>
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

function readCompareNote(projectDir: string): string {
  try {
    const raw = JSON.parse(readFileSync(path.join(projectDir, GUIDED_COMPARE_REL), "utf8")) as { note?: unknown };
    return typeof raw.note === "string" && raw.note.trim() !== "" ? `<p data-guided-compare-note>${escapeHtml(raw.note)}</p>` : "";
  } catch {
    return "";
  }
}

function sketchSrc(rel: string): string {
  return escapeHtml(`/desk/sketch?file=${encodeURIComponent(rel)}`);
}
