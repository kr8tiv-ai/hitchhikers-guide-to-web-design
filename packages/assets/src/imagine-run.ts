/**
 * Run a paid Imagine batch. The quoted upper bound is reserved before each POST.
 * Jobs run one at a time. Each file is written before the next job starts.
 * Confirmed spend and open holds live in .hitchhiker/assets/spend.json.
 * Files land in .hitchhiker/assets/generated/.
 *
 * A started video keeps its job id so a later run can poll it again.
 * A slot that is already done and has a file is left alone.
 * The signed-in CLI path does not use this runner.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  ImagineHttpError,
  VideoJobError,
  VideoPollTimeout,
  fetchBytes,
  pollImage,
  validateImageRequest,
  validateVideoRequest,
  type GeneratedImage,
  type HttpDeps,
  type ImageRequest,
  type ImagineClient,
  type PollDeps,
  type VideoRequest,
} from "./imagine-http.ts";
import { clearJob, readJob, saveJob } from "./imagine-jobs.ts";
import { quoteJob, type ImagineJob, type StillJob, type VideoJob } from "./prices.ts";
import { loadLedger, markPaidUnknown, reservePaid, saveLedger, settlePaid, withSpendLock } from "./spend-reserve.ts";
import {
  type AssetSlot,
  assertSlotId,
  generatedDir,
  refusesRealReplacement,
  rowFromSlot,
  updateAssetRows,
} from "./slots.ts";

export class RealSubjectError extends Error {
  readonly slotId: string;

  constructor(slotId: string) {
    super(`Slot ${slotId} replaces a real subject. A replacement needs a recorded yes.`);
    this.name = "RealSubjectError";
    this.slotId = slotId;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export interface SpendEntry {
  slot: string;
  usd: number;
  at: string;
  jobId?: string;
}

export interface SpendLedger {
  spentUsd: number;
  entries: SpendEntry[];
}

export interface RunBatchDeps {
  /** Ignored. The batch runner does not add a second confirm. */
  confirm?: (quote: { usd: number; lines: string[] }) => Promise<boolean>;
  /** Ignored. The cap is imagineBudgetUsd. */
  cap?: number;
  spent: number;
  client: ImagineClient;
  projectDir: string;
  key: string;
  fetchImpl: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => string;
}

export function spendFile(projectDir: string): string {
  return path.join(projectDir, ".hitchhiker", "assets", "spend.json");
}

/** Count the slots. No price quote and no fetch. */
export function planBatch(slots: readonly AssetSlot[]): { count: number; lines: string[] } {
  if (slots.length === 0) throw new Error("An Imagine batch needs at least one slot.");
  const lines: string[] = [];
  for (const slot of slots) {
    assertSlotId(slot.id);
    lines.push(`${slot.id}: generate`);
  }
  return { count: slots.length, lines };
}

export async function runBatch(
  slots: readonly AssetSlot[],
  deps: RunBatchDeps,
): Promise<{ done: AssetSlot[]; spent: number; count: number }> {
  assertRunDeps(deps);
  const pending = slots.filter((slot) => !isFinished(slot));
  if (pending.length === 0) {
    return { done: slots.map((slot) => structuredClone(slot)), spent: deps.spent, count: 0 };
  }
  for (const slot of pending) {
    if (refusesRealReplacement(slot)) throw new RealSubjectError(slot.id);
  }

  const done = slots.map((slot) => structuredClone(slot));
  let spentUsd = deps.spent;
  let count = 0;
  const http = httpDeps(deps);
  for (const slot of done) {
    if (isFinished(slot)) continue;
    try {
      spentUsd = await runSlot(slot, deps, http, spentUsd);
      count += 1;
    } catch (error) {
      markFailed(slot, error, deps.key);
      await updateAssetRows(deps.projectDir, [rowFromSlot(slot, deps.projectDir)]);
      const ledger = await readSpend(deps.projectDir);
      spentUsd = Math.max(spentUsd, ledger.spentUsd);
      break;
    }
  }
  return { done, spent: spentUsd, count };
}

