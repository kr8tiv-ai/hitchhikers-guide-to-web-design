/**
 * One plain summary after the interview, and one next action.
 */

import { latestText } from "./answer-ids.ts";
import { accountsScopeFromAnswers } from "./accounts-scope.ts";

export const INTERVIEW_NEXT_ACTION = "Choose the sections of your site";

export interface InterviewSummary {
  text: string;
  nextAction: string;
  lines: Array<{ id: string; label: string; value: string }>;
}

const LINES: ReadonlyArray<{ id: string; label: string }> = [
  { id: "Q-01", label: "Name" },
  { id: "Q-02", label: "What it is" },
  { id: "Q-05", label: "Who it is for" },
  { id: "Q-06", label: "Main action" },
  { id: "Q-07", label: "The visit" },
  { id: "Q-09", label: "Pages" },
  { id: "Q-10", label: "What it must do" },
  { id: "Q-12", label: "Languages" },
  { id: "Q-15", label: "Personality" },
  { id: "Q-17", label: "Colors" },
  { id: "Q-21", label: "Motion" },
  { id: "Q-22", label: "Video" },
  { id: "Q-24", label: "Legal pages and hosting" },
];

export function interviewSummary(
  answers: ReadonlyArray<{ id: string; value?: string; text?: string; status?: string }>,
): InterviewSummary {
  const lines: InterviewSummary["lines"] = [];
  for (const item of LINES) {
    const value = latestText(answers, item.id);
    if (value === "") continue;
    lines.push({ id: item.id, label: item.label, value });
  }
  const scope = accountsScopeFromAnswers(answers);
  const body = lines.map((line) => `${line.label}: ${line.value}`).join("\n");
  const extra = scope.needed ? `\n${scope.line}` : "";
  return {
    text: `${body}${extra}`.trim(),
    nextAction: INTERVIEW_NEXT_ACTION,
    lines,
  };
}
