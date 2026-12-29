/**
 * Locked Grok Build package from approved scene and transition blueprints.
 * Scenes and clips are visual and motion truth. They are never page images
 * or background video dumps. Words stay live HTML.
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { exportCacheHolds, exportInputHash, fileContentHash, rememberExportCache } from "./blueprint-cache.ts";
import {
  motionGrammarMarkdown,
  motionGrammarPromptLines,
  photoDirectionPromptLines,
  transitionMotionKey,
  transitionMotionPromptBlock,
} from "./blueprint-motion.ts";
import {
  BLUEPRINT_LAYERS_REL,
  SPEC_LAYERS_JSON_REL,
  SPEC_LAYERS_MD_REL,
  ensureBlueprintLayers,
  layerSeparationChecklist,
  promptBudgetLines,
  renderLayersMarkdown,
  seamMotionChecklist,
  stackBudgetMarkdown,
  validateBlueprintLayers,
} from "./blueprint-layers.ts";
import { designLockMatches } from "./design-lock.ts";
import { listOwnerReferences } from "./owner-references.ts";
import {
  blueprintsReadyForExport,
  BlueprintError,
  lockedBlueprintHashesHold,
  readBlueprints,
  sceneApprovalHolds,
  seamApprovalHolds,
  syncBlueprintLineup,
} from "./scene-blueprints.ts";
import { recordExportedRevision } from "./build-revision.ts";
import { ensureSceneSpecs, sceneSpecPromptLines } from "./scene-spec.ts";
import { readSectionLineup } from "./section-lineup.ts";
import { readVisualIdentity, visualIdentityPromptBlock } from "./visual-identity.ts";

export const SPEC_DIR = "spec";
export const SPEC_MD_REL = "spec/SPEC.md";
export const SPEC_DESIGN_REL = "spec/DESIGN.md";
export const SPEC_STACK_REL = "spec/STACK.md";
export const SPEC_PROMPTS_DIR = "spec/prompts";
export { SPEC_LAYERS_JSON_REL, SPEC_LAYERS_MD_REL };
export const BUILD_PROMPTS_DIR = ".hitchhiker/prompts";
const HANDOFF_MARK = "Blueprint handoff";
const HANDOFF_START = "<!-- hh:blueprint-handoff:start -->";
const HANDOFF_END = "<!-- hh:blueprint-handoff:end -->";
const LEGACY_HANDOFF_END = "End blueprint handoff";
const HANDOFF_WORDS = "Words stay live HTML from the brief.";
const IDENTITY_KEEP = "Keep this palette, lighting, materials, camera, motion, texture, and contrast.";

export interface BlueprintExport {
  spec: string;
  design: string;
  stack: string;
  prompts: string[];
}

const BUILD_MODEL = "grok-4.7";
const BUILD_EFFORT = "xhigh";

export function exportBlueprintSpec(projectDir: string): BlueprintExport {
  if (!designLockMatches(projectDir)) {
    throw new BlueprintError("Lock DESIGN.md before exporting the build package.");
  }
  syncBlueprintLineup(projectDir);
  if (!blueprintsReadyForExport(projectDir)) {
    throw new BlueprintError("Approve every scene and every seam before exporting the build package.");
  }
  validateBlueprintLayers(projectDir);
  if (!lockedBlueprintHashesHold(projectDir)) {
    throw new BlueprintError("A locked scene or motion clip hash no longer matches its file.");
  }
  ensureSceneSpecs(projectDir);
  const doc = readBlueprints(projectDir);
  const lineup = readSectionLineup(projectDir);
  const inputHash = currentExportHash(projectDir);
  if (exportCacheHolds(projectDir, inputHash)) {
    const prompts = listExportedPrompts(projectDir);
    installBlueprintBuildQueue(projectDir);
    recordExportedRevision(projectDir);
    return {
      spec: SPEC_MD_REL,
      design: SPEC_DESIGN_REL,
      stack: SPEC_STACK_REL,
      prompts,
    };
  }
  const promptsDir = path.join(projectDir, SPEC_PROMPTS_DIR);
  mkdirSync(promptsDir, { recursive: true });
  const designSrc = path.join(projectDir, "DESIGN.md");
  copyFileSync(designSrc, path.join(projectDir, SPEC_DESIGN_REL));
  writeFileSync(
    path.join(projectDir, SPEC_DESIGN_REL),
    `${readFileSync(path.join(projectDir, SPEC_DESIGN_REL), "utf8").trimEnd()}\n\n${motionGrammarMarkdown(doc.transitionMotion)}`,
    "utf8",
  );
  writeFileSync(path.join(projectDir, SPEC_STACK_REL), renderStack(doc.transitionMotion), "utf8");
  writeFileSync(path.join(projectDir, SPEC_MD_REL), renderSpec(projectDir, lineup.map((section) => section.id)), "utf8");
  const layers = validateBlueprintLayers(projectDir);
  writeFileSync(path.join(projectDir, SPEC_LAYERS_JSON_REL), `${JSON.stringify(layers, null, 2)}\n`, "utf8");
  writeFileSync(path.join(projectDir, SPEC_LAYERS_MD_REL), renderLayersMarkdown(layers), "utf8");
  const prompts: string[] = [];
  let n = 1;
  for (const section of doc.sections) {
    if (!sceneApprovalHolds(projectDir, section) || section.approved === undefined) {
      throw new BlueprintError(`Scene ${section.id} is not locked.`);
    }
    const rel = `${SPEC_PROMPTS_DIR}/${pad(n)}-${section.id}.md`;
    writePromptIfChanged(projectDir, rel, renderSectionPrompt(projectDir, section.id, n));
    prompts.push(rel);
    n += 1;
  }
  for (const seam of doc.seams) {
    if (!seamApprovalHolds(projectDir, seam) || seam.approved === undefined) {
      throw new BlueprintError(`Seam ${seam.from} to ${seam.to} is not locked.`);
    }
    const rel = `${SPEC_PROMPTS_DIR}/${pad(n)}-${seam.from}-to-${seam.to}.md`;
    writePromptIfChanged(projectDir, rel, renderSeamPrompt(projectDir, seam.from, seam.to, n));
    prompts.push(rel);
    n += 1;
  }
  removeStalePrompts(projectDir, prompts);
  installBlueprintBuildQueue(projectDir);
  rememberExportCache(projectDir, inputHash);
  recordExportedRevision(projectDir);
  return {
    spec: SPEC_MD_REL,
    design: SPEC_DESIGN_REL,
    stack: SPEC_STACK_REL,
    prompts,
  };
}

/**
 * Copy the locked blueprint handoff into the numbered build queue.
 * Existing Requirements lines stay in place so plan coverage still holds.
 */
