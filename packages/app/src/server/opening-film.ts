/**
 * Generate the opening film on the signed-in Grok subscription.
 * Paid API stays off unless the project turned it on.
 */

import { pathToFileURL } from "node:url";
import {
  loadFacts,
  packagedModule,
  planFromBrief,
  readSiteBrief,
  resolveProjectMedia,
  writeSectionStillPlan,
} from "@hitchhiker/engine";
import { deskImagineDeps } from "./desk-imagine.ts";
import { liveFlowImagineAllowed } from "../flow/flow-imagine.ts";

interface StillModule {
  resolveDeskProvider(
    projectDir: string,
    deps: {
      spawn?: unknown;
      env?: NodeJS.ProcessEnv;
      fetchImpl?: typeof fetch;
      browserDriver?: unknown;
    },
  ): { generateImage(req: { model: string; prompt: string; aspect: string; n: number }): Promise<unknown> };
  generateSectionStills(
    projectDir: string,
    provider: { generateImage(req: { model: string; prompt: string; aspect: string; n: number }): Promise<unknown> },
    options?: { fetchImpl?: typeof fetch },
  ): Promise<unknown>;
}

export async function generateOpeningFilm(projectDir: string): Promise<void> {
  // A replay must never discover a real CLI or sign in to a browser for the final film.
  if (!liveFlowImagineAllowed()) return;
  const facts = loadFacts(projectDir);
  const brief = readSiteBrief(projectDir) ?? "";
  const { resolved } = resolveProjectMedia(projectDir, facts.answers, brief);
  if (resolved.kind !== "imagine") return;
  const pages = planFromBrief(brief === "" ? "# Site Brief\n" : brief, facts.answers).pages;
  writeSectionStillPlan(projectDir, brief, facts.answers, pages);
  const href = pathToFileURL(packagedModule("assets", "src/section-generate.ts")).href;
  const mod = (await import(href)) as StillModule;
  const deps = await deskImagineDeps(projectDir);
  const provider = mod.resolveDeskProvider(projectDir, {
    ...deps,
    fetchImpl: globalThis.fetch,
  });
  await mod.generateSectionStills(projectDir, provider, { fetchImpl: globalThis.fetch });
}
