/**
 * Imagine draws for scene and transition blueprints.
 * Quotes come first. Generation runs only after an explicit yes.
 * The signed-in Grok CLI is the default. Paid REST stays opt-in.
 * Each asset has its own durable record so a restart resumes unfinished work.
 */

import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
  sceneAction,
  transitionAction,
  type BlueprintCandidate,
  type BlueprintMode,
  type BlueprintTypedAction,
  type TransitionResolution,
} from "@hitchhiker/engine";
import { planBlueprintGeneration } from "./generation-plan.ts";
import { importDiyFiles } from "./diy-import.ts";
import { inspectGlb, optimizeGlb } from "./three-d/optimize.ts";
import {
  ImageJobError,
  ImagineHttpError,
  VideoJobError,
  fetchBytes,
  type GeneratedImage,
} from "./imagine-http.ts";
import {
  GenerationLockError,
  listGenerations,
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
import { guardPaidSubmission, PaidGuardError } from "./paid-guard.ts";
import { markPaidUnknown, readPaidLedger, settlePaid } from "./spend-reserve.ts";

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
  const action = sceneQuoteAction(projectDir, sections.map((section) => section.id), options.explore === true);
  const plan = planBlueprintGeneration(projectDir, action, {
    explore: options.explore === true,
    ...(options.sceneOptions === undefined ? {} : { sceneOptions: options.sceneOptions }),
  });
  const lines: string[] = [];
  const paid = paidApiOptedIn(projectDir);
  for (const section of sections) {
    const count =
      options.sceneOptions ?? sceneDrawCount(projectDir, section.id, options.explore === true) ?? doc.sceneOptions ?? SCENE_OPTIONS_DEFAULT;
    const sources = sceneSourcesFor(projectDir, section.id);
    const fresh = plan.operations.filter((item) => item.assetId.startsWith(`scene:${section.id}:`) && item.work === "new").length;
    if (sources.length === 0) {
      const unit = stillImageUsd(SCENE_MODEL, "default");
      const part = unit * fresh;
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
        count: 1,
        sources: sources.length,
      });
      const part = quoted.usd * fresh;
      lines.push(paid ? `${section.id}: ${quoted.line} = $${part.toFixed(2)}` : `${section.id}: ${count} edits`);
    }
  }
  if (!paid) {
    return {
      usd: 0,
      lines: ["$0 API cost (Grok subscription)", `${plan.outputCount} outputs`, ...lines],
      confirm: "Pass --yes to draw.",
    };
  }
  return {
    usd: plan.usd,
    lines,
    confirm: `This scene batch costs about $${plan.usd.toFixed(2)}. Pass --yes to spend.`,
  };
}

function sceneQuoteAction(projectDir: string, sectionIds: string[], explore: boolean): BlueprintTypedAction {
  if (sectionIds.length === 1) return sceneAction(projectDir, sectionIds[0] ?? "", explore);
  const doc = syncBlueprintLineup(projectDir);
  return {
    kind: "batch",
    targets: sectionIds.map((sectionId) => ({ kind: "scene" as const, sectionId })),
    mode: doc.mode,
    variants: sectionIds.reduce((sum, sectionId) => sum + sceneDrawCount(projectDir, sectionId, explore), 0),
    resolution: doc.transitionResolution,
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
  const action = seamQuoteAction(projectDir, seams.map((seam) => ({ from: seam.from, to: seam.to })), options.explore === true);
  const plan = planBlueprintGeneration(projectDir, action, { explore: options.explore === true });
  const lines: string[] = [];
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
    const fresh = plan.operations.filter(
      (item) => item.assetId.startsWith(`seam:${seam.from}:${seam.to}:`) && item.work === "new",
    ).length;
    const part = quoted.usd * fresh;
    lines.push(
      paid
        ? `${seam.from} to ${seam.to}: ${clips} clips, ${TRANSITION_SECONDS}s at ${resolution}, $${unit.toFixed(2)}/s = $${part.toFixed(2)}`
        : `${seam.from} to ${seam.to}: ${clips} clips, ${TRANSITION_SECONDS}s at ${resolution}`,
    );
  }
  if (!paid) {
    return {
      usd: 0,
      lines: ["$0 API cost (Grok subscription)", `${plan.outputCount} outputs`, ...lines],
      confirm: "Pass --yes to draw.",
    };
  }
  return {
    usd: plan.usd,
    lines,
    confirm: `This transition batch costs about $${plan.usd.toFixed(2)}. Pass --yes to spend.`,
  };
}

