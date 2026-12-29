import { existsSync } from "node:fs";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { renameReplacing, withExclusiveFile, writeClosedTemp } from "./atomic-rename.ts";
import { accountsScopeFromAnswers } from "./guide/accounts-scope.ts";
import { adaptiveOffer, coveredSkipRows, followUpNeeded, tasteRoundStillOpen } from "./guide/interview-adaptive.ts";
import { INTERVIEW_NEXT_ACTION } from "./guide/interview-summary.ts";
import { materializeNotApplicable } from "./guide/session-state.ts";
import { withStateLock } from "./lock.ts";
import { pushbackFor } from "./pushback.ts";
import type { AnswerRecord } from "./required.ts";
import { advanceDesignStages, type DesignStageRequest, type DesignStageResult } from "./spec/design-stages.ts";
import { scheduleGalleryMatch } from "./guide/gallery-match.ts";
import { scheduleReferenceCapture } from "./spec/reference-shots.ts";
import { loadState, type GuideState } from "./state.ts";
import { interviewTreeFileFor } from "./packaged-dir.ts";
import { autosaveProject } from "./project-file/autosave.ts";
import { readUtf8Cached } from "./text-cache.ts";
import { loadTree, questionsForDepth, type Question } from "./tree.ts";

/**
 * Don't Panic, one question at a time.
 *
 * Answer stores ANSWERED. A soft answer is held while this id has been
 * pushed fewer than twice (D-004): lastPushback is set and nothing is
 * appended. The third soft answer stores SOFT. A concrete answer stores
 * ANSWERED. Suggest stores the question's suggest text, or a fixed fallback
 * when the tree has none. Skip stores SKIPPED and the tree skip default.
 * Suggest and Skip clear a pending hold and store immediately. Only the
 * answer command can push. This module does not call the network.
 *
 * Concurrent command() calls are not supported. The session is single-flight:
 * a second call that arrives while the first is still saving is rejected.
 *
 * The session offers the current question only. It does not list the rest
 * of the ask strings. AnswerRecord is the status record missingRequired reads.
 * command resolves to null when the answer is held for pushback.
 */

export type InterviewCommand =
  | { type: "answer"; text: string }
  | { type: "keep"; text: string }
  | { type: "suggest" }
  | { type: "skip" };

export interface InterviewSession {
  next(): Question | null;
  command(input: InterviewCommand): Promise<AnswerRecord | null>;
  coverage(): {
    answered: number;
    suggested: number;
    skipped: number;
    soft: number;
    imported: number;
  };
  readonly lastPushback: string | null;
  /** Present when this open advanced the sitemap, wireframe, or style guide. */
  stages?: DesignStageResult;
}

export type { DesignStageRequest, DesignStageResult };

/** One staged design step. The next artifact waits for a recorded approval. */
export function emitDesignStages(projectDir: string, input: DesignStageRequest): Promise<DesignStageResult> {
  return Promise.resolve(advanceDesignStages(projectDir, input));
}

export type InterviewErrorCode =
  | "empty-answer"
  | "static-answer"
  | "corrupt-answers"
  | "finished"
  | "busy"
  | "command";

export class InterviewError extends Error {
  readonly code: InterviewErrorCode;

  constructor(code: InterviewErrorCode, message: string) {
    super(message);
    this.name = "InterviewError";
    this.code = code;
  }
}

const SUGGEST_FALLBACK = "No suggestion is written for this question yet.";
const INTERVIEW_PREFIX = "interview:";
const ANSWER_STATUSES = ["ANSWERED", "SUGGESTED", "SKIPPED", "SOFT", "IMPORTED", "NOT_APPLICABLE"] as const;
/** Two holds, then the next soft answer is stored. D-004. */
const PUSH_LIMIT = 2;

interface PushedCount {
  id: string;
  count: number;
}

type Coverage = ReturnType<InterviewSession["coverage"]>;

