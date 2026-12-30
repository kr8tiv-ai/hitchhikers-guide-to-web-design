/**
 * Background Grok Imagine draws for logo ideas, section designs, and video transitions.
 * Tests install a stub provider. The paid API stays off unless the project opted in.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import {
  failLogoImagine,
  failSectionImagine,
  failTransitionImagine,
  logoIdeasPending,
  packagedModule,
  readLogoIdeas,
  readSectionFlow,
  recordImagineLogo,
  recordSectionImage,
  sectionDesignPending,
  sniffImageExtension,
  type SpawnLike,
} from "@hitchhiker/engine";
import { deskImagineDeps } from "../server/desk-imagine.ts";
import { freeCliSpawn } from "../server/section-stills-hook.ts";
import { drawTransitionClips, transitionClipsNeeded } from "./transition-clips.ts";

export interface FlowImagineProvider {
  generateImage(req: { model: string; prompt: string; aspect: string; n: number }): Promise<Array<{ b64: string }>>;
  startVideo?(req: {
    model: string;
    prompt: string;
    aspect: string;
    seconds: number;
    resolution: "480p" | "720p";
    generateAudio: false;
    referenceImages?: readonly string[];
    image?: string;
    lastFrame?: string;
  }): Promise<{ id: string }>;
  pollVideo?(id: string): Promise<{ status?: string; bytes?: Uint8Array; url?: string }>;
}

interface MediaModule {
  readMediaSettings(projectDir: string): { api: boolean; browser: boolean };
  resolveDeskProvider(
    projectDir: string,
    deps: {
      spawn?: SpawnLike;
      env?: NodeJS.ProcessEnv;
      fetchImpl?: typeof fetch;
      key?: string;
      browserDriver?: unknown;
    },
  ): FlowImagineProvider;
}

const providers = new Map<string, FlowImagineProvider>();
const inflight = new Map<string, Promise<void>>();
const calls: Array<{ projectDir: string; kind: string; prompt: string }> = [];

export function setFlowImagineProvider(projectDir: string, provider: FlowImagineProvider | null): void {
  const key = path.resolve(projectDir);
  if (provider === null) providers.delete(key);
  else providers.set(key, provider);
}

export function flowImagineCalls(): ReadonlyArray<{ projectDir: string; kind: string; prompt: string }> {
  return calls;
}

export function clearFlowImagineCalls(): void {
  calls.length = 0;
}

export function liveFlowImagineAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.HH_CASSETTE === "replay") return false;
  if (env.HH_PLAYWRIGHT === "1") return false;
  if (env.TEST_WORKER_INDEX !== undefined && env.TEST_WORKER_INDEX !== "") return false;
  if (env.NODE_TEST_CONTEXT !== undefined && env.NODE_TEST_CONTEXT !== "") return false;
  return true;
}

export function flowImagineNeeded(projectDir: string): boolean {
  if (logoIdeasPending(readLogoIdeas(projectDir)) || sectionDesignPending(readSectionFlow(projectDir))) return true;
  return transitionClipsNeeded(projectDir);
}

export function flowImaginePending(projectDir: string): boolean {
  if (inflight.has(path.resolve(projectDir))) return true;
  return flowImagineNeeded(projectDir);
}

export function scheduleFlowImagine(projectDir: string): void {
  const key = path.resolve(projectDir);
  if (inflight.has(key)) return;
  if (!flowImagineNeeded(projectDir)) return;
  const job = runFlowImagine(projectDir).finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, job);
}

export async function awaitFlowImagine(projectDir: string): Promise<void> {
  const pending = inflight.get(path.resolve(projectDir));
  if (pending !== undefined) await pending;
}

async function runFlowImagine(projectDir: string): Promise<void> {
  try {
    const provider = await providerFor(projectDir);
    await drawLogos(projectDir, provider);
    await drawSections(projectDir, provider);
    try {
      await drawTransitionClips(projectDir, provider, (prompt) => {
        calls.push({ projectDir: path.resolve(projectDir), kind: "transition", prompt });
      });
    } catch (error: unknown) {
      const message = imagineErrorMessage(error);
      failTransitionImagine(projectDir, message);
    }
  } catch (error: unknown) {
    const message = imagineErrorMessage(error);
    if (logoIdeasPending(readLogoIdeas(projectDir))) failLogoImagine(projectDir, message);
    if (sectionDesignPending(readSectionFlow(projectDir))) failSectionImagine(projectDir, message);
    if (transitionClipsNeeded(projectDir)) failTransitionImagine(projectDir, message);
  }
}

function imagineErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : "Grok Imagine could not draw this step.";
  if (/zero data retention|\/privacy|privacy mode/i.test(raw)) {
    return "Video is unavailable while Grok privacy mode or zero data retention is on. Turn off privacy mode in Grok, or set up the storage bucket Grok describes.";
  }
  return raw;
}

const DRAW_LIMIT = 4;
const saveLocks = new Map<string, Promise<void>>();

async function withSaveLock(projectDir: string, work: () => void): Promise<void> {
  const key = path.resolve(projectDir);
  const previous = saveLocks.get(key) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  saveLocks.set(
    key,
    previous.then(() => current),
  );
  await previous;
  try {
    work();
  } finally {
    release();
  }
}

async function mapLimit<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item !== undefined) await work(item);
    }
  });
  await Promise.all(workers);
}

async function providerFor(projectDir: string): Promise<FlowImagineProvider> {
  const installed = providers.get(path.resolve(projectDir));
  if (installed !== undefined) return installed;
  if (!liveFlowImagineAllowed()) return stubProvider(projectDir);
  const href = pathToFileURL(packagedModule("assets", "src/section-generate.ts")).href;
  const media = (await import(href)) as MediaModule;
  const settings = media.readMediaSettings(projectDir);
  const deps = await deskImagineDeps(projectDir);
  const resolved: {
    spawn?: SpawnLike;
    env?: NodeJS.ProcessEnv;
    fetchImpl: typeof fetch;
    key?: string;
    browserDriver?: unknown;
  } = {
    env: deps.env ?? process.env,
    fetchImpl: globalThis.fetch,
  };
  if (deps.spawn !== undefined) resolved.spawn = deps.spawn;
  else {
    const spawn = freeCliSpawn(settings.browser);
    if (spawn !== undefined) resolved.spawn = spawn;
  }
  if (settings.api) {
    try {
      const keysHref = pathToFileURL(packagedModule("assets", "src/keychain.ts")).href;
      const keys = (await import(keysHref)) as { readApiKey(): Promise<string> };
      resolved.key = await keys.readApiKey();
    } catch {
      resolved.key = "";
    }
  }
  if (deps.browserDriver !== undefined) resolved.browserDriver = deps.browserDriver;
  return media.resolveDeskProvider(projectDir, resolved);
}

async function drawLogos(projectDir: string, provider: FlowImagineProvider): Promise<void> {
  const state = readLogoIdeas(projectDir);
  const pending = state.options.filter((option) => option.status === "loading" && option.prompt !== "");
  await mapLimit(pending, DRAW_LIMIT, async (option) => {
    calls.push({ projectDir: path.resolve(projectDir), kind: "logo", prompt: option.prompt });
    const images = await provider.generateImage({
      model: "grok-imagine-image-2.0",
      prompt: option.prompt,
      aspect: "1:1",
      n: 1,
    });
    const b64 = images[0]?.b64 ?? "";
    if (b64 === "") throw new Error("Grok Imagine returned no logo picture.");
    await withSaveLock(projectDir, () => {
      recordImagineLogo(projectDir, option.id, Buffer.from(b64, "base64"), "png");
    });
  });
}

async function drawSections(projectDir: string, provider: FlowImagineProvider): Promise<void> {
  const state = readSectionFlow(projectDir);
  const pending = state.options.filter((option) => option.status === "loading" && option.prompt !== "");
  await mapLimit(pending, DRAW_LIMIT, async (option) => {
    calls.push({ projectDir: path.resolve(projectDir), kind: "section", prompt: option.prompt });
    const images = await provider.generateImage({
      model: "grok-imagine-image-2.0",
      prompt: option.prompt,
      aspect: "16:9",
      n: 1,
    });
    const b64 = images[0]?.b64 ?? "";
    if (b64 === "") throw new Error("Grok Imagine returned no section picture.");
    await withSaveLock(projectDir, () => {
      const bytes = Buffer.from(b64, "base64");
      recordSectionImage(projectDir, option.id, bytes, sniffImageExtension(bytes)?.slice(1) ?? "png");
    });
  });
}

function stubProvider(_projectDir: string): FlowImagineProvider {
  return {
    async generateImage(req) {
      return [{ b64: stubPng(req.prompt).toString("base64") }];
    },
    async startVideo(req) {
      return { id: createHash("sha256").update(req.prompt).digest("hex").slice(0, 12) };
    },
    async pollVideo(id) {
      return { status: "done", bytes: Buffer.from(`clip-${id}`) };
    },
  };
}

function stubPng(prompt: string): Buffer {
  const hash = createHash("sha256").update(prompt).digest();
  const width = 8;
  const height = 8;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const at = row + 1 + x * 3;
      raw[at] = hash[x % hash.length] ?? 0;
      raw[at + 1] = hash[(x + y) % hash.length] ?? 0;
      raw[at + 2] = hash[(x + 3) % hash.length] ?? 0;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function readFlowImage(projectDir: string, rel: string): Buffer | null {
  const file = path.join(projectDir, rel);
  if (!existsSync(file)) return null;
  return readFileSync(file);
}
