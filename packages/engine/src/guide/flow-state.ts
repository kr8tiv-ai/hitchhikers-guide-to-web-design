/**
 * Phase lock, resume, assumed labels, and destinations for the later
 * taste, gallery, logo, and section choices.
 */

import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BUILDER_INPUTS } from "./builder-inputs.ts";
import { BASE_QUESTION_IDS } from "./answer-ids.ts";

/** Taste, gallery, logo, and sections. Separate from the orchestrator step in flow.json. */
export const FLOW_REL = ".hitchhiker/design-flow.json";
const LEGACY_FLOW_REL = ".hitchhiker/flow.json";

export const FLOW_PHASES = ["connect", "project", "taste", "brand", "sections", "build", "publish"] as const;
export type FlowPhase = (typeof FLOW_PHASES)[number];

export interface FlowChoice {
  id: string;
  destination: string;
}

export const FLOW_CHOICES: readonly FlowChoice[] = [
  { id: "taste-left", destination: "SITE-BRIEF.md#vibe" },
  { id: "taste-right", destination: "SITE-BRIEF.md#vibe" },
  { id: "taste-both", destination: "SITE-BRIEF.md#vibe" },
  { id: "taste-neither", destination: "SITE-BRIEF.md#vibe" },
  { id: "taste-skip", destination: "SITE-BRIEF.md#vibe" },
  { id: "gallery-love", destination: "SITE-BRIEF.md#references" },
  { id: "gallery-not-for-me", destination: "SITE-BRIEF.md#references" },
  { id: "gallery-more", destination: "SITE-BRIEF.md#references" },
  { id: "gallery-skip", destination: "SITE-BRIEF.md#references" },
  { id: "gallery-continue", destination: "SITE-BRIEF.md#references" },
  { id: "logo-pick", destination: "SITE-BRIEF.md#logo" },
  { id: "logo-refine", destination: "SITE-BRIEF.md#logo" },
  { id: "logo-more", destination: "SITE-BRIEF.md#logo" },
  { id: "logo-upload", destination: "SITE-BRIEF.md#logo" },
  { id: "section-toggle", destination: "section lineup" },
  { id: "section-add", destination: "section lineup" },
  { id: "section-pick", destination: "section lineup" },
  { id: "section-more", destination: "section lineup" },
  { id: "section-change", destination: "section lineup" },
  { id: "transition-pick", destination: "section lineup" },
  { id: "transition-everywhere", destination: "section lineup" },
];

export interface AssumedField {
  id: string;
  label: string;
  value: string;
  assumed: boolean;
}

export interface FlowState {
  phase: FlowPhase;
  approved: FlowPhase[];
  stale: FlowPhase[];
  assumed: AssumedField[];
  chatStep: string;
}

export function emptyFlow(): FlowState {
  return { phase: "connect", approved: [], stale: [], assumed: [], chatStep: "connect" };
}

export function readFlow(projectDir: string): FlowState {
  const current = readFlowFile(path.join(projectDir, FLOW_REL));
  if (current !== null) return current;
  const legacy = readFlowFile(path.join(projectDir, LEGACY_FLOW_REL));
  return legacy ?? emptyFlow();
}

export function writeFlow(projectDir: string, state: FlowState): FlowState {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, FLOW_REL), `${JSON.stringify(state, null, 2)}\n`, "utf8");
  const legacy = path.join(projectDir, LEGACY_FLOW_REL);
  if (readFlowFile(legacy) !== null) unlinkSync(legacy);
  return state;
}

function readFlowFile(file: string): FlowState | null {
  if (!existsSync(file)) return null;
  try {
    return parseFlow(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return null;
  }
}

export function canStartPhase(state: FlowState, phase: FlowPhase): boolean {
  const index = FLOW_PHASES.indexOf(phase);
  if (index <= 0) return true;
  const previous = FLOW_PHASES[index - 1];
  return previous !== undefined && state.approved.includes(previous);
}

export function approvePhase(state: FlowState, phase: FlowPhase): FlowState {
  if (!canStartPhase(state, phase) && phase !== state.phase) return state;
  const approved = state.approved.includes(phase) ? state.approved : [...state.approved, phase];
  const next = FLOW_PHASES[FLOW_PHASES.indexOf(phase) + 1] ?? phase;
  return { ...state, approved, phase: next, chatStep: next, stale: state.stale.filter((item) => item !== phase) };
}

export function editEarlierPhase(state: FlowState, phase: FlowPhase): FlowState {
  const index = FLOW_PHASES.indexOf(phase);
  const later = FLOW_PHASES.filter((_, itemIndex) => itemIndex > index);
  const stale = [...new Set([...state.stale, ...later.filter((item) => state.approved.includes(item) || item === state.phase)])];
  return {
    ...state,
    phase,
    chatStep: phase,
    approved: state.approved.filter((item) => FLOW_PHASES.indexOf(item) < index),
    stale,
  };
}

export function resumeAgrees(state: FlowState, briefPhase: string, chatStep: string): boolean {
  return state.phase === briefPhase && state.chatStep === chatStep;
}

export function assumedLabel(field: AssumedField): string {
  return field.assumed ? `Assumed. ${field.value}` : field.value;
}

export function destinationsForInterview(): Array<{ id: string; destination: string }> {
  return BASE_QUESTION_IDS.map((id) => ({
    id,
    destination: (BUILDER_INPUTS[id] ?? [])[0] ?? "",
  }));
}

export function everyChoiceHasDestination(): boolean {
  const interview = destinationsForInterview();
  if (interview.some((row) => row.destination.trim() === "")) return false;
  return FLOW_CHOICES.every((row) => row.destination.trim() !== "");
}

function parseFlow(value: unknown): FlowState | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.phase !== "string" || !FLOW_PHASES.includes(record.phase as FlowPhase)) return null;
  return {
    phase: record.phase as FlowPhase,
    approved: Array.isArray(record.approved)
      ? record.approved.filter((item): item is FlowPhase => FLOW_PHASES.includes(item as FlowPhase))
      : [],
    stale: Array.isArray(record.stale)
      ? record.stale.filter((item): item is FlowPhase => FLOW_PHASES.includes(item as FlowPhase))
      : [],
    assumed: Array.isArray(record.assumed)
      ? record.assumed.flatMap((item) => {
          if (typeof item !== "object" || item === null) return [];
          const row = item as Record<string, unknown>;
          if (typeof row.id !== "string" || typeof row.value !== "string") return [];
          return [
            {
              id: row.id,
              label: typeof row.label === "string" ? row.label : row.id,
              value: row.value,
              assumed: row.assumed === true,
            },
          ];
        })
      : [],
    chatStep: typeof record.chatStep === "string" ? record.chatStep : String(record.phase),
  };
}
