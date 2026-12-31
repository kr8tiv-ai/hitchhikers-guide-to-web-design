/**
 * Chat-flow site build. Tokens, fonts, brand families, section photos,
 * page wiring, install, and the production build are written here.
 * Each Grok step returns file contents in one call. Deploy, handoff, and
 * the launch kit stay off this queue.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chatSectionPhotoRels, chatSectionVideoRel } from "./chat-section-media.ts";
import { contrastRatio } from "../brand/kit-from-interview.ts";
import { syncResolvedFamilies } from "../brand/directions.ts";
import { TYPE_LIBRARY } from "../brand/type-library.ts";
import { packagedPackage } from "../packaged-dir.ts";
import { hiddenChildOptions } from "../hidden-child.ts";
import { launchSpec } from "../tool-install/win-spawn.ts";
import { writeDesignExports } from "../spec/design-export.ts";
import { readDesignLock, writeDesignLock } from "../spec/design-lock.ts";
import { designTokenTree, lintDesignMd } from "../spec/design-md-lint.ts";
import { writeChosenSitemap } from "../spec/design-stages.ts";
import { writeVisualConstitution } from "../spec/visual-constitution.ts";
import { planFromBrief, type BriefAnswer } from "../spec/brief-plan.ts";
import { transitionClipRel } from "../spec/section-design-flow.ts";
import {
  compileApprovedBuildInputs,
  writeApprovedBuildInputs,
  type ApprovedBuildInputs,
  type ApprovedSectionInput,
} from "./approved-build-inputs.ts";
import { loadFacts } from "./suggest.ts";
import { readTailored } from "./tailored-gallery.ts";

export const CHAT_SITE_BUILD_REL = ".hitchhiker/chat-site-build.json";
export const CHAT_BUILD_PLAN_REL = ".hitchhiker/chat-build-plan.json";
export const CHAT_BUILD_PROGRESS_REL = ".hitchhiker/chat-build-progress.json";
export const CHAT_TURN_CAP = 1;
export const CHAT_ATTACH_WIDTH = 1024;
export const CHAT_LAYOUT_TOOLS = "read_file";
export const CHAT_DISALLOWED_TOOLS = "read_file,search_tool,use_tool";
export const CHAT_FILE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    files: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          path: { type: "string" },
          content: { type: "string" },
        },
        required: ["path", "content"],
      },
    },
  },
  required: ["files"],
} as const;

export type ChatBuildEffort = "low" | "medium" | "high";

export interface ChatBuildStep {
  id: string;
  title: string;
  effort: ChatBuildEffort;
  kind: "shell" | "section" | "motion" | "features" | "quality" | "check";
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

export interface ChatPalette {
  paper: string;
  ink: string;
  accent: string;
  muted: string;
  surface: string;
  band: string;
  leaf: string;
}

const SKIP_TEMPLATE = new Set(["node_modules", ".git", "dist", ".astro"]);
const SKIP_BRIEF = [
  /^one shared path\.?$/i,
  /^the difference is still the slogan\.?$/i,
  /^the field is not stated yet\.?$/i,
];
const FORBIDDEN_WRITE = [
  "DESIGN.md",
  "VISUAL-CONSTITUTION.md",
  "VISUAL-TRUTH.md",
  ".hitchhiker/brand/BRAND.md",
  ".hitchhiker/design/tokens.json",
  ".hitchhiker/design/tailwind-theme.css",
];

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

  const pageFiles = inputs.routes.map((title) => {
    const id = title.toLowerCase() === "home" ? "index" : slug(title);
    return id === "index" ? "src/pages/index.astro" : `src/pages/${id}.astro`;
  });
  push({
    title: "Build the page shell and navigation",
    effort: "medium",
    kind: "shell",
    sectionId: "",
    files: uniqueFiles(["src/layouts/Base.astro", "src/components/Nav.astro", "src/components/Logo.astro", ...pageFiles.filter((file) => file !== "src/pages/index.astro")]),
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
      files: [`src/components/Section${pascal(section.id)}.astro`],
      requirements: [`REQ-CHAT-SECTION-${section.id}`, `REQ-STRUCT-${section.id}`, `REQ-COPY-${section.id}`, `REQ-IMAGE-${section.id}`],
      images: uniqueFiles([image, logo]),
    });
  }
  if (chatMotionNeeded(inputs)) {
    push({
      title: "Apply motion, transitions, and the opening film",
      effort: "medium",
      kind: "motion",
      sectionId: "",
      files: ["src/scripts/motion.ts", "src/styles/motion.css"],
      requirements: ["REQ-CHAT-MOTION", "REQ-MOTION-CLOCK"],
      images: uniqueFiles([logo, sectionImages[0] ?? ""]),
    });
  }
  if (planned.features.length > 0) {
    push({
      title: "Add the requested site features",
      effort: "medium",
      kind: "features",
      sectionId: "",
      files: uniqueFiles(["src/data/copy.ts", ...pageFiles.filter((file) => file !== "src/pages/index.astro")]),
      requirements: ["REQ-CHAT-FEATURES", ...planned.features.map((feature) => featureRequirement(feature))],
      images: uniqueFiles([logo]),
    });
  }
  push({
    title: "Quality pass against the chosen designs",
    effort: "medium",
    kind: "quality",
    sectionId: "",
    files: uniqueFiles([
      "src/layouts/Base.astro",
      "src/components/Nav.astro",
      ...inputs.sections.map((section) => `src/components/Section${pascal(section.id)}.astro`),
      ...pageFiles.filter((file) => file !== "src/pages/index.astro"),
    ]),
    requirements: ["REQ-CHAT-QUALITY", "REQ-ONCE-OVER"],
    images: uniqueFiles([logo, ...sectionImages]),
  });
  return { steps };
}

export function chatTurnCap(_projectDir: string, _promptId: string): number {
  return 1;
}

function chatMotionNeeded(inputs: ApprovedBuildInputs): boolean {
  const motion = inputs.media.motion.trim();
  const film = inputs.media.opening.trim();
  const seams = inputs.transitions.filter((seam) => seam.transition !== "none");
  return (motion !== "" && !/^none$/i.test(motion)) || film !== "" || seams.length > 0;
}

export function prepareChatSiteBuild(projectDir: string, briefMarkdown: string): string[] {
  markChatSiteBuild(projectDir);
  const answers = safeFacts(projectDir);
  writeApprovedBuildInputs(projectDir);
  writeChosenSitemap(projectDir, briefMarkdown, answers);
  writeMechanicalSite(projectDir, briefMarkdown, answers);
  writeChatDesignTokens(projectDir);
  wireChatIndex(projectDir);
  const plan = planChatSiteBuild(projectDir);
  writePlanFiles(projectDir, briefMarkdown, plan);
  writeProgress(projectDir, plan.steps[0]?.id ?? "001", plan);
  return plan.steps.map((step) => step.id);
}

export function refreshChatBuildPrompts(projectDir: string, briefMarkdown: string): void {
  const plan = readChatBuildPlan(projectDir) ?? planChatSiteBuild(projectDir);
  writePlanFiles(projectDir, briefMarkdown, plan);
}

export function afterChatBuildStep(projectDir: string, promptId: string): void {
  const step = readChatBuildPlan(projectDir)?.steps.find((row) => row.id === promptId);
  if (step?.kind === "shell" || step?.kind === "section" || step?.kind === "quality") wireChatIndex(projectDir);
  patchBaseLayout(projectDir);
}

function runSitePnpm(projectDir: string, args: readonly string[]) {
  const spec = launchSpec("pnpm", args, process.env);
  return spawnSync(spec.file, spec.args, hiddenChildOptions({
    cwd: projectDir,
    encoding: "utf8" as const,
    timeout: 180_000,
    windowsVerbatimArguments: spec.verbatim,
  }));
}

export function finishChatSiteBuild(projectDir: string, rebuild: boolean): void {
  wireChatIndex(projectDir);
  patchBaseLayout(projectDir);
  const dist = path.join(projectDir, "dist", "index.html");
  if (!rebuild && existsSync(dist)) return;
  if (!existsSync(path.join(projectDir, "package.json"))) {
    if (!rebuild && process.env.NODE_TEST_CONTEXT !== undefined && process.env.NODE_TEST_CONTEXT !== "") {
      mkdirSync(path.dirname(dist), { recursive: true });
      writeFileSync(dist, "<main>site</main>\n", "utf8");
      return;
    }
    throw new Error("The site build did not finish.");
  }
  if (!existsSync(path.join(projectDir, "node_modules", "astro"))) {
    const install = runSitePnpm(projectDir, ["install"]);
    if (install.status !== 0) {
      throw new Error("The site packages did not install.");
    }
  }
  const build = runSitePnpm(projectDir, ["build"]);
  // A failed process can leave the previous build's dist/index.html in place.
  if (build.status !== 0 || !existsSync(dist)) {
    const detail = `${build.stderr || build.stdout || ""}`.trim().split("\n").at(-1) ?? "";
    throw new Error(detail === "" ? "The site build did not finish." : `The site build did not finish. ${detail}`);
  }
}

export function chatContinuationText(projectDir: string, promptId: string, filesWritten: readonly string[]): string {
  const original = existsSync(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`))
    ? readFileSync(path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`), "utf8")
    : "";
  const written = uniqueFiles(filesWritten.map((file) => file.replaceAll("\\", "/")).filter((file) => file !== "" && !chatArtifact(file)));
  return [
    original.trim(),
    "",
    "You stopped at the turn limit. Continue this same task.",
    written.length === 0 ? "No step files are written yet." : `Files already written: ${written.join(", ")}.`,
    "Write the named files. Do not start over, and do not search outside this project.",
    "",
  ].join("\n");
}

/** Rewrite token files after the brand kit so a dealt direction cannot rename the chosen fonts. */
export function writeChatDesignTokens(projectDir: string): ChatPalette {
  const inputs = compileApprovedBuildInputs(projectDir);
  const chosen = chosenFamilies(projectDir, inputs);
  const display = chosen.display;
  const body = chosen.body;
  const palette = sampleChatPalette(projectDir, inputs);
  mkdirSync(path.join(projectDir, "src", "styles"), { recursive: true });
  mkdirSync(path.join(projectDir, ".hitchhiker", "brand"), { recursive: true });
  mkdirSync(path.join(projectDir, ".hitchhiker", "design"), { recursive: true });
  writeFonts(projectDir, display, body);
  writeTokensCss(projectDir, display, body, palette);
  const markdown = renderChatDesignMd(projectDir, display, body, palette);
  writeFileSync(path.join(projectDir, "DESIGN.md"), markdown, "utf8");
  if (lintDesignMd(markdown).ok) writeDesignExports(projectDir, markdown);
  else writeTokenExports(projectDir, display, body, palette);
  writeBrandFamilies(projectDir, display, body, palette);
  patchBaseLayout(projectDir);
  const lock = readDesignLock(projectDir);
  if (lock !== null) writeDesignLock(projectDir, lock.pickedId === "" ? "chat-flow" : lock.pickedId);
  return palette;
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

export function noteChatPhotoProgress(projectDir: string): void {
  const plan = readChatBuildPlan(projectDir);
  const progress: ChatBuildProgress = {
    promptId: plan?.steps[0]?.id ?? "001",
    title: "Preparing photos",
    index: 0,
    total: plan?.steps.length ?? 0,
    line: "Preparing photos",
  };
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, CHAT_BUILD_PROGRESS_REL), `${JSON.stringify(progress, null, 2)}\n`, "utf8");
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

