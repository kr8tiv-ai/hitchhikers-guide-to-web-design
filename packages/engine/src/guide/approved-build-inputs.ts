/**
 * One compile of the approved build inputs. The renderer, Markdown summary,
 * preview, and revision digest all read this same result.
 * Media and accounts come from the interview planners.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readLogoIdeas, savedLogoFile } from "../brand/logo-ideas.ts";
import { resolveProjectMedia, type ResolvedMedia } from "../spec/media-plan.ts";
import { readSectionFlow, transitionClipRel } from "../spec/section-design-flow.ts";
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
  description: string;
  image: string;
}

export interface ApprovedTransitionInput {
  from: string;
  to: string;
  transition: string;
  clip: string;
}

export interface ApprovedFontInput {
  display: string;
  body: string;
  sample: string;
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
  font: ApprovedFontInput;
  sections: ApprovedSectionInput[];
  transitions: ApprovedTransitionInput[];
  changeNote: string;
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
  const routes = routesFrom(facts.answers, lineup.map((section) => section.title));
  const note = flow.changeNote.trim();
  const noteOwner = changeNoteOwner(included, flow.picks, note, flow.changeNoteSection);
  const sections = included.flatMap((section) => {
    const pick = flow.picks.find((row) => row.sectionId === section.id);
    if (pick === undefined) return [];
    const option = flow.options.find((row) => row.id === pick.optionId);
    const file = designFile(projectDir, pick.optionId, option?.imageRel ?? "");
    const designHash = file === "" ? hashText(pick.optionId) : hashBytes(readFileSync(file));
    const image = file === "" ? "" : path.relative(projectDir, file).split(path.sep).join("/");
    const description = [
      sectionDescription(option?.caption ?? "", pick.title, section.purpose),
      note !== "" && section.id === noteOwner ? `Change requested: ${note}` : "",
    ]
      .filter((part) => part !== "")
      .join(" ");
    return [
      {
        id: section.id,
        designId: pick.optionId,
        designHash,
        assets: image === "" ? [] : [image],
        title: pick.title || section.title,
        description,
        image,
      },
    ];
  });
  const transitions = included.slice(1).flatMap((next, index) => {
    const from = included[index];
    if (from === undefined) return [];
    const seam = flow.seams.find((row) => row.from === from.id && row.to === next.id);
    if (seam === undefined) return [];
    const clipRel = transitionClipRel(seam.from, seam.to, seam.transition);
    return [{ from: seam.from, to: seam.to, transition: seam.transition, clip: existsSync(path.join(projectDir, clipRel)) ? clipRel : "" }];
  });
  return {
    routes,
    audienceRouting: audienceRoutingFromAnswers(facts.answers),
    logo: logoInput(projectDir),
    font: fontInput(projectDir),
    sections,
    transitions,
    media: compileMediaSlot(projectDir, facts.answers, brief),
    capabilities: compileAccountsSlot(facts.answers, brief),
    constraints: constraintsFrom(brief, facts.answers),
    references: chosenReferences(projectDir, brief),
    changeNote: [flow.changeNote.trim(), flow.transitionNote.trim()].filter((note) => note !== "").join("\n"),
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
    inputs.logo.assetId === "" ? "No logo asset yet." : `${inputs.logo.assetId} ${inputs.logo.digest}${inputs.logo.file === "" ? "" : ` ${inputs.logo.file}`}`,
    "",
    "## Font pairing",
    "",
    inputs.font.sample === "" ? "No font pairing chosen yet." : inputs.font.sample,
    "",
    "## Sections",
    "",
    ...inputs.sections.map(
      (section) =>
        `${section.id}: ${section.designId} ${section.designHash}. ${section.description}${section.image === "" ? "" : ` Image: ${section.image}`}`,
    ),
    "",
    "## Change notes",
    "",
    inputs.changeNote.trim() === "" ? "No change notes." : inputs.changeNote.trim(),
    "",
    "## Transitions",
    "",
    ...inputs.transitions.map((seam) => `${seam.from} to ${seam.to}: ${seam.transition}${seam.clip === "" ? "" : ` Clip: ${seam.clip}`}`),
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

function sectionDescription(caption: string, title: string, purpose: string): string {
  const cleanedCaption = caption.replace(/\s+/g, " ").trim();
  if (cleanedCaption !== "" && cleanedCaption !== ".") return cleanedCaption;
  const cleanedPurpose = purpose.replace(/\s+/g, " ").trim();
  if (cleanedPurpose !== "") return cleanedPurpose;
  return title.replace(/^[A-Z]\s*·\s*/, "").replace(/\s+/g, " ").trim();
}

