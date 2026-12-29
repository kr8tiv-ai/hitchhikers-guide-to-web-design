/**
 * Slice S1. Q-14 shows the taste pair. Q-18 shows four gallery sites.
 * The carry helper is tested here because chatFlowPanel still needs the integrator call.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Question } from "@hitchhiker/engine";
import { carryInterviewFlow, readTailored, readTaste } from "@hitchhiker/engine";
import { renderCard, type CardState } from "../src/card.ts";
import { interviewInlineMarkup } from "../src/interview-inline.ts";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

process.env.HH_CASSETTE = "replay";
process.env.HH_GROK_CONNECTION_FIXTURE = "connected";
delete process.env.HH_LIVE;

const THROUGH_Q13 = [
  ["Q-01", "Rise Bakery"],
  ["Q-01a", "Use the name already given."],
  ["Q-02", "A neighborhood bakery for bread and pastry."],
  ["Q-03", "A first site for this bakery."],
  ["Q-03a", "No earlier site."],
  ["Q-04", "I do not have a logo"],
  ["Q-04a", "No logo yet."],
  ["Q-05", "Neighbors who want bread"],
  ["Q-05a", "People looking for pastry."],
  ["Q-06", "Buy"],
  ["Q-06a", "Buy pastry."],
  ["Q-07", "A visitor sees the bread and buys."],
  ["Q-08", "A calm visit."],
  ["Q-09", "Home, Menu, Contact"],
  ["Q-10", "A menu with photos."],
  ["Q-11", "No"],
  ["Q-12", "English"],
  ["Q-13", "Photos of the bread."],
].map(([id, value]) => ({ id, status: "ANSWERED", value }));

function question(id: string, ask: string, buttons: string[]): Question {
  return {
    id,
    module: "taste-and-brand",
    depth: ["express", "standard", "deep"],
    ask,
    why: "The pictures sit on the card.",
    input: ["choice", "text", "voice"],
    skipDefault: id === "Q-14" ? "Skip taste finding." : "Skip the gallery.",
    buttons,
    writes: ["SITE-BRIEF.md#vibe"],
  };
}

function card(q: Question): CardState {
  return { question: q, draft: "", pushback: null, error: null, done: false, pending: false };
}

test("Q-14 renders two taste previews and named pick buttons", () => {
  const html = renderCard(
    card(question("Q-14", "Do you like this one or this one?", ["I like this one", "Both", "Neither", "Skip taste finding"])),
  );
  assert.equal((html.match(/<img /g) ?? []).length, 2);
  assert.match(html, /\/gallery-preview\/olson-kundig\.jpg/);
  assert.match(html, /\/gallery-preview\/poolsuite\.jpg/);
  assert.match(html, /I like A/);
  assert.match(html, /I like B/);
  assert.match(html, /Skip taste finding/);
  assert.equal(html.includes("I like this one"), false);
  assert.equal(/\b(?:it's|don't|can't|you're)\b/i.test(html.replace(/<[^>]+>/g, " ")), false);
});

test("Q-18 renders four real site previews with Love, Not for me, and Skip", () => {
  const html = renderCard(
    card(
      question("Q-18", "Here are real sites close to what you described. Mark the ones you love.", [
        "Love",
        "Not for me",
        "Show me more",
        "Skip",
      ]),
    ),
  );
  assert.equal((html.match(/<img /g) ?? []).length, 4);
  assert.match(html, /hh-site__preview/);
  assert.match(html, />Love</);
  assert.match(html, />Not for me</);
  assert.match(html, /data-tree-button="Skip"/);
  assert.match(html, />Open site</);
  assert.match(html, /href="\/gallery"/);
});

test("inline markup stays empty for other questions", () => {
  const html = interviewInlineMarkup(question("Q-15", "Personality", ["Calm"]), "");
  assert.equal(html, "");
});

test("GET / shows the taste pair on Q-14 and four gallery previews on Q-18", async () => {
  const tasteDir = mkdtempSync(path.join(tmpdir(), "hh-s1-q14-"));
  const galleryDir = mkdtempSync(path.join(tmpdir(), "hh-s1-q18-"));
  let tasteHandle: ServerHandle | undefined;
  let galleryHandle: ServerHandle | undefined;
  try {
    mkdirSync(path.join(tasteDir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(tasteDir, ".hitchhiker", "interview.json"),
      `${JSON.stringify({ version: 1, answers: THROUGH_Q13, cursor: THROUGH_Q13.length, pushedIds: [] }, null, 2)}\n`,
    );
    tasteHandle = await startServer({ projectDir: tasteDir, open: false });
    const taste = await get(tasteHandle.port, "/");
    assert.equal(taste.status, 200);
    assert.match(taste.body, /data-question-id="Q-14"/);
    assert.match(taste.body, /data-interview-inline="taste"/);
    assert.equal((taste.body.match(/data-interview-inline="taste"[\s\S]*?<img /g) ?? []).length > 0, true);
    assert.match(taste.body, /\/gallery-preview\/olson-kundig\.jpg/);
    assert.match(taste.body, /I like A/);
    assert.match(taste.body, /Skip taste finding/);

    const throughTaste = [
      ...THROUGH_Q13,
      { id: "Q-14", status: "ANSWERED", value: "I like A" },
      { id: "Q-15", status: "ANSWERED", value: "Warm, Friendly" },
      { id: "Q-16", status: "ANSWERED", value: "Soft light and open space." },
      { id: "Q-17", status: "ANSWERED", value: "Warm browns and cream." },
    ];
    mkdirSync(path.join(galleryDir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(galleryDir, ".hitchhiker", "interview.json"),
      `${JSON.stringify({ version: 1, answers: throughTaste, cursor: throughTaste.length, pushedIds: [] }, null, 2)}\n`,
    );
    galleryHandle = await startServer({ projectDir: galleryDir, open: false });
    const gallery = await get(galleryHandle.port, "/");
    assert.match(gallery.body, /data-question-id="Q-18"/);
    assert.equal((gallery.body.match(/<img class="hh-site__preview"/g) ?? []).length, 4);
    assert.match(gallery.body, /\/gallery-preview\/[a-z0-9-]+\.jpg/);
    assert.match(gallery.body, />Love</);
    assert.match(gallery.body, />Not for me</);
    assert.match(gallery.body, /data-tree-button="Skip"/);
  } finally {
    if (tasteHandle !== undefined) await tasteHandle.close();
    if (galleryHandle !== undefined) await galleryHandle.close();
    removeTempDir(tasteDir);
    removeTempDir(galleryDir);
  }
});

test("carryInterviewFlow is the chatFlowPanel hook for skipped interview steps", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-s1-carry-"));
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify(
        {
          version: 1,
          answers: [
            ...THROUGH_Q13,
            { id: "Q-14", status: "SKIPPED", value: "Skip taste finding." },
            { id: "Q-18", status: "SKIPPED", value: "Skip the gallery." },
          ],
          cursor: 21,
          pushedIds: [],
        },
        null,
        2,
      )}\n`,
    );
    carryInterviewFlow(dir);
    assert.equal(readTaste(dir).done, true);
    assert.equal(readTaste(dir).assumed, true);
    assert.equal(readTailored(dir).skipped, true);
  } finally {
    removeTempDir(dir);
  }
});

function get(port: number, pathname: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method: "GET" }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}
