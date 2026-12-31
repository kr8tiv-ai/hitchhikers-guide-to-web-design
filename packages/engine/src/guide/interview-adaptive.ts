/**
 * Adaptive interview: skip a question when an earlier answer already covered it,
 * and offer a follow-up only when the parent answer needs one.
 */

import type { Question } from "../tree.ts";
import { BASE_QUESTION_IDS, latestText } from "./answer-ids.ts";

export interface AdaptiveAnswer {
  id: string;
  status?: string;
  value?: string;
  text?: string;
  assumed?: boolean;
}

export function baseQuestionIds(): string[] {
  return [...BASE_QUESTION_IDS];
}

function textOf(answers: readonly AdaptiveAnswer[], id: string): string {
  return latestText(answers, id);
}

function filled(answers: readonly AdaptiveAnswer[], id: string): boolean {
  return textOf(answers, id) !== "";
}

function answeredFollowUp(answers: readonly AdaptiveAnswer[], id: string): boolean {
  let status = "";
  let text = "";
  for (const answer of answers) {
    if (answer.id !== id) continue;
    status = answer.status ?? "";
    text = (answer.value ?? answer.text ?? "").trim();
  }
  if (text === "") return false;
  return status !== "SKIPPED" && status !== "NOT_APPLICABLE";
}

function lower(answers: readonly AdaptiveAnswer[], id: string): string {
  return textOf(answers, id).toLowerCase();
}

function namesAudience(text: string): boolean {
  return /\b(?:for|farmers?|expats?|visitors?|customers?|neighbors?|neighbours?|people|buyers?|sellers?|clients?|patients?|students?|parents?|guests?)\b/i.test(
    text,
  );
}

function statesDifference(text: string): boolean {
  return /\b(?:different|unlike|only|instead|direct|themselves|no one else|nobody else)\b/i.test(text);
}

function namesSuccess(text: string): boolean {
  return /\b(?:success|inquir(?:y|ies)|proud|understand the offer|what would make)\b/i.test(text);
}

function namesFeatures(text: string): boolean {
  return /\b(?:accounts?|sign[- ]?in|listings?|uploads?|search|filters?|map|payments?)\b/i.test(text);
}

function hasLogo(text: string): boolean {
  if (/\b(?:no logo|starting from nothing|do not have a logo)\b/i.test(text)) return false;
  return /\b(?:i have a logo|logo)\b/i.test(text);
}

function hasColors(text: string): boolean {
  return /\b(?:i have colors|i have colours|brand colors|brand colours)\b/i.test(text);
}

function hasFonts(text: string): boolean {
  return /\b(?:brand guide|fonts?)\b/i.test(text) && !/\b(?:no fonts?|should we pick)\b/i.test(text);
}

function uploadedContent(text: string): boolean {
  return /\b(?:i have photos|i have videos|photos or videos|uploaded)\b/i.test(text);
}

function uploadedText(text: string): boolean {
  return /\b(?:^text\b|, text\b|i have (?:some |all )?text|words for the site)\b/i.test(text);
}

function wantsBlog(text: string): boolean {
  const value = text.trim().toLowerCase();
  if (value === "" || /^(?:no|nope|not sure)\b/.test(value)) return false;
  return /^(?:yes|yep)\b/.test(value) || /\bblog\b/.test(value);
}

function wantsVideo(text: string): boolean {
  if (/photos only|no video/i.test(text)) return false;
  return /grok imagine|upload my own|video/i.test(text);
}

function moreThanOneLanguage(text: string): boolean {
  const value = text.toLowerCase();
  const named = ["english", "spanish", "french", "portuguese"].filter((lang) => value.includes(lang));
  if (named.length > 1) return true;
  if (/\banother language\b/.test(value) && named.length >= 1) return true;
  return /,| and /.test(value) && named.length !== 1;
}

function twoGroups(text: string): boolean {
  const value = text.toLowerCase();
  const groups = ["farmer", "expat", "buyer", "seller", "parent", "student"].filter((word) => value.includes(word));
  if (groups.length >= 2) return true;
  return /\band\b/.test(value) && namesAudience(value);
}