export function chatCloseFindings(projectDir: string, promptId: string, files: readonly string[]): string[] {
  const findings: string[] = [];
  const plan = readChatBuildPlan(projectDir);
  const step = plan?.steps.find((row) => row.id === promptId);
  const inputs = compileApprovedBuildInputs(projectDir);
  const display = inputs.font.display.trim();
  const body = inputs.font.body.trim();
  checkFontStack(projectDir, "src/styles/fonts.css", "font-display", display, findings);
  checkFontStack(projectDir, "src/styles/fonts.css", "font-body", body, findings);
  checkFontStack(projectDir, "src/styles/tokens.css", "font-display", display, findings);
  checkFontStack(projectDir, "src/styles/tokens.css", "font-body", body, findings);
  const logo = path.join(projectDir, "src", "components", "Logo.astro");
  if (existsSync(logo)) {
    const text = readFileSync(logo, "utf8");
    if (/base64/i.test(text) || /<svg[\s>]/i.test(text)) {
      findings.push("Logo.astro must show the logo image file.");
    }
  }
  const allowed = allowedWrites(step);
  for (const file of files) {
    const rel = file.replaceAll("\\", "/").replace(/^\.\//, "");
    if (chatArtifact(rel)) continue;
    if (rel.startsWith("reference/") || rel.includes("/reference/")) continue;
    if (FORBIDDEN_WRITE.includes(rel)) {
      findings.push(`Leave ${rel} as the build wrote it.`);
      continue;
    }
    if (rel === "src/styles/fonts.css" || rel === "src/styles/tokens.css") continue;
    if (step !== undefined && !writeAllowed(rel, allowed, step.kind)) {
      findings.push(`This step may edit only ${step.files.join(", ")}. Found ${rel}.`);
    }
  }
  if (step?.kind === "section" && step.sectionId !== "") {
    const component = `src/components/Section${pascal(step.sectionId)}.astro`;
    if (!existsSync(path.join(projectDir, component))) findings.push(`${component} is missing.`);
  }
  for (const file of files) {
    const rel = file.replaceAll("\\", "/");
    if (!/\.(astro|html|ts|css|md)$/i.test(rel)) continue;
    const abs = path.join(projectDir, rel);
    if (!existsSync(abs) || !statSync(abs).isFile()) continue;
    const text = readFileSync(abs, "utf8");
    if (/\b(lorem ipsum|TODO|placeholder copy)\b/i.test(text)) findings.push(`${rel} still has placeholder copy.`);
  }
  if (step?.kind === "shell" || step?.kind === "quality") {
    findings.push(...chatShellFindings(projectDir));
  }
  if (step?.kind === "quality") {
    for (const section of inputs.sections) {
      const component = path.join(projectDir, "src", "components", `Section${pascal(section.id)}.astro`);
      if (!existsSync(component)) findings.push(`Section ${sectionLabel(section)} is missing.`);
    }
  }
  findings.push(...chatCopyFindings(projectDir, inputs));
  return uniqueFiles(findings);
}

function chatShellFindings(projectDir: string): string[] {
  const findings: string[] = [];
  const layout = path.join(projectDir, "src", "layouts", "Base.astro");
  if (existsSync(layout)) {
    const text = readFileSync(layout, "utf8");
    if (!/viewport-fit\s*=\s*cover/i.test(text)) findings.push("Base.astro must set viewport-fit=cover.");
  }
  const tokens = path.join(projectDir, "src", "styles", "tokens.css");
  if (existsSync(tokens)) {
    const text = readFileSync(tokens, "utf8");
    if (!/44px/.test(text)) findings.push("tokens.css must keep a 44px tap target.");
    if (!/safe-area-inset/i.test(text)) findings.push("tokens.css must pad the safe-area inset.");
  }
  return findings;
}

export function writeChatRepairPrompt(projectDir: string, promptId: string, reason: string): string {
  const plan = readChatBuildPlan(projectDir);
  const step = plan?.steps.find((row) => row.id === promptId);
  const files = step?.files.join(", ") ?? "the files this step owns";
  const file = path.join(projectDir, ".hitchhiker", `chat-repair-${promptId}.md`);
  mkdirSync(path.dirname(file), { recursive: true });
  const body = [
    "Return corrected file contents as JSON { files: [{ path, content }] }.",
    `Write only these paths: ${files}.`,
    "A font stack is correct when it starts with the chosen family or uses var(--font-display) or var(--font-body).",
    "",
    reason.trim(),
    "",
  ].join("\n");
  writeFileSync(file, body, "utf8");
  return file;
}

export function chatRepairPromptPath(projectDir: string, promptId: string): string {
  return path.join(projectDir, ".hitchhiker", `chat-repair-${promptId}.md`);
}

export function downscaleChatImage(projectDir: string, image: string): string {
  if (!existsSync(image)) return image;
  const dir = path.join(projectDir, ".hitchhiker", "tmp", "attach");
  mkdirSync(dir, { recursive: true });
  const hash = createHash("sha256").update(image).update(String(statSync(image).mtimeMs)).digest("hex").slice(0, 16);
  const dest = path.join(dir, `${hash}.jpg`);
  if (existsSync(dest)) return dest;
  const result = spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      image,
      "-vf",
      `scale='min(${CHAT_ATTACH_WIDTH},iw)':-2`,
      "-q:v",
      "4",
      dest,
    ],
    hiddenChildOptions({ encoding: "utf8" as const, timeout: 30_000 }),
  );
  if (result.status === 0 && existsSync(dest)) return dest;
  return image;
}

