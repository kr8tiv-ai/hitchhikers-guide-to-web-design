/**
 * Paid Imagine draws for scene and transition blueprints.
 * Quotes come first. Generation runs only after an explicit yes.
 * Fetch and the key are injected. Tests stay offline.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  BlueprintError,
  SCENE_OPTIONS_DEFAULT,
  TRANSITION_OPTIONS,
  TRANSITION_SECONDS,
  addSceneCandidateBytes,
  assertReadyForSceneGeneration,
  assertReadyForTransitionGeneration,
  defaultSeamPrompt,
  designSectionBody,
  listOwnerReferences,
  readBlueprints,
  recordSceneCandidates,
  recordSeamCandidates,
  sceneCandidateRel,
  sceneSourcesFor,
  sectionsForSceneDraw,
  setSceneOptions,
  setTransitionResolution,
  syncBlueprintLineup,
  transitionCandidateRel,
  type BlueprintCandidate,
  type TransitionResolution,
} from "@hitchhiker/engine";
import {
  ImagineHttpError,
  editImage,
  fetchBytes,
  projectImageDataUri,
  pollImage,
  pollVideo,
  startEdit,
  startImage,
  startVideo,
  type GeneratedImage,
} from "./imagine-http.ts";
import { clearJob, readJob, saveJob } from "./imagine-jobs.ts";
import { MissingApiKeyError, readApiKey } from "./keychain.ts";
import { quote, quoteEdit, stillImageUsd, videoPerSecondUsd } from "./prices.ts";
import { markPaidUnknown, reservePaid, settlePaid } from "./spend-reserve.ts";

export const SCENE_MODEL = "grok-imagine-image";
export const TRANSITION_MODEL = "grok-imagine-video-1.5";

const NO_TEXT =
  "No readable text. Use neutral bars where headings and copy will sit. Real text is added in code.";

export interface BlueprintQuote {
  usd: number;
  lines: string[];
  confirm: string;
}

export interface BlueprintGenerateDeps {
  key?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  env?: Record<string, string | undefined>;
  confirmed?: boolean;
  sceneOptions?: number;
  resolution?: TransitionResolution;
  sectionId?: string;
  from?: string;
  to?: string;
}

export interface SceneDrawResult {
  sectionId: string;
  files: string[];
}

export interface TransitionDrawResult {
  from: string;
  to: string;
  files: string[];
}

export function quoteSceneBatch(projectDir: string, options: { sceneOptions?: number; sectionId?: string } = {}): BlueprintQuote {
  assertReadyForSceneGeneration(projectDir);
  const doc = syncBlueprintLineup(projectDir);
  const count = options.sceneOptions ?? doc.sceneOptions ?? SCENE_OPTIONS_DEFAULT;
  if (count !== 4 && count !== 5) throw new BlueprintError("Scene options must be 4 or 5.");
  const sections = sectionsForSceneDraw(projectDir, options.sectionId);
  if (sections.length === 0) throw new BlueprintError("That section is not in the lineup.");
  const lines: string[] = [];
  let usd = 0;
  for (const section of sections) {
    const sources = sceneSourcesFor(projectDir, section.id);
    if (sources.length === 0) {
      const unit = stillImageUsd(SCENE_MODEL, "default");
      const part = unit * count;
      usd += part;
      lines.push(`${section.id}: ${count} stills at $${unit.toFixed(2)} = $${part.toFixed(2)}`);
    } else {
      const quoted = quoteEdit({
        kind: "edit",
        model: SCENE_MODEL,
        resolution: "default",
        prompt: "scene",
        count,
        sources: sources.length,
      });
      usd += quoted.usd;
      lines.push(`${section.id}: ${quoted.line} = $${quoted.usd.toFixed(2)}`);
    }
  }
  return {
    usd,
    lines,
    confirm: `This scene batch costs about $${usd.toFixed(2)}. Pass --yes to spend.`,
  };
}

export function quoteTransitionBatch(
  projectDir: string,
  options: { resolution?: TransitionResolution; from?: string; to?: string } = {},
): BlueprintQuote {
  assertReadyForTransitionGeneration(projectDir);
  const doc = readBlueprints(projectDir);
  const resolution = options.resolution ?? doc.transitionResolution;
  if (resolution !== "480p" && resolution !== "720p") {
    throw new BlueprintError("Transition resolution must be 480p or 720p.");
  }
  const seams =
    options.from !== undefined && options.to !== undefined
      ? doc.seams.filter((seam) => seam.from === options.from && seam.to === options.to)
      : doc.seams;
  if (seams.length === 0) throw new BlueprintError("That seam is not in the lineup.");
  const unit = videoPerSecondUsd(TRANSITION_MODEL, resolution);
  const lines: string[] = [];
  let usd = 0;
  for (const seam of seams) {
    const quoted = quote({
      kind: "video",
      model: TRANSITION_MODEL,
      resolution,
      seconds: TRANSITION_SECONDS,
      prompt: "seam",
      inputs: 2,
    });
    const part = quoted.usd * TRANSITION_OPTIONS;
    usd += part;
    lines.push(
      `${seam.from} to ${seam.to}: ${TRANSITION_OPTIONS} clips, ${TRANSITION_SECONDS}s at ${resolution}, $${unit.toFixed(2)}/s = $${part.toFixed(2)}`,
    );
  }
  return {
    usd,
    lines,
    confirm: `This transition batch costs about $${usd.toFixed(2)}. Pass --yes to spend.`,
  };
}

export function quoteSceneTweak(projectDir: string, sectionId: string, candidateFile: string): BlueprintQuote {
  assertReadyForSceneGeneration(projectDir);
  const sources = tweakSources(projectDir, sectionId, candidateFile);
  const quoted = quoteEdit({
    kind: "edit",
    model: SCENE_MODEL,
    resolution: "default",
    prompt: "tweak",
    count: 1,
    sources: sources.length,
  });
  return {
    usd: quoted.usd,
    lines: [`tweak ${sectionId}: ${quoted.line} = $${quoted.usd.toFixed(2)}`],
    confirm: `This tweak costs about $${quoted.usd.toFixed(2)}. Pass --yes to spend.`,
  };
}

export async function generateSceneBatch(projectDir: string, deps: BlueprintGenerateDeps = {}): Promise<SceneDrawResult[]> {
  const quote = quoteSceneBatch(projectDir, {
    ...(deps.sceneOptions === undefined ? {} : { sceneOptions: deps.sceneOptions }),
    ...(deps.sectionId === undefined ? {} : { sectionId: deps.sectionId }),
  });
  requireConfirm(deps.confirmed, quote);
  if (deps.sceneOptions !== undefined) setSceneOptions(projectDir, deps.sceneOptions);
  const http = await httpDeps(deps);
  const doc = readBlueprints(projectDir);
  const sections = sectionsForSceneDraw(projectDir, deps.sectionId);
  const drawn: SceneDrawResult[] = [];
  for (const section of sections) {
    const files = await drawSection(projectDir, section.id, doc.sceneOptions, http);
    drawn.push({ sectionId: section.id, files });
  }
  return drawn;
}

export async function tweakSceneOption(
  projectDir: string,
  sectionId: string,
  candidateFile: string,
  feedback: string,
  deps: BlueprintGenerateDeps = {},
): Promise<string> {
  const words = feedback.trim();
  if (words === "") throw new BlueprintError("Say what should change.");
  const quote = quoteSceneTweak(projectDir, sectionId, candidateFile);
  requireConfirm(deps.confirmed, quote);
  const http = await httpDeps(deps);
  const sourceFiles = tweakSources(projectDir, sectionId, candidateFile);
  const sources: string[] = [];
  for (const file of sourceFiles) {
    sources.push(await projectImageDataUri(projectDir, file));
  }
  const prompt = `${scenePrompt(projectDir, sectionId, sourceFiles)}\nChange request: ${words}`;
  const images = await paidCall(projectDir, `blueprint:tweak:${sectionId}:${Date.now().toString(36)}`, quote.usd, () =>
    editImage({ model: SCENE_MODEL, prompt, sources, n: 1, aspect: "16:9" }, http),
  );
  const first = images[0];
  if (first === undefined) throw new BlueprintError("Imagine returned no tweak.");
  const bytes = await imageBytes(first, http);
  const saved = addSceneCandidateBytes(projectDir, sectionId, bytes, ".png", prompt);
  return saved.file;
}

export async function generateTransitionBatch(
  projectDir: string,
  deps: BlueprintGenerateDeps = {},
): Promise<TransitionDrawResult[]> {
  const quote = quoteTransitionBatch(projectDir, {
    ...(deps.resolution === undefined ? {} : { resolution: deps.resolution }),
    ...(deps.from === undefined ? {} : { from: deps.from }),
    ...(deps.to === undefined ? {} : { to: deps.to }),
  });
  requireConfirm(deps.confirmed, quote);
  if (deps.resolution !== undefined) setTransitionResolution(projectDir, deps.resolution);
  const http = await httpDeps(deps);
  const doc = readBlueprints(projectDir);
  const seams =
    deps.from !== undefined && deps.to !== undefined
      ? doc.seams.filter((seam) => seam.from === deps.from && seam.to === deps.to)
      : doc.seams;
  const drawn: TransitionDrawResult[] = [];
  for (const seam of seams) {
    const files = await drawSeam(projectDir, seam.from, seam.to, doc.transitionResolution, http);
    drawn.push({ from: seam.from, to: seam.to, files });
  }
  return drawn;
}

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
  ];
  if (refs.length > 0) {
    lines.push("Use the attached pictures as references. The first attached picture is the locked hero when it is present.");
    lines.push(...describeAttachedPictures(projectDir, refs));
  }
  return lines.filter((line) => line !== "").join("\n");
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

async function drawSection(
  projectDir: string,
  sectionId: string,
  count: number,
  http: { fetchImpl: typeof fetch; key: string; sleep?: (ms: number) => Promise<void> },
): Promise<string[]> {
  const prompt = scenePrompt(projectDir, sectionId);
  const sources = sceneSourcesFor(projectDir, sectionId);
  const quoteUsd =
    sources.length === 0
      ? stillImageUsd(SCENE_MODEL, "default") * count
      : quoteEdit({
          kind: "edit",
          model: SCENE_MODEL,
          resolution: "default",
          prompt: "scene",
          count,
          sources: sources.length,
        }).usd;
  const holdId = `blueprint:scene:${sectionId}:${Date.now().toString(36)}`;
  const renderKey = `blueprint:scene:${sectionId}`;
  const saved = await readJob(projectDir, renderKey);
  let images: GeneratedImage[];
  if (saved !== undefined && saved.kind === "image") {
    images = await pollImage(saved.remoteId, {
      fetchImpl: http.fetchImpl,
      key: http.key,
      sleep: http.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    });
  } else if (sources.length === 0) {
    images = await paidCall(projectDir, holdId, quoteUsd, () =>
      drawDeferredImage(projectDir, renderKey, holdId, quoteUsd, http, () =>
        startImage({ model: SCENE_MODEL, prompt, aspect: "16:9", n: count }, http),
      ),
    );
  } else {
    const uris: string[] = [];
    for (const file of sources) uris.push(await projectImageDataUri(projectDir, file));
    images = await paidCall(projectDir, holdId, quoteUsd, () =>
      drawDeferredImage(projectDir, renderKey, holdId, quoteUsd, http, () =>
        startEdit({ model: SCENE_MODEL, prompt, sources: uris, n: count, aspect: "16:9" }, http),
      ),
    );
  }
  const candidates: BlueprintCandidate[] = [];
  for (let index = 0; index < images.length; index += 1) {
    const image = images[index];
    if (image === undefined) continue;
    const rel = sceneCandidateRel(sectionId, index + 1);
    const abs = path.join(projectDir, ...rel.split("/"));
    mkdirSync(path.dirname(abs), { recursive: true });
    try {
      writeFileSync(abs, await imageBytes(image, http));
    } catch (error) {
      if (candidates.length === 0) throw error;
      throw new BlueprintError(`Imagine scene download missed ${sectionId} option ${index + 1}.`);
    }
    candidates.push({ file: rel, sha256: sha256Hex(abs), prompt });
  }
  if (candidates.length === 0) throw new BlueprintError("Imagine returned no scene options.");
  await clearJob(projectDir, renderKey);
  recordSceneCandidates(projectDir, sectionId, candidates);
  return candidates.map((item) => item.file);
}

async function drawSeam(
  projectDir: string,
  from: string,
  to: string,
  resolution: TransitionResolution,
  http: { fetchImpl: typeof fetch; key: string; sleep: (ms: number) => Promise<void> },
): Promise<string[]> {
  const doc = readBlueprints(projectDir);
  const left = doc.sections.find((section) => section.id === from);
  const right = doc.sections.find((section) => section.id === to);
  if (left?.approved === undefined || right?.approved === undefined) {
    throw new BlueprintError("Both scenes on this seam must be approved.");
  }
  const seam = doc.seams.find((item) => item.from === from && item.to === to);
  const prompt = seam?.prompt.trim() || defaultSeamPrompt(left, right);
  const image = await projectImageDataUri(projectDir, left.approved.file);
  const lastFrame = await projectImageDataUri(projectDir, right.approved.file);
  const candidates: BlueprintCandidate[] = [];
  const clipUsd = quote({
    kind: "video",
    model: TRANSITION_MODEL,
    resolution,
    seconds: TRANSITION_SECONDS,
    prompt: "seam",
    inputs: 2,
  }).usd;
  for (let index = 1; index <= TRANSITION_OPTIONS; index += 1) {
    const renderKey = `blueprint:seam:${from}:${to}:${index}`;
    const saved = await readJob(projectDir, renderKey);
    let remoteId = saved?.remoteId;
    if (remoteId === undefined) {
      const holdId = `blueprint:seam:${from}:${to}:${index}:${Date.now().toString(36)}`;
      const started = await paidCall(projectDir, holdId, clipUsd, () =>
        startVideo(
          {
            model: TRANSITION_MODEL,
            prompt,
            image,
            lastFrame,
            seconds: TRANSITION_SECONDS,
            resolution,
            aspect: "16:9",
            generateAudio: false,
          },
          http,
        ),
      );
      remoteId = started.id;
      await saveJob(projectDir, {
        renderKey,
        provider: "api",
        remoteId,
        holdId,
        kind: "video",
        quoteUsd: clipUsd,
      });
    }
    const done = await pollVideo(remoteId, http);
    const downloaded = await fetchBytes(done.url, http);
    const rel = transitionCandidateRel(from, to, index);
    const abs = path.join(projectDir, ...rel.split("/"));
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, downloaded.bytes);
    candidates.push({ file: rel, sha256: sha256Hex(abs), prompt });
    recordSeamCandidates(projectDir, from, to, candidates, prompt);
    await clearJob(projectDir, renderKey);
  }
  return candidates.map((item) => item.file);
}

function tweakSources(projectDir: string, sectionId: string, candidateFile: string): string[] {
  const doc = readBlueprints(projectDir);
  const section = doc.sections.find((item) => item.id === sectionId);
  if (section === undefined) throw new BlueprintError("That section is not in the lineup.");
  if (!section.candidates.some((item) => item.file === candidateFile)) {
    throw new BlueprintError("Pick one of the scene options for this section.");
  }
  const sources = [candidateFile];
  for (const file of sceneSourcesFor(projectDir, sectionId)) {
    if (sources.length >= 5) break;
    if (!sources.includes(file)) sources.push(file);
  }
  return sources;
}

async function httpDeps(deps: BlueprintGenerateDeps): Promise<{
  fetchImpl: typeof fetch;
  key: string;
  sleep: (ms: number) => Promise<void>;
}> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  let key = deps.key?.trim() ?? "";
  if (key === "") {
    try {
      key = await readApiKey({
        ...(deps.env === undefined ? {} : { env: deps.env }),
      });
    } catch (error) {
      if (error instanceof MissingApiKeyError) throw error;
      throw new MissingApiKeyError();
    }
  }
  const sleep = deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  return { fetchImpl, key, sleep };
}

async function imageBytes(
  image: GeneratedImage,
  http: { fetchImpl: typeof fetch; key: string },
): Promise<Uint8Array> {
  let bytes: Uint8Array;
  if (image.b64 !== undefined && image.b64 !== "") bytes = Uint8Array.from(Buffer.from(image.b64, "base64"));
  else if (image.url === undefined || image.url === "") {
    throw new ImagineHttpError(200, "Imagine image response had no url or base64.");
  } else {
    const downloaded = await fetchBytes(image.url, http);
    bytes = downloaded.bytes;
  }
  const png = bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
  if (!png && !jpeg && !webp) throw new ImagineHttpError(200, "Imagine image bytes are not a png, jpeg, or webp.");
  return bytes;
}

async function drawDeferredImage(
  projectDir: string,
  renderKey: string,
  holdId: string,
  quoteUsd: number,
  http: { fetchImpl: typeof fetch; key: string; sleep?: (ms: number) => Promise<void> },
  start: () => Promise<{ id: string } | { images: GeneratedImage[] }>,
): Promise<GeneratedImage[]> {
  const started = await start();
  if ("images" in started) return started.images;
  await saveJob(projectDir, {
    renderKey,
    provider: "api",
    remoteId: started.id,
    holdId,
    kind: "image",
    quoteUsd,
  });
  const images = await pollImage(started.id, {
    fetchImpl: http.fetchImpl,
    key: http.key,
    sleep: http.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
  });
  return images;
}

async function paidCall<T>(projectDir: string, holdId: string, quoteUsd: number, run: () => Promise<T>): Promise<T> {
  const reserved = await reservePaid(projectDir, holdId, quoteUsd);
  if (!reserved.fresh) throw new BlueprintError("That blueprint submission is already held.");
  try {
    const result = await run();
    await settlePaid(projectDir, holdId, quoteUsd, {
      slot: holdId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "blueprint",
      usd: quoteUsd,
      at: new Date().toISOString(),
    });
    return result;
  } catch (error) {
    await markPaidUnknown(projectDir, holdId);
    throw error;
  }
}

function requireConfirm(confirmed: boolean | undefined, quote: BlueprintQuote): void {
  if (confirmed === true) return;
  throw new BlueprintError(`${quote.lines.join(" ")} ${quote.confirm}`);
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

/** Sync digest. The engine index exports a different async sha256File for installs. */
function sha256Hex(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}
