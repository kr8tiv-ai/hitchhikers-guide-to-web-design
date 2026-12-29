/**
 * Slice S3. After the legal pages question, ask separately whether the site
 * must not say anything, and send that answer to SITE-BRIEF.md#limits.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { deterministicBrief, loadTree, openInterview, renderSiteBrief } from "../src/index.ts";
import { idsFor } from "../src/guide/answer-ids.ts";
import { BUILDER_INPUTS } from "../src/guide/builder-inputs.ts";
import { removeTempDir } from "./remove-temp.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const treeFile = path.join(repoRoot, "interview", "tree.yaml");
const LIMIT = "Do not invent contact details.";

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-feedback-s3-"));
}

async function walkUntil(session: Awaited<ReturnType<typeof openInterview>>, id: string): Promise<void> {
  for (let step = 0; step < 80; step += 1) {
    const question = session.next();
    if (question === null) break;
    if (question.id === id) return;
    await session.command({ type: "skip" });
  }
  assert.fail(`${id} was not asked`);
}

test("Q-24a is the follow-up after Q-24 and keeps the legal page buttons", () => {
  const all = loadTree(treeFile);
  const legal = all.find((question) => question.id === "Q-24");
  const limits = all.find((question) => question.id === "Q-24a");
  assert.ok(legal);
  assert.ok(limits);
  const legalAt = all.findIndex((question) => question.id === "Q-24");
  const limitsAt = all.findIndex((question) => question.id === "Q-24a");
  assert.equal(limitsAt, legalAt + 1);
  assert.equal(limits.followUpOf, "Q-24");
  assert.equal(limits.base, false);
  assert.equal(limits.ask, "Is there anything the site must not say?");
  assert.equal(limits.skipDefault, "Nothing the site must not say.");
  assert.deepEqual(limits.writes, ["SITE-BRIEF.md#limits"]);
  assert.deepEqual(legal.buttons, ["Privacy", "Terms", "Cookies", "Disclaimer"]);
  assert.deepEqual(legal.preselected, ["Privacy", "Terms"]);
  assert.deepEqual(idsFor("Q-24a"), ["Q-24a"]);
  assert.deepEqual(BUILDER_INPUTS["Q-24a"], ["SITE-BRIEF.md#limits"]);
});

test("after Q-24 the next question asks what the site must not say, and Skip is available", async () => {
  const dir = tempDir();
  try {
    const session = await openInterview(dir, "standard");
    await walkUntil(session, "Q-24");
    const legal = session.next();
    assert.equal(legal?.id, "Q-24");
    assert.deepEqual(legal?.buttons, ["Privacy", "Terms", "Cookies", "Disclaimer"]);
    assert.deepEqual(legal?.preselected, ["Privacy", "Terms"]);
    await session.command({ type: "answer", text: "Privacy, Terms" });
    const next = session.next();
    assert.equal(next?.id, "Q-24a");
    assert.equal(next?.ask, "Is there anything the site must not say?");
    const skipped = await session.command({ type: "skip" });
    assert.equal(skipped?.id, "Q-24a");
    assert.equal(skipped?.status, "SKIPPED");
    assert.equal(skipped?.value, "Nothing the site must not say.");
  } finally {
    removeTempDir(dir);
  }
});

test("the Q-24a answer stays apart from the legal pages and maps to SITE-BRIEF.md#limits", async () => {
  const dir = tempDir();
  try {
    const session = await openInterview(dir, "standard");
    await walkUntil(session, "Q-24");
    await session.command({ type: "answer", text: "Privacy, Terms" });
    assert.equal(session.next()?.id, "Q-24a");
    const stored = await session.command({ type: "answer", text: LIMIT });
    assert.equal(stored?.id, "Q-24a");
    assert.equal(stored?.status, "ANSWERED");
    assert.equal(stored?.value, LIMIT);
    const saved = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "interview.json"), "utf8")) as {
      answers: Array<{ id: string; value: string; status?: string }>;
    };
    const legal = saved.answers.find((answer) => answer.id === "Q-24")?.value ?? "";
    const limits = saved.answers.find((answer) => answer.id === "Q-24a")?.value ?? "";
    assert.match(legal, /Privacy/);
    assert.match(legal, /Terms/);
    assert.equal(legal.includes(LIMIT), false);
    assert.equal(limits, LIMIT);
    assert.equal(BUILDER_INPUTS["Q-24a"]?.[0], "SITE-BRIEF.md#limits");
    const brief = deterministicBrief(
      {
        answers: saved.answers.map((answer) => ({ id: answer.id, value: answer.value, status: answer.status })),
        uploads: [],
        crawlNotes: [],
      },
      "en",
    );
    const markdown = renderSiteBrief(brief);
    assert.match(markdown, /## Limits/);
    assert.match(brief.limits, /Do not invent contact details/);
    assert.match(markdown, /Do not invent contact details/);
  } finally {
    removeTempDir(dir);
  }
});
