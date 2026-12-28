/**
 * Imagine draws for scene and transition blueprints.
 * Quotes come first. Generation runs only after an explicit yes.
 * The signed-in Grok CLI is the default. Paid REST stays opt-in.
 * Each asset has its own durable record so a restart resumes unfinished work.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  BlueprintError,
  SCENE_OPTIONS_DEFAULT,
  TRANSITION_SECONDS,
  addSceneCandidateBytes,
  ambientAssetRel,
  ambientInputHash,
  assertReadyForSceneGeneration,
  assertReadyForTransitionGeneration,
  attachAmbientVideo,
  attachSceneGlb,
  defaultSeamPrompt,
  designSectionBody,
  clearOtherSceneOptionFormats,
  ensureBlueprintLayers,
  findSceneCandidateRel,
  isBlueprintMode,
  isSafeSectionId,
  listOwnerReferences,
  motionCacheHit,
  motionGrammarPromptLines,
  paidApiOptedIn,
  photoDirectionPromptLines,
  readBlueprints,
  readBlueprintLayers,
  recordSceneCandidates,
  recordSeamCandidates,
  rememberMotionCache,
  rememberSceneCache,
  rememberSeamCache,
  sceneApprovalHolds,
  sceneCacheHit,
  sceneCacheRel,
  sceneCandidateRel,
  sceneDrawCount,
  sceneGlbRel,
  sceneInputHash,
  sceneSourcesFor,
  seamApprovalHolds,
  seamCacheHit,
  sectionsForSceneDraw,
  setBlueprintMode,
  setSceneOptions,
  setTransitionResolution,
  sniffImageExtension,
  syncBlueprintLineup,
  transitionCandidateRel,
  transitionDrawCount,
  transitionInputHash,
  transitionMotionKey,
  transitionMotionPromptBlock,
  visualIdentityPromptBlock,
  type BlueprintCandidate,
  type BlueprintMode,
  type TransitionResolution,
} from "@hitchhiker/engine";
import { importDiyFiles } from "./diy-import.ts";
import { inspectGlb, optimizeGlb } from "./three-d/optimize.ts";
import {
  ImagineHttpError,
  fetchBytes,
  type GeneratedImage,
} from "./imagine-http.ts";
import {
  GenerationLockError,
  readGeneration,
  recoverInterruptedJobs,
  saveGeneration,
  withDrawLock,
  type GenerationRecord,
  type GenerationStatus,
} from "./generation-state.ts";
import {
  ImagineProviderError,
  reportImagineCapabilities,
  resolveImagineProvider,
  type ImagineProvider,
  type ImagineProviderDeps,
} from "./imagine-provider.ts";
import { quote, quoteEdit, stillImageUsd, videoPerSecondUsd } from "./prices.ts";
import { guardPaidSubmission } from "./paid-guard.ts";
import { markPaidUnknown, settlePaid } from "./spend-reserve.ts";

export const SCENE_MODEL = "grok-imagine-image";
export const TRANSITION_MODEL = "grok-imagine-video-1.5";
export const AMBIENT_SECONDS = 6;
export const AMBIENT_RESOLUTION = "480p" as const;

const NO_TEXT =
  "No readable text. Use neutral bars where headings and copy will sit. Real text is added in code.";

export interface BlueprintQuote {
  usd: number;
  lines: string[];
  confirm: string;
}

export interface BlueprintGenerateDeps extends ImagineProviderDeps {
  confirmed?: boolean;
  /** Explicit paid API choice for this operation. Separate from a subscription yes. */
  paidConfirmed?: boolean;
  sceneOptions?: number;
  resolution?: TransitionResolution;
  sectionId?: string;
  from?: string;
  to?: string;
  explore?: boolean;
  mode?: BlueprintMode;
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

export { reportImagineCapabilities };
export type { Capabilities, ImagineProvider } from "./imagine-provider.ts";

export function quoteSceneBatch(
  projectDir: string,
  options: { sceneOptions?: number; sectionId?: string; explore?: boolean } = {},
): BlueprintQuote {
  assertReadyForSceneGeneration(projectDir);
  const doc = syncBlueprintLineup(projectDir);
  if (options.sceneOptions !== undefined && options.sceneOptions !== 4 && options.sceneOptions !== 5) {
    throw new BlueprintError("Scene options must be 4 or 5.");
  }
  const sections = sectionsForSceneDraw(projectDir, options.sectionId);
  if (sections.length === 0) {
    return {
      usd: 0,
      lines: ["Every planned scene is already approved."],
      confirm: "Pass --yes to draw.",
    };
  }
  const lines: string[] = [];
  let usd = 0;
  const paid = paidApiOptedIn(projectDir);
  for (const section of sections) {
    const count =
      options.sceneOptions ?? sceneDrawCount(projectDir, section.id, options.explore === true) ?? doc.sceneOptions ?? SCENE_OPTIONS_DEFAULT;
    const sources = sceneSourcesFor(projectDir, section.id);
    if (sources.length === 0) {
      const unit = stillImageUsd(SCENE_MODEL, "default");
      const part = unit * count;
      usd += part;
      lines.push(
        paid
          ? `${section.id}: ${count} stills at $${unit.toFixed(2)} = $${part.toFixed(2)}`
          : `${section.id}: ${count} stills`,
      );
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
      lines.push(paid ? `${section.id}: ${quoted.line} = $${quoted.usd.toFixed(2)}` : `${section.id}: ${count} edits`);
    }
  }
  if (!paid) {
    return {
      usd: 0,
      lines: ["$0 API cost (Grok subscription)", ...lines],
      confirm: "Pass --yes to draw.",
    };
  }
  return {
    usd,
    lines,
    confirm: `This scene batch costs about $${usd.toFixed(2)}. Pass --yes to spend.`,
  };
}

