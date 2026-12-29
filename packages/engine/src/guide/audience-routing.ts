/**
 * Q-05a chooses one shared visitor path or a separate path for each group.
 * A split produces two entry actions and the destinations they open.
 */

export interface AudienceEntry {
  group: string;
  action: string;
  href: string;
}

export interface AudienceRouting {
  mode: "shared" | "separate";
  entries: AudienceEntry[];
}

export function audienceRoutingFromAnswers(
  answers: ReadonlyArray<{ id: string; value: string; status?: string }>,
): AudienceRouting {
  const choice = latest(answers, "Q-05a").toLowerCase();
  const visitors = `${latest(answers, "Q-05")} ${latest(answers, "Q-02")}`;
  if (!/\b(?:own path|separate|each group)\b/.test(choice) || /\bshared\b/.test(choice)) {
    return { mode: "shared", entries: [{ group: "Visitors", action: "Continue", href: "/" }] };
  }
  const farmers = /\bfarmers?\b/i.test(visitors);
  const expats = /\bexpats?\b/i.test(visitors);
  if (farmers && expats) {
    return {
      mode: "separate",
      entries: [
        { group: "Expats", action: "Find listings", href: "/listings" },
        { group: "Farmers", action: "Post a listing", href: "/post" },
      ],
    };
  }
  return {
    mode: "separate",
    entries: [
      { group: "First group", action: "Find listings", href: "/listings" },
      { group: "Second group", action: "Post a listing", href: "/post" },
    ],
  };
}

export function audienceRoutingSentence(routing: AudienceRouting): string {
  if (routing.mode === "shared") return "One shared path.";
  return `Separate paths. ${routing.entries.map((entry) => `${entry.group}: ${entry.action} opens ${entry.href}`).join(". ")}.`;
}

function latest(answers: ReadonlyArray<{ id: string; value: string }>, id: string): string {
  let value = "";
  for (const answer of answers) {
    if (answer.id === id) value = answer.value;
  }
  return value.trim();
}
