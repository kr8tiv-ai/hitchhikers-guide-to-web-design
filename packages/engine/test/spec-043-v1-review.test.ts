/**
 * V1 review section 4. Video choices survive slot writing and the homepage.
 * These checks fail if photos or upload still write a Grok Imagine job,
 * if the opening subject is dropped, or if the film is only a standalone page.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { finishBuiltSiteWithFilm, markSiteNeedsRebuild, setOpeningFilmGenerator, siteNeedsRebuild } from "../src/spec/built-site.ts";
import { writeSectionStillPlan } from "../src/spec/section-stills.ts";
import { mediaPlanFromAnswers, resolveMedia, resolveProjectMedia } from "../src/spec/media-plan.ts";
import { homepagePath, writeScrollFilm } from "../src/spec/scroll-film.ts";
import { draftBriefPlan } from "../src/guide/site-build.ts";
import type { PlannedPage } from "../src/spec/brief-plan.ts";
import { removeTempDir } from "./remove-temp.ts";

const pages: PlannedPage[] = [
  { id: "home", title: "Home", route: "/", sections: ["hero"], contentSources: [] },
];

test("photos only never writes an Imagine slot, even when the brief says no hero film", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-photos-"));
  try {
    const answers = [{ id: "Q-22", value: "Photos only, no video" }];
    const plan = mediaPlanFromAnswers(answers);
    assert.equal(resolveMedia(plan).kind, "still");
    const written = writeSectionStillPlan(dir, "# Site Brief\n\nCalm design with no hero film.\n", answers, pages);
    assert.equal(written.videos.length, 0);
    const slots = readFileSync(path.join(dir, ".hitchhiker", "assets", "slots.json"), "utf8");
    assert.equal(slots.includes("grok-imagine-video"), false);
    assert.equal(slots.includes("hero-film"), false);
  } finally {
    removeTempDir(dir);
  }
});

test("upload writes no Imagine job and waits for a file or binds the chosen file", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-upload-"));
  try {
    const answers = [{ id: "Q-22", value: "I will upload my own videos" }];
    const waiting = resolveProjectMedia(dir, answers);
    assert.equal(waiting.resolved.kind, "awaiting-upload");
    const written = writeSectionStillPlan(dir, "# Site Brief\n\nCalm editorial.\n", answers, pages);
    assert.equal(written.videos.length, 0);
    const slots = readFileSync(path.join(dir, ".hitchhiker", "assets", "slots.json"), "utf8");
    assert.equal(slots.includes("grok-imagine-video"), false);
    mkdirSync(path.join(dir, ".hitchhiker", "uploads"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "uploads", "opening.mp4"), "fake-mp4");
    const bound = resolveProjectMedia(dir, answers);
    assert.equal(bound.resolved.kind, "video");
    if (bound.resolved.kind === "video") {
      assert.match(bound.resolved.asset, /opening\.mp4/);
      assert.equal(bound.resolved.route, "/");
      assert.equal(bound.resolved.jobs.length, 0);
    }
  } finally {
    removeTempDir(dir);
  }
});

test("waiting for an upload removes the old film until the chosen video is available", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-pending-"));
  try {
    const uploads = path.join(dir, ".hitchhiker", "uploads", "Q-22");
    mkdirSync(uploads, { recursive: true });
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    const home = path.join(dir, "dist", "index.html");
    writeFileSync(home, "<html><body><!-- hh-scroll-film --><div data-scroll-film>Old</div><!-- /hh-scroll-film --><h1>Farm</h1></body></html>");
    writeFileSync(path.join(dir, ".hitchhiker", "interview.json"), JSON.stringify({
      answers: [{ id: "Q-22", value: "I will upload my own videos", status: "ANSWERED" }],
    }));
    assert.equal(await finishBuiltSiteWithFilm(dir), true);
    const waiting = readFileSync(home, "utf8");
    assert.match(waiting, /<h1>Farm<\/h1>/);
    assert.doesNotMatch(waiting, /data-scroll-film|hero-film\.jpg|Old/);
    writeFileSync(path.join(uploads, "owner.mp4"), "uploaded film");
    assert.equal(await finishBuiltSiteWithFilm(dir), true);
    const ready = readFileSync(home, "utf8");
    assert.match(ready, /data-scroll-film-video/);
    assert.match(ready, /src="owner\.mp4"/);
    assert.doesNotMatch(ready, /data-scroll-film-poster|poster=|hero-film\.jpg/);
    assert.equal(readFileSync(path.join(dir, "dist", "owner.mp4"), "utf8"), "uploaded film");
  } finally {
    removeTempDir(dir);
  }
});

test("Imagine keeps the opening subject in the video slot prompt", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-imagine-"));
  try {
    const answers = [
      { id: "Q-22", value: "Make videos with Grok Imagine" },
      { id: "Q-22a", value: "A tractor crossing a field at dawn" },
    ];
    const written = writeSectionStillPlan(dir, "# Site Brief\n\nCalm editorial.\n", answers, pages);
    assert.equal(written.videos.length, 1);
    assert.match(written.videos[0]?.prompt ?? "", /tractor crossing a field at dawn/);
    const resolved = resolveMedia(mediaPlanFromAnswers(answers));
    assert.equal(resolved.kind, "imagine");
    if (resolved.kind === "imagine") assert.equal(resolved.subject, "A tractor crossing a field at dawn");
  } finally {
    removeTempDir(dir);
  }
});

test("concurrent finishers share each project's opening film and allow retry after failure", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-finish-"));
  const other = path.join(dir, "other");
  try {
    for (const root of [dir, other]) {
      mkdirSync(path.join(root, "dist"), { recursive: true });
      mkdirSync(path.join(root, ".hitchhiker", "assets", "generated"), { recursive: true });
      writeFileSync(path.join(root, "dist", "index.html"), "<html><body>Home</body></html>");
      writeFileSync(path.join(root, ".hitchhiker", "interview.json"), JSON.stringify({
        answers: [{ id: "Q-22", value: "Make videos with Grok Imagine", status: "ANSWERED" }],
      }));
    }
    const calls: string[] = [];
    let fail = true;
    setOpeningFilmGenerator(async (root) => {
      calls.push(root);
      await new Promise((resolve) => setImmediate(resolve));
      if (fail && root === dir) throw new Error("Film unavailable");
      writeFileSync(path.join(root, ".hitchhiker", "assets", "generated", "hero-film.mp4"), "generated film");
    });
    const concurrent = () => [finishBuiltSiteWithFilm(dir), finishBuiltSiteWithFilm(dir + path.sep)];
    const results = await Promise.allSettled([...concurrent(), finishBuiltSiteWithFilm(other)]);
    assert.deepEqual(calls, [dir, other]);
    assert.deepEqual(results.map((job) => job.status), ["rejected", "rejected", "fulfilled"]);
    for (const job of results) {
      if (job.status === "rejected") assert.match(String(job.reason), /Film unavailable/);
    }
    assert.equal(readFileSync(path.join(other, "dist", "hero-film.mp4"), "utf8"), "generated film");
    fail = false;
    assert.deepEqual(await Promise.all(concurrent()), [true, true]);
    assert.deepEqual(calls, [dir, other, dir]);
    assert.equal(readFileSync(path.join(dir, "dist", "hero-film.mp4"), "utf8"), "generated film");
    // A completed job must not mask later changes to the built output.
    writeFileSync(path.join(dir, "dist", "index.html"), "<html><body>Updated</body></html>");
    assert.equal(await finishBuiltSiteWithFilm(dir), true);
    assert.match(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), /data-scroll-film/);
    assert.equal(calls.length, 3);
  } finally {
    setOpeningFilmGenerator(null);
    removeTempDir(dir);
  }
});

test("only a successful full build finish clears the rebuild mark, including a joined finish", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-rebuild-mark-"));
  try {
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(path.join(dir, "dist", "index.html"), "<html><body>Home</body></html>");
    mkdirSync(path.join(dir, ".hitchhiker", "assets", "generated"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "interview.json"), JSON.stringify({ answers: [
      { id: "Q-22", value: "Make videos with Grok Imagine", status: "ANSWERED" },
    ] }));
    setOpeningFilmGenerator(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      writeFileSync(path.join(dir, ".hitchhiker", "assets", "generated", "hero-film.mp4"), "generated film");
    });

    markSiteNeedsRebuild(dir);
    await finishBuiltSiteWithFilm(dir);
    assert.equal(siteNeedsRebuild(dir).needed, true);

    markSiteNeedsRebuild(dir);
    const generated = path.join(dir, ".hitchhiker", "assets", "generated", "hero-film.mp4");
    unlinkSync(generated);
    setOpeningFilmGenerator(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      writeFileSync(generated, "generated film");
    });
    await Promise.all([finishBuiltSiteWithFilm(dir), finishBuiltSiteWithFilm(dir, true)]);
    assert.equal(siteNeedsRebuild(dir).needed, false);
  } finally {
    setOpeningFilmGenerator(null);
    removeTempDir(dir);
  }
});

test("scroll film is written onto the homepage with the chosen file", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-home-"));
  try {
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    mkdirSync(path.join(dir, ".hitchhiker", "assets", "generated"), { recursive: true });
    writeFileSync(
      path.join(dir, "dist", "index.html"),
      `<!doctype html><html><body><section><h1>Farm</h1></section><section><h2>Listings</h2></section></body></html>`,
    );
    writeFileSync(path.join(dir, ".hitchhiker", "assets", "generated", "opening.mp4"), "fake-mp4");
    writeFileSync(path.join(dir, "dist", "opening.jpg"), "fake-jpg");
    const file = writeScrollFilm(dir, "opening.mp4", "opening.jpg");
    assert.equal(file, homepagePath(dir));
    assert.equal(existsSync(path.join(dir, "dist", "opening.mp4")), true);
    const html = readFileSync(file, "utf8");
    assert.match(html, /opening\.mp4/);
    assert.match(html, /data-scroll-film/);
    assert.equal(html.includes("The section after the opening film."), false);
    assert.equal(html.includes("data-scroll-film-awaiting"), false);
  } finally {
    removeTempDir(dir);
  }
});

test("replacing an opening film and poster with the same filenames refreshes both copies", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-replace-"));
  try {
    const dist = path.join(dir, "dist");
    mkdirSync(dist);
    writeFileSync(path.join(dist, "index.html"), "<html><body>Home</body></html>");
    for (const version of ["one", "two"]) {
      const folder = path.join(dir, ".hitchhiker", "uploads", version);
      mkdirSync(folder, { recursive: true });
      const movie = path.join(folder, "clip #1.mp4");
      const poster = path.join(folder, "still #1.jpg");
      writeFileSync(movie, "video " + version);
      writeFileSync(poster, "poster " + version);
      const home = writeScrollFilm(dir, movie, poster);
      assert.equal(readFileSync(path.join(dist, "clip #1.mp4"), "utf8"), "video " + version);
      assert.equal(readFileSync(path.join(dist, "still #1.jpg"), "utf8"), "poster " + version);
      assert.match(readFileSync(home, "utf8"), /src="clip%20%231\.mp4"/);
    }
    const generated = path.join(dir, ".hitchhiker", "assets", "generated");
    mkdirSync(generated, { recursive: true });
    mkdirSync(path.join(dir, "public"));
    writeFileSync(path.join(dir, "public", "hero-film.mp4"), "old");
    for (const version of ["one", "two"]) {
      writeFileSync(path.join(generated, "hero-film.mp4"), version);
      writeScrollFilm(dir, "hero-film.mp4", "");
      assert.equal(readFileSync(path.join(dist, "hero-film.mp4"), "utf8"), version);
    }
  } finally {
    removeTempDir(dir);
  }
});

test("scroll film binds Imagine output and owner uploads onto the built homepage", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-bind-"));
  try {
    mkdirSync(path.join(dir, "out"), { recursive: true });
    mkdirSync(path.join(dir, "src", "assets", "generated", "clips"), { recursive: true });
    mkdirSync(path.join(dir, ".hitchhiker", "uploads", "owner"), { recursive: true });
    writeFileSync(path.join(dir, "package.json"), `${JSON.stringify({ dependencies: { next: "15.0.0" } })}\n`);
    writeFileSync(
      path.join(dir, "out", "index.html"),
      `<!doctype html><html><body><section><h1>Farm</h1></section><section><h2>Listings</h2></section></body></html>`,
    );
    writeFileSync(path.join(dir, "src", "assets", "generated", "clips", "hero-film.mp4"), "imagine-mp4");
    writeFileSync(path.join(dir, ".hitchhiker", "uploads", "owner", "hero-film.jpg"), "owner-jpg");
    const file = writeScrollFilm(dir, "hero-film.mp4", "hero-film.jpg");
    assert.equal(file, path.join(dir, "out", "index.html"));
    assert.equal(file, homepagePath(dir));
    assert.equal(readFileSync(path.join(dir, "out", "hero-film.mp4"), "utf8"), "imagine-mp4");
    assert.equal(readFileSync(path.join(dir, "out", "hero-film.jpg"), "utf8"), "owner-jpg");
    const html = readFileSync(file, "utf8");
    assert.match(html, /hero-film\.mp4/);
    assert.equal(html.includes("The section after the opening film."), false);
    assert.equal(html.includes("Choose a video file for the opening"), false);
    assert.equal(existsSync(path.join(dir, "public", "index.html")), false);
  } finally {
    removeTempDir(dir);
  }
});

test("an existing prompt plan still rewrites the media plan and homepage film", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-rebuild-"));
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify({
        answers: [
          { id: "Q-22", value: "Make videos with Grok Imagine" },
          { id: "Q-22a", value: "A tractor crossing a field at dawn" },
        ],
      })}\n`,
    );
    const brief = "# Site Brief\n\n## Features\n\nA catalog.\n\n## Imagery\n\nMake videos with Grok Imagine.\n";
    await draftBriefPlan(dir, brief);
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify({ answers: [{ id: "Q-22", value: "Photos only, no video" }] })}\n`,
    );
    await draftBriefPlan(dir, "# Site Brief\n\n## Features\n\nA catalog.\n\n## Imagery\n\nPhotos only, no video.\n");
    const plan = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "media-plan.json"), "utf8")) as {
      source: string;
      resolved: { kind: string };
    };
    assert.equal(plan.source, "photos");
    assert.equal(plan.resolved.kind, "still");
    const homepage = path.join(dir, "dist", "index.html");
    if (existsSync(homepage)) {
      assert.equal(readFileSync(homepage, "utf8").includes("data-scroll-film"), false);
    }
    const slots = readFileSync(path.join(dir, ".hitchhiker", "assets", "slots.json"), "utf8");
    assert.equal(slots.includes("grok-imagine-video"), false);
  } finally {
    removeTempDir(dir);
  }
});