export function quoteTransitionBatch(
  projectDir: string,
  options: { resolution?: TransitionResolution; from?: string; to?: string; explore?: boolean } = {},
): BlueprintQuote {
  assertReadyForTransitionGeneration(projectDir);
  const doc = readBlueprints(projectDir);
  const resolution = options.resolution ?? doc.transitionResolution;
  if (resolution !== "480p" && resolution !== "720p") {
    throw new BlueprintError("Transition resolution must be 480p or 720p.");
  }
  const seams = seamsForDraw(projectDir, options.from, options.to);
  if (seams.length === 0) {
    return {
      usd: 0,
      lines: ["Every planned seam is already approved."],
      confirm: "Pass --yes to draw.",
    };
  }
  const clips = transitionDrawCount(projectDir, options.explore === true);
  const unit = videoPerSecondUsd(TRANSITION_MODEL, resolution);
  const lines: string[] = [];
  let usd = 0;
  const paid = paidApiOptedIn(projectDir);
  for (const seam of seams) {
    const quoted = quote({
      kind: "video",
      model: TRANSITION_MODEL,
      resolution,
      seconds: TRANSITION_SECONDS,
      prompt: "seam",
      inputs: 2,
    });
    const part = quoted.usd * clips;
    usd += part;
    lines.push(
      paid
        ? `${seam.from} to ${seam.to}: ${clips} clips, ${TRANSITION_SECONDS}s at ${resolution}, $${unit.toFixed(2)}/s = $${part.toFixed(2)}`
        : `${seam.from} to ${seam.to}: ${clips} clips, ${TRANSITION_SECONDS}s at ${resolution}`,
    );
  }
  if (!paid) {
    return {
      usd: 0,
      lines: ["$0 API cost (Grok subscription)", ...lines],
      confirm: "Pass --yes to draw.",
    };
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
  if (!paidApiOptedIn(projectDir)) {
    return {
      usd: 0,
      lines: ["$0 API cost (Grok subscription)", `tweak ${sectionId}: 1 edit`],
      confirm: "Pass --yes to draw.",
    };
  }
  return {
    usd: quoted.usd,
    lines: [`tweak ${sectionId}: ${quoted.line} = $${quoted.usd.toFixed(2)}`],
    confirm: `This tweak costs about $${quoted.usd.toFixed(2)}. Pass --yes to spend.`,
  };
}

export async function generateSceneBatch(projectDir: string, deps: BlueprintGenerateDeps = {}): Promise<SceneDrawResult[]> {
  applyDrawSettings(projectDir, deps);
  const quote = quoteSceneBatch(projectDir, {
    ...(deps.sceneOptions === undefined ? {} : { sceneOptions: deps.sceneOptions }),
    ...(deps.sectionId === undefined ? {} : { sectionId: deps.sectionId }),
    ...(deps.explore === true ? { explore: true } : {}),
  });
  requireConfirm(deps.confirmed, quote);
  await recoverInterruptedJobs(projectDir);
  const provider = await resolveImagineProvider(projectDir, deps);
  const sections = sectionsForSceneDraw(projectDir, deps.sectionId);
  const drawn: SceneDrawResult[] = [];
  for (const section of sections) {
    const files = await withDrawLock(projectDir, `scene:${section.id}`, () =>
      drawSection(
        projectDir,
        section.id,
        sceneBatchDrawCount(projectDir, section.id, deps),
        provider,
        deps,
      ),
    );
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
  await recoverInterruptedJobs(projectDir);
  const provider = await resolveImagineProvider(projectDir, deps);
  return withDrawLock(projectDir, `scene:${sectionId}`, async () => {
    const sourceFiles = tweakSources(projectDir, sectionId, candidateFile);
    const prompt = `${scenePrompt(projectDir, sectionId, sourceFiles)}\nChange request: ${words}`;
    const caps = await provider.capabilities();
    const paid = paidOperation(deps, caps.paid);
    const images = await paidOrFree(projectDir, paid, `blueprint:tweak:${sectionId}`, quote.usd, () =>
      provider.editImage({ model: SCENE_MODEL, prompt, sources: sourceFiles, n: 1, aspect: "16:9" }),
    );
    const first = images[0];
    if (first === undefined) throw new BlueprintError("Imagine returned no tweak.");
    const bytes = await imageBytes(first, deps);
    const ext = sniffImageExtension(bytes) ?? ".png";
    const saved = addSceneCandidateBytes(projectDir, sectionId, bytes, ext, prompt, {
      parentFile: candidateFile,
      editNote: words,
    });
    return saved.file;
  });
}

export const tweakSceneCandidate = tweakSceneOption;

export async function generateTransitionBatch(
  projectDir: string,
  deps: BlueprintGenerateDeps = {},
): Promise<TransitionDrawResult[]> {
  applyDrawSettings(projectDir, deps);
  if (deps.confirmed === true && deps.resolution !== undefined) setTransitionResolution(projectDir, deps.resolution);
  const quote = quoteTransitionBatch(projectDir, {
    ...(deps.resolution === undefined ? {} : { resolution: deps.resolution }),
    ...(deps.from === undefined ? {} : { from: deps.from }),
    ...(deps.to === undefined ? {} : { to: deps.to }),
    ...(deps.explore === true ? { explore: true } : {}),
  });
  requireConfirm(deps.confirmed, quote);
  await recoverInterruptedJobs(projectDir);
  const provider = await resolveImagineProvider(projectDir, deps);
  const seams = seamsForDraw(projectDir, deps.from, deps.to);
  const drawn: TransitionDrawResult[] = [];
  for (const seam of seams) {
    const files = await withDrawLock(projectDir, `seam:${seam.from}:${seam.to}`, () =>
      drawSeam(
        projectDir,
        seam.from,
        seam.to,
        readBlueprints(projectDir).transitionResolution,
        provider,
        deps,
      ),
    );
    drawn.push({ from: seam.from, to: seam.to, files });
  }
  return drawn;
}

export function quoteAmbientAsset(projectDir: string, sectionId: string): BlueprintQuote {
  requireApprovedScene(projectDir, sectionId);
  const usd = paidApiOptedIn(projectDir)
    ? quote({
        kind: "video",
        model: TRANSITION_MODEL,
        resolution: AMBIENT_RESOLUTION,
        seconds: AMBIENT_SECONDS,
        prompt: "ambient",
        inputs: 1,
      }).usd
    : 0;
  return {
    usd,
    lines: [
      paidApiOptedIn(projectDir)
        ? `${sectionId} ambient: ${AMBIENT_SECONDS}s at ${AMBIENT_RESOLUTION} = $${usd.toFixed(2)}`
        : "$0 API cost (Grok subscription)",
    ],
    confirm: paidApiOptedIn(projectDir)
      ? `This ambient clip costs about $${usd.toFixed(2)}. Pass --yes to spend.`
      : "Pass --yes to draw the ambient clip on the Grok subscription.",
  };
}

export async function generateAmbientAsset(
  projectDir: string,
  sectionId: string,
  deps: BlueprintGenerateDeps = {},
): Promise<{ file: string; sha256: string }> {
  const quote = quoteAmbientAsset(projectDir, sectionId);
  requireConfirm(deps.confirmed, quote);
  const scene = requireApprovedScene(projectDir, sectionId);
  ensureBlueprintLayers(projectDir);
  const prompt = ambientPrompt(projectDir, sectionId);
  const rel = ambientAssetRel(sectionId);
  const inputHash = ambientInputHash({
    projectDir,
    sectionId,
    prompt,
    sourceFile: scene.file,
    sourceSha: scene.sha256,
    model: TRANSITION_MODEL,
    seconds: AMBIENT_SECONDS,
    resolution: AMBIENT_RESOLUTION,
    mode: readBlueprints(projectDir).mode,
  });
  const cacheKey = `ambient:${sectionId}`;
  if (motionCacheHit(projectDir, cacheKey, inputHash, rel)) {
    const sha256 = sha256Hex(absFromRel(projectDir, rel));
    attachAmbientVideo(projectDir, sectionId, rel, { sha256, loop: true });
    return { file: rel, sha256 };
  }
  const provider = await resolveImagineProvider(projectDir, deps);
  const caps = await provider.capabilities();
  const paid = paidOperation(deps, caps.paid);
  const assetId = `ambient:${sectionId}`;
  const holdId = `${assetId}:${inputHash}`.replace(/[^A-Za-z0-9:_-]/g, "").slice(0, 120);
  const saved = await readGeneration(projectDir, assetId);
  if (completedAsset(projectDir, saved, rel, inputHash)) {
    const sha256 = sha256Hex(absFromRel(projectDir, rel));
    rememberMotionCache(projectDir, cacheKey, inputHash);
    attachAmbientVideo(projectDir, sectionId, rel, { sha256, loop: true });
    return { file: rel, sha256 };
  }
  const savedMatches = saved !== undefined && saved.inputHash === inputHash;
  let requestId = savedMatches ? saved.requestId : "";
  const settleId = savedMatches && saved.holdId !== "" ? saved.holdId : holdId;
  await saveGeneration(projectDir, {
    assetId,
    status: "queued",
    provider: caps.provider,
    requestId,
    holdId: paid ? settleId : holdId,
    quoteUsd: paid ? quote.usd : 0,
    inputHash,
    file: rel,
    kind: "video",
    updatedAt: new Date().toISOString(),
  });
  try {
    let bytes: Uint8Array | undefined;
    if (requestId !== "") {
      const resumed = await provider.resumeJob(requestId);
      bytes = resumed.video?.bytes;
      if (bytes === undefined && resumed.video?.url !== undefined) {
        const downloaded = await fetchBytes(resumed.video.url, {
          fetchImpl: deps.fetchImpl ?? fetch,
          key: deps.key ?? "",
        });
        bytes = downloaded.bytes;
      }
    } else {
      if (paid) {
        await guardPaidSubmission(projectDir, { paidConfirmed: true, holdId, quoteUsd: quote.usd });
        await saveGeneration(projectDir, {
          assetId,
          status: "reserved",
          provider: caps.provider,
          requestId: "",
          holdId,
          quoteUsd: quote.usd,
          inputHash,
          file: rel,
          kind: "video",
          updatedAt: new Date().toISOString(),
        });
      }
      const request = {
        model: TRANSITION_MODEL,
        prompt,
        image: scene.file,
        seconds: AMBIENT_SECONDS,
        resolution: AMBIENT_RESOLUTION,
        aspect: "16:9" as const,
        generateAudio: false,
      };
      if (paid && provider.startVideoJob !== undefined) {
        const started = await provider.startVideoJob(request);
        requestId = started.id;
        const resumed = await provider.resumeJob(requestId);
        bytes = resumed.video?.bytes;
        if (bytes === undefined && resumed.video?.url !== undefined) {
          const downloaded = await fetchBytes(resumed.video.url, {
            fetchImpl: deps.fetchImpl ?? fetch,
            key: deps.key ?? "",
          });
          bytes = downloaded.bytes;
        }
      } else {
        const video = await provider.generateVideo(request);
        requestId = video.id;
        bytes = video.bytes;
        if (bytes === undefined && video.url !== undefined) {
          const downloaded = await fetchBytes(video.url, {
            fetchImpl: deps.fetchImpl ?? fetch,
            key: deps.key ?? "",
          });
          bytes = downloaded.bytes;
        }
      }
    }
    if (bytes === undefined || bytes.byteLength === 0) {
      throw new BlueprintError(`Imagine ambient download missed ${sectionId}.`);
    }
    const abs = absFromRel(projectDir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, bytes);
    const sha256 = sha256Hex(abs);
    if (paid) await settleHold(projectDir, settleId, quote.usd);
    await saveGeneration(projectDir, {
      assetId,
      status: "completed",
      provider: caps.provider,
      requestId,
      holdId: paid ? settleId : holdId,
      quoteUsd: paid ? quote.usd : 0,
      inputHash,
      file: rel,
      kind: "video",
      updatedAt: new Date().toISOString(),
    });
    rememberMotionCache(projectDir, cacheKey, inputHash);
    attachAmbientVideo(projectDir, sectionId, rel, { sha256, loop: true });
    return { file: rel, sha256 };
  } catch (error) {
    await saveGeneration(projectDir, {
      assetId,
      status: "failed",
      provider: caps.provider,
      requestId,
      holdId: paid ? settleId : holdId,
      quoteUsd: paid ? quote.usd : 0,
      inputHash,
      file: rel,
      kind: "video",
      updatedAt: new Date().toISOString(),
    });
    if (paid) await markPaidUnknown(projectDir, settleId);
    throw error;
  }
}

export async function importSceneGlbAsset(
  projectDir: string,
  sectionId: string,
  sourceAbsPath: string,
): Promise<{ file: string; sha256: string; triangles: number }> {
  if (!isSafeSectionId(sectionId)) throw new BlueprintError("That section is not in the lineup.");
  requireApprovedScene(projectDir, sectionId);
  const ext = path.extname(sourceAbsPath).toLowerCase();
  if (ext !== ".glb") throw new BlueprintError("Upload a .glb model.");
  if (!existsSync(sourceAbsPath)) throw new BlueprintError("That GLB file is missing.");
  const slotId = `glb-${sectionId}`;
  if (slotId.length > 64) throw new BlueprintError("That section id is too long for a GLB import.");
  const imported = await importDiyFiles(
    projectDir,
    [
      {
        id: slotId,
        kind: "still",
        model: "diy",
        prompt: `Scene model for ${sectionId}`,
        aspect: "1:1",
        n: 1,
        subjectIsReal: false,
        light: "",
      },
    ],
    [sourceAbsPath],
  );
  const copied = imported[0]?.file;
  if (copied === undefined || copied.trim() === "") throw new BlueprintError("The GLB import did not copy the model.");
  const inspected = await inspectGlb(copied);
  const rel = sceneGlbRel(sectionId);
  const output = absFromRel(projectDir, rel);
  mkdirSync(path.dirname(output), { recursive: true });
  const optimized = await optimizeGlb(copied, output, { maxTexture: 2048, encoder: "meshopt" });
  const sha256 = sha256Hex(output);
  attachSceneGlb(projectDir, sectionId, rel, {
    sha256,
    triangles: optimized.triangles || inspected.triangles,
  });
  return { file: rel, sha256, triangles: optimized.triangles || inspected.triangles };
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
    ...photoDirectionPromptLines(),
    ...motionGrammarPromptLines(doc.transitionMotion),
  ];
  const identity = visualIdentityPromptBlock(projectDir);
  if (identity !== "") lines.push(identity);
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
  provider: ImagineProvider,
  deps: BlueprintGenerateDeps,
): Promise<string[]> {
  const prompt = scenePrompt(projectDir, sectionId);
  const sources = sceneSourcesFor(projectDir, sectionId);
  const caps = await provider.capabilities();
  const paid = paidOperation(deps, caps.paid);
  const unitUsd =
    sources.length === 0
      ? stillImageUsd(SCENE_MODEL, "default")
      : quoteEdit({
          kind: "edit",
          model: SCENE_MODEL,
          resolution: "default",
          prompt: "scene",
          count: 1,
          sources: sources.length,
        }).usd;
  const candidates: BlueprintCandidate[] = existingSceneCandidates(projectDir, sectionId);
  const motionKey = transitionMotionKey(readBlueprints(projectDir).transitionMotion);
  for (let index = 1; index <= count; index += 1) {
    const cachedRel = sceneCacheRel(projectDir, sectionId, index);
    const existingRel = cachedRel !== "" && existsSync(absFromRel(projectDir, cachedRel))
      ? cachedRel
      : findSceneCandidateRel(projectDir, sectionId, index);
    const rel = existingRel ?? sceneCandidateRel(sectionId, index);
    const assetId = `scene:${sectionId}:${index}`;
    const inputHash = sceneInputHash({
      projectDir,
      mode: readBlueprints(projectDir).mode,
      model: SCENE_MODEL,
      prompt,
      sources,
      index,
      motionKey,
    });
    const saved = await readGeneration(projectDir, assetId);
    const completedRel = saved?.status === "completed" && saved.file !== "" ? saved.file : rel;
    if (sceneCacheHit(projectDir, sectionId, index, inputHash, rel) || completedAsset(projectDir, saved, completedRel, inputHash)) {
      const hitRel = sceneCacheRel(projectDir, sectionId, index) || completedRel;
      rememberCandidate(candidates, { file: hitRel, sha256: sha256Hex(absFromRel(projectDir, hitRel)), prompt });
      rememberSceneCache(projectDir, sectionId, index, inputHash, hitRel);
      continue;
    }
    const bytes = await drawOneImage(projectDir, provider, paid, caps.provider, {
      assetId,
      rel,
      prompt,
      sources,
      quoteUsd: paid ? unitUsd : 0,
      inputHash,
      saved,
      deps,
    });
    const ext = sniffImageExtension(bytes);
    if (ext === null) throw new BlueprintError("Imagine image bytes are not a png, jpeg, or webp.");
    const savedRel = sceneCandidateRel(sectionId, index, ext);
    const abs = absFromRel(projectDir, savedRel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, bytes);
    clearOtherSceneOptionFormats(projectDir, sectionId, index, savedRel);
    rememberCandidate(candidates, { file: savedRel, sha256: sha256Hex(abs), prompt });
    recordSceneCandidates(projectDir, sectionId, candidates);
    const finished = await readGeneration(projectDir, assetId);
    await saveGeneration(projectDir, {
      assetId,
      status: "completed",
      provider: caps.provider,
      requestId: finished?.requestId ?? saved?.requestId ?? "",
      holdId: finished?.holdId || saved?.holdId || assetId.replace(/[^A-Za-z0-9:_-]/g, "").slice(0, 120),
      quoteUsd: paid ? unitUsd : 0,
      inputHash,
      file: savedRel,
      kind: "image",
      updatedAt: new Date().toISOString(),
    });
    rememberSceneCache(projectDir, sectionId, index, inputHash, savedRel);
  }
  if (candidates.length === 0) throw new BlueprintError("Imagine returned no scene options.");
  recordSceneCandidates(projectDir, sectionId, candidates);
  return candidates.map((item) => item.file);
}

async function drawOneImage(
  projectDir: string,
  provider: ImagineProvider,
  paid: boolean,
  providerName: string,
  job: {
    assetId: string;
    rel: string;
    prompt: string;
    sources: readonly string[];
    quoteUsd: number;
    inputHash: string;
    saved: GenerationRecord | undefined;
    deps: BlueprintGenerateDeps;
  },
): Promise<Uint8Array> {
  const holdId = job.assetId.replace(/[^A-Za-z0-9:_-]/g, "").slice(0, 120);
  let requestId = job.saved?.requestId ?? "";
  await writeStatus(projectDir, job, providerName, "queued", requestId, holdId);
  if (requestId !== "") {
    await writeStatus(projectDir, job, providerName, "generating", requestId, holdId);
    const resumed = await provider.resumeJob(requestId);
    const image = resumed.images?.[0];
    if (image === undefined) throw new BlueprintError(`Imagine resume missed ${job.assetId}.`);
    await writeStatus(projectDir, job, providerName, "downloading", requestId, holdId);
    const bytes = await imageBytes(image, job.deps);
    if (paid && (job.saved?.holdId ?? holdId) !== "") await settleHold(projectDir, job.saved?.holdId || holdId, job.quoteUsd);
    return bytes;
  }
  if (paid) {
    await guardPaidSubmission(projectDir, { paidConfirmed: true, holdId, quoteUsd: job.quoteUsd });
    await writeStatus(projectDir, job, providerName, "reserved", "", holdId);
  }
  try {
    await writeStatus(projectDir, job, providerName, "submitted", "", holdId);
    let images: GeneratedImage[];
    if (paid && job.sources.length === 0 && provider.startImageJob !== undefined) {
      const started = await provider.startImageJob({
        model: SCENE_MODEL,
        prompt: job.prompt,
        aspect: "16:9",
        n: 1,
      });
      if ("images" in started) images = started.images;
      else {
        requestId = started.id;
        await writeStatus(projectDir, job, providerName, "generating", requestId, holdId);
        const resumed = await provider.resumeJob(requestId);
        images = resumed.images ?? [];
      }
    } else if (paid && job.sources.length > 0 && provider.startEditJob !== undefined) {
      const started = await provider.startEditJob({
        model: SCENE_MODEL,
        prompt: job.prompt,
        sources: job.sources,
        n: 1,
        aspect: "16:9",
      });
      if ("images" in started) images = started.images;
      else {
        requestId = started.id;
        await writeStatus(projectDir, job, providerName, "generating", requestId, holdId);
        const resumed = await provider.resumeJob(requestId);
        images = resumed.images ?? [];
      }
    } else if (job.sources.length === 0) {
      await writeStatus(projectDir, job, providerName, "generating", "", holdId);
      images = await provider.generateImage({
        model: SCENE_MODEL,
        prompt: job.prompt,
        aspect: "16:9",
        n: 1,
      });
    } else {
      await writeStatus(projectDir, job, providerName, "generating", "", holdId);
      images = await provider.editImage({
        model: SCENE_MODEL,
        prompt: job.prompt,
        sources: job.sources,
        n: 1,
        aspect: "16:9",
      });
    }
    const first = images[0];
    if (first === undefined) throw new BlueprintError("Imagine returned no scene options.");
    await writeStatus(projectDir, job, providerName, "downloading", requestId, holdId);
    const bytes = await imageBytes(first, job.deps);
    if (paid) await settleHold(projectDir, holdId, job.quoteUsd);
    return bytes;
  } catch (error) {
    await writeStatus(projectDir, job, providerName, "failed", requestId, holdId);
    if (paid) await markPaidUnknown(projectDir, holdId);
    throw error;
  }
}

async function drawSeam(
  projectDir: string,
  from: string,
  to: string,
  resolution: TransitionResolution,
  provider: ImagineProvider,
  deps: BlueprintGenerateDeps,
): Promise<string[]> {
  const doc = readBlueprints(projectDir);
  const left = doc.sections.find((section) => section.id === from);
  const right = doc.sections.find((section) => section.id === to);
  if (left?.approved === undefined || right?.approved === undefined) {
    throw new BlueprintError("Both scenes on this seam must be approved.");
  }
  const seam = doc.seams.find((item) => item.from === from && item.to === to);
  const identity = visualIdentityPromptBlock(projectDir);
  const lockedPrompt = seam?.prompt.trim() || defaultSeamPrompt(left, right);
  const consistentLock =
    doc.transitionMotion.mode === "consistent"
      ? (doc.seams.find((item) => item.approved !== undefined)?.prompt ?? lockedPrompt)
      : lockedPrompt;
  const motion = transitionMotionPromptBlock(doc.transitionMotion, seam?.motion, consistentLock);
  const grammar = motionGrammarPromptLines(doc.transitionMotion).join("\n");
  const prompt = [lockedPrompt, motion, grammar, identity].filter((line) => line !== "").join("\n");
  const caps = await provider.capabilities();
  const paid = paidOperation(deps, caps.paid);
  const clipUsd = quote({
    kind: "video",
    model: TRANSITION_MODEL,
    resolution,
    seconds: TRANSITION_SECONDS,
    prompt: "seam",
    inputs: 2,
  }).usd;
  const clips = transitionDrawCount(projectDir, deps.explore === true);
  const candidates: BlueprintCandidate[] = existingSeamCandidates(projectDir, from, to);
  for (let index = 1; index <= clips; index += 1) {
    const rel = transitionCandidateRel(from, to, index);
    const assetId = `seam:${from}:${to}:${index}`;
    const inputHash = transitionInputHash({
      projectDir,
      mode: readBlueprints(projectDir).mode,
      model: TRANSITION_MODEL,
      prompt,
      fromFile: left.approved.file,
      toFile: right.approved.file,
      fromSha: left.approved.sha256,
      toSha: right.approved.sha256,
      resolution,
      index,
      motionKey: transitionMotionKey(doc.transitionMotion, seam?.motion),
    });
    const saved = await readGeneration(projectDir, assetId);
    if (seamCacheHit(projectDir, from, to, index, inputHash, rel) || completedAsset(projectDir, saved, rel, inputHash)) {
      rememberCandidate(candidates, { file: rel, sha256: sha256Hex(absFromRel(projectDir, rel)), prompt });
      rememberSeamCache(projectDir, from, to, index, inputHash);
      continue;
    }
    const holdId = assetId.replace(/[^A-Za-z0-9:_-]/g, "").slice(0, 120);
    let requestId = saved?.requestId ?? "";
    await writeStatus(
      projectDir,
      { assetId, rel, quoteUsd: paid ? clipUsd : 0, inputHash },
      caps.provider,
      "queued",
      requestId,
      holdId,
    );
    try {
      let bytes: Uint8Array | undefined;
      if (requestId !== "") {
        const resumed = await provider.resumeJob(requestId);
        bytes = resumed.video?.bytes;
        if (bytes === undefined && resumed.video?.url !== undefined) {
          const downloaded = await fetchBytes(resumed.video.url, {
            fetchImpl: deps.fetchImpl ?? fetch,
            key: deps.key ?? "",
          });
          bytes = downloaded.bytes;
        }
      } else {
        if (paid) {
          await guardPaidSubmission(projectDir, { paidConfirmed: true, holdId, quoteUsd: clipUsd });
          await writeStatus(
            projectDir,
            { assetId, rel, quoteUsd: clipUsd, inputHash },
            caps.provider,
            "reserved",
            "",
            holdId,
          );
        }
        const request = {
          model: TRANSITION_MODEL,
          prompt,
          image: left.approved.file,
          seconds: TRANSITION_SECONDS,
          resolution,
          aspect: "16:9" as const,
          generateAudio: false,
          ...(caps.lastFrame ? { lastFrame: right.approved.file } : {}),
        };
        if (paid && provider.startVideoJob !== undefined) {
          const started = await provider.startVideoJob(request);
          requestId = started.id;
          await writeStatus(
            projectDir,
            { assetId, rel, quoteUsd: clipUsd, inputHash },
            caps.provider,
            "submitted",
            requestId,
            holdId,
          );
          const resumed = await provider.resumeJob(requestId);
          bytes = resumed.video?.bytes;
          if (bytes === undefined && resumed.video?.url !== undefined) {
            const downloaded = await fetchBytes(resumed.video.url, {
              fetchImpl: deps.fetchImpl ?? fetch,
              key: deps.key ?? "",
            });
            bytes = downloaded.bytes;
          }
        } else {
          await writeStatus(
            projectDir,
            { assetId, rel, quoteUsd: 0, inputHash },
            caps.provider,
            "generating",
            "",
            holdId,
          );
          const video = await provider.generateVideo(request);
          requestId = video.id;
          bytes = video.bytes;
        }
      }
      if (bytes === undefined) throw new BlueprintError(`Imagine transition download missed ${from} to ${to} option ${index}.`);
      const abs = absFromRel(projectDir, rel);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, bytes);
      rememberCandidate(candidates, { file: rel, sha256: sha256Hex(abs), prompt });
      recordSeamCandidates(projectDir, from, to, candidates, prompt);
      if (paid) await settleHold(projectDir, holdId, clipUsd);
      await saveGeneration(projectDir, {
        assetId,
        status: "completed",
        provider: caps.provider,
        requestId,
        holdId,
        quoteUsd: paid ? clipUsd : 0,
        inputHash,
        file: rel,
        kind: "video",
        updatedAt: new Date().toISOString(),
      });
      rememberSeamCache(projectDir, from, to, index, inputHash);
    } catch (error) {
      await saveGeneration(projectDir, {
        assetId,
        status: "failed",
        provider: caps.provider,
        requestId,
        holdId,
        quoteUsd: paid ? clipUsd : 0,
        inputHash,
        file: rel,
        kind: "video",
        updatedAt: new Date().toISOString(),
      });
      if (paid) await markPaidUnknown(projectDir, holdId);
      throw error;
    }
  }
  return candidates.map((item) => item.file);
}

