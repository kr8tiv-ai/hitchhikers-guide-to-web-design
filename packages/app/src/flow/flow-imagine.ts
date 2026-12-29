/**
 * Background Grok Imagine draws for logo ideas, section designs, and video transitions.
 * Tests install a stub provider. The paid API stays off unless the project opted in.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import {
  failLogoImagine,
  failSectionImagine,
  loadFacts,
  logoIdeasPending,
  packagedModule,
  readLogoIdeas,
  readSectionFlow,
  recordImagineLogo,
  recordSectionImage,
  sectionDesignPending,
  tasteSummary,
  readTaste,
  transitionClipRel,
  videoWanted,
  type SpawnLike,
} from "@hitchhiker/engine";
import { deskImagineDeps } from "../server/desk-imagine.ts";
import { freeCliSpawn } from "../server/section-stills-hook.ts";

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

export function flowImaginePending(projectDir: string): boolean {
  if (inflight.has(path.resolve(projectDir))) return true;
  if (logoIdeasPending(readLogoIdeas(projectDir)) || sectionDesignPending(readSectionFlow(projectDir))) return true;
  return transitionClipsPending(projectDir);
}

function transitionClipsPending(projectDir: string): boolean {
  if (!inflight.has(path.resolve(projectDir))) return false;
  const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  if (!videoWanted(answers)) return false;
  return readSectionFlow(projectDir).awaitingTransition;
}

export function scheduleFlowImagine(projectDir: string): void {
  const key = path.resolve(projectDir);
  if (inflight.has(key)) return;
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
      await drawTransitions(projectDir, provider);
    } catch {
      // The animated preview still runs when a clip cannot be drawn.
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Grok Imagine could not draw this step.";
    if (logoIdeasPending(readLogoIdeas(projectDir))) failLogoImagine(projectDir, message);
    if (sectionDesignPending(readSectionFlow(projectDir))) failSectionImagine(projectDir, message);
  }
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
  for (const option of state.options) {
    if (option.status !== "loading" || option.prompt === "") continue;
    calls.push({ projectDir: path.resolve(projectDir), kind: "logo", prompt: option.prompt });
    const images = await provider.generateImage({
      model: "grok-imagine-image-2.0",
      prompt: option.prompt,
      aspect: "1:1",
      n: 1,
    });
    const b64 = images[0]?.b64 ?? "";
    if (b64 === "") throw new Error("Grok Imagine returned no logo picture.");
    recordImagineLogo(projectDir, option.id, Buffer.from(b64, "base64"), "png");
  }
}

async function drawSections(projectDir: string, provider: FlowImagineProvider): Promise<void> {
  const state = readSectionFlow(projectDir);
  for (const option of state.options) {
    if (option.status !== "loading" || option.prompt === "") continue;
    calls.push({ projectDir: path.resolve(projectDir), kind: "section", prompt: option.prompt });
    const images = await provider.generateImage({
      model: "grok-imagine-image-2.0",
      prompt: option.prompt,
      aspect: "16:9",
      n: 1,
    });
    const b64 = images[0]?.b64 ?? "";
    if (b64 === "") throw new Error("Grok Imagine returned no section picture.");
    recordSectionImage(projectDir, option.id, Buffer.from(b64, "base64"), "png");
  }
}

async function drawTransitions(projectDir: string, provider: FlowImagineProvider): Promise<void> {
  const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  if (!videoWanted(answers)) return;
  if (provider.startVideo === undefined || provider.pollVideo === undefined) return;
  const state = readSectionFlow(projectDir);
  const included = state.sections.filter((section) => section.included);
  const seams = [
    ...(state.awaitingTransition ? [{ from: included[state.index], to: included[state.index + 1] }] : []),
    ...state.seams.map((seam) => ({
      from: included.find((section) => section.id === seam.from),
      to: included.find((section) => section.id === seam.to),
    })),
  ];
  const taste = tasteSummary(readTaste(projectDir));
  const motion = [answers.find((answer) => answer.id === "Q-21")?.value ?? "", state.transitionNote].filter((part) => part.trim() !== "").join(". ");
  const photos = answers.find((answer) => answer.id === "Q-13")?.value ?? "";
  for (const seam of seams) {
    const from = seam.from;
    const to = seam.to;
    if (from === undefined || to === undefined) continue;
    const fromPick = state.picks.find((pick) => pick.sectionId === from.id);
    const toPick = state.picks.find((pick) => pick.sectionId === to.id);
    const fromImage = imageRel(projectDir, fromPick?.optionId ?? "");
    const toImage = imageRel(projectDir, toPick?.optionId ?? "");
    for (const transition of ["gentle-fade", "slide-up", "slow-zoom", "none"]) {
      const rel = transitionClipRel(from.id, to.id, transition);
      const file = path.join(projectDir, rel);
      if (existsSync(file) && clipHasLastFrame(file, toImage)) continue;
      const prompt = [
        `Short transition clip from the ${from.title} section to the ${to.title} section.`,
        `Motion: ${transition}.`,
        motion === "" ? "" : `The owner asked for this motion: ${motion}.`,
        `Taste: ${taste}.`,
        `Previous design: ${fromPick?.title ?? from.title}.`,
        `Next section: ${toPick?.title ?? to.purpose}.`,
        photos === "" ? "" : `Photos: ${photos}.`,
        "No text overlay.",
      ]
        .filter((part) => part !== "")
        .join(" ");
      calls.push({ projectDir: path.resolve(projectDir), kind: "transition", prompt });
      const started = await startTransitionVideo(provider, {
        model: "grok-imagine-video-1.5",
        prompt,
        aspect: "16:9",
        seconds: 4,
        resolution: "480p",
        generateAudio: false,
        ...(fromImage === "" ? {} : { image: fromImage }),
        ...(toImage === "" ? {} : { lastFrame: toImage }),
      });
      const polled = await provider.pollVideo(started.id);
      const bytes = await videoBytes(polled);
      if (bytes === null) continue;
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes);
      writeFileSync(`${file}.json`, `${JSON.stringify({ image: fromImage, lastFrame: toImage })}\n`, "utf8");
    }
  }
}

function clipHasLastFrame(file: string, toImage: string): boolean {
  if (toImage === "") return true;
  const meta = `${file}.json`;
  if (!existsSync(meta)) return false;
  try {
    const parsed: unknown = JSON.parse(readFileSync(meta, "utf8"));
    return typeof parsed === "object" && parsed !== null && (parsed as { lastFrame?: unknown }).lastFrame === toImage;
  } catch {
    return false;
  }
}

function imageRel(projectDir: string, optionId: string): string {
  if (optionId === "") return "";
  for (const ext of ["png", "jpg", "webp"]) {
    const rel = `.hitchhiker/section-design/${optionId}.${ext}`;
    if (existsSync(path.join(projectDir, rel))) return rel;
  }
  return "";
}

async function startTransitionVideo(
  provider: FlowImagineProvider,
  req: {
    model: string;
    prompt: string;
    aspect: string;
    seconds: number;
    resolution: "480p";
    generateAudio: false;
    image?: string;
    lastFrame?: string;
  },
): Promise<{ id: string }> {
  if (provider.startVideo === undefined) throw new Error("Grok Imagine cannot draw this transition.");
  try {
    return await provider.startVideo(req);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "";
    if (req.lastFrame === undefined || !/last frame/i.test(message)) throw error;
    const { lastFrame: _lastFrame, ...rest } = req;
    return provider.startVideo(rest);
  }
}

async function videoBytes(polled: { bytes?: Uint8Array; url?: string }): Promise<Buffer | null> {
  if (polled.bytes !== undefined && polled.bytes.length > 0) return Buffer.from(polled.bytes);
  if (polled.url === undefined || polled.url.trim() === "") return null;
  const response = await fetch(polled.url);
  if (!response.ok) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.length === 0 ? null : bytes;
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
