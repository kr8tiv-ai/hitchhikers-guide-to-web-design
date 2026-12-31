/**
 * Later taste, gallery, logo, and section choices write a Site Brief field.
 * The build reads those same headings.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readSiteBrief } from "./brief-loop.ts";
import { readSectionFlow } from "../spec/section-design-flow.ts";
import { readTailored } from "./tailored-gallery.ts";

export const FLOW_BUILD_REL = ".hitchhiker/flow-build.json";

const HEADINGS: Record<string, string> = {
  vibe: "Vibe",
  references: "References",
  logo: "Logo",
  pages: "Pages",
};

export interface FlowBuildInputs {
  vibe: string;
  references: string;
  logo: string;
  pages: string;
}

export function writeBriefHeading(projectDir: string, heading: string, value: string): string {
  const dir = path.join(projectDir, ".hitchhiker");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "SITE-BRIEF.md");
  const current = existsSync(file) ? readFileSync(file, "utf8") : "# Site Brief\n";
  const next = replaceHeading(current, heading, value.trim());
  writeFileSync(file, next.endsWith("\n") ? next : `${next}\n`, "utf8");
  return next;
}

export function applyFlowChoice(projectDir: string, choiceId: string, value: string): string {
  if (choiceId === "gallery-more" || choiceId === "section-more" || choiceId === "logo-more") {
    writeFlowBuild(projectDir, flowValuesForBuild(projectDir));
    return readSiteBrief(projectDir) ?? "";
  }
  if (choiceId === "gallery-not-for-me") {
    const brief = writeBriefHeading(projectDir, "References", keptReferences(projectDir, value));
    writeFlowBuild(projectDir, flowValuesForBuild(projectDir));
    return brief;
  }
  if (choiceId === "gallery-love") {
    const loved = lovedReferences(projectDir);
    const brief = writeBriefHeading(projectDir, "References", loved === "" ? value : loved);
    writeFlowBuild(projectDir, flowValuesForBuild(projectDir));
    return brief;
  }
  if (choiceId === "section-toggle" || choiceId === "section-add" || choiceId === "section-pick" || choiceId === "transition-pick" || choiceId === "transition-everywhere") {
    const pages = readSectionFlow(projectDir)
      .sections.filter((section) => section.included)
      .map((section) => section.title)
      .join(", ");
    const brief = pages === "" ? (readSiteBrief(projectDir) ?? "") : writeBriefHeading(projectDir, "Pages", pages);
    writeFlowBuild(projectDir, flowValuesForBuild(projectDir));
    return brief;
  }
  const heading = headingFor(choiceId);
  if (heading === "skip-write") {
    writeFlowBuild(projectDir, flowValuesForBuild(projectDir));
    return readSiteBrief(projectDir) ?? "";
  }
  if (heading === null) {
    throw new Error(`Unsupported flow action: ${choiceId}`);
  }
  const brief = writeBriefHeading(projectDir, heading, value);
  writeFlowBuild(projectDir, flowValuesForBuild(projectDir));
  return brief;
}

export function flowValuesForBuild(projectDir: string): FlowBuildInputs {
  const brief = readSiteBrief(projectDir) ?? "";
  return {
    vibe: sectionOf(brief, "Vibe"),
    references: sectionOf(brief, "References"),
    logo: sectionOf(brief, "Logo"),
    pages: sectionOf(brief, "Pages"),
  };
}

export function writeFlowBuild(projectDir: string, inputs: FlowBuildInputs): void {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, FLOW_BUILD_REL), `${JSON.stringify(inputs, null, 2)}\n`, "utf8");
}

function headingFor(choiceId: string): string | null {
  if (choiceId.startsWith("taste-")) return HEADINGS.vibe ?? "Vibe";
  if (choiceId === "gallery-love" || choiceId === "gallery-continue") return HEADINGS.references ?? "References";
  if (choiceId === "gallery-skip") return HEADINGS.references ?? "References";
  if (choiceId.startsWith("logo-")) return HEADINGS.logo ?? "Logo";
  if (
    choiceId === "section-toggle" ||
    choiceId === "section-add" ||
    choiceId === "section-pick" ||
    choiceId === "section-change" ||
    choiceId === "transition-pick" ||
    choiceId === "transition-everywhere"
  ) {
    return "skip-write";
  }
  return null;
}

function lovedReferences(projectDir: string): string {
  return readTailored(projectDir)
    .reactions.filter((row) => row.reaction === "love")
    .map((row) => row.url)
    .join("\n");
}

function keptReferences(projectDir: string, rejected: string): string {
  const loved = lovedReferences(projectDir);
  if (loved !== "") return loved;
  const current = sectionOf(readSiteBrief(projectDir) ?? "", "References");
  const blocked = rejected.trim();
  return current
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && line !== blocked && !line.includes(blocked))
    .join("\n");
}

function replaceHeading(markdown: string, heading: string, value: string): string {
  const block = `## ${heading}\n\n${value}\n`;
  const pattern = new RegExp(`## ${escapeRegExp(heading)}\\n[\\s\\S]*?(?=\\n## |$)`);
  if (pattern.test(markdown)) return markdown.replace(pattern, block.trimEnd());
  const trimmed = markdown.trimEnd();
  return `${trimmed}\n\n${block}`;
}

function sectionOf(markdown: string, heading: string): string {
  const pattern = new RegExp(`^##\\s+${escapeRegExp(heading)}\\s*$`, "im");
  const match = pattern.exec(markdown);
  if (match === null || match.index === undefined) return "";
  const start = match.index + match[0].length;
  const rest = markdown.slice(start);
  const next = rest.search(/\n##\s+/);
  return (next === -1 ? rest : rest.slice(0, next)).trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
