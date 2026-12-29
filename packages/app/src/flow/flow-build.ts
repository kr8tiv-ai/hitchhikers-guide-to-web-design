/**
 * Start the real site build from the chat flow.
 * The brief, plan, and design stages use the choices already saved in this flow.
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import {
  advanceDesignStages,
  approveComp,
  approveSiteBrief,
  approveSitePlan,
  chooseDirection,
  compsWaiting,
  dealDirections,
  designGateReason,
  designReadyForBuild,
  onDesignLocked,
  readBriefDesk,
  readDirectionDeal,
  readSectionFlow,
  readSiteBrief,
  saveDirectionDeal,
  savedLogoFile,
  writeDesignLock,
  tasteSummary,
  readTaste,
  think,
} from "@hitchhiker/engine";

export async function prepareFlowBuild(projectDir: string): Promise<void> {
  let brief = readBriefDesk(projectDir);
  if (brief.draft === null || brief.status === "idle" || brief.status === "drafting") {
    throw new Error("Draft the Site Brief before the build.");
  }
  if (brief.status !== "approved") {
    await approveSiteBrief(projectDir, think, { confirmFallback: brief.fallback === true });
  }
  brief = readBriefDesk(projectDir);
  if (!brief.planApproved) await approveSitePlan(projectDir);
  const markdown = readSiteBrief(projectDir) ?? brief.markdown;
  if (markdown.trim() === "") throw new Error("The Site Brief is not ready.");
  copyFlowImages(projectDir);
  ensureDirection(projectDir);
  approveStages(projectDir, markdown);
  approveWaitingComps(projectDir);
  const gate = designReadyForBuild(projectDir, markdown);
  if (!gate.ok) throw new Error(gate.reason);
}

function copyFlowImages(projectDir: string): void {
  const dest = path.join(projectDir, "reference", "flow");
  mkdirSync(dest, { recursive: true });
  for (const folder of ["section-design", "logo-ideas"]) {
    const source = path.join(projectDir, ".hitchhiker", folder);
    if (!existsSync(source)) continue;
    for (const name of readdirSync(source)) {
      if (!/\.(?:png|jpe?g|webp)$/i.test(name)) continue;
      copyFileSync(path.join(source, name), path.join(dest, `${folder}-${name}`));
    }
  }
  const logo = savedLogoFile(projectDir);
  if (logo !== null) {
    copyFileSync(logo, path.join(dest, `brand-${path.basename(logo)}`));
  }
  const flow = readSectionFlow(projectDir);
  for (const pick of flow.picks) {
    const image = findDesign(projectDir, pick.optionId);
    if (image === "") continue;
    copyFileSync(image, path.join(dest, `chosen-${pick.sectionId}-${path.basename(image)}`));
  }
}

function ensureDirection(projectDir: string): void {
  const existing = readDirectionDeal(projectDir);
  if (existing?.pickedId) return;
  const deal = existing ?? dealDirections(undefined, projectDir);
  if (existing === null) saveDirectionDeal(projectDir, deal);
  const first = deal.directions[0];
  if (first === undefined) throw new Error("No design direction is ready.");
  chooseDirection(projectDir, first.id, tasteSummary(readTaste(projectDir)) || "Chosen from the saved taste.");
}

function approveStages(projectDir: string, brief: string): void {
  const words = "Approved from the section designs in this flow.";
  advanceDesignStages(projectDir, { brief });
  advanceDesignStages(projectDir, { brief, approval: { stage: "sitemap", text: words } });
  advanceDesignStages(projectDir, { brief });
  advanceDesignStages(projectDir, { brief, approval: { stage: "wireframe", text: words } });
  advanceDesignStages(projectDir, { brief });
  advanceDesignStages(projectDir, { brief, approval: { stage: "style-guide", text: words } });
  lockApprovedStyleGuide(projectDir);
  advanceDesignStages(projectDir, { brief, approval: { stage: "direction", text: words } });
  advanceDesignStages(projectDir, { brief, approval: { stage: "prebuild", text: words }, acknowledge: true });
}

/** Style-guide approval is the owner's lock. The desk writes it; this flow does the same. */
function lockApprovedStyleGuide(projectDir: string): void {
  if (designGateReason(projectDir, "style-guide") !== "") return;
  const picked = readDirectionDeal(projectDir)?.pickedId ?? "";
  if (picked === "") return;
  writeDesignLock(projectDir, picked);
  onDesignLocked(projectDir);
}

function approveWaitingComps(projectDir: string): void {
  const flow = readSectionFlow(projectDir);
  const opening = flow.picks.find((pick) => pick.sectionId === "opening") ?? flow.picks[0];
  const image = opening === undefined ? "" : findDesign(projectDir, opening.optionId);
  if (image === "") return;
  const rel = path.relative(projectDir, image).split(path.sep).join("/");
  for (const waiting of compsWaiting(projectDir)) {
    approveComp(projectDir, waiting.route, waiting.view, rel);
  }
}

function findDesign(projectDir: string, optionId: string): string {
  for (const ext of ["png", "jpg", "jpeg", "webp"]) {
    const file = path.join(projectDir, ".hitchhiker", "section-design", `${optionId}.${ext}`);
    if (existsSync(file)) return file;
  }
  return "";
}
