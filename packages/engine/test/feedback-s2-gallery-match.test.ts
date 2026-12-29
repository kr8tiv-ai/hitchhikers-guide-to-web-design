import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadGallery } from "../src/guide/suggest.ts";
import {
  cardDescription,
  pickTailoredFour,
  tailoredCards,
} from "../src/guide/tailored-gallery.ts";
import {
  liveGalleryMatchAllowed,
  matchGalleryWithGrok,
  setGalleryMatchThink,
  setGalleryPreviewCapture,
  showGalleryMatchNow,
} from "../src/guide/gallery-match.ts";
import { removeTempDir } from "./remove-temp.ts";

const packFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "knowledge", "galleries", "curated.json");
const previewDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "knowledge", "galleries", "previews");

const BAKERY_ANSWERS = [
  { id: "Q-01", value: "Sunrise Bakery" },
  { id: "Q-02", value: "Sourdough bakery and morning cafe in Edmonton for neighborhood locals" },
];

const FOOD_OR_LOCAL = new Set([
  "food-drink",
  "bakery",
  "cafe",
  "restaurant",
  "restaurant-hotel",
  "local-services",
  "trades",
  "health",
]);

test("the pack has no duplicate descriptions and other stays at most 15 percent", () => {
  const pack = loadGallery(packFile);
  const descriptions = pack.map((entry) => cardDescription(entry).trim().toLowerCase());
  assert.equal(new Set(descriptions).size, descriptions.length);
  const other = pack.filter((entry) => entry.industry === "other").length;
  assert.ok(other / pack.length <= 0.15, `other is ${other} of ${pack.length}`);
  for (const entry of pack) {
    const id = entry.id ?? entry.name;
    assert.equal(existsSync(path.join(previewDir, `${id}.jpg`)), true, id);
  }
});

test("bakery answers pick food, drink, or local sites with four different descriptions", () => {
  const pack = loadGallery(packFile);
  const picks = pickTailoredFour(pack, { answers: BAKERY_ANSWERS });
  assert.equal(picks.length, 4);
  const localish = picks.filter((entry) => FOOD_OR_LOCAL.has(entry.industry));
  assert.ok(localish.length >= 2, picks.map((entry) => `${entry.name}:${entry.industry}`).join(", "));
  const descriptions = tailoredCards(picks).map((card) => card.description.trim().toLowerCase());
  assert.equal(new Set(descriptions).size, 4);
});

test("a stubbed Grok search can add found sites with previews", async () => {
  const pack = loadGallery(packFile);
  const dir = mkdtempSync(path.join(tmpdir(), "hh-s2-search-"));
  const found = [
    {
      id: "found-neighborhood-bakery",
      name: "Found Neighborhood Bakery",
      url: "https://example.com/found-neighborhood-bakery",
      sourceName: "Siteinspire",
      industry: "bakery",
      why: "Found Neighborhood Bakery opens on warm bread and a short morning counter for nearby regulars.",
    },
    {
      id: "found-corner-cafe",
      name: "Found Corner Cafe",
      url: "https://example.com/found-corner-cafe",
      sourceName: "Land-book",
      industry: "cafe",
      why: "Found Corner Cafe keeps the morning room quiet and puts the daily bake beside a short menu.",
    },
    {
      id: "found-local-bakery",
      name: "Found Local Bakery",
      url: "https://example.com/found-local-bakery",
      sourceName: "Awwwards",
      industry: "bakery",
      why: "Found Local Bakery shows the oven first and leaves the order path in a small header action.",
    },
    {
      id: "found-street-cafe",
      name: "Found Street Cafe",
      url: "https://example.com/found-street-cafe",
      sourceName: "Godly",
      industry: "cafe",
      why: "Found Street Cafe uses a wide shop window and a short line about the coffee roasted nearby.",
    },
  ];
  setGalleryMatchThink(async (req) => {
    const input = JSON.parse(req.input) as { search?: boolean; galleries?: string[]; paidApi?: boolean };
    assert.equal(req.task, "gallery-match");
    assert.equal(input.search, true);
    assert.equal(input.paidApi, false);
    assert.ok((input.galleries ?? []).some((name) => /godly/i.test(name)));
    assert.ok((input.galleries ?? []).some((name) => /siteinspire/i.test(name)));
    return {
      value: { ids: [], sites: found },
      raw: JSON.stringify({ ids: [], sites: found }),
      durationMs: 1,
      cassette: "live",
    };
  });
  setGalleryPreviewCapture(async (_url, dest) => {
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAACaAAAAAAAAAAAAAAAABEQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB/9j/4AAQSkZJRgABAQEB/9j/4A==", "base64"));
    return existsSync(dest);
  });
  try {
    const picked = await matchGalleryWithGrok(dir, pack, BAKERY_ANSWERS, []);
    assert.ok(picked !== null);
    assert.equal(picked.length, 4);
    for (const site of found) {
      assert.equal(picked.some((entry) => entry.url === site.url), true, site.url);
      assert.equal(existsSync(path.join(dir, ".hitchhiker", "gallery-previews", `${site.id}.jpg`)), true, site.id);
    }
  } finally {
    setGalleryMatchThink(null);
    setGalleryPreviewCapture(null);
    removeTempDir(dir);
  }
});

test("when the Grok stub fails the local bakery picks are used", async () => {
  const pack = loadGallery(packFile);
  setGalleryMatchThink(async () => {
    throw new Error("Search is unavailable.");
  });
  const dir = mkdtempSync(path.join(tmpdir(), "hh-s2-fallback-"));
  try {
    const grok = await matchGalleryWithGrok(dir, pack, BAKERY_ANSWERS, []);
    assert.equal(grok, null);
    const local = pickTailoredFour(pack, { answers: BAKERY_ANSWERS });
    assert.equal(local.length, 4);
    assert.ok(local.filter((entry) => FOOD_OR_LOCAL.has(entry.industry)).length >= 2);
  } finally {
    setGalleryMatchThink(null);
    removeTempDir(dir);
  }
});

test("opening the gallery does not wait on Grok and cassette replay stays offline", async () => {
  const pack = loadGallery(packFile);
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  setGalleryMatchThink(async () => {
    await gate;
    return { value: { ids: [] }, raw: "{\"ids\":[]}", durationMs: 1, cassette: "live" };
  });
  const dir = mkdtempSync(path.join(tmpdir(), "hh-s2-open-"));
  try {
    const started = Date.now();
    const shown = showGalleryMatchNow(dir, pack);
    assert.ok(Date.now() - started < 500);
    assert.equal(shown.length, 4);
    release?.();
  } finally {
    release?.();
    setGalleryMatchThink(null);
    removeTempDir(dir);
  }
  setGalleryMatchThink(null);
  assert.equal(liveGalleryMatchAllowed({ HH_CASSETTE: "replay" }), false);
  const previous = process.env.HH_CASSETTE;
  process.env.HH_CASSETTE = "replay";
  const replayDir = mkdtempSync(path.join(tmpdir(), "hh-s2-replay-"));
  try {
    const picked = await matchGalleryWithGrok(replayDir, pack, BAKERY_ANSWERS, []);
    assert.equal(picked, null);
  } finally {
    removeTempDir(replayDir);
    if (previous === undefined) delete process.env.HH_CASSETTE;
    else process.env.HH_CASSETTE = previous;
  }
});
