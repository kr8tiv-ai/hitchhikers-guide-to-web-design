/**
 * Grok Imagine transition clips between neighbouring section designs.
 * Both section pictures must exist first. The clip uses reference_to_video
 * with those two pictures and lasts 6 seconds. "No transition" needs no video.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  clearTransitionError,
  failTransitionImagine,
  loadFacts,
  readSectionFlow,
  readTaste,
  tasteSummary,
  transitionClipRel,
  videoWanted,
} from "@hitchhiker/engine";

export interface TransitionClipProvider {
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

const TRANSITIONS = ["gentle-fade", "slide-up", "slow-zoom"] as const;
const CLIP_LIMIT = 4;
const PRIVACY_VIDEO_MESSAGE =
  "Video is unavailable while Grok privacy mode or zero data retention is on. Turn off privacy mode in Grok, or set up the storage bucket Grok describes.";

export function transitionClipsNeeded(projectDir: string): boolean {
  const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  if (!videoWanted(answers)) return false;
  const state = readSectionFlow(projectDir);
  // Polls and reloads must not submit another paid video request after a failure.
  // Only the explicit Retry action (or a new set of picks) clears this error.
  if (state.transitionError !== "") return false;
  if (!state.awaitingTransition && state.seams.length === 0) return false;
  const context = transitionContext(projectDir, answers, state);
  for (const seam of pendingSeams(projectDir)) {
    if (seam.fromImage === "" || seam.toImage === "" || seam.transition === "none") continue;
    for (const transition of TRANSITIONS) {
      if (seam.transition && seam.transition !== transition) continue;
      const file = path.join(projectDir, transitionClipRel(seam.fromId, seam.toId, transition));
      const signature = clipSignature(projectDir, seam.fromImage, seam.toImage, transitionPrompt(seam, transition, context));
      if (!existsSync(file) || !clipHasFrames(file, seam.fromImage, seam.toImage, signature)) return true;
    }
  }
  return false;
}

export async function drawTransitionClips(
  projectDir: string,
  provider: TransitionClipProvider,
  onCall?: (prompt: string) => void,
): Promise<void> {
  const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  if (!videoWanted(answers)) return;
  const state = readSectionFlow(projectDir);
  if (state.transitionError !== "" || !transitionClipsNeeded(projectDir)) return;
  if (provider.startVideo === undefined || provider.pollVideo === undefined) {
    failTransitionImagine(projectDir, "Video previews are unavailable. Retry or choose a transition to continue.");
    return;
  }
  const context = transitionContext(projectDir, answers, state);
  const jobs: Array<{
    fromImage: string;
    toImage: string;
    transition: (typeof TRANSITIONS)[number];
    prompt: string;
    signature: string;
    file: string;
  }> = [];
  for (const seam of pendingSeams(projectDir)) {
    if (seam.fromImage === "" || seam.toImage === "" || seam.transition === "none") continue;
    for (const transition of TRANSITIONS) {
      if (seam.transition && seam.transition !== transition) continue;
      const rel = transitionClipRel(seam.fromId, seam.toId, transition);
      const file = path.join(projectDir, rel);
      const prompt = transitionPrompt(seam, transition, context);
      const signature = clipSignature(projectDir, seam.fromImage, seam.toImage, prompt);
      if (existsSync(file) && clipHasFrames(file, seam.fromImage, seam.toImage, signature)) continue;
      jobs.push({
        fromImage: seam.fromImage,
        toImage: seam.toImage,
        transition,
        prompt,
        signature,
        file,
      });
    }
  }
  if (jobs.length === 0) return;
  const errors: string[] = [];
  await mapLimit(jobs, CLIP_LIMIT, async (job) => {
    const prompt = job.prompt;
    onCall?.(prompt);
    try {
      const started = await provider.startVideo?.({
        model: "grok-imagine-video-1.5",
        prompt,
        aspect: "16:9",
        seconds: 6,
        resolution: "480p",
        generateAudio: false,
        referenceImages: [job.fromImage, job.toImage],
      });
      if (started === undefined) throw new Error("Grok Imagine cannot draw this transition.");
      const polled = await provider.pollVideo?.(started.id);
      const bytes = polled === undefined ? null : await videoBytes(polled);
      if (bytes === null) throw new Error("Grok Imagine returned no transition video.");
      mkdirSync(path.dirname(job.file), { recursive: true });
      writeFileSync(job.file, bytes);
      writeFileSync(
        `${job.file}.json`,
        `${JSON.stringify({
          image: job.fromImage,
          lastFrame: job.toImage,
          references: [job.fromImage, job.toImage],
          transition: job.transition,
          signature: job.signature,
        })}\n`,
        "utf8",
      );
    } catch (error: unknown) {
      errors.push(plainVideoError(error));
    }
  });
  if (errors.length > 0) {
    failTransitionImagine(projectDir, errors[0] ?? "Grok Imagine could not draw this transition.");
    return;
  }
  clearTransitionError(projectDir);
}

function pendingSeams(projectDir: string): Array<{
  fromId: string;
  toId: string;
  fromTitle: string;
  toTitle: string;
  fromLook: string;
  toLook: string;
  fromImage: string;
  toImage: string;
  transition: string;
}> {
  const state = readSectionFlow(projectDir);
  const included = state.sections.filter((section) => section.included);
  const allPicked = included.every((section) => state.picks.some((pick) => pick.sectionId === section.id));
  if (!allPicked) return [];
  const seams = included.slice(1).map((to, index) => ({
    from: included[index],
    to,
    transition: state.seams.find((seam) => seam.from === included[index]?.id && seam.to === to.id)?.transition ?? "",
  }));
  const rows: Array<{
    fromId: string;
    toId: string;
    fromTitle: string;
    toTitle: string;
    fromLook: string;
    toLook: string;
    fromImage: string;
    toImage: string;
    transition: string;
  }> = [];
  // Only draw alternatives for the pair on screen. After a choice, generate
  // just the selected clip for any unseen pairs covered by "use everywhere".
  const visible = state.awaitingTransition ? seams.slice(state.index, state.index + 1) : seams;
  for (const seam of visible) {
    const from = seam.from;
    const to = seam.to;
    if (from === undefined || to === undefined) continue;
    const fromPick = state.picks.find((pick) => pick.sectionId === from.id);
    const toPick = state.picks.find((pick) => pick.sectionId === to.id);
    rows.push({
      fromId: from.id,
      toId: to.id,
      fromTitle: from.title,
      toTitle: to.title,
      fromLook: fromPick?.look || fromPick?.title || from.title,
      toLook: toPick?.look || toPick?.title || to.purpose,
      fromImage: imageRel(projectDir, fromPick?.optionId ?? ""),
      toImage: imageRel(projectDir, toPick?.optionId ?? ""),
      transition: state.awaitingTransition ? "" : seam.transition,
    });
  }
  return rows;
}

export function clipHasFrames(file: string, fromImage: string, toImage: string, signature?: string): boolean {
  const meta = readClipMeta(file);
  if (meta === null) return false;
  const refs = Array.isArray(meta.references) ? meta.references : [];
  const matches = refs.length >= 2
    ? refs[0] === fromImage && refs[1] === toImage
    : meta.image === fromImage && meta.lastFrame === toImage;
  if (!matches) return false;
  const root = path.resolve(path.dirname(file), "..", "..");
  let expectedSignature = signature;
  if (expectedSignature === undefined && typeof meta.transition === "string") {
    const answers = loadFacts(root).answers.map((answer) => ({ id: answer.id, value: answer.value }));
    const seam = pendingSeams(root).find((item) => item.fromImage === fromImage && item.toImage === toImage);
    if (seam !== undefined) {
      const context = transitionContext(root, answers, readSectionFlow(root));
      expectedSignature = clipSignature(root, fromImage, toImage, transitionPrompt(seam, meta.transition, context));
    }
  }
  return expectedSignature !== undefined && meta.signature === expectedSignature;
}

function readClipMeta(file: string): Record<string, unknown> | null {
  const meta = `${file}.json`;
  if (!existsSync(meta)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(meta, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function transitionContext(
  projectDir: string,
  answers: ReadonlyArray<{ id: string; value: string }>,
  state: ReturnType<typeof readSectionFlow>,
): { taste: string; motion: string; photos: string } {
  return {
    taste: tasteSummary(readTaste(projectDir)),
    motion: [answers.find((answer) => answer.id === "Q-21")?.value ?? "", state.transitionNote]
      .filter((part) => part.trim() !== "")
      .join(". "),
    photos: answers.find((answer) => answer.id === "Q-13")?.value ?? "",
  };
}

function transitionPrompt(
  seam: { fromTitle: string; toTitle: string; fromLook: string; toLook: string },
  transition: string,
  context: { taste: string; motion: string; photos: string },
): string {
  return [
    `Short transition clip from the ${seam.fromTitle} section to the ${seam.toTitle} section.`,
    `Motion: ${transition}.`,
    context.motion === "" ? "" : `The owner asked for this motion: ${context.motion}.`,
    `Taste: ${context.taste}.`,
    seam.fromLook === "" ? "" : `Previous design: ${seam.fromLook}.`,
    seam.toLook === "" ? `Next section: ${seam.toTitle}.` : `Next design: ${seam.toLook}.`,
    context.photos === "" ? "" : `Photos: ${context.photos}.`,
    "No text overlay.",
  ].filter((part) => part !== "").join(" ");
}

function clipSignature(projectDir: string, fromImage: string, toImage: string, prompt: string): string {
  const imageHashes = [imageHash(projectDir, fromImage), imageHash(projectDir, toImage)];
  return createHash("sha256").update(JSON.stringify({
    model: "grok-imagine-video-1.5",
    prompt,
    aspect: "16:9",
    seconds: 6,
    resolution: "480p",
    generateAudio: false,
    referenceImages: [fromImage, toImage],
    imageHashes,
  })).digest("hex");
}

function imageHash(projectDir: string, image: string): string {
  if (image === "") return "";
  try {
    return createHash("sha256").update(readFileSync(path.resolve(projectDir, image))).digest("hex");
  } catch {
    return "missing";
  }
}

export function imageRel(projectDir: string, optionId: string): string {
  if (projectDir === "" || optionId === "") return "";
  for (const ext of ["png", "jpg", "webp"]) {
    const rel = `.hitchhiker/section-design/${optionId}.${ext}`;
    if (existsSync(path.join(projectDir, rel))) return rel;
  }
  return "";
}

function plainVideoError(error: unknown): string {
  const raw = error instanceof Error ? error.message : "Grok Imagine could not draw this transition.";
  if (/zero data retention|\/privacy|privacy mode/i.test(raw)) return PRIVACY_VIDEO_MESSAGE;
  return raw;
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

async function videoBytes(polled: { bytes?: Uint8Array; url?: string }): Promise<Buffer | null> {
  if (polled.bytes !== undefined && polled.bytes.length > 0) return Buffer.from(polled.bytes);
  if (polled.url === undefined || polled.url.trim() === "") return null;
  const response = await fetch(polled.url);
  if (!response.ok) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.length === 0 ? null : bytes;
}
