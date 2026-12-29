/**
 * New interview ids, plus the older DP ids that existing projects still store.
 * Lookups try the new id first, then the legacy ids.
 */

export const BASE_QUESTION_IDS = [
  "Q-01",
  "Q-02",
  "Q-03",
  "Q-04",
  "Q-05",
  "Q-06",
  "Q-07",
  "Q-08",
  "Q-09",
  "Q-10",
  "Q-11",
  "Q-12",
  "Q-13",
  "Q-14",
  "Q-15",
  "Q-16",
  "Q-17",
  "Q-18",
  "Q-19",
  "Q-20",
  "Q-21",
  "Q-22",
  "Q-23",
  "Q-24",
] as const;

export type BaseQuestionId = (typeof BASE_QUESTION_IDS)[number];

/** New id to the older ids that meant the same thing. */
export const LEGACY_IDS: Readonly<Record<string, readonly string[]>> = {
  "Q-01": [],
  "Q-02": ["DP-2.1", "DP-1.7"],
  "Q-03": ["DP-2.7"],
  "Q-04": ["DP-0.4", "DP-0.2"],
  "Q-04a": ["DP-1.1"],
  "Q-05": ["DP-2.6"],
  "Q-06": ["DP-2.2", "DP-3.1"],
  "Q-07": ["DP-2.5"],
  "Q-08": ["DP-2.4"],
  "Q-09": ["DP-2.8"],
  "Q-10": ["DP-3.7", "DP-3.1", "DP-3.2", "DP-3.3"],
  "Q-11": ["DP-3.5", "DP-4.3"],
  "Q-11a": ["DP-8.3"],
  "Q-12": ["DP-3.9"],
  "Q-13": ["DP-3.6", "DP-8.2"],
  "Q-14": ["DP-1.4"],
  "Q-15": ["DP-5.3", "DP-1.6"],
  "Q-16": ["DP-5.5"],
  "Q-17": ["DP-1.2"],
  "Q-18": ["DP-5.1", "DP-5.2"],
  "Q-19": ["DP-1.5"],
  "Q-20": ["DP-5.4"],
  "Q-21": ["DP-6.1", "DP-6.2"],
  "Q-22": ["DP-5.6", "DP-7.3", "DP-3.6"],
  "Q-23": ["DP-8.1"],
  "Q-24": ["DP-8.4", "DP-9.2", "DP-9.5"],
  "Q-24a": [],
};

const LEGACY_TO_NEW = new Map<string, string>();
for (const [next, olds] of Object.entries(LEGACY_IDS)) {
  for (const old of olds) {
    if (!LEGACY_TO_NEW.has(old)) LEGACY_TO_NEW.set(old, next);
  }
}

export function canonicalQuestionId(id: string): string {
  return LEGACY_TO_NEW.get(id) ?? id;
}

export function idsFor(id: string): string[] {
  const legacy = LEGACY_IDS[id];
  if (legacy !== undefined) return [id, ...legacy];
  const canonical = canonicalQuestionId(id);
  if (canonical !== id) return [id, canonical];
  return [id];
}

export function latestText(
  answers: ReadonlyArray<{ id: string; value?: string; text?: string }>,
  id: string,
): string {
  const wanted = new Set(idsFor(id));
  let found = "";
  for (const answer of answers) {
    if (!wanted.has(answer.id)) continue;
    const text = (answer.value ?? answer.text ?? "").trim();
    if (text !== "") found = text;
  }
  return found;
}

/** Latest record for a new id or any older id that meant the same thing. */
export function latestRecord<T extends { id: string }>(answers: readonly T[], id: string): T | undefined {
  const wanted = new Set(idsFor(id));
  let found: T | undefined;
  for (const answer of answers) {
    if (wanted.has(answer.id)) found = answer;
  }
  return found;
}

export function isBaseQuestionId(id: string): boolean {
  return /^Q-\d{2}$/.test(id);
}
