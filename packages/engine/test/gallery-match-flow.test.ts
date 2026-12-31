import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  awaitGalleryMatch,
  continueTailored,
  emptyTailored,
  ensureGalleryMatchReady,
  liveGalleryMatchAllowed,
  loadGallery,
  matchGalleryWithGrok,
  openInterview,
  pickTailoredFour,
  prepareTailoredGallery,
  scheduleGalleryMatch,
  setGalleryMatchThink,
  showGalleryMatchNow,
  skipTailored,
  sourceGalleryPool,
  writeTailored,
  type ThinkRequest,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const packFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "knowledge", "galleries", "curated.json");
const previewDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "knowledge", "galleries", "previews");

test("interview answers start a Grok gallery match and the gallery opens on those four sites", async () => {
  const pack = loadGallery(packFile);
  const pool = sourceGalleryPool(pack);
  assert.ok(pool.length >= 8);
  assert.equal(pool.every((entry) => entry.sourceName !== "Direct pick"), true);
  const curatedFirst = pickTailoredFour(pack, { answers: [{ id: "Q-01", value: "Finca Directa" }] });
  const unused = pool.filter((entry) => !curatedFirst.some((card) => card.url === entry.url));
  assert.ok(unused.length >= 8);
  const firstIds = unused.slice(0, 4).map((entry) => entry.id ?? entry.name);
  const secondIds = unused.slice(4, 8).map((entry) => entry.id ?? entry.name);
  const calls: ThinkRequest<{ ids: string[] }>[] = [];
  let nextIds = firstIds;
  setGalleryMatchThink(async (req) => {
    calls.push(req as ThinkRequest<{ ids: string[] }>);
    return { value: { ids: nextIds }, raw: JSON.stringify({ ids: nextIds }), durationMs: 1, cassette: "live" };
  });
  const dir = mkdtempSync(path.join(tmpdir(), "hh-gallery-match-"));
  try {
    const session = await openInterview(dir, "standard");
    assert.equal(session.next()?.id, "Q-01");
    await session.command({ type: "answer", text: "Finca Directa" });
    await awaitGalleryMatch(dir);
    assert.equal(calls.length, 0);
    await session.command({
      type: "answer",
      text: "A farmland listing marketplace for farmers and expats in Costa Rica.",
    });
    await awaitGalleryMatch(dir);
    assert.ok(calls.length >= 1);
    const first = calls[0];
    assert.equal(first?.task, "gallery-match");
    assert.equal(first?.effort, "medium");
    assert.equal(first?.maxTurns, 8);
    assert.equal(first?.timeoutMs, 300_000);
    assert.equal(first?.webSearch, true);
    const input = JSON.parse(first?.input ?? "{}") as {
      catalog?: { id?: string; name?: string; industry?: string; style?: string; sourceName?: string }[];
      search?: boolean;
    };
    assert.equal(input.search, true);
    assert.ok((input.catalog ?? []).length >= 4);
    assert.equal((input.catalog ?? []).every((row) => row.id !== undefined && row.name !== undefined), true);
    assert.equal((input.catalog ?? []).some((row) => row.sourceName !== undefined), false);
    const opened = await ensureGalleryMatchReady(dir, pack);
    assert.deepEqual(
      opened.map((entry) => entry.id ?? entry.name),
      firstIds,
    );
    const shown = prepareTailoredGallery(dir, pack);
    assert.deepEqual(
      shown.cards.map((entry) => entry.id ?? entry.name),
      firstIds,
    );
    for (const entry of shown.cards) {
      const id = entry.id ?? entry.name;
      assert.equal(existsSync(path.join(previewDir, `${id}.jpg`)), true);
    }
    assert.notDeepEqual(
      curatedFirst.map((entry) => entry.id ?? entry.name),
      firstIds,
    );

    nextIds = secondIds;
    const before = calls.length;
    await session.command({ type: "answer", text: "Use the name already given." });
    await awaitGalleryMatch(dir);
    assert.equal(calls.length, before);
    scheduleGalleryMatch(dir, "taste");
    await awaitGalleryMatch(dir);
    assert.ok(calls.length > before);
    const refreshed = await ensureGalleryMatchReady(dir, pack);
    assert.deepEqual(
      refreshed.map((entry) => entry.id ?? entry.name),
      secondIds,
    );
    const saved = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "gallery-match.json"), "utf8")) as {
      source: string;
      ids: string[];
    };
    assert.equal(saved.source, "grok");
    assert.deepEqual(saved.ids, secondIds);
  } finally {
    setGalleryMatchThink(null);
    removeTempDir(dir);
  }
});

test("a failed gallery search retries once from the catalog", async () => {
  const pack = loadGallery(packFile);
  const ids = sourceGalleryPool(pack).slice(0, 4).map((entry) => entry.id ?? entry.name);
  const calls: ThinkRequest<{ ids: string[] }>[] = [];
  setGalleryMatchThink(async (req) => {
    calls.push(req as ThinkRequest<{ ids: string[] }>);
    if (req.webSearch !== false) throw new Error("response was not JSON");
    return { value: { ids }, raw: JSON.stringify({ ids }), durationMs: 1, cassette: "live" };
  });
  const dir = mkdtempSync(path.join(tmpdir(), "hh-gallery-retry-"));
  try {
    const picked = await matchGalleryWithGrok(
      dir,
      pack,
      [
        { id: "Q-01", value: "Finca Directa" },
        { id: "Q-02", value: "A farmland listing marketplace for farmers and expats in Costa Rica." },
      ],
      [],
    );
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.webSearch, true);
    assert.equal(calls[1]?.webSearch, false);
    assert.equal(calls[1]?.effort, "medium");
    assert.deepEqual(
      (picked ?? []).map((entry) => entry.id ?? entry.name),
      ids,
    );
  } finally {
    setGalleryMatchThink(null);
    removeTempDir(dir);
  }
});

