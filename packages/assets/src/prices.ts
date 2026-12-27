/**
 * Imagine prices from the xAI card dated 2026-12-27.
 * https://docs.x.ai/developers/pricing
 *
 * This is a snapshot, not a live feed. Nothing here calls the network.
 * Estimates must be recomputed if the card changes. SuperGrok is not a
 * billing source for these amounts.
 *
 * Rates are integer millionths of a dollar so $0.002 can be stored exactly.
 * Video is not a flat $0.08 per second.
 *
 * grok-imagine-image is $0.02 at 1K and at 2K, so every resolution token
 * for that model is 2 cents. grok-imagine-image-2.0 is $0.04 at 1K low
 * and $0.08 at 2K medium. Its default is not listed, so it throws.
 * grok-imagine-image-quality is published as "from $0.05". That floor is
 * the quote for every resolution token. grok-imagine-video has no 1080p
 * price, so that pair throws.
 *
 * Section stills do not use this card. They have no quote, no cap, and no confirm.
 *
 * An edit bills each output at the still rate and each input at that model's
 * media-input rate. grok-imagine-image inputs are $0.002. grok-imagine-image-2.0
 * inputs are $0.01. A video bills each starting image, last frame, and reference
 * image at the model's media-input rate.
 */

export const PRICE_CARD_DATE = "2026-12-27";

const FIT_EPSILON = 1e-9;

export interface StillJob {
  kind: "still";
  model: "grok-imagine-image" | "grok-imagine-image-2.0" | "grok-imagine-image-quality";
  resolution: "1k-low" | "2k-medium" | "default";
  prompt: string;
  count: number;
}

export interface VideoJob {
  kind: "video";
  model: "grok-imagine-video-1.5" | "grok-imagine-video-1.5-lite" | "grok-imagine-video";
  resolution: "480p" | "720p" | "1080p";
  seconds: number;
  prompt: string;
  /** Starting image, last frame, and each reference image. */
  inputs?: number;
}

export interface EditJob {
  kind: "edit";
  model: StillJob["model"];
  resolution: StillJob["resolution"];
  prompt: string;
  /** Output images, billed at the still rate. */
  count: number;
  /** Input images. Each is billed at the model's media-input rate. */
  sources: number;
}

export type ImagineJob = StillJob | VideoJob;

export interface JobQuote {
  usd: number;
  line: string;
}

export interface BatchQuote {
  usd: number;
  lines: string[];
}

const STILL_MODELS: readonly string[] = [
  "grok-imagine-image",
  "grok-imagine-image-2.0",
  "grok-imagine-image-quality",
];

const STILL_RESOLUTIONS: readonly string[] = ["1k-low", "2k-medium", "default"];

const VIDEO_MODELS: readonly string[] = [
  "grok-imagine-video-1.5",
  "grok-imagine-video-1.5-lite",
  "grok-imagine-video",
];

const VIDEO_RESOLUTIONS: readonly string[] = ["480p", "720p", "1080p"];

/** Millionths of a dollar per still. Key is `${model}|${resolution}`. */
const STILL_MICROS: Readonly<Record<string, number>> = {
  "grok-imagine-image|default": 20_000,
  "grok-imagine-image|1k-low": 20_000,
  "grok-imagine-image|2k-medium": 20_000,
  "grok-imagine-image-2.0|1k-low": 40_000,
  "grok-imagine-image-2.0|2k-medium": 80_000,
  "grok-imagine-image-quality|default": 50_000,
  "grok-imagine-image-quality|1k-low": 50_000,
  "grok-imagine-image-quality|2k-medium": 50_000,
};

/** Millionths of a dollar per media input. */
const INPUT_MICROS: Readonly<Record<string, number>> = {
  "grok-imagine-image": 2_000,
  "grok-imagine-image-2.0": 10_000,
  "grok-imagine-video-1.5": 10_000,
  "grok-imagine-video-1.5-lite": 10_000,
};

/** Millionths of a dollar per second. Key is `${model}|${resolution}`. */
const VIDEO_MICROS_PER_SECOND: Readonly<Record<string, number>> = {
  "grok-imagine-video-1.5|480p": 80_000,
  "grok-imagine-video-1.5|720p": 140_000,
  "grok-imagine-video-1.5|1080p": 250_000,
  "grok-imagine-video-1.5-lite|480p": 20_000,
  "grok-imagine-video-1.5-lite|720p": 30_000,
  "grok-imagine-video-1.5-lite|1080p": 140_000,
  "grok-imagine-video|480p": 50_000,
  "grok-imagine-video|720p": 70_000,
};

interface Priced {
  micros: number;
  line: string;
}

