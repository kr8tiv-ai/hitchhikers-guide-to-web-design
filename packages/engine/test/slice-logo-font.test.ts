/**
 * Offline checks for logo retry, a saved brand logo, and stable font pairing ids.
 * These tests never call Grok Imagine or the paid xAI API.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { sampleFontPairings } from "../src/brand/font-pairings.ts";
import {
  failLogoImagine,
  logoIdeasFailed,
  logoIdeasPending,
  readLogoIdeas,
  retryLogoImagine,
  savedLogoFile,
  startLogoIdeas,
} from "../src/brand/logo-ideas.ts";
import { removeTempDir } from "./remove-temp.ts";

test("retryLogoImagine puts failed options back to loading with the same prompts", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-logo-retry-"));
  try {
    const started = startLogoIdeas(dir, "Finca Directa");
    const prompts = started.options.map((option) => option.prompt);
    const failed = failLogoImagine(dir, "Grok Imagine could not draw this step.");
    assert.equal(failed.options.every((option) => option.status === "failed"), true);
    assert.equal(logoIdeasFailed(failed), true);
    assert.equal(logoIdeasPending(failed), false);
    const retried = retryLogoImagine(dir);
    assert.equal(retried.imagineError, "");
    assert.equal(retried.options.every((option) => option.status === "loading"), true);
    assert.deepEqual(
      retried.options.map((option) => option.prompt),
      prompts,
    );
    assert.equal(logoIdeasPending(retried), true);
    assert.equal(logoIdeasFailed(retried), false);
    const again = readLogoIdeas(dir);
    assert.deepEqual(
      again.options.map((option) => option.prompt),
      prompts,
    );
  } finally {
    removeTempDir(dir);
  }
});

test("savedLogoFile finds a logo written at .hitchhiker/brand/logo.png", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-logo-saved-"));
  try {
    assert.equal(savedLogoFile(dir), null);
    const brand = path.join(dir, ".hitchhiker", "brand");
    mkdirSync(brand, { recursive: true });
    const file = path.join(brand, "logo.png");
    writeFileSync(file, Buffer.from("saved-logo-png"));
    assert.equal(savedLogoFile(dir), file);
  } finally {
    removeTempDir(dir);
  }
});

test("savedLogoFile finds a Q-04 logo kept in uploads", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-logo-q04-"));
  try {
    const uploads = path.join(dir, ".hitchhiker", "uploads");
    const brand = path.join(dir, ".hitchhiker", "brand");
    mkdirSync(uploads, { recursive: true });
    mkdirSync(brand, { recursive: true });
    const uploaded = path.join(uploads, "hh-abcd1234-mark.png");
    writeFileSync(uploaded, Buffer.from("q04-logo"));
    writeFileSync(
      path.join(brand, "logo-intake.json"),
      `${JSON.stringify({ safeName: "hh-abcd1234-mark.png", questionId: "Q-04" }, null, 2)}\n`,
      "utf8",
    );
    assert.equal(savedLogoFile(dir), uploaded);
  } finally {
    removeTempDir(dir);
  }
});

test("sampleFontPairings returns at least 3 pairs with id, display, body, and sample", () => {
  const first = sampleFontPairings();
  const second = sampleFontPairings();
  assert.equal(first.length >= 3, true);
  assert.deepEqual(
    first.map((pair) => pair.id),
    second.map((pair) => pair.id),
  );
  for (const pair of first) {
    assert.equal(typeof pair.id, "number");
    assert.equal(pair.display.trim() === "", false);
    assert.equal(pair.body.trim() === "", false);
    assert.equal(pair.sample.trim() === "", false);
    const picked = first.find((item) => String(item.id) === String(pair.id));
    assert.equal(picked?.display, pair.display);
    assert.equal(picked?.body, pair.body);
    assert.equal(picked?.sample, pair.sample);
  }
  assert.equal(new Set(first.map((pair) => pair.id)).size, first.length);
});