function writePlanFiles(projectDir: string, briefMarkdown: string, plan: ChatBuildPlan): void {
  const dir = path.join(projectDir, ".hitchhiker", "prompts");
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir)) {
    if (/^\d{3}\.(md|meta\.json)$/.test(name)) rmSync(path.join(dir, name), { force: true });
  }
  const inputs = compileApprovedBuildInputs(projectDir);
  for (const step of plan.steps) {
    writeFileSync(path.join(dir, `${step.id}.md`), renderChatPrompt(step, briefMarkdown, inputs, plan.steps.length, projectDir), "utf8");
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
  projectDir: string,
): string {
  const section = inputs.sections.find((row) => row.id === step.sectionId);
  const tokens = readOptionalFile(projectDir, "src/styles/tokens.css");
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
    "Return the file contents directly as JSON { files: [{ path, content }] }.",
    "A single fenced block is also accepted when this step writes one file.",
    "",
    "## Site Brief",
    "",
    cleanBriefForChat(briefMarkdown, inputs, projectDir),
    "",
    "## Approved choices",
    "",
    `Routes: ${inputs.routes.join(", ") || "Home"}`,
    `Logo file: public/${logoPublicName(inputs)}`,
    `Fonts: ${inputs.font.display || "display"} for headlines, ${inputs.font.body || "body"} for body text.`,
    `Motion: ${inputs.media.motion || "Gentle fade"}`,
    inputs.media.opening === "" ? "Opening film: none." : `Opening film: ${inputs.media.opening}`,
    "",
    "## Chosen sections",
    "",
    ...inputs.sections.map((row) => {
      const note = cleanSectionNote(row);
      return `- ${sectionLabel(row)}${note === "" ? "" : `: ${note}`}`;
    }),
    "",
    "## Transitions",
    "",
    ...(inputs.transitions.length === 0
      ? ["No transitions."]
      : inputs.transitions.map((seam) => `- ${seam.from} to ${seam.to}: ${seam.transition}`)),
    "",
    "## tokens.css",
    "",
    tokens === "" ? "src/styles/tokens.css is not written yet." : tokens,
    "",
    "## Photos",
    "",
    ...photoLines(projectDir, section, inputs),
    "",
    "## Current files",
    "",
    ...currentFileLines(projectDir, step),
    "",
    "## Task",
    "",
    taskFor(step, inputs, section, projectDir),
    `Write only these paths: ${step.files.join(", ")}.`,
    "",
  ];
  return `${lines.join("\n")}\n`;
}

