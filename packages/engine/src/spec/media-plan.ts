/**
 * Motion and video choices from the interview.
 * Film slots follow the video choice, not a phrase in the brief.
 */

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
  if (answers.length > 0) return mediaPlanFromAnswers(answers);
  return mediaPlanFromAnswers([
    { id: "Q-21", value: brief },
    { id: "Q-22", value: brief },
    { id: "Q-22a", value: brief },
  ]);
}

export function filmWanted(brief: string, answers: readonly MotionVideoAnswer[] = []): boolean {
  if (answers.length > 0 && mediaPlanFromAnswers(answers).filmSlot) return true;
  if (mediaPlanFromBrief(brief).filmSlot && /grok imagine|upload my own videos|opening video/i.test(brief)) {
    return true;
  }
  return /hero film|scroll film|scroll-scrubbed video|image sequence/i.test(brief);
}

export function assumedLine(label: string, assumedValue: boolean): string {
  return assumedValue ? `${label} Assumed` : label;
}