export async function readSpend(projectDir: string): Promise<SpendLedger> {
  const ledger = await loadLedger(projectDir);
  return { spentUsd: ledger.spentUsd, entries: ledger.entries };
}

export async function recordSpend(projectDir: string, entry: SpendEntry, totalUsd: number): Promise<number> {
  return withSpendLock(projectDir, async () => {
    const previous = await loadLedger(projectDir);
    if (entry.jobId !== undefined && alreadyCounted(previous, entry.slot, entry.jobId)) {
      return previous.spentUsd;
    }
    const entries = [...previous.entries, entry];
    const summed = entries.reduce((sum, item) => sum + item.usd, 0);
    const spentUsd = Math.max(previous.spentUsd + entry.usd, totalUsd, summed);
    await saveLedger(projectDir, { ...previous, spentUsd, entries });
    return spentUsd;
  });
}

async function runSlot(
  slot: AssetSlot,
  deps: RunBatchDeps,
  http: HttpDeps,
  spentUsd: number,
): Promise<number> {
  if (slot.kind === "video" && slot.jobId !== undefined && slot.status === "failed") {
    return resumeVideo(slot, deps, http, spentUsd);
  }
  if (slot.kind === "still" && slot.jobId !== undefined && slot.status === "failed") {
    return resumeStill(slot, deps, spentUsd);
  }
  if (slot.kind === "video") return runVideo(slot, deps, http, spentUsd);
  return runStill(slot, deps, http, spentUsd);
}

async function runStill(
  slot: AssetSlot,
  deps: RunBatchDeps,
  http: HttpDeps,
  spentUsd: number,
): Promise<number> {
  const holdId = `batch:${slot.id}`;
  const quoteUsd = quoteJob(slotToJob(slot)).usd;
  const reserved = await reservePaid(deps.projectDir, holdId, quoteUsd);
  if (!reserved.fresh) throw new Error(`Slot ${slot.id} already has an open Imagine hold.`);
  let started: { id: string } | { images: GeneratedImage[] };
  try {
    started = await startStill(slot, deps, http);
  } catch (error) {
    await markPaidUnknown(deps.projectDir, holdId);
    throw error;
  }
  if ("id" in started) {
    slot.jobId = started.id;
    await saveJob(deps.projectDir, {
      renderKey: `batch:${slot.id}`,
      provider: "api",
      remoteId: started.id,
      holdId,
      kind: "image",
      quoteUsd,
    });
  }
  const charged = await charge(slot, deps, spentUsd, "id" in started ? started.id : undefined, holdId, quoteUsd);
  const images = "images" in started ? started.images : await pollImage(started.id, pollDeps(deps));
  const file = await writeImages(deps, slot, images);
  await clearJob(deps.projectDir, `batch:${slot.id}`);
  slot.file = file;
  finish(slot, charged.usd);
  await updateAssetRows(deps.projectDir, [rowFromSlot(slot, deps.projectDir)]);
  return charged.spentUsd;
}

async function runVideo(
  slot: AssetSlot,
  deps: RunBatchDeps,
  http: HttpDeps,
  spentUsd: number,
): Promise<number> {
  const holdId = `batch:${slot.id}`;
  const quoteUsd = quoteJob(slotToJob(slot)).usd;
  const reserved = await reservePaid(deps.projectDir, holdId, quoteUsd);
  if (!reserved.fresh) throw new Error(`Slot ${slot.id} already has an open Imagine hold.`);
  let started: { id: string };
  try {
    started = await deps.client.startVideo(videoRequest(slot), http);
  } catch (error) {
    await markPaidUnknown(deps.projectDir, holdId);
    throw error;
  }
  slot.jobId = started.id;
  await saveJob(deps.projectDir, {
    renderKey: `batch:${slot.id}`,
    provider: "api",
    remoteId: started.id,
    holdId,
    kind: "video",
    quoteUsd,
  });
  const charged = await charge(slot, deps, spentUsd, started.id, holdId, quoteUsd);
  const polled = await deps.client.pollVideo(started.id, pollDeps(deps));
  const file = await writeDownload(deps, slot.id, polled.url, "video", 0);
  slot.file = file;
  finish(slot, charged.usd);
  await updateAssetRows(deps.projectDir, [rowFromSlot(slot, deps.projectDir)]);
  await clearJob(deps.projectDir, `batch:${slot.id}`);
  return charged.spentUsd;
}