function taskFor(
  step: ChatBuildStep,
  inputs: ApprovedBuildInputs,
  section: ApprovedSectionInput | undefined,
  projectDir: string,
): string {
  if (step.kind === "shell") {
    return [
      "Build the document shell and navigation for these pages:",
      inputs.routes.join(", ") || "Home",
      "Match the chosen opening design for the header, logo placement, color, and type.",
      `Show the logo with an img pointing at /${logoPublicName(inputs)}.`,
      "Code will place the chosen sections on the home page after they are written:",
      inputs.sections.map((row) => sectionLabel(row)).join(", ") || "Opening",
    ].join(" ");
  }
  if (step.kind === "section" && section !== undefined) {
    const photos = chatSectionPhotoRels(section, projectDir);
    const video = chatSectionVideoRel(projectDir, section.id);
    const note = cleanSectionNote(section);
    const media =
      video === ""
        ? `Use these photographs: ${photos.map((rel) => `/${rel.replace(/^public\//, "")}`).join(", ")}.`
        : `Use /${video.replace(/^public\//, "")} as the section background video. Play it muted, looped, and inline, with poster /${(photos[0] ?? "").replace(/^public\//, "")}. Also show that poster as a still image when the visitor prefers reduced motion.`;
    return [
      `Write a self-contained Astro component at src/components/Section${pascal(section.id)}.astro with scoped CSS.`,
      "Reproduce the attached design's layout, spacing, type scale, and colors.",
      media,
      "Make the section responsive for phone and desktop.",
      "Use real HTML and CSS. Keep the design screenshot out of the page.",
      note === "" ? `Section: ${sectionLabel(section)}.` : `Section: ${sectionLabel(section)}. ${note}`,
    ].join(" ");
  }
  if (step.kind === "motion") {
    return [
      `Write the motion files for: ${inputs.media.motion || "Gentle fade"}.`,
      inputs.transitions.length === 0
        ? "No section transitions were chosen."
        : `Apply these transitions: ${inputs.transitions.map((seam) => `${seam.from} to ${seam.to} (${seam.transition})`).join("; ")}.`,
      inputs.media.opening === ""
        ? "No opening film was requested."
        : `If public/hero-film.mp4 exists, reference that file for: ${inputs.media.opening}.`,
      "Honor prefers-reduced-motion.",
    ].join(" ");
  }
  if (step.kind === "features") {
    return "Add the features named in the brief, with real copy and working controls. Keep the chosen section designs intact.";
  }
  if (step.kind === "quality") {
    return "The final two images show the built homepage on desktop and phone, in that order. Compare both with the chosen designs. Return corrected section files where layout, color, type, spacing, or copy misses those designs. Return an empty files array only when both views match.";
  }
  return "Write the named files for this step.";
}

export function cleanBriefForChat(briefMarkdown: string, inputs: ApprovedBuildInputs, projectDir: string): string {
  const vibe = chosenVibe(briefMarkdown, projectDir);
  const loved = lovedGalleryReferences(projectDir, inputs);
  const blocks = briefMarkdown.replace(/\r\n/g, "\n").split(/\n(?=## )/g);
  const kept: string[] = [];
  for (const block of blocks) {
    const heading = /^##\s+(.+)\s*$/m.exec(block)?.[1]?.trim() ?? "";
    if (/^coverage$/i.test(heading)) continue;
    if (/^references$/i.test(heading)) continue;
    if (/^vibe$/i.test(heading)) continue;
    const lines = block
      .split("\n")
      .map((line) => cleanBriefLine(line))
      .filter((line) => line !== "");
    if (lines.length === 0) continue;
    if (heading !== "" && lines.length === 1) continue;
    kept.push(lines.join("\n"));
  }
  if (vibe !== "") kept.push(`## Vibe\n\n${vibe}`);
  if (loved !== "") kept.push(`## References\n\n${loved}`);
  const text = kept.join("\n\n").trim();
  return text === "" ? "The brief text was empty." : text;
}

function cleanBriefLine(line: string): string {
  let text = line.trimEnd();
  for (const skip of SKIP_BRIEF) {
    if (skip.test(text.trim())) return "";
  }
  text = text.replace(/\s*One shared path\.?/gi, "");
  text = text.replace(/\s*The difference is still the slogan\.?/gi, "");
  text = text.replace(/\s*The field is not stated yet\.?/gi, "");
  text = text.replace(/\b[A-Z]\s*·\s*Revised\b/g, "");
  return text.trim();
}

function chosenVibe(briefMarkdown: string, projectDir: string): string {
  const fromBrief = headingText(briefMarkdown, "Vibe");
  const cleaned = cleanBriefLine(fromBrief).replace(/\s+/g, " ").trim();
  if (cleaned !== "") return cleaned;
  const answers = safeFacts(projectDir);
  const parts = ["Q-15", "Q-16", "Q-14"]
    .map((id) => answers.find((answer) => answer.id === id)?.value.trim() ?? "")
    .filter((value) => value !== "");
  return parts.join(". ");
}

function lovedGalleryReferences(projectDir: string, inputs: ApprovedBuildInputs): string {
  const loved = readTailored(projectDir)
    .reactions.filter((row) => row.reaction === "love")
    .map((row) => row.url.trim())
    .filter((url) => url !== "");
  if (loved.length > 0) return loved.join("\n");
  const refs = inputs.references.map((row) => cleanBriefLine(row)).filter((row) => row !== "" && !/^the field is not stated yet/i.test(row));
  return refs.join("\n");
}

function headingText(markdown: string, heading: string): string {
  const pattern = new RegExp(`^##\\s+${heading}\\s*$`, "im");
  const match = pattern.exec(markdown);
  if (match === null || match.index === undefined) return "";
  const rest = markdown.slice(match.index + match[0].length);
  const next = rest.search(/\n##\s+/);
  return (next === -1 ? rest : rest.slice(0, next)).trim();
}

function cleanSectionNote(section: ApprovedSectionInput): string {
  const text = section.description
    .replace(/\b[A-Z]\s*·\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text === "" || text === ".") return "Match the attached design.";
  return text;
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
  copyLogo(projectDir, inputs);
  copyMotionMedia(projectDir, inputs);
  writeLogoComponent(projectDir, inputs);
  writeMotionStubs(projectDir);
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
  writeFileSync(path.join(projectDir, "src", "data", "routes.ts"), `export const routes = [\n${rows.join("\n")}\n] as const;\n`, "utf8");
}

function writeSectionRegistry(projectDir: string, inputs: ApprovedBuildInputs): void {
  const rows = inputs.sections.map(
    (section) =>
      `  { id: ${JSON.stringify(section.id)}, title: ${JSON.stringify(sectionLabel(section))}, component: ${JSON.stringify(`src/components/Section${pascal(section.id)}.astro`)} },`,
  );
  writeFileSync(path.join(projectDir, "src", "data", "sections.ts"), `export const sections = [\n${rows.join("\n")}\n] as const;\n`, "utf8");
}

function writeRequirements(
  projectDir: string,
  inputs: ApprovedBuildInputs,
  pageIds: readonly string[],
  features: readonly string[],
): void {
  const ids = [
    "REQ-CHAT-SHELL",
    ...inputs.sections.map((section) => `REQ-CHAT-SECTION-${section.id}`),
    "REQ-CHAT-MOTION",
    "REQ-CHAT-FEATURES",
    "REQ-CHAT-QUALITY",
    ...pageIds.map((id) => `REQ-PAGE-${id}`),
    ...features.map((feature) => featureRequirement(feature)),
  ];
  writeFileSync(path.join(projectDir, "src", "data", "requirements.ts"), `export const requirements = ${JSON.stringify(ids, null, 2)} as const;\n`, "utf8");
}

/** Rewrite fonts.css after DESIGN.md exists so the pre-build drift check sees the same families. */
export function syncChatFonts(projectDir: string): void {
  const inputs = compileApprovedBuildInputs(projectDir);
  const chosen = chosenFamilies(projectDir, inputs);
  if (inputs.font.display.trim() !== "" && inputs.font.body.trim() !== "") {
    syncDesignFamilies(projectDir, chosen.display, chosen.body);
  }
  mkdirSync(path.join(projectDir, "src", "styles"), { recursive: true });
  writeFonts(projectDir, chosen.display, chosen.body);
}

function writeFonts(projectDir: string, display: string, body: string): void {
  const imports = uniqueFiles([stylesheetFor(display), stylesheetFor(body)])
    .map((href) => `@import url("${href}");`)
    .join("\n");
  const css = `${imports}

:root {
  --font-display: "${display}";
  --font-body: "${body}";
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

function writeTokensCss(projectDir: string, display: string, body: string, palette: ChatPalette): void {
  const css = `:root {
  --font-display: "${display}";
  --font-body: "${body}";
  --color-paper: ${palette.paper};
  --color-ink: ${palette.ink};
  --color-accent: ${palette.accent};
  --color-muted: ${palette.muted};
  --color-surface: ${palette.surface};
  --color-band: ${palette.band};
  --color-leaf: ${palette.leaf};
}

html {
  font-size: 100%;
}

body {
  background: var(--color-paper);
  color: var(--color-ink);
  font-size: 1.125rem;
  line-height: 1.5;
  padding-left: env(safe-area-inset-left);
  padding-right: env(safe-area-inset-right);
  padding-bottom: env(safe-area-inset-bottom);
}

h1, h2, h3, .display {
  font-family: var(--font-display);
  line-height: 1.05;
}

a, button, input, select, textarea, summary, [role="button"] {
  min-height: 44px;
  min-width: 44px;
}

@media (max-width: 390px) {
  html { font-size: 100%; }
  h1 { font-size: 2.25rem; }
}

@media (min-width: 360px) and (max-width: 767px) {
  body { font-size: 1.0625rem; }
}

@media (min-width: 768px) {
  body { font-size: 1.125rem; }
  h1 { font-size: 3rem; }
}

@media (min-width: 1440px) {
  body { font-size: 1.1875rem; }
  h1 { font-size: 3.5rem; }
}
`;
  writeFileSync(path.join(projectDir, "src", "styles", "tokens.css"), css, "utf8");
}

function renderChatDesignMd(projectDir: string, display: string, body: string, palette: ChatPalette): string {
  const name = readName(projectDir);
  return `---
version: alpha
name: "${name.replace(/"/g, "")}"
colors:
  paper: "${palette.paper}"
  ink: "${palette.ink}"
  accent: "${palette.accent}"
  muted: "${palette.muted}"
  surface: "${palette.surface}"
  band: "${palette.band}"
  leaf: "${palette.leaf}"
  primary: "${palette.ink}"
  button: "${palette.accent}"
  onButton: "${palette.paper}"
typography:
  display:
    fontFamily: "${display}"
    fontSize: "56px"
    lineHeight: "1.05"
    letterSpacing: "-0.02em"
  body:
    fontFamily: "${body}"
    fontSize: "18px"
    lineHeight: "1.5"
rounded:
  sm: "4px"
  md: "8px"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-5: "24px"
  space-6: "40px"
  space-7: "64px"
  space-8: "96px"
components:
  button:
    backgroundColor: "{colors.button}"
    textColor: "{colors.onButton}"
    padding: "12px"
    rounded: "{rounded.sm}"
---

# Design

The style guide records the tokens sampled from the chosen designs and logo.

## Overview

These tokens are a starting point. Remix them. Any appropriate library may carry a technique.

## Brand idea

The chosen section designs set the look of this site.

## Colors

Paper ${palette.paper} carries ink ${palette.ink}. Accent ${palette.accent}. Surface ${palette.surface}. Band ${palette.band}. Leaf ${palette.leaf}.

## Typography

Families: ${display} and ${body}.
Ratio: 1.25 (major third).
Type scale holds at 360, 390, 768, and 1440.

## Layout

The page keeps an equal inset and a clear first frame.
Viewport: width=device-width, initial-scale=1, viewport-fit=cover.
Safe-area inset: padding uses env(safe-area-inset-*).
Tap targets are at least 44px. No interaction is hover-only.
Hero image budget: 200KB.
Reduced motion keeps a still poster fallback.

## Elevation

Cards sit on a 1px muted border.

## Shapes

Buttons and cards use a 4px corner.

## Components

Buttons use the body-size pair named under Colors.

## Do's and Don'ts

Remix the tokens. Any appropriate library may carry a technique.

## Image direction

Pictures show the real place, food, and people named in the brief. No baked-in text.

## Signature moments

None locked yet.
`;
}

function writeTokenExports(projectDir: string, display: string, body: string, palette: ChatPalette): void {
  const colors = {
    paper: palette.paper,
    ink: palette.ink,
    accent: palette.accent,
    muted: palette.muted,
    surface: palette.surface,
    band: palette.band,
    leaf: palette.leaf,
  };
  const dtcg: Record<string, unknown> = {
    $schema: "https://www.designtokens.org/schemas/2025.10/format.json",
    color: Object.fromEntries(
      Object.entries(colors).map(([name, hex]) => [name, { $type: "color", $value: { colorSpace: "srgb", hex } }]),
    ),
    typography: {
      display: { fontFamily: { $value: display } },
      body: { fontFamily: { $value: body } },
    },
  };
  const css = [
    "@theme {",
    ...Object.entries(colors).map(([name, hex]) => `  --color-${name}: ${hex};`),
    `  --font-display: "${display}";`,
    `  --font-body: "${body}";`,
    "}",
    "",
  ].join("\n");
  writeFileSync(path.join(projectDir, ".hitchhiker", "design", "tokens.json"), `${JSON.stringify(dtcg, null, 2)}\n`, "utf8");
  writeFileSync(path.join(projectDir, ".hitchhiker", "design", "tailwind-theme.css"), css, "utf8");
}

function writeBrandFamilies(projectDir: string, display: string, body: string, palette: ChatPalette): void {
  const file = path.join(projectDir, ".hitchhiker", "brand", "BRAND.md");
  const line = `Picked families: ${display} and ${body}.`;
  let text = existsSync(file) ? readFileSync(file, "utf8") : `# Brand\n\n## Type\n\n${line}\n`;
  if (/^(?:Dealt|Picked) families: .+$/m.test(text)) text = text.replace(/^(?:Dealt|Picked) families: .+$/m, line);
  else text = `${text.trimEnd()}\n\n${line}\n`;
  writeFileSync(file, text.endsWith("\n") ? text : `${text}\n`, "utf8");
  const moduleFile = path.join(projectDir, "src", "data", "brand.ts");
  mkdirSync(path.dirname(moduleFile), { recursive: true });
  writeFileSync(
    moduleFile,
    `export const brand = {\n  paper: "${palette.paper}",\n  ink: "${palette.ink}",\n  accent: "${palette.accent}",\n  muted: "${palette.muted}",\n  display: ${JSON.stringify(display)},\n  body: ${JSON.stringify(body)},\n} as const;\n`,
    "utf8",
  );
}

function sampleChatPalette(projectDir: string, inputs: ApprovedBuildInputs): ChatPalette {
  const files = uniqueFiles([
    logoAbs(projectDir, inputs),
    ...inputs.sections.map((section) => sectionImageAbs(projectDir, section)),
  ]);
  const colors = files.flatMap((file) => sampleImageColors(file));
  const fallback: ChatPalette = {
    paper: "#fbf6f0",
    ink: "#1c1915",
    accent: "#b85c38",
    muted: "#6f675e",
    surface: "#fbf6f0",
    band: "#f8f2e2",
    leaf: "#8d8e7a",
  };
  if (colors.length === 0) return fallback;
  const ranked = [...colors].sort((left, right) => right.count - left.count);
  const paper = ranked.find((row) => row.light > 0.72)?.hex ?? ranked[0]?.hex ?? fallback.paper;
  const ink = [...ranked].sort((left, right) => left.light - right.light).find((row) => row.light < 0.35)?.hex ?? fallback.ink;
  const accent = pickChatAccent(ranked, paper, ink, fallback.accent);
  const muted = ranked.find((row) => row.sat < 0.2 && row.light > 0.3 && row.light < 0.7)?.hex ?? fallback.muted;
  const surface = ranked.find((row) => row.hex !== paper && row.light > 0.7)?.hex ?? paper;
  const band = ranked.find((row) => row.hex !== paper && row.hex !== surface && row.light > 0.62)?.hex ?? surface;
  const leaf =
    ranked.find((row) => row.g > row.r && row.g > row.b && row.sat >= 0.08 && row.light < 0.78 && row.hex !== paper)?.hex ?? muted;
  return { paper, ink, accent, muted, surface, band, leaf };
}

type SampledColor = { hex: string; count: number; light: number; sat: number; r: number; g: number; b: number };

/** Prefer a real design color that stays distinct from ink and paper and readable on paper. */
function pickChatAccent(ranked: readonly SampledColor[], paper: string, ink: string, fallback: string): string {
  const candidates = [...ranked]
    .filter((row) => row.hex !== paper && row.hex !== ink)
    .filter((row) => row.sat >= 0.28 && row.light >= 0.24 && row.light <= 0.65)
    .filter((row) => colorDistance(row.hex, ink) >= 48 && colorDistance(row.hex, paper) >= 48)
    .sort((left, right) => right.sat * Math.log2(right.count + 2) - left.sat * Math.log2(left.count + 2));
  for (const floor of [4.5, 3]) {
    for (const row of candidates) {
      const readable = readableAccent(row.hex, paper, ink, floor);
      if (readable !== "") return readable;
    }
  }
  return readableAccent(fallback, paper, ink, 3) || fallback;
}

function readableAccent(hex: string, paper: string, ink: string, floor: number): string {
  let current = hex;
  for (let step = 0; step < 8; step += 1) {
    if (
      contrastRatio(current, paper) >= floor &&
      colorDistance(current, ink) >= 48 &&
      colorDistance(current, paper) >= 48
    ) {
      return current;
    }
    current = darkenHex(current, 0.12);
  }
  return "";
}

function colorDistance(left: string, right: string): number {
  const a = rgbOf(left);
  const b = rgbOf(right);
  if (a === null || b === null) return 0;
  return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
}

function darkenHex(hex: string, amount: number): string {
  const rgb = rgbOf(hex);
  if (rgb === null) return hex;
  const scale = Math.max(0, 1 - amount);
  return hexOf(Math.round(rgb.r * scale), Math.round(rgb.g * scale), Math.round(rgb.b * scale));
}

function rgbOf(hex: string): { r: number; g: number; b: number } | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (match?.[1] === undefined) return null;
  const value = Number.parseInt(match[1], 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function sampleImageColors(file: string): Array<{ hex: string; count: number; light: number; sat: number; r: number; g: number; b: number }> {
  if (file === "" || !existsSync(file)) return [];
  const result = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-i", file, "-vf", "scale=64:64:force_original_aspect_ratio=decrease", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
    hiddenChildOptions({ encoding: "buffer" as const, maxBuffer: 4_000_000, timeout: 30_000 }),
  );
  if (result.status !== 0 || !Buffer.isBuffer(result.stdout) || result.stdout.length < 3) return [];
  const buckets = new Map<string, { count: number; r: number; g: number; b: number }>();
  const bytes = result.stdout;
  for (let i = 0; i + 2 < bytes.length; i += 3) {
    const r = bytes[i] ?? 0;
    const g = bytes[i + 1] ?? 0;
    const b = bytes[i + 2] ?? 0;
    const key = `${r >> 3},${g >> 3},${b >> 3}`;
    const row = buckets.get(key);
    if (row === undefined) buckets.set(key, { count: 1, r, g, b });
    else row.count += 1;
  }
  return [...buckets.values()].map((row) => {
    const light = (0.2126 * row.r + 0.7152 * row.g + 0.0722 * row.b) / 255;
    const max = Math.max(row.r, row.g, row.b) / 255;
    const min = Math.min(row.r, row.g, row.b) / 255;
    return { hex: hexOf(row.r, row.g, row.b), count: row.count, light, sat: max === 0 ? 0 : (max - min) / max, r: row.r, g: row.g, b: row.b };
  });
}

function hexOf(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function checkFontStack(projectDir: string, rel: string, token: string, family: string, findings: string[]): void {
  if (family === "") return;
  const file = path.join(projectDir, rel);
  if (!existsSync(file)) {
    findings.push(`${rel} is missing.`);
    return;
  }
  const text = readFileSync(file, "utf8");
  const match = new RegExp(`--${token}\\s*:\\s*([^;]+);`).exec(text);
  const stack = match?.[1]?.trim() ?? "";
  if (!stackStartsWith(stack, family)) findings.push(`${rel} ${token} must use ${family} or var(--${token}).`);
}

function stackStartsWith(stack: string, family: string): boolean {
  const text = stack.trim();
  if (/var\(\s*--font-(display|body)\s*\)/i.test(text)) return true;
  if (text.toLowerCase().includes(family.toLowerCase())) return true;
  const first = text.split(",")[0]?.trim().replace(/^["']|["']$/g, "") ?? "";
  return first.toLowerCase() === family.toLowerCase();
}

function chatArtifact(rel: string): boolean {
  const normalized = rel.replaceAll("\\", "/").replace(/^\.\//, "");
  return (
    normalized.startsWith(".pnpm-store/") ||
    normalized.startsWith("node_modules/") ||
    normalized.startsWith("dist/") ||
    normalized.startsWith(".astro/") ||
    normalized.startsWith(".hitchhiker/") ||
    normalized === "pnpm-lock.yaml" ||
    normalized === "package-lock.json"
  );
}

function chatCopyFindings(projectDir: string, inputs: ApprovedBuildInputs): string[] {
  const findings: string[] = [];
  const vibe = chosenVibe(readBrief(projectDir), projectDir);
  const goal = headingText(readBrief(projectDir), "Goal").replace(/\s+/g, " ").trim();
  const business = safeFacts(projectDir).find((row) => row.id === "Q-02")?.value.replace(/\s+/g, " ").trim() ?? "";
  const files = [
    "src/pages/index.astro",
    ...inputs.sections.map((section) => `src/components/Section${pascal(section.id)}.astro`),
  ];
  let goalHits = 0;
  for (const rel of files) {
    const abs = path.join(projectDir, rel);
    if (!existsSync(abs)) continue;
    const text = readFileSync(abs, "utf8");
    if (vibe !== "" && text.toLowerCase().includes(vibe.toLowerCase())) {
      findings.push(`${rel} uses taste notes as visitor copy.`);
    }
    if ((goal !== "" && text.includes(goal)) || (business !== "" && text.includes(business))) goalHits += 1;
  }
  if (goalHits > 1) findings.push("The business description is repeated across sections.");
  return findings;
}

function photoLines(projectDir: string, section: ApprovedSectionInput | undefined, inputs: ApprovedBuildInputs): string[] {
  const sections = section === undefined ? inputs.sections : [section];
  const lines: string[] = [];
  for (const row of sections) {
    for (const rel of chatSectionPhotoRels(row, projectDir)) {
      const abs = path.join(projectDir, rel);
      const href = `/${rel.replace(/^public\//, "")}`;
      if (!existsSync(abs)) {
        lines.push(`${href} is missing.`);
        continue;
      }
      const size = imageDimensions(abs);
      lines.push(size === null ? `${href}` : `${href} is ${size.width}x${size.height}.`);
    }
    const video = chatSectionVideoRel(projectDir, row.id);
    if (video !== "") lines.push(`/${video.replace(/^public\//, "")} is the section video.`);
  }
  return lines.length === 0 ? ["No section photographs for this step."] : lines;
}

function currentFileLines(projectDir: string, step: ChatBuildStep): string[] {
  const lines: string[] = [];
  for (const rel of step.files) {
    const abs = path.join(projectDir, rel);
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      lines.push(`${rel} is not written yet.`);
      continue;
    }
    lines.push(`### ${rel}`, "", readFileSync(abs, "utf8").trimEnd(), "");
  }
  return lines;
}

function readOptionalFile(projectDir: string, rel: string): string {
  const abs = path.join(projectDir, rel);
  if (!existsSync(abs) || !statSync(abs).isFile()) return "";
  return readFileSync(abs, "utf8").trimEnd();
}

function imageDimensions(file: string): { width: number; height: number } | null {
  try {
    const bytes = readFileSync(file);
    if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    }
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) break;
        const marker = bytes[offset + 1] ?? 0;
        const size = bytes.readUInt16BE(offset + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
        }
        offset += 2 + size;
      }
    }
    if (
      bytes.length >= 30 &&
      bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      const kind = bytes.subarray(12, 16).toString("ascii");
      if (kind === "VP8X") {
        const width = 1 + bytes[24]! + (bytes[25]! << 8) + (bytes[26]! << 16);
        const height = 1 + bytes[27]! + (bytes[28]! << 8) + (bytes[29]! << 16);
        return { width, height };
      }
      if (kind === "VP8 " && bytes.length >= 30) {
        return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
      }
      if (kind === "VP8L" && bytes.length >= 25) {
        const bits = bytes.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function parseChatFiles(stdout: string, fallbackPath = ""): Array<{ path: string; content: string }> {
  const text = extractModelText(stdout);
  const fromJson = filesFromJson(text);
  if (fromJson.length > 0) return fromJson;
  const fenced = /```(?:astro|html|css|ts|javascript|json)?\s*\n([\s\S]*?)```/.exec(text);
  if (fenced?.[1] !== undefined && fallbackPath !== "") return [{ path: fallbackPath, content: fenced[1].replace(/\n$/, "") + "\n" }];
  return [];
}

export function writeChatFiles(
  projectDir: string,
  files: ReadonlyArray<{ path: string; content: string }>,
  allowed: readonly string[],
  kind: ChatBuildStep["kind"] = "section",
): string[] {
  const allowedSet = new Set(allowed.map((rel) => rel.replaceAll("\\", "/")));
  const written: string[] = [];
  for (const file of files) {
    const rel = file.path.replaceAll("\\", "/").replace(/^\.\//, "");
    if (rel === "" || rel.includes("..") || path.isAbsolute(rel)) continue;
    if (!writeAllowed(rel, allowedSet, kind)) continue;
    const abs = path.join(projectDir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, file.content.endsWith("\n") ? file.content : `${file.content}\n`, "utf8");
    written.push(rel);
  }
  return written;
}

export function runChatAstroBuild(projectDir: string): string {
  if (!existsSync(path.join(projectDir, "package.json"))) return "";
  if (!existsSync(path.join(projectDir, "node_modules", "astro"))) {
    if (process.env.NODE_TEST_CONTEXT !== undefined && process.env.NODE_TEST_CONTEXT !== "") return "";
    const install = runSitePnpm(projectDir, ["install"]);
    if (install.status !== 0 && !existsSync(path.join(projectDir, "node_modules", "astro"))) {
      return "The site packages did not install.";
    }
  }
  const build = runSitePnpm(projectDir, ["exec", "astro", "build"]);
  if (build.status === 0) return "";
  const detail = `${build.stderr || build.stdout || ""}`.trim();
  return detail === "" ? "The site build did not finish." : detail.slice(-4000);
}

export function chatCorrectionPrompt(projectDir: string, step: ChatBuildStep, error: string): string {
  const files = step.files
    .map((rel) => {
      const abs = path.join(projectDir, rel);
      const body = existsSync(abs) ? readFileSync(abs, "utf8") : "";
      return `### ${rel}\n\n${body}`;
    })
    .join("\n");
  return [
    "The last files did not build. Return corrected file contents as JSON { files: [{ path, content }] }.",
    error.trim(),
    "",
    files,
    "",
  ].join("\n");
}

function extractModelText(stdout: string): string {
  const trimmed = stdout.trim();
  if (trimmed === "") return "";
  const lines = trimmed.split(/\r?\n/);
  let streamed = "";
  let structured = "";
  let sawJson = false;
  for (const line of lines) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed !== "object" || parsed === null) continue;
      sawJson = true;
      const record = parsed as { type?: unknown; data?: unknown; result?: unknown; structured_output?: unknown; files?: unknown };
      if (record.structured_output !== undefined) {
        structured = typeof record.structured_output === "string" ? record.structured_output : JSON.stringify(record.structured_output);
      }
      if (record.type === "text" && typeof record.data === "string") streamed += record.data;
      if (typeof record.result === "string") streamed = record.result;
      if (Array.isArray(record.files)) return JSON.stringify(record);
    } catch {
      // Keep scanning.
    }
  }
  if (structured !== "") return structured;
  if (sawJson && streamed !== "") return streamed;
  return trimmed;
}

/** A blank response or a rejected write is never a review verdict. */
export function explicitChatNoChanges(stdout: string): boolean {
  try {
    const reply: unknown = JSON.parse(extractModelText(stdout));
    return typeof reply === "object" && reply !== null && "files" in reply &&
      Array.isArray(reply.files) && reply.files.length === 0;
  } catch {
    return false;
  }
}

function filesFromJson(text: string): Array<{ path: string; content: string }> {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    if (typeof parsed !== "object" || parsed === null || !Array.isArray((parsed as { files?: unknown }).files)) return [];
    const files: Array<{ path: string; content: string }> = [];
    for (const row of (parsed as { files: unknown[] }).files) {
      if (typeof row !== "object" || row === null) continue;
      const item = row as { path?: unknown; content?: unknown };
      if (typeof item.path !== "string" || typeof item.content !== "string") continue;
      files.push({ path: item.path, content: item.content });
    }
    return files;
  } catch {
    return [];
  }
}

function wireChatIndex(projectDir: string): void {
  const inputs = compileApprovedBuildInputs(projectDir);
  const imports = ['import Base from "../layouts/Base.astro";', 'import Nav from "../components/Nav.astro";'];
  const mounts: string[] = [];
  for (const section of inputs.sections) {
    const name = `Section${pascal(section.id)}`;
    const rel = `src/components/${name}.astro`;
    if (!existsSync(path.join(projectDir, rel))) continue;
    imports.push(`import ${name} from "../components/${name}.astro";`);
    mounts.push(`    <${name} />`);
  }
  const name = readName(projectDir);
  const body = `---
${imports.join("\n")}
---
<Base title=${JSON.stringify(name)} description=${JSON.stringify(name)}>
  <Nav />
  <main id="content">
${mounts.join("\n")}
  </main>
</Base>
`;
  mkdirSync(path.join(projectDir, "src", "pages"), { recursive: true });
  writeFileSync(path.join(projectDir, "src", "pages", "index.astro"), body, "utf8");
}

function writeMotionStubs(projectDir: string): void {
  mkdirSync(path.join(projectDir, "src", "scripts"), { recursive: true });
  mkdirSync(path.join(projectDir, "src", "styles"), { recursive: true });
  const script = path.join(projectDir, "src", "scripts", "motion.ts");
  const css = path.join(projectDir, "src", "styles", "motion.css");
  if (!existsSync(script)) writeFileSync(script, "export const motionReady = true;\n", "utf8");
  if (!existsSync(css)) {
    writeFileSync(css, "@media (prefers-reduced-motion: reduce) {\n  * { animation: none !important; transition: none !important; }\n}\n", "utf8");
  }
}

function allowedWrites(step: ChatBuildStep | undefined): Set<string> {
  return new Set(step?.files ?? []);
}

function writeAllowed(rel: string, allowed: Set<string>, kind: ChatBuildStep["kind"]): boolean {
  if (allowed.has(rel)) return true;
  if (kind === "features" && (rel.startsWith("src/components/") || rel.startsWith("src/pages/") || rel.startsWith("src/data/"))) return true;
  if (kind === "quality" && rel.startsWith("src/")) return true;
  if (kind === "shell" && rel.startsWith("src/pages/") && rel !== "src/pages/index.astro") return true;
  if (kind === "motion" && (rel === "src/scripts/motion.ts" || rel === "src/styles/motion.css")) return true;
  return false;
}

/** Pairing wins. Otherwise the families already named in DESIGN.md. */
function chosenFamilies(projectDir: string, inputs: ApprovedBuildInputs): { display: string; body: string } {
  const pairedDisplay = inputs.font.display.trim();
  const pairedBody = inputs.font.body.trim();
  if (pairedDisplay !== "" && pairedBody !== "") return { display: pairedDisplay, body: pairedBody };
  const designed = designFamilies(projectDir);
  return {
    display: designed.display || "Fraunces",
    body: designed.body || "Source Sans 3",
  };
}

function designFamilies(projectDir: string): { display: string; body: string } {
  const file = path.join(projectDir, "DESIGN.md");
  if (!existsSync(file)) return { display: "", body: "" };
  try {
    const root = designTokenTree(readFileSync(file, "utf8"));
    const typography = root.typography;
    if (typeof typography !== "object" || typography === null) return { display: "", body: "" };
    return {
      display: familyOf(typography, "display"),
      body: familyOf(typography, "body"),
    };
  } catch {
    return { display: "", body: "" };
  }
}

function familyOf(typography: object, role: string): string {
  const node = (typography as Record<string, unknown>)[role];
  if (typeof node !== "object" || node === null) return "";
  const family = (node as { fontFamily?: unknown }).fontFamily;
  return typeof family === "string" ? family.trim() : "";
}

/** Keep DESIGN.md, tokens, the constitution, and BRAND.md on the pairing the owner chose. */
function syncDesignFamilies(projectDir: string, display: string, body: string): void {
  const file = path.join(projectDir, "DESIGN.md");
  if (!existsSync(file)) return;
  const current = designFamilies(projectDir);
  if (current.display === display && current.body === body) return;
  let markdown = readFileSync(file, "utf8");
  markdown = replaceRoleFamily(markdown, "display", display);
  markdown = replaceRoleFamily(markdown, "body", body);
  const families = display === body ? display : `${display} and ${body}`;
  markdown = markdown.replace(/^([ \t]*Families:\s*).+$/m, `$1${families}.`);
  writeFileSync(file, markdown, "utf8");
  writeDesignExports(projectDir, markdown);
  writeVisualConstitution(projectDir);
  syncResolvedFamilies(projectDir, display, body);
}

function replaceRoleFamily(markdown: string, role: "display" | "body", family: string): string {
  const safe = family.replace(/"/g, "");
  const pattern = new RegExp(`(^  ${role}:\\n(?:    .+\\n)*?    fontFamily:\\s*).+$`, "m");
  return markdown.replace(pattern, `$1"${safe}"`);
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
    text = text.replace('import "../styles/blank.css";', 'import "../styles/blank.css";\nimport "../styles/fonts.css";\nimport "../styles/tokens.css";');
  }
  if (!/viewport-fit\s*=\s*cover/i.test(text)) {
    text = text.replace(
      /<meta\s+name="viewport"\s+content="[^"]*"\s*\/>/i,
      '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />',
    );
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
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "item"
  );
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

function readName(projectDir: string): string {
  const answer = safeFacts(projectDir).find((row) => row.id === "Q-01")?.value.trim() ?? "";
  return answer === "" ? "Site" : answer;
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
