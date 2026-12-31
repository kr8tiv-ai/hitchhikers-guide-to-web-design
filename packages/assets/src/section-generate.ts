/**
 * Generate one concept still per planned section.
 * The desk owns this step. A prompt never receives a key.
 * A paid API call reserves the quoted upper bound first. The signed-in CLI does not.
 * Each file is written before the next section starts.
 * When generation is unavailable, the section gets stock already in
 * the project, or an art-directed composition. Never an empty slot.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { BUILD_EFFORT, BUILD_MODEL, type SpawnLike } from "@hitchhiker/engine";
import { RealSubjectError } from "./imagine-run.ts";
import { quoteEdit, quoteJob, type StillJob, type VideoJob } from "./prices.ts";
import { markPaidUnknown, reservePaid, settlePaid } from "./spend-reserve.ts";
import { DEFAULT_VARIANT_WIDTHS, variantWidthsForProject } from "./media-budget.ts";
import {
  ImagineHttpError,
  createImagineClient,
  fetchBytes,
  projectImageDataUri,
  projectVideoRequest,
  type EditRequest,
  type GeneratedImage,
  type ImagineClient,
} from "./imagine-http.ts";
import { randomUUID } from "node:crypto";
import { clearJob, readJob, saveJob } from "./imagine-jobs.ts";
import {
  assetsFile,
  generatedDir,
  loadSlots,
  readAssetTable,
  refusesRealReplacement,
  slotsFile,
  updateAssetRows,
  type AssetRow,
  type AssetSlot,
} from "./slots.ts";

export const RESPONSIVE_WIDTHS = DEFAULT_VARIANT_WIDTHS;
/** One logical still uses one generation attempt. HTTP retries stay inside the client. */
export const SECTION_ATTEMPTS = 1;
export const CLI_IMAGE_TIMEOUT_MS = 180_000;
export const CLI_VIDEO_TIMEOUT_MS = 300_000;

const CONCEPT_LABEL = "Concept image, generated with Grok Imagine";
const OPEN_QUESTION =
  "Open question: IPTC DigitalSourceType trainedAlgorithmicMedia is recorded here. The desk has no encoder, so the field is not embedded in the file.";

export interface MediaImageRequest {
  model: string;
  prompt: string;
  aspect: string;
  n: number;
  /** Stable key used to resume an accepted paid image job. */
  renderKey?: string;
}

export interface MediaVideoRequest {
  model: string;
  prompt: string;
  seconds: number;
  resolution: "480p" | "720p" | "1080p";
  aspect?: string;
  image?: string;
  /** Exact last frame. grok-imagine-video-1.5 only. */
  lastFrame?: string;
  /** Style references. Cannot be combined with `image`. */
  referenceImages?: readonly string[];
  generateAudio?: boolean;
}

export interface MediaEditResult {
  images: GeneratedImage[];
  /** Set when the references were described in the prompt instead of sent as pictures. */
  note?: string;
}

export interface MediaPoll {
  url?: string;
  bytes?: Uint8Array;
}

export class ImagineHandsBack extends Error {
  constructor(message = "Imagine needs you. A captcha, sign-in, or limit stopped the browser. Nothing was generated.") {
    super(message);
    this.name = "ImagineHandsBack";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export interface ImaginePageDriver {
  openImagine?(projectDir: string): Promise<void>;
  submitStill(prompt: string): Promise<{ bytes: Uint8Array } | { handsBack: string }>;
  submitVideo?(prompt: string): Promise<{ bytes: Uint8Array } | { handsBack: string }>;
}

export interface MediaProvider {
  generateImage(req: MediaImageRequest): Promise<GeneratedImage[]>;
  editImage?(req: EditRequest): Promise<MediaEditResult>;
  startVideo?(req: MediaVideoRequest): Promise<{ id: string }>;
  pollVideo?(id: string): Promise<MediaPoll>;
  pollImage?(id: string): Promise<GeneratedImage[]>;
}

export interface GenerateSectionResult {
  count: number;
  fallbacks: string[];
}

export interface MediaSettings {
  order: Array<"grok-cli" | "browser" | "api">;
  browser: boolean;
  api: boolean;
}

export interface DeskProviderDeps {
  spawn?: SpawnLike;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  key?: string;
  client?: ImagineClient;
  browserDriver?: ImaginePageDriver;
}

interface CreditRow {
  file: string;
  origin: "generated" | "owner" | "stock";
  label: string;
  prompt: string;
  model: string;
  alt: string;
  caption: string;
  digitalSourceType: string;
}

interface PictureRow {
  id: string;
  src: string;
  widths: readonly number[];
  formats: readonly string[];
  sizes: string;
  width: number;
  height: number;
  eager: boolean;
  preload: boolean;
}

const DEFAULT_SETTINGS: MediaSettings = {
  order: ["grok-cli", "browser", "api"],
  browser: false,
  api: false,
};

export function readMediaSettings(projectDir: string): MediaSettings {
  const file = path.join(projectDir, ".hitchhiker", "assets", "media.json");
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return { ...DEFAULT_SETTINGS, order: [...DEFAULT_SETTINGS.order] };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ...DEFAULT_SETTINGS, order: [...DEFAULT_SETTINGS.order] };
  }
  if (typeof raw !== "object" || raw === null) return { ...DEFAULT_SETTINGS, order: [...DEFAULT_SETTINGS.order] };
  const record = raw as Record<string, unknown>;
  const order = readOrder(record.order);
  return {
    order,
    browser: record.browser === true,
    api: record.api === true,
  };
}

