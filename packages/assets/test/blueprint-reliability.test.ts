/**
 * Spec 017b reliability: no silent paid REST, draw locks, stale recovery,
 * quote parity, and generated image formats.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  approveScene,
  invalidateBlueprintCache,
  preflightBlueprintPlan,
  readBlueprintCache,
  readBlueprints,
  recordSceneCandidates,
  sceneCandidateRel,
  writeDesignLock,
  writeSectionLineup,
} from "@hitchhiker/engine";
import {
  generateSceneBatch,
  quoteSceneBatch,
  quoteTransitionBatch,
} from "../src/blueprint-generate.ts";
import { acquireDrawLock, readGeneration, recoverInterruptedJobs, releaseDrawLock } from "../src/generation-state.ts";
import { resolveImagineProvider } from "../src/imagine-provider.ts";
import { removeTempDir } from "./remove-temp.ts";

const KEY = "xai-test-key-reliability-do-not-leak";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9, 9, 8, 7]);
const WEBP = Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2, 3, 4]);
const WHEN = "2026-12-27T12:00:00.000Z";

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-blueprint-rel-"));
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function pngB64(tag: string): string {
  return Buffer.concat([PNG, Buffer.from(tag)]).toString("base64");
}

function project(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "config.json"), `${JSON.stringify({ imagineBudgetUsd: 5 })}\n`);
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
}

function paid(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: true })}\n`);
}

test("a saved key never starts paid REST unless media.json opted in", async () => {
  const dir = tempDir();
  try {
    project(dir);
    let fetches = 0;
    const fetchImpl: typeof fetch = async () => {
      fetches += 1;
      throw new Error("paid API must stay off");
    };
    await assert.rejects(() => resolveImagineProvider(dir, { key: KEY, fetchImpl }), /Sign in to the Grok CLI/);
    await assert.rejects(
      () => generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "hero" }),
      /Sign in to the Grok CLI/,
    );
    assert.equal(fetches, 0);
  } finally {
    removeTempDir(dir);
  }
});

test("subscription quotes stay at $0 and match the later draw counts", async () => {
  const dir = tempDir();
  try {
    project(dir);
    const quote = quoteSceneBatch(dir, { sectionId: "hero" });
    assert.equal(quote.usd, 0);
    assert.match(quote.lines.join(" "), /\$0 API cost \(Grok subscription\)/);
    assert.match(quote.lines.join(" "), /hero: 4 stills/);
    const plan = preflightBlueprintPlan(dir);
    assert.equal(plan.heroCandidates, 4);
    let draws = 0;
    const spawn = async (request: { args: readonly string[] }) => {
      draws += 1;
      const promptFlag = request.args.indexOf("--prompt-file");
      const promptFile = request.args[promptFlag + 1];
      const text = readFileSync(promptFile ?? "", "utf8");
      const dest = /Save the image bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, PNG);
      return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
    };
    const drawn = await generateSceneBatch(dir, { confirmed: true, sectionId: "hero", spawn, env: {} });
    assert.equal(draws, 4);
    assert.equal(drawn[0]?.files.length, 4);
  } finally {
    removeTempDir(dir);
  }
});

test("opted-in API quotes match the assets drawn", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    const quote = quoteSceneBatch(dir, { sectionId: "hero" });
    assert.equal(quote.usd, 0.08);
    let posts = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        posts += 1;
        return json(200, { data: [{ b64_json: pngB64(`q${posts}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "hero" });
    assert.equal(posts, 4);
    const hero = sceneCandidateRel("hero", 1);
    approveScene(dir, "hero", hero, WHEN);
    const pathRel = sceneCandidateRel("path", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "path"), { recursive: true });
    writeFileSync(path.join(dir, pathRel), PNG);
    recordSceneCandidates(dir, "path", [{ file: pathRel, sha256: "x", prompt: "path" }]);
    approveScene(dir, "path", pathRel, WHEN);
    const seams = quoteTransitionBatch(dir, { resolution: "480p" });
    assert.equal(seams.usd, 0.5);
    assert.match(seams.lines.join(" "), /1 clips/);
  } finally {
    removeTempDir(dir);
  }
});

test("a second draw for the same section is refused while the first lock holds", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    await acquireDrawLock(dir, "scene:hero");
    await assert.rejects(
      () => generateSceneBatch(dir, { key: KEY, confirmed: true, sectionId: "hero", fetchImpl: async () => json(200, {}) }),
      /already in progress/,
    );
    await releaseDrawLock(dir, "scene:hero");
  } finally {
    removeTempDir(dir);
  }
});

test("restart recovers a stale in-progress job and keeps an approved file", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    const approved = sceneCandidateRel("hero", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    writeFileSync(path.join(dir, approved), PNG);
    recordSceneCandidates(dir, "hero", [{ file: approved, sha256: "x", prompt: "hero" }]);
    mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "assets", "generation.json"),
      `${JSON.stringify({
        assets: [
          {
            assetId: "scene:hero:2",
            status: "generating",
            provider: "api",
            requestId: "",
            holdId: "scenehero2",
            quoteUsd: 0.02,
            inputHash: "old",
            file: "reference/scenes/hero/option-2.png",
            kind: "image",
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
        ],
      })}\n`,
    );
    const recovered = await recoverInterruptedJobs(dir);
    assert.equal(recovered[0]?.status, "needs-review");
    assert.equal((await readGeneration(dir, "scene:hero:2"))?.status, "needs-review");
    assert.deepEqual(readFileSync(path.join(dir, approved)), PNG);
    let posts = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        posts += 1;
        return json(200, { data: [{ b64_json: pngB64(`r${posts}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    await assert.rejects(
      () => generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "hero" }),
      /needs review/,
    );
    assert.equal(posts, 0);
    assert.equal(existsSync(path.join(dir, approved)), true);
    assert.equal(readBlueprints(dir).sections[0]?.candidates.some((item) => item.file === approved), true);
  } finally {
    removeTempDir(dir);
  }
});

test("generated jpeg bytes are saved with a jpg extension", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        return json(200, { data: [{ b64_json: JPEG.toString("base64") }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    const drawn = await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "hero" });
    assert.equal(drawn[0]?.files.every((file) => file.endsWith(".jpg")), true);
    assert.deepEqual(readFileSync(path.join(dir, drawn[0]?.files[0] ?? "")), JPEG);
    assert.equal(existsSync(path.join(dir, "reference", "scenes", "hero", "option-1.png")), false);
  } finally {
    removeTempDir(dir);
  }
});

test("regenerating a png option as webp drops the old png and caches the webp path", async () => {
  const dir = tempDir();
  try {
    project(dir);
    const spawnBytes = (bytes: Buffer) => async (request: { args: readonly string[] }) => {
      const promptFlag = request.args.indexOf("--prompt-file");
      const promptFile = request.args[promptFlag + 1];
      const text = readFileSync(promptFile ?? "", "utf8");
      const dest = /Save the image bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, bytes);
      return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
    };
    await generateSceneBatch(dir, { confirmed: true, sectionId: "hero", spawn: spawnBytes(PNG), env: {} });
    assert.equal(existsSync(path.join(dir, "reference", "scenes", "hero", "option-1.png")), true);
    invalidateBlueprintCache(dir, { scenes: ["hero"] });
    unlinkSync(path.join(dir, ".hitchhiker", "assets", "generation.json"));
    const drawn = await generateSceneBatch(dir, {
      confirmed: true,
      sectionId: "hero",
      spawn: spawnBytes(WEBP),
      env: {},
    });
    assert.equal(drawn[0]?.files.every((file) => file.endsWith(".webp")), true);
    assert.equal(existsSync(path.join(dir, "reference", "scenes", "hero", "option-1.png")), false);
    assert.deepEqual(readFileSync(path.join(dir, "reference", "scenes", "hero", "option-1.webp")), WEBP);
    const cached = readBlueprintCache(dir).scenes["hero:1"];
    assert.equal(typeof cached === "object" && cached.file.endsWith("option-1.webp"), true);
    writeFileSync(path.join(dir, "reference", "scenes", "hero", "option-1.png"), PNG);
    let draws = 0;
    const again = await generateSceneBatch(dir, {
      confirmed: true,
      sectionId: "hero",
      spawn: async () => {
        draws += 1;
        throw new Error("cache hit must not redraw");
      },
      env: {},
    });
    assert.equal(draws, 0);
    assert.equal(again[0]?.files.every((file) => file.endsWith(".webp")), true);
    assert.deepEqual(readFileSync(path.join(dir, again[0]?.files[0] ?? "")), WEBP);
  } finally {
    removeTempDir(dir);
  }
});