export function installBlueprintBuildQueue(projectDir: string): string[] {
  if (!blueprintsReadyForExport(projectDir)) return [];
  if (!existsSync(path.join(projectDir, SPEC_MD_REL))) return [];
  const dir = path.join(projectDir, BUILD_PROMPTS_DIR);
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const ids: string[] = [];
  const block = handoffBlock(projectDir);
  for (const name of names.sort()) {
    const match = /^(\d{3})\.md$/.exec(name);
    const id = match?.[1];
    if (id === undefined) continue;
    const file = path.join(dir, name);
    const text = readFileSync(file, "utf8");
    const next = replaceHandoff(text, block);
    if (next !== text) writeFileSync(file, next, "utf8");
    ids.push(id);
  }
  return ids;
}

function handoffBlock(projectDir: string): string {
  const identity = visualIdentityPromptBlock(projectDir);
  const prompts = listExportedPrompts(projectDir);
  const promptLines =
    prompts.length === 0
      ? ["No exported prompts are written yet."]
      : ["Open these exported prompts:", ...prompts.map((rel) => `- ${rel}`)];
  const inner = [
    HANDOFF_MARK,
    "Read spec/SPEC.md, spec/DESIGN.md, spec/STACK.md, and spec/LAYERS.md before you write code.",
    "Open the locked scene and seam blueprints named in spec/SPEC.md.",
    ...promptLines,
    "Match composition, spacing, scale, palette, and photo treatment.",
    "Do not use a blueprint as a page image or a background video.",
    "Build from the separated production layers in spec/LAYERS.md.",
    'Each built section must render as a single visible element with id="<sectionId>" and data-section="<sectionId>".',
    "Words stay live HTML from the brief.",
    identity === "" ? "" : identity,
  ]
    .filter((line) => line !== "")
    .join("\n");
  return `${HANDOFF_START}\n${inner}\n${HANDOFF_END}\n`;
}

