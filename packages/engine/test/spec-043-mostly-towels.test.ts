/**
 * Mostly Towels walk with stored answers. Motion, video, and the built
 * media plan stay in step from the first stored choice to the film slot.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { deterministicBrief } from "../src/guide/brief-loop.ts";
import type { Facts } from "../src/guide/schemas.ts";
import { interviewSummary } from "../src/guide/interview-summary.ts";
import { mediaPlanFromAnswers } from "../src/spec/media-plan.ts";
import { writeSectionStillPlan } from "../src/spec/section-stills.ts";
import { writeAccountsSite } from "../src/accounts/site.ts";
import { checkAccountsPublish } from "../src/accounts/publish-check.ts";
import { removeTempDir } from "./remove-temp.ts";

const TOWELS: Facts["answers"] = [
  { id: "Q-01", value: "Mostly Towels", status: "ANSWERED" },
  { id: "Q-02", value: "A shop that sells cotton towels for the home.", status: "ANSWERED" },
  { id: "Q-10", value: "A catalog visitors can browse. No accounts.", status: "ANSWERED" },
  { id: "Q-21", value: "Gentle fade", status: "ANSWERED" },
  { id: "Q-22", value: "Make videos with Grok Imagine", status: "ANSWERED" },
  { id: "Q-22a", value: "Folded towels in morning light", status: "ANSWERED" },
];

test("Mostly Towels answers reach the brief, the film slot, and the summary", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-towels-043-"));
  try {
    const facts: Facts = { answers: TOWELS, uploads: [], crawlNotes: [] };
    const brief = deterministicBrief(facts, "en");
    assert.match(brief.session, /Mostly Towels/);
    assert.match(brief.motion, /Gentle fade/);
    assert.match(brief.imagery, /Grok Imagine/);
    assert.match(brief.imagery, /morning light/);
    const plan = mediaPlanFromAnswers(TOWELS);
    assert.equal(plan.filmSlot, true);
    assert.equal(plan.imagineJobs, true);
    const stills = writeSectionStillPlan(
      dir,
      `# Site Brief\n\n## Motion\n\n${brief.motion}\n\n## Imagery\n\n${brief.imagery}\n`,
      TOWELS,
      [{ id: "home", title: "Home", route: "/", sections: ["hero"], contentSources: [] }],
    );
    assert.equal(stills.videos.length, 1);
    const summary = interviewSummary(TOWELS);
    assert.match(summary.text, /Gentle fade/);
    assert.match(summary.text, /Grok Imagine/);
    const accounts = writeAccountsSite(dir, TOWELS, brief.features);
    assert.equal(accounts.written, false);
    const publish = await checkAccountsPublish(dir, TOWELS, brief.features);
    assert.equal(publish.needed, false);
    const slots = readFileSync(path.join(dir, ".hitchhiker", "assets", "slots.json"), "utf8");
    assert.match(slots, /hero-film/);
  } finally {
    removeTempDir(dir);
  }
});
