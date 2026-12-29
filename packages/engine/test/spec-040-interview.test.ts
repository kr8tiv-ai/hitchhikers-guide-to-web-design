/**
 * Spec 040: adaptive 24-question interview and brief wiring.
 * The standard walk asks the INTERVIEW-24 base questions, skips covered ones,
 * omits removed questions, and maps every answer into a named builder input.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BRIEF_SOURCES,
  deterministicBrief,
  loadTree,
  openInterview,
  questionsToAsk,
  readProjectDisplayName,
  syncAnswer,
} from "../src/index.ts";
import { adaptiveOffer, baseQuestionIds, followUpNeeded, suggestedButtons } from "../src/guide/interview-adaptive.ts";
import { derivedSiteName } from "../src/spec/design-outputs.ts";
import { brandKitFromAnswers } from "../src/brand/kit-from-interview.ts";
import { translateBrief } from "../src/spec/art-direction.ts";
import { accountsScopeFromAnswers, ACCOUNTS_SCOPE_LINE } from "../src/guide/accounts-scope.ts";
import { interviewSummary, INTERVIEW_NEXT_ACTION } from "../src/guide/interview-summary.ts";
import { markDependentsForReview, readAnswerReview } from "../src/guide/answer-review.ts";
import { BUILDER_INPUTS } from "../src/guide/builder-inputs.ts";
import type { Facts } from "../src/guide/schemas.ts";
import { removeTempDir } from "./remove-temp.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const treeFile = path.join(repoRoot, "interview", "tree.yaml");
const farmlandFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "farmland-answers.json");

const BASE_ASKS = [
  "What should we call this project or brand?",
  "In one or two sentences, what is it, and who is it for?",
  "What makes it different from others like it?",
  "Do you already have a logo, colors, photos, a site, or links I should look at?",
  "Who will visit the site?",
  "What is the one thing you most want a visitor to do?",
  "Walk me through a good visit, step by step. What do they see first, what do they do next, and where do they end up?",
  "What would make this site a success for you?",
  "Which pages do you picture? I can suggest a list from what you have said.",
  "Does the site need any of these: accounts or sign-in, listings people post, photo or video uploads, search or filters, a map, payments?",
  "Do you want a blog or news section?",
  "Which languages should the site be in?",
  "What content do you already have: text, photos, videos, reviews, or listings?",
  "Do you like this one or this one?",
  "If this brand were a person, how would it come across? Pick a few words.",
  "Should it feel dark and moody, bright and airy, or clean like paper?",
  "Are there colors you want, or should we suggest some?",
  "Here are real sites close to what you described. Mark the ones you love.",
  "Do you have fonts you like, or should we pick? Here are sample pairings.",
  "What is the one moment on the site you want people to remember?",
  "How should the site move?",
  "Where should video come from?",
  "Do you have the words for the site, or should the Guide write them for you to approve?",
  "Which legal pages do you need? And is there anything else, such as a web address you already own?",
] as const;

const REMOVED_ASK = [
  /deadline/i,
  /WCAG/i,
  /analytics/i,
  /how much are you OK spending/i,
  /hands-on are you/i,
  /how much time do you have/i,
  /sensitive to motion/i,
  /connect your X/i,
];

const SELLING = [
  /feel like your business/i,
  /how does your company speak/i,
  /what do you sell or give away/i,
  /calls, bookings, or sales a month/i,
  /do you sell products/i,
];

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-spec-040-"));
}

test("the standard tree asks the 24 INTERVIEW-24 base questions in order", () => {
  const all = loadTree(treeFile);
  const asked = questionsToAsk(all, "standard");
  const base = asked.filter((question) => question.base !== false && /^Q-\d{2}$/.test(question.id));
  assert.equal(base.length, 24);
  assert.deepEqual(
    base.map((question) => question.ask),
    [...BASE_ASKS],
  );
  assert.equal(base[0]?.ask, "What should we call this project or brand?");
  const nameAt = base.findIndex((question) => question.id === "Q-01");
  const whoAt = base.findIndex((question) => question.id === "Q-05");
  const actionAt = base.findIndex((question) => question.id === "Q-06");
  const visitAt = base.findIndex((question) => question.id === "Q-07");
  const brandAt = base.findIndex((question) => question.id === "Q-15");
  assert.ok(nameAt === 0);
  assert.ok(whoAt < brandAt);
  assert.ok(actionAt < brandAt);
  assert.ok(visitAt < brandAt);
});

test("removed questions are not asked, and defaults stay stored", () => {
  const all = loadTree(treeFile);
  const asked = questionsToAsk(all, "standard");
  const blob = asked.map((question) => `${question.ask}\n${question.why}`).join("\n");
  for (const pattern of REMOVED_ASK) {
    assert.equal(pattern.test(blob), false, String(pattern));
  }
  const defaults = all.filter((question) => question.surface === "default");
  const stored = defaults.map((question) => question.skipDefault).join("\n");
  assert.match(stored, /Ship as soon as the site is ready/);
  assert.match(stored, /WCAG 2\.2 AA/);
  assert.match(stored, /Private visitor counts stay off/);
  assert.match(stored, /Grok subscription/);
  assert.match(stored, /Reduced motion stays built in/);
});

test("questions that do not need a sale drop business-selling assumptions", () => {
  const asked = questionsToAsk(loadTree(treeFile), "standard");
  const blob = asked.map((question) => question.ask).join("\n");
  for (const pattern of SELLING) {
    assert.equal(pattern.test(blob), false, String(pattern));
  }
});

test("blog cadence is a follow-up, legal pages are buttons, video names Grok Imagine", () => {
  const all = loadTree(treeFile);
  const blog = all.find((question) => question.id === "Q-11");
  const cadence = all.find((question) => question.id === "Q-11a");
  const legal = all.find((question) => question.id === "Q-24");
  const video = all.find((question) => question.id === "Q-22");
  assert.ok(blog);
  assert.ok(cadence);
  assert.ok(legal);
  assert.ok(video);
  assert.equal(blog.ask, "Do you want a blog or news section?");
  assert.match(cadence.ask, /How often would you like to post, and what should it cover\?/);
  assert.equal(followUpNeeded(cadence, [{ id: "Q-11", text: "No", assumed: false }]), false);
  assert.equal(followUpNeeded(cadence, [{ id: "Q-11", text: "Yes", assumed: false }]), true);
  assert.deepEqual(legal.buttons, ["Privacy", "Terms", "Cookies", "Disclaimer"]);
  assert.deepEqual(legal.preselected, ["Privacy", "Terms"]);
  assert.deepEqual(video.buttons, [
    "Make videos with Grok Imagine",
    "I will upload my own videos",
    "Photos only, no video",
  ]);
});

test("a covered answer skips the later question, and a follow-up is asked only when needed", () => {
  const all = loadTree(treeFile);
  const covered = adaptiveOffer(all, [
    { id: "Q-01", status: "ANSWERED", value: "Finca Directa" },
    {
      id: "Q-02",
      status: "ANSWERED",
      value: "A farmland listing marketplace for local farmers and expats in Costa Rica.",
    },
  ]);
  assert.equal(covered.some((question) => question.id === "Q-05"), false);
  const open = adaptiveOffer(all, [
    { id: "Q-01", status: "ANSWERED", value: "Finca Directa" },
    { id: "Q-02", status: "ANSWERED", value: "A farmland listing marketplace in Costa Rica." },
  ]);
  assert.equal(open.some((question) => question.id === "Q-05"), true);
  const noBlog = adaptiveOffer(all, [{ id: "Q-11", status: "ANSWERED", value: "No" }]);
  assert.equal(noBlog.some((question) => question.id === "Q-11a"), false);
  const yesBlog = adaptiveOffer(all, [{ id: "Q-11", status: "ANSWERED", value: "Yes" }]);
  assert.equal(yesBlog.some((question) => question.id === "Q-11a"), true);
});

test("every base question maps to the Site Brief or another named builder input", () => {
  const ids = baseQuestionIds();
  assert.equal(ids.length, 24);
  const briefIds = new Set(Object.values(BRIEF_SOURCES).flat());
  for (const id of ids) {
    const named = BUILDER_INPUTS[id];
    assert.ok(named !== undefined && named.length > 0, id);
    const inBrief = briefIds.has(id);
    const elsewhere = named.some((item) => item !== "SITE-BRIEF.md");
    assert.equal(inBrief || elsewhere, true, id);
  }
});

test("the standard interview asks about 24 base questions and can finish by skipping", async () => {
  const dir = tempDir();
  try {
    const session = await openInterview(dir, "standard");
    const seen: string[] = [];
    for (let step = 0; step < 40; step += 1) {
      const question = session.next();
      if (question === null) break;
      seen.push(question.id);
      await session.command({ type: "skip" });
    }
    const baseSeen = seen.filter((id) => /^Q-\d{2}$/.test(id));
    assert.ok(baseSeen.length >= 20 && baseSeen.length <= 24, String(baseSeen.length));
    assert.equal(baseSeen[0], "Q-01");
    assert.equal(session.next(), null);
    const saved = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "interview.json"), "utf8")) as {
      answers: Array<{ id: string; value: string }>;
    };
    const stored = saved.answers.map((answer) => answer.value).join("\n");
    assert.match(stored, /Ship as soon as the site is ready/);
    assert.match(stored, /WCAG 2\.2 AA/);
  } finally {
    removeTempDir(dir);
  }
});

test("Matt farmland answers produce a brief with name, audience, listings, accounts, languages, motion and imagery", () => {
  const rows = JSON.parse(readFileSync(farmlandFile, "utf8")) as Array<{ id: string; value: string; status?: string }>;
  const facts: Facts = {
    answers: rows.map((row) => ({ id: row.id, value: row.value, status: row.status })),
    uploads: [],
    crawlNotes: [],
  };
  const brief = deterministicBrief(facts, "en");
  const text = Object.values(brief).join("\n");
  assert.match(text, /Finca Directa/);
  assert.match(text, /farmer/i);
  assert.match(text, /expat/i);
  assert.match(text, /listing/i);
  assert.match(text, /account/i);
  assert.match(brief.languages, /Spanish|English/i);
  assert.match(brief.motion, /Gentle fade|Cinematic|Still|Slow drift/i);
  assert.match(brief.imagery, /Grok Imagine|video|photo/i);
  const scope = accountsScopeFromAnswers(rows);
  assert.equal(scope.needed, true);
  assert.match(scope.line, /accounts and listings/i);
  assert.equal(ACCOUNTS_SCOPE_LINE.includes("I can build working accounts and listings."), true);
});

test("nothing yet on the content question says the Guide will write draft text", async () => {
  const dir = tempDir();
  try {
    const session = await openInterview(dir, "standard");
    for (let step = 0; step < 40; step += 1) {
      const question = session.next();
      if (question === null) break;
      if (question.id === "Q-13") {
        await session.command({ type: "answer", text: "Nothing yet." });
        const saved = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "interview.json"), "utf8")) as {
          answers: Array<{ id: string; value: string }>;
        };
        const stored = saved.answers.find((answer) => answer.id === "Q-13")?.value ?? "";
        assert.match(stored, /I will write draft text and make images for you to approve/);
        return;
      }
      await session.command({ type: "skip" });
    }
    assert.fail("Q-13 was not asked");
  } finally {
    removeTempDir(dir);
  }
});

test("changing an earlier answer marks later dependent answers for review", () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify({
        version: 1,
        answers: [
          { id: "Q-02", status: "ANSWERED", value: "A bakery for neighbors." },
          { id: "Q-05", status: "ANSWERED", value: "Neighbors who want bread." },
          { id: "Q-09", status: "ANSWERED", value: "Home, Menu, Contact." },
        ],
        cursor: 3,
        pushedIds: [],
      })}\n`,
    );
    const review = markDependentsForReview(dir, "Q-02", "A farmland marketplace for farmers and expats.");
    assert.ok(review.ids.includes("Q-05"));
    assert.ok(review.ids.includes("Q-09"));
    assert.match(review.note, /later answer/i);
    const saved = readAnswerReview(dir);
    assert.deepEqual(saved?.ids, review.ids);
  } finally {
    removeTempDir(dir);
  }
});

test("the interview ends with one plain summary and one next action", () => {
  const summary = interviewSummary([
    { id: "Q-01", status: "ANSWERED", value: "Finca Directa" },
    { id: "Q-02", status: "ANSWERED", value: "A farmland listing marketplace for farmers and expats." },
    { id: "Q-06", status: "ANSWERED", value: "Browse listings" },
    { id: "Q-10", status: "ANSWERED", value: "Accounts or sign-in, listings people post" },
    { id: "Q-12", status: "ANSWERED", value: "English, Spanish" },
    { id: "Q-21", status: "ANSWERED", value: "Gentle fade" },
    { id: "Q-22", status: "ANSWERED", value: "Make videos with Grok Imagine" },
  ]);
  assert.match(summary.text, /Finca Directa/);
  assert.match(summary.text, /Browse listings/);
  assert.equal(summary.nextAction, INTERVIEW_NEXT_ACTION);
  assert.equal(INTERVIEW_NEXT_ACTION, "Choose the sections of your site");
  assert.equal(summary.text.includes("'"), false);
});

test("the interview name lands in PROJECT.md Who, and What stays the site description", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "project.json"), `${JSON.stringify({ name: "Folder name" }, null, 2)}\n`);
    const { syncAnswer } = await import("../src/context/index.ts");
    await syncAnswer(dir, { questionId: "Q-01", text: "Finca Directa", source: "answer", summarize: false });
    await syncAnswer(dir, {
      questionId: "Q-02",
      text: "A farmland listing marketplace for farmers and expats.",
      source: "answer",
      summarize: false,
    });
    const markdown = readFileSync(path.join(dir, ".hitchhiker", "PROJECT.md"), "utf8");
    assert.match(markdown, /## Who\n\nFinca Directa/);
    assert.match(markdown, /## What\n\nA farmland listing marketplace/);
    assert.equal(markdown.includes("## What\n\nFinca Directa"), false);
  } finally {
    removeTempDir(dir);
  }
});

test("suggested buttons follow earlier answers, and Neither twice opens the taste follow-up", () => {
  const all = loadTree(treeFile);
  const action = all.find((question) => question.id === "Q-06");
  const pages = all.find((question) => question.id === "Q-09");
  const visitors = all.find((question) => question.id === "Q-05");
  assert.ok(action && pages && visitors);
  const answers = [
    { id: "Q-02", status: "ANSWERED", value: "A farmland listing marketplace for local farmers and expats." },
  ];
  assert.deepEqual(suggestedButtons(visitors, answers), ["Farmers", "Expats", "Both groups"]);
  assert.ok(suggestedButtons(action, answers)?.includes("Browse listings"));
  assert.ok(suggestedButtons(pages, answers)?.includes("Listings"));
  const once = adaptiveOffer(all, [{ id: "Q-14", status: "ANSWERED", value: "Neither" }]);
  assert.equal(once.some((question) => question.id === "Q-14a"), false);
  const twice = adaptiveOffer(all, [
    { id: "Q-14", status: "ANSWERED", value: "Neither" },
    { id: "Q-14", status: "ANSWERED", value: "Neither" },
  ]);
  assert.equal(twice.some((question) => question.id === "Q-14a"), true);
});

test("one Neither keeps the taste question open for a second pick", async () => {
  const dir = tempDir();
  try {
    const session = await openInterview(dir, "standard");
    for (let step = 0; step < 40; step += 1) {
      const question = session.next();
      if (question === null) break;
      if (question.id === "Q-14") {
        await session.command({ type: "answer", text: "Neither" });
        assert.equal(session.next()?.id, "Q-14");
        await session.command({ type: "answer", text: "Neither" });
        assert.equal(session.next()?.id, "Q-14a");
        return;
      }
      await session.command({ type: "skip" });
    }
    assert.fail("Q-14 was not asked");
  } finally {
    removeTempDir(dir);
  }
});

test("a personal name waits for the business answer before the name follow-up is skipped", async () => {
  const dir = tempDir();
  try {
    const session = await openInterview(dir, "standard");
    await session.command({ type: "answer", text: "Jane Smith" });
    assert.equal(session.next()?.id, "Q-02");
    const afterName = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "interview.json"), "utf8")) as {
      answers: Array<{ id: string; status: string }>;
    };
    assert.equal(afterName.answers.some((row) => row.id === "Q-01a"), false);
    await session.command({ type: "answer", text: "A bakery business for neighbors who want bread." });
    assert.equal(session.next()?.id, "Q-01a");
    await session.command({ type: "skip" });
    assert.notEqual(session.next()?.id, "Q-01a");
  } finally {
    removeTempDir(dir);
  }
});

test("editing the personal name keeps the business name as the public name", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    await syncAnswer(dir, { questionId: "Q-01", text: "Jane Smith", source: "answer", summarize: false });
    await syncAnswer(dir, { questionId: "Q-01a", text: "Hearth Bakery", source: "answer", summarize: false });
    assert.equal(readProjectDisplayName(dir), "Hearth Bakery");
    await syncAnswer(dir, { questionId: "Q-01", text: "Jane Doe", source: "answer", summarize: false });
    assert.equal(readProjectDisplayName(dir), "Hearth Bakery");
    const project = readFileSync(path.join(dir, ".hitchhiker", "PROJECT.md"), "utf8");
    assert.match(project, /## Who\n\nHearth Bakery/);
    assert.equal(project.includes("Jane Doe"), false);
  } finally {
    removeTempDir(dir);
  }
});

test("editing the name still updates the public name when the follow-up kept the name already given", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    await syncAnswer(dir, { questionId: "Q-01", text: "Jane Smith", source: "answer", summarize: false });
    await syncAnswer(dir, {
      questionId: "Q-01a",
      text: "Use the name already given.",
      source: "skip",
      summarize: false,
    });
    await syncAnswer(dir, { questionId: "Q-01", text: "Hearth Bakery", source: "answer", summarize: false });
    assert.equal(readProjectDisplayName(dir), "Hearth Bakery");
  } finally {
    removeTempDir(dir);
  }
});

test("a skip stored before the business answer reopens the name follow-up", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify(
        {
          version: 1,
          answers: [
            { id: "Q-01", status: "ANSWERED", value: "Jane Smith" },
            { id: "Q-01a", status: "SKIPPED", value: "Use the name already given." },
            { id: "Q-02", status: "ANSWERED", value: "A bakery business for neighbors who want bread." },
          ],
          cursor: 2,
          pushedIds: [],
        },
        null,
        2,
      )}\n`,
    );
    const session = await openInterview(dir, "standard");
    assert.equal(session.next()?.id, "Q-01a");
  } finally {
    removeTempDir(dir);
  }
});

test("the project name, logo, fonts, and signature moment reach the builder", () => {
  const answers = [
    { id: "Q-01", value: "Finca Directa", status: "ANSWERED" },
    { id: "Q-04", value: "I have a logo", status: "ANSWERED" },
    { id: "Q-19", value: "Fraunces and Source Sans", status: "ANSWERED" },
    { id: "Q-20", value: "The opening farm listing with photos of the land.", status: "ANSWERED" },
  ];
  assert.equal(derivedSiteName("A farmland marketplace.", answers), "Finca Directa");
  assert.equal(
    derivedSiteName("A farmland marketplace.", [
      ...answers,
      { id: "Q-01a", value: "Use the name already given.", status: "ANSWERED" },
    ]),
    "Finca Directa",
  );
  const kit = brandKitFromAnswers(answers);
  assert.match(kit.markdown, /I have a logo/);
  assert.match(kit.markdown, /Fraunces and Source Sans/);
  const art = translateBrief("A farmland marketplace.", answers);
  assert.match(art.signatureHero, /opening farm listing/);
});