async function resumeStill(slot: AssetSlot, deps: RunBatchDeps, spentUsd: number): Promise<number> {
  const jobId = slot.jobId;
  if (jobId === undefined) throw new ImagineHttpError(0, "Imagine image job id is not usable.");
  const saved = await readJob(deps.projectDir, `batch:${slot.id}`);
  const remoteId = saved?.remoteId ?? jobId;
  const images = await pollImage(remoteId, pollDeps(deps));
  const file = await writeImages(deps, slot, images);
  slot.file = file;
  const usd = slot.costUsd ?? quoteJob(slotToJob(slot)).usd;
  finish(slot, usd);
  await updateAssetRows(deps.projectDir, [rowFromSlot(slot, deps.projectDir)]);
  await clearJob(deps.projectDir, `batch:${slot.id}`);
  const ledger = await readSpend(deps.projectDir);
  return Math.max(spentUsd, ledger.spentUsd);
}

async function startStill(
  slot: AssetSlot,
  deps: RunBatchDeps,
  http: HttpDeps,
): Promise<{ id: string } | { images: GeneratedImage[] }> {
  if (deps.client.startImage !== undefined) return deps.client.startImage(imageRequest(slot), http);
  return { images: await deps.client.generateImage(imageRequest(slot), http) };
}

async function resumeVideo(
  slot: AssetSlot,
  deps: RunBatchDeps,
  http: HttpDeps,
  spentUsd: number,
): Promise<number> {
  const jobId = slot.jobId;
  if (jobId === undefined) throw new ImagineHttpError(0, "Imagine video job id is not usable.");
  const ledger = await readSpend(deps.projectDir);
  let next = spentUsd;
  let usd = slot.costUsd ?? quoteJob(slotToJob(slot)).usd;
  if (!alreadyCounted(ledger, slot.id, jobId)) {
    const holdId = `batch:${slot.id}`;
    const reserved = await reservePaid(deps.projectDir, holdId, usd);
    if (!reserved.fresh && reserved.hold.status !== "settled") {
      throw new Error(`Slot ${slot.id} already has an open Imagine hold.`);
    }
    if (reserved.fresh) {
      const charged = await charge(slot, deps, spentUsd, jobId, holdId, usd);
      next = charged.spentUsd;
      usd = charged.usd;
    }
  }
  const polled = await deps.client.pollVideo(jobId, pollDeps(deps));
  const file = await writeDownload(deps, slot.id, polled.url, "video", 0);
  slot.file = file;
  finish(slot, usd);
  await updateAssetRows(deps.projectDir, [rowFromSlot(slot, deps.projectDir)]);
  await clearJob(deps.projectDir, `batch:${slot.id}`);
  return next;
}

async function charge(
  slot: AssetSlot,
  deps: RunBatchDeps,
  spentUsd: number,
  jobId: string | undefined,
  holdId: string,
  usd: number,
): Promise<{ spentUsd: number; usd: number }> {
  slot.costUsd = usd;
  const entry: SpendEntry = {
    slot: slot.id,
    usd,
    at: deps.now !== undefined ? deps.now() : new Date().toISOString(),
  };
  if (jobId !== undefined) entry.jobId = jobId;
  const settled = await settlePaid(deps.projectDir, holdId, usd, entry);
  void spentUsd;
  return { spentUsd: settled.spentUsd, usd };
}

function finish(slot: AssetSlot, usd: number): void {
  slot.costUsd = usd;
  slot.source = "imagine";
  slot.approved = false;
  slot.status = "done";
  delete slot.error;
}

