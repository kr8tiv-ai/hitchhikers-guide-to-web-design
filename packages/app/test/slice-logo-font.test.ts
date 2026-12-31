/**
 * Offline desk helpers for logo retry, saved logos, and font pairing ids.
 * These tests never call Grok Imagine or the paid xAI API.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { failLogoImagine, savedLogoFile, startLogoIdeas } from "@hitchhiker/engine";
import {
  fontPairingById,
  logoIdeasFailed,
  retryLogoImagine,
  savedBrandLogo,
  stableFontPairings,
} from "../src/flow/logo-font.ts";
import { removeTempDir } from "./remove-temp.ts";

test("retryLogoImagine restores failed logo ideas to loading", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-app-logo-retry-"));
  try {
    const started = startLogoIdeas(dir, "Sunrise Bakery");
    const prompts = started.options.map((option) => option.prompt);
    failLogoImagine(dir, "Grok Imagine could not draw this step.");
    const retried = retryLogoImagine(dir);
    assert.equal(retried.options.every((option) => option.status === "loading"), true);
    assert.deepEqual(
      retried.options.map((option) => option.prompt),
      prompts,
    );
    assert.equal(logoIdeasFailed(retried), false);
  } finally {
    removeTempDir(dir);
  }
});

test("savedLogoFile finds .hitchhiker/brand/logo.png", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-app-logo-saved-"));
  try {
    const brand = path.join(dir, ".hitchhiker", "brand");
    mkdirSync(brand, { recursive: true });
    const file = path.join(brand, "logo.png");
    writeFileSync(file, Buffer.from("saved-logo-png"));
    assert.equal(savedLogoFile(dir), file);
    assert.equal(savedBrandLogo(dir), file);
  } finally {
    removeTempDir(dir);
  }
});

test("font pairings stay selectable by id", () => {
  const pairs = stableFontPairings();
  assert.equal(pairs.length >= 3, true);
  const first = pairs[0];
  assert.ok(first);
  const picked = fontPairingById(String(first.id));
  assert.equal(picked?.id, first.id);
  assert.equal(picked?.display, first.display);
  assert.equal(picked?.body, first.body);
  assert.equal(picked?.sample, first.sample);
});
