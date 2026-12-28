/**
 * Desk panel for owner references, the section lineup, scene options,
 * transition options, and the Grok Build export. Nothing is approved
 * until the owner picks.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  blueprintsReadyForExport,
  designLockMatches,
  ensureSectionLineup,
  estimateSceneBatch,
  estimateTransitionBatch,
  listOwnerReferences,
  plannedBlueprintOutputs,
  readBlueprints,
  sceneApprovalHolds,
  seamApprovalHolds,
  syncBlueprintLineup,
} from "@hitchhiker/engine";
import { escapeHtml } from "../card.ts";

export function renderBlueprintDesk(projectDir: string, token: string): string {
  if (!designLockMatches(projectDir)) return "";
  ensureSectionLineup(projectDir);
  const doc = syncBlueprintLineup(projectDir);
  const csrf = escapeHtml(token);
  return `<section data-blueprint-desk>
      <h2>Scene and transition blueprints</h2>
      <p>Imagine draws scene options for each section, then motion between locked scenes. You pick. Nothing is approved for you. The pictures are blueprints for the build, not page images.</p>
      <p data-imagine-connection>${escapeHtml(imagineConnectionLine(projectDir))}</p>
      ${renderReferences(projectDir, csrf, token)}
      ${renderLineup(projectDir, csrf)}
      ${renderScenes(projectDir, csrf, token, doc)}
      ${renderSeams(projectDir, csrf, doc)}
      ${renderExport(projectDir, csrf)}
    </section>`;
}

function renderReferences(projectDir: string, csrf: string, token: string): string {
  const rows = listOwnerReferences(projectDir)
    .map(
      (row) =>
        `<li data-owner-ref="${escapeHtml(row.id)}"><img src="${sketchSrc(row.file)}" alt="${escapeHtml(row.id)}" /> ${escapeHtml(row.file)} (${escapeHtml(row.role)})${row.notes === "" ? "" : ` ${escapeHtml(row.notes)}`}</li>`,
    )
    .join("");
  const upload = `/api/blueprint-upload?csrf=${encodeURIComponent(token)}&kind=reference`;
  return `<div data-blueprint-refs>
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
      (section) => `<li data-lineup-section="${escapeHtml(section.id)}">
        <strong>${escapeHtml(section.title)}</strong> (${escapeHtml(section.id)})
        <form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${csrf}" />
          <input type="hidden" name="action" value="lineup-move" />
          <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
          <button class="hh-btn hh-btn--secondary" type="submit" name="direction" value="up">Up</button>
          <button class="hh-btn hh-btn--secondary" type="submit" name="direction" value="down">Down</button>
        </form>
        <form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${csrf}" />
          <input type="hidden" name="action" value="lineup-update" />
          <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
          <label>Title <input type="text" name="title" value="${escapeHtml(section.title)}" /></label>
          <label>Purpose <input type="text" name="purpose" value="${escapeHtml(section.purpose)}" /></label>
          <button class="hh-btn hh-btn--secondary" type="submit">Save section</button>
        </form>
        <form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${csrf}" />
          <input type="hidden" name="action" value="lineup-remove" />
          <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
          <button class="hh-btn hh-btn--secondary" type="submit">Remove section</button>
        </form>
      </li>`,
    )
    .join("");
  return `<div data-blueprint-lineup>
      <h3>Section lineup</h3>
      <p>Order is the scroll order. The first section is the hero. Edit sections.md, or change the list here.</p>
      <ol>${items}</ol>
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

function renderScenes(
  projectDir: string,
  csrf: string,
  token: string,
  doc: ReturnType<typeof readBlueprints>,
): string {
  const quote = estimateSceneBatch(projectDir);
  const planned = plannedBlueprintOutputs(projectDir);
  const hero = doc.sections[0];
  const heroLocked = hero !== undefined && sceneApprovalHolds(projectDir, hero);
  const batchLabel = heroLocked ? "Quick Preview" : "Draw hero options";
  const wait = heroLocked
    ? "Approved scenes stay locked. Quick Preview draws the remaining sections only."
    : "Later sections wait until the hero scene is locked, so that picture can travel as the first reference.";
  const blocks = doc.sections.map((section) => renderSceneSection(projectDir, csrf, token, section, heroLocked)).join("");
  return `<div data-blueprint-scenes>
      <h3>Scene options</h3>
      <p data-scene-quote>About $${quote.usd.toFixed(2)} for this scene batch. ${escapeHtml(quote.lines.join(" "))}</p>
      <p data-preview-plan>Quick Preview plans ${planned.total} outputs for this lineup. Explore more keeps the full option set.</p>
      <p>${escapeHtml(wait)}</p>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="scenes-generate" />
        <label><input type="checkbox" name="confirm" value="yes" /> I confirm this spend</label>
        <button class="hh-btn hh-btn--primary" type="submit">${batchLabel}</button>
      </form>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="scenes-generate" />
        <input type="hidden" name="explore" value="yes" />
        <label><input type="checkbox" name="confirm" value="yes" /> I confirm this spend</label>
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
      return `<label data-scene-option="${escapeHtml(candidate.file)}">
        <img src="${sketchSrc(candidate.file)}" alt="${escapeHtml(`${section.title} option ${index + 1}`)}" />
        <input type="radio" name="candidate" value="${escapeHtml(candidate.file)}"${checked} />
        Option ${index + 1}
      </label>`;
    })
    .join("");
  const quote = waitingOnHero ? null : estimateSceneBatch(projectDir, section.id);
  const draw = waitingOnHero
    ? `<p>Lock the hero scene before drawing this section.</p>`
    : `<form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="scenes-generate" />
        <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
        <p>About $${(quote?.usd ?? 0).toFixed(2)} to draw this section.</p>
        <label><input type="checkbox" name="confirm" value="yes" /> I confirm this section spend</label>
        <button class="hh-btn hh-btn--secondary" type="submit">Draw this section</button>
      </form>`;
  const upload = `/api/blueprint-upload?csrf=${encodeURIComponent(token)}&kind=scene&section=${encodeURIComponent(section.id)}`;
  return `<article data-scene-section="${escapeHtml(section.id)}">
      <h4>${escapeHtml(section.title)}</h4>
      <p data-scene-status>${escapeHtml(status)}</p>
      ${draw}
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="scene-approve" />
        <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
        ${cards}
        <button class="hh-btn hh-btn--primary" type="submit"${section.candidates.length === 0 ? " disabled" : ""}>Use this scene</button>
      </form>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="scene-tweak" />
        <input type="hidden" name="section" value="${escapeHtml(section.id)}" />
        <label>Option path <input type="text" name="candidate" /></label>
        <label>Change <input type="text" name="changes" /></label>
        <label><input type="checkbox" name="confirm" value="yes" /> I confirm this tweak spend</label>
        <button class="hh-btn hh-btn--secondary" type="submit">Tweak this option</button>
      </form>
      <form method="post" action="${escapeHtml(upload)}" enctype="multipart/form-data">
        <label>Upload my own
          <input type="file" name="file" accept="image/png,image/jpeg,image/webp" />
        </label>
        <button class="hh-btn hh-btn--secondary" type="submit">Upload scene</button>
      </form>
    </article>`;
}

function renderSeams(projectDir: string, csrf: string, doc: ReturnType<typeof readBlueprints>): string {
  if (doc.seams.length === 0) return "";
  const quote = estimateTransitionBatch(projectDir);
  const blocks = doc.seams.map((seam) => renderSeam(projectDir, csrf, seam)).join("");
  return `<div data-blueprint-seams>
      <h3>Transition options</h3>
      <p data-transition-quote>About $${quote.usd.toFixed(2)} for this transition batch. ${escapeHtml(quote.lines.join(" "))}</p>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="transitions-generate" />
        <label>Resolution
          <select name="resolution">
            <option value="480p"${doc.transitionResolution === "480p" ? " selected" : ""}>480p</option>
            <option value="720p"${doc.transitionResolution === "720p" ? " selected" : ""}>720p</option>
          </select>
        </label>
        <label><input type="checkbox" name="confirm" value="yes" /> I confirm this spend</label>
        <button class="hh-btn hh-btn--primary" type="submit">Quick Preview transitions</button>
      </form>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="transitions-generate" />
        <input type="hidden" name="explore" value="yes" />
        <label><input type="checkbox" name="confirm" value="yes" /> I confirm this spend</label>
        <button class="hh-btn hh-btn--secondary" type="submit">Explore more transitions</button>
      </form>
      ${blocks}
    </div>`;
}

function renderSeam(
  projectDir: string,
  csrf: string,
  seam: ReturnType<typeof readBlueprints>["seams"][number],
): string {
  const approved = seamApprovalHolds(projectDir, seam);
  const status = approved ? (seam.approved?.kind === "handover" ? "Handover" : "Approved") : seam.candidates.length === 0 ? "Waiting" : "Ready to pick";
  const cards = seam.candidates
    .map(
      (candidate, index) => `<label data-transition-option="${escapeHtml(candidate.file)}">
        <video src="${sketchSrc(candidate.file)}" controls muted playsinline></video>
        <input type="radio" name="candidate" value="${escapeHtml(candidate.file)}" />
        Option ${index + 1}
      </label>`,
    )
    .join("");
  return `<article data-seam="${escapeHtml(`${seam.from}-${seam.to}`)}">
      <h4>${escapeHtml(seam.from)} to ${escapeHtml(seam.to)}</h4>
      <p data-seam-status>${escapeHtml(status)}</p>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="transitions-generate" />
        <input type="hidden" name="from" value="${escapeHtml(seam.from)}" />
        <input type="hidden" name="to" value="${escapeHtml(seam.to)}" />
        <label><input type="checkbox" name="confirm" value="yes" /> I confirm this seam spend</label>
        <button class="hh-btn hh-btn--secondary" type="submit">Draw this seam</button>
      </form>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="transition-approve" />
        <input type="hidden" name="from" value="${escapeHtml(seam.from)}" />
        <input type="hidden" name="to" value="${escapeHtml(seam.to)}" />
        ${cards}
        <button class="hh-btn hh-btn--primary" type="submit"${seam.candidates.length === 0 ? " disabled" : ""}>Use this transition</button>
      </form>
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
    </article>`;
}

function renderExport(projectDir: string, csrf: string): string {
  const ready = blueprintsReadyForExport(projectDir);
  const exported = existsSync(path.join(projectDir, "spec", "SPEC.md"));
  return `<div data-blueprint-export>
      <h3>Grok Build package</h3>
      <p>${exported ? "spec/SPEC.md is written." : ready ? "Every scene and seam is locked." : "Lock every scene and seam first."}</p>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="blueprint-export" />
        <button class="hh-btn hh-btn--primary" type="submit"${ready ? "" : " disabled"}>Export the build package</button>
      </form>
      <form method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}" />
        <input type="hidden" name="action" value="blueprint-build" />
        <button class="hh-btn hh-btn--primary" type="submit"${ready ? "" : " disabled"}>Build my website</button>
      </form>
    </div>`;
}

function imagineConnectionLine(projectDir: string): string {
  const file = path.join(projectDir, ".hitchhiker", "assets", "media.json");
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { api?: unknown; browser?: unknown };
    if (raw.api === true && raw.browser === true) {
      return "Signed-in Grok CLI first, then browser Imagine. Paid API generation is on only if those connections cannot run. Last-frame pins need the paid API.";
    }
    if (raw.api === true) {
      return "Signed-in Grok CLI first. Paid API generation is on only if the CLI cannot run. Last-frame pins need the paid API.";
    }
    if (raw.browser === true) {
      return "Signed-in Grok CLI first, then browser Imagine. Last-frame pins stay off. Paid API generation stays off.";
    }
  } catch {
    // Default connection stays on the signed-in CLI.
  }
  return "Signed-in Grok CLI. Last-frame pins stay off. Paid API generation stays off until you choose it.";
}

function sketchSrc(rel: string): string {
  return escapeHtml(`/desk/sketch?file=${encodeURIComponent(rel)}`);
}