async function writeImages(deps: RunBatchDeps, slot: AssetSlot, images: readonly GeneratedImage[]): Promise<string> {
  if (images.length === 0) throw new ImagineHttpError(200, "Imagine image response had no images.");
  let first = "";
  const missing: number[] = [];
  for (let index = 0; index < images.length; index += 1) {
    const image = images[index];
    if (image === undefined) {
      missing.push(index);
      continue;
    }
    try {
      const saved = await writeOneImage(deps, slot.id, image, index);
      if (first.length === 0) first = saved;
    } catch {
      missing.push(index);
    }
  }
  if (first.length === 0) throw new ImagineHttpError(200, "Imagine image response had no images.");
  if (missing.length > 0) {
    throw new ImagineHttpError(200, `Imagine image download missed indexes ${missing.join(", ")}.`);
  }
  return first;
}

async function writeOneImage(
  deps: RunBatchDeps,
  slotId: string,
  image: GeneratedImage,
  index: number,
): Promise<string> {
  if (image.b64 !== undefined) {
    const bytes = decodeB64(image.b64);
    assertStillBytes(bytes);
    return writeBytes(deps.projectDir, slotId, bytes, "", "still", index);
  }
  if (image.url === undefined) throw new ImagineHttpError(200, "Imagine image response had no url or base64.");
  return writeDownload(deps, slotId, image.url, "still", index);
}

async function writeDownload(
  deps: RunBatchDeps,
  slotId: string,
  url: string,
  kind: "still" | "video",
  index: number,
): Promise<string> {
  const downloaded = await fetchBytes(url, httpDeps(deps));
  if (kind === "still") assertStillBytes(downloaded.bytes);
  return writeBytes(deps.projectDir, slotId, downloaded.bytes, downloaded.contentType, kind, index);
}

async function writeBytes(
  projectDir: string,
  slotId: string,
  bytes: Uint8Array,
  contentType: string,
  kind: "still" | "video",
  index: number,
): Promise<string> {
  const dir = generatedDir(projectDir);
  await mkdir(dir, { recursive: true });
  const ext = extensionFor(bytes, contentType, kind);
  const stem = index === 0 ? slotId : `${slotId}-${index + 1}`;
  const file = path.join(dir, `${stem}${ext}`);
  await writeFile(file, bytes);
  return file;
}

function imageRequest(slot: AssetSlot): ImageRequest {
  const req: ImageRequest = {
    model: slot.model,
    prompt: slot.prompt,
    aspect: slot.aspect,
    n: slot.n,
  };
  const token = slot.stillResolution ?? "default";
  if (token === "1k-low") {
    req.resolution = "1k";
    if (slot.model === "grok-imagine-image-2.0") req.quality = "low";
  } else if (token === "2k-medium") {
    req.resolution = "2k";
    if (slot.model === "grok-imagine-image-2.0") req.quality = "medium";
  }
  validateImageRequest(req);
  return req;
}

function videoRequest(slot: AssetSlot): VideoRequest {
  const resolution = slot.resolution ?? "480p";
  const req: VideoRequest = {
    model: slot.model,
    prompt: slot.prompt,
    seconds: slot.seconds ?? 1,
    resolution,
    aspect: slot.aspect,
  };
  if (slot.image !== undefined) req.image = slot.image;
  if (slot.generateAudio !== undefined) req.generateAudio = slot.generateAudio;
  validateVideoRequest(req);
  return req;
}

function slotToJob(slot: AssetSlot): ImagineJob {
  if (slot.kind === "still") {
    const job: StillJob = {
      kind: "still",
      model: stillModel(slot.model),
      resolution: slot.stillResolution ?? "default",
      prompt: slot.prompt,
      count: slot.n,
    };
    return job;
  }
  if (slot.seconds === undefined) throw new Error(`Slot ${slot.id} needs seconds.`);
  if (slot.resolution === undefined) throw new Error(`Slot ${slot.id} needs a video resolution.`);
  const job: VideoJob = {
    kind: "video",
    model: videoModel(slot.model),
    resolution: slot.resolution,
    seconds: slot.seconds,
    prompt: slot.prompt,
  };
  if (slot.image !== undefined) job.inputs = 1;
  return job;
}

