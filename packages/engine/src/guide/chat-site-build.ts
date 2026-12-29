/**
 * Chat-flow site build. Mechanical files are written here. Grok gets a short
 * queue: tokens, shell, one step per chosen section, motion, features, quality,
 * and a check. Deploy, handoff, and the launch kit stay off this queue.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { TYPE_LIBRARY } from "../brand/type-library.ts";
import { packagedPackage } from "../packaged-dir.ts";
import { writeChosenSitemap } from "../spec/design-stages.ts";
import { planFromBrief, type BriefAnswer } from "../spec/brief-plan.ts";
import { SITE_RULES } from "../spec/site-rules.ts";
import { transitionClipRel } from "../spec/section-design-flow.ts";
import {
  compileApprovedBuildInputs,
  writeApprovedBuildInputs,
  type ApprovedBuildInputs,
  type ApprovedSectionInput,
} from "./approved-build-inputs.ts";
import { loadFacts } from "./suggest.ts";

export const CHAT_SITE_BUILD_REL = ".hitchhiker/chat-site-build.json";
export const CHAT_BUILD_PLAN_REL = ".hitchhiker/chat-build-plan.json";
export const CHAT_BUILD_PROGRESS_REL = ".hitchhiker/chat-build-progress.json";

export type ChatBuildEffort = "low" | "medium" | "high";

export interface ChatBuildStep {
  id: string;
  title: string;
  effort: ChatBuildEffort;
  kind: "tokens" | "shell" | "section" | "motion" | "features" | "quality" | "check";
  sectionId: string;
  files: string[];
  requirements: string[];
  images: string[];
}

export interface ChatBuildPlan {
  steps: ChatBuildStep[];
}

export interface ChatBuildProgress {
  promptId: string;
  title: string;
  index: number;
  total: number;
  line: string;
}

const SKIP_TEMPLATE = new Set(["node_modules", ".git", "dist", ".astro"]);

export function markChatSiteBuild(projectDir: string): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, CHAT_SITE_BUILD_REL), `${JSON.stringify({ active: true }, null, 2)}\n`, "utf8");
}

export function chatSiteBuildActive(projectDir: string): boolean {
  if (existsSync(path.join(projectDir, CHAT_SITE_BUILD_REL))) return true;
  try {
    const inputs = compileApprovedBuildInputs(projectDir);
    return inputs.sections.length > 0;
  } catch {
    return false;
  }
}

export function planChatSiteBuild(projectDir: string): ChatBuildPlan {
  const inputs = compileApprovedBuildInputs(projectDir);
  const facts = safeFacts(projectDir);
  const planned = planFromBrief(readBrief(projectDir), facts);
  const logo = logoAbs(projectDir, inputs);
  const sectionImages = inputs.sections
    .map((section) => sectionImageAbs(projectDir, section))
    .filter((file) => file !== "");
  const steps: ChatBuildStep[] = [];
  const push = (step: Omit<ChatBuildStep, "id">): void => {
    steps.push({ ...step, id: String(steps.length + 1).padStart(3, "0") });
  };

  push({
    title: "Set up brand tokens from the chosen designs",
    effort: "high",
    kind: "tokens",
    sectionId: "",
    files: ["src/styles/tokens.css", "src/styles/fonts.css", "DESIGN.md"],
    requirements: ["REQ-CHAT-TOKENS", "REQ-TOKENS", "REQ-FONTS", "REQ-LOGO"],
    images: uniqueFiles([logo, ...sectionImages]),
  });
  push({
    title: "Build the page shell and navigation",
    effort: "high",
    kind: "shell",
    sectionId: "",
    files: ["src/layouts/Base.astro", "src/components/Nav.astro", "src/components/Logo.astro", "src/pages/index.astro"],
    requirements: ["REQ-CHAT-SHELL", "REQ-LAYOUT", "REQ-NAV", "REQ-ROUTES", ...planned.pages.map((page) => `REQ-PAGE-${page.id}`)],
    images: uniqueFiles([logo, sectionImages[0] ?? ""]),
  });
  for (const section of inputs.sections) {
    const image = sectionImageAbs(projectDir, section);
    push({
      title: `Build the ${sectionLabel(section)} section`,
      effort: "high",
      kind: "section",
      sectionId: section.id,
      files: [`src/components/Section${pascal(section.id)}.astro`, "src/pages/index.astro"],
      requirements: [`REQ-CHAT-SECTION-${section.id}`, `REQ-STRUCT-${section.id}`, `REQ-COPY-${section.id}`, `REQ-IMAGE-${section.id}`],
      images: uniqueFiles([image, logo]),
    });
  }
  push({
    title: "Apply motion, transitions, and the opening film",
    effort: "medium",
    kind: "motion",
    sectionId: "",
    files: ["src/scripts/motion.ts", "src/styles/motion.css", "src/pages/index.astro"],
    requirements: ["REQ-CHAT-MOTION", "REQ-MOTION-CLOCK"],
    images: uniqueFiles([logo, sectionImages[0] ?? ""]),
  });
  push({
    title: "Add the requested site features",
    effort: "medium",
    kind: "features",
    sectionId: "",
    files: ["src/pages/index.astro", "src/data/copy.ts"],
    requirements: ["REQ-CHAT-FEATURES", ...planned.features.map((feature) => featureRequirement(feature))],
    images: uniqueFiles([logo]),
  });
  push({
    title: "Quality pass against the chosen designs",
    effort: "high",
    kind: "quality",
    sectionId: "",
    files: ["src/pages/index.astro", "src/styles/tokens.css"],
    requirements: ["REQ-CHAT-QUALITY", "REQ-ONCE-OVER"],
    images: uniqueFiles([logo, ...sectionImages]),
  });
  push({
    title: "Check the built site on phone and desktop",
    effort: "low",
    kind: "check",
    sectionId: "",
    files: ["dist/index.html"],
    requirements: ["REQ-CHAT-CHECK", "REQ-GATE-VISUAL"],
    images: uniqueFiles([logo, ...sectionImages]),
  });
  return { steps };
}

export function prepareChatSiteBuild(projectDir: string, briefMarkdown: string): string[] {
  markChatSiteBuild(projectDir);
  const answers = safeFacts(projectDir);
  writeApprovedBuildInputs(projectDir);
  writeChosenSitemap(projectDir, briefMarkdown, answers);
  writeMechanicalSite(projectDir, briefMarkdown, answers);
  const plan = planChatSiteBuild(projectDir);
  writePlanFiles(projectDir, briefMarkdown, plan);
  writeProgress(projectDir, plan.steps[0]?.id ?? "001", plan);
  return plan.steps.map((step) => step.id);
}

export function readChatBuildPlan(projectDir: string): ChatBuildPlan | null {
  const file = path.join(projectDir, CHAT_BUILD_PLAN_REL);
  if (!existsSync(file)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || !Array.isArray((parsed as { steps?: unknown }).steps)) return null;
    return parsed as ChatBuildPlan;
  } catch {
    return null;
  }
}

export function readChatBuildProgress(projectDir: string): ChatBuildProgress | null {
  const file = path.join(projectDir, CHAT_BUILD_PROGRESS_REL);
  if (!existsSync(file)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.promptId !== "string" || typeof record.title !== "string") return null;
    return {
      promptId: record.promptId,
      title: record.title,
      index: typeof record.index === "number" ? record.index : 0,
      total: typeof record.total === "number" ? record.total : 0,
      line: typeof record.line === "string" ? record.line : record.title,
    };
  } catch {
    return null;
  }
}

export function chatBuildStepTitle(projectDir: string, promptId: string): string {
  const plan = readChatBuildPlan(projectDir);
  return plan?.steps.find((step) => step.id === promptId)?.title ?? "";
}

export function chatPromptEffort(projectDir: string, promptId: string): ChatBuildEffort | "" {
  const plan = readChatBuildPlan(projectDir);
  const effort = plan?.steps.find((step) => step.id === promptId)?.effort;
  return effort ?? "";
}

export function chatPromptImages(projectDir: string, promptId: string): string[] {
  const plan = readChatBuildPlan(projectDir);
  const images = plan?.steps.find((step) => step.id === promptId)?.images ?? [];
  return images.filter((file) => file !== "" && existsSync(file));
}

export function noteChatBuildProgress(projectDir: string, promptId: string): void {
  const plan = readChatBuildPlan(projectDir);
  if (plan === null) return;
  writeProgress(projectDir, promptId, plan);
}

export function chatPlanRequirements(plan: ChatBuildPlan): Array<{ id: string; label: string }> {
  const seen = new Set<string>();
  const rows: Array<{ id: string; label: string }> = [];
  for (const step of plan.steps) {
    for (const id of step.requirements) {
      if (seen.has(id)) continue;
      seen.add(id);
      rows.push({ id, label: step.title });
    }
  }
  return rows;
}

function writePlanFiles(projectDir: string, briefMarkdown: string, plan: ChatBuildPlan): void {
  const dir = path.join(projectDir, ".hitchhiker", "prompts");
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir)) {
    if (/^\d{3}\.(md|meta\.json)$/.test(name)) rmSync(path.join(dir, name), { force: true });
  }
  const inputs = compileApprovedBuildInputs(projectDir);
  for (const step of plan.steps) {
    writeFileSync(path.join(dir, `${step.id}.md`), renderChatPrompt(step, briefMarkdown, inputs, plan.steps.length), "utf8");
    writeFileSync(
      path.join(dir, `${step.id}.meta.json`),
      `${JSON.stringify({ title: step.title, effort: step.effort, images: step.images, kind: step.kind, sectionId: step.sectionId }, null, 2)}\n`,
      "utf8",
    );
  }
  writeFileSync(path.join(projectDir, CHAT_BUILD_PLAN_REL), `${JSON.stringify(plan, null, 2)}\n`, "utf8");
}

function renderChatPrompt(
  step: ChatBuildStep,
  briefMarkdown: string,
  inputs: ApprovedBuildInputs,
  total: number,
): string {
  const section = inputs.sections.find((row) => row.id === step.sectionId);
  const imageNote =
    step.images.length === 0
      ? "No design image is attached to this step."
      : "The attached images are the chosen designs and the logo. Match that layout, color, and type. Use real HTML and CSS. Do not paste a design screenshot as the section.";
  const lines = [
    "---",
    `id: ${step.id}`,
    `title: ${step.title}`,
    "model: grok-4.7-build-fast",
    `effort: ${step.effort}`,
    "---",
    "",
    `# ${step.title}`,
    "",
    `Step ${Number(step.id)} of ${total}. ${step.title}.`,
    "",
    "## Site Brief",
    "",
    briefMarkdown.trim() === "" ? "The brief text was empty." : briefMarkdown.trim(),
    "",
    "## Approved choices",
    "",
    `Routes: ${inputs.routes.join(", ") || "Home"}`,
    `Logo file: ${inputs.logo.file === "" ? "none" : inputs.logo.file} (already copied to public/${logoPublicName(inputs)})`,
    `Fonts: ${inputs.font.sample || `${inputs.font.display} / ${inputs.font.body}` || "none chosen"}`,
    `Motion: ${inputs.media.motion || "Gentle fade"}`,
    `Video: ${inputs.media.video || "Photos only, no video"}`,
    inputs.media.opening === "" ? "Opening film: none." : `Opening film: ${inputs.media.opening}`,
    "",
    "## Chosen sections",
    "",
    ...inputs.sections.map(
      (row) =>
        `- ${row.id} (${row.title}): ${row.description}${row.image === "" ? "" : ` Design image: ${row.image}`}`,
    ),
    "",
    "## Transitions",
    "",
    ...(inputs.transitions.length === 0
      ? ["No transitions."]
      : inputs.transitions.map((seam) => `- ${seam.from} to ${seam.to}: ${seam.transition}${seam.clip === "" ? "" : ` clip ${seam.clip}`}`)),
    "",
    "## Rules",
    "",
    SITE_RULES,
    "",
    "## Task",
    "",
    taskFor(step, inputs, section),
    `Files: ${step.files.join(", ")}`,
    `Requirements: ${step.requirements.join(", ")}`,
    imageNote,
    "Write visitor copy from the brief. No placeholder copy, lorem, or TODO.",
    "The site must work on a phone and on a desktop.",
    "Do not deploy, write a handoff, or draft a launch kit.",
    "",
  ];
  return `${lines.join("\n")}\n`;
}

function taskFor(step: ChatBuildStep, inputs: ApprovedBuildInputs, section: ApprovedSectionInput | undefined): string {
  if (step.kind === "tokens") {
    return [
      "Read the attached chosen designs and logo.",
      "Set color and type tokens to match those designs.",
      `Use the chosen fonts: ${inputs.font.display || "the display face"} for headlines and ${inputs.font.body || "the body face"} for body text.`,
      `Keep the logo as an image file at /${logoPublicName(inputs)}. Do not wrap it in a base64 SVG.`,
      "The route module, section registry, requirement ids, scaffold, fonts, and logo copy are already on disk.",
    ].join(" ");
  }
  if (step.kind === "shell") {
    return [
      "Build the document shell and navigation for these pages:",
      inputs.routes.join(", ") || "Home",
      "Match the chosen opening design for the header, logo placement, color, and type.",
      `Show the logo with an img pointing at /${logoPublicName(inputs)}.`,
      "Leave a mount point for each chosen section in order:",
      inputs.sections.map((row) => row.id).join(", ") || "opening",
    ].join(" ");
  }
  if (step.kind === "section" && section !== undefined) {
    return [
      `Build the ${sectionLabel(section)} section to match the attached design.`,
      "Match layout, color, and type.",
      "Use real HTML and CSS for the page.",
      "Generate or reuse clean photography without baked-in text for pictures inside the section.",
      "Do not paste the design screenshot as the section.",
      section.description === "" ? "" : `Design notes: ${section.description}`,
    ]
      .filter((part) => part !== "")
      .join(" ");
  }
  if (step.kind === "motion") {
    const clips = inputs.transitions
      .filter((seam) => seam.clip !== "")
      .map((seam) => seam.clip)
      .join(", ");
    return [
      `Apply the chosen motion style: ${inputs.media.motion || "Gentle fade"}.`,
      inputs.transitions.length === 0
        ? "No section transitions were chosen."
        : `Apply these transitions: ${inputs.transitions.map((seam) => `${seam.from} to ${seam.to} (${seam.transition})`).join("; ")}.`,
      clips === "" ? "No transition clip files are on disk yet. Use CSS for the chosen transition." : `Use these transition clips: ${clips}.`,
      inputs.media.opening === ""
        ? "No opening film was requested."
        : `Apply the opening film for: ${inputs.media.opening}. Use public/hero-film.mp4 when that file exists, otherwise generate a silent opening film and save it there.`,
      "Honor prefers-reduced-motion.",
    ].join(" ");
  }
  if (step.kind === "features") {
    return "Add the features named in the brief, with real copy and working controls. Keep the chosen section designs intact.";
  }
  if (step.kind === "quality") {
    return "Compare the built pages with the attached chosen designs. Fix layout, color, type, spacing, and copy so the site looks like those designs on phone and desktop. Remove placeholder copy.";
  }
  return "Build the site if needed, then check phone and desktop. Confirm every chosen section is present, the logo is an image file, the chosen fonts load, and there is no placeholder copy. Fix what fails.";
}

function writeMechanicalSite(projectDir: string, briefMarkdown: string, answers: readonly BriefAnswer[]): void {
  copyStarter(projectDir);
  const inputs = compileApprovedBuildInputs(projectDir);
  const planned = planFromBrief(briefMarkdown, answers);
  mkdirSync(path.join(projectDir, "src", "data"), { recursive: true });
  mkdirSync(path.join(projectDir, "src", "styles"), { recursive: true });
  mkdirSync(path.join(projectDir, "src", "components"), { recursive: true });
  mkdirSync(path.join(projectDir, "public"), { recursive: true });
  writeRoutes(projectDir, inputs);
  writeSectionRegistry(projectDir, inputs);
  writeRequirements(projectDir, inputs, planned.pages.map((page) => page.id), planned.features);
  writeFonts(projectDir, inputs);
  copyLogo(projectDir, inputs);
  copyMotionMedia(projectDir, inputs);
  writeLogoComponent(projectDir, inputs);
  patchBaseLayout(projectDir);
}

function copyStarter(projectDir: string): void {
  if (existsSync(path.join(projectDir, "package.json"))) return;
  const starter = path.join(packagedPackage("templates"), "astro-default");
  if (!existsSync(starter)) return;
  cpSync(starter, projectDir, {
    recursive: true,
    filter: (source) => {
      const name = path.basename(source);
      return !SKIP_TEMPLATE.has(name);
    },
  });
}

function writeRoutes(projectDir: string, inputs: ApprovedBuildInputs): void {
  const rows = inputs.routes.map((title) => {
    const id = title.toLowerCase() === "home" ? "home" : slug(title);
    const route = id === "home" ? "/" : `/${id}`;
    return `  { id: ${JSON.stringify(id)}, title: ${JSON.stringify(title)}, route: ${JSON.stringify(route)} },`;
  });
  writeFileSync(
    path.join(projectDir, "src", "data", "routes.ts"),
    `export const routes = [\n${rows.join("\n")}\n] as const;\n`,
    "utf8",
  );
}

function writeSectionRegistry(projectDir: string, inputs: ApprovedBuildInputs): void {
  const rows = inputs.sections.map(
    (section) =>
      `  { id: ${JSON.stringify(section.id)}, title: ${JSON.stringify(sectionLabel(section))}, component: ${JSON.stringify(`src/components/Section${pascal(section.id)}.astro`)} },`,
  );
  writeFileSync(
    path.join(projectDir, "src", "data", "sections.ts"),
    `export const sections = [\n${rows.join("\n")}\n] as const;\n`,
    "utf8",
  );
}

function writeRequirements(
  projectDir: string,
  inputs: ApprovedBuildInputs,
  pageIds: readonly string[],
  features: readonly string[],
): void {
  const ids = [
    "REQ-CHAT-TOKENS",
    "REQ-CHAT-SHELL",
    ...inputs.sections.map((section) => `REQ-CHAT-SECTION-${section.id}`),
    "REQ-CHAT-MOTION",
    "REQ-CHAT-FEATURES",
    "REQ-CHAT-QUALITY",
    "REQ-CHAT-CHECK",
    ...pageIds.map((id) => `REQ-PAGE-${id}`),
    ...features.map((feature) => featureRequirement(feature)),
  ];
  writeFileSync(
    path.join(projectDir, "src", "data", "requirements.ts"),
    `export const requirements = ${JSON.stringify(ids, null, 2)} as const;\n`,
    "utf8",
  );
}

function writeFonts(projectDir: string, inputs: ApprovedBuildInputs): void {
  const display = inputs.font.display.trim() || "Fraunces";
  const body = inputs.font.body.trim() || "Source Sans 3";
  const imports = uniqueFiles([stylesheetFor(display), stylesheetFor(body)])
    .map((href) => `@import url("${href}");`)
    .join("\n");
  const css = `${imports}

:root {
  --font-display: "${display}", serif;
  --font-body: "${body}", sans-serif;
}

html, body {
  font-family: var(--font-body);
}

h1, h2, h3, .display {
  font-family: var(--font-display);
}
`;
  writeFileSync(path.join(projectDir, "src", "styles", "fonts.css"), css, "utf8");
}

function stylesheetFor(family: string): string {
  const row = TYPE_LIBRARY.find((pair) => pair.display === family || pair.body === family);
  if (row?.source.includes("fonts.google.com") === true) {
    const query = family.trim().replace(/\s+/g, "+");
    return `https://fonts.googleapis.com/css2?family=${query}:wght@400;500;600;700&display=swap`;
  }
  const slugName = family.trim().toLowerCase().replace(/\s+/g, "-");
  return `https://api.fontshare.com/v2/css?f[]=${slugName}@400,500,600,700&display=swap`;
}

function copyLogo(projectDir: string, inputs: ApprovedBuildInputs): void {
  const source = logoAbs(projectDir, inputs);
  if (source === "") return;
  const dest = path.join(projectDir, "public", logoPublicName(inputs));
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(source, dest);
}

function copyMotionMedia(projectDir: string, inputs: ApprovedBuildInputs): void {
  mkdirSync(path.join(projectDir, "public", "transitions"), { recursive: true });
  for (const seam of inputs.transitions) {
    const rel = seam.clip !== "" ? seam.clip : transitionClipRel(seam.from, seam.to, seam.transition);
    const source = path.join(projectDir, rel);
    if (!existsSync(source)) continue;
    cpSync(source, path.join(projectDir, "public", "transitions", path.basename(source)));
  }
  const films = [
    path.join(projectDir, ".hitchhiker", "assets", "generated", "hero-film.mp4"),
    path.join(projectDir, "src", "assets", "generated", "hero-film.mp4"),
    path.join(projectDir, "public", "hero-film.mp4"),
  ];
  for (const film of films) {
    if (!existsSync(film) || !statSync(film).isFile()) continue;
    const dest = path.join(projectDir, "public", "hero-film.mp4");
    if (path.resolve(film) !== path.resolve(dest)) cpSync(film, dest);
    break;
  }
}

function writeLogoComponent(projectDir: string, inputs: ApprovedBuildInputs): void {
  const href = `/${logoPublicName(inputs)}`;
  writeFileSync(
    path.join(projectDir, "src", "components", "Logo.astro"),
    `---\nconst alt = "Logo";\n---\n<img class="logo" src="${href}" alt={alt} width="160" height="160" />\n`,
    "utf8",
  );
}

function patchBaseLayout(projectDir: string): void {
  const file = path.join(projectDir, "src", "layouts", "Base.astro");
  if (!existsSync(file)) return;
  let text = readFileSync(file, "utf8");
  if (!text.includes("fonts.css")) {
    text = text.replace('import "../styles/blank.css";', 'import "../styles/blank.css";\nimport "../styles/fonts.css";');
  }
  writeFileSync(file, text, "utf8");
}

function writeProgress(projectDir: string, promptId: string, plan: ChatBuildPlan): void {
  const index = Math.max(0, plan.steps.findIndex((step) => step.id === promptId));
  const step = plan.steps[index];
  const title = step?.title ?? promptId;
  const progress: ChatBuildProgress = {
    promptId,
    title,
    index: index + 1,
    total: plan.steps.length,
    line: `Building ${index + 1} of ${plan.steps.length}: ${title}`,
  };
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, CHAT_BUILD_PROGRESS_REL), `${JSON.stringify(progress, null, 2)}\n`, "utf8");
}

function logoAbs(projectDir: string, inputs: ApprovedBuildInputs): string {
  if (inputs.logo.file === "") return "";
  const file = path.join(projectDir, inputs.logo.file);
  return existsSync(file) ? file : "";
}

function logoPublicName(inputs: ApprovedBuildInputs): string {
  const ext = path.extname(inputs.logo.file || inputs.logo.assetId || "logo.png") || ".png";
  return `logo${ext}`;
}

function sectionImageAbs(projectDir: string, section: ApprovedSectionInput): string {
  if (section.image === "") return "";
  const file = path.join(projectDir, section.image);
  return existsSync(file) ? file : "";
}

function sectionLabel(section: ApprovedSectionInput): string {
  if (section.id === "opening") return "Opening";
  return section.id
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function featureRequirement(feature: string): string {
  return `REQ-FEAT-${slug(feature)}`;
}

function slug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "item";
}

function pascal(value: string): string {
  return slug(value)
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function uniqueFiles(files: readonly string[]): string[] {
  const out: string[] = [];
  for (const file of files) {
    if (file === "" || out.includes(file)) continue;
    out.push(file);
  }
  return out;
}

function readBrief(projectDir: string): string {
  try {
    return readFileSync(path.join(projectDir, ".hitchhiker", "SITE-BRIEF.md"), "utf8");
  } catch {
    return "";
  }
}

function safeFacts(projectDir: string): BriefAnswer[] {
  try {
    return loadFacts(projectDir).answers.map((answer) =>
      answer.status === undefined ? { id: answer.id, value: answer.value } : { id: answer.id, value: answer.value, status: answer.status },
    );
  } catch {
    return [];
  }
}