function replaceHandoff(text: string, block: string): string {
  const start = text.indexOf(HANDOFF_START);
  const end = text.indexOf(HANDOFF_END);
  if (start >= 0 && end > start) {
    const after = skipLeadingBreaks(text.slice(end + HANDOFF_END.length));
    return `${text.slice(0, start)}${block}${after}`;
  }
  if (!text.includes(HANDOFF_MARK)) return `${block}${text}`;
  const mark = text.indexOf(HANDOFF_MARK);
  const prefix = text.slice(0, mark);
  const rest = text.slice(mark);
  const legacyMarked = rest.indexOf(LEGACY_HANDOFF_END);
  if (legacyMarked >= 0) {
    return `${prefix}${block}${skipLeadingBreaks(rest.slice(legacyMarked + LEGACY_HANDOFF_END.length))}`;
  }
  const legacy = legacyHandoffEnd(rest);
  if (legacy > 0) return `${prefix}${block}${rest.slice(legacy)}`;
  const req = rest.indexOf("\nRequirements:");
  if (req >= 0) return `${prefix}${block}${rest.slice(req + 1)}`;
  const heading = rest.search(/\n# /);
  if (heading >= 0) return `${prefix}${block}${rest.slice(heading + 1)}`;
  return `${block}${text}`;
}

function legacyHandoffEnd(rest: string): number {
  const words = rest.indexOf(HANDOFF_WORDS);
  if (words < 0) return 0;
  let end = words + HANDOFF_WORDS.length;
  const keep = rest.indexOf(IDENTITY_KEEP, end);
  if (keep >= 0) end = keep + IDENTITY_KEEP.length;
  while (rest[end] === "\r" || rest[end] === "\n") end += 1;
  return end;
}

function skipLeadingBreaks(text: string): string {
  return text.replace(/^\r?\n+/, "");
}

function renderSpec(projectDir: string, sectionIds: readonly string[]): string {
  const doc = readBlueprints(projectDir);
  const refs = listOwnerReferences(projectDir);
  const lines = [
    "# Site spec",
    "",
    "This package is the locked handoff for Grok Build.",
    `Build with ${BUILD_MODEL} at ${BUILD_EFFORT}.`,
    "Approved scenes and transition clips are visual and motion blueprints.",
    "Match composition, spacing, scale, palette, and photo treatment.",
    "Words stay live HTML from the brief. A blueprint is never dropped in as a page image or a background video.",
    "Build every section from the production layers in spec/LAYERS.md. Optional ambient clips and GLB files live under assets/production/.",
    "",
    "## Section lineup",
    "",
    ...sectionIds.map((id, index) => `${index + 1}. ${id}`),
    "",
    "## Locked scenes",
    "",
  ];
  for (const section of doc.sections) {
    const file = section.approved?.file ?? "";
    const sha = section.approved?.sha256 ?? "";
    lines.push(`- ${section.id}: ${file} sha256:${sha}`);
  }
  lines.push("", "## Locked seams", "");
  if (doc.seams.length === 0) lines.push("- none. One section needs no transition.");
  for (const seam of doc.seams) {
    const kind = seam.approved?.kind ?? "video";
    const file = seam.approved?.file ?? "";
    const sha = seam.approved?.sha256 ?? "";
    lines.push(`- ${seam.from} to ${seam.to}: ${kind} ${file} sha256:${sha}`);
  }
  const identity = readVisualIdentity(projectDir);
  lines.push("", "## Visual identity", "");
  if (identity === null) lines.push("- none");
  else {
    lines.push(`- file: .hitchhiker/visual-identity.json sha256:${identity.sha256}`);
    lines.push(`- hero: ${identity.sourceHeroFile} sha256:${identity.sourceHeroSha256}`);
    lines.push(`- palette: ${identity.palette.join(", ")}`);
    lines.push(`- lighting: ${identity.lighting}`);
    lines.push(`- materials: ${identity.materials}`);
    lines.push(`- camera: ${identity.camera}`);
    lines.push(`- motion: ${identity.motion}`);
    lines.push(`- texture: ${identity.texture}`);
    lines.push(`- contrast: ${identity.contrast}`);
  }
  lines.push("", "## Owner references", "");
  if (refs.length === 0) lines.push("- none");
  for (const ref of refs) {
    lines.push(`- ${ref.file} (${ref.role})${ref.notes === "" ? "" : `: ${ref.notes}`}`);
  }
  lines.push(
    "",
    "## Review and redo",
    "",
    "Each numbered prompt builds one section or one seam.",
    "After a prompt finishes, compare the built section with its locked blueprint.",
    "A miss is a redo of that prompt only. Do not continue as if the section matched.",
    "",
    "Read spec/DESIGN.md for the locked style, spec/STACK.md for motion and performance guardrails, and spec/LAYERS.md for the production layer split.",
    "",
  );
  return `${lines.join("\n").trimEnd()}\n`;
}

function renderStack(style: ReturnType<typeof readBlueprints>["transitionMotion"]): string {
  return [
    "# Stack",
    "",
    "GSAP is the motion engine, including ScrollTrigger.",
    "Lenis is the smooth-scroll source of truth and drives ScrollTrigger.",
    "Three.js and raw WebGL stay optional. Use them only when a locked scene needs a real 3D or shader moment, and keep a text fallback.",
    "One requestAnimationFrame ticker. Prefer gsap.ticker.",
    "",
    stackBudgetMarkdown(),
    "",
    motionGrammarMarkdown(style).trimEnd(),
    "",
  ].join("\n");
}

function renderSectionPrompt(projectDir: string, sectionId: string, n: number): string {
  const doc = readBlueprints(projectDir);
  const section = doc.sections.find((item) => item.id === sectionId);
  const approved = section?.approved;
  const before = doc.seams.find((seam) => seam.to === sectionId);
  const after = doc.seams.find((seam) => seam.from === sectionId);
  const lines = [
    `# ${pad(n)} ${section?.title ?? sectionId}`,
    "",
    `Model: ${BUILD_MODEL}`,
    `Effort: ${BUILD_EFFORT}`,
    "",
    "Build this section as live HTML, CSS, and motion.",
    `Render this section as a single visible element with id="${sectionId}" and data-section="${sectionId}".`,
    "Open the locked scene blueprint before you write code.",
    `Scene blueprint: ${approved?.file ?? ""} sha256:${approved?.sha256 ?? ""}`,
    "Match the composition, the spacing, the scale, the palette, and the photo treatment.",
    "Do not use the blueprint as a background image. Words stay live HTML.",
    "",
    `Purpose: ${section?.purpose ?? ""}`,
    "",
    ...sceneSpecPromptLines(projectDir, sectionId),
    "",
  ];
  const identity = visualIdentityPromptBlock(projectDir);
  if (identity !== "") lines.push(identity, "");
  lines.push(...photoDirectionPromptLines(), "");
  lines.push(...motionGrammarPromptLines(doc.transitionMotion), "");
  const layers = ensureBlueprintLayers(projectDir);
  const plan = layers.sections.find((item) => item.sectionId === sectionId);
  if (plan !== undefined) {
    lines.push(...layerSeparationChecklist(plan), "");
    lines.push(...promptBudgetLines(plan.mobile), "");
    if (plan.ambientVideo.enabled && plan.ambientVideo.file !== undefined) {
      lines.push(`Production ambient clip: ${plan.ambientVideo.file}`, "");
    }
    if (plan.threeD.enabled && plan.threeD.glbFile !== undefined) {
      lines.push(`Production GLB: ${plan.threeD.glbFile}`, "");
    }
  }
  if (before !== undefined) {
    lines.push(`Incoming seam: ${before.approved?.file ?? ""} (${before.approved?.kind ?? "video"})`, "");
  }
  if (after !== undefined) {
    lines.push(`Outgoing seam: ${after.approved?.file ?? ""} (${after.approved?.kind ?? "video"})`, "");
  }
  lines.push(
    "Follow spec/DESIGN.md, spec/STACK.md, and spec/LAYERS.md.",
    "When this prompt finishes, review the built section against the blueprint.",
    "If it misses, redo this prompt only.",
    "",
  );
  return lines.join("\n");
}

function renderSeamPrompt(projectDir: string, from: string, to: string, n: number): string {
  const identity = visualIdentityPromptBlock(projectDir);
  const layers = ensureBlueprintLayers(projectDir);
  const plan = layers.seams.find((seam) => seam.from === from && seam.to === to);
  const checklist = plan === undefined ? [] : [...seamMotionChecklist(plan), "", ...promptBudgetLines(plan.mobile)];
  const doc = readBlueprints(projectDir);
  const seam = doc.seams.find((item) => item.from === from && item.to === to);
  const lockedPrompt = seam?.prompt ?? "";
  const consistentLock =
    doc.transitionMotion.mode === "consistent"
      ? (doc.seams.find((item) => item.approved !== undefined)?.prompt ?? lockedPrompt)
      : lockedPrompt;
  const motion = transitionMotionPromptBlock(doc.transitionMotion, seam?.motion, consistentLock);
  return [
    `# ${pad(n)} ${from} to ${to}`,
    "",
    `Model: ${BUILD_MODEL}`,
    `Effort: ${BUILD_EFFORT}`,
    "",
    "Build the scroll transition between these two locked scenes.",
    "The approved clip or handover note is the motion blueprint.",
    "When the signed-in Grok CLI cannot pin a last frame, import a hand-made transition clip for this seam.",
    "Do not dump the clip in as a background video unless the locked note says the clip itself is the handover.",
    "Honor prefers-reduced-motion with the designed handover.",
    "Follow spec/STACK.md for GSAP, ScrollTrigger, and Lenis.",
    "Follow spec/LAYERS.md for the seam motion plan.",
    motion,
    ...motionGrammarPromptLines(doc.transitionMotion),
    ...checklist,
    identity,
    "When this prompt finishes, review the seam against the blueprint.",
    "If it misses, redo this prompt only.",
    "",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function currentExportHash(projectDir: string): string {
  const doc = readBlueprints(projectDir);
  return exportInputHash({
    projectDir,
    mode: doc.mode,
    designSha: fileContentHash(projectDir, "DESIGN.md"),
    scenes: doc.sections
      .filter((section) => section.approved !== undefined)
      .map((section) => ({ id: section.id, sha256: section.approved?.sha256 ?? "" })),
    seams: doc.seams
      .filter((seam) => seam.approved !== undefined)
      .map((seam) => ({
        from: seam.from,
        to: seam.to,
        sha256: seam.approved?.sha256 ?? "",
        kind: seam.approved?.kind ?? "video",
        prompt: seam.prompt,
      })),
    layersHash: fileContentHash(projectDir, BLUEPRINT_LAYERS_REL),
    motionKey: [
      transitionMotionKey(doc.transitionMotion),
      ...doc.seams.map((seam) => transitionMotionKey(doc.transitionMotion, seam.motion)),
    ].join(";"),
  });
}

function writePromptIfChanged(projectDir: string, rel: string, body: string): void {
  const abs = path.join(projectDir, rel);
  if (existsSync(abs)) {
    try {
      if (readFileSync(abs, "utf8") === body) return;
    } catch {
      // Rewrite a prompt that cannot be read.
    }
  }
  writeFileSync(abs, body, "utf8");
}

function removeStalePrompts(projectDir: string, keep: readonly string[]): void {
  const dir = path.join(projectDir, SPEC_PROMPTS_DIR);
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  const wanted = new Set(keep.map((rel) => path.basename(rel)));
  for (const name of names) {
    if (!name.endsWith(".md") || wanted.has(name)) continue;
    unlinkSync(path.join(dir, name));
  }
}

function listExportedPrompts(projectDir: string): string[] {
  const dir = path.join(projectDir, SPEC_PROMPTS_DIR);
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith(".md"))
      .sort()
      .map((name) => `${SPEC_PROMPTS_DIR}/${name}`);
  } catch {
    return [];
  }
}

export function readExportedSpec(projectDir: string): string | null {
  const file = path.join(projectDir, SPEC_MD_REL);
  if (!existsSync(file)) return null;
  return readFileSync(file, "utf8");
}