function personName(text: string): boolean {
  const words = text.trim().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0 || words.length > 3) return false;
  if (/\b(?:inc|ltd|llc|studio|shop|farm|directa|market)\b/i.test(text)) return false;
  return words.every((word) => /^[A-Z][a-z'’-]+$/.test(word));
}

function sloganOnly(text: string): boolean {
  const words = text.trim().split(/\s+/).filter((word) => word !== "");
  return words.length > 0 && words.length <= 5 && !/[.!?]/.test(text) && !statesDifference(text);
}

function neitherPick(text: string): boolean {
  return /\bneither\b/i.test(text);
}

function neitherCount(answers: readonly AdaptiveAnswer[]): number {
  let count = 0;
  for (const answer of answers) {
    if (answer.id !== "Q-14") continue;
    const text = (answer.value ?? answer.text ?? "").trim();
    if (neitherPick(text)) count += 1;
  }
  return count;
}

/** True when taste finding still needs the second Neither before the follow-up. */
export function tasteRoundStillOpen(answers: readonly AdaptiveAnswer[]): boolean {
  if (answeredFollowUp(answers, "Q-14a")) return false;
  const latest = textOf(answers, "Q-14");
  return neitherPick(latest) && neitherCount(answers) < 2;
}

function clearStyle(answers: readonly AdaptiveAnswer[]): boolean {
  const taste = lower(answers, "Q-14");
  const refs = lower(answers, "Q-04") + " " + lower(answers, "Q-18");
  return taste !== "" && !/skip/.test(taste) && /https?:|love|reference|site/.test(refs);
}

/** True when this follow-up should be asked for the answers so far. */
export function followUpNeeded(question: Question, answers: readonly AdaptiveAnswer[]): boolean {
  const parent = question.followUpOf ?? "";
  if (parent === "") return question.base !== false;
  if (!filled(answers, parent) && parent !== "Q-14") return false;
  if (question.id === "Q-01a") {
    const name = textOf(answers, "Q-01");
    const what = textOf(answers, "Q-02");
    return personName(name) && /\b(?:business|company|shop|studio|farm|market)\b/i.test(what);
  }
  if (question.id === "Q-03a") return sloganOnly(textOf(answers, "Q-03"));
  if (question.id === "Q-04a") return !hasLogo(textOf(answers, "Q-04"));
  if (question.id === "Q-05a") return twoGroups(textOf(answers, "Q-05") || textOf(answers, "Q-02"));
  if (question.id === "Q-06a") {
    const action = textOf(answers, "Q-06");
    return /\b(?:and|also|marketplace|listing)\b/i.test(action) || /\blistings?\b/i.test(textOf(answers, "Q-02"));
  }
  if (question.id === "Q-11a") return wantsBlog(textOf(answers, "Q-11"));
  if (question.id === "Q-12a") return moreThanOneLanguage(textOf(answers, "Q-12"));
  if (question.id === "Q-14a") return neitherCount(answers) >= 2;
  if (question.id === "Q-22a") return wantsVideo(textOf(answers, "Q-22"));
  return true;
}

/** True when an earlier answer already covered this base question. */
export function coveredByEarlier(question: Question, answers: readonly AdaptiveAnswer[]): boolean {
  const id = question.id;
  if (id === "Q-03") return statesDifference(textOf(answers, "Q-02"));
  if (id === "Q-05") return namesAudience(textOf(answers, "Q-02"));
  if (id === "Q-08") return false;
  if (id === "Q-13") return uploadedContent(textOf(answers, "Q-04"));
  if (id === "Q-14") return clearStyle(answers);
  if (id === "Q-15") return clearStyle(answers) && textOf(answers, "Q-03") !== "";
  if (id === "Q-16") return /\b(?:light|dark|moody|airy|paper)\b/i.test(textOf(answers, "Q-14"));
  if (id === "Q-17") return hasColors(textOf(answers, "Q-04"));
  if (id === "Q-18") return /\blove\b/i.test(textOf(answers, "Q-04")) && /gallery is not needed/i.test(textOf(answers, "Q-04"));
  if (id === "Q-19") return hasFonts(textOf(answers, "Q-04"));
  if (id === "Q-20") return /\b(?:remember|screenshot|moment|opening)\b/i.test(textOf(answers, "Q-07"));
  if (id === "Q-23") return uploadedText(textOf(answers, "Q-13"));
  return false;
}

export function confirmAskFor(question: Question, answers: readonly AdaptiveAnswer[]): string | null {
  if (question.id === "Q-10" && namesFeatures(textOf(answers, "Q-07"))) {
    return `You already named these needs (${short(textOf(answers, "Q-07"))}). Keep that, or change it?`;
  }
  if (question.id === "Q-13" && uploadedContent(textOf(answers, "Q-04"))) {
    return `You already added content (${short(textOf(answers, "Q-04"))}). Keep that, or change it?`;
  }
  if (question.id === "Q-23" && uploadedText(textOf(answers, "Q-13"))) {
    return "You already added the text. Keep that, or change it?";
  }
  if (question.id === "Q-08") {
    const action = textOf(answers, "Q-06") || textOf(answers, "Q-07");
    if (action !== "" && !namesSuccess(action)) {
      return `The visit asks people to ${short(action)}. What would make this site a success for you?`;
    }
  }
  return null;
}

function short(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 120 ? `${flat.slice(0, 117)}...` : flat;
}

function uniqueButtons(labels: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const label of labels) {
    const clean = label.replace(/\s+/g, " ").trim();
    if (clean === "" || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
  }
  return out;
}

function visitorButtons(text: string): string[] {
  const found: string[] = [];
  const pairs: Array<[RegExp, string]> = [
    [/\bfarmers?\b/i, "Farmers"],
    [/\bexpats?\b/i, "Expats"],
    [/\bbuyers?\b/i, "Buyers"],
    [/\bsellers?\b/i, "Sellers"],
    [/\bneighbors?\b|\bneighbours?\b/i, "Neighbors"],
    [/\bcustomers?\b/i, "Customers"],
    [/\bstudents?\b/i, "Students"],
    [/\bparents?\b/i, "Parents"],
    [/\bpatients?\b/i, "Patients"],
    [/\bguests?\b/i, "Guests"],
  ];
  for (const [pattern, label] of pairs) {
    if (pattern.test(text)) found.push(label);
  }
  if (found.length >= 2) found.push("Both groups");
  return found;
}

function actionButtons(answers: readonly AdaptiveAnswer[]): string[] {
  const blob = `${textOf(answers, "Q-02")} ${textOf(answers, "Q-05")} ${textOf(answers, "Q-07")}`;
  const found: string[] = [];
  if (/\blistings?\b/i.test(blob)) found.push("Browse listings", "Post a listing", "Contact a seller");
  if (/\bbook/i.test(blob)) found.push("Book");
  if (/\bbuy|shop|order\b/i.test(blob)) found.push("Buy");
  if (/\bread|guide|article\b/i.test(blob)) found.push("Read");
  if (/\bcontact|inquir/i.test(blob)) found.push("Contact");
  if (/\bsign up|subscribe\b/i.test(blob)) found.push("Sign up");
  if (found.length === 0) return ["Contact", "Book", "Buy", "Sign up", "Post a listing", "Browse", "Read", "Something else"];
  found.push("Something else");
  return uniqueButtons(found);
}

function pageButtons(answers: readonly AdaptiveAnswer[]): string[] {
  const blob = `${textOf(answers, "Q-02")} ${textOf(answers, "Q-06")} ${textOf(answers, "Q-07")} ${textOf(answers, "Q-10")} ${textOf(answers, "Q-11")}`;
  const found = ["Home"];
  if (/\blistings?\b/i.test(blob)) found.push("Listings");
  if (/\bhow it works\b/i.test(blob)) found.push("How it works");
  if (wantsBlog(textOf(answers, "Q-11")) || /\bblog\b/i.test(blob)) found.push("Blog");
  if (/\baccounts?|sign[- ]?in\b/i.test(blob)) found.push("Sign in");
  found.push("About", "Contact", "Add a page");
  return uniqueButtons(found);
}

/** Buttons drawn from earlier answers. Null means keep the tree buttons. */
export function suggestedButtons(question: Question, answers: readonly AdaptiveAnswer[]): string[] | null {
  if (question.id === "Q-05") {
    const buttons = visitorButtons(textOf(answers, "Q-02"));
    return buttons.length === 0 ? null : buttons;
  }
  if (question.id === "Q-06") return actionButtons(answers);
  if (question.id === "Q-09") return pageButtons(answers);
  return null;
}

/** Questions the person still sees, in tree order. */
export function adaptiveOffer(questions: readonly Question[], answers: readonly AdaptiveAnswer[]): Question[] {
  const shown: Question[] = [];
  for (const question of questions) {
    if (question.surface === "default") continue;
    if (question.followUpOf !== undefined && question.followUpOf !== "") {
      if (!followUpNeeded(question, answers)) continue;
      shown.push(question);
      continue;
    }
    if (coveredByEarlier(question, answers)) {
      const confirm = confirmAskFor(question, answers);
      if (confirm !== null) shown.push({ ...question, ask: confirm });
      continue;
    }
    const confirm = confirmAskFor(question, answers);
    if (confirm !== null) shown.push({ ...question, ask: confirm });
    else shown.push(question);
  }
  return shown;
}

/** Stored skip rows for questions the walk no longer asks. */
export function coveredSkipRows(
  questions: readonly Question[],
  answers: readonly AdaptiveAnswer[],
): Array<{ id: string; status: "SKIPPED"; value: string }> {
  const offered = new Set(adaptiveOffer(questions, answers).map((question) => question.id));
  const rows: Array<{ id: string; status: "SKIPPED"; value: string }> = [];
  const have = new Set(answers.map((answer) => answer.id));
  for (const question of questions) {
    if (question.surface === "default") continue;
    if (offered.has(question.id) || have.has(question.id)) continue;
    if (question.followUpOf !== undefined && question.followUpOf !== "") {
      if (question.id === "Q-14a" && tasteRoundStillOpen(answers)) continue;
      // Q-01a depends on Q-02. Do not store a skip before that answer exists.
      if (question.id === "Q-01a" && !filled(answers, "Q-02")) continue;
      if (filled(answers, question.followUpOf) && !followUpNeeded(question, answers)) {
        const kept = question.id === "Q-04a" ? textOf(answers, "Q-04") : "";
        rows.push({ id: question.id, status: "SKIPPED", value: kept === "" ? question.skipDefault : kept });
      }
      continue;
    }
    if (coveredByEarlier(question, answers)) {
      const from =
        question.id === "Q-05"
          ? textOf(answers, "Q-02")
          : question.id === "Q-08"
            ? textOf(answers, "Q-06") || textOf(answers, "Q-07")
            : question.skipDefault;
      rows.push({ id: question.id, status: "SKIPPED", value: from === "" ? question.skipDefault : from });
    }
  }
  return rows;
}
