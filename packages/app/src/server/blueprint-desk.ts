/**
 * Desk panel for owner references, the section lineup, scene options,
 * transition options, and the Grok Build export. Nothing is approved
 * until the owner picks.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  TRANSITION_PRESETS,
  blueprintActionDigest,
  blueprintNextAction,
  blueprintsReadyForExport,
  encodeBatchTargets,
  remainingSceneBatchAction,
  remainingSeamBatchAction,
  designLockMatches,
  ensureBlueprintLayers,
  ensureSectionLineup,
  estimatePreflightCost,
  estimateSceneBatch,
  estimateTransitionBatch,
  hiddenChildOptions,
  listOwnerReferences,
  paidApiOptedIn,
  preflightBlueprintPlan,
  readBlueprintCompareReport,
  readBlueprints,
  readPendingTasteRule,
  readReviewProtocol,
  readSectionRepairLatest,
  readSiteBuildView,
  readVisualIdentity,
  sceneApprovalHolds,
  seamApprovalHolds,
  syncBlueprintLineup,
  visualIdentityHolds,
} from "@hitchhiker/engine";
import { escapeHtml } from "../card.ts";
import { isGuidedSampleProject, readGuidedSampleState } from "../guided-sample.ts";
import { renderGuidedSampleChrome } from "./guided-sample-desk.ts";
import { renderLivePreviewPanel } from "./preview-desk.ts";

export function renderBlueprintDesk(projectDir: string, token: string): string {
  if (!designLockMatches(projectDir)) return "";
  ensureSectionLineup(projectDir);
  const doc = syncBlueprintLineup(projectDir);
  const csrf = escapeHtml(token);
  const guided = isGuidedSampleProject(projectDir);
  const describeDone = readGuidedSampleState(projectDir)?.describeDone === true;
  return `<section class="hh-blueprint" data-blueprint-desk>
      ${renderGuidedSampleChrome(projectDir, token)}
      <header class="hh-blueprint__intro">
      <h2>Scene and transition blueprints</h2>
      <p>Imagine draws scene options for each section, then motion between locked scenes. You pick. Nothing is approved for you. The pictures are blueprints for the build, not page images.</p>
      <p data-blueprint-scope>V1 scene blueprints cover the home page section lineup. Additional routes are verified via route-aware page comps.</p>
      ${ffmpegMotionWarning(projectDir, doc)}
      <p data-imagine-connection>${escapeHtml(guided ? "Guided sample stills. No Grok login, no API key, and no network." : imagineConnectionLine(projectDir))}</p>
      ${guided ? "" : renderPaidChoice(projectDir, csrf)}
      </header>
      ${guided && !describeDone ? "" : renderNextAction(projectDir, csrf, guided)}
      ${renderModeAndPreflight(projectDir, csrf, doc)}
      ${renderTransitionMotion(csrf, doc)}
      ${renderVisualIdentity(projectDir)}
      ${renderReviewPanel(projectDir, csrf)}
      ${renderCompareReview(projectDir, csrf, doc)}
      ${renderReferences(projectDir, csrf, token)}
      ${renderLineup(projectDir, csrf)}
      ${renderScenes(projectDir, csrf, token, doc)}
      ${renderSeams(projectDir, csrf, token, doc)}
      ${renderExport(projectDir, csrf)}
    </section>`;
}

function renderNextAction(projectDir: string, csrf: string, guided = false): string {
  const next = blueprintNextAction(projectDir);
  const view = readSiteBuildView(projectDir);
  const button = nextActionButton(projectDir, next, csrf, guided);
  const missing =
    view.missingApprovals.length === 0
      ? ""
      : `<p data-missing-approval>${escapeHtml(view.missingApprovals[0] ?? "")}</p>`;
  const preview = renderLivePreview(projectDir);
  return `<div class="hh-blueprint-next" data-blueprint-next data-blueprint-stage="${escapeHtml(next.stage)}">
      <p data-blueprint-next-label>Next: ${escapeHtml(next.label)}</p>
      <p>${escapeHtml(next.detail)}</p>
      ${next.action === undefined ? "" : `<p data-blueprint-next-cost>${escapeHtml(nextCostLine(projectDir, next.action))}</p>`}
      ${missing}
      ${button}
      ${preview}
    </div>`;
}

function renderLivePreview(projectDir: string): string {
  return renderLivePreviewPanel(projectDir);
}

function nextActionButton(
  projectDir: string,
  next: ReturnType<typeof blueprintNextAction>,
  csrf: string,
  guided = false,
): string {
  if (next.stage === "imagine" && next.action !== undefined) {
    const batch = remainingBatchButton(projectDir, csrf, guided);
    return `<form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="blueprint-next" />
        ${typedActionFields(projectDir, next.action, next.revision)}
        ${guided ? "" : `<label><input type="checkbox" name="confirm" value="yes" /> I confirm this spend</label>`}
        ${guided ? "" : paidConfirmBox(projectDir)}
        <button class="hh-btn hh-btn--primary" type="submit">${escapeHtml(next.label)}</button>
      </form>
      ${batch}`;
  }
  if (next.stage === "build") {
    const view = readSiteBuildView(projectDir);
    const disabled = view.canBuild ? "" : " disabled";
    const buttonLabel = next.label === "Build" ? "Build my website" : next.label;
    return `<form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="blueprint-build" />
        <button class="hh-btn hh-btn--primary" type="submit"${disabled}>${escapeHtml(buttonLabel)}</button>
      </form>`;
  }
  if (next.stage === "preview") {
    return "";
  }
  return `<p data-blueprint-next-cta>${escapeHtml(next.label)}</p>`;
}

function typedActionFields(
  projectDir: string,
  action: NonNullable<ReturnType<typeof blueprintNextAction>["action"]>,
  revision: string,
): string {
  const fields = [
    `<input type="hidden" name="kind" value="${escapeHtml(action.kind)}" />`,
    `<input type="hidden" name="mode" value="${escapeHtml(action.mode)}" />`,
    `<input type="hidden" name="variants" value="${escapeHtml(String(action.variants))}" />`,
    `<input type="hidden" name="resolution" value="${escapeHtml(action.resolution)}" />`,
    `<input type="hidden" name="revision" value="${escapeHtml(revision)}" />`,
    `<input type="hidden" name="planDigest" value="${escapeHtml(blueprintActionDigest(projectDir, action))}" />`,
  ];
  if (action.kind === "scene") fields.push(`<input type="hidden" name="section" value="${escapeHtml(action.sectionId)}" />`);
  if (action.kind === "transition") {
    fields.push(`<input type="hidden" name="from" value="${escapeHtml(action.from)}" />`);
    fields.push(`<input type="hidden" name="to" value="${escapeHtml(action.to)}" />`);
  }
  if (action.kind === "batch") {
    fields.push(`<input type="hidden" name="targets" value="${escapeHtml(encodeBatchTargets(action))}" />`);
  }
  return fields.join("\n        ");
}

function remainingBatchButton(projectDir: string, csrf: string, guided: boolean): string {
  const scenes = remainingSceneBatchAction(projectDir);
  const seams = remainingSeamBatchAction(projectDir);
  const action = scenes !== null && scenes.kind === "batch" && scenes.targets.length > 1
    ? scenes
    : seams !== null && seams.kind === "batch" && seams.targets.length > 1
      ? seams
      : null;
  if (action === null) return "";
  const next = blueprintNextAction(projectDir);
  const label =
    action.targets.every((target) => target.kind === "scene")
      ? `Draw all remaining sections (${action.targets.length})`
      : `Draw all remaining transitions (${action.targets.length})`;
  return `<form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="blueprint-next" />
        ${typedActionFields(projectDir, action, next.revision)}
        ${guided ? "" : `<label><input type="checkbox" name="confirm" value="yes" /> I confirm this spend</label>`}
        ${guided ? "" : paidConfirmBox(projectDir)}
        <button class="hh-btn hh-btn--secondary" type="submit">${escapeHtml(label)}</button>
      </form>`;
}

function nextCostLine(
  projectDir: string,
  action: NonNullable<ReturnType<typeof blueprintNextAction>["action"]>,
): string {
  const outputs = action.variants;
  const count = `${outputs} output${outputs === 1 ? "" : "s"}`;
  if (isGuidedSampleProject(projectDir)) return `$0 API cost (Grok subscription), ${count}`;
  if (!paidApiOptedIn(projectDir)) return `$0 API cost (Grok subscription), ${count}`;
  const quote =
    action.kind === "scene"
      ? estimateSceneBatch(projectDir, action.sectionId)
      : action.kind === "transition"
        ? estimateTransitionBatch(projectDir, action.resolution, false, action.from, action.to)
        : action.targets.every((target) => target.kind === "scene")
          ? estimateSceneBatch(projectDir)
          : estimateTransitionBatch(projectDir, action.resolution);
  return `Estimated API cost: $${quote.usd.toFixed(2)}. ${count}`;
}

function renderTransitionMotion(csrf: string, doc: ReturnType<typeof readBlueprints>): string {
  const presets = TRANSITION_PRESETS.map(
    (preset) =>
      `<option value="${escapeHtml(preset.id)}"${doc.transitionMotion.preset === preset.id ? " selected" : ""}>${escapeHtml(preset.label)}</option>`,
  ).join("");
  return `<div class="hh-blueprint-panel" data-transition-motion>
      <h3>Transition Motion Style</h3>
      <p>Keep one motion grammar across the site, or give each seam its own direction.</p>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="transition-motion" />
        <label><input type="radio" name="motionMode" value="consistent"${doc.transitionMotion.mode === "consistent" ? " checked" : ""} /> Keep consistent animations</label>
        <label><input type="radio" name="motionMode" value="per-seam"${doc.transitionMotion.mode === "per-seam" ? " checked" : ""} /> Use different animations per seam</label>
        <label>Preset
          <select name="preset">
            ${presets}
            <option value="custom"${doc.transitionMotion.preset === "custom" ? " selected" : ""}>Custom transition description</option>
          </select>
        </label>
        <label>Custom transition description
          <textarea name="custom" rows="3">${escapeHtml(doc.transitionMotion.custom)}</textarea>
        </label>
        <button class="hh-btn hh-btn--secondary" type="submit">Save transition motion</button>
      </form>
    </div>`;
}

function renderReferences(projectDir: string, csrf: string, token: string): string {
  const rows = listOwnerReferences(projectDir)
    .map(
      (row) =>
        `<li data-owner-ref="${escapeHtml(row.id)}"><img src="${sketchSrc(row.file)}" alt="${escapeHtml(row.id)}" /> ${escapeHtml(row.file)} (${escapeHtml(row.role)})${row.notes === "" ? "" : ` ${escapeHtml(row.notes)}`}</li>`,
    )
    .join("");
  const upload = `/api/blueprint-upload?csrf=${encodeURIComponent(token)}&kind=reference`;
  return `<div class="hh-blueprint-panel" data-blueprint-refs>
      <h3>Reference images</h3>
      <p>Mark each picture as inspiration, or as something that must appear.</p>
      <ul>${rows === "" ? "<li>None yet.</li>" : rows}</ul>
      <form method="post" action="${escapeHtml(upload)}" enctype="multipart/form-data">
        <label>Upload a reference
          <input type="file" name="file" accept="image/png,image/jpeg,image/webp" />
        </label>
        <label>Role
          <select name="role">
            <option value="inspiration">Inspiration</option>
            <option value="verbatim">Must appear</option>
          </select>
        </label>
        <label>Notes
          <input type="text" name="notes" />
        </label>
        <button class="hh-btn hh-btn--secondary" type="submit">Save reference</button>
      </form>
    </div>`;
}

function renderLineup(projectDir: string, csrf: string): string {
  const doc = readBlueprints(projectDir);
  const items = doc.sections
    .map(
      (section) => `<li class="hh-lineup__item" data-lineup-section="${escapeHtml(section.id)}">
        <div class="hh-lineup__head">
          <strong>${escapeHtml(section.title)}</strong>
          <span class="hh-lineup__id">${escapeHtml(section.id)}</span>
        </div>
        <form class="hh-lineup__move" method="post" action="/approve">
          <input type="hidden" name="csrf" value="${csrf}" />
          <input type="hidden" name="action" value="lineup-move" />
          <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
          <button class="hh-btn hh-btn--secondary" type="submit" name="direction" value="up">Up</button>
          <button class="hh-btn hh-btn--secondary" type="submit" name="direction" value="down">Down</button>
        </form>
        <form class="hh-lineup__edit" method="post" action="/approve">
          <input type="hidden" name="csrf" value="${csrf}" />
          <input type="hidden" name="action" value="lineup-update" />
          <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
          <label>Title <input type="text" name="title" value="${escapeHtml(section.title)}" /></label>
          <label>Purpose <input type="text" name="purpose" value="${escapeHtml(section.purpose)}" /></label>
          <button class="hh-btn hh-btn--secondary" type="submit">Save section</button>
        </form>
        <form class="hh-lineup__remove" method="post" action="/approve">
          <input type="hidden" name="csrf" value="${csrf}" />
          <input type="hidden" name="action" value="lineup-remove" />
          <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
          <button class="hh-btn hh-btn--secondary" type="submit">Remove section</button>
        </form>
      </li>`,
    )
    .join("");
  return `<div class="hh-blueprint-panel" data-blueprint-lineup>
      <h3>Section lineup</h3>
      <p>Order is the scroll order. The first section is the hero. Edit sections.md, or change the list here.</p>
      <ol class="hh-lineup">${items}</ol>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="lineup-add" />
        <label>Id <input type="text" name="section" /></label>
        <label>Title <input type="text" name="title" /></label>
        <label>Purpose <input type="text" name="purpose" /></label>
        <button class="hh-btn hh-btn--secondary" type="submit">Add section</button>
      </form>
    </div>`;
}

function ffmpegInstalled(): boolean {
  try {
    const result = spawnSync("ffmpeg", ["-version"], hiddenChildOptions({ timeout: 5_000, stdio: "ignore" as const }));
    return result.status === 0;
  } catch {
    return false;
  }
}

function lockedVideoSeam(projectDir: string, doc: ReturnType<typeof readBlueprints>): boolean {
  return doc.seams.some(
    (seam) => seamApprovalHolds(projectDir, seam) && seam.approved?.kind === "video",
  );
}

function ffmpegMotionWarning(projectDir: string, doc: ReturnType<typeof readBlueprints>): string {
  if (!lockedVideoSeam(projectDir, doc) || ffmpegInstalled()) return "";
  return `<p data-motion-unverified>motion unverified: ffmpeg missing</p>`;
}

function renderModeAndPreflight(
  projectDir: string,
  csrf: string,
  doc: ReturnType<typeof readBlueprints>,
): string {
  const plan = preflightBlueprintPlan(projectDir);
  const quote = estimatePreflightCost(projectDir);
  const paid = paidApiOptedIn(projectDir);
  const cost = guidedSampleCost(projectDir, paid, quote.usd);
  const modeLabel = doc.mode === "cinematic" ? "Cinematic" : doc.mode === "studio" ? "Studio" : "Quick";
  return `<div class="hh-blueprint-panel" data-blueprint-mode>
      <h3>Imagine mode</h3>
      <p>Quick draws a lean preview. Studio draws the full option set. Cinematic draws more scene options at 720p. Explore more still expands one section or seam.</p>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="blueprint-mode" />
        <label><input type="radio" name="mode" value="quick"${doc.mode === "quick" ? " checked" : ""} /> Quick</label>
        <label><input type="radio" name="mode" value="studio"${doc.mode === "studio" ? " checked" : ""} /> Studio</label>
        <label><input type="radio" name="mode" value="cinematic"${doc.mode === "cinematic" ? " checked" : ""} /> Cinematic</label>
        <button class="hh-btn hh-btn--secondary" type="submit">Save mode</button>
      </form>
      <div class="hh-preflight" data-preflight>
        <p data-preflight-mode>Mode: ${escapeHtml(modeLabel)}</p>
        <p data-preflight-hero>Hero candidates: ${plan.heroCandidates}</p>
        <p data-preflight-scenes>Dependent scene candidates: ${plan.dependentSceneCandidates}</p>
        <p data-preflight-clips>Transition clips: ${plan.transitionClips}</p>
        <p data-preflight-total>Total outputs: ${plan.total}</p>
        <p data-preflight-skip>Approved scenes skipped: ${plan.skippedApprovedScenes}. Approved seams skipped: ${plan.skippedApprovedSeams}.</p>
        <p data-preflight-provider>${escapeHtml(providerStatusLine(projectDir))}</p>
        <p data-preflight-cost>${escapeHtml(cost)}</p>
        ${ffmpegMotionWarning(projectDir, doc)}
      </div>
    </div>`;
}

function reviewRecordingsHtml(forward: string, reverse: string): string {
  if (forward === "" && reverse === "") return "<p>No motion recordings for this revision yet.</p>";
  return `<div class="hh-review-recordings">
          ${
            forward === ""
              ? ""
              : `<figure><video data-review-forward controls src="${sketchSrc(forward)}"></video><figcaption>Forward ${escapeHtml(forward)}</figcaption></figure>`
          }
          ${
            reverse === ""
              ? ""
              : `<figure><video data-review-reverse controls src="${sketchSrc(reverse)}"></video><figcaption>Reverse ${escapeHtml(reverse)}</figcaption></figure>`
          }
          <p>
            <button class="hh-btn hh-btn--secondary" type="button" data-review-speed="1">Normal speed</button>
            <button class="hh-btn hh-btn--secondary" type="button" data-review-speed="0.25">Quarter speed</button>
          </p>
        </div>
        <script>
          document.querySelectorAll("[data-review-speed]").forEach((button) => {
            button.addEventListener("click", () => {
              const rate = Number(button.getAttribute("data-review-speed") || "1");
              document.querySelectorAll(".hh-review-recordings video").forEach((video) => {
                video.playbackRate = rate;
              });
            });
          });
        </script>`;
}

function renderReviewPanel(projectDir: string, csrf: string): string {
  const protocol = readReviewProtocol(projectDir);
  if (protocol === null) return "";
  const pass = (id: "movement" | "composition" | "comprehension" | "resilience", title: string): string => {
    const item = protocol.passes[id];
    return `<article data-review-pass="${id}">
        <h4>${escapeHtml(title)}</h4>
        <p data-review-status="${escapeHtml(item.status)}">${escapeHtml(item.status)}</p>
        <p>${escapeHtml(item.reason)}</p>
      </article>`;
  };
  const forward = protocol.recordings.forward;
  const reverse = protocol.recordings.reverse;
  const sampleDir = path.join(projectDir, ".hitchhiker", "qa", "review", protocol.revision, "samples", "1440x900");
  const samples = existsSync(sampleDir)
    ? readdirSync(sampleDir)
        .filter((name) => /^fwd-.*\.png$/.test(name))
        .sort()
        .map((name) => `.hitchhiker/qa/review/${protocol.revision}/samples/1440x900/${name}`)
    : [];
  const sampleHtml =
    samples.length === 0
      ? ""
      : `<div class="hh-review-samples" data-review-samples>${samples
          .map(
            (rel) =>
              `<figure><img src="${sketchSrc(rel)}" alt="${escapeHtml(rel)}" /><figcaption>${escapeHtml(path.basename(rel))}</figcaption></figure>`,
          )
          .join("")}</div>`;
  const recordings = reviewRecordingsHtml(forward, reverse);
  return `<div class="hh-blueprint-panel" data-review-panel>
      <h3>Revision review</h3>
      <p>Revision ${escapeHtml(protocol.revision)}. Four passes. Recordings sit beside the stills.</p>
      ${pass("movement", "Pass 1, movement")}
      ${recordings}
      ${pass("composition", "Pass 2, composition")}
      ${sampleHtml}
      ${pass("comprehension", "Pass 3, comprehension")}
      <form method="post" action="/approve" data-review-comprehension>
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="review-comprehension" />
        <p>Watch the opening for five seconds, then answer.</p>
        <label>What does it do? <input name="does" /></label>
        <label>What can a visitor try for free? <input name="tryFree" /></label>
        <label>Where would they click? <input name="click" /></label>
        <button class="hh-btn hh-btn--secondary" type="submit">Save answers</button>
      </form>
      ${pass("resilience", "Pass 4, resilience")}
    </div>`;
}

function renderCompareReview(
  projectDir: string,
  csrf: string,
  doc: ReturnType<typeof readBlueprints>,
): string {
  const pause = readQueuePause(projectDir);
  const reports = listCompareReports(projectDir);
  if (pause?.reason !== "comp-mismatch" && reports.length === 0 && readSectionRepairLatest(projectDir) === null) return "";
  const pausedId = pause?.reason === "comp-mismatch" ? pausedPromptId(projectDir) : "";
  const latest =
    (pausedId === "" ? undefined : reports.find((report) => report.promptId === pausedId)) ?? reports[0];
  const summary =
    pause?.reason === "comp-mismatch"
      ? latest?.ownerReview ?? "The built page does not match the locked blueprint. Review the side-by-side pictures."
      : latest?.ownerReview ?? "";
  const promptId = latest?.promptId ?? pausedId;
  const pairs = doc.sections
    .filter((section) => sceneApprovalHolds(projectDir, section) && section.approved !== undefined)
    .map((section) => {
      const approved = section.approved?.file ?? "";
      const shot = findBuiltShot(projectDir, section.id, promptId);
      const composite = findComposite(projectDir, section.id, promptId);
      return `<article data-compare-section="${escapeHtml(section.id)}">
        <h4>${escapeHtml(section.title)}</h4>
        <div class="hh-compare-pair" data-side-by-side="${escapeHtml(section.id)}">
          <figure>
            <img src="${sketchSrc(approved)}" alt="${escapeHtml(`${section.title} locked blueprint`)}" />
            <figcaption>Approved blueprint</figcaption>
          </figure>
          <figure>
            ${
              shot === ""
                ? "<p>No built screenshot yet.</p>"
                : `<img src="${sketchSrc(shot)}" alt="${escapeHtml(`${section.title} built section`)}" />`
            }
            <figcaption>Built section</figcaption>
          </figure>
        </div>
        ${composite === "" ? "" : `<p><img src="${sketchSrc(composite)}" alt="${escapeHtml(`${section.title} side by side`)}" /></p>`}
        <form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${csrf}" />
          <input type="hidden" name="action" value="blueprint-section-repair" />
          <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
          <label>Dimension
            <select name="dimension">
              <option value="composition">composition</option>
              <option value="spacing">spacing</option>
              <option value="typography">typography</option>
              <option value="lighting">lighting</option>
              <option value="color">color</option>
              <option value="motion">motion</option>
              <option value="responsiveness">responsiveness</option>
            </select>
          </label>
          <label>Targeted correction
            <textarea name="changes" rows="2" placeholder="Say what to change in this section only"></textarea>
          </label>
          <button class="hh-btn hh-btn--secondary" type="submit">Repair this section</button>
        </form>
      </article>`;
    })
    .join("");
  const pending = readPendingTasteRule(projectDir);
  const taste =
    pending === null || pending.correction.note.trim() === ""
      ? ""
      : `<form method="post" action="/approve" data-learn-taste>
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="learn-taste-confirm" />
        <p>Save this verified correction as a DESIGN.md rule? The note is stored as you wrote it.</p>
        <p data-taste-note>${escapeHtml(pending.correction.note)}</p>
        <label><input type="checkbox" name="confirm" value="yes" /> I confirm this DESIGN.md rule</label>
        <button class="hh-btn hh-btn--secondary" type="submit">Save as DESIGN.md rule</button>
      </form>`;
  return `<div class="hh-blueprint-panel" data-blueprint-compare>
      <h3>Blueprint compare</h3>
      ${pause?.reason === "comp-mismatch" ? `<p data-comp-mismatch>${escapeHtml(summary)}</p>` : ""}
      ${latest === undefined ? "" : `<p data-compare-dimensions>Dimensions: ${escapeHtml(formatDimensions(latest.dimensions))}</p>`}
      ${renderSectionRepairReview(projectDir, csrf)}
      ${pairs}
      ${taste}
    </div>`;
}

function renderSectionRepairReview(projectDir: string, csrf: string): string {
  const repair = readSectionRepairLatest(projectDir);
  if (repair === null) return "";
  const statusLine =
    repair.status === "running" || repair.status === "requested"
      ? "Repair in progress"
      : repair.status === "failed"
        ? "Repair failed"
        : repair.status === "repaired"
          ? "Review the repair before you accept or revert."
          : repair.status === "accepted"
            ? "Repair accepted"
            : repair.status === "reverted"
              ? "Repair reverted"
              : "";
  const beforeDims = formatDimensions(repair.before?.dimensions);
  const afterDims = formatDimensions(repair.after?.dimensions);
  const beforeShot = repair.before?.desktopShot ?? "";
  const afterShot = repair.after?.desktopShot ?? "";
  const beforeMobile = repair.before?.mobileShot ?? "";
  const afterMobile = repair.after?.mobileShot ?? "";
  const review =
    repair.status === "repaired"
      ? `<div class="hh-compare-pair" data-repair-before-after="${escapeHtml(repair.sectionId)}">
          <figure>
            ${beforeShot === "" ? "<p>No before picture yet.</p>" : `<img src="${sketchSrc(beforeShot)}" alt="${escapeHtml(`${repair.sectionId} before the repair`)}" />`}
            <figcaption>Before</figcaption>
            ${beforeMobile === "" ? "" : `<img src="${sketchSrc(beforeMobile)}" alt="${escapeHtml(`${repair.sectionId} before the repair on a phone`)}" />`}
            ${beforeDims === "" ? "" : `<p data-repair-before-dimensions>Before dimensions: ${escapeHtml(beforeDims)}</p>`}
          </figure>
          <figure>
            ${afterShot === "" ? "<p>No after picture yet.</p>" : `<img src="${sketchSrc(afterShot)}" alt="${escapeHtml(`${repair.sectionId} after the repair`)}" />`}
            <figcaption>After</figcaption>
            ${afterMobile === "" ? "" : `<img src="${sketchSrc(afterMobile)}" alt="${escapeHtml(`${repair.sectionId} after the repair on a phone`)}" />`}
            ${afterDims === "" ? "" : `<p data-repair-after-dimensions>After dimensions: ${escapeHtml(afterDims)}</p>`}
          </figure>
        </div>
        <form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${csrf}" />
          <input type="hidden" name="action" value="blueprint-section-repair-accept" />
          <input type="hidden" name="repair" value="${escapeHtml(repair.id)}" />
          <button class="hh-btn hh-btn--primary" type="submit">Accept repair</button>
        </form>
        <form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${csrf}" />
          <input type="hidden" name="action" value="blueprint-section-repair-revert" />
          <input type="hidden" name="repair" value="${escapeHtml(repair.id)}" />
          <button class="hh-btn hh-btn--secondary" type="submit">Revert repair</button>
        </form>`
      : "";
  return `<div data-section-repair data-section-repair-status="${escapeHtml(repair.status)}">
      <p data-section-repair-state>${escapeHtml(statusLine)}</p>
      <p>Section ${escapeHtml(repair.sectionId)}, ${escapeHtml(repair.dimension === "" ? "composition" : repair.dimension)}.</p>
      ${repair.reason === undefined || repair.reason === "" ? "" : `<p data-section-repair-reason>${escapeHtml(repair.reason)}</p>`}
      ${review === "" ? "" : reviewRecordingsHtml(readReviewProtocol(projectDir)?.recordings.forward ?? "", readReviewProtocol(projectDir)?.recordings.reverse ?? "")}
      ${review}
    </div>`;
}

function formatDimensions(dimensions: Record<string, string> | undefined): string {
  if (dimensions === undefined) return "";
  return Object.entries(dimensions)
    .map(([name, value]) => `${name} ${value}`)
    .join(", ");
}

function readQueuePause(projectDir: string): { reason?: string } | null {
  const file = path.join(projectDir, ".hitchhiker", "queue.json");
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { pause?: { reason?: string } };
    return raw.pause ?? null;
  } catch {
    return null;
  }
}

function pausedPromptId(projectDir: string): string {
  const file = path.join(projectDir, ".hitchhiker", "queue.json");
  if (!existsSync(file)) return "";
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as {
      items?: Array<{ id?: string; status?: string }>;
    };
    const paused = raw.items?.find((item) => item.status === "paused" && typeof item.id === "string");
    return paused?.id ?? "";
  } catch {
    return "";
  }
}

function listCompareReports(projectDir: string): Array<NonNullable<ReturnType<typeof readBlueprintCompareReport>>> {
  const dir = path.join(projectDir, ".hitchhiker", "qa");
  if (!existsSync(dir)) return [];
  const found: Array<{ report: NonNullable<ReturnType<typeof readBlueprintCompareReport>>; mtime: number }> = [];
  for (const name of readdirSafe(dir)) {
    const match = /^blueprint-compare-(.+)\.json$/.exec(name);
    if (match?.[1] === undefined) continue;
    const report = readBlueprintCompareReport(projectDir, match[1]);
    if (report === null) continue;
    let mtime = 0;
    try {
      mtime = statSync(path.join(dir, name)).mtimeMs;
    } catch {
      mtime = 0;
    }
    found.push({ report, mtime });
  }
  found.sort((left, right) => right.mtime - left.mtime || right.report.promptId.localeCompare(left.report.promptId));
  return found.map((item) => item.report);
}

function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function findBuiltShot(projectDir: string, sectionId: string, promptId = ""): string {
  return findCompareFile(projectDir, sectionId, promptId, `${sectionId}-desktop-shot.png`);
}

function findComposite(projectDir: string, sectionId: string, promptId = ""): string {
  return findCompareFile(projectDir, sectionId, promptId, `${sectionId}-desktop.jpg`);
}

function findCompareFile(projectDir: string, sectionId: string, promptId: string, fileName: string): string {
  if (sectionId === "") return "";
  if (promptId !== "") {
    const preferred = `qa/compare/${promptId}/${fileName}`;
    if (existsSync(path.join(projectDir, preferred))) return preferred;
  }
  const root = path.join(projectDir, "qa", "compare");
  if (!existsSync(root)) return "";
  for (const folder of readdirSafe(root)) {
    const rel = `qa/compare/${folder}/${fileName}`;
    if (existsSync(path.join(projectDir, rel))) return rel;
  }
  return "";
}

function renderVisualIdentity(projectDir: string): string {
  const identity = readVisualIdentity(projectDir);
  if (identity === null || !visualIdentityHolds(projectDir)) {
    return `<div class="hh-blueprint-panel" data-visual-identity>
      <h3>Visual identity</h3>
      <p>The visual identity is written after the hero scene is approved.</p>
    </div>`;
  }
  return `<div class="hh-blueprint-panel hh-identity" data-visual-identity>
      <h3>Visual identity</h3>
      <p data-visual-identity-hash>sha256:${escapeHtml(identity.sha256)}</p>
      <p>Hero: ${escapeHtml(identity.sourceHeroFile)}</p>
      <p>Palette: ${escapeHtml(identity.palette.join(", "))}</p>
      <p>Lighting: ${escapeHtml(identity.lighting)}</p>
      <p>Materials: ${escapeHtml(identity.materials)}</p>
      <p>Camera: ${escapeHtml(identity.camera)}</p>
      <p>Motion: ${escapeHtml(identity.motion)}</p>
      <p>Texture: ${escapeHtml(identity.texture)}</p>
      <p>Contrast: ${escapeHtml(identity.contrast)}</p>
    </div>`;
}

function renderScenes(
  projectDir: string,
  csrf: string,
  token: string,
  doc: ReturnType<typeof readBlueprints>,
): string {
  const quote = estimateSceneBatch(projectDir);
  const hero = doc.sections[0];
  const heroLocked = hero !== undefined && sceneApprovalHolds(projectDir, hero);
  const modeLabel = doc.mode === "cinematic" ? "Cinematic" : doc.mode === "studio" ? "Studio" : "Quick";
  const remaining = remainingSceneBatchAction(projectDir);
  const remainingCount = remaining?.kind === "batch" ? remaining.targets.length : 0;
  const batchLabel = heroLocked
    ? remainingCount > 1
      ? `Draw all remaining sections (${remainingCount})`
      : `Draw ${modeLabel} scenes`
    : "Draw hero options";
  const wait = heroLocked
    ? "Approved scenes stay locked. This mode draws the remaining sections only."
    : "Later sections wait until the hero scene is locked, so that picture can travel as the first reference.";
  const blocks = doc.sections.map((section) => renderSceneSection(projectDir, csrf, token, section, heroLocked)).join("");
  return `<div class="hh-blueprint-panel" data-blueprint-scenes>
      <h3>Scene options</h3>
      <p data-scene-quote>${escapeHtml(sceneCostLine(projectDir, quote.usd, quote.lines))}</p>
      <p>${escapeHtml(wait)}</p>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="scenes-generate" />
        ${spendConfirm(projectDir, "I confirm this spend")}
        ${paidConfirmBox(projectDir)}
        <button class="hh-btn hh-btn--secondary" type="submit">${batchLabel}</button>
      </form>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="scenes-generate" />
        <input type="hidden" name="explore" value="yes" />
        ${spendConfirm(projectDir, "I confirm this spend")}
        ${paidConfirmBox(projectDir)}
        <button class="hh-btn hh-btn--secondary" type="submit">Explore more</button>
      </form>
      ${blocks}
    </div>`;
}

function renderSceneSection(
  projectDir: string,
  csrf: string,
  token: string,
  section: ReturnType<typeof readBlueprints>["sections"][number],
  heroLocked: boolean,
): string {
  const approved = sceneApprovalHolds(projectDir, section);
  const hero = readBlueprints(projectDir).sections[0];
  const waitingOnHero = hero !== undefined && section.id !== hero.id && !heroLocked;
  const status = approved ? "Approved" : section.candidates.length === 0 ? "Waiting" : "Ready to pick";
  const cards = section.candidates
    .map((candidate, index) => {
      const checked = section.approved?.from === candidate.file ? " checked" : "";
      return `<label class="hh-scene-option" data-scene-option="${escapeHtml(candidate.file)}">
        <img src="${sketchSrc(candidate.file)}" alt="${escapeHtml(`${section.title} option ${index + 1}`)}" />
        <span class="hh-scene-option__pick">
          <input type="radio" name="candidate" value="${escapeHtml(candidate.file)}"${checked} />
          Option ${index + 1}
        </span>
      </label>`;
    })
    .join("");
  const quote = waitingOnHero ? null : estimateSceneBatch(projectDir, section.id);
  const exploreQuote = waitingOnHero ? null : estimateSceneBatch(projectDir, section.id, true);
  const draw = waitingOnHero
    ? `<p>Lock the hero scene before drawing this section.</p>`
    : `<form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="scenes-generate" />
        <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
        <p>${escapeHtml(sceneCostLine(projectDir, quote?.usd ?? 0, quote?.lines ?? []))}</p>
        ${spendConfirm(projectDir, "I confirm this section spend")}
        ${paidConfirmBox(projectDir)}
        <button class="hh-btn hh-btn--secondary" type="submit">Draw this section</button>
      </form>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="scenes-generate" />
        <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
        <input type="hidden" name="explore" value="yes" />
        <p>${escapeHtml(sceneCostLine(projectDir, exploreQuote?.usd ?? 0, exploreQuote?.lines ?? []))}</p>
        ${spendConfirm(projectDir, "I confirm this section spend")}
        ${paidConfirmBox(projectDir)}
        <button class="hh-btn hh-btn--secondary" type="submit">Explore more</button>
      </form>`;
  const upload = `/api/blueprint-upload?csrf=${encodeURIComponent(token)}&kind=scene&section=${encodeURIComponent(section.id)}`;
  return `<article class="hh-blueprint-card" data-scene-section="${escapeHtml(section.id)}">
      <div class="hh-blueprint-card__head">
        <h4>${escapeHtml(section.title)}</h4>
        <p class="hh-blueprint-status" data-scene-status>${escapeHtml(status)}</p>
      </div>
      ${draw}
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="scene-approve" />
        <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
        <div class="hh-scene-options">${cards}</div>
        <button class="hh-btn hh-btn--primary" type="submit"${section.candidates.length === 0 ? " disabled" : ""}>Use this scene</button>
      </form>
      ${
        (section.history ?? []).length === 0
          ? ""
          : `<form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="scene-revert" />
        <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
        <button class="hh-btn hh-btn--secondary" type="submit">Revert to previous version</button>
      </form>`
      }
      ${renderTweakPreview(csrf, section)}
      ${renderSceneTweak(projectDir, csrf, section)}
      <form method="post" action="${escapeHtml(upload)}" enctype="multipart/form-data">
        <label>Upload my own
          <input type="file" name="file" accept="image/png,image/jpeg,image/webp" />
        </label>
        <p>Import a hand-made Grok Imagine picture for this section. $0. This import calls no provider.</p>
        <button class="hh-btn hh-btn--secondary" type="submit">Upload scene</button>
      </form>
      ${approved ? renderProductionLayers(projectDir, csrf, token, section.id) : ""}
    </article>`;
}

function renderProductionLayers(projectDir: string, csrf: string, token: string, sectionId: string): string {
  const layers = ensureBlueprintLayers(projectDir);
  const plan = layers.sections.find((section) => section.sectionId === sectionId);
  const glass = plan?.glassPanels.enabled === true;
  const shader = plan?.shader.enabled === true;
  const ambient = plan?.ambientVideo.enabled === true;
  const glb = plan?.threeD.glbFile ?? "";
  const ambientFile = plan?.ambientVideo.file ?? "";
  const upload = `/api/blueprint-upload?csrf=${encodeURIComponent(token)}&kind=glb&section=${encodeURIComponent(sectionId)}`;
  const cost = isGuidedSampleProject(projectDir)
    ? "$0, no credentials required"
    : paidApiOptedIn(projectDir)
      ? "Estimated API cost applies only after you choose paid API generation."
      : "$0 API cost (Grok subscription)";
  return `<details class="hh-production-layers" data-production-layers="${escapeHtml(sectionId)}">
        <summary>Production layers</summary>
        <p>Optional. Defaults keep live HTML, CSS, and GSAP. Blueprint pictures stay visual truth, not page assets.</p>
        <form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${csrf}" />
          <input type="hidden" name="action" value="blueprint-layers" />
          <input type="hidden" name="section" value="${escapeHtml(sectionId)}" />
          <label><input type="checkbox" name="glass" value="yes"${glass ? " checked" : ""} /> Glass panels</label>
          <label><input type="checkbox" name="shader" value="yes"${shader ? " checked" : ""} /> Shader with CSS fallback</label>
          <label><input type="checkbox" name="ambient" value="yes"${ambient ? " checked" : ""} /> Ambient video</label>
          <p>${escapeHtml(cost)}</p>
          ${spendConfirm(projectDir, "I confirm this ambient spend")}
          ${paidConfirmBox(projectDir)}
          <button class="hh-btn hh-btn--secondary" type="submit">Save layers</button>
        </form>
        ${ambientFile === "" ? "" : `<p data-ambient-file="${escapeHtml(ambientFile)}">Ambient clip: ${escapeHtml(ambientFile)}</p>`}
        ${glb === "" ? "" : `<p data-glb-file="${escapeHtml(glb)}">GLB: ${escapeHtml(glb)}</p>`}
        <form method="post" action="${escapeHtml(upload)}" enctype="multipart/form-data">
          <label>Upload a GLB model
            <input type="file" name="file" accept=".glb,model/gltf-binary" />
          </label>
          <button class="hh-btn hh-btn--secondary" type="submit">Upload GLB</button>
        </form>
      </details>`;
}

function renderSceneTweak(
  projectDir: string,
  csrf: string,
  section: ReturnType<typeof readBlueprints>["sections"][number],
): string {
  const empty = section.candidates.length === 0;
  const preferred = section.approved?.from ?? section.candidates[section.candidates.length - 1]?.file ?? "";
  const picks = section.candidates
    .map((candidate, index) => {
      const checked = candidate.file === preferred ? " checked" : "";
      return `<label class="hh-blueprint-pick" data-tweak-option="${escapeHtml(candidate.file)}">
        <img src="${sketchSrc(candidate.file)}" alt="${escapeHtml(`${section.title} option ${index + 1}`)}" />
        <input type="radio" name="candidate" value="${escapeHtml(candidate.file)}"${checked}${empty ? " disabled" : ""} />
        Option ${index + 1}
      </label>`;
    })
    .join("");
  const hint = empty
    ? `<p data-tweak-hint>Draw or upload a scene option first. Then pick a picture and say what to change.</p>`
    : "";
  return `<form class="hh-blueprint-tweak" method="post" action="/approve" data-scene-tweak="${escapeHtml(section.id)}">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="scene-tweak" />
        <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
        ${hint}
        <fieldset class="hh-blueprint-picks"${empty ? " disabled" : ""}>
          <legend>Pick a scene to tweak</legend>
          ${picks === "" ? "<p>No scene options yet.</p>" : picks}
        </fieldset>
        <label>Describe the change
          <textarea name="changes" rows="3" placeholder="Describe what to change, e.g. warmer rim light and cleaner headline space"${empty ? " disabled" : ""}></textarea>
        </label>
        <p>${escapeHtml(tweakCostLine(projectDir))}</p>
        ${
          isGuidedSampleProject(projectDir)
            ? ""
            : `<label><input type="checkbox" name="confirm" value="yes"${empty ? " disabled" : ""} /> I confirm this tweak spend</label>`
        }
        ${paidConfirmBox(projectDir, empty)}
        <button class="hh-btn hh-btn--secondary" type="submit"${empty ? " disabled" : ""}>Tweak this option</button>
      </form>`;
}

function renderTweakPreview(
  csrf: string,
  section: ReturnType<typeof readBlueprints>["sections"][number],
): string {
  const tweaked = [...section.candidates].reverse().find((candidate) => (candidate.parentFile ?? "") !== "");
  if (tweaked === undefined || tweaked.parentFile === undefined) return "";
  const note = tweaked.editNote?.trim() === "" || tweaked.editNote === undefined ? "No edit note saved." : tweaked.editNote;
  return `<div class="hh-tweak-preview" data-tweak-preview="${escapeHtml(section.id)}">
        <h5>Before and after</h5>
        <div class="hh-tweak-preview__pair">
          <figure>
            <img src="${sketchSrc(tweaked.parentFile)}" alt="${escapeHtml(`${section.title} before the tweak`)}" />
            <figcaption>Before</figcaption>
          </figure>
          <figure>
            <img src="${sketchSrc(tweaked.file)}" alt="${escapeHtml(`${section.title} after the tweak`)}" />
            <figcaption>After</figcaption>
          </figure>
        </div>
        <p data-tweak-note>${escapeHtml(note)}</p>
        <form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${csrf}" />
          <input type="hidden" name="action" value="scene-approve" />
          <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
          <input type="hidden" name="candidate" value="${escapeHtml(tweaked.file)}" />
          <button class="hh-btn hh-btn--primary" type="submit">Use this scene</button>
        </form>
      </div>`;
}

function renderSeams(projectDir: string, csrf: string, token: string, doc: ReturnType<typeof readBlueprints>): string {
  if (doc.seams.length === 0) return "";
  const quote = estimateTransitionBatch(projectDir);
  const blocks = doc.seams.map((seam) => renderSeam(projectDir, csrf, token, seam)).join("");
  return `<div class="hh-blueprint-panel" data-blueprint-seams>
      <h3>Transition options</h3>
      <p data-transition-quote>${escapeHtml(sceneCostLine(projectDir, quote.usd, quote.lines))}</p>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="transitions-generate" />
        <label>Resolution
          <select name="resolution">
            <option value="480p"${doc.transitionResolution === "480p" ? " selected" : ""}>480p</option>
            <option value="720p"${doc.transitionResolution === "720p" ? " selected" : ""}>720p</option>
          </select>
        </label>
        ${spendConfirm(projectDir, "I confirm this spend")}
        ${paidConfirmBox(projectDir)}
        <button class="hh-btn hh-btn--secondary" type="submit">${escapeHtml(remainingSeamBatchLabel(projectDir, doc.mode))}</button>
      </form>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="transitions-generate" />
        <input type="hidden" name="explore" value="yes" />
        ${spendConfirm(projectDir, "I confirm this spend")}
        ${paidConfirmBox(projectDir)}
        <button class="hh-btn hh-btn--secondary" type="submit">Explore more transitions</button>
      </form>
      ${blocks}
    </div>`;
}

function renderSeam(
  projectDir: string,
  csrf: string,
  token: string,
  seam: ReturnType<typeof readBlueprints>["seams"][number],
): string {
  const approved = seamApprovalHolds(projectDir, seam);
  const status = approved ? (seam.approved?.kind === "handover" ? "Handover" : "Approved") : seam.candidates.length === 0 ? "Waiting" : "Ready to pick";
  const cards = seam.candidates
    .map(
      (candidate, index) => `<label class="hh-seam-option" data-transition-option="${escapeHtml(candidate.file)}">
        <video src="${sketchSrc(candidate.file)}" controls muted playsinline></video>
        <span class="hh-scene-option__pick">
          <input type="radio" name="candidate" value="${escapeHtml(candidate.file)}" />
          Option ${index + 1}
        </span>
      </label>`,
    )
    .join("");
  return `<article class="hh-blueprint-card" data-seam="${escapeHtml(`${seam.from}-${seam.to}`)}">
      <div class="hh-blueprint-card__head">
        <h4>${escapeHtml(seam.from)} to ${escapeHtml(seam.to)}</h4>
        <p class="hh-blueprint-status" data-seam-status>${escapeHtml(status)}</p>
      </div>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="transitions-generate" />
        <input type="hidden" name="from" value="${escapeHtml(seam.from)}" />
        <input type="hidden" name="to" value="${escapeHtml(seam.to)}" />
        <p>${escapeHtml(seamCostLine(projectDir, seam.from, seam.to))}</p>
        ${spendConfirm(projectDir, "I confirm this seam spend")}
        ${paidConfirmBox(projectDir)}
        <button class="hh-btn hh-btn--secondary" type="submit">Draw this seam</button>
      </form>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="transitions-generate" />
        <input type="hidden" name="from" value="${escapeHtml(seam.from)}" />
        <input type="hidden" name="to" value="${escapeHtml(seam.to)}" />
        <input type="hidden" name="explore" value="yes" />
        <p>${escapeHtml(seamCostLine(projectDir, seam.from, seam.to, true))}</p>
        ${spendConfirm(projectDir, "I confirm this seam spend")}
        ${paidConfirmBox(projectDir)}
        <button class="hh-btn hh-btn--secondary" type="submit">Explore more</button>
      </form>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="transition-approve" />
        <input type="hidden" name="from" value="${escapeHtml(seam.from)}" />
        <input type="hidden" name="to" value="${escapeHtml(seam.to)}" />
        <div class="hh-seam-options">${cards}</div>
        <button class="hh-btn hh-btn--primary" type="submit"${seam.candidates.length === 0 ? " disabled" : ""}>Use this transition</button>
      </form>
      ${
        (seam.history ?? []).length === 0
          ? ""
          : `<form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="seam-revert" />
        <input type="hidden" name="from" value="${escapeHtml(seam.from)}" />
        <input type="hidden" name="to" value="${escapeHtml(seam.to)}" />
        <button class="hh-btn hh-btn--secondary" type="submit">Revert to previous version</button>
      </form>`
      }
      ${
        readBlueprints(projectDir).transitionMotion.mode === "per-seam"
          ? `<form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="seam-motion" />
        <input type="hidden" name="from" value="${escapeHtml(seam.from)}" />
        <input type="hidden" name="to" value="${escapeHtml(seam.to)}" />
        <label>Seam preset
          <select name="preset">
            ${TRANSITION_PRESETS.map(
              (preset) =>
                `<option value="${escapeHtml(preset.id)}"${seam.motion?.preset === preset.id ? " selected" : ""}>${escapeHtml(preset.label)}</option>`,
            ).join("")}
            <option value="custom"${seam.motion?.preset === "custom" ? " selected" : ""}>Custom transition description</option>
          </select>
        </label>
        <label>Custom transition description
          <input type="text" name="custom" value="${escapeHtml(seam.motion?.custom ?? "")}" />
        </label>
        <button class="hh-btn hh-btn--secondary" type="submit">Save seam motion</button>
      </form>`
          : ""
      }
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="transition-prompt" />
        <input type="hidden" name="from" value="${escapeHtml(seam.from)}" />
        <input type="hidden" name="to" value="${escapeHtml(seam.to)}" />
        <label>Motion <input type="text" name="changes" value="${escapeHtml(seam.prompt)}" /></label>
        <button class="hh-btn hh-btn--secondary" type="submit">Save motion</button>
      </form>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="transition-fallback" />
        <input type="hidden" name="from" value="${escapeHtml(seam.from)}" />
        <input type="hidden" name="to" value="${escapeHtml(seam.to)}" />
        <button class="hh-btn hh-btn--secondary" type="submit">Use a designed handover</button>
      </form>
      <form method="post" action="${escapeHtml(`/api/blueprint-upload?csrf=${encodeURIComponent(token)}&kind=transition&from=${encodeURIComponent(seam.from)}&to=${encodeURIComponent(seam.to)}`)}" enctype="multipart/form-data">
        <label>Import a hand-made transition clip
          <input type="file" name="file" accept="video/mp4,.mp4" />
        </label>
        <p>Bring your own clip for this transition. $0. This import calls no provider. Approve it the same way as a drawn option.</p>
        <button class="hh-btn hh-btn--secondary" type="submit">Upload clip</button>
      </form>
    </article>`;
}

function renderExport(projectDir: string, csrf: string): string {
  const ready = blueprintsReadyForExport(projectDir);
  const exported = existsSync(path.join(projectDir, "spec", "SPEC.md"));
  const view = readSiteBuildView(projectDir);
  const buildLabel = view.olderRevision || view.nextLabel === "Rebuild" ? "Rebuild" : "Build my website";
  const canBuild = ready && view.canBuild;
  const missing =
    view.missingApprovals.length === 0
      ? ""
      : `<p data-missing-approval>${escapeHtml(view.missingApprovals[0] ?? "")}</p>`;
  return `<div class="hh-blueprint-panel" data-blueprint-export>
      <h3>Grok Build package</h3>
      <p>${exported ? "spec/SPEC.md is written." : ready ? "Every scene and seam is locked." : "Lock every scene and seam first."}</p>
      ${missing}
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="blueprint-export" />
        <button class="hh-btn hh-btn--primary" type="submit"${ready ? "" : " disabled"}>Export the build package</button>
      </form>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="blueprint-build" />
        <button class="hh-btn hh-btn--primary" type="submit"${canBuild ? "" : " disabled"}>${escapeHtml(buildLabel)}</button>
      </form>
      ${renderLivePreview(projectDir)}
    </div>`;
}

function providerStatusLine(projectDir: string): string {
  const file = path.join(projectDir, ".hitchhiker", "assets", "media.json");
  let browser = "off";
  let api = "off";
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { api?: unknown; browser?: unknown };
    if (raw.browser === true) browser = "on";
    if (raw.api === true) api = "opted in";
  } catch {
    // Default connection stays on the signed-in CLI.
  }
  if (isGuidedSampleProject(projectDir)) {
    return "Provider: guided sample stills. Paid API off. No credentials required.";
  }
  return `Provider: signed-in Grok CLI; browser handoff ${browser}; paid API ${api}. ${imagineConnectionLine(projectDir)}`;
}

function imagineConnectionLine(projectDir: string): string {
  const file = path.join(projectDir, ".hitchhiker", "assets", "media.json");
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { api?: unknown; browser?: unknown };
    if (raw.api === true && raw.browser === true) {
      return "Signed-in Grok CLI first, then browser Imagine if the CLI is not attached. Paid API generation stays off until you choose it separately. Last-frame pins need the paid API.";
    }
    if (raw.api === true) {
      return "Signed-in Grok CLI. Paid API generation stays off until you choose it separately. Last-frame pins need the paid API.";
    }
    if (raw.browser === true) {
      return "Signed-in Grok CLI first, then browser Imagine. Last-frame pins stay off. Paid API generation stays off.";
    }
  } catch {
    // Default connection stays on the signed-in CLI.
  }
  return "Signed-in Grok CLI. Last-frame pins stay off. Paid API generation stays off until you choose it.";
}

function spendConfirm(projectDir: string, label: string): string {
  if (isGuidedSampleProject(projectDir)) return "";
  return `<label><input type="checkbox" name="confirm" value="yes" /> ${label}</label>`;
}

function paidConfirmBox(projectDir: string, disabled = false): string {
  if (isGuidedSampleProject(projectDir) || !paidApiOptedIn(projectDir)) return "";
  return `<label><input type="checkbox" name="paidConfirm" value="yes"${disabled ? " disabled" : ""} /> I confirm this paid API spend</label>`;
}

function renderPaidChoice(projectDir: string, csrf: string): string {
  if (!paidApiOptedIn(projectDir)) return "";
  return `<div class="hh-blueprint-paid" data-paid-choice>
        <p>Paid API generation stays off until you choose it separately. That choice is a new confirmation.</p>
        <form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${csrf}" />
          <input type="hidden" name="action" value="blueprint-paid" />
          <label><input type="checkbox" name="paidConfirm" value="yes" /> I confirm this paid API spend</label>
          <button class="hh-btn hh-btn--secondary" type="submit">Draw with paid API</button>
        </form>
      </div>`;
}

function guidedSampleCost(projectDir: string, paid: boolean, usd: number): string {
  if (isGuidedSampleProject(projectDir)) return "$0, no credentials required";
  return paid ? `Estimated API cost: $${usd.toFixed(2)}` : "$0 API cost (Grok subscription)";
}

function sceneCostLine(projectDir: string, usd: number, lines: readonly string[]): string {
  if (isGuidedSampleProject(projectDir)) return "$0, no credentials required";
  if (paidApiOptedIn(projectDir)) {
    return `Estimated API cost: $${usd.toFixed(2)}. ${lines.join(" ")}`;
  }
  return "$0 API cost (Grok subscription)";
}

function tweakCostLine(projectDir: string): string {
  if (isGuidedSampleProject(projectDir)) return "$0, no credentials required";
  if (paidApiOptedIn(projectDir)) return "Estimated API cost applies. Confirm before Imagine draws.";
  return "$0 API cost (Grok subscription)";
}

function seamCostLine(projectDir: string, from: string, to: string, explore = false): string {
  if (isGuidedSampleProject(projectDir)) return "$0, no credentials required";
  if (paidApiOptedIn(projectDir)) {
    const quote = estimateTransitionBatch(projectDir, undefined, explore, from, to);
    return `Estimated API cost: $${quote.usd.toFixed(2)}. ${quote.lines.join(" ")}`;
  }
  return "$0 API cost (Grok subscription)";
}

function remainingSeamBatchLabel(projectDir: string, mode: string): string {
  const remaining = remainingSeamBatchAction(projectDir);
  const count = remaining?.kind === "batch" ? remaining.targets.length : 0;
  if (count > 1) return `Draw all remaining transitions (${count})`;
  return `Draw ${mode === "cinematic" ? "Cinematic" : mode === "studio" ? "Studio" : "Quick"} transitions`;
}

function sketchSrc(rel: string): string {
  return escapeHtml(`/desk/sketch?file=${encodeURIComponent(rel)}`);
}
