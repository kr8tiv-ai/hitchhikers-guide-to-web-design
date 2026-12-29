/**
 * Spec 036a Part 10: typography defaults land in build prompts and DESIGN.md.
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { writeDesignMd } from "../src/spec/design-outputs.ts";
import { SITE_RULES } from "../src/spec/site-rules.ts";
import { removeTempDir } from "./remove-temp.ts";

const BRIEF = [
  "## Vibe",
  "",
  "Calm editorial, warm and specific.",
  "",
  "## Motion",
  "",
  "Motion score: 2. Polished, not a spectacle.",
  "",
].join("\n");

test("SITE_RULES carry the generated-site typography defaults", () => {
  assert.match(SITE_RULES, /distinctive display face/i);
  assert.match(SITE_RULES, /quiet variable sans/i);
  assert.match(SITE_RULES, /sentence case/i);
  assert.match(SITE_RULES, /at most 3 weights/i);
  assert.match(SITE_RULES, /16-18px/);
  assert.match(SITE_RULES, /14-16px/);
  assert.match(SITE_RULES, /decorative lines/i);
  assert.equal(SITE_RULES.includes("!"), false);
});

test("DESIGN.md records the typography defaults the owner can override", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hh-036a-type-"));
  try {
    const file = writeDesignMd(dir, BRIEF);
    const design = readFileSync(file, "utf8");
    assert.match(design, /distinctive display face/i);
    assert.match(design, /quiet variable sans/i);
    assert.match(design, /sentence case/i);
    assert.match(design, /at most 3 weights/i);
    assert.match(design, /16-18px|16–18px/);
    assert.match(design, /14-16px|14–16px/);
  } finally {
    removeTempDir(dir);
  }
});