const VIDEO_CREDIT = "Concept video, generated with Grok Imagine";
const TEXT_ONLY_NOTE =
  "References were text-only. Nothing could take them as pictures, so the paths were written into the prompt.";

export function grokCliProvider(projectDir: string, run: SpawnLike, env: NodeJS.ProcessEnv = process.env): MediaProvider {
  const safeEnv = deskEnv(env);
  const destFor = (ext: string): string =>
    path.join(projectDir, ".hitchhiker", "assets", "cli-out", `${process.pid}-${randomUUID()}${ext}`);
  return {
    async generateImage(req) {
      const dest = destFor(".png");
      await runCli(projectDir, run, safeEnv, dest, [
        "Use features.image_gen on the existing Grok login and save the still to the path below.",
        "No API key is attached.",
        `Model: ${req.model}`,
        `Aspect ratio: ${req.aspect}`,
        `Count: ${req.n}`,
        `Save the image bytes to ${dest}`,
        "Prompt:",
        req.prompt,
      ], "image");
      const bytes = await readFile(dest);
      return [{ b64: Buffer.from(bytes).toString("base64") }];
    },
    async editImage(req) {
      const dest = destFor(".png");
      const refs = req.sources.map((source) => absoluteReference(projectDir, source));
      const lines = [
        "Use features.image_gen on the existing Grok login and save the still to the path below.",
        "No API key is attached.",
        `Use these reference images as image inputs: ${refs.join(", ")}`,
        `Model: ${req.model}`,
      ];
      if (req.aspect !== undefined) lines.push(`Aspect ratio: ${req.aspect}`);
      lines.push(`Count: ${req.n}`);
      if (req.resolution !== undefined) lines.push(`Resolution: ${req.resolution}`);
      if (req.quality !== undefined) lines.push(`Quality: ${req.quality}`);
      lines.push(`Save the image bytes to ${dest}`, "Prompt:", req.prompt);
      await runCli(projectDir, run, safeEnv, dest, lines, "image");
      const bytes = await readFile(dest);
      return { images: [{ b64: Buffer.from(bytes).toString("base64") }] };
    },
    async startVideo(req) {
      if (req.model === "grok-imagine-video-1.5-lite" && req.referenceImages !== undefined) {
        throw new Error("Grok CLI Lite cannot take reference images. The approved still stays.");
      }
      const dest = destFor(".mp4");
      const audio = req.generateAudio === true ? "true" : "false";
      const seconds = req.seconds === 10 ? 10 : 6;
      const refs = [
        ...(req.referenceImages ?? []),
        ...(req.image === undefined ? [] : [req.image]),
        ...(req.lastFrame === undefined ? [] : [req.lastFrame]),
      ].map((source) => absoluteReference(projectDir, source));
      const unique = [...new Set(refs)];
      const tool = unique.length >= 2 ? "reference_to_video" : "image_to_video";
      const lines = [
        `Use ${tool} on the existing Grok login and save the video to the path below.`,
        "No API key is attached.",
        `generate_audio: ${audio}`,
        `Model: ${req.model}`,
        `Seconds: ${seconds}`,
        `Resolution: ${req.resolution}`,
      ];
      if (tool === "image_to_video" && unique[0] !== undefined) {
        lines.push(`Use this first-frame image: ${unique[0]}`);
      }
      if (tool === "reference_to_video") {
        lines.push(`Use these reference images as video inputs: ${unique.join(", ")}`);
      }
      lines.push(`Save the video bytes to ${dest}`, "Prompt:", req.prompt);
      await runCli(projectDir, run, safeEnv, dest, lines, "video");
      await readFile(dest);
      return { id: dest };
    },
    async pollVideo(id) {
      return { bytes: await readFile(id) };
    },
  };
}

/** Opt-in browser Imagine. Without a driver it hands control back and generates nothing. */
export function browserHandsBackProvider(projectDir = "", driver?: ImaginePageDriver): MediaProvider {
  if (driver === undefined) {
    return {
      async generateImage() {
        throw new ImagineHandsBack("Browser Imagine is on, and no signed-in session is attached. Nothing was generated.");
      },
      async editImage() {
        throw new ImagineHandsBack("Browser Imagine is on, and no signed-in session is attached. Nothing was generated.");
      },
    };
  }
  return browserImagineProvider(projectDir, driver);
}

// Chromium's persistent profile belongs to a project, even when callers
// resolve a fresh provider for each photograph. Queue stills and clips together.
const browserProfiles = new Map<string, { tail: Promise<void>; nextAt: number }>();

