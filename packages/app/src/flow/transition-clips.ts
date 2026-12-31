/**
 * Grok Imagine transition clips between neighbouring section designs.
 * Both section pictures must exist first. The clip uses reference_to_video
 * with those two pictures and lasts 6 seconds. "No transition" needs no video.
 */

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
  for (const seam of pendingSeams(projectDir)) {
    if (seam.fromImage === "" || seam.toImage === "" || seam.transition === "none") continue;
    for (const transition of TRANSITIONS) {
      const file = path.join(projectDir, transitionClipRel(seam.fromId, seam.toId, transition));
      if (!existsSync(file) || !clipHasFrames(file, seam.fromImage, seam.toImage)) return true;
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
  const taste = tasteSummary(readTaste(projectDir));
  const motion = [answers.find((answer) => answer.id === "Q-21")?.value ?? "", state.transitionNote]
    .filter((part) => part.trim() !== "")
    .join(". ");
  const photos = answers.find((answer) => answer.id === "Q-13")?.value ?? "";
  const jobs: Array<{
    fromTitle: string;
    toTitle: string;
    fromLook: string;
    toLook: string;
    fromImage: string;
    toImage: string;
    transition: (typeof TRANSITIONS)[number];
    rel: string;
    file: string;
  }> = [];
  for (const seam of pendingSeams(projectDir)) {
    if (seam.fromImage === "" || seam.toImage === "" || seam.transition === "none") continue;
    for (const transition of TRANSITIONS) {
      const rel = transitionClipRel(seam.fromId, seam.toId, transition);
      const file = path.join(projectDir, rel);
      if (existsSync(file) && clipHasFrames(file, seam.fromImage, seam.toImage)) continue;
      jobs.push({
        fromTitle: seam.fromTitle,
        toTitle: seam.toTitle,
        fromLook: seam.fromLook,
        toLook: seam.toLook,
        fromImage: seam.fromImage,
        toImage: seam.toImage,
        transition,
        rel,
        file,
      });
    }
  }
  if (jobs.length === 0) return;
  const errors: string[] = [];
  await mapLimit(jobs, CLIP_LIMIT, async (job) => {
    const prompt = [
      `Short transition clip from the ${job.fromTitle} section to the ${job.toTitle} section.`,
      `Motion: ${job.transition}.`,
      motion === "" ? "" : `The owner asked for this motion: ${motion}.`,
      `Taste: ${taste}.`,
      job.fromLook === "" ? "" : `Previous design: ${job.fromLook}.`,
      job.toLook === "" ? `Next section: ${job.toTitle}.` : `Next design: ${job.toLook}.`,
      photos === "" ? "" : `Photos: ${photos}.`,
      "No text overlay.",
    ]
      .filter((part) => part !== "")
      .join(" ");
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
        `${JSON.stringify({ image: job.fromImage, lastFrame: job.toImage, references: [job.fromImage, job.toImage] })}\n`,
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
  for (const seam of seams) {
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
      transition: seam.transition,
    });
  }
  return rows;
}

export function clipHasFrames(file: string, fromImage: string, toImage: string): boolean {
  const meta = readClipMeta(file);
  if (meta === null) return false;
  const refs = Array.isArray(meta.references) ? meta.references : [];
  if (refs.length >= 2) return refs[0] === fromImage && refs[1] === toImage;
  return meta.image === fromImage && meta.lastFrame === toImage;
}

function readClipMeta(file: string): { image?: unknown; lastFrame?: unknown; references?: unknown } | null {
  const meta = `${file}.json`;
  if (!existsSync(meta)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(meta, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    return parsed as { image?: unknown; lastFrame?: unknown; references?: unknown };
  } catch {
    return null;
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
