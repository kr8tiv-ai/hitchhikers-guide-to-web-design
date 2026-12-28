/**
 * Spec 025. A free subscription draw stays free when the CLI fails.
 * Paid REST needs an explicit choice, a fresh hold, and the saved opt-in.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addSceneCandidateBytes,
  approveScene,
  writeDesignLock,
  writeSectionLineup,
} from "@hitchhiker/engine";
import {
  generateAmbientAsset,
  generateSceneBatch,
  generateTransitionBatch,
  tweakSceneCandidate,
} from "../src/blueprint-generate.ts";
import { resolveImagineProvider } from "../src/imagine-provider.ts";
import { ImagineHandsBack, resolveDeskProvider } from "../src/section-generate.ts";
import { readPaidLedger } from "../src/spend-reserve.ts";
import { removeTempDir } from "./remove-temp.ts";

const KEY = "xai-test-key-spec-025-do-not-leak";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const WHEN = "2026-12-28T12:00:00.000Z";

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-spec-025-paid-"));
}

function project(dir: string, budget: number): void {
  mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "config.json"), `${JSON.stringify({ imagineBudgetUsd: budget })}\n`);
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: true })}\n`);
}

function failingCli() {
  return async () => ({ status: 1, stdout: "", stderr: "cli failed", timedOut: false, errorCode: null });
}

function countingFetch(posts: { count: number }): typeof fetch {
  return async () => {
    posts.count += 1;
    throw new Error("paid API must stay unused");
  };
}

async function assertIdleLedger(dir: string): Promise<void> {
  const ledger = await readPaidLedger(dir);
  assert.equal(ledger.heldUsd, 0);
  assert.equal(ledger.spentUsd, 0);
  assert.equal(ledger.holds.filter((hold) => hold.status !== "settled").length, 0);
}

test("a confirmed subscription draw with a failing CLI never posts to the paid API at budget 0", async () => {
  const dir = tempDir();
  try {
    project(dir, 0);
    const posts = { count: 0 };
    await assert.rejects(
      () =>
        generateSceneBatch(dir, {
          confirmed: true,
          sectionId: "hero",
          spawn: failingCli(),
          fetchImpl: countingFetch(posts),
          key: KEY,
          env: { XAI_API_KEY: KEY },
        }),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : "";
        assert.match(message, /paid API|subscription|CLI|Grok/i);
        assert.equal(message.includes(KEY), false);
        return true;
      },
    );
    assert.equal(posts.count, 0);
    await assertIdleLedger(dir);
  } finally {
    removeTempDir(dir);
  }
});

test("a confirmed subscription draw with a failing CLI never posts when budget is positive and paid was not chosen", async () => {
  const dir = tempDir();
  try {
    project(dir, 5);
    const posts = { count: 0 };
    await assert.rejects(
      () =>
        generateSceneBatch(dir, {
          confirmed: true,
          sectionId: "hero",
          spawn: failingCli(),
          fetchImpl: countingFetch(posts),
          key: KEY,
          env: { XAI_API_KEY: KEY },
        }),
      /paid|CLI|Grok|subscription/i,
    );
    assert.equal(posts.count, 0);
    await assertIdleLedger(dir);
  } finally {
    removeTempDir(dir);
  }
});

test("unsupported last-frame, browser hand-back, and CLI success never cross providers or leave holds", async () => {
  const dir = tempDir();
  try {
    project(dir, 5);
    const posts = { count: 0 };
    const fetchImpl = countingFetch(posts);
    const spawn = async (request: { args: readonly string[] }) => {
      const promptFlag = request.args.indexOf("--prompt-file");
      const promptFile = request.args[promptFlag + 1];
      const text = readFileSync(promptFile ?? "", "utf8");
      const dest = /Save the (?:image|video) bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, dest.endsWith(".mp4") ? Buffer.from("mp4-cli") : PNG);
      return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
    };

    const drawn = await generateSceneBatch(dir, {
      confirmed: true,
      sectionId: "hero",
      spawn,
      fetchImpl,
      key: KEY,
      env: {},
    });
    assert.equal(drawn[0]?.files.length, 4);
    assert.equal(posts.count, 0);
    await assertIdleLedger(dir);

    const hero = drawn[0]?.files[0] ?? "";
    assert.notEqual(hero, "");
    approveScene(dir, "hero", hero, WHEN);
    const pathOption = addSceneCandidateBytes(dir, "path", PNG, ".png");
    approveScene(dir, "path", pathOption.file, WHEN);

    await assert.rejects(
      () =>
        generateTransitionBatch(dir, {
          confirmed: true,
          from: "hero",
          to: "path",
          spawn: failingCli(),
          fetchImpl,
          key: KEY,
          env: { XAI_API_KEY: KEY },
        }),
      /paid API|CLI|Grok|subscription|transition/i,
    );
    assert.equal(posts.count, 0);
    await assertIdleLedger(dir);

    const cli = await resolveImagineProvider(dir, {
      spawn,
      fetchImpl,
      key: KEY,
      env: { XAI_API_KEY: KEY },
    });
    await cli.generateVideo({
      model: "grok-imagine-video-1.5",
      prompt: "Hold the last frame.",
      seconds: 4,
      resolution: "480p",
      image: hero,
      lastFrame: hero,
    });
    assert.equal(posts.count, 0);
    await assertIdleLedger(dir);

    await assert.rejects(
      () =>
        generateTransitionBatch(dir, {
          confirmed: true,
          from: "hero",
          to: "path",
          spawn,
          fetchImpl,
          key: KEY,
          env: {},
        }),
      /designed handover|bring your own|last frame/i,
    );
    assert.equal(posts.count, 0);
    await assertIdleLedger(dir);

    writeFileSync(
      path.join(dir, ".hitchhiker", "assets", "media.json"),
      `${JSON.stringify({ browser: true, api: true })}\n`,
    );
    rmSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true, force: true });
    rmSync(path.join(dir, ".hitchhiker", "assets", "generation.json"), { force: true });
    rmSync(path.join(dir, ".hitchhiker", "blueprint-cache.json"), { force: true });
    await assert.rejects(
      () =>
        generateSceneBatch(dir, {
          confirmed: true,
          sectionId: "hero",
          fetchImpl,
          key: KEY,
          browserDriver: {
            async submitStill() {
              return { handsBack: "captcha" };
            },
          },
        }),
      (error: unknown) => error instanceof ImagineHandsBack || (error instanceof Error && /captcha|hand/i.test(error.message)),
    );
    assert.equal(posts.count, 0);
    await assertIdleLedger(dir);
  } finally {
    removeTempDir(dir);
  }
});

test("browser Imagine draws when the CLI is not attached, and a CLI failure does not switch providers", async () => {
  const dir = tempDir();
  try {
    project(dir, 5);
    writeFileSync(
      path.join(dir, ".hitchhiker", "assets", "media.json"),
      `${JSON.stringify({ browser: true, api: true })}\n`,
    );
    const posts = { count: 0 };
    let browserCalls = 0;
    const drawn = await generateSceneBatch(dir, {
      confirmed: true,
      sectionId: "hero",
      fetchImpl: countingFetch(posts),
      key: KEY,
      browserDriver: {
        async submitStill() {
          browserCalls += 1;
          return { bytes: PNG };
        },
      },
    });
    assert.equal(drawn[0]?.files.length, 4);
    assert.equal(browserCalls, 4);
    assert.equal(posts.count, 0);
    await assertIdleLedger(dir);

    const caps = await resolveImagineProvider(dir, {
      fetchImpl: countingFetch(posts),
      key: KEY,
      browserDriver: {
        async submitStill() {
          return { bytes: PNG };
        },
      },
    });
    assert.equal((await caps.capabilities()).provider, "browser");

    const hero = drawn[0]?.files[0];
    assert.equal(typeof hero, "string");
    approveScene(dir, "hero", hero ?? "", WHEN);

    browserCalls = 0;
    await assert.rejects(
      () =>
        generateSceneBatch(dir, {
          confirmed: true,
          sectionId: "path",
          spawn: failingCli(),
          fetchImpl: countingFetch(posts),
          key: KEY,
          browserDriver: {
            async submitStill() {
              browserCalls += 1;
              return { bytes: PNG };
            },
          },
        }),
      /Grok CLI media generation/,
    );
    assert.equal(browserCalls, 0);
    assert.equal(posts.count, 0);
    await assertIdleLedger(dir);

    let deskBrowserCalls = 0;
    const deskBrowser = resolveDeskProvider(dir, {
      browserDriver: {
        async submitStill() {
          deskBrowserCalls += 1;
          return { bytes: PNG };
        },
      },
      key: KEY,
      fetchImpl: countingFetch(posts),
    });
    const still = await deskBrowser.generateImage({
      model: "grok-imagine-image-2.0",
      prompt: "A quiet path.",
      aspect: "16:9",
      n: 1,
    });
    assert.equal(still.length, 1);
    assert.equal(deskBrowserCalls, 1);
    assert.equal(posts.count, 0);

    deskBrowserCalls = 0;
    const deskCli = resolveDeskProvider(dir, {
      spawn: failingCli(),
      browserDriver: {
        async submitStill() {
          deskBrowserCalls += 1;
          return { bytes: PNG };
        },
      },
      key: KEY,
      fetchImpl: countingFetch(posts),
    });
    await assert.rejects(
      () => deskCli.generateImage({ model: "grok-imagine-image-2.0", prompt: "A quiet path.", aspect: "16:9", n: 1 }),
      /Grok CLI media generation/,
    );
    assert.equal(deskBrowserCalls, 0);
    assert.equal(posts.count, 0);
  } finally {
    removeTempDir(dir);
  }
});

test("declining paid generation does not run the paid provider as a free call", async () => {
  const dir = tempDir();
  try {
    project(dir, 0);
    const posts = { count: 0 };
    await assert.rejects(
      () =>
        generateSceneBatch(dir, {
          confirmed: true,
          paidConfirmed: false,
          sectionId: "hero",
          fetchImpl: countingFetch(posts),
          key: KEY,
          env: { XAI_API_KEY: KEY },
        }),
      /paid API|confirmation/i,
    );
    assert.equal(posts.count, 0);
    await assertIdleLedger(dir);
  } finally {
    removeTempDir(dir);
  }
});

test("a saved key with api off stays unused when the CLI fails", async () => {
  const dir = tempDir();
  try {
    project(dir, 5);
    writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: false })}\n`);
    const posts = { count: 0 };
    await assert.rejects(
      () =>
        generateSceneBatch(dir, {
          confirmed: true,
          sectionId: "hero",
          spawn: failingCli(),
          fetchImpl: countingFetch(posts),
          key: KEY,
          env: { XAI_API_KEY: KEY },
        }),
      /CLI|Grok|failed/i,
    );
    assert.equal(posts.count, 0);
    await assertIdleLedger(dir);
  } finally {
    removeTempDir(dir);
  }
});

test("edit, tweak, and ambient jobs also refuse a silent paid fallback", async () => {
  const dir = tempDir();
  try {
    project(dir, 5);
    const posts = { count: 0 };
    const fetchImpl = countingFetch(posts);
    const saved = addSceneCandidateBytes(dir, "hero", PNG, ".png");
    approveScene(dir, "hero", saved.file, WHEN);
    const hero = saved.file;

    await assert.rejects(
      () =>
        generateSceneBatch(dir, {
          confirmed: true,
          sectionId: "path",
          spawn: failingCli(),
          fetchImpl,
          key: KEY,
          env: {},
        }),
      /paid|CLI|Grok|subscription/i,
    );
    await assert.rejects(
      () =>
        tweakSceneCandidate(dir, "hero", hero, "warmer rim light", {
          confirmed: true,
          spawn: failingCli(),
          fetchImpl,
          key: KEY,
          env: {},
        }),
      /paid|CLI|Grok|subscription/i,
    );
    await assert.rejects(
      () =>
        generateAmbientAsset(dir, "hero", {
          confirmed: true,
          spawn: failingCli(),
          fetchImpl,
          key: KEY,
          env: {},
        }),
      /paid|CLI|Grok|subscription/i,
    );
    assert.equal(posts.count, 0);
    await assertIdleLedger(dir);
  } finally {
    removeTempDir(dir);
  }
});
