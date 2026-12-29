/**
 * Carry interview Q-14 and Q-18 into taste and gallery state.
 * chatFlowPanel reads those files. A finished or skipped interview step
 * must not open the same step again.
 */

import { approvePhase, canStartPhase, emptyFlow, readFlow, writeFlow } from "./flow-state.ts";
import { loadFacts, loadGallery } from "./suggest.ts";
import {
  continueTailored,
  dealTailored,
  emptyTailored,
  pickTailoredFour,
  readTailored,
  recordTailoredReaction,
  skipTailored,
  writeTailored,
  type TailoredReaction,
} from "./tailored-gallery.ts";
import {
  applyTasteChoice,
  emptyTaste,
  readTaste,
  writeTaste,
  type TasteChoice,
  type TasteState,
} from "./taste-finding.ts";
import { packagedPackage } from "../packaged-dir.ts";
import { existsSync } from "node:fs";
import path from "node:path";

export interface CarryAnswer {
  id: string;
  status?: string;
  value?: string;
  text?: string;
}

export interface InterviewFlowCarry {
  taste: "untouched" | "picked" | "skipped";
  gallery: "untouched" | "reacted" | "skipped";
}

function latest(answers: readonly CarryAnswer[], id: string): CarryAnswer | null {
  let found: CarryAnswer | null = null;
  for (const answer of answers) {
    if (answer.id === id) found = answer;
  }
  return found;
}

function textOf(answer: CarryAnswer | null): string {
  if (answer === null) return "";
  return (answer.value ?? answer.text ?? "").trim();
}

function skippedAnswer(answer: CarryAnswer | null): boolean {
  if (answer === null) return false;
  if (answer.status === "SKIPPED" || answer.status === "NOT_APPLICABLE") return true;
  return /\bskip\b/i.test(textOf(answer));
}

/** Map a Q-14 interview answer onto a taste choice. Null means the step is still open. */
export function tasteChoiceFromInterview(answer: CarryAnswer | null): TasteChoice | null {
  if (answer === null) return null;
  if (skippedAnswer(answer)) return "skip";
  const text = textOf(answer).toLowerCase();
  if (text === "") return null;
  if (/\bboth\b/.test(text)) return "both";
  if (/\bneither\b/.test(text)) return "neither";
  if (/\bi like b\b/.test(text) || text === "b" || text === "right") return "right";
  if (/\bi like a\b/.test(text) || text === "a" || text === "left") return "left";
  if (/\bi like this one\b/.test(text)) return "left";
  return "left";
}

export function gallerySkippedFromInterview(answer: CarryAnswer | null): boolean {
  return skippedAnswer(answer);
}

function galleryPack() {
  const fromEnv = process.env.HH_GALLERY_FILE;
  const file =
    fromEnv !== undefined && fromEnv.trim() !== ""
      ? fromEnv
      : path.join(packagedPackage("knowledge"), "galleries", "curated.json");
  if (!existsSync(file)) return [];
  try {
    return loadGallery(file);
  } catch {
    return [];
  }
}

function applyInterviewTaste(projectDir: string, answers: readonly CarryAnswer[]): InterviewFlowCarry["taste"] {
  const answer = latest(answers, "Q-14");
  const choice = tasteChoiceFromInterview(answer);
  if (choice === null) return "untouched";
  const current = readTaste(projectDir);
  if (current.done || current.skipped) return choice === "skip" ? "skipped" : "picked";
  let next: TasteState = current.picks.length === 0 && current.round === 1 ? emptyTaste() : current;
  next = applyTasteChoice(next, choice, textOf(answer));
  if (choice !== "skip" && !next.done) {
    next = { ...next, done: true, assumed: false, skipped: false };
  }
  writeTaste(projectDir, next);
  return choice === "skip" ? "skipped" : "picked";
}

function namesIn(text: string): string[] {
  return text
    .split(/,| and /i)
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

function reactionFromLabel(label: string): { reaction: TailoredReaction; name: string } | null {
  const love = /^love\b[:\s-]*(.*)$/i.exec(label);
  if (love !== null) return { reaction: "love", name: (love[1] ?? "").trim() };
  const reject = /^not for me\b[:\s-]*(.*)$/i.exec(label);
  if (reject !== null) return { reaction: "not-for-me", name: (reject[1] ?? "").trim() };
  return null;
}

function applyInterviewGallery(projectDir: string, answers: readonly CarryAnswer[]): InterviewFlowCarry["gallery"] {
  const answer = latest(answers, "Q-18");
  if (answer === null || textOf(answer) === "") return "untouched";
  const pack = galleryPack();
  let state = readTailored(projectDir);
  if (state.skipped || state.continued) {
    return state.skipped ? "skipped" : "reacted";
  }
  if (gallerySkippedFromInterview(answer)) {
    writeTailored(projectDir, skipTailored(state.round === 0 ? emptyTailored() : state));
    return "skipped";
  }
  const taste = readTaste(projectDir);
  if (state.round === 0 || state.shown.length === 0) {
    const cards = pickTailoredFour(pack, {
      answers: answers.map((row) => ({ id: row.id, value: textOf(row) })),
      traits: taste.traits,
    });
    const dealt = dealTailored(emptyTailored(), pack, {
      answers: answers.map((row) => ({ id: row.id, value: textOf(row) })),
      traits: taste.traits,
    });
    state = dealt.cards.length > 0 ? dealt.state : { ...emptyTailored(), round: 1, shown: cards.map((card) => card.url) };
  }
  const shown = state.shown
    .map((url) => pack.find((entry) => entry.url === url))
    .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined);
  for (const label of namesIn(textOf(answer))) {
    const parsed = reactionFromLabel(label);
    if (parsed === null) continue;
    const needle = parsed.name.toLowerCase();
    const match =
      shown.find((entry) => entry.name.toLowerCase() === needle) ??
      shown.find((entry) => needle !== "" && entry.name.toLowerCase().includes(needle)) ??
      (parsed.name === "" ? shown[0] : undefined);
    if (match === undefined) continue;
    state = recordTailoredReaction(state, match.url, parsed.reaction);
  }
  writeTailored(projectDir, continueTailored(state));
  return "reacted";
}

function approveTasteIfReady(projectDir: string): void {
  const taste = readTaste(projectDir);
  const gallery = readTailored(projectDir);
  if (!taste.done) return;
  if (!gallery.skipped && !gallery.continued) return;
  let flow = readFlow(projectDir);
  if (flow.approved.length === 0 && flow.phase === "connect") {
    const answers = loadFacts(projectDir).answers;
    if (answers.length > 0) flow = approvePhase(approvePhase(emptyFlow(), "connect"), "project");
  }
  if (!flow.approved.includes("taste") && (canStartPhase(flow, "taste") || flow.phase === "taste" || flow.phase === "project")) {
    if (!flow.approved.includes("project") && canStartPhase(flow, "project")) flow = approvePhase(flow, "project");
    if (canStartPhase(flow, "taste") || flow.phase === "taste") flow = approvePhase(flow, "taste");
  }
  writeFlow(projectDir, flow);
}

/**
 * Read Q-14 and Q-18 and write taste plus gallery state.
 * Safe to call more than once. Leaves a step untouched when the interview has not finished it.
 */
export function carryInterviewFlow(projectDir: string, answers: readonly CarryAnswer[] = loadFacts(projectDir).answers): InterviewFlowCarry {
  const taste = applyInterviewTaste(projectDir, answers);
  const gallery = applyInterviewGallery(projectDir, answers);
  approveTasteIfReady(projectDir);
  return { taste, gallery };
}