test("gallery match falls back to the curated pool when Grok is unavailable", async () => {
  const pack = loadGallery(packFile);
  setGalleryMatchThink(async () => {
    throw new Error("Grok is unavailable.");
  });
  const dir = mkdtempSync(path.join(tmpdir(), "hh-gallery-fallback-"));
  try {
    const session = await openInterview(dir, "standard");
    await session.command({ type: "answer", text: "Finca Directa" });
    await session.command({
      type: "answer",
      text: "A farmland listing marketplace for farmers and expats in Costa Rica.",
    });
    await awaitGalleryMatch(dir);
    const opened = await ensureGalleryMatchReady(dir, pack);
    const curated = pickTailoredFour(pack, {
      answers: [
        { id: "Q-01", value: "Finca Directa" },
        { id: "Q-02", value: "A farmland listing marketplace for farmers and expats in Costa Rica." },
      ],
    });
    assert.equal(opened.length, 4);
    assert.deepEqual(
      opened.map((entry) => entry.url),
      curated.map((entry) => entry.url),
    );
    for (const entry of opened) {
      assert.equal(existsSync(path.join(previewDir, `${entry.id ?? entry.name}.jpg`)), true);
    }
    const saved = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "gallery-match.json"), "utf8")) as {
      source: string;
    };
    assert.equal(saved.source, "curated");
  } finally {
    setGalleryMatchThink(null);
    removeTempDir(dir);
  }
});

test("opening the gallery returns the curated four before a slow Grok match finishes", async () => {
  const pack = loadGallery(packFile);
  const curated = pickTailoredFour(pack, {
    answers: [
      { id: "Q-01", value: "Finca Directa" },
      { id: "Q-02", value: "A farmland listing marketplace for farmers and expats in Costa Rica." },
    ],
  });
  const grokIds = sourceGalleryPool(pack)
    .filter((entry) => !curated.some((card) => card.url === entry.url))
    .slice(0, 4)
    .map((entry) => entry.id ?? entry.name);
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  setGalleryMatchThink(async () => {
    await gate;
    return { value: { ids: grokIds }, raw: JSON.stringify({ ids: grokIds }), durationMs: 1, cassette: "live" };
  });
  const dir = mkdtempSync(path.join(tmpdir(), "hh-gallery-open-"));
  try {
    const session = await openInterview(dir, "standard");
    await session.command({ type: "answer", text: "Finca Directa" });
    await session.command({
      type: "answer",
      text: "A farmland listing marketplace for farmers and expats in Costa Rica.",
    });
    const started = Date.now();
    const shown = showGalleryMatchNow(dir, pack);
    assert.ok(Date.now() - started < 500);
    assert.deepEqual(
      shown.map((entry) => entry.url),
      curated.map((entry) => entry.url),
    );
    release?.();
    await awaitGalleryMatch(dir);
    const ready = showGalleryMatchNow(dir, pack);
    assert.deepEqual(
      ready.map((entry) => entry.id ?? entry.name),
      grokIds,
    );
  } finally {
    release?.();
    setGalleryMatchThink(null);
    removeTempDir(dir);
  }
});

test("a continued or skipped gallery does not start another match", async () => {
  let calls = 0;
  setGalleryMatchThink(async () => {
    calls += 1;
    return { value: { ids: [] }, raw: "{\"ids\":[]}", durationMs: 1, cassette: "live" };
  });
  const dir = mkdtempSync(path.join(tmpdir(), "hh-gallery-closed-"));
  try {
    writeTailored(dir, continueTailored(emptyTailored()));
    const session = await openInterview(dir, "standard");
    await session.command({ type: "answer", text: "Finca Directa" });
    scheduleGalleryMatch(dir);
    await awaitGalleryMatch(dir);
    assert.equal(calls, 0);

    writeTailored(dir, skipTailored(emptyTailored()));
    scheduleGalleryMatch(dir);
    await awaitGalleryMatch(dir);
    assert.equal(calls, 0);
  } finally {
    setGalleryMatchThink(null);
    removeTempDir(dir);
  }
});

test("cassette replay and Playwright do not allow a live gallery match", async () => {
  setGalleryMatchThink(null);
  assert.equal(liveGalleryMatchAllowed({ HH_CASSETTE: "replay" }), false);
  assert.equal(liveGalleryMatchAllowed({ HH_PLAYWRIGHT: "1" }), false);
  assert.equal(liveGalleryMatchAllowed({ TEST_WORKER_INDEX: "0" }), false);
  const pack = loadGallery(packFile);
  const previousCassette = process.env.HH_CASSETTE;
  const previousPlaywright = process.env.HH_PLAYWRIGHT;
  const previousWorker = process.env.TEST_WORKER_INDEX;
  process.env.HH_CASSETTE = "replay";
  const dir = mkdtempSync(path.join(tmpdir(), "hh-gallery-replay-"));
  try {
    const picked = await matchGalleryWithGrok(dir, pack, [{ id: "Q-01", value: "Finca Directa" }], []);
    assert.equal(picked, null);
  } finally {
    removeTempDir(dir);
    if (previousCassette === undefined) delete process.env.HH_CASSETTE;
    else process.env.HH_CASSETTE = previousCassette;
    if (previousPlaywright === undefined) delete process.env.HH_PLAYWRIGHT;
    else process.env.HH_PLAYWRIGHT = previousPlaywright;
    if (previousWorker === undefined) delete process.env.TEST_WORKER_INDEX;
    else process.env.TEST_WORKER_INDEX = previousWorker;
  }
});