function seamQuoteAction(
  projectDir: string,
  seams: { from: string; to: string }[],
  explore: boolean,
): BlueprintTypedAction {
  if (seams.length === 1) {
    const seam = seams[0];
    return transitionAction(projectDir, seam?.from ?? "", seam?.to ?? "", explore);
  }
  const doc = readBlueprints(projectDir);
  return {
    kind: "batch",
    targets: seams.map((seam) => ({ kind: "transition" as const, from: seam.from, to: seam.to })),
    mode: doc.mode,
    variants: seams.length * transitionDrawCount(projectDir, explore),
    resolution: doc.transitionResolution,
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
    const assetId = `tweak:${sectionId}`;
    const inputHash = tweakInputHash(projectDir, sectionId, candidateFile, words, sourceFiles);
    const fingerprint = generationFingerprint(inputHash, caps.provider, "image");
    const saved = await readGeneration(projectDir, assetId);
    assertReviewClear(saved, fingerprint, caps.provider, "image");
    const drawn = await drawOneImage(projectDir, provider, paid, caps.provider, {
      assetId,
      rel: candidateFile,
      prompt,
      sources: sourceFiles,
      quoteUsd: paid ? quote.usd : 0,
      inputHash,
      fingerprint,
      saved,
      deps,
    });
    const ext = sniffImageExtension(drawn.bytes) ?? ".png";
    const added = addSceneCandidateBytes(projectDir, sectionId, drawn.bytes, ext, prompt, {
      parentFile: candidateFile,
      editNote: words,
    });
    const finished = await readGeneration(projectDir, assetId);
    await saveGeneration(projectDir, {
      assetId,
      status: "completed",
      provider: caps.provider,
      requestId: finished?.requestId ?? saved?.requestId ?? "",
      holdId: finished?.holdId || saved?.holdId || drawn.holdId,
      quoteUsd: paid ? quote.usd : 0,
      inputHash,
      file: added.file,
      kind: "image",
      submissionId: drawn.submissionId,
      fingerprint,
      digest: sha256Hex(absFromRel(projectDir, added.file)),
      updatedAt: new Date().toISOString(),
    });
    return added.file;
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
  await recoverInterruptedJobs(projectDir);
  return withDrawLock(projectDir, `ambient:${sectionId}`, () =>
    drawAmbientAsset(projectDir, sectionId, quote, deps),
  );
}

async function drawAmbientAsset(
  projectDir: string,
  sectionId: string,
  quote: BlueprintQuote,
  deps: BlueprintGenerateDeps,
): Promise<{ file: string; sha256: string }> {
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
  const provider = await resolveImagineProvider(projectDir, deps);
  const caps = await provider.capabilities();
  const paid = paidOperation(deps, caps.paid);
  const assetId = `ambient:${sectionId}`;
  const fingerprint = generationFingerprint(inputHash, caps.provider, "video");
  const saved = await readGeneration(projectDir, assetId);
  assertReviewClear(saved, fingerprint, caps.provider, "video");
  const cacheOk =
    motionCacheHit(projectDir, cacheKey, inputHash, rel) && cacheRecordAllowsReuse(saved, fingerprint, caps.provider);
  if (canReuseSlot(projectDir, saved, rel, inputHash, fingerprint, caps.provider, "video", cacheOk)) {
    const sha256 = sha256Hex(absFromRel(projectDir, rel));
    rememberMotionCache(projectDir, cacheKey, inputHash);
    attachAmbientVideo(projectDir, sectionId, rel, { sha256, loop: true });
    if (paid && saved?.holdId) await settleHold(projectDir, saved.holdId, quote.usd);
    return { file: rel, sha256 };
  }
  const retry = sameIntent(saved, fingerprint, inputHash, caps.provider, "video");
  const submissionId =
    retry && (saved?.submissionId ?? "") !== "" ? (saved?.submissionId ?? "") : randomUUID();
  const holdId =
    retry && (saved?.holdId ?? "") !== ""
      ? (saved?.holdId ?? "")
      : `${assetId}:${submissionId}`.replace(/[^A-Za-z0-9:_-]/g, "").slice(0, 120);
  let requestId = retry && (saved?.requestId ?? "") !== "" ? (saved?.requestId ?? "") : "";
  const settleId = retry && saved?.holdId !== undefined && saved.holdId !== "" ? saved.holdId : holdId;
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
    submissionId,
    fingerprint,
    digest: "",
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
        await ensurePaidHold(projectDir, holdId, quote.usd, retry);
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
          submissionId,
          fingerprint,
          digest: "",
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
      if (paid) {
        await saveGeneration(projectDir, {
          assetId,
          status: "submitted",
          provider: caps.provider,
          requestId: "",
          holdId: paid ? settleId : holdId,
          quoteUsd: quote.usd,
          inputHash,
          file: rel,
          kind: "video",
          submissionId,
          fingerprint,
          digest: "",
          updatedAt: new Date().toISOString(),
        });
      }
      if (paid && provider.startVideoJob !== undefined) {
        const started = await provider.startVideoJob(request);
        requestId = started.id;
        await saveGeneration(projectDir, {
          assetId,
          status: "generating",
          provider: caps.provider,
          requestId,
          holdId: settleId,
          quoteUsd: quote.usd,
          inputHash,
          file: rel,
          kind: "video",
          submissionId,
          fingerprint,
          digest: "",
          updatedAt: new Date().toISOString(),
        });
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
    await publishGeneratedBytes(projectDir, assetId, submissionId, abs, bytes, "video");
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
      submissionId,
      fingerprint,
      digest: sha256,
      updatedAt: new Date().toISOString(),
    });
    rememberMotionCache(projectDir, cacheKey, inputHash);
    attachAmbientVideo(projectDir, sectionId, rel, { sha256, loop: true });
    return { file: rel, sha256 };
  } catch (error) {
    const outcome = failureStatus(error, requestId, paid);
    await saveGeneration(projectDir, {
      assetId,
      status: outcome,
      provider: caps.provider,
      requestId,
      holdId: paid ? settleId : holdId,
      quoteUsd: paid ? quote.usd : 0,
      inputHash,
      file: rel,
      kind: "video",
      submissionId,
      fingerprint,
      digest: "",
      updatedAt: new Date().toISOString(),
    });
    if (paid && outcome !== "generating") await markPaidUnknown(projectDir, settleId);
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
  await assertSlotGroupReviewClear(projectDir, `scene:${sectionId}:`);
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
    const fingerprint = generationFingerprint(inputHash, caps.provider, "image");
    assertReviewClear(saved, fingerprint, caps.provider, "image");
    const completedRel = saved?.status === "completed" && saved.file !== "" ? saved.file : rel;
    const hitRel = sceneCacheRel(projectDir, sectionId, index) || completedRel;
    const cacheOk =
      sceneCacheHit(projectDir, sectionId, index, inputHash, rel) && cacheRecordAllowsReuse(saved, fingerprint, caps.provider);
    if (canReuseSlot(projectDir, saved, hitRel, inputHash, fingerprint, caps.provider, "image", cacheOk)) {
      rememberCandidate(candidates, { file: hitRel, sha256: sha256Hex(absFromRel(projectDir, hitRel)), prompt });
      rememberSceneCache(projectDir, sectionId, index, inputHash, hitRel);
      if (paid && saved?.holdId) await settleHold(projectDir, saved.holdId, unitUsd);
      continue;
    }
    const drawn = await drawOneImage(projectDir, provider, paid, caps.provider, {
      assetId,
      rel,
      prompt,
      sources,
      quoteUsd: paid ? unitUsd : 0,
      inputHash,
      fingerprint,
      saved,
      deps,
    });
    const bytes = drawn.bytes;
    const ext = sniffImageExtension(bytes);
    if (ext === null) throw new BlueprintError("Imagine image bytes are not a png, jpeg, or webp.");
    const savedRel = sceneCandidateRel(sectionId, index, ext);
    const abs = absFromRel(projectDir, savedRel);
    await publishGeneratedBytes(projectDir, assetId, drawn.submissionId, abs, bytes, "image");
    clearOtherSceneOptionFormats(projectDir, sectionId, index, savedRel);
    rememberCandidate(candidates, { file: savedRel, sha256: sha256Hex(abs), prompt });
    recordSceneCandidates(projectDir, sectionId, candidates);
    const finished = await readGeneration(projectDir, assetId);
    await saveGeneration(projectDir, {
      assetId,
      status: "completed",
      provider: caps.provider,
      requestId: finished?.requestId ?? saved?.requestId ?? "",
      holdId: finished?.holdId || saved?.holdId || drawn.holdId,
      quoteUsd: paid ? unitUsd : 0,
      inputHash,
      file: savedRel,
      kind: "image",
      submissionId: drawn.submissionId,
      fingerprint,
      digest: sha256Hex(abs),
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
    fingerprint: string;
    saved: GenerationRecord | undefined;
    deps: BlueprintGenerateDeps;
  },
): Promise<{ bytes: Uint8Array; submissionId: string; holdId: string }> {
  const retry = sameIntent(job.saved, job.fingerprint, job.inputHash, providerName, "image");
  const submissionId =
    retry && (job.saved?.submissionId ?? "") !== ""
      ? (job.saved?.submissionId ?? "")
      : randomUUID();
  const holdId =
    retry && (job.saved?.holdId ?? "") !== ""
      ? (job.saved?.holdId ?? "")
      : submissionId.replace(/[^A-Za-z0-9:_-]/g, "").slice(0, 120);
  let requestId = retry && (job.saved?.requestId ?? "") !== "" ? (job.saved?.requestId ?? "") : "";
  const statusJob = { ...job, submissionId };
  await writeStatus(projectDir, statusJob, providerName, "queued", requestId, holdId);
  if (requestId !== "") {
    try {
      await writeStatus(projectDir, statusJob, providerName, "generating", requestId, holdId);
      const resumed = await provider.resumeJob(requestId);
      const image = resumed.images?.[0];
      if (image === undefined) throw new BlueprintError(`Imagine resume missed ${job.assetId}.`);
      await writeStatus(projectDir, statusJob, providerName, "downloading", requestId, holdId);
      const bytes = await imageBytes(image, job.deps);
      if (paid && holdId !== "") await settleHold(projectDir, holdId, job.quoteUsd);
      return { bytes, submissionId, holdId };
    } catch (error) {
      const outcome = failureStatus(error, requestId, paid);
      await writeStatus(projectDir, statusJob, providerName, outcome, requestId, holdId);
      if (paid && outcome !== "generating") await markPaidUnknown(projectDir, holdId);
      throw error;
    }
  }
  if (paid) {
    await ensurePaidHold(projectDir, holdId, job.quoteUsd, retry);
    await writeStatus(projectDir, statusJob, providerName, "reserved", "", holdId);
  }
  try {
    await writeStatus(projectDir, statusJob, providerName, "submitted", "", holdId);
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
        await writeStatus(projectDir, statusJob, providerName, "generating", requestId, holdId);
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
        await writeStatus(projectDir, statusJob, providerName, "generating", requestId, holdId);
        const resumed = await provider.resumeJob(requestId);
        images = resumed.images ?? [];
      }
    } else if (job.sources.length === 0) {
      await writeStatus(projectDir, statusJob, providerName, "generating", "", holdId);
      images = await provider.generateImage({
        model: SCENE_MODEL,
        prompt: job.prompt,
        aspect: "16:9",
        n: 1,
      });
    } else {
      await writeStatus(projectDir, statusJob, providerName, "generating", "", holdId);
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
    await writeStatus(projectDir, statusJob, providerName, "downloading", requestId, holdId);
    const bytes = await imageBytes(first, job.deps);
    if (paid) await settleHold(projectDir, holdId, job.quoteUsd);
    return { bytes, submissionId, holdId };
  } catch (error) {
    const outcome = failureStatus(error, requestId, paid);
    await writeStatus(projectDir, statusJob, providerName, outcome, requestId, holdId);
    if (paid && outcome !== "generating") await markPaidUnknown(projectDir, holdId);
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
  await assertSlotGroupReviewClear(projectDir, `seam:${from}:${to}:`);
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
    const fingerprint = generationFingerprint(inputHash, caps.provider, "video");
    const saved = await readGeneration(projectDir, assetId);
    assertReviewClear(saved, fingerprint, caps.provider, "video");
    const cacheOk =
      seamCacheHit(projectDir, from, to, index, inputHash, rel) && cacheRecordAllowsReuse(saved, fingerprint, caps.provider);
    if (canReuseSlot(projectDir, saved, rel, inputHash, fingerprint, caps.provider, "video", cacheOk)) {
      rememberCandidate(candidates, { file: rel, sha256: sha256Hex(absFromRel(projectDir, rel)), prompt });
      rememberSeamCache(projectDir, from, to, index, inputHash);
      if (paid && saved?.holdId) await settleHold(projectDir, saved.holdId, clipUsd);
      continue;
    }
    if (!caps.lastFrame) {
      const paidOffer = paidApiOptedIn(projectDir)
        ? " Or choose paid API generation if you have opted in."
        : "";
      throw new BlueprintError(
        `This Imagine connection cannot pin both ends of a video transition. Lock a designed handover, or bring your own transition clip.${paidOffer}`,
      );
    }
    const retry = sameIntent(saved, fingerprint, inputHash, caps.provider, "video");
    const submissionId =
      retry && (saved?.submissionId ?? "") !== "" ? (saved?.submissionId ?? "") : randomUUID();
    const holdId =
      retry && (saved?.holdId ?? "") !== ""
        ? (saved?.holdId ?? "")
        : submissionId.replace(/[^A-Za-z0-9:_-]/g, "").slice(0, 120);
    let requestId = retry && (saved?.requestId ?? "") !== "" ? (saved?.requestId ?? "") : "";
    const statusJob = { assetId, rel, quoteUsd: paid ? clipUsd : 0, inputHash, fingerprint, submissionId };
    await writeStatus(projectDir, statusJob, caps.provider, "queued", requestId, holdId);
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
          await ensurePaidHold(projectDir, holdId, clipUsd, retry);
          await writeStatus(projectDir, statusJob, caps.provider, "reserved", "", holdId);
        }
        const request = {
          model: TRANSITION_MODEL,
          prompt,
          image: left.approved.file,
          seconds: TRANSITION_SECONDS,
          resolution,
          aspect: "16:9" as const,
          generateAudio: false,
          lastFrame: right.approved.file,
        };
        await writeStatus(projectDir, statusJob, caps.provider, "submitted", "", holdId);
        if (paid && provider.startVideoJob !== undefined) {
          const started = await provider.startVideoJob(request);
          requestId = started.id;
          await writeStatus(projectDir, statusJob, caps.provider, "generating", requestId, holdId);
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
          await writeStatus(projectDir, statusJob, caps.provider, "generating", "", holdId);
          const video = await provider.generateVideo(request);
          requestId = video.id;
          bytes = video.bytes;
        }
      }
      if (bytes === undefined) throw new BlueprintError(`Imagine transition download missed ${from} to ${to} option ${index}.`);
      const abs = absFromRel(projectDir, rel);
      await publishGeneratedBytes(projectDir, assetId, submissionId, abs, bytes, "video");
      rememberCandidate(candidates, { file: rel, sha256: sha256Hex(abs), prompt });
      recordSeamCandidates(projectDir, from, to, candidates, lockedPrompt);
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
        submissionId,
        fingerprint,
        digest: sha256Hex(abs),
        updatedAt: new Date().toISOString(),
      });
      rememberSeamCache(projectDir, from, to, index, inputHash);
    } catch (error) {
      const outcome = failureStatus(error, requestId, paid);
      await saveGeneration(projectDir, {
        assetId,
        status: outcome,
        provider: caps.provider,
        requestId,
        holdId,
        quoteUsd: paid ? clipUsd : 0,
        inputHash,
        file: rel,
        kind: "video",
        submissionId,
        fingerprint,
        digest: "",
        updatedAt: new Date().toISOString(),
      });
      if (paid && outcome !== "generating") await markPaidUnknown(projectDir, holdId);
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

function generationFingerprint(inputHash: string, provider: string, kind: "image" | "video"): string {
  return createHash("sha256").update(`${inputHash}\0${provider}\0${kind}`).digest("hex");
}

function sameIntent(
  saved: GenerationRecord | undefined,
  fingerprint: string,
  inputHash: string,
  provider: string,
  kind: "image" | "video",
): boolean {
  if (saved === undefined) return false;
  if (saved.status === "completed" || saved.status === "needs-review") return false;
  return recordMatches(saved, fingerprint, inputHash, provider, kind);
}

function recordMatches(
  saved: GenerationRecord | undefined,
  fingerprint: string,
  inputHash: string,
  provider: string,
  kind: "image" | "video",
): boolean {
  if (saved === undefined) return false;
  if (saved.kind !== kind) return false;
  if (saved.provider !== "" && saved.provider !== provider) return false;
  const savedPrint = (saved.fingerprint ?? "") !== "" ? (saved.fingerprint ?? "") : saved.inputHash;
  if (savedPrint === "") return false;
  return savedPrint === fingerprint || ((saved.fingerprint ?? "") === "" && saved.inputHash === inputHash);
}

function cacheRecordAllowsReuse(
  saved: GenerationRecord | undefined,
  fingerprint: string,
  provider: string,
): boolean {
  if (saved === undefined) return true;
  if (saved.provider !== "" && saved.provider !== provider) return false;
  if (saved.status === "completed") {
    const savedPrint = (saved.fingerprint ?? "") !== "" ? (saved.fingerprint ?? "") : saved.inputHash;
    if (savedPrint === "") return false;
    if ((saved.fingerprint ?? "") !== "" && saved.fingerprint !== fingerprint) return false;
  }
  return true;
}

function canReuseSlot(
  projectDir: string,
  saved: GenerationRecord | undefined,
  rel: string,
  inputHash: string,
  fingerprint: string,
  provider: string,
  kind: "image" | "video",
  cacheOk: boolean,
): boolean {
  if (verifiedFinished(projectDir, saved, rel, inputHash, fingerprint, provider, kind)) return true;
  if (saved !== undefined) return false;
  return cacheOk && verifiedCacheFile(projectDir, rel, kind);
}

function verifiedCacheFile(projectDir: string, rel: string, kind: "image" | "video"): boolean {
  const abs = absFromRel(projectDir, rel);
  if (!existsSync(abs)) return false;
  const bytes = readFileSync(abs);
  if (bytes.byteLength === 0) return false;
  if (kind === "image" && sniffImageExtension(bytes) === null) return false;
  return true;
}

function verifiedFinished(
  projectDir: string,
  saved: GenerationRecord | undefined,
  rel: string,
  inputHash: string,
  fingerprint: string,
  provider: string,
  kind: "image" | "video",
): boolean {
  if (saved === undefined || saved.status !== "completed") return false;
  if (!recordMatches(saved, fingerprint, inputHash, provider, kind)) return false;
  const file = saved.file !== "" ? saved.file : rel;
  const abs = absFromRel(projectDir, file);
  if (!existsSync(abs)) return false;
  const bytes = readFileSync(abs);
  if (bytes.byteLength === 0) return false;
  if (kind === "image" && sniffImageExtension(bytes) === null) return false;
  const digest = createHash("sha256").update(bytes).digest("hex");
  if ((saved.digest ?? "") !== "" && saved.digest !== digest) return false;
  return true;
}

async function assertSlotGroupReviewClear(projectDir: string, prefix: string): Promise<void> {
  const records = await listGenerations(projectDir);
  if (records.some((item) => item.assetId.startsWith(prefix) && item.status === "needs-review")) {
    throw new BlueprintError(
      "This Imagine submission needs review. The request may already have been sent. Nothing was submitted again.",
    );
  }
}

function assertReviewClear(
  saved: GenerationRecord | undefined,
  fingerprint: string,
  provider: string,
  kind: "image" | "video",
): void {
  if (saved?.status !== "needs-review") return;
  void fingerprint;
  void provider;
  void kind;
  throw new BlueprintError(
    "This Imagine submission needs review. The request may already have been sent. Nothing was submitted again.",
  );
}

function failureStatus(error: unknown, requestId: string, paid: boolean): GenerationStatus {
  if (requestId !== "" && isTemporaryPollError(error)) return "generating";
  if (paid && requestId === "" && mayHaveBeenSent(error)) return "needs-review";
  return "failed";
}

function isTemporaryPollError(error: unknown): boolean {
  if (error instanceof ImageJobError || error instanceof VideoJobError) return false;
  if (error instanceof ImagineHttpError) return error.status === 0 || error.status === 429 || error.status >= 500;
  if (!(error instanceof Error)) return false;
  return /poll|timeout|temporar|ECONNRESET|socket|network|failed with status 5|stopped after acceptance/i.test(error.message);
}

function mayHaveBeenSent(error: unknown): boolean {
  if (error instanceof ImagineHttpError) return error.acceptanceUnknown || error.status === 0 || error.status >= 500;
  if (!(error instanceof Error)) return false;
  return /dropped|accept|unknown|socket|network|ECONNRESET|fetch failed/i.test(error.message);
}

async function publishGeneratedBytes(
  projectDir: string,
  assetId: string,
  submissionId: string,
  abs: string,
  bytes: Uint8Array,
  kind: "image" | "video",
): Promise<void> {
  if (bytes.byteLength === 0) throw new BlueprintError("Imagine returned empty bytes.");
  if (kind === "image" && sniffImageExtension(bytes) === null) {
    throw new BlueprintError("Imagine image bytes are not a png, jpeg, or webp.");
  }
  const current = await readGeneration(projectDir, assetId);
  if (current !== undefined && (current.submissionId ?? "") !== "" && current.submissionId !== submissionId) {
    throw new BlueprintError("A newer Imagine submission is already recorded for this option.");
  }
  if (path.basename(abs).startsWith("approved.")) {
    throw new BlueprintError("A late Imagine result cannot overwrite an approved file.");
  }
  mkdirSync(path.dirname(abs), { recursive: true });
  const temp = `${abs}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(temp, bytes);
  const written = readFileSync(temp);
  if (written.byteLength !== bytes.byteLength) {
    rmSync(temp, { force: true });
    throw new BlueprintError("Imagine bytes failed verification before publish.");
  }
  const backup = `${abs}.${process.pid}.${randomUUID()}.bak`;
  try {
    if (existsSync(abs)) renameSync(abs, backup);
    renameSync(temp, abs);
    if (existsSync(backup)) rmSync(backup, { force: true });
  } catch (error) {
    if (!existsSync(abs) && existsSync(backup)) renameSync(backup, abs);
    rmSync(temp, { force: true });
    throw error;
  }
}

async function writeStatus(
  projectDir: string,
  job: {
    assetId: string;
    rel: string;
    quoteUsd: number;
    inputHash: string;
    fingerprint?: string;
    submissionId?: string;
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
    fingerprint: job.fingerprint ?? "",
    submissionId: job.submissionId ?? "",
    digest: "",
    updatedAt: new Date().toISOString(),
  });
}

async function ensurePaidHold(projectDir: string, holdId: string, quoteUsd: number, retry: boolean): Promise<void> {
  if (retry) {
    const ledger = await readPaidLedger(projectDir);
    const hold = ledger.holds.find((item) => item.id === holdId);
    if (hold?.status === "held") return;
    if (hold !== undefined) {
      throw new PaidGuardError(
        hold.status === "settled"
          ? "That Imagine submission is already settled and the file is missing."
          : "That Imagine submission already has a paid reservation. Reconcile the Imagine spend before drawing again.",
      );
    }
  }
  await guardPaidSubmission(projectDir, { paidConfirmed: true, holdId, quoteUsd });
}

async function settleHold(projectDir: string, holdId: string, quoteUsd: number): Promise<void> {
  if (holdId === "" || quoteUsd <= 0) return;
  await settlePaid(projectDir, holdId, quoteUsd, {
    slot: holdId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "blueprint",
    usd: quoteUsd,
    at: new Date().toISOString(),
  });
}

function tweakInputHash(
  projectDir: string,
  sectionId: string,
  candidateFile: string,
  words: string,
  sources: readonly string[],
): string {
  const hash = createHash("sha256");
  hash.update(sectionId);
  hash.update("\0");
  hash.update(candidateFile);
  hash.update("\0");
  hash.update(words);
  hash.update("\0");
  for (const file of sources) {
    hash.update(file);
    hash.update("\0");
    const abs = absFromRel(projectDir, file);
    if (existsSync(abs)) hash.update(readFileSync(abs));
    hash.update("\0");
  }
  return hash.digest("hex");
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
export { planBlueprintGeneration, quoteFromPlan } from "./generation-plan.ts";
export type { BlueprintOperationPlan, PlannedVariant, VariantWork } from "./generation-plan.ts";
