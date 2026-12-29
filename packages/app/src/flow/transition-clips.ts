/**
 * Grok Imagine transition clips between neighbouring section designs.
 * A clip starts on the picked section image. When the next section image
 * exists, that picture is the last frame. A provider that cannot pin a last
 * frame is retried with the start image only.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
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

const TRANSITIONS = ["gentle-fade", "slide-up", "slow-zoom", "none"] as const;

export function transitionClipsNeeded(projectDir: string): boolean {
  const answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  if (!videoWanted(answers)) return false;
  const state = readSectionFlow(projectDir);
  if (!state.awaitingTransition && state.seams.length === 0) return false;
  const included = state.sections.filter((section) => section.included);
  const seams = [
    ...(state.awaitingTransition ? [{ from: included[state.index], to: included[state.index + 1] }] : []),
    ...state.seams.map((seam) => ({
      from: included.find((section) => section.id === seam.from),
      to: included.find((section) => section.id === seam.to),
    })),
  ];
  const seen = new Set<string>();
  for (const seam of seams) {
    const from = seam.from;
    const to = seam.to;
    if (from === undefined || to === undefined) continue;
    const key = `${from.id}->${to.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const fromPick = state.picks.find((pick) => pick.sectionId === from.id);
    const toPick = state.picks.find((pick) => pick.sectionId === to.id);
    const fromImage = imageRel(projectDir, fromPick?.optionId ?? "");
    const toImage = imageRel(projectDir, toPick?.optionId ?? "");
    if (fromImage === "") continue;
    for (const transition of TRANSITIONS) {
      const file = path.join(projectDir, transitionClipRel(from.id, to.id, transition));
      if (!existsSync(file) || !clipHasLastFrame(file, toImage) || !clipHasStartFrame(file, fromImage)) return true;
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
  const motion = [answers.find((answer) => answer.id === "Q-21")?.value ?? "", state.transitionNote]
    .filter((part) => part.trim() !== "")
    .join(". ");
  const photos = answers.find((answer) => answer.id === "Q-13")?.value ?? "";
  const seen = new Set<string>();
  for (const seam of seams) {
    const from = seam.from;
    const to = seam.to;
    if (from === undefined || to === undefined) continue;
    const key = `${from.id}->${to.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const fromPick = state.picks.find((pick) => pick.sectionId === from.id);
    const toPick = state.picks.find((pick) => pick.sectionId === to.id);
    const fromImage = imageRel(projectDir, fromPick?.optionId ?? "");
    const toImage = imageRel(projectDir, toPick?.optionId ?? "");
    if (fromImage === "") continue;
    for (const transition of TRANSITIONS) {
      const rel = transitionClipRel(from.id, to.id, transition);
      const file = path.join(projectDir, rel);
      if (existsSync(file) && clipHasLastFrame(file, toImage) && clipHasStartFrame(file, fromImage)) continue;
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
      onCall?.(prompt);
      const bothFrames = fromImage !== "" && toImage !== "";
      const started = await startTransitionVideo(provider, {
        model: "grok-imagine-video-1.5",
        prompt,
        aspect: "16:9",
        seconds: 4,
        resolution: "480p",
        generateAudio: false,
        image: fromImage,
        ...(bothFrames ? { lastFrame: toImage } : {}),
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
  const meta = readClipMeta(file);
  return meta !== null && meta.lastFrame === toImage;
}

function clipHasStartFrame(file: string, fromImage: string): boolean {
  const meta = readClipMeta(file);
  return meta !== null && meta.image === fromImage;
}

function readClipMeta(file: string): { image?: unknown; lastFrame?: unknown } | null {
  const meta = `${file}.json`;
  if (!existsSync(meta)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(meta, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    return parsed as { image?: unknown; lastFrame?: unknown };
  } catch {
    return null;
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
  provider: TransitionClipProvider,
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
