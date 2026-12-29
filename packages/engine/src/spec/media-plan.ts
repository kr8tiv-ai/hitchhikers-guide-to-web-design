/**
 * Motion and video choices from the interview.
 * Film slots follow the video choice, not a phrase in the brief.
 */

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { latestRecord, latestText } from "../guide/answer-ids.ts";

export const MOTION_STYLES = ["Still", "Gentle fade", "Slow drift", "Cinematic"] as const;
export type MotionStyle = (typeof MOTION_STYLES)[number];

export const VIDEO_CHOICES = [
  "Make videos with Grok Imagine",
  "I will upload my own videos",
  "Photos only, no video",
] as const;
export type VideoChoice = (typeof VIDEO_CHOICES)[number];

export type VideoSource = "imagine" | "upload" | "photos";

export interface MotionVideoAnswer {
  id?: string;
  value?: string;
  text?: string;
  status?: string;
}

export interface MediaPlan {
  motion: MotionStyle;
  motionAssumed: boolean;
  video: VideoChoice;
  videoAssumed: boolean;
  source: VideoSource;
  wantsVideo: boolean;
  opening: string;
  openingAssumed: boolean;
  filmSlot: boolean;
  imagineJobs: boolean;
  ownerUpload: boolean;
}

export interface ResolvedImagineJob {
  id: "hero-film";
  subject: string;
}

export type ResolvedMedia =
  | { kind: "still"; jobs: [] }
  | { kind: "video"; asset: string; route: string; jobs: [] }
  | { kind: "awaiting-upload"; jobs: [] }
  | { kind: "imagine"; subject: string; jobs: [ResolvedImagineJob] };

export const MOTION_COPY: Record<MotionStyle, { title: MotionStyle; detail: string }> = {
  Still: { title: "Still", detail: "No movement" },
  "Gentle fade": { title: "Gentle fade", detail: "Soft fades as you scroll" },
  "Slow drift": { title: "Slow drift", detail: "Photos move slowly" },
  Cinematic: { title: "Cinematic", detail: "Full-screen film feel" },
};

export const CHOICE_DESTINATIONS: Readonly<Record<string, readonly string[]>> = {
  "Q-21": ["SITE-BRIEF.md#motion", "MOTION.md#families", "media plan motion"],
  "Q-22": ["SITE-BRIEF.md#imagery", "hero film slot", "Imagine jobs", "media plan video"],
  "Q-22a": ["SITE-BRIEF.md#imagery", "hero film slot", "opening video subject"],
  "Q-10": ["SITE-BRIEF.md#features", "accounts and listings plan", "backend connection"],
};

const VIDEO_EXT = new Set([".mp4", ".webm", ".mov"]);

function rows(answers: readonly MotionVideoAnswer[]): Array<{ id: string; value?: string; text?: string; status?: string }> {
  return answers.flatMap((answer) => (answer.id === undefined ? [] : [{ ...answer, id: answer.id }]));
}

function textOf(answers: readonly MotionVideoAnswer[], id: string): string {
  return latestText(rows(answers), id);
}

function statusOf(answers: readonly MotionVideoAnswer[], id: string): string {
  return latestRecord(rows(answers), id)?.status ?? "";
}

function assumed(answers: readonly MotionVideoAnswer[], id: string): boolean {
  const status = statusOf(answers, id);
  return status === "SKIPPED" || status === "SUGGESTED";
}

export function motionStyleFromText(text: string): MotionStyle {
  const value = text.toLowerCase();
  if (/\bcinematic\b/.test(value)) return "Cinematic";
  if (/\bslow drift\b|\bdrift\b/.test(value)) return "Slow drift";
  if (/\bgentle fade\b|\bfade\b/.test(value)) return "Gentle fade";
  if (/\bstill\b|\bno movement\b/.test(value)) return "Still";
  return "Gentle fade";
}

export function videoChoiceFromText(text: string): VideoChoice {
  const value = text.toLowerCase();
  if (/photos only|no video/.test(value)) return "Photos only, no video";
  if (/upload my own|own videos|i will upload/.test(value)) return "I will upload my own videos";
  if (/grok imagine|make videos/.test(value)) return "Make videos with Grok Imagine";
  if (/\bvideo/.test(value)) return "Make videos with Grok Imagine";
  return "Photos only, no video";
}

export function videoSourceOf(choice: VideoChoice): VideoSource {
  if (choice === "Make videos with Grok Imagine") return "imagine";
  if (choice === "I will upload my own videos") return "upload";
  return "photos";
}

export function hasVideoChoice(answers: readonly MotionVideoAnswer[]): boolean {
  return textOf(answers, "Q-22").trim() !== "";
}