async function withBrowserProfile<T>(projectDir: string, work: () => Promise<T>): Promise<T> {
  const key = path.resolve(projectDir);
  const profile = browserProfiles.get(key) ?? { tail: Promise.resolve(), nextAt: 0 };
  browserProfiles.set(key, profile);
  const result = profile.tail.then(async () => {
    const wait = profile.nextAt - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    profile.nextAt = Date.now() + 3000;
    return work();
  });
  // A failed task still releases the profile for later requests.
  const tail = result.then(() => undefined, () => undefined);
  profile.tail = tail;
  try {
    return await result;
  } finally {
    if (profile.tail === tail) {
      const forget = (): void => {
        if (profile.tail === tail) browserProfiles.delete(key);
      };
      const remaining = profile.nextAt - Date.now();
      if (remaining > 0) setTimeout(forget, remaining).unref();
      else forget();
    }
  }
}

export function browserImagineProvider(projectDir: string, driver: ImaginePageDriver): MediaProvider {
  return {
    generateImage: (req) => withBrowserProfile(projectDir, async () => {
      if (driver.openImagine !== undefined) await driver.openImagine(projectDir);
      const result = await driver.submitStill(req.prompt);
      if ("handsBack" in result) throw new ImagineHandsBack(result.handsBack);
      const dest = path.join(projectDir, ".hitchhiker", "assets", "browser-out", `${Date.now()}.png`);
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, result.bytes);
      return [{ b64: Buffer.from(result.bytes).toString("base64") }];
    }),
    startVideo: (req) => withBrowserProfile(projectDir, async () => {
      if (driver.submitVideo === undefined) throw new ImagineHandsBack("Video is not available in this browser session.");
      const result = await driver.submitVideo(req.prompt);
      if ("handsBack" in result) throw new ImagineHandsBack(result.handsBack);
      const dest = path.join(projectDir, ".hitchhiker", "assets", "browser-out", `${Date.now()}.mp4`);
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, result.bytes);
      return { id: dest };
    }),
    async pollVideo(id) {
      return { bytes: await readFile(id) };
    },
  };
}

export function apiMediaProvider(deps: {
  key: string;
  fetchImpl: typeof fetch;
  client?: ImagineClient;
  projectDir: string;
  /** Motion reserves in motionQuoteFits. Other paid calls reserve here. */
  reserve?: boolean;
}): MediaProvider {
  const client = deps.client ?? createImagineClient();
  const http = { key: deps.key, fetchImpl: deps.fetchImpl };
  const bill = deps.reserve !== false;
  return {
    async generateImage(req) {
      return paidMedia(deps.projectDir, bill, quoteStillRequest(req), (holdId) =>
        drawPaidImage(deps.projectDir, req, client, http, holdId, quoteStillRequest(req)),
      );
    },
    async editImage(req) {
      const sources: string[] = [];
      for (const source of req.sources) sources.push(await projectImageDataUri(deps.projectDir, source));
      const images = await paidMedia(deps.projectDir, bill, quoteEditRequest(req), () =>
        client.editImage(
          {
            model: req.model,
            prompt: req.prompt,
            sources,
            n: req.n,
            ...(req.aspect === undefined ? {} : { aspect: req.aspect }),
            ...(req.resolution === undefined ? {} : { resolution: req.resolution }),
            ...(req.quality === undefined ? {} : { quality: req.quality }),
          },
          http,
        ),
      );
      return { images };
    },
    async startVideo(req) {
      const video = await projectVideoRequest(deps.projectDir, req);
      return paidMedia(deps.projectDir, bill, quoteVideoRequest(req), () => client.startVideo(video, http));
    },
    async pollVideo(id) {
      return client.pollVideo(id, { ...http, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) });
    },
    async pollImage(id) {
      if (client.pollImage === undefined) throw new Error("Imagine image poll is not available.");
      return client.pollImage(id, { ...http, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) });
    },
  };
}

export function resolveDeskProvider(projectDir: string, deps: DeskProviderDeps = {}): MediaProvider {
  const settings = readMediaSettings(projectDir);
  for (const name of settings.order) {
    if (name === "grok-cli" && deps.spawn !== undefined) {
      return chainProvider([grokCliProvider(projectDir, deps.spawn, deps.env ?? process.env)]);
    }
    if (name === "browser" && settings.browser) {
      return chainProvider([browserHandsBackProvider(projectDir, deps.browserDriver)]);
    }
    if (name === "api" && settings.api && deps.key !== undefined && deps.key.trim() !== "" && deps.fetchImpl !== undefined) {
      const api: {
        key: string;
        fetchImpl: typeof fetch;
        client?: ImagineClient;
        projectDir: string;
      } = {
        key: deps.key,
        fetchImpl: deps.fetchImpl,
        projectDir,
      };
      if (deps.client !== undefined) api.client = deps.client;
      return chainProvider([apiMediaProvider(api)]);
    }
  }
  return chainProvider([]);
}

