/**
 * Spec 028. Plan each variant once. Paid quotes use prices.ts for new work only.
 * Offline: fake credentials, local fixtures, no live provider calls.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  approveScene,
  blueprintNextAction,
  setBlueprintMode,
  writeDesignLock,
  writeSectionLineup,
} from "@hitchhiker/engine";
import { generateSceneBatch, planBlueprintGeneration, quoteSceneBatch } from "../src/blueprint-generate.ts";
import { quoteEdit, stillImageUsd } from "../src/prices.ts";
import { removeTempDir } from "./remove-temp.ts";

const KEY = "xai-test-key-spec-028-do-not-leak";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const WHEN = "2026-12-28T12:00:00.000Z";

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-spec-028-plan-"));
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function pngB64(tag: string): string {
  return Buffer.concat([PNG, Buffer.from(tag)]).toString("base64");
}

function project(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "config.json"), `${JSON.stringify({ imagineBudgetUsd: 20 })}\n`);
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "shop", title: "Shop", purpose: "Buy" },
    { id: "visit", title: "Visit", purpose: "Hours" },
  ]);
}

function paid(dir: string): void {
  writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: true })}\n`);
}

test("a named Shop action plans only Shop variants", async () => {
  const dir = tempDir();
  try {
    project(dir);
    setBlueprintMode(dir, "quick");
    let posts = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        posts += 1;
        return json(200, { data: [{ b64_json: pngB64(`hero${posts}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    paid(dir);
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, paidConfirmed: true, sectionId: "hero" });
    const { readBlueprints } = await import("@hitchhiker/engine");
    approveScene(dir, "hero", readBlueprints(dir).sections[0]?.candidates[0]?.file ?? "", WHEN);
    writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: false })}\n`);
    const next = blueprintNextAction(dir);
    assert.equal(next.action?.kind, "scene");
    const plan = planBlueprintGeneration(dir, next.action!);
    assert.deepEqual(
      plan.operations.map((item) => item.assetId),
      ["scene:shop:1"],
    );
    assert.equal(plan.outputCount, 1);
    assert.equal(plan.operations.every((item) => item.work === "new"), true);
    assert.match(plan.costLine, /\$0 API cost \(Grok subscription\)/);
    assert.match(plan.label, /Shop/);
    assert.match(plan.label, /1 option/);
  } finally {
    removeTempDir(dir);
  }
});

test("subscription plans report $0 and the true output count", () => {
  const dir = tempDir();
  try {
    project(dir);
    const next = blueprintNextAction(dir);
    const plan = planBlueprintGeneration(dir, next.action!);
    assert.equal(plan.usd, 0);
    assert.equal(plan.outputCount, 4);
    assert.match(plan.costLine, /\$0 API cost \(Grok subscription\)/);
    assert.match(plan.costLine, /4/);
  } finally {
    removeTempDir(dir);
  }
});

test("an opted-in partial cache hit quotes only new work, with every resubmitted source", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    setBlueprintMode(dir, "studio");
    let posts = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations") || url.endsWith("/v1/images/edits")) {
        posts += 1;
        return json(200, { data: [{ b64_json: pngB64(`img${posts}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, paidConfirmed: true, sectionId: "hero" });
    const { readBlueprints } = await import("@hitchhiker/engine");
    const heroFile = readBlueprints(dir).sections[0]?.candidates[0]?.file ?? "";
    approveScene(dir, "hero", heroFile, WHEN);
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, paidConfirmed: true, sectionId: "shop" });
    const shopPlan = planBlueprintGeneration(dir, {
      kind: "scene",
      sectionId: "shop",
      mode: "studio",
      variants: 4,
      resolution: "480p",
    });
    assert.equal(shopPlan.operations.filter((item) => item.work === "cached").length, 4);
    assert.equal(shopPlan.newCount, 0);
    assert.equal(shopPlan.usd, 0);

    const visitQuote = quoteSceneBatch(dir, { sectionId: "visit" });
    const sources = 1;
    const unit = quoteEdit({
      kind: "edit",
      model: "grok-imagine-image",
      resolution: "default",
      prompt: "scene",
      count: 1,
      sources,
    }).usd;
    assert.equal(visitQuote.usd, unit * 4);
    assert.equal(visitQuote.usd > stillImageUsd("grok-imagine-image") * 4, true);

    const heroAgain = quoteSceneBatch(dir, { sectionId: "hero" });
    assert.equal(heroAgain.usd, 0);
  } finally {
    removeTempDir(dir);
  }
});
