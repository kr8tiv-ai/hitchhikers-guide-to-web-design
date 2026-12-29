import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { BUILDER_INPUTS } from "../src/guide/builder-inputs.ts";
import { deterministicBrief } from "../src/guide/brief-loop.ts";
import type { Facts } from "../src/guide/schemas.ts";
import {
  CHOICE_DESTINATIONS,
  MOTION_COPY,
  findOwnerVideo,
  mediaPlanFromAnswers,
  resolveProjectMedia,
} from "../src/spec/media-plan.ts";
import { writeSectionStillPlan } from "../src/spec/section-stills.ts";
import { scrollFilmFrame, seamJoin } from "../src/spec/scroll-film.ts";
import type { PlannedPage } from "../src/spec/brief-plan.ts";
import { removeTempDir } from "./remove-temp.ts";

const pages: PlannedPage[] = [
  { id: "home", title: "Home", route: "/", sections: ["hero"], contentSources: [] },
];

test("each video choice sets the media plan, brief, and film slot", () => {
  const imagine = mediaPlanFromAnswers([{ id: "Q-22", value: "Make videos with Grok Imagine" }]);
  assert.equal(imagine.source, "imagine");
  assert.equal(imagine.filmSlot, true);
  assert.equal(imagine.imagineJobs, true);

  const upload = mediaPlanFromAnswers([{ id: "Q-22", value: "I will upload my own videos" }]);
  assert.equal(upload.source, "upload");
  assert.equal(upload.filmSlot, true);
  assert.equal(upload.ownerUpload, true);
  assert.equal(upload.imagineJobs, false);

  const photos = mediaPlanFromAnswers([{ id: "Q-22", value: "Photos only, no video" }]);
  assert.equal(photos.source, "photos");
  assert.equal(photos.filmSlot, false);
  assert.equal(photos.imagineJobs, false);
});

test("a skipped motion choice is marked Assumed in the brief", () => {
  const facts: Facts = {
    answers: [{ id: "Q-21", value: "ASSUMED: Gentle fade.", status: "SKIPPED" }],
    uploads: [],
    crawlNotes: [],
  };
  const brief = deterministicBrief(facts, "en");
  assert.match(brief.motion, /Gentle fade/);
  assert.match(brief.motion, /Assumed/);
});

test("motion choice is stored and appears in the brief", () => {
  const facts: Facts = {
    answers: [
      { id: "Q-01", value: "Finca Directa", status: "ANSWERED" },
      { id: "Q-21", value: "Slow drift", status: "ANSWERED" },
      { id: "Q-22", value: "Make videos with Grok Imagine", status: "ANSWERED" },
      { id: "Q-22a", value: "A dirt road through coffee fields at dawn", status: "ANSWERED" },
    ],
    uploads: [],
    crawlNotes: [],
  };
  const brief = deterministicBrief(facts, "en");
  assert.match(brief.motion, /Slow drift/);
  assert.match(brief.imagery, /Grok Imagine/);
  assert.match(brief.imagery, /coffee fields/);
  const plan = mediaPlanFromAnswers(facts.answers);
  assert.equal(plan.motion, "Slow drift");
});

test("a film slot is planned when the user asked for video, without a hero film phrase", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-film-"));
  try {
    const quiet = writeSectionStillPlan(dir, "# Site Brief\n\nCalm editorial.\n", [
      { id: "Q-22", value: "Photos only, no video" },
    ], pages);
    assert.equal(quiet.videos.length, 0);
    const film = writeSectionStillPlan(dir, "# Site Brief\n\nCalm editorial.\n", [
      { id: "Q-22", value: "Make videos with Grok Imagine" },
    ], pages);
    assert.equal(film.videos.length, 1);
    const slots = readFileSync(path.join(dir, ".hitchhiker", "assets", "slots.json"), "utf8");
    assert.match(slots, /hero-film/);
  } finally {
    removeTempDir(dir);
  }
});

test("motion buttons stay in plain language and every choice has a destination", () => {
  for (const copy of Object.values(MOTION_COPY)) {
    assert.equal(/gsap|three\.js/i.test(`${copy.title} ${copy.detail}`), false);
  }
  for (const id of ["Q-21", "Q-22", "Q-22a", "Q-10"]) {
    const named = CHOICE_DESTINATIONS[id] ?? BUILDER_INPUTS[id];
    assert.ok(named !== undefined && named.length > 0, id);
  }
});

test("findOwnerVideo reads an owner upload from .hitchhiker/uploads/Q-22", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-owner-"));
  try {
    assert.equal(findOwnerVideo(dir), null);
    mkdirSync(path.join(dir, ".hitchhiker", "uploads", "Q-22"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "uploads", "Q-22", "opening.mp4"), "fake-mp4");
    assert.equal(findOwnerVideo(dir), ".hitchhiker/uploads/Q-22/opening.mp4");
    const bound = resolveProjectMedia(dir, [{ id: "Q-22", value: "I will upload my own videos" }]);
    assert.equal(bound.resolved.kind, "video");
    if (bound.resolved.kind === "video") {
      assert.equal(bound.resolved.asset, ".hitchhiker/uploads/Q-22/opening.mp4");
    }
    const missing = mkdtempSync(path.join(tmpdir(), "hh-043-missing-"));
    try {
      mkdirSync(path.join(missing, ".hitchhiker", "uploads", "Q-19"), { recursive: true });
      writeFileSync(path.join(missing, ".hitchhiker", "uploads", "Q-19", "notes.txt"), "not a video");
      assert.equal(findOwnerVideo(missing), null);
      const waiting = resolveProjectMedia(missing, [{ id: "Q-22", value: "I will upload my own videos" }]);
      assert.equal(waiting.resolved.kind, "awaiting-upload");
    } finally {
      removeTempDir(missing);
    }
  } finally {
    removeTempDir(dir);
  }
});

test("scroll film timing holds the first and last frame", () => {
  const box = { start: 100, end: 500, duration: 4 };
  const start = scrollFilmFrame(40, box);
  const mid = scrollFilmFrame(300, box);
  const end = scrollFilmFrame(800, box);
  assert.equal(start.time, 0);
  assert.equal(start.held, "start");
  assert.ok(mid.time > 0 && mid.time < 4);
  assert.equal(end.time, 4);
  assert.equal(end.held, "end");
  const join = seamJoin(end, 500, 520);
  assert.equal(join.show, "next");
});