export async function generateSectionStills(
  projectDir: string,
  provider: MediaProvider,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<GenerateSectionResult> {
  const slots = await readStillSlots(projectDir);
  const assetsMarkdown = await readOptional(assetsFile(projectDir));
  const credits: CreditRow[] = ownerCredits(assetsMarkdown);
  const pictures: PictureRow[] = ownerPictures(projectDir, assetsMarkdown);
  let count = 0;
  const fallbacks: string[] = [];
  const usedStock = new Set<string>();
  for (const slot of slots) {
    if (slot.kind === "video") {
      const video = await tryVideo(projectDir, provider, slot, options.fetchImpl);
      if (video === null) {
        await dropSlot(projectDir, slot.id);
        const note = `Video was unavailable for ${slot.id}. Stills and motion only.`;
        fallbacks.push(note);
        await appendNote(projectDir, note);
        continue;
      }
      count += 1;
      credits.push(generatedCredit(slot, video.rel));
      await updateAssetRows(projectDir, [assetRow(slot.id, "imagine", video.rel, "generated", "done")]);
      await persist(projectDir, credits, pictures, count);
      continue;
    }
    if (slot.kind !== "still") continue;
    if (slot.status === "done" && slot.file !== undefined && slot.file.length > 0) continue;
    if (refusesRealReplacement(slot)) throw new RealSubjectError(slot.id);
    const attempt = await tryGenerate(projectDir, provider, slot);
    if (attempt.images === null) {
      const fallen = await writeFallback(projectDir, slot, usedStock, attempt.error);
      fallbacks.push(fallen.note);
      credits.push(fallen.credit);
      pictures.push(fallen.picture);
      await persist(projectDir, credits, pictures, count);
      continue;
    }
    const saved = await writeArrival(projectDir, slot, attempt.images, options.fetchImpl);
    await clearJob(projectDir, `section:${slot.id}`);
    count += 1;
    credits.push(generatedCredit(slot, saved.rel));
    pictures.push(pictureFor(projectDir, slot.id, slot.aspect, saved.rel));
    await updateAssetRows(projectDir, [assetRow(slot.id, "imagine", saved.rel, "generated", "done")]);
    await persist(projectDir, credits, pictures, count);
  }
  await persist(projectDir, credits, pictures, count);
  return { count, fallbacks };
}

async function paidMedia<T>(
  projectDir: string,
  bill: boolean,
  quoteUsd: number,
  run: (holdId: string) => Promise<T>,
): Promise<T> {
  if (!bill) return run("");
  const holdId = `section:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`;
  const reserved = await reservePaid(projectDir, holdId, quoteUsd);
  if (!reserved.fresh) throw new Error("That Imagine submission is already held.");
  try {
    const result = await run(holdId);
    await settlePaid(projectDir, holdId, quoteUsd, {
      slot: "section",
      usd: quoteUsd,
      at: new Date().toISOString(),
    });
    return result;
  } catch (error) {
    await markPaidUnknown(projectDir, holdId);
    throw error;
  }
}

function quoteStillRequest(req: MediaImageRequest): number {
  const model = stillModelName(req.model);
  const resolution = stillResolutionName(model, undefined, undefined);
  return quoteJob({
    kind: "still",
    model,
    resolution,
    prompt: req.prompt,
    count: req.n,
  }).usd;
}

function quoteEditRequest(req: EditRequest): number {
  const model = stillModelName(req.model);
  const resolution = stillResolutionName(model, req.resolution, req.quality);
  return quoteEdit({
    kind: "edit",
    model,
    resolution,
    prompt: req.prompt,
    count: req.n,
    sources: req.sources.length,
  }).usd;
}

function quoteVideoRequest(req: MediaVideoRequest): number {
  const inputs =
    (req.image === undefined ? 0 : 1) +
    (req.lastFrame === undefined ? 0 : 1) +
    (req.referenceImages?.length ?? 0);
  const job: VideoJob = {
    kind: "video",
    model: videoModelName(req.model),
    resolution: req.resolution,
    seconds: req.seconds,
    prompt: req.prompt,
  };
  if (inputs > 0) job.inputs = inputs;
  return quoteJob(job).usd;
}

function stillModelName(model: string): StillJob["model"] {
  if (model === "grok-imagine-image" || model === "grok-imagine-image-2.0" || model === "grok-imagine-image-quality") {
    return model;
  }
  throw new Error(`Unknown Imagine model "${model}".`);
}

function videoModelName(model: string): VideoJob["model"] {
  if (model === "grok-imagine-video-1.5" || model === "grok-imagine-video-1.5-lite" || model === "grok-imagine-video") {
    return model;
  }
  throw new Error(`Unknown Imagine model "${model}".`);
}

/** image-2.0 has no default list price. An omitted resolution reserves the 2K medium upper bound. */
function stillResolutionName(
  model: StillJob["model"],
  resolution: "1k" | "2k" | undefined,
  quality: "low" | "medium" | "auto" | undefined,
): StillJob["resolution"] {
  if (resolution === "1k" || quality === "low") return "1k-low";
  if (resolution === "2k" || quality === "medium") return "2k-medium";
  if (model === "grok-imagine-image-2.0") return "2k-medium";
  return "default";
}

async function drawPaidImage(
  projectDir: string,
  req: MediaImageRequest,
  client: ImagineClient,
  http: { key: string; fetchImpl: typeof fetch },
  holdId: string,
  quoteUsd: number,
): Promise<GeneratedImage[]> {
  const imageReq = { model: req.model, prompt: req.prompt, aspect: req.aspect, n: req.n };
  if (client.startImage === undefined || client.pollImage === undefined) {
    return client.generateImage(imageReq, http);
  }
  const started = await client.startImage(imageReq, http);
  if ("images" in started) return started.images;
  if (req.renderKey !== undefined) {
    await saveJob(projectDir, {
      renderKey: req.renderKey,
      provider: "api",
      remoteId: started.id,
      holdId,
      kind: "image",
      quoteUsd,
    });
  }
  const images = await client.pollImage(started.id, {
    ...http,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  return images;
}

function acceptanceUnknown(error: unknown): boolean {
  return error instanceof ImagineHttpError && error.acceptanceUnknown;
}

export function chainProvider(chain: readonly MediaProvider[]): MediaProvider {
  const videoOwners = new Map<string, MediaProvider>();
  const generateImage = async (req: MediaImageRequest): Promise<GeneratedImage[]> => {
    let last = "No Imagine provider is available.";
    for (const provider of chain) {
      try {
        return await provider.generateImage(req);
      } catch (error) {
        if (error instanceof ImagineHandsBack || acceptanceUnknown(error)) throw error;
        last = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : last;
      }
    }
    throw new Error(last);
  };
  return {
    generateImage,
    async editImage(req) {
      let last = "No Imagine provider is available.";
      let capable = false;
      for (const provider of chain) {
        if (provider.editImage === undefined) continue;
        capable = true;
        try {
          return await provider.editImage(req);
        } catch (error) {
          if (error instanceof ImagineHandsBack || acceptanceUnknown(error)) throw error;
          last = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : last;
        }
      }
      if (capable) throw new Error(last);
      const images = await generateImage({
        model: req.model,
        prompt: textOnlyPrompt(req),
        aspect: req.aspect ?? "auto",
        n: req.n,
      });
      return { images, note: TEXT_ONLY_NOTE };
    },
    async startVideo(req) {
      let last = "No Imagine provider is available.";
      for (const provider of chain) {
        if (provider.startVideo === undefined) continue;
        try {
          const started = await provider.startVideo(req);
          videoOwners.set(started.id, provider);
          return started;
        } catch (error) {
          if (error instanceof ImagineHandsBack || acceptanceUnknown(error)) throw error;
          last = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : last;
        }
      }
      throw new Error(last);
    },
    async pollVideo(id) {
      const owner = videoOwners.get(id);
      if (owner?.pollVideo === undefined) throw new Error("No Imagine provider is available.");
      return owner.pollVideo(id);
    },
    async pollImage(id) {
      for (const provider of chain) {
        if (provider.pollImage === undefined) continue;
        return provider.pollImage(id);
      }
      throw new Error("No Imagine provider is available.");
    },
  };
}

function absoluteReference(projectDir: string, source: string): string {
  if (source.startsWith("data:image/") || /^https?:\/\//i.test(source)) return source;
  return path.resolve(projectDir, source);
}

function textOnlyPrompt(req: EditRequest): string {
  return `${req.prompt}\n\n${TEXT_ONLY_NOTE}\n${req.sources.join("\n")}`;
}

function deskEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (key === "XAI_API_KEY" || key === "OPENAI_API_KEY") continue;
    if (/API_KEY|APIKEY|SECRET|TOKEN|AUTHORIZATION/i.test(key)) continue;
    next[key] = value;
  }
  return next;
}

async function runCli(
  projectDir: string,
  run: SpawnLike,
  env: NodeJS.ProcessEnv,
  dest: string,
  lines: string[],
  kind: "image" | "video",
): Promise<void> {
  await mkdir(path.dirname(dest), { recursive: true });
  const promptFile = dest.replace(/\.(png|mp4)$/i, ".prompt.txt");
  await writeFile(promptFile, lines.join("\n"), "utf8");
  const timeoutMs = kind === "video" ? CLI_VIDEO_TIMEOUT_MS : CLI_IMAGE_TIMEOUT_MS;
  const result = await run({
    command: "grok",
    args: [
      "--no-auto-update",
      "--no-alt-screen",
      "--prompt-file",
      promptFile,
      "-m",
      BUILD_MODEL,
      "--effort",
      kind === "image" ? "low" : BUILD_EFFORT,
      "--cwd",
      projectDir,
    ],
    cwd: projectDir,
    env,
    timeoutMs,
  });
  const detail = cliFailureDetail(result.stderr);
  if (result.timedOut) {
    throw new Error(`Grok CLI media generation timed out after ${timeoutMs}ms.${detail}`);
  }
  const heard = `${result.stderr}\n${result.stdout}`;
  // A CLI reply can exit successfully with a quota notice and no media.
  if (result.status !== 0 || !existsSync(dest) || statSync(dest).size === 0) {
    if (/no auth credentials for cli-chat-proxy|not authenticated|not logged in|sign in to grok|run [`'"]?grok login/i.test(heard)) {
      throw new ImagineHandsBack("Grok CLI is signed out. Run grok login in a terminal, then press Retry.");
    }
    if (/media generation credits are used up|used all your credits|out of (?:media |image )?credits|insufficient credits/i.test(heard)) {
      throw new ImagineHandsBack("Grok media credits are used up. Wait for the quota to reset, then press Retry.");
    }
  }
  if (privacyBlocksVideo(heard)) {
    throw new Error(PRIVACY_VIDEO_MESSAGE);
  }
  if (result.status !== 0) {
    throw new Error(`Grok CLI media generation exited with code ${String(result.status)}.${detail}`);
  }
  if (!existsSync(dest) || statSync(dest).size === 0) {
    throw new Error(`Grok CLI media generation wrote no output file.${detail}`);
  }
}

export const PRIVACY_VIDEO_MESSAGE =
  "Video is unavailable while Grok privacy mode or zero data retention is on. Turn off privacy mode in Grok, or set up the storage bucket Grok describes.";

function privacyBlocksVideo(text: string): boolean {
  return /zero data retention|\/privacy|privacy mode/i.test(text) && /video|unavailable|retention/i.test(text);
}

function cliFailureDetail(stderr: string): string {
  const clipped = redactCliText(stderr).replace(/\s+/g, " ").trim().slice(0, 240);
  return clipped === "" ? "" : ` ${clipped}`;
}

function redactCliText(text: string): string {
  return text
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(?:XAI_API_KEY|OPENAI_API_KEY|API_KEY|AUTHORIZATION)\s*[=:]\s*\S+/gi, (match) =>
      match.replace(/\S+$/, "[redacted]"),
    )
    .replace(/\b(?:xai|sk)-[A-Za-z0-9._-]+/gi, "[redacted]")
    .replace(/xai-test-key-[A-Za-z0-9._-]+/gi, "[redacted]");
}

async function tryVideo(
  projectDir: string,
  provider: MediaProvider,
  slot: AssetSlot,
  fetchImpl: typeof fetch | undefined,
): Promise<{ rel: string } | null> {
  if (provider.startVideo === undefined || provider.pollVideo === undefined) return null;
  try {
    const renderKey = `section-video:${slot.id}`;
    const saved = await readJob(projectDir, renderKey);
    const started =
      saved !== undefined && saved.kind === "video"
        ? { id: saved.remoteId }
        : await provider.startVideo({
            model: slot.model,
            prompt: slot.prompt,
            seconds: slot.seconds ?? 8,
            resolution: slot.resolution ?? "720p",
            aspect: slot.aspect,
            ...(slot.image === undefined ? {} : { image: slot.image }),
            ...(slot.generateAudio === undefined ? {} : { generateAudio: slot.generateAudio }),
          });
    if (saved === undefined) {
      await saveJob(projectDir, {
        renderKey,
        provider: "desk",
        remoteId: started.id,
        holdId: "",
        kind: "video",
        quoteUsd: 0,
      });
    }
    const polled = await provider.pollVideo(started.id);
    const bytes = polled.bytes ?? (polled.url === undefined ? null : await downloadBytes(polled.url, fetchImpl));
    if (bytes === null || bytes.byteLength === 0) return null;
    const rel = `src/assets/generated/${slot.id}.mp4`;
    const abs = path.join(projectDir, ...rel.split("/"));
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, bytes);
    const copy = path.join(generatedDir(projectDir), `${slot.id}.mp4`);
    await mkdir(path.dirname(copy), { recursive: true });
    await writeFile(copy, bytes);
    await clearJob(projectDir, renderKey);
    return { rel };
  } catch (error) {
    if (error instanceof ImagineHandsBack) throw error;
    return null;
  }
}

async function downloadBytes(url: string, fetchImpl: typeof fetch | undefined): Promise<Uint8Array | null> {
  if (fetchImpl === undefined) return null;
  const response = await fetchImpl(url);
  if (!response.ok) return null;
  return new Uint8Array(await response.arrayBuffer());
}

async function dropSlot(projectDir: string, id: string): Promise<void> {
  const file = slotsFile(projectDir);
  const raw = JSON.parse(await readFile(file, "utf8")) as { slots?: { id?: string }[] };
  const slots = (raw.slots ?? []).filter((slot) => slot.id !== id);
  await writeFile(file, `${JSON.stringify({ slots }, null, 2)}\n`, "utf8");
}

async function tryGenerate(
  projectDir: string,
  provider: MediaProvider,
  slot: AssetSlot,
): Promise<{ images: GeneratedImage[] | null; error: string }> {
  const renderKey = `section:${slot.id}`;
  try {
    const saved = await readJob(projectDir, renderKey);
    if (saved !== undefined && saved.kind === "image" && provider.pollImage !== undefined) {
      const images = await provider.pollImage(saved.remoteId);
      if (saved.holdId !== "" && saved.quoteUsd > 0) {
        await settlePaid(projectDir, saved.holdId, saved.quoteUsd, {
          slot: slot.id,
          usd: saved.quoteUsd,
          at: new Date().toISOString(),
        });
      }
      if (images.length > 0) return { images, error: "" };
      return { images: null, error: "Imagine image response had no images." };
    }
    const images = await provider.generateImage({
      model: slot.model,
      prompt: slot.prompt,
      aspect: slot.aspect,
      n: slot.n,
      renderKey,
    });
    if (images.length > 0) return { images, error: "" };
    return { images: null, error: "Imagine image response had no images." };
  } catch (error) {
    if (error instanceof ImagineHandsBack) throw error;
    const last = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : "Imagine failed.";
    return { images: null, error: last };
  }
}

async function writeArrival(
  projectDir: string,
  slot: AssetSlot,
  images: readonly GeneratedImage[],
  fetchImpl: typeof fetch | undefined,
): Promise<{ rel: string }> {
  if (images.length === 0) throw new Error("Imagine image response had no images.");
  const missing: number[] = [];
  let first = "";
  for (let index = 0; index < images.length; index += 1) {
    const image = images[index];
    if (image === undefined) {
      missing.push(index);
      continue;
    }
    try {
      const bytes = await imageBytes(image, fetchImpl);
      const ext = extensionFor(bytes);
      const stem = index === 0 ? slot.id : `${slot.id}-${index + 1}`;
      const rel = `src/assets/generated/${stem}${ext}`;
      const abs = path.join(projectDir, ...rel.split("/"));
      await mkdir(path.dirname(abs), { recursive: true });
      await writeFile(abs, bytes);
      const copy = path.join(generatedDir(projectDir), `${stem}${ext}`);
      await mkdir(path.dirname(copy), { recursive: true });
      await writeFile(copy, bytes);
      if (first === "") first = rel;
    } catch {
      missing.push(index);
    }
  }
  if (missing.length > 0) {
    await appendNote(projectDir, `Imagine image download missed ${slot.id} indexes ${missing.join(", ")}.`);
  }
  if (first === "" || missing.length > 0) {
    throw new Error(first === "" ? "Imagine image response had no bytes." : `Imagine image download missed ${slot.id}.`);
  }
  return { rel: first };
}

async function imageBytes(image: GeneratedImage, fetchImpl: typeof fetch | undefined): Promise<Uint8Array> {
  let bytes: Uint8Array;
  if (image.b64 !== undefined && image.b64.length > 0) bytes = Buffer.from(image.b64, "base64");
  else if (image.url === undefined || fetchImpl === undefined) throw new Error("Imagine image response had no bytes.");
  else {
    const downloaded = await fetchBytes(image.url, { key: "", fetchImpl });
    bytes = downloaded.bytes;
  }
  if (stillExtension(bytes) === null) throw new Error("Imagine image bytes are not a png, jpeg, or webp.");
  return bytes;
}

async function writeFallback(
  projectDir: string,
  slot: AssetSlot,
  usedStock: Set<string>,
  reason: string,
): Promise<{ note: string; credit: CreditRow; picture: PictureRow }> {
  const why = reason.trim() === "" ? "" : `${reason} `;
  const stock = await findStock(projectDir, usedStock);
  if (stock !== null) {
    usedStock.add(stock.file);
    const note = `Generation was unavailable for ${slot.id}. ${why}Used open-license stock already in the project: ${stock.file}.`;
    await appendNote(projectDir, note);
    await updateAssetRows(projectDir, [assetRow(slot.id, "upload", stock.file, "stock", "ready")]);
    return {
      note,
      credit: {
        file: stock.file,
        origin: "stock",
        label: stock.license,
        prompt: "",
        model: "",
        alt: altFor(slot.id),
        caption: captionFor(slot.id),
        digitalSourceType: "",
      },
      picture: pictureFor(projectDir, slot.id, slot.aspect, stock.file),
    };
  }
  const rel = `src/assets/generated/${slot.id}.svg`;
  const abs = path.join(projectDir, ...rel.split("/"));
  await mkdir(path.dirname(abs), { recursive: true });
  const svg = compositionSvg(slot);
  await writeFile(abs, svg, "utf8");
  const copy = path.join(generatedDir(projectDir), `${slot.id}.svg`);
  await mkdir(path.dirname(copy), { recursive: true });
  await writeFile(copy, svg, "utf8");
  const note = `Generation was unavailable for ${slot.id}. ${why}Used an art-directed composition.`;
  await appendNote(projectDir, note);
  await updateAssetRows(projectDir, [assetRow(slot.id, "diy", rel, "generated", "ready")]);
  return { note, credit: generatedCredit(slot, rel), picture: pictureFor(projectDir, slot.id, slot.aspect, rel) };
}

async function findStock(projectDir: string, used: Set<string>): Promise<{ file: string; license: string } | null> {
  const table = readAssetTable(await readOptional(assetsFile(projectDir)));
  for (const row of table) {
    if (!/CC0|CC-BY/i.test(row.license)) continue;
    if (row.file.trim() === "" || used.has(row.file)) continue;
    const abs = path.join(projectDir, ...row.file.split("/"));
    try {
      await readFile(abs);
    } catch {
      continue;
    }
    return { file: row.file, license: row.license };
  }
  return null;
}

function compositionSvg(slot: AssetSlot): string {
  const hero = slot.aspect === "16:9" || slot.aspect === "21:9";
  const width = hero ? 1920 : 1600;
  const height = hero ? (slot.aspect === "21:9" ? 823 : 1080) : 1066;
  const label = slot.id.replace(/[^A-Za-z0-9 -]/g, "");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(altFor(slot.id))}">`,
    `<rect width="${width}" height="${height}" fill="#1c1410"/>`,
    `<rect x="72" y="72" width="${width - 144}" height="${height - 144}" fill="#3d2b22"/>`,
    `<text x="120" y="220" fill="#f4efe6" font-size="64" font-family="Georgia, serif">${escapeXml(label)}</text>`,
    "</svg>",
    "",
  ].join("\n");
}

function generatedCredit(slot: AssetSlot, file: string): CreditRow {
  return {
    file,
    origin: "generated",
    label: slot.kind === "video" ? VIDEO_CREDIT : CONCEPT_LABEL,
    prompt: redact(slot.prompt),
    model: slot.model,
    alt: altFor(slot.id),
    caption: captionFor(slot.id),
    digitalSourceType: OPEN_QUESTION,
  };
}

function ownerCredits(markdown: string): CreditRow[] {
  const rows: CreditRow[] = [];
  for (const row of readAssetTable(markdown)) {
    if (row.license !== "owner") continue;
    rows.push({
      file: row.file,
      origin: "owner",
      label: "Owner image",
      prompt: "",
      model: "",
      alt: altFor(row.slot),
      caption: "Supplied by the owner.",
      digitalSourceType: "",
    });
  }
  return rows;
}

function pictureFor(projectDir: string, id: string, aspect: string, src: string): PictureRow {
  const hero = id === "hero" || id.endsWith("-hero");
  const width = 1920;
  const height = aspect === "21:9" ? 823 : aspect === "16:9" || hero ? 1080 : 1280;
  return {
    id,
    src,
    widths: variantWidthsForProject(projectDir),
    formats: ["avif", "webp"],
    sizes: "(min-width: 80rem) 80rem, 100vw",
    width,
    height: aspect === "3:2" ? 1280 : height,
    eager: hero,
    preload: hero,
  };
}

function ownerPictures(projectDir: string, markdown: string): PictureRow[] {
  const pictures: PictureRow[] = [];
  for (const row of readAssetTable(markdown)) {
    if (row.license !== "owner" || row.file.trim() === "") continue;
    const aspect = row.slot === "hero" || row.slot.endsWith("-hero") ? "16:9" : "3:2";
    pictures.push(pictureFor(projectDir, row.slot, aspect, row.file));
  }
  return pictures;
}

function altFor(sectionId: string): string {
  return `A concept still for the ${sectionId} section.`;
}

function captionFor(sectionId: string): string {
  if (/farm|listing|product|person/i.test(sectionId)) {
    return "This picture is a concept, not a real listing.";
  }
  return "This picture is concept art.";
}

function assetRow(slot: string, source: AssetRow["source"], file: string, license: string, status: string): AssetRow {
  return { slot, source, file, cost: "0", approved: "yes", license, status, grade: "", job: "" };
}

async function persist(projectDir: string, credits: readonly CreditRow[], pictures: readonly PictureRow[], count: number): Promise<void> {
  const data = path.join(projectDir, "src", "data");
  await mkdir(data, { recursive: true });
  await writeFile(path.join(data, "credits.ts"), renderCredits(credits), "utf8");
  await writeFile(path.join(data, "pictures.ts"), renderPictures(pictures), "utf8");
  const countFile = path.join(projectDir, ".hitchhiker", "assets", "generated-count.json");
  await mkdir(path.dirname(countFile), { recursive: true });
  await writeFile(countFile, `${JSON.stringify({ count }, null, 2)}\n`, "utf8");
}

function renderCredits(rows: readonly CreditRow[]): string {
  return `/** Concept and owner images for this site. */\nexport const credits = ${JSON.stringify(rows, null, 2)};\n`;
}

function renderPictures(rows: readonly PictureRow[]): string {
  return [
    "/** Responsive picture manifest. The site pipeline emits AVIF and WebP. */",
    `export const pictures = ${JSON.stringify(rows, null, 2)};`,
    "",
  ].join("\n");
}

async function appendNote(projectDir: string, note: string): Promise<void> {
  const file = path.join(projectDir, ".hitchhiker", "assets", "fallback.md");
  const prior = await readOptional(file);
  const next = `${prior}${redact(note)}\n`;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, next, "utf8");
}

async function readStillSlots(projectDir: string): Promise<AssetSlot[]> {
  let text = "";
  try {
    text = await readFile(slotsFile(projectDir), "utf8");
  } catch {
    return [];
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof raw !== "object" || raw === null || !Array.isArray((raw as { slots?: unknown }).slots)) return [];
  const slots = (raw as { slots: unknown[] }).slots;
  if (slots.length === 0) return [];
  return loadSlots(projectDir);
}

function readOrder(value: unknown): MediaSettings["order"] {
  if (!Array.isArray(value)) return [...DEFAULT_SETTINGS.order];
  const allowed = new Set(["grok-cli", "browser", "api"]);
  const order: MediaSettings["order"] = [];
  for (const item of value) {
    if (typeof item !== "string" || !allowed.has(item)) continue;
    const name = item as MediaSettings["order"][number];
    if (!order.includes(name)) order.push(name);
  }
  return order.length > 0 ? order : [...DEFAULT_SETTINGS.order];
}

function stillExtension(bytes: Uint8Array): string | null {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return ".png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return ".jpg";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return ".webp";
  return null;
}

function extensionFor(bytes: Uint8Array): string {
  return stillExtension(bytes) ?? ".png";
}

function redact(text: string): string {
  return text.split("XAI_API_KEY").join("[redacted]").split("hitchhikers-guide").join("[redacted]");
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function readOptional(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return "";
  }
}
