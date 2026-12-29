/**
 * Approve, brand, and dashboard copy for a drafted Site Brief.
 * The shell stays in the desk routes. This file is the panel body only.
 */
import { escapeHtml } from "../card.ts";
import { artDirectionNoteHtml } from "../art-direction-note.ts";
import type { BriefDeskView, CoverageRow } from "@hitchhiker/engine";

export interface ApproveCoverage {
  rows: readonly CoverageRow[];
  message: string;
}

function brandPanel(markdown: string): string {
  if (markdown.trim() === "") return "";
  return `<section data-brand-kit>
        <h2>Brand kit</h2>
        <pre>${escapeHtml(markdown)}</pre>
      </section>`;
}

function coverageCount(rows: readonly { covered: boolean }[]): string {
  const covered = rows.filter((row) => row.covered).length;
  return `Plan coverage: ${covered} of ${rows.length} pages and features covered`;
}

function coverageTable(coverage: ApproveCoverage | undefined): string {
  if (coverage === undefined || coverage.rows.length === 0) return "";
  const count = coverageCount(coverage.rows);
  const rows = coverage.rows
    .map((row) => {
      const prompts = row.promptIds.length > 0 ? row.promptIds.join(", ") : row.covered ? "Listed" : "None";
      const status = row.covered ? "Covered" : "Uncovered";
      return `<tr data-coverage-id="${escapeHtml(row.id)}" data-covered="${row.covered ? "yes" : "no"}">
        <td>${escapeHtml(row.label)}</td>
        <td>${escapeHtml(prompts)}</td>
        <td>${status}</td>
      </tr>`;
    })
    .join("\n");
  const blocked = coverage.rows.some((row) => !row.covered);
  const note = blocked
    ? `<p>Approve stays off until every row is covered.</p>${coverage.message === "" ? "" : `<p data-plan-coverage-note>${escapeHtml(coverage.message)}</p>`}`
    : "";
  return `<table class="hh-table" data-plan-coverage>
      <caption>${escapeHtml(count)}</caption>
      <thead><tr><th>Item</th><th>Prompts</th><th>Status</th></tr></thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
    <p data-plan-coverage-count>${escapeHtml(count)}</p>
    ${note}`;
}

function nextAction(stage: ApproveStage, desk: BriefDeskView): string {
  if (desk.draft === null || desk.buildStarted || desk.planApproved) return "";
  if (stage === "planning") return `<p data-next-action>Drafting the plan</p>`;
  if (stage === "brief") return `<p data-next-action>Draft the plan</p>`;
  return "";
}

function approveDisabled(stage: ApproveStage, coverage: ApproveCoverage | undefined): boolean {
  if (stage === "planning") return true;
  return stage === "plan" && coverage !== undefined && coverage.rows.some((row) => !row.covered);
}

function retryForm(token: string): string {
  return `<form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${escapeHtml(token)}" />
          <input type="hidden" name="action" value="retry" />
          <button class="hh-btn hh-btn--secondary" type="submit">Retry</button>
        </form>`;
}

export type ApproveStage = "brief" | "planning" | "plan";