/**
 * Open a session on projectDir.
 *
 * Creates `.hitchhiker` and loads `interview.json` when it exists.
 * The cursor is `interview:<id>` from STATE.md when that id is still in
 * this depth and still unanswered, so a killed process resumes on the same id.
 * An id outside the depth is not kept. Otherwise the cursor is the first
 * unanswered id in depth order, which is the first question when nothing
 * is stored. `interview:done` is the end of a finished list.
 *
 * clock stamps STATE.md `Updated at`. It defaults to the current time.
 * A project that already has `interview/tree.yaml` uses that file. Otherwise
 * the tree packaged beside this module is used.
 */
export async function openInterview(
  projectDir: string,
  depth: "express" | "standard" | "deep",
  clock: () => Date = () => new Date(),
  stages?: DesignStageRequest,
): Promise<InterviewSession> {
  const dir = path.join(projectDir, ".hitchhiker");
  await mkdir(dir, { recursive: true });
  const all = questionsForDepth(loadTree(resolveTreePath(projectDir)), depth);
  const saved = loadInterview(path.join(dir, "interview.json"));
  const answers = materializeInterview(all, saved.answers);
  const state = loadState(projectDir);
  const shown = offeredQuestions(all, answers);
  const cursor = placeCursor(shown, answers, state?.promptId ?? null, readRevisitId(projectDir));
  const run = new InterviewRun(
    projectDir,
    all,
    shown,
    answers,
    saved.pushedIds,
    cursor,
    clock,
  );
  const session: InterviewSession = {
    next: () => run.next(),
    command: (input) => run.command(input),
    coverage: () => run.coverage(),
    get lastPushback() {
      return run.lastPushback;
    },
  };
  if (stages !== undefined) session.stages = advanceDesignStages(projectDir, stages);
  return session;
}

class InterviewRun {
  #projectDir: string;
  #all: readonly Question[];
  #questions: readonly Question[];
  #answers: AnswerRecord[];
  #pushed: readonly PushedCount[];
  #cursor: number;
  #clock: () => Date;
  #busy = false;
  #pendingId: string | null = null;
  #lastPushback: string | null = null;

  constructor(
    projectDir: string,
    all: readonly Question[],
    shown: readonly Question[],
    answers: AnswerRecord[],
    pushedIds: readonly PushedCount[],
    cursor: number,
    clock: () => Date,
  ) {
    this.#projectDir = projectDir;
    this.#all = all;
    this.#questions = shown;
    this.#answers = answers;
    this.#pushed = pushedIds;
    this.#cursor = cursor;
    this.#clock = clock;
  }

  get lastPushback(): string | null {
    return this.#lastPushback;
  }

  next(): Question | null {
    return this.#questions[this.#cursor] ?? null;
  }

  /**
   * Single-flight. The busy flag is set before the first await so an
   * overlapping call is rejected instead of interleaving two saves.
   * pushbackFor runs before an answer is appended. A hold persists the
   * push count and leaves the cursor on this id.
   */
  async command(input: InterviewCommand): Promise<AnswerRecord | null> {
    if (this.#busy) {
      throw new InterviewError(
        "busy",
        "The interview session is single-flight. Wait for the in-progress command.",
      );
    }
    this.#busy = true;
    try {
      const question = this.#questions[this.#cursor];
      if (question === undefined) {
        throw new InterviewError("finished", "The interview is finished.");
      }
      if (input.type === "answer") {
        return await this.#answer(question, input.text);
      }
      if (input.type === "keep") {
        if (input.text.trim() === "") {
          throw new InterviewError("empty-answer", "An empty answer is not stored. Skip to keep the assumption.");
        }
        const record: AnswerRecord = { id: question.id, status: "ANSWERED", value: storedAnswer(question.id, input.text) };
        await this.#commit(record);
        return record;
      }
      const record = recordFor(question, input);
      await this.#commit(record);
      return record;
    } finally {
      this.#busy = false;
    }
  }