export function mediaPlanFromAnswers(answers: readonly MotionVideoAnswer[]): MediaPlan {
  const motionText = textOf(answers, "Q-21");
  const videoText = textOf(answers, "Q-22");
  const openingText = textOf(answers, "Q-22a");
  const motion = motionStyleFromText(motionText === "" ? "Gentle fade" : motionText);
  const video = videoChoiceFromText(videoText === "" ? "Photos only, no video" : videoText);
  const source = videoSourceOf(video);
  const wantsVideo = source !== "photos";
  const opening =
    openingText !== ""
      ? openingText
      : wantsVideo
        ? "The opening of the site, in the style already chosen."
        : "";
  return {
    motion,
    motionAssumed: motionText === "" || assumed(answers, "Q-21"),
    video,
    videoAssumed: videoText === "" || assumed(answers, "Q-22"),
    source,
    wantsVideo,
    opening,
    openingAssumed: wantsVideo && (openingText === "" || assumed(answers, "Q-22a")),
    filmSlot: wantsVideo,
    imagineJobs: source === "imagine",
    ownerUpload: source === "upload",
  };
}

export function mediaPlanFromBrief(brief: string, answers: readonly MotionVideoAnswer[] = []): MediaPlan {
  if (hasVideoChoice(answers)) return mediaPlanFromAnswers(answers);
  const fromBrief = mediaPlanFromAnswers([
    { id: "Q-21", value: brief },
    { id: "Q-22", value: brief },
    { id: "Q-22a", value: brief },
  ]);
  if (fromBrief.source === "photos" && briefAsksForFilm(brief)) {
    return mediaPlanFromAnswers([
      { id: "Q-21", value: brief },
      { id: "Q-22", value: "Make videos with Grok Imagine" },
      { id: "Q-22a", value: brief },
    ]);
  }
  return fromBrief;
}

export function briefNegatesFilm(brief: string): boolean {
  return /\bno hero film\b|\bno scroll film\b|\bphotos only\b|\bno video\b/i.test(brief);
}

export function briefAsksForFilm(brief: string): boolean {
  if (briefNegatesFilm(brief)) return false;
  return /hero film|scroll film|scroll-scrubbed video|image sequence/i.test(brief);
}

/**
 * Resolve the explicit video choice once. Photos never plan Imagine jobs.
 * Upload binds a file or waits for one. Imagine keeps the opening subject.
 */
export function resolveMedia(plan: MediaPlan, uploadFile: string | null = null): ResolvedMedia {
  switch (plan.source) {
    case "photos":
      return { kind: "still", jobs: [] };
    case "upload":
      return uploadFile !== null && uploadFile !== ""
        ? { kind: "video", asset: uploadFile, route: "/", jobs: [] }
        : { kind: "awaiting-upload", jobs: [] };
    case "imagine":
      return {
        kind: "imagine",
        subject: plan.opening,
        jobs: [{ id: "hero-film", subject: plan.opening }],
      };
  }
}

export function findOwnerVideo(projectDir: string): string | null {
  const roots = [
    path.join(projectDir, ".hitchhiker", "uploads", "Q-22"),
    path.join(projectDir, ".hitchhiker", "uploads"),
    path.join(projectDir, "public"),
    path.join(projectDir, "src", "assets"),
  ];
  for (const root of roots) {
    const found = firstVideo(root, projectDir);
    if (found !== null) return found;
  }
  return null;
}

export function resolveProjectMedia(
  projectDir: string,
  answers: readonly MotionVideoAnswer[],
  brief = "",
): { plan: MediaPlan; resolved: ResolvedMedia } {
  const plan = hasVideoChoice(answers) ? mediaPlanFromAnswers(answers) : mediaPlanFromBrief(brief, answers);
  const upload = plan.source === "upload" ? findOwnerVideo(projectDir) : null;
  return { plan, resolved: resolveMedia(plan, upload) };
}

export function filmWanted(brief: string, answers: readonly MotionVideoAnswer[] = []): boolean {
  if (hasVideoChoice(answers)) return mediaPlanFromAnswers(answers).filmSlot;
  if (answers.length > 0 && mediaPlanFromAnswers(answers).source !== "photos") {
    return mediaPlanFromAnswers(answers).filmSlot;
  }
  return briefAsksForFilm(brief);
}

export function assumedLine(label: string, assumedValue: boolean): string {
  return assumedValue ? `${label} Assumed` : label;
}

function firstVideo(dir: string, root: string): string | null {
  if (!existsSync(dir)) return null;
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "generated" || entry.name === "node_modules") continue;
      const nested = firstVideo(abs, root);
      if (nested !== null) return nested;
      continue;
    }
    if (!VIDEO_EXT.has(path.extname(entry.name).toLowerCase())) continue;
    const rel = path.relative(root, abs).split(path.sep).join("/");
    if (!rel.startsWith("..")) return rel;
  }
  return null;
}