export function approveMain(
  token: string,
  desk: BriefDeskView,
  changeError = "",
  coverage?: ApproveCoverage,
  confirmError = "",
  brandMarkdown = "",
  stage: ApproveStage = "brief",
  stageHtml = "",
  artDirection: "none" | "" = "",
): string {
  if (desk.status === "drafting") {
    const prior =
      desk.error === ""
        ? ""
        : `<p data-brief-error role="alert">${escapeHtml(desk.error)}</p>`;
    return `<div class="hh-empty hh-rise hh-rise--2">
        <h1 class="hh-empty__title">Drafting the Site Brief</h1>
        <p data-guide-reading>Drafting the Site Brief · 0s</p>
        ${prior}
      </div>`;
  }
  if (desk.draft === null) {
    return `<div class="hh-empty hh-rise hh-rise--2">
        <h1 class="hh-empty__title">Draft the Site Brief</h1>
        <p>The questions on this desk are finished. Draft the brief from the interview.</p>
      </div>`;
  }
  const started = desk.buildStarted ? `<p data-build-status>The build is started.</p>` : "";
  const progress =
    desk.status === "revising"
      ? `<p data-brief-progress>Reading the change · 0s</p>`
      : `<p data-brief-progress hidden></p>`;
  const same = desk.note === "" ? "" : `<p data-brief-note>${escapeHtml(desk.note)}</p>`;
  const coverageError = desk.error.startsWith("These requirements have no build task");
  const failure =
    desk.error === ""
      ? ""
      : `<p data-brief-error${coverageError ? " data-plan-coverage" : ""} role="alert">${escapeHtml(desk.error)}</p>
        ${retryForm(token)}`;
  const fallback =
    desk.fallback
      ? `<p data-brief-fallback role="status">This brief is filled from the interview. A model draft has not replaced it.</p>
        ${desk.error === "" ? retryForm(token) : ""}`
      : "";
  const confirmAlert =
    confirmError === ""
      ? ""
      : `<p data-fallback-confirm role="alert">${escapeHtml(confirmError)}</p>`;
  const confirm =
    desk.fallback
      ? `<label>I am approving the interview fallback, not a model draft.
          <input type="checkbox" name="confirmFallback" value="yes" />
        </label>`
      : "";
  const sections = desk.sources
    .map((source) => {
      const questionId = typeof source.questionId === "string" ? source.questionId : "";
      const changeId = questionId.split(",")[0]?.trim() ?? "";
      const change =
        /^DP-\d+\.\d+$/.test(changeId)
          ? `<form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${escapeHtml(token)}" />
          <input type="hidden" name="action" value="change" />
          <input type="hidden" name="correction" value="${escapeHtml(changeId)}" />
          <button class="hh-btn hh-btn--ghost" type="submit">Change this answer</button>
        </form>`
          : "";
      const sourceLine =
        questionId.trim() === ""
          ? ""
          : `<p>Source ${escapeHtml(questionId)}: ${escapeHtml(source.answer)}</p>`;
      return `<section>
        <h2>${escapeHtml(source.heading)}</h2>
        <p>${escapeHtml(source.text)}</p>
        ${sourceLine}
        ${change}
      </section>`;
    })
    .join("\n");
  return `<div class="hh-rise hh-rise--2" data-brief-status="${escapeHtml(desk.status)}">
        <h1 class="hh-title">Site Brief</h1>
        ${artDirectionNoteHtml(artDirection)}
        ${started}
        ${fallback}
        ${failure}
        ${confirmAlert}
        ${progress}
        ${same}
        ${sections}
        ${nextAction(stage, desk)}
        ${stage === "plan" ? coverageTable(coverage) : ""}
        ${stageHtml}
        ${brandPanel(brandMarkdown)}
        ${desk.buildStarted || desk.planApproved ? "" : `<form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${escapeHtml(token)}" />
          ${confirm}
          <button class="hh-btn hh-btn--primary" type="submit" name="action" value="approve"${approveDisabled(stage, coverage) ? " disabled" : ""}>${stage === "plan" ? "Approve plan" : "Approve"}</button>
        </form>`}
        <form method="post" action="/approve">
          <input type="hidden" name="csrf" value="${escapeHtml(token)}" />
          <input type="hidden" name="action" value="change" />
          <label>Change something
            <textarea name="correction" id="brief-correction" rows="3"${changeError === "" ? "" : ' aria-invalid="true" aria-describedby="brief-change-error"'}></textarea>
          </label>
          ${changeError === "" ? "" : `<p id="brief-change-error" data-change-error role="alert">${escapeHtml(changeError)}</p>`}
          <button class="hh-btn hh-btn--secondary" type="submit" data-brief-change${desk.status === "revising" ? " disabled" : ""}>Change something</button>
        </form>
      </div>`;
}

export function brandBriefMain(desk: BriefDeskView): string {
  const goal = escapeHtml(desk.draft?.goal ?? "");
  if (desk.status === "approved" && desk.buildStarted) {
    return `<section class="hh-specimen hh-rise hh-rise--2" aria-labelledby="brand-title">
        <p class="hh-kicker" id="brand-title">Brand kit</p>
        <h1 class="hh-specimen__display">The brief is in</h1>
        <p class="hh-specimen__text" data-brief-goal>${goal}</p>
        <p data-build-phase>${escapeHtml(desk.phase)}</p>
        <p><a class="hh-btn hh-btn--primary" href="/hh-dashboard">The build is started.</a></p>
        <p><a class="hh-btn hh-btn--ghost" href="/approve">Review the Site Brief</a></p>
      </section>`;
  }
  if (desk.planApproved) {
    return `<section class="hh-specimen hh-rise hh-rise--2" aria-labelledby="brand-title">
        <p class="hh-kicker" id="brand-title">Brand kit</p>
        <h1 class="hh-specimen__display">The design needs your approval</h1>
        <p class="hh-specimen__text" data-brief-goal>${goal}</p>
        <p data-next-action>Approve the design, then start the build</p>
        <p><a class="hh-btn hh-btn--primary" href="/approve">Review the design</a></p>
      </section>`;
  }
  if (desk.status === "approved") {
    return `<section class="hh-specimen hh-rise hh-rise--2" aria-labelledby="brand-title">
        <p class="hh-kicker" id="brand-title">Brand kit</p>
        <h1 class="hh-specimen__display">The plan is drafted</h1>
        <p class="hh-specimen__text" data-brief-goal>${goal}</p>
        <p data-next-action>Approve the plan</p>
        <p><a class="hh-btn hh-btn--primary" href="/approve">Approve the plan</a></p>
      </section>`;
  }
  return `<section class="hh-specimen hh-rise hh-rise--2" aria-labelledby="brand-title">
        <p class="hh-kicker" id="brand-title">Brand kit</p>
        <h1 class="hh-specimen__display">The brief is ready for your approval</h1>
        <p class="hh-specimen__text" data-brief-goal>${goal}</p>
        <p><a class="hh-btn hh-btn--primary" href="/approve">Review the Site Brief</a></p>
      </section>`;
}

/** Extra note on the drive page. Empty unless the brief is approved. */
export function dashboardBriefNote(desk: BriefDeskView): string {
  if (desk.status !== "approved") return "";
  const goal = escapeHtml(desk.draft?.goal ?? "");
  if (desk.buildStarted) {
    return `<p data-build-phase="${escapeHtml(desk.phase)}" data-brief-goal="${goal}">${escapeHtml(desk.phase)} is the next phase. The build is started.</p>`;
  }
  if (desk.planApproved) {
    return `<p data-next-action data-brief-goal="${goal}">The design needs your approval.</p>`;
  }
  return `<p data-next-action data-brief-goal="${goal}">The plan is drafted. Approve the plan.</p>`;
}
