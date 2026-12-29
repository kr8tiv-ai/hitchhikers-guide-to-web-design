import type { AnswerRecord } from "./required.ts";
import type { Question } from "./tree.ts";

/**
 * Deterministic soft-answer check. The live model is a later prompt.
 * Matching is String indexOf on the first 500 characters, never a regular
 * expression, so the user text cannot force a ReDoS.
 * List phrases are used whole. A shorter word such as "fine" does not match
 * the phrase "it's fine".
 */

const INSPECT_CHARS = 500;

const GLOBAL_SOFT_PHRASES: readonly string[] = [
  "it's fine",
  "whatever",
  "you decide",
  "idk",
  "something modern",
  "make it pop",
];

/**
 * A calm question when the trimmed text contains a pushback_if phrase or a
 * global soft phrase. Null when it does not.
 */
export function pushbackFor(question: Question, text: string): string | null {
  const inspected = text.slice(0, INSPECT_CHARS);
  for (const phrase of question.pushbackIf ?? []) {
    const quoted = matchedSlice(inspected, phrase);
    if (quoted !== null) {
      return `You wrote "${quoted}". What is one concrete detail the site should use?`;
    }
  }
  const global = globalSoftSlice(inspected);
  if (global !== null) {
    return `You wrote "${global}". What is one concrete detail the site should use?`;
  }
  return null;
}

/**
 * A global soft phrase counts only when it is the substance of the answer.
 * "whatever" inside "privacy in terms or whatever else" is filler, not the answer.
 */
export function globalSoftSlice(text: string): string | null {
  const inspected = text.slice(0, INSPECT_CHARS);
  for (const phrase of GLOBAL_SOFT_PHRASES) {
    const quoted = matchedSlice(inspected, phrase);
    if (quoted === null) continue;
    if (softPhraseIsTheAnswer(inspected, phrase)) return quoted;
  }
  return null;
}

const SOFT_FILLER = new Set([
  "a",
  "an",
  "and",
  "could",
  "do",
  "for",
  "i",
  "it",
  "its",
  "it's",
  "just",
  "later",
  "me",
  "now",
  "of",
  "please",
  "really",
  "the",
  "to",
  "uh",
  "um",
  "we",
  "well",
  "you",
]);

function softPhraseIsTheAnswer(text: string, phrase: string): boolean {
  const normalized = text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[.?!,"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const needle = phrase.trim().toLowerCase().replace(/[\u2018\u2019]/g, "'");
  const at = normalized.indexOf(needle);
  if (at < 0) return false;
  const before = normalized.slice(0, at).trim();
  if (before === "") return true;
  const words = before.split(" ").filter((word) => word !== "");
  return words.every((word) => SOFT_FILLER.has(word) || /^(.)\1{3,}$/.test(word));
}

/**
 * Markdown the brief can show. Counts every status. Lists each non-empty
 * SOFT id and its value. The chrome has no exclamation mark.
 */
export function coverageReport(answers: readonly AnswerRecord[]): string {
  const counts = {
    answered: 0,
    suggested: 0,
    skipped: 0,
    soft: 0,
    imported: 0,
  };
  const softLines: string[] = [];
  for (const answer of answers) {
    if (answer.status === "ANSWERED") counts.answered += 1;
    else if (answer.status === "SUGGESTED") counts.suggested += 1;
    else if (answer.status === "SKIPPED") counts.skipped += 1;
    else if (answer.status === "SOFT") {
      counts.soft += 1;
      const value = answer.value.trim();
      if (value !== "") softLines.push(`- ${answer.id}: ${value}`);
    } else if (answer.status === "IMPORTED") counts.imported += 1;
  }
  const softBody = softLines.length === 0 ? "None." : softLines.join("\n");
  return [
    "# Coverage",
    "",
    `Answered: ${counts.answered}`,
    `Suggested: ${counts.suggested}`,
    `Skipped: ${counts.skipped}`,
    `Soft: ${counts.soft}`,
    `Imported: ${counts.imported}`,
    "",
    "## Soft",
    "",
    softBody,
    "",
  ].join("\n");
}

function matchedSlice(inspected: string, phrase: string): string | null {
  const needle = phrase.trim().toLowerCase();
  if (needle.length === 0) return null;
  const at = inspected.toLowerCase().indexOf(needle);
  if (at < 0) return null;
  return inspected.slice(at, at + needle.length);
}