function changeNoteOwner(
  included: ReadonlyArray<{ id: string }>,
  picks: ReadonlyArray<{ sectionId: string; optionId: string; title: string }>,
  note: string,
  explicitOwner: string,
): string {
  if (note === "") return "";
  if (explicitOwner !== "") return explicitOwner;
  const revised = included.find((section) => {
    const pick = picks.find((row) => row.sectionId === section.id);
    if (pick === undefined) return false;
    return /edit/i.test(pick.optionId) || /\brevised\b/i.test(pick.title);
  });
  if (revised !== undefined) return revised.id;
  return included.length === 1 ? (included[0]?.id ?? "") : (included[0]?.id ?? "");
}

function designFile(projectDir: string, optionId: string, imageRel = ""): string {
  if (imageRel !== "") {
    const fromRel = path.join(projectDir, imageRel);
    if (existsSync(fromRel)) return fromRel;
  }
  for (const ext of ["png", "jpg", "jpeg", "webp", "svg"]) {
    const file = path.join(projectDir, ".hitchhiker", "section-design", `${optionId}.${ext}`);
    if (existsSync(file)) return file;
  }
  return "";
}

function fontInput(projectDir: string): ApprovedFontInput {
  const file = path.join(projectDir, ".hitchhiker", "brand", "font-pairing.json");
  if (!existsSync(file)) return { display: "", body: "", sample: "" };
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return { display: "", body: "", sample: "" };
    const record = parsed as { display?: unknown; body?: unknown; sample?: unknown };
    return {
      display: typeof record.display === "string" ? record.display : "",
      body: typeof record.body === "string" ? record.body : "",
      sample: typeof record.sample === "string" ? record.sample : "",
    };
  } catch {
    return { display: "", body: "", sample: "" };
  }
}

function logoInput(projectDir: string): ApprovedLogoInput {
  const saved = savedLogoFile(projectDir);
  if (saved !== null) {
    const rel = path.relative(projectDir, saved).split(path.sep).join("/");
    return { assetId: path.basename(saved), digest: hashBytes(readFileSync(saved)), file: rel };
  }
  const ideas = readLogoIdeas(projectDir);
  const picked = ideas.options.find((option) => option.id === ideas.pickedId);
  if (picked !== undefined && picked.imageRel !== "") {
    const file = path.join(projectDir, picked.imageRel);
    if (existsSync(file)) {
      const rel = path.relative(projectDir, file).split(path.sep).join("/");
      return { assetId: path.basename(file), digest: hashBytes(readFileSync(file)), file: rel };
    }
  }
  return { assetId: ideas.pickedId ?? "", digest: "", file: "" };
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

/** Persist the approved inputs and the media plan. This never writes the site homepage. */
export function writeApprovedSiteOutput(projectDir: string): string {
  writeApprovedBuildInputs(projectDir);
  const facts = loadFacts(projectDir);
  const brief = readSiteBrief(projectDir) ?? "";
  const { plan, resolved } = resolveProjectMedia(projectDir, facts.answers, brief);
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(
    path.join(projectDir, ".hitchhiker", "media-plan.json"),
    `${JSON.stringify({ ...plan, resolved }, null, 2)}\n`,
    "utf8",
  );
  return renderApprovedPreview(projectDir);
}

/** Page names come from the pages answer only. Merged brief prose is not a route list. */
export function routesFromPagesAnswer(value: string): string[] {
  const named: string[] = [];
  for (const part of value.split(/,| and /i)) {
    const title = cleanPageName(part);
    if (title === "" || named.includes(title)) continue;
    named.push(title);
  }
  return named;
}

function routesFrom(
  answers: ReadonlyArray<{ id: string; value: string }>,
  lineup: readonly string[],
): string[] {
  const pages = answers.find((answer) => answer.id === "Q-09")?.value ?? "";
  const named = routesFromPagesAnswer(pages);
  if (named.length > 0) return named;
  if (lineup.length > 0) return ["Home", ...lineup.filter((title) => title !== "Opening" && title !== "Footer")];
  return ["Home"];
}

function cleanPageName(raw: string): string {
  const stripped = raw
    .replace(/^Pages:\s*/i, "")
    .replace(/^(and|or)\s+/i, "")
    .replace(/[.]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (stripped === "" || stripped.length > 32) return "";
  if (/[.!?]/.test(stripped)) return "";
  if (stripped.split(" ").length > 4) return "";
  if (/^[a-z]+-\d+-[a-d]$/i.test(stripped)) return "";
  if (/^(gentle-fade|slide-up|slow-zoom|none)$/i.test(stripped)) return "";
  if (/^(privacy|terms)$/i.test(stripped)) return stripped.charAt(0).toUpperCase() + stripped.slice(1).toLowerCase();
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

function constraintsFrom(brief: string, answers: ReadonlyArray<{ id: string; value: string }>): string[] {
  const limits = headingOf(brief, "Limits");
  const legal = answers.find((answer) => answer.id === "Q-24")?.value ?? "";
  return [limits, legal].map((item) => item.trim()).filter((item) => item !== "");
}

function chosenReferences(projectDir: string, brief: string): string[] {
  const tailored = readTailored(projectDir);
  if (tailored.continued && tailored.picks.length > 0) return [...tailored.picks];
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
