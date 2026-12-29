/**
 * Spec 038. Plain-language copy and bug fixes. Engine regressions.
 * Offline: no live model, no paid calls.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  deterministicBrief,
  dropInternalCopy,
  loadFacts,
  pushbackFor,
  renderSiteBrief,
  syncAnswer,
  type Facts,
  type Question,
} from "../src/index.ts";
import { loadProjectSections, recordFact } from "../src/context/index.ts";
import { applyContextCorrection, draftSiteBrief } from "../src/guide/brief-desk.ts";
import { deskPreflight } from "../src/tool-install/probes.ts";
import { judgePushback } from "../src/guide/pushback-judge.ts";
import { briefAsksForWebglHero } from "../src/spec/phone-budget.ts";
import { styleWorldFrom } from "../src/spec/art-direction.ts";
import { probePathTools, type CommandRunner } from "../src/tool-install/probes.ts";
import { runElementEdit, recordElementEdit, setElementEditGateHook, setElementEditRepairHook } from "../src/spec/element-edit.ts";
import { setProjectBuildRunner } from "../src/guide/site-build.ts";
import { loadTree } from "../src/tree.ts";
import { removeTempDir } from "./remove-temp.ts";

process.env.HH_CASSETTE = "replay";
delete process.env.HH_LIVE;

const here = path.dirname(fileURLToPath(import.meta.url));
const treeFile = path.resolve(here, "../../../interview/tree.yaml");

function tempDir(prefix: string): string {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

function legalQuestion(): Question {
  return {
    id: "DP-8.4",
    module: "limits",
    depth: ["express", "standard", "deep"],
    ask: "Do you need privacy or terms pages? Is there anything you are not allowed to say?",
    why: "Legal pages and limits belong in the brief.",
    input: ["text"],
    skipDefault: "Privacy and terms.",
    writes: ["SITE-BRIEF.md#limits"],
  };
}

test("pushback judges the whole legal answer, not the word whatever", async () => {
  const question = legalQuestion();
  const answer = "privacy in terms or whatever else";
  assert.equal(pushbackFor(question, answer), null);
  const judged = await judgePushback(question, answer, 0, {
    think: async () => ({ value: { vague: false, quote: "", sharperChoice: "" } }),
    facts: { answers: [], uploads: [], crawlNotes: [] },
    packet: {
      purpose: "judge",
      project: { who: "", what: "", audience: "", goals: "", constraints: "" },
      questionId: "DP-8.4",
      summary: "",
      recent: [],
      decisions: [],
      assets: [],
      buildSummary: "",
      trimmed: [],
      estimatedTokens: 0,
      budgetTokens: 1200,
    },
  });
  assert.equal(judged.action, "accept");
  assert.equal(judged.message.includes("whatever"), false);
});

test("spoken motion without punctuation survives in the Site Brief", () => {
  const facts: Facts = {
    answers: [
      { id: "DP-6.1", value: "interesting and fun and modern with a little scroll movement on the photos" },
      { id: "DP-6.2", value: "Five probably keep the home page lively and the listing pages calmer" },
      { id: "DP-6.3", value: "one continuous film you scroll through for the land pages" },
      { id: "DP-6.4", value: "none is fine we do not need 3D models" },
      { id: "DP-6.6", value: "some people get motion sick so keep a calm option" },
      { id: "DP-5.6", value: "outdoorsy motion videos of the farms and the coastline" },
      { id: "DP-3.6", value: "farmers need to post photos and videos on listings" },
      { id: "DP-5.1", value: "love the photo sites that feel like a quiet magazine" },
      { id: "DP-7.3", value: "mix of our own photos and a few generated stills" },
      { id: "DP-2.1", value: "A marketplace for farmland in Costa Rica." },
      { id: "DP-2.6", value: "Expats looking for land and farmers listing property." },
      { id: "DP-2.2", value: "Contact the farmer." },
      { id: "DP-5.3", value: "calm open honest" },
      { id: "DP-9.2", value: "Hostinger." },
    ],
    uploads: [],
    crawlNotes: [],
  };
  const brief = deterministicBrief(facts, "en");
  assert.notEqual(brief.motion, "The field is not stated yet.");
  assert.match(brief.motion, /interesting and fun and modern/);
  assert.match(brief.motion, /Five probably/);
  assert.match(brief.imagery, /outdoorsy motion videos/);
  assert.match(brief.imagery, /farmers need to post photos and videos/);
  assert.match(brief.references, /quiet magazine/);
});

test("PROJECT.md labels match the project answers", async () => {
  const dir = tempDir("hh-038-project-");
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "project.json"),
      `${JSON.stringify({ name: "Porch Light" }, null, 2)}\n`,
      "utf8",
    );
    await syncAnswer(dir, { questionId: "DP-0.1", text: "For a client.", source: "answer", summarize: false });
    await syncAnswer(dir, { questionId: "DP-0.2", text: "2240speedshop.com and evolveecoblasting.com", source: "answer", summarize: false });
    await syncAnswer(dir, { questionId: "DP-0.3", text: "I design build and do everything", source: "answer", summarize: false });
    await syncAnswer(dir, { questionId: "DP-2.1", text: "A marketplace for farmland listings.", source: "answer", summarize: false });
    await syncAnswer(dir, { questionId: "DP-2.6", text: "Expats looking for land.", source: "answer", summarize: false });
    const project = loadProjectSections(dir);
    const markdown = readFileSync(path.join(dir, ".hitchhiker", "PROJECT.md"), "utf8");
    assert.match(markdown, /Porch Light/);
    assert.equal(project.who.includes("I design build"), false);
    assert.equal(project.what.includes("2240speedshop"), false);
    assert.match(project.what, /marketplace for farmland/i);
    assert.match(project.audience, /Expats looking for land/);
    assert.equal(project.audience.includes("For a client"), false);
  } finally {
    removeTempDir(dir);
  }
});

test("colour words do not choose a 3D world or a WebGL hero", () => {
  assert.notEqual(styleWorldFrom("dark ink"), "3d-world");
  assert.notEqual(styleWorldFrom("dark greens"), "3d-world");
  assert.notEqual(styleWorldFrom("dark mode"), "3d-world");
  const brief = [
    "# Site Brief",
    "",
    "## Vibe",
    "",
    "dark ink, calm, paper",
    "",
    "## References",
    "",
    "dark greens and a quiet magazine",
    "",
    "## Motion",
    "",
    "none",
    "",
    "## Budget",
    "",
    "Not applicable: 3D is none",
    "",
  ].join("\n");
  assert.equal(briefAsksForWebglHero(brief), false);
  assert.equal(styleWorldFrom("a shader hero with webgl"), "3d-world");
});

test("protected user text that says do not invent stays visible", () => {
  const kept = dropInternalCopy("Do not invent a phone number or a street address.", []);
  assert.equal(kept, "Do not invent a phone number or a street address.");
  const never = dropInternalCopy("Never invent a phone number.", []);
  assert.equal(never, "Never invent a phone number.");
  const hidden = dropInternalCopy("Do not invent testimonials, awards, or numbers.", [
    "Do not invent testimonials, awards, or numbers.",
  ]);
  assert.equal(hidden, "");
});

test("a Context correction updates the interview, the brief, and keeps history", async () => {
  const dir = tempDir("hh-038-correct-");
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify({
        version: 1,
        answers: [
          {
            id: "DP-6.4",
            status: "ANSWERED",
            value: "Do you have 3D models, or should we make or find some? none is fine.",
          },
          { id: "DP-6.2", status: "ANSWERED", value: "Five probably keep motion moderate" },
          { id: "DP-2.1", status: "ANSWERED", value: "A towel shop." },
          { id: "DP-2.6", status: "ANSWERED", value: "People who want dry towels." },
          { id: "DP-2.2", status: "ANSWERED", value: "Buy a towel." },
          { id: "DP-5.3", status: "ANSWERED", value: "calm cream dry" },
          { id: "DP-9.2", status: "ANSWERED", value: "Hostinger." },
        ],
        cursor: 7,
        pushedIds: [],
      })}\n`,
      "utf8",
    );
    const first = await recordFact(dir, {
      questionId: "DP-6.4",
      text: "Do you have 3D models, or should we make or find some? none is fine.",
      source: "answer",
    });
    assert.ok(first);
    writeFileSync(
      path.join(dir, ".hitchhiker", "SITE-BRIEF.md"),
      renderSiteBrief(deterministicBrief(loadFacts(dir), "en")),
      "utf8",
    );
    await applyContextCorrection(dir, first.id, "None");
    const interview = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "interview.json"), "utf8")) as {
      answers: Array<{ id: string; value: string }>;
    };
    const answer = interview.answers.find((row) => row.id === "DP-6.4");
    assert.equal(answer?.value, "None");
    assert.equal(answer?.value.includes("Do you have 3D models"), false);
    const brief = readFileSync(path.join(dir, ".hitchhiker", "SITE-BRIEF.md"), "utf8");
    assert.equal(/have 3D models, or should we make or find some/i.test(brief), false);
    assert.match(brief, /None/);
    const facts = loadFacts(dir);
    assert.equal(facts.answers.find((row) => row.id === "DP-6.4")?.value, "None");
    const decisions = readFileSync(path.join(dir, ".hitchhiker", "DECISIONS.md"), "utf8");
    assert.match(decisions, /none is fine/);
    assert.match(decisions, /None/);
  } finally {
    removeTempDir(dir);
  }
});

test("bundled Playwright is detected when it is not on PATH", () => {
  const runner: CommandRunner = {
    run(command) {
      if (command === "playwright" || command.endsWith("playwright") || command.endsWith("playwright.cmd")) {
        if (command === "playwright") {
          return { status: null, stdout: "", stderr: "", errorCode: "ENOENT" };
        }
        return { status: 0, stdout: "Version 1.63.0\n", stderr: "", errorCode: null };
      }
      return { status: null, stdout: "", stderr: "", errorCode: "ENOENT" };
    },
  };
  const probes = probePathTools(runner);
  const playwright = probes.find((probe) => probe.name === "playwright");
  assert.equal(playwright?.ok, true);
});

test("an element edit is not applied when the selected content did not change", async () => {
  const dir = tempDir("hh-038-edit-");
  try {
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    writeFileSync(path.join(dir, "dist", "index.html"), "<!doctype html><html><body><h1>Mostly Towels</h1></body></html>\n", "utf8");
    setProjectBuildRunner(dir, () => ({
      pid: 1,
      done: Promise.resolve({ code: 0, stdout: "built", stderr: "", errorCode: null }),
    }));
    setElementEditRepairHook(null);
    setElementEditGateHook(async () => undefined);
    const recorded = recordElementEdit(dir, {
      route: "/",
      selector: "h1",
      tagName: "h1",
      textSnippet: "Mostly Towels",
      outerHtmlSnippet: "<h1>Mostly Towels</h1>",
      sectionId: "hero",
      boundingBox: { x: 0, y: 0, width: 100, height: 40 },
      instruction: "Make the headline say Mostly Dry Towels.",
    });
    const result = await runElementEdit(dir, recorded.id);
    assert.equal(result.status, "failed");
    assert.match(result.reason, /did not change/i);
    const html = readFileSync(path.join(dir, "dist", "index.html"), "utf8");
    assert.match(html, /Mostly Towels/);
    assert.equal(html.includes("Mostly Dry Towels"), false);
  } finally {
    setProjectBuildRunner(dir, null);
    setElementEditGateHook(null);
    removeTempDir(dir);
  }
});

test("a signed-out brief draft says so and Retry keeps that reason", async () => {
  const dir = tempDir("hh-038-signed-out-");
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    const think = async (): Promise<never> => {
      throw new Error("Grok is not signed in.");
    };
    const first = await draftSiteBrief(dir, think as never);
    assert.match(first.error, /Grok is not signed in/);
    assert.match(first.error, /grok login/);
    assert.equal(first.status, "pending");
    const second = await draftSiteBrief(dir, think as never);
    assert.match(second.error, /Grok is not signed in/);
    assert.match(second.error, /grok login/);
    assert.equal(second.error.includes("drafting"), false);
  } finally {
    removeTempDir(dir);
  }
});

test("desk preflight reports a signed-out Grok CLI", () => {
  const runner: CommandRunner = {
    run(command, args) {
      if (command === "grok" && args[0] === "--version") {
        return { status: 0, stdout: "grok 1.0.0\n", stderr: "", errorCode: null };
      }
      if (command === "grok" && args[0] === "--help") {
        return { status: 0, stdout: "--auth-status\n", stderr: "", errorCode: null };
      }
      if (command === "grok" && args[0] === "--auth-status") {
        return { status: 1, stdout: "not signed in\n", stderr: "", errorCode: null };
      }
      return { status: null, stdout: "", stderr: "", errorCode: "ENOENT" };
    },
  };
  const report = deskPreflight(runner);
  assert.equal(report.grokOk, true);
  assert.equal(report.grokAuth, "signed-out");
});

test("DP-6.1 desk copy has no research ids or magnetic-button ban", () => {
  const legacyFile = path.resolve(here, "../../../interview/legacy-tree.yaml");
  const question = loadTree(legacyFile).find((item) => item.id === "DP-6.1");
  assert.ok(question);
  const blob = `${question.ask}\n${question.why}\n${question.suggest ?? ""}`;
  assert.equal(/Magnetic buttons are banned/i.test(blob), false);
  assert.equal(/A1 through H3/.test(blob), false);
  assert.equal(/research ids/i.test(blob), false);
  const motion = loadTree(treeFile).find((item) => item.id === "Q-21");
  assert.ok(motion);
  const next = `${motion.ask}\n${motion.why}\n${motion.suggest ?? ""}`;
  assert.equal(/Magnetic buttons are banned/i.test(next), false);
  assert.equal(/A1 through H3/.test(next), false);
  assert.equal(/research ids/i.test(next), false);
});
