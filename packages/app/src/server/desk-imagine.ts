/**
 * Shared Imagine setup for the desk's first sketch draw and a later redraw.
 * The signed-in Grok CLI is the default. The billed API key is not attached.
 */

import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  packagedModule,
  type DraftRenderDeps,
  type SpawnLike,
} from "@hitchhiker/engine";
import { freeCliSpawn } from "./section-stills-hook.ts";

interface MediaModule {
  readMediaSettings(projectDir: string): { browser: boolean };
}

const spawns = new Map<string, SpawnLike>();

/** Test hook. The live desk leaves this empty and starts the signed-in Grok CLI. */
export function setDeskDrawSpawn(projectDir: string, spawn: SpawnLike | null): void {
  const key = path.resolve(projectDir);
  if (spawn === null) spawns.delete(key);
  else spawns.set(key, spawn);
}

/** Same Grok setup the first draw uses. Never includes an API key. */
export async function deskImagineDeps(
  projectDir: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<DraftRenderDeps> {
  const href = pathToFileURL(packagedModule("assets", "src/section-generate.ts")).href;
  const media = (await import(href)) as MediaModule;
  const settings = media.readMediaSettings(projectDir);
  const installed = spawns.get(path.resolve(projectDir));
  const spawn = installed ?? freeCliSpawn(settings.browser, env);
  const deps: DraftRenderDeps = { env };
  if (spawn !== undefined) deps.spawn = spawn;
  if (settings.browser) {
    const browser = await import("./imagine-browser.ts");
    deps.browserDriver = await browser.embeddedImagineDriver(projectDir);
  }
  return deps;
}
