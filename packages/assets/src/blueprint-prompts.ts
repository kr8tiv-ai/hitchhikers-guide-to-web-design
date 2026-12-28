/**
 * Scene and seam prompts used by Imagine draws and by the generation planner.
 * The planner must hash the same prompt the draw will send.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import {
  BlueprintError,
  defaultSeamPrompt,
  designSectionBody,
  listOwnerReferences,
  motionGrammarPromptLines,
  photoDirectionPromptLines,
  readBlueprints,
  sceneSourcesFor,
  syncBlueprintLineup,
  transitionMotionPromptBlock,
  visualIdentityPromptBlock,
} from "@hitchhiker/engine";

const NO_TEXT =
  "No readable text. Use neutral bars where headings and copy will sit. Real text is added in code.";

export function scenePrompt(projectDir: string, sectionId: string, sourceFiles?: readonly string[]): string {
  const doc = syncBlueprintLineup(projectDir);
  const section = doc.sections.find((item) => item.id === sectionId);
  if (section === undefined) throw new BlueprintError("That section is not in the lineup.");
  const design = readDesign(projectDir);
  const refs = sourceFiles ?? sceneSourcesFor(projectDir, sectionId);
  const lines = [
    "Website scene blueprint, desktop 16:9 first screen.",
    NO_TEXT,
    `Section: ${section.title}.`,
    section.purpose === "" ? "" : `Purpose: ${section.purpose}`,
    `Brand idea: ${sectionLine(design, "Brand idea")}`,
    `Image direction: ${sectionLine(design, "Image direction")}`,
    "This picture is a visual blueprint for the later build, not a background image.",
    ...photoDirectionPromptLines(),
    ...motionGrammarPromptLines(doc.transitionMotion),
  ];
  const identity = visualIdentityPromptBlock(projectDir);
  if (identity !== "") lines.push(identity);
  if (refs.length > 0) {
    lines.push("Use the attached pictures as references. The first attached picture is the locked hero when it is present.");
    lines.push(...describeAttachedPictures(projectDir, refs));
  }
  return lines.filter((line) => line !== "").join("\n");
}

export function seamBlueprintPrompt(projectDir: string, from: string, to: string): string {
  const doc = readBlueprints(projectDir);
  const left = doc.sections.find((section) => section.id === from);
  const right = doc.sections.find((section) => section.id === to);
  if (left === undefined || right === undefined) {
    throw new BlueprintError("Both scenes on this seam must be approved.");
  }
  const seam = doc.seams.find((item) => item.from === from && item.to === to);
  const identity = visualIdentityPromptBlock(projectDir);
  const lockedPrompt = seam?.prompt.trim() || defaultSeamPrompt(left, right);
  const consistentLock =
    doc.transitionMotion.mode === "consistent"
      ? (doc.seams.find((item) => item.approved !== undefined)?.prompt ?? lockedPrompt)
      : lockedPrompt;
  const motion = transitionMotionPromptBlock(doc.transitionMotion, seam?.motion, consistentLock);
  const grammar = motionGrammarPromptLines(doc.transitionMotion).join("\n");
  return [lockedPrompt, motion, grammar, identity].filter((line) => line !== "").join("\n");
}

function describeAttachedPictures(projectDir: string, files: readonly string[]): string[] {
  const owners = new Map(listOwnerReferences(projectDir).map((row) => [row.file, row]));
  const doc = readBlueprints(projectDir);
  const heroFile = doc.sections[0]?.approved?.file;
  return files.map((file, index) => {
    const n = index + 1;
    if (heroFile !== undefined && file === heroFile) {
      return `Picture ${n} is the locked hero scene. Match its light, palette, and materials.`;
    }
    const owner = owners.get(file);
    if (owner === undefined) {
      return `Picture ${n} is the option to change.`;
    }
    const role = owner.role === "verbatim" ? "must appear" : "inspiration";
    const notes = owner.notes.trim() === "" ? "" : ` Notes: ${owner.notes.trim()}`;
    return `Picture ${n} is ${role}.${notes}`;
  });
}

function readDesign(projectDir: string): string {
  try {
    return readFileSync(path.join(projectDir, "DESIGN.md"), "utf8");
  } catch {
    return "";
  }
}

function sectionLine(markdown: string, heading: string): string {
  const body = designSectionBody(markdown, heading);
  if (body === null || body.trim() === "") return "not set";
  return body.trim().split(/\r?\n/)[0] ?? "not set";
}