function seamsForDraw(projectDir: string, from?: string, to?: string) {
  const doc = readBlueprints(projectDir);
  if (from !== undefined && to !== undefined) {
    return doc.seams.filter((seam) => seam.from === from && seam.to === to);
  }
  return doc.seams.filter((seam) => !seamApprovalHolds(projectDir, seam));
}

function existingSceneCandidates(projectDir: string, sectionId: string): BlueprintCandidate[] {
  const section = readBlueprints(projectDir).sections.find((item) => item.id === sectionId);
  if (section === undefined || section.candidatesStale) return [];
  return section.candidates.map((item) => ({ ...item }));
}

function existingSeamCandidates(projectDir: string, from: string, to: string): BlueprintCandidate[] {
  const seam = readBlueprints(projectDir).seams.find((item) => item.from === from && item.to === to);
  if (seam === undefined || seam.candidatesStale) return [];
  return seam.candidates.map((item) => ({ ...item }));
}

function rememberCandidate(candidates: BlueprintCandidate[], next: BlueprintCandidate): void {
  const stem = optionStem(next.file);
  const index = candidates.findIndex((item) => item.file === next.file || (stem !== "" && optionStem(item.file) === stem));
  if (index >= 0) candidates[index] = next;
  else candidates.push(next);
}

function optionStem(file: string): string {
  return file.replace(/\.(png|jpe?g|webp)$/i, "");
}