  async #answer(question: Question, text: string): Promise<AnswerRecord | null> {
    if (text.trim() === "") {
      throw new InterviewError(
        "empty-answer",
        "An empty answer is not stored. Skip to keep the assumption.",
      );
    }
    if (this.#pendingId !== null && this.#pendingId !== question.id) {
      this.#pendingId = null;
    }
    const push = pushbackFor(question, text);
    if (push !== null && this.#countFor(question.id) < PUSH_LIMIT) {
      const pushed = bumpCopy(this.#pushed, question.id);
      await this.#save(this.#answers, this.#cursor, pushed);
      this.#pushed = pushed;
      this.#pendingId = question.id;
      this.#lastPushback = push;
      return null;
    }
    const status = push !== null ? "SOFT" : "ANSWERED";
    const record: AnswerRecord = { id: question.id, status, value: storedAnswer(question.id, text) };
    await this.#commit(record);
    return record;
  }

  async #commit(record: AnswerRecord): Promise<void> {
    const answers = [...this.#answers, record];
    const stored = materializeInterview(this.#all, answers);
    const shown = offeredQuestions(this.#all, stored);
    const cursor = firstUnansweredIndex(shown, stored, this.#all);
    await this.#save(stored, cursor, this.#pushed, shown);
    this.#answers = stored;
    this.#questions = shown;
    this.#cursor = cursor;
    this.#pendingId = null;
    this.#lastPushback = null;
    await clearRevisit(this.#projectDir);
    scheduleGalleryMatch(this.#projectDir);
    const kept = stored.find((item) => item.id === record.id);
    if (
      kept !== undefined &&
      (kept.id === "DP-5.1" || kept.id === "DP-5.2" || kept.id === "Q-18" || kept.id === "Q-04") &&
      kept.value.trim() !== "" &&
      kept.status !== "SKIPPED"
    ) {
      scheduleReferenceCapture(this.#projectDir);
    }
  }

  async #save(
    answers: readonly AnswerRecord[],
    cursor: number,
    pushedIds: readonly PushedCount[],
    shown: readonly Question[] = this.#questions,
  ): Promise<void> {
    const nextQuestion = shown[cursor] ?? null;
    const promptId =
      nextQuestion === null ? "interview:done" : `${INTERVIEW_PREFIX}${nextQuestion.id}`;
    await persistPair(
      this.#projectDir,
      answers,
      cursor,
      pushedIds,
      promptId,
      this.#clock,
      nextQuestion,
      this.#all.some((question) => question.id === "Q-01"),
    );
    // The portable copy has to be on disk before this returns. The next card
    // is waiting on that file, so this write does not sit through the burst delay.
    await autosaveProject(this.#projectDir, { immediate: true });
  }

  #countFor(id: string): number {
    for (const item of this.#pushed) {
      if (item.id === id) return item.count;
    }
    return 0;
  }

  coverage(): Coverage {
    const counts: Coverage = {
      answered: 0,
      suggested: 0,
      skipped: 0,
      soft: 0,
      imported: 0,
    };
    for (const answer of this.#answers) {
      if (answer.status === "SKIPPED" || answer.status === "NOT_APPLICABLE") {
        const question = this.#all.find((item) => item.id === answer.id);
        if (
          question?.followUpOf !== undefined &&
          question.followUpOf !== "" &&
          !followUpNeeded(question, this.#answers)
        ) {
          continue;
        }
      }
      addStatus(counts, answer.status);
    }
    return counts;
  }
}

function recordFor(
  question: Question,
  input: Exclude<InterviewCommand, { type: "answer" } | { type: "keep" }>,
): AnswerRecord {
  if (input.type === "suggest") {
    return {
      id: question.id,
      status: "SUGGESTED",
      value: question.suggest ?? SUGGEST_FALLBACK,
    };
  }
  if (input.type === "skip") {
    return { id: question.id, status: "SKIPPED", value: question.skipDefault };
  }
  const unexpected: never = input;
  throw new InterviewError("command", `Unknown interview command ${String(unexpected)}.`);
}

function addStatus(counts: Coverage, status: AnswerRecord["status"]): void {
  if (status === "ANSWERED") counts.answered += 1;
  else if (status === "SUGGESTED") counts.suggested += 1;
  else if (status === "SKIPPED" || status === "NOT_APPLICABLE") counts.skipped += 1;
  else if (status === "SOFT") counts.soft += 1;
  else counts.imported += 1;
}

/**
 * STATE id wins only while that question is still unanswered and still in
 * this depth. A crash can rename answers before state, leaving the id
 * already stored: the first unanswered id is the recovery. An id the depth
 * does not ask is ignored the same way.
 */
const REVISIT_FILE = "revisit.json";

/** The question a Revisit should show, even when that answer is already stored. */
export async function writeRevisitId(projectDir: string, id: string): Promise<void> {
  const dir = path.join(projectDir, ".hitchhiker");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, REVISIT_FILE), `${JSON.stringify({ id })}\n`, "utf8");
}

export function readRevisitId(projectDir: string): string | null {
  const file = path.join(projectDir, ".hitchhiker", REVISIT_FILE);
  try {
    const text = readUtf8Cached(file);
    if (text === null) return null;
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const id = (parsed as { id?: unknown }).id;
    return typeof id === "string" && id.trim() !== "" ? id : null;
  } catch {
    return null;
  }
}

async function clearRevisit(projectDir: string): Promise<void> {
  const file = path.join(projectDir, ".hitchhiker", REVISIT_FILE);
  if (!existsSync(file)) return;
  await unlink(file).catch(() => undefined);
}

/**
 * Questions the person still sees. Stored defaults stay in the file and are
 * not offered. A prior-site answer of "no prior site" drops the taste follow-up.
 * An unanswered controller does not drop it.
 */
function offeredQuestions(all: readonly Question[], answers: readonly AnswerRecord[]): Question[] {
  const prior = answers.find((answer) => answer.id === "DP-0.2");
  const dropTaste = prior !== undefined && /no prior site/i.test(prior.value);
  return adaptiveOffer(all, answers).filter((question) => {
    if (question.id === "DP-0.2a" && dropTaste) return false;
    return true;
  });
}

function storedAnswer(id: string, text: string): string {
  let value = withAccountsScope(id, text);
  value = withEmptyContentNote(id, value);
  if ((id === "Q-21" || id === "DP-6.2") && value.trim() !== "" && !/[.!?]$/.test(value.trim())) {
    value = `${value.trim()}.`;
  }
  return value;
}

function withAccountsScope(id: string, text: string): string {
  if (id !== "Q-10") return text;
  const scope = accountsScopeFromAnswers([{ id, value: text }]);
  if (!scope.needed) return text;
  if (text.includes("I can build working accounts and listings.")) return text;
  return `${text.trim()} ${scope.line}`.trim();
}

const EMPTY_CONTENT_LINE = "I will write draft text and make images for you to approve.";

function withEmptyContentNote(id: string, text: string): string {
  if (id !== "Q-13") return text;
  if (!/\bnothing yet\b/i.test(text)) return text;
  if (text.includes(EMPTY_CONTENT_LINE)) return text;
  return `${text.trim()} ${EMPTY_CONTENT_LINE}`.trim();
}

/** Store covered skips, unused follow-ups, and passed defaults so the brief still receives them. */
function materializeInterview(
  all: readonly Question[],
  answers: readonly AnswerRecord[],
): AnswerRecord[] {
  let stored = materializeNotApplicable(all, [...answers]);
  for (let round = 0; round < 4; round += 1) {
    const extras = coveredSkipRows(all, stored);
    if (extras.length === 0) break;
    stored = [...stored, ...extras];
  }
  return materializePassedDefaults(all, stored);
}

/**
 * A default the walk has passed is stored as SKIPPED with its skip text, in
 * tree order, so the brief still receives that write. It is not offered.
 */
function materializePassedDefaults(
  all: readonly Question[],
  answers: readonly AnswerRecord[],
): AnswerRecord[] {
  const shown = offeredQuestions(all, answers);
  const byId = new Map(answers.map((answer) => [answer.id, answer]));
  const next = shown.find((question) => !byId.has(question.id));
  const limit = next === undefined ? all.length : all.findIndex((question) => question.id === next.id);
  const extras: AnswerRecord[] = [];
  for (let index = 0; index < limit; index += 1) {
    const question = all[index];
    if (question === undefined || byId.has(question.id) || question.surface !== "default") continue;
    const row: AnswerRecord = { id: question.id, status: "SKIPPED", value: question.skipDefault };
    byId.set(question.id, row);
    extras.push(row);
  }
  if (extras.length === 0) return [...answers];
  const rank = new Map(all.map((question, index) => [question.id, index]));
  const merged = [...answers];
  for (const extra of extras) {
    const extraRank = rank.get(extra.id) ?? all.length;
    let insertAt = merged.length;
    for (let index = 0; index < merged.length; index += 1) {
      const item = merged[index];
      if (item === undefined) continue;
      const itemRank = rank.get(item.id);
      if (itemRank !== undefined && itemRank > extraRank) {
        insertAt = index;
        break;
      }
    }
    merged.splice(insertAt, 0, extra);
  }
  return merged;
}

function placeCursor(
  questions: readonly Question[],
  answers: readonly AnswerRecord[],
  promptId: string | null,
  revisitId: string | null = null,
): number {
  if (revisitId !== null) {
    const index = questions.findIndex((question) => question.id === revisitId);
    if (index >= 0) return index;
  }
  if (promptId !== null && promptId.startsWith(INTERVIEW_PREFIX)) {
    const id = promptId.slice(INTERVIEW_PREFIX.length);
    if (id !== "done") {
      const index = questions.findIndex((question) => question.id === id);
      if (index >= 0 && !isFilled(answers, id, questions)) return index;
    }
  }
  return firstUnansweredIndex(questions, answers);
}

function firstUnansweredIndex(
  questions: readonly Question[],
  answers: readonly AnswerRecord[],
  all: readonly Question[] = questions,
): number {
  for (let index = 0; index < questions.length; index += 1) {
    const question = questions[index];
    if (question !== undefined && !isFilled(answers, question.id, all)) return index;
  }
  return questions.length;
}

function isFilled(answers: readonly AnswerRecord[], id: string, all: readonly Question[] = []): boolean {
  if (id === "Q-14" && tasteRoundStillOpen(answers)) return false;
  let latest: AnswerRecord | undefined;
  for (const answer of answers) {
    if (answer.id === id) latest = answer;
  }
  if (latest === undefined) return false;
  if (latest.status === "NOT_APPLICABLE") {
    const question = all.find((item) => item.id === id);
    return question === undefined || !followUpNeeded(question, answers);
  }
  if (latest.value.trim() === "") return false;
  const question = all.find((item) => item.id === id);
  if (id === "Q-14a" && latest.status === "SKIPPED" && question !== undefined && followUpNeeded(question, answers)) {
    return false;
  }
  // A skip stored before Q-02 is not a finished answer once the business name is needed.
  if (id === "Q-01a" && latest.status === "SKIPPED" && skippedBefore(answers, "Q-01a", "Q-02")) {
    const followUp = question ?? all.find((item) => item.id === "Q-01a");
    if (followUp !== undefined && followUpNeeded(followUp, answers)) return false;
  }
  return true;
}

function skippedBefore(answers: readonly AnswerRecord[], id: string, dependencyId: string): boolean {
  let skipAt = -1;
  let dependencyAt = -1;
  for (let index = 0; index < answers.length; index += 1) {
    const answer = answers[index];
    if (answer === undefined) continue;
    if (answer.id === id && answer.status === "SKIPPED") skipAt = index;
    if (answer.id === dependencyId && answer.value.trim() !== "") dependencyAt = index;
  }
  return skipAt >= 0 && dependencyAt > skipAt;
}

function resolveTreePath(projectDir: string): string {
  return interviewTreeFileFor(projectDir);
}

function loadInterview(filePath: string): { answers: AnswerRecord[]; pushedIds: PushedCount[] } {
  const raw = readUtf8Cached(filePath);
  if (raw === null) return { answers: [], pushedIds: [] };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new InterviewError("corrupt-answers", "interview.json is not valid JSON.");
  }
  if (Array.isArray(value)) {
    return {
      answers: value.map((item, index) => parseAnswer(item, index)),
      pushedIds: [],
    };
  }
  if (!isRecord(value) || value.version !== 1) {
    throw new InterviewError(
      "corrupt-answers",
      "interview.json must be an array of answers or version 1.",
    );
  }
  if (!Array.isArray(value.answers)) {
    throw new InterviewError("corrupt-answers", "interview.json answers must be an array.");
  }
  if (typeof value.cursor !== "number" || !Number.isInteger(value.cursor) || value.cursor < 0) {
    throw new InterviewError(
      "corrupt-answers",
      "interview.json cursor must be a non-negative integer.",
    );
  }
  return {
    answers: value.answers.map((item, index) => parseAnswer(item, index)),
    pushedIds: parsePushedIds(value.pushedIds),
  };
}

function parsePushedIds(value: unknown): PushedCount[] {
  if (!Array.isArray(value)) {
    throw new InterviewError("corrupt-answers", "interview.json pushedIds must be an array.");
  }
  const seen = new Set<string>();
  const pushed: PushedCount[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    if (!isRecord(item)) {
      throw new InterviewError(
        "corrupt-answers",
        `interview.json pushedIds item ${index + 1} is not a count.`,
      );
    }
    const { id, count } = item;
    if (typeof id !== "string" || id.trim() === "") {
      throw new InterviewError(
        "corrupt-answers",
        `interview.json pushedIds item ${index + 1} is missing an id.`,
      );
    }
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1) {
      throw new InterviewError(
        "corrupt-answers",
        `interview.json pushedIds item ${index + 1} has an invalid count.`,
      );
    }
    if (seen.has(id)) {
      throw new InterviewError("corrupt-answers", `interview.json pushedIds repeats ${id}.`);
    }
    seen.add(id);
    pushed.push({ id, count });
  }
  return pushed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function bumpCopy(pushed: readonly PushedCount[], id: string): PushedCount[] {
  const next = pushed.map((item) => ({ id: item.id, count: item.count }));
  const found = next.find((item) => item.id === id);
  if (found !== undefined) {
    found.count += 1;
    return next;
  }
  next.push({ id, count: 1 });
  return next;
}

function parseAnswer(item: unknown, index: number): AnswerRecord {
  if (typeof item !== "object" || item === null || Array.isArray(item)) {
    throw new InterviewError(
      "corrupt-answers",
      `interview.json item ${index + 1} is not an answer.`,
    );
  }
  const record = item as Record<string, unknown>;
  const { id, status, value } = record;
  if (typeof id !== "string" || id.trim() === "") {
    throw new InterviewError(
      "corrupt-answers",
      `interview.json item ${index + 1} is missing an id.`,
    );
  }
  if (typeof status !== "string" || !isAnswerStatus(status)) {
    throw new InterviewError(
      "corrupt-answers",
      `interview.json item ${index + 1} has an unknown status.`,
    );
  }
  if (typeof value !== "string") {
    throw new InterviewError(
      "corrupt-answers",
      `interview.json item ${index + 1} is missing a value.`,
    );
  }
  return { id, status, value };
}

function isAnswerStatus(value: string): value is AnswerRecord["status"] {
  return ANSWER_STATUSES.some((status) => status === value);
}

/**
 * Both files share one state lock. Temps are written first, then answers
 * are renamed, then state. saveState takes the same lock, so calling it
 * here would deadlock on STATE.md.lock. The heading document matches state.ts.
 */
async function persistPair(
  projectDir: string,
  answers: readonly AnswerRecord[],
  cursor: number,
  pushedIds: readonly PushedCount[],
  promptId: string,
  clock: () => Date,
  nextQuestion: Question | null,
  adaptiveTree: boolean,
): Promise<void> {
  const dir = path.join(projectDir, ".hitchhiker");
  const answersPath = path.join(dir, "interview.json");
  const stateFile = path.join(dir, "STATE.md");
  await withStateLock(projectDir, async () => {
    const state = mergeState(loadState(projectDir), promptId, clock().toISOString(), nextQuestion, adaptiveTree);
    const answersTemp = tempSibling(answersPath);
    const stateTemp = tempSibling(stateFile);
    await withExclusiveFile(answersPath, () =>
      withExclusiveFile(stateFile, async () => {
        await writeClosedTemp(answersTemp, renderInterview(answers, cursor, pushedIds));
        try {
          await writeClosedTemp(stateTemp, renderState(state));
        } catch (error) {
          await unlink(answersTemp).catch(() => undefined);
          throw error;
        }
        try {
          await renameReplacing(answersTemp, answersPath);
        } catch (error) {
          await unlink(answersTemp).catch(() => undefined);
          await unlink(stateTemp).catch(() => undefined);
          throw error;
        }
        try {
          await renameReplacing(stateTemp, stateFile);
        } catch (error) {
          await unlink(stateTemp).catch(() => undefined);
          throw error;
        }
      }),
    );
  });
}

function mergeState(
  existing: GuideState | null,
  promptId: string,
  updatedAt: string,
  nextQuestion: Question | null,
  adaptiveTree: boolean,
): GuideState {
  const nextAction =
    nextQuestion === null
      ? adaptiveTree
        ? INTERVIEW_NEXT_ACTION
        : "Approve the Site Brief."
      : `Answer ${nextQuestion.id}.`;
  if (existing === null) {
    return {
      phase: "Don't Panic",
      slice: "The Guide",
      promptId,
      lastGoodCommit: "",
      blockers: [],
      nextAction,
      updatedAt,
    };
  }
  return {
    phase: existing.phase,
    slice: existing.slice,
    promptId,
    lastGoodCommit: existing.lastGoodCommit,
    blockers: [...existing.blockers],
    nextAction,
    updatedAt,
  };
}

function renderInterview(
  answers: readonly AnswerRecord[],
  cursor: number,
  pushedIds: readonly PushedCount[],
): string {
  const file = {
    version: 1,
    answers,
    cursor,
    pushedIds: pushedIds.map((item) => ({ id: item.id, count: item.count })),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

function section(heading: string, body: string): string {
  return `## ${heading}\n\n${body}\n\n`;
}

function renderState(state: GuideState): string {
  const blockers = state.blockers.map((item) => `- ${item}`).join("\n");
  return (
    "# Guide state\n\n" +
    section("Phase", state.phase) +
    section("Slice", state.slice) +
    section("Prompt id", state.promptId) +
    section("Last good commit", state.lastGoodCommit) +
    section("Blockers", blockers) +
    section("Next action", state.nextAction) +
    section("Updated at", state.updatedAt)
  );
}

function tempSibling(targetPath: string): string {
  return path.join(
    path.dirname(targetPath),
    `${path.basename(targetPath)}.tmp-${process.pid}`,
  );
}