function stillModel(model: string): StillJob["model"] {
  if (
    model === "grok-imagine-image" ||
    model === "grok-imagine-image-2.0" ||
    model === "grok-imagine-image-quality"
  ) {
    return model;
  }
  throw new Error(`Unknown Imagine model "${model}".`);
}

function videoModel(model: string): VideoJob["model"] {
  if (
    model === "grok-imagine-video-1.5" ||
    model === "grok-imagine-video-1.5-lite" ||
    model === "grok-imagine-video"
  ) {
    return model;
  }
  throw new Error(`Unknown Imagine model "${model}".`);
}

function isFinished(slot: AssetSlot): boolean {
  return slot.status === "done" && slot.file !== undefined && slot.file.length > 0;
}

function alreadyCounted(ledger: SpendLedger, slotId: string, jobId: string): boolean {
  return ledger.entries.some((entry) => entry.slot === slotId && entry.jobId === jobId);
}

function markFailed(slot: AssetSlot, error: unknown, key: string): void {
  slot.status = "failed";
  if (error instanceof VideoPollTimeout || error instanceof VideoJobError) {
    slot.jobId = error.jobId;
  }
  slot.error = redactJob(messageOf(error), key, slot.prompt);
}

function httpDeps(deps: RunBatchDeps): HttpDeps {
  const http: HttpDeps = { fetchImpl: deps.fetchImpl, key: deps.key };
  if (deps.sleep !== undefined) http.sleep = deps.sleep;
  return http;
}

function pollDeps(deps: RunBatchDeps): PollDeps {
  return {
    fetchImpl: deps.fetchImpl,
    key: deps.key,
    sleep: deps.sleep ?? defaultSleep,
  };
}

function assertRunDeps(deps: RunBatchDeps): void {
  if (!Number.isFinite(deps.spent) || deps.spent < 0) {
    throw new Error("Imagine spent must be a finite number of dollars, zero or more.");
  }
  if (typeof deps.projectDir !== "string" || deps.projectDir.trim().length === 0) {
    throw new Error("Imagine batch needs a project directory.");
  }
  if (typeof deps.fetchImpl !== "function") throw new Error("Imagine needs an injected fetch.");
  if (typeof deps.key !== "string" || deps.key.trim().length === 0) {
    throw new Error("Imagine needs an API key.");
  }
  const client = deps.client;
  if (
    client === undefined ||
    typeof client.generateImage !== "function" ||
    typeof client.startVideo !== "function" ||
    typeof client.pollVideo !== "function"
  ) {
    throw new Error("Imagine batch needs a client.");
  }
}

function extensionFor(bytes: Uint8Array, contentType: string, kind: "still" | "video"): string {
  const type = contentType.toLowerCase();
  if (type.includes("png")) return ".png";
  if (type.includes("webp")) return ".webp";
  if (type.includes("mp4") || type.includes("video")) return ".mp4";
  if (kind === "video") return ".mp4";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return ".png";
  }
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    return ".webp";
  }
  return ".jpg";
}

function assertStillBytes(bytes: Uint8Array): void {
  const png = bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
  if (!png && !jpeg && !webp) throw new ImagineHttpError(200, "Imagine image bytes are not a png, jpeg, or webp.");
}

function decodeB64(value: string): Uint8Array {
  const cleaned = value.replace(/\s/g, "");
  if (cleaned.length === 0 || cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    throw new ImagineHttpError(200, "Imagine image base64 could not be read.");
  }
  return new Uint8Array(Buffer.from(cleaned, "base64"));
}

function redactJob(message: string, key: string, prompt: string): string {
  let safe = message;
  if (key.length >= 8 && safe.includes(key)) safe = safe.split(key).join("[redacted]");
  if (prompt.length >= 8 && safe.includes(prompt)) safe = safe.split(prompt).join("[prompt]");
  const trimmed = safe.trim();
  return trimmed.length > 0 ? trimmed : "Imagine request failed.";
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return "Imagine request failed.";
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