function completedAsset(
  projectDir: string,
  saved: GenerationRecord | undefined,
  rel: string,
  inputHash: string,
): boolean {
  if (saved === undefined || saved.status !== "completed") return false;
  if (saved.inputHash !== "" && saved.inputHash !== inputHash) return false;
  const abs = absFromRel(projectDir, rel);
  return existsSync(abs) && readFileSync(abs).byteLength > 0;
}

async function writeStatus(
  projectDir: string,
  job: {
    assetId: string;
    rel: string;
    quoteUsd: number;
    inputHash: string;
  },
  provider: string,
  status: GenerationStatus,
  requestId: string,
  holdId: string,
): Promise<void> {
  await saveGeneration(projectDir, {
    assetId: job.assetId,
    status,
    provider,
    requestId,
    holdId,
    quoteUsd: job.quoteUsd,
    inputHash: job.inputHash,
    file: job.rel,
    kind: job.rel.endsWith(".mp4") ? "video" : "image",
    updatedAt: new Date().toISOString(),
  });
}

async function settleHold(projectDir: string, holdId: string, quoteUsd: number): Promise<void> {
  if (holdId === "" || quoteUsd <= 0) return;
  await settlePaid(projectDir, holdId, quoteUsd, {
    slot: holdId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "blueprint",
    usd: quoteUsd,
    at: new Date().toISOString(),
  });
}

