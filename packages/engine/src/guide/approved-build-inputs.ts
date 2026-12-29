/**
 * One compile of the approved build inputs. The renderer, Markdown summary,
 * preview, and revision digest all read this same result.
 * Media and accounts come from the interview planners.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { writeAccountsSite } from "../accounts/site.ts";
import { LOGO_KIT_REL, readLogoIdeas } from "../brand/logo-ideas.ts";
import { resolveProjectMedia, type ResolvedMedia } from "../spec/media-plan.ts";
import { clearScrollFilm, writeScrollFilm } from "../spec/scroll-film.ts";
import { readSectionFlow } from "../spec/section-design-flow.ts";
import { readSectionLineup } from "../spec/section-lineup.ts";
import { accountsScopeFromAnswers } from "./accounts-scope.ts";
import { readSiteBrief } from "./brief-loop.ts";
import { audienceRoutingFromAnswers, type AudienceRouting } from "./audience-routing.ts";
import { loadFacts } from "./suggest.ts";
import { readTailored } from "./tailored-gallery.ts";

export const APPROVED_INPUTS_REL = ".hitchhiker/approved-build-inputs.json";
export const APPROVED_PREVIEW_REL = ".hitchhiker/approved-preview/index.html";
export const APPROVED_SUMMARY_REL = ".hitchhiker/approved-summary.md";
export const FLOW_BUILD_JOB_REL = ".hitchhiker/flow-build-job.json";

export interface ApprovedLogoInput {
  assetId: string;
  digest: string;
  file: string;
}

export interface ApprovedSectionInput {
  id: string;
  designId: string;
  designHash: string;
  assets: string[];
  title: string;
}

export interface ApprovedTransitionInput {
  from: string;
  to: string;
  transition: string;
}

export interface MediaPlanSlot {
  source: string | null;
  slots: unknown[];
  motion: string;
  video: string;
  opening: string;
  resolved: ResolvedMedia | null;
}

export interface AccountsSlot {
  capabilities: string[];
  needed: boolean;
}

export interface ApprovedBuildInputs {
  routes: string[];
  audienceRouting: AudienceRouting;
  logo: ApprovedLogoInput;
  sections: ApprovedSectionInput[];
  transitions: ApprovedTransitionInput[];
  media: MediaPlanSlot;
  capabilities: AccountsSlot;
  constraints: string[];
  references: string[];
}

export interface FlowBuildJob {
  jobId: string;
  revision: string;
  preview: string;
  error: string;
}

export function compileApprovedBuildInputs(projectDir: string): ApprovedBuildInputs {
  const facts = loadFacts(projectDir);
  const brief = readSiteBrief(projectDir) ?? "";
  const flow = readSectionFlow(projectDir);
  const included = flow.sections.filter((section) => section.included);
  const lineup = readSectionLineup(projectDir);
  const routes = routesFrom(brief, facts.answers, lineup.map((section) => section.title));
  const sections = included.flatMap((section) => {
    const pick = flow.picks.find((row) => row.sectionId === section.id);
    if (pick === undefined) return [];
    const file = path.join(projectDir, ".hitchhiker", "section-design", `${pick.optionId}.svg`);
    const designHash = existsSync(file) ? hashBytes(readFileSync(file)) : hashText(pick.optionId);
    return [
      {
        id: section.id,
        designId: pick.optionId,
        designHash,
        assets: existsSync(file) ? [`.hitchhiker/section-design/${pick.optionId}.svg`] : [],
        title: pick.title || section.title,
      },
    ];
  });
  const transitions = included.slice(1).flatMap((next, index) => {
    const from = included[index];
    if (from === undefined) return [];
    const seam = flow.seams.find((row) => row.from === from.id && row.to === next.id);
    if (seam === undefined) return [];
    return [{ from: seam.from, to: seam.to, transition: seam.transition }];
  });
  return {
    routes,
    audienceRouting: audienceRoutingFromAnswers(facts.answers),
    logo: logoInput(projectDir),
    sections,
    transitions,
    media: compileMediaSlot(projectDir, facts.answers, brief),
    capabilities: compileAccountsSlot(facts.answers, brief),
    constraints: constraintsFrom(brief, facts.answers),
    references: chosenReferences(projectDir, brief),
  };
}

export function stableApprovedSerialize(inputs: ApprovedBuildInputs): string {
  return JSON.stringify(inputs);
}

export function approvedInputsDigest(projectDir: string): string {
  return hashText(stableApprovedSerialize(compileApprovedBuildInputs(projectDir)));
}

export function writeApprovedBuildInputs(projectDir: string): ApprovedBuildInputs {
  const inputs = compileApprovedBuildInputs(projectDir);
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, APPROVED_INPUTS_REL), `${JSON.stringify(inputs, null, 2)}\n`, "utf8");
  writeFileSync(path.join(projectDir, APPROVED_SUMMARY_REL), renderApprovedMarkdown(inputs), "utf8");
  return inputs;
}

export function renderApprovedMarkdown(inputs: ApprovedBuildInputs): string {
  const lines = [
    "# Approved build inputs",
    "",
    "## Routes",
    "",
    inputs.routes.join(", ") || "Home",
    "",
    "## Audience routing",
    "",
    inputs.audienceRouting.mode === "separate"
      ? `Separate paths. ${inputs.audienceRouting.entries.map((entry) => `${entry.action} leads to ${entry.href}`).join(". ")}.`
      : "One shared path.",
    "",
    "## Logo",
    "",
    inputs.logo.assetId === "" ? "No logo asset yet." : `${inputs.logo.assetId} ${inputs.logo.digest}`,
    "",
    "## Sections",
    "",
    ...inputs.sections.map((section) => `${section.id}: ${section.designId} ${section.designHash}`),
    "",
    "## Transitions",
    "",
    ...inputs.transitions.map((seam) => `${seam.from} to ${seam.to}: ${seam.transition}`),
    "",
    "## Media",
    "",
    inputs.media.source === null
      ? "Media plan slot is empty."
      : `Media source: ${inputs.media.source}. Motion: ${inputs.media.motion}. Video: ${inputs.media.video}.${inputs.media.opening === "" ? "" : ` Opening: ${inputs.media.opening}.`}`,
    "",
    "## Accounts",
    "",
    inputs.capabilities.capabilities.length === 0
      ? "Accounts slot is empty."
      : inputs.capabilities.capabilities.join(", "),
    "",
    "## Constraints",
    "",
    inputs.constraints.join(" ") || "No extra constraints.",
    "",
  ];
  return `${lines.join("\n")}\n`;
}

export function renderApprovedPreview(projectDir: string): string {
  const inputs = writeApprovedBuildInputs(projectDir);
  const logo = logoMarkup(projectDir, inputs.logo);
  const sections = inputs.sections
    .map((section, index) => {
      const seam = inputs.transitions.find((row) => row.from === section.id);
      const hero = section.id === "opening" || index === 0;
      return `<section id="${escapeHtml(section.id)}" data-design="${escapeHtml(section.designId)}" data-hash="${escapeHtml(section.designHash)}"${hero ? ' data-hero="1"' : ""}>
  <h2>${escapeHtml(section.title)}</h2>
  <p>${escapeHtml(section.designId)}</p>
  ${seam === undefined ? "" : `<p data-transition="${escapeHtml(seam.transition)}">${escapeHtml(seam.transition)}</p>`}
</section>`;
    })
    .join("\n");
  const entries = inputs.audienceRouting.entries
    .map((entry) => `<a href="${escapeHtml(entry.href)}">${escapeHtml(entry.action)}</a>`)
    .join(" ");
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Approved preview</title>
</head>
<body>
  <header data-logo="${escapeHtml(inputs.logo.assetId)}">${logo}<strong>${escapeHtml(inputs.routes[0] ?? "Home")}</strong></header>
  <nav>${inputs.routes.map((route) => `<a href="/${escapeHtml(slug(route))}">${escapeHtml(route)}</a>`).join(" ")}${entries === "" ? "" : ` ${entries}`}</nav>
  <main>
    ${sections}
  </main>
  <p data-revision="${escapeHtml(hashText(stableApprovedSerialize(inputs)))}"></p>
</body>
</html>
`;
  const dir = path.join(projectDir, ".hitchhiker", "approved-preview");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "index.html"), html, "utf8");
  if (inputs.logo.file !== "" && existsSync(path.join(projectDir, inputs.logo.file))) {
    const leaf = path.basename(inputs.logo.file);
    writeFileSync(path.join(dir, leaf), readFileSync(path.join(projectDir, inputs.logo.file)));
  }
  return html;
}

export function readApprovedPreview(projectDir: string): string | null {
  const file = path.join(projectDir, APPROVED_PREVIEW_REL);
  if (!existsSync(file)) return null;
  return readFileSync(file, "utf8");
}

export function startApprovedFlowBuild(projectDir: string): FlowBuildJob {
  const flow = readSectionFlow(projectDir);
  const { readyForBuild } = requireReady();
  if (!readyForBuild(flow)) {
    throw new Error("Every included section and adjacent transition needs a choice before the build.");
  }
  writeApprovedBuildInputs(projectDir);
  const html = renderApprovedPreview(projectDir);
  if (!html.includes("<main>")) throw new Error("The approved preview could not be written.");
  const revision = approvedInputsDigest(projectDir);
  const job: FlowBuildJob = {
    jobId: `flow-${revision.slice(0, 12)}`,
    revision,
    preview: APPROVED_PREVIEW_REL,
    error: "",
  };
  writeFlowBuildJob(projectDir, job);
  return job;
}

export function readFlowBuildJob(projectDir: string): FlowBuildJob | null {
  const file = path.join(projectDir, FLOW_BUILD_JOB_REL);
  if (!existsSync(file)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.jobId !== "string") return null;
    return {
      jobId: record.jobId,
      revision: typeof record.revision === "string" ? record.revision : "",
      preview: typeof record.preview === "string" ? record.preview : "",
      error: typeof record.error === "string" ? record.error : "",
    };
  } catch {
    return null;
  }
}

export function writeFlowBuildJob(projectDir: string, job: FlowBuildJob): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, FLOW_BUILD_JOB_REL), `${JSON.stringify(job, null, 2)}\n`, "utf8");
}

export function approvedRendererBlock(projectDir: string): string {
  return renderApprovedMarkdown(compileApprovedBuildInputs(projectDir)).trim();
}

function requireReady(): { readyForBuild: (state: ReturnType<typeof readSectionFlow>) => boolean } {
  // Local import avoids a cycle with section-design-flow.
  return { readyForBuild: readyForBuildNow };
}

function readyForBuildNow(state: ReturnType<typeof readSectionFlow>): boolean {
  const active = state.sections.filter((section) => section.included);
  if (active.length === 0 || state.awaitingTransition) return false;
  if (!active.every((section) => state.picks.some((pick) => pick.sectionId === section.id))) return false;
  return active.slice(1).every((next, index) => {
    const from = active[index];
    return from !== undefined && state.seams.some((seam) => seam.from === from.id && seam.to === next.id);
  });
}

function logoInput(projectDir: string): ApprovedLogoInput {
  const kit = path.join(projectDir, LOGO_KIT_REL);
  const png = path.join(projectDir, ".hitchhiker", "brand", "logo.png");
  const jpg = path.join(projectDir, ".hitchhiker", "brand", "logo.jpg");
  const webp = path.join(projectDir, ".hitchhiker", "brand", "logo.webp");
  const file = [kit, png, jpg, webp].find((candidate) => existsSync(candidate)) ?? "";
  if (file === "") {
    const ideas = readLogoIdeas(projectDir);
    return { assetId: ideas.pickedId ?? "", digest: "", file: "" };
  }
  const rel = path.relative(projectDir, file).split(path.sep).join("/");
  return { assetId: path.basename(file), digest: hashBytes(readFileSync(file)), file: rel };
}

function logoMarkup(projectDir: string, logo: ApprovedLogoInput): string {
  if (logo.file === "") return "";
  const abs = path.join(projectDir, logo.file);
  if (!existsSync(abs)) return "";
  if (logo.file.endsWith(".svg")) return readFileSync(abs, "utf8");
  return `<img src="${escapeHtml(path.basename(logo.file))}" alt="Logo" />`;
}

function compileMediaSlot(
  projectDir: string,
  answers: ReadonlyArray<{ id: string; value: string }>,
  brief: string,
): MediaPlanSlot {
  if (answers.length === 0 && brief.trim() === "") {
    return { source: null, slots: [], motion: "", video: "", opening: "", resolved: null };
  }
  const { plan, resolved } = resolveProjectMedia(projectDir, answers, brief);
  const slots =
    resolved.kind === "imagine"
      ? resolved.jobs
      : resolved.kind === "video"
        ? [{ asset: resolved.asset, route: resolved.route }]
        : resolved.kind === "awaiting-upload"
          ? [{ kind: "awaiting-upload" }]
          : [];
  return {
    source: plan.source,
    slots,
    motion: plan.motion,
    video: plan.video,
    opening: plan.opening,
    resolved,
  };
}

function compileAccountsSlot(
  answers: ReadonlyArray<{ id: string; value: string }>,
  brief: string,
): AccountsSlot {
  const scope = accountsScopeFromAnswers(answers);
  const fromBrief = accountsScopeFromAnswers([{ id: "Q-10", value: brief }]);
  const needed = scope.needed || fromBrief.needed;
  const capabilities: string[] = [];
  if (scope.accounts || fromBrief.accounts) capabilities.push("accounts");
  if (scope.listings || fromBrief.listings) capabilities.push("listings");
  if (scope.managedListings || fromBrief.managedListings) capabilities.push("managed listings");
  if (scope.staticListings || fromBrief.staticListings) capabilities.push("static listings");
  if (scope.uploads || fromBrief.uploads) capabilities.push("uploads");
  if (scope.search || fromBrief.search) capabilities.push("search");
  if (scope.map || fromBrief.map) capabilities.push("map");
  return { capabilities, needed };
}

/** Write the approved preview into the site output so the chat can open a real page. */
export function writeApprovedSiteOutput(projectDir: string): string {
  const inputs = writeApprovedBuildInputs(projectDir);
  const html = renderApprovedPreview(projectDir);
  const dist = path.join(projectDir, "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(path.join(dist, "index.html"), html, "utf8");
  if (inputs.logo.file !== "" && existsSync(path.join(projectDir, inputs.logo.file))) {
    writeFileSync(path.join(dist, path.basename(inputs.logo.file)), readFileSync(path.join(projectDir, inputs.logo.file)));
  }
  const facts = loadFacts(projectDir);
  const brief = readSiteBrief(projectDir) ?? "";
  const { plan, resolved } = resolveProjectMedia(projectDir, facts.answers, brief);
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(
    path.join(projectDir, ".hitchhiker", "media-plan.json"),
    `${JSON.stringify({ ...plan, resolved }, null, 2)}\n`,
    "utf8",
  );
  writeAccountsSite(projectDir, facts.answers, brief);
  if (existsSync(path.join(projectDir, "public", "listings.html"))) {
    writeFileSync(path.join(dist, "listings.html"), readFileSync(path.join(projectDir, "public", "listings.html")));
    if (existsSync(path.join(projectDir, "public", "listings-runtime.js"))) {
      writeFileSync(
        path.join(dist, "listings-runtime.js"),
        readFileSync(path.join(projectDir, "public", "listings-runtime.js")),
      );
    }
  }
  if (resolved.kind === "still") clearScrollFilm(projectDir);
  else if (resolved.kind === "awaiting-upload") writeScrollFilm(projectDir, "", "hero-film.jpg", true);
  else if (resolved.kind === "video") writeScrollFilm(projectDir, resolved.asset, "hero-film.jpg");
  else if (resolved.kind === "imagine") writeScrollFilm(projectDir, "hero-film.mp4", "hero-film.jpg");
  return html;
}

function routesFrom(
  brief: string,
  answers: ReadonlyArray<{ id: string; value: string }>,
  lineup: readonly string[],
): string[] {
  const pages = headingOf(brief, "Pages") || answers.find((answer) => answer.id === "Q-09")?.value || "";
  const named = pages
    .split(/,| and /)
    .map((part) => part.trim())
    .filter((part) => part !== "" && !/^[a-z]+-\d+-[a-d]$/i.test(part) && !/^gentle-fade|slide-up|slow-zoom|none$/i.test(part));
  if (named.length > 0) return named;
  if (lineup.length > 0) return ["Home", ...lineup.filter((title) => title !== "Opening" && title !== "Footer")];
  return ["Home"];
}

function constraintsFrom(brief: string, answers: ReadonlyArray<{ id: string; value: string }>): string[] {
  const limits = headingOf(brief, "Limits");
  const legal = answers.find((answer) => answer.id === "Q-24")?.value ?? "";
  return [limits, legal].map((item) => item.trim()).filter((item) => item !== "");
}

function chosenReferences(projectDir: string, brief: string): string[] {
  const tailored = readTailored(projectDir);
  if (tailored.continued) return [...tailored.picks];
  const refs = headingOf(brief, "References");
  return refs === "" ? [] : [refs];
}

function headingOf(markdown: string, heading: string): string {
  const pattern = new RegExp(`^##\\s+${heading}\\s*$`, "im");
  const match = pattern.exec(markdown);
  if (match === null || match.index === undefined) return "";
  const start = match.index + match[0].length;
  const rest = markdown.slice(start);
  const next = rest.search(/\n##\s+/);
  return (next === -1 ? rest : rest.slice(0, next)).trim();
}

function hashBytes(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function hashText(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "page";
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
