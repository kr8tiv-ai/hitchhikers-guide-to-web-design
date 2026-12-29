import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  brandKitFromAnswers,
  ownerHasLogo,
  paidApiAllowed,
  pickLogo,
  refineLogo,
  sampleFontPairings,
  savePickedLogo,
  startLogoIdeas,
  useUploadedLogo,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

test("no logo leads to three options and a pick is saved in the branding kit", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-logo-"));
  try {
    assert.equal(ownerHasLogo("I do not have a logo."), false);
    const started = startLogoIdeas(dir, "Finca Directa");
    assert.equal(started.options.length, 3);
    const picked = pickLogo(dir, started.options[2]?.id ?? "");
    assert.equal(picked.pickedId, started.options[2]?.id);
    const saved = savePickedLogo(dir);
    assert.equal(saved.saved, true);
    const svg = readFileSync(path.join(dir, ".hitchhiker", "brand", "logo.svg"), "utf8");
    assert.match(svg, /Finca Directa/);
    const refined = refineLogo(dir, "Finca Directa", "make it simpler");
    assert.equal(refined.options.length, 3);
    assert.match(refined.options[0]?.caption ?? "", /plain|small mark|one weight/i);
  } finally {
    removeTempDir(dir);
  }
});

test("an uploaded logo skips generation", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-logo-up-"));
  try {
    assert.equal(ownerHasLogo("I have a logo"), true);
    const bytes = Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"><text>Farm mark</text></svg>");
    const state = useUploadedLogo(dir, "mark.svg", bytes);
    assert.equal(state.uploaded, true);
    assert.equal(state.saved, true);
    assert.equal(state.pickedId, "logo.svg");
    const saved = readFileSync(path.join(dir, ".hitchhiker", "brand", "logo.svg"));
    assert.equal(saved.equals(bytes), true);
    const note = readFileSync(path.join(dir, ".hitchhiker", "brand", "LOGO.txt"), "utf8");
    assert.match(note, /logo\.svg/);
  } finally {
    removeTempDir(dir);
  }
});

test("the branding kit fills name, logo, personality, light, colors, fonts, references, taste, and memorable moment", () => {
  const kit = brandKitFromAnswers([
    { id: "Q-01", value: "Finca Directa" },
    { id: "Q-04", value: "I do not have a logo" },
    { id: "Q-15", value: "Calm, natural" },
    { id: "Q-16", value: "Bright and airy" },
    { id: "Q-17", value: "Forest green and warm paper" },
    { id: "Q-18", value: "olsonkundig.com" },
    { id: "Q-19", value: "Suggest fonts" },
    { id: "Q-20", value: "A slow drone over the valley" },
  ]);
  assert.match(kit.markdown, /## Name/);
  assert.match(kit.markdown, /Finca Directa/);
  assert.match(kit.markdown, /## Logo/);
  assert.match(kit.markdown, /## Personality/);
  assert.match(kit.markdown, /Calm, natural/);
  assert.match(kit.markdown, /## Taste/);
  assert.match(kit.markdown, /Bright and airy/);
  assert.match(kit.markdown, /Forest green/);
  assert.match(kit.markdown, /## Type/);
  assert.match(kit.markdown, /## References/);
  assert.match(kit.markdown, /olsonkundig.com/);
  assert.match(kit.markdown, /## Memorable moment/);
  assert.match(kit.markdown, /slow drone/);
  const pairs = sampleFontPairings();
  assert.equal(pairs.length, 3);
  assert.ok(pairs[0]?.sample.includes("headlines"));
});

test("the paid API stays off unless the owner opted in", () => {
  assert.equal(paidApiAllowed(false), false);
  assert.equal(paidApiAllowed(true), true);
});