async function paidOrFree<T>(
  projectDir: string,
  paid: boolean,
  holdId: string,
  quoteUsd: number,
  run: () => Promise<T>,
): Promise<T> {
  if (!paid) return run();
  await guardPaidSubmission(projectDir, { paidConfirmed: true, holdId, quoteUsd });
  try {
    const result = await run();
    await settleHold(projectDir, holdId, quoteUsd);
    return result;
  } catch (error) {
    await markPaidUnknown(projectDir, holdId);
    throw error;
  }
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

async function imageBytes(image: GeneratedImage, deps: BlueprintGenerateDeps): Promise<Uint8Array> {
  let bytes: Uint8Array;
  if (image.b64 !== undefined && image.b64 !== "") bytes = Uint8Array.from(Buffer.from(image.b64, "base64"));
  else if (image.url === undefined || image.url === "") {
    throw new ImagineHttpError(200, "Imagine image response had no url or base64.");
  } else {
    const downloaded = await fetchBytes(image.url, {
      fetchImpl: deps.fetchImpl ?? fetch,
      key: deps.key ?? "",
    });
    bytes = downloaded.bytes;
  }
  const png = bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
  if (!png && !jpeg && !webp) throw new ImagineHttpError(200, "Imagine image bytes are not a png, jpeg, or webp.");
  return bytes;
}

function requireConfirm(confirmed: boolean | undefined, quote: BlueprintQuote): void {
  if (confirmed === true) return;
  throw new BlueprintError(`${quote.lines.join(" ")} ${quote.confirm}`);
}

function paidOperation(deps: BlueprintGenerateDeps, paidProvider: boolean): boolean {
  if (!paidProvider) return false;
  if (deps.paidConfirmed === true) return true;
  // A paid-only connection treats the existing spend yes as the paid confirmation.
  if (deps.confirmed === true && deps.spawn === undefined && deps.paidConfirmed !== false) return true;
  throw new BlueprintError("Confirm paid API generation for this draw. That choice is a new confirmation.");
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

function absFromRel(projectDir: string, rel: string): string {
  return path.join(projectDir, ...rel.split("/"));
}

function requireApprovedScene(projectDir: string, sectionId: string): { file: string; sha256: string } {
  assertReadyForSceneGeneration(projectDir);
  const doc = syncBlueprintLineup(projectDir);
  const section = doc.sections.find((item) => item.id === sectionId);
  if (section === undefined) throw new BlueprintError("That section is not in the lineup.");
  if (!sceneApprovalHolds(projectDir, section) || section.approved === undefined) {
    throw new BlueprintError("Approve the scene before adding production layers.");
  }
  return { file: section.approved.file, sha256: section.approved.sha256 };
}

function ambientPrompt(projectDir: string, sectionId: string): string {
  const doc = readBlueprints(projectDir);
  const section = doc.sections.find((item) => item.id === sectionId);
  const identity = visualIdentityPromptBlock(projectDir);
  const layers = readBlueprintLayers(projectDir);
  const plan = layers.sections.find((item) => item.sectionId === sectionId);
  return [
    `Ambient production loop for the ${section?.title ?? sectionId} section.`,
    "Match the locked scene's light, palette, and materials.",
    "No readable text. No UI. Muted. Seamless loop.",
    "This clip is a production ambient layer, not the scene blueprint.",
    plan?.glassPanels.enabled === true ? "Leave room for live HTML and glass panels." : "",
    identity,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function applyDrawSettings(projectDir: string, deps: BlueprintGenerateDeps): void {
  if (deps.confirmed !== true) return;
  if (deps.mode !== undefined) {
    if (!isBlueprintMode(deps.mode)) throw new BlueprintError("Choose Quick, Studio, or Cinematic.");
    setBlueprintMode(projectDir, deps.mode);
  }
  if (deps.sceneOptions !== undefined) setSceneOptions(projectDir, deps.sceneOptions);
}

function sceneBatchDrawCount(projectDir: string, sectionId: string, deps: BlueprintGenerateDeps): number {
  if (deps.sceneOptions !== undefined) return deps.sceneOptions;
  return sceneDrawCount(projectDir, sectionId, deps.explore === true);
}

/** Sync digest. The engine index exports a different async sha256File for installs. */
function sha256Hex(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

export { ImagineProviderError, GenerationLockError };