export class CapExceeded extends Error {
  readonly usd: number;
  readonly remainingUsd: number;

  constructor(usd: number, remainingUsd: number, lines: readonly string[]) {
    const detail = lines.length > 0 ? ` ${lines.join("; ")}` : "";
    super(
      `Cap exceeded: estimate ${usd.toFixed(2)} is above remaining ${remainingUsd.toFixed(2)}.${detail}`,
    );
    this.name = "CapExceeded";
    this.usd = usd;
    this.remainingUsd = remainingUsd;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function stillImageUsd(
  model: StillJob["model"],
  resolution: StillJob["resolution"] = "default",
): number {
  return microsToUsd(stillUnitMicros(model, resolution));
}

export function videoPerSecondUsd(
  model: VideoJob["model"],
  resolution: VideoJob["resolution"],
): number {
  return microsToUsd(videoUnitMicros(model, resolution));
}

/** One job. The line names model and resolution, never the prompt. */
export function quoteJob(job: ImagineJob): JobQuote {
  const priced = priceJob(job);
  return { usd: microsToUsd(priced.micros), line: priced.line };
}

/** Output price plus the model's media-input price for each source. */
export function quoteEdit(job: EditJob): JobQuote {
  if (job === null || typeof job !== "object" || job.kind !== "edit") {
    throw new Error("Imagine edit quote needs an edit job.");
  }
  const priced = priceEdit(job);
  return { usd: microsToUsd(priced.micros), line: priced.line };
}

export function quote(job: ImagineJob): BatchQuote;
export function quote(jobs: readonly ImagineJob[]): BatchQuote;
export function quote(jobOrJobs: ImagineJob | readonly ImagineJob[]): BatchQuote {
  const jobs = Array.isArray(jobOrJobs) ? jobOrJobs : [jobOrJobs];
  if (jobs.length === 0) {
    throw new Error("An Imagine quote needs at least one job.");
  }
  const lines: string[] = [];
  let micros = 0;
  for (const job of jobs) {
    const priced = priceJob(job);
    micros = addMicros(micros, priced.micros);
    lines.push(priced.line);
  }
  return { usd: microsToUsd(micros), lines };
}

export function assertFits(totalUsd: number, remainingUsd: number): void;
export function assertFits(quoted: BatchQuote, remainingUsd: number): void;
export function assertFits(quoted: JobQuote, remainingUsd: number): void;
export function assertFits(
  totalOrQuote: number | BatchQuote | JobQuote,
  remainingUsd: number,
): void {
  const usd = typeof totalOrQuote === "number" ? totalOrQuote : totalOrQuote.usd;
  const lines = linesFrom(totalOrQuote);
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) {
    throw new Error("Imagine estimate must be a finite dollar amount.");
  }
  if (typeof remainingUsd !== "number" || !Number.isFinite(remainingUsd) || remainingUsd < 0) {
    throw new Error("remainingUsd must be a finite number of dollars, zero or more.");
  }
  if (usd > remainingUsd + FIT_EPSILON) {
    throw new CapExceeded(usd, remainingUsd, lines);
  }
}

export function estimateMustFit(quoted: BatchQuote | JobQuote, remainingUsd: number): void {
  if ("lines" in quoted) {
    assertFits(quoted, remainingUsd);
    return;
  }
  assertFits(quoted, remainingUsd);
}

function linesFrom(totalOrQuote: number | BatchQuote | JobQuote): string[] {
  if (typeof totalOrQuote === "number") return [];
  if ("lines" in totalOrQuote && Array.isArray(totalOrQuote.lines)) {
    return [...totalOrQuote.lines];
  }
  if ("line" in totalOrQuote && typeof totalOrQuote.line === "string") {
    return [totalOrQuote.line];
  }
  return [];
}

function priceJob(job: ImagineJob): Priced {
  if (job === null || typeof job !== "object") {
    throw new Error("Imagine job must be an object.");
  }
  if (job.kind === "still") return priceStill(job);
  if (job.kind === "video") return priceVideo(job);
  throw new Error("Imagine job kind must be still or video.");
}

function priceStill(job: StillJob): Priced {
  const model = readToken(job.model, "model");
  const resolution = readToken(job.resolution, "resolution");
  const count = positiveWhole(job.count, "count");
  readPrompt(job.prompt);
  const microsEach = stillUnitMicros(model, resolution);
  const micros = multiply(microsEach, count);
  const floor = model === "grok-imagine-image-quality" ? ", floor" : "";
  return {
    micros,
    line: `${model} at ${resolution}, count ${count}${floor}, card ${PRICE_CARD_DATE}`,
  };
}

function priceEdit(job: EditJob): Priced {
  const model = readToken(job.model, "model");
  const resolution = readToken(job.resolution, "resolution");
  const count = positiveWhole(job.count, "count");
  const sources = positiveWhole(job.sources, "sources");
  readPrompt(job.prompt);
  const output = multiply(stillUnitMicros(model, resolution), count);
  const input = multiply(inputUnitMicros(model), sources);
  const micros = addMicros(output, input);
  const floor = model === "grok-imagine-image-quality" ? ", floor" : "";
  return {
    micros,
    line: `${model} at ${resolution}, count ${count}, inputs ${sources}${floor}, card ${PRICE_CARD_DATE}`,
  };
}

function priceVideo(job: VideoJob): Priced {
  const model = readToken(job.model, "model");
  const resolution = readToken(job.resolution, "resolution");
  const seconds = positiveWhole(job.seconds, "seconds");
  readPrompt(job.prompt);
  const microsEach = videoUnitMicros(model, resolution);
  let micros = multiply(microsEach, seconds);
  const inputs = job.inputs === undefined ? 0 : nonNegativeWhole(job.inputs, "inputs");
  if (inputs > 0) micros = addMicros(micros, multiply(inputUnitMicros(model), inputs));
  const inputNote = inputs > 0 ? `, inputs ${inputs}` : "";
  return {
    micros,
    line: `${model} at ${resolution}, ${seconds} seconds${inputNote}, card ${PRICE_CARD_DATE}`,
  };
}

function stillUnitMicros(model: string, resolution: string): number {
  if (!STILL_MODELS.includes(model)) {
    throw new Error(`Unknown Imagine model "${model}".`);
  }
  if (!STILL_RESOLUTIONS.includes(resolution)) {
    throw new Error(`Unknown Imagine resolution "${resolution}".`);
  }
  const micros = STILL_MICROS[`${model}|${resolution}`];
  if (micros === undefined) {
    throw new Error(
      `No listed price for ${model} at ${resolution} on the ${PRICE_CARD_DATE} card.`,
    );
  }
  return micros;
}

function videoUnitMicros(model: string, resolution: string): number {
  if (!VIDEO_MODELS.includes(model)) {
    throw new Error(`Unknown Imagine model "${model}".`);
  }
  if (!VIDEO_RESOLUTIONS.includes(resolution)) {
    throw new Error(`Unknown Imagine resolution "${resolution}".`);
  }
  const micros = VIDEO_MICROS_PER_SECOND[`${model}|${resolution}`];
  if (micros === undefined) {
    throw new Error(
      `No listed price for ${model} at ${resolution} on the ${PRICE_CARD_DATE} card.`,
    );
  }
  return micros;
}

function inputUnitMicros(model: string): number {
  const micros = INPUT_MICROS[model];
  if (micros === undefined) {
    throw new Error(`No listed input price for ${model} on the ${PRICE_CARD_DATE} card.`);
  }
  return micros;
}

function readToken(value: unknown, noun: "model" | "resolution"): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Imagine ${noun} must be text.`);
  }
  return value;
}

function readPrompt(value: unknown): void {
  if (typeof value !== "string") {
    throw new Error("Imagine prompt must be text.");
  }
}

function positiveWhole(value: unknown, noun: "seconds" | "count" | "sources"): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || !Number.isSafeInteger(value)) {
    throw new Error(`Imagine ${noun} must be a positive whole number.`);
  }
  return value;
}

function nonNegativeWhole(value: unknown, noun: "inputs"): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || !Number.isSafeInteger(value)) {
    throw new Error(`Imagine ${noun} must be a whole number, zero or more.`);
  }
  return value;
}

function multiply(unitMicros: number, quantity: number): number {
  const micros = unitMicros * quantity;
  if (!Number.isSafeInteger(micros)) {
    throw new Error("Imagine quote is too large to price.");
  }
  return micros;
}

function addMicros(left: number, right: number): number {
  const micros = left + right;
  if (!Number.isSafeInteger(micros)) {
    throw new Error("Imagine quote is too large to price.");
  }
  return micros;
}

export function microsToUsd(micros: number): number {
  return micros / 1_000_000;
}

/** Whole millionths. $0.13 stays 130000, so a $0.12 cap can refuse it. */
export function usdToMicros(usd: number): number {
  if (!Number.isFinite(usd) || usd < 0) {
    throw new Error("Imagine amount must be a finite number of dollars, zero or more.");
  }
  const micros = Math.round(usd * 1_000_000);
  if (!Number.isSafeInteger(micros)) throw new Error("Imagine amount is too large to store.");
  return micros;
}
