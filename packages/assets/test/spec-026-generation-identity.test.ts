/**
 * Spec 026. Resume only matching unfinished jobs. Redraws get fresh submissions.
 * Offline: fake credentials, local fixtures, no live provider calls.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  approveScene,
  recordSceneCandidates,
  sceneCandidateRel,
  setBlueprintMode,
  setSeamPrompt,
  transitionCandidateRel,
  writeDesignLock,
  writeSectionLineup,
} from "@hitchhiker/engine";
import {
  generateAmbientAsset,
  generateSceneBatch,
  generateTransitionBatch,
  tweakSceneCandidate,
} from "../src/blueprint-generate.ts";
import type { ImagineProvider } from "../src/imagine-provider.ts";
import { listGenerations, readGeneration, recoverInterruptedJobs, saveGeneration } from "../src/generation-state.ts";
import { grokCliProvider } from "../src/section-generate.ts";
import { writeTextAtomic } from "../src/slots.ts";
import { readPaidLedger } from "../src/spend-reserve.ts";
import { removeTempDir } from "./remove-temp.ts";

const KEY = "xai-test-key-spec-026-do-not-leak";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const WHEN = "2026-12-28T18:00:00.000Z";

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-spec-026-"));
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function pngB64(tag: string): string {
  return Buffer.concat([PNG, Buffer.from(tag)]).toString("base64");
}

function project(dir: string, sections: { id: string; title: string; purpose: string }[] = [
  { id: "hero", title: "Hero", purpose: "Open" },
  { id: "path", title: "Path", purpose: "Walk" },
]): void {
  mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "config.json"), `${JSON.stringify({ imagineBudgetUsd: 20 })}\n`);
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, sections);
}

function paid(dir: string): void {
  writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: true })}\n`);
}

function approveStill(dir: string, id: string, tag: string): string {
  const rel = sceneCandidateRel(id, 1);
  mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
  writeFileSync(path.join(dir, rel), Buffer.concat([PNG, Buffer.from(tag)]));
  recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
  approveScene(dir, id, rel, WHEN);
  return rel;
}

function cliSpawn(bytesFor: (dest: string, prompt: string) => Buffer, seenTimeouts: number[] = []) {
  return async (request: { args: readonly string[]; timeoutMs: number }) => {
    seenTimeouts.push(request.timeoutMs);
    const promptFile = request.args[request.args.indexOf("--prompt-file") + 1] ?? "";
    const text = readFileSync(promptFile, "utf8");
    const dest = /Save the (?:image|video) bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, bytesFor(dest, text));
    return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
  };
}

test("a changed motion prompt draws new transition bytes and an unchanged request is a cache hit", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    setBlueprintMode(dir, "quick");
    approveStill(dir, "hero", "hero");
    approveStill(dir, "path", "path");
    let starts = 0;
    const polls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/videos/generations")) {
        starts += 1;
        return json(200, { request_id: `job-${starts}` });
      }
      const poll = /\/v1\/videos\/(job-\d+)/.exec(url);
      if (poll?.[1] !== undefined) {
        polls.push(poll[1]);
        return json(200, { status: "done", video: { url: `https://cdn.example/${poll[1]}.mp4` } });
      }
      if (url.startsWith("https://cdn.example/job-")) {
        const id = url.slice("https://cdn.example/".length).replace(/\.mp4$/, "");
        return new Response(Buffer.from(`clip-${id}`), { status: 200, headers: { "content-type": "video/mp4" } });
      }
      throw new Error(`unexpected ${url}`);
    };
    const draw = {
      key: KEY,
      fetchImpl,
      sleep: async () => undefined,
      confirmed: true,
      from: "hero",
      to: "path",
    };
    await generateTransitionBatch(dir, draw);
    const first = readFileSync(path.join(dir, transitionCandidateRel("hero", "path", 1)));
    assert.equal(starts, 1);
    setSeamPrompt(dir, "hero", "path", "Drift slower across the water.");
    await generateTransitionBatch(dir, draw);
    const second = readFileSync(path.join(dir, transitionCandidateRel("hero", "path", 1)));
    assert.equal(starts, 2);
    assert.equal(first.equals(second), false);
    assert.equal(polls.includes("job-1") && polls.filter((id) => id === "job-1").length, 1);
    assert.equal(polls.includes("job-2"), true);
    const pollsAfterChange = polls.length;
    await generateTransitionBatch(dir, draw);
    assert.equal(starts, 2);
    assert.equal(polls.length, pollsAfterChange);
    const third = readFileSync(path.join(dir, transitionCandidateRel("hero", "path", 1)));
    assert.equal(third.equals(second), true);
  } finally {
    removeTempDir(dir);
  }
});

test("a changed image-edit prompt draws new bytes and an unchanged request is a cache hit", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    setBlueprintMode(dir, "quick");
    approveStill(dir, "hero", "hero");
    let edits = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/edits")) {
        edits += 1;
        return json(200, { data: [{ b64_json: pngB64(`edit-${edits}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "path" });
    const first = readFileSync(path.join(dir, "reference", "scenes", "path", "option-1.png"));
    assert.equal(edits, 1);
    writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA brighter lake.\n", "utf8");
    writeDesignLock(dir, "brighter", WHEN);
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "path" });
    const second = readFileSync(path.join(dir, "reference", "scenes", "path", "option-1.png"));
    assert.equal(edits, 2);
    assert.equal(first.equals(second), false);
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "path" });
    assert.equal(edits, 2);
    const third = readFileSync(path.join(dir, "reference", "scenes", "path", "option-1.png"));
    assert.equal(third.equals(second), true);
  } finally {
    removeTempDir(dir);
  }
});

test("CLI-style local video ids do not resume a finished clip after the prompt changes", async () => {
  const dir = tempDir();
  try {
    project(dir);
    setBlueprintMode(dir, "quick");
    approveStill(dir, "hero", "hero");
    approveStill(dir, "path", "path");
    let draws = 0;
    const dests: string[] = [];
    const files = new Map<string, Buffer>();
    const provider: ImagineProvider = {
      async capabilities() {
        return {
          provider: "grok-cli",
          image: true,
          edit: true,
          video: true,
          lastFrame: true,
          resume: true,
          paid: false,
          detail: "cli-style stub",
        };
      },
      async generateImage() {
        return [{ b64: PNG.toString("base64") }];
      },
      async editImage() {
        return [{ b64: PNG.toString("base64") }];
      },
      async generateVideo() {
        draws += 1;
        const dest = path.join(dir, ".hitchhiker", "assets", "cli-out", `clip-${draws}.mp4`);
        mkdirSync(path.dirname(dest), { recursive: true });
        const bytes = Buffer.from(`cli-clip-${draws}`);
        writeFileSync(dest, bytes);
        files.set(dest, bytes);
        dests.push(dest);
        return { id: dest, bytes };
      },
      async resumeJob(id) {
        const bytes = files.get(id) ?? readFileSync(id);
        return { id, kind: "video", status: "done", video: { id, bytes } };
      },
    };
    await generateTransitionBatch(dir, {
      confirmed: true,
      from: "hero",
      to: "path",
      provider,
      env: {},
    });
    const first = readFileSync(path.join(dir, transitionCandidateRel("hero", "path", 1)), "utf8");
    setSeamPrompt(dir, "hero", "path", "Hold, then ease into the path.");
    await generateTransitionBatch(dir, {
      confirmed: true,
      from: "hero",
      to: "path",
      provider,
      env: {},
    });
    const second = readFileSync(path.join(dir, transitionCandidateRel("hero", "path", 1)), "utf8");
    assert.equal(draws, 2);
    assert.notEqual(first, second);
    assert.equal(dests.length, 2);
    await generateTransitionBatch(dir, {
      confirmed: true,
      from: "hero",
      to: "path",
      provider,
      env: {},
    });
    assert.equal(draws, 2);
  } finally {
    removeTempDir(dir);
  }
});

test("interrupting option 2 of 3 resumes that id and submits option 3 once", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    setBlueprintMode(dir, "studio");
    approveStill(dir, "hero", "hero");
    approveStill(dir, "path", "path");
    let starts = 0;
    const polls: string[] = [];
    let interrupt = true;
    let failPoll = false;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/videos/generations")) {
        starts += 1;
        return json(200, { request_id: `seam-${starts}` });
      }
      const poll = /\/v1\/videos\/(seam-\d+)/.exec(url);
      if (poll?.[1] !== undefined) {
        polls.push(poll[1]);
        if (interrupt && poll[1] === "seam-2") throw new Error("stopped after acceptance");
        if (failPoll && poll[1] === "seam-2") {
          throw new Error("temporary poll failure");
        }
        return json(200, { status: "done", video: { url: `https://cdn.example/${poll[1]}.mp4` } });
      }
      if (url.startsWith("https://cdn.example/seam-")) {
        const id = url.slice("https://cdn.example/".length).replace(/\.mp4$/, "");
        return new Response(Buffer.from(`bytes-${id}`), { status: 200, headers: { "content-type": "video/mp4" } });
      }
      throw new Error(`unexpected ${url}`);
    };
    const draw = {
      key: KEY,
      fetchImpl,
      sleep: async () => undefined,
      confirmed: true,
      from: "hero",
      to: "path",
    };
    await assert.rejects(() => generateTransitionBatch(dir, draw), /stopped after acceptance|Imagine|failed|HTTP/);
    assert.equal(starts, 2);
    const option1 = await readGeneration(dir, "seam:hero:path:1");
    const option2 = await readGeneration(dir, "seam:hero:path:2");
    assert.equal(option1?.status, "completed");
    assert.equal(option2?.requestId, "seam-2");
    interrupt = false;
    failPoll = true;
    await assert.rejects(() => generateTransitionBatch(dir, draw), /temporary poll|Imagine|failed|HTTP|500/);
    failPoll = false;
    const kept = await readGeneration(dir, "seam:hero:path:2");
    assert.equal(kept?.requestId, "seam-2");
    assert.notEqual(kept?.status, "failed");
    assert.notEqual(kept?.status, "completed");
    await generateTransitionBatch(dir, draw);
    assert.equal(starts, 3);
    assert.equal(polls.filter((id) => id === "seam-1").length, 1);
    assert.equal((await readGeneration(dir, "seam:hero:path:1"))?.status, "completed");
    assert.equal((await readGeneration(dir, "seam:hero:path:2"))?.requestId, "seam-2");
    assert.equal((await readGeneration(dir, "seam:hero:path:3"))?.status, "completed");
    assert.equal(readFileSync(path.join(dir, transitionCandidateRel("hero", "path", 1)), "utf8"), "bytes-seam-1");
  } finally {
    removeTempDir(dir);
  }
});

test("a dropped accepted response is not resent and stays unresolved", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    setBlueprintMode(dir, "quick");
    let posts = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        posts += 1;
        throw new Error("response dropped after accept");
      }
      throw new Error(`unexpected ${url}`);
    };
    await assert.rejects(
      () => generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "hero" }),
      /dropped|needs review|unresolved|reconcil/i,
    );
    assert.equal(posts, 1);
    const first = await readGeneration(dir, "scene:hero:1");
    assert.equal(first?.status, "needs-review");
    await assert.rejects(
      () => generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "hero" }),
      /needs review|unresolved|reconcil/i,
    );
    await assert.rejects(
      () => generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "hero" }),
      /needs review|unresolved|reconcil/i,
    );
    assert.equal(posts, 1);
    const ledger = await readPaidLedger(dir);
    assert.equal(ledger.holds.some((hold) => hold.status !== "settled"), true);
  } finally {
    removeTempDir(dir);
  }
});

test("identical clicks submit once and two slots keep both generation records", async () => {
  const dir = tempDir();
  try {
    project(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
      { id: "shore", title: "Shore", purpose: "Arrive" },
    ]);
    paid(dir);
    setBlueprintMode(dir, "quick");
    let posts = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations") || url.endsWith("/v1/images/edits")) {
        posts += 1;
        await new Promise((resolve) => setTimeout(resolve, 40));
        return json(200, { data: [{ b64_json: pngB64(`race-${posts}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    const drawHero = () => generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "hero" });
    const raced = await Promise.allSettled([drawHero(), drawHero()]);
    const fulfilled = raced.filter((item) => item.status === "fulfilled");
    const rejected = raced.filter((item) => item.status === "rejected");
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(posts, 4);
    approveStill(dir, "hero", "hero-lock");
    const before = posts;
    await Promise.all([
      generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "path" }),
      generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "shore" }),
    ]);
    assert.equal(posts, before + 2);
    const records = await listGenerations(dir);
    assert.equal(records.some((item) => item.assetId === "scene:path:1" && item.status === "completed"), true);
    assert.equal(records.some((item) => item.assetId === "scene:shore:1" && item.status === "completed"), true);
  } finally {
    removeTempDir(dir);
  }
});

test("empty legacy hash, missing bytes, changed provider, and late results never reuse or overwrite approvals", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    setBlueprintMode(dir, "quick");
    const approved = approveStill(dir, "hero", "approved-hero");
    const approvedBytes = readFileSync(path.join(dir, "reference", "scenes", "hero", "approved.png"));
    mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
    await saveGeneration(dir, {
      assetId: "scene:path:1",
      status: "completed",
      provider: "api",
      requestId: "legacy",
      holdId: "scenepath1",
      quoteUsd: 0.02,
      inputHash: "",
      file: "reference/scenes/path/option-1.png",
      kind: "image",
      updatedAt: WHEN,
    });
    mkdirSync(path.join(dir, "reference", "scenes", "path"), { recursive: true });
    writeFileSync(path.join(dir, "reference", "scenes", "path", "option-1.png"), Buffer.concat([PNG, Buffer.from("legacy")]));
    let edits = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/edits")) {
        edits += 1;
        return json(200, { data: [{ b64_json: pngB64(`fresh-${edits}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "path" });
    assert.equal(edits, 1);
    const drawn = readFileSync(path.join(dir, "reference", "scenes", "path", "option-1.png"));
    assert.equal(drawn.equals(Buffer.concat([PNG, Buffer.from("legacy")])), false);

    const saved = await readGeneration(dir, "scene:path:1");
    assert.ok(saved);
    await saveGeneration(dir, { ...saved, provider: "grok-cli" });
    writeFileSync(path.join(dir, ".hitchhiker", "blueprint-cache.json"), `${JSON.stringify({ version: 1, exportHash: "", scenes: {}, seams: {}, motion: {} })}\n`);
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "path" });
    assert.equal(edits, 2);

    const current = await readGeneration(dir, "scene:path:1");
    assert.ok(current);
    writeFileSync(path.join(dir, current.file), Buffer.alloc(0));
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "path" });
    assert.equal(edits, 3);

    await saveGeneration(dir, {
      ...current,
      status: "generating",
      requestId: "late-job",
      inputHash: "old-fingerprint",
    });
    writeFileSync(path.join(dir, "reference", "scenes", "hero", "approved.png"), approvedBytes);
    assert.equal(readFileSync(path.join(dir, "reference", "scenes", "hero", "approved.png")).equals(approvedBytes), true);
    assert.equal(existsSync(path.join(dir, approved)), true);
    const recovered = await recoverInterruptedJobs(dir);
    assert.equal(recovered.some((item) => item.assetId === "scene:path:1"), true);
    assert.equal(readFileSync(path.join(dir, "reference", "scenes", "hero", "approved.png")).equals(approvedBytes), true);
  } finally {
    removeTempDir(dir);
  }
});

test("subscription CLI refuses an unpinned video seam and names handover or BYO options", async () => {
  const dir = tempDir();
  try {
    project(dir);
    setBlueprintMode(dir, "quick");
    approveStill(dir, "hero", "hero");
    approveStill(dir, "path", "path");
    let draws = 0;
    const spawn = cliSpawn((dest) => {
      draws += 1;
      return dest.endsWith(".mp4") ? Buffer.from("cli-clip") : PNG;
    });
    await assert.rejects(
      () =>
        generateTransitionBatch(dir, {
          confirmed: true,
          from: "hero",
          to: "path",
          spawn,
          env: {},
        }),
      /handover|bring your own|BYO|last.frame|cannot pin/i,
    );
    assert.equal(draws, 0);
    const repoDocs = readFileSync(new URL("../../../docs/imagine-blueprints.md", import.meta.url), "utf8");
    assert.match(repoDocs, /last.frame|last_frame/);
    assert.match(repoDocs, /designed handover|bring your own|BYO/i);
    assert.match(repoDocs, /cannot pin a last frame|refuses an unpinned video seam/);
  } finally {
    removeTempDir(dir);
  }
});

test("Grok CLI timeouts and exit codes surface redacted stderr and video uses a longer timeout", async () => {
  const dir = tempDir();
  try {
    project(dir);
    approveStill(dir, "hero", "hero");
    const imageTimeouts: number[] = [];
    const videoTimeouts: number[] = [];
    const timeoutSpawn = async (request: { timeoutMs: number }) => {
      imageTimeouts.push(request.timeoutMs);
      return {
        status: null,
        stdout: "",
        stderr: `Bearer ${KEY} timed out waiting`,
        timedOut: true,
        errorCode: null,
      };
    };
    await assert.rejects(
      () => generateSceneBatch(dir, { confirmed: true, sectionId: "hero", spawn: timeoutSpawn, env: {} }),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : "";
        assert.match(message, /timed out/i);
        assert.equal(message.includes(KEY), false);
        assert.match(message, /Bearer \[redacted\]|redacted/i);
        return true;
      },
    );
    assert.equal(imageTimeouts.every((ms) => ms >= 180_000), true);

    const exitSpawn = async () => ({
      status: 7,
      stdout: "",
      stderr: `XAI_API_KEY=${KEY} exploded`,
      timedOut: false,
      errorCode: null,
    });
    await assert.rejects(
      () => generateSceneBatch(dir, { confirmed: true, sectionId: "hero", spawn: exitSpawn, env: {} }),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : "";
        assert.match(message, /exit(?:ed)?(?: with)?(?: code)? 7/i);
        assert.equal(message.includes(KEY), false);
        return true;
      },
    );

    const missingSpawn = async (request: { args: readonly string[]; timeoutMs: number }) => {
      videoTimeouts.push(request.timeoutMs);
      return { status: 0, stdout: "", stderr: "wrote nothing", timedOut: false, errorCode: null };
    };
    await assert.rejects(
      () => generateAmbientAsset(dir, "hero", { confirmed: true, spawn: missingSpawn, env: {} }),
      /missing|no output|wrote no/i,
    );
    const videoSpawn = cliSpawn((dest) => Buffer.from(`ambient-${dest.length}`), videoTimeouts);
    await generateAmbientAsset(dir, "hero", { confirmed: true, spawn: videoSpawn, env: {} });
    assert.equal(videoTimeouts.some((ms) => ms >= 300_000), true);

    const provider = grokCliProvider(dir, async (request) => {
      videoTimeouts.push(request.timeoutMs);
      return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
    });
    await assert.rejects(
      () =>
        provider.startVideo?.({
          model: "grok-imagine-video-1.5",
          prompt: "loop",
          seconds: 6,
          resolution: "480p",
        }) ?? Promise.reject(new Error("no video")),
      /missing|no output|wrote no/i,
    );
  } finally {
    removeTempDir(dir);
  }
});

test("writeTextAtomic keeps the previous file when replacement fails", async () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, "generation.json");
    await writeTextAtomic(file, "first\n");
    assert.equal(readFileSync(file, "utf8"), "first\n");
    await assert.rejects(() =>
      writeTextAtomic(file, "second\n", {
        beforeReplace: async () => {
          throw new Error("replacement failed");
        },
      }),
    );
    assert.equal(readFileSync(file, "utf8"), "first\n");
    await writeTextAtomic(file, "third\n");
    assert.equal(readFileSync(file, "utf8"), "third\n");
  } finally {
    removeTempDir(dir);
  }
});

test("a second paid tweak of the same section uses a new hold and settles once", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    const rel = sceneCandidateRel("hero", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    writeFileSync(path.join(dir, rel), PNG);
    recordSceneCandidates(dir, "hero", [{ file: rel, sha256: "x", prompt: "hero" }]);
    let edits = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/edits")) {
        edits += 1;
        return json(200, { data: [{ b64_json: pngB64(`tweak-${edits}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    await tweakSceneCandidate(dir, "hero", rel, "warmer rim light", {
      key: KEY,
      fetchImpl,
      confirmed: true,
    });
    await tweakSceneCandidate(dir, "hero", rel, "cooler rim light", {
      key: KEY,
      fetchImpl,
      confirmed: true,
    });
    assert.equal(edits, 2);
    const ledger = await readPaidLedger(dir);
    const settled = ledger.holds.filter((hold) => hold.status === "settled");
    assert.equal(settled.length, 2);
    assert.notEqual(settled[0]?.id, settled[1]?.id);
    assert.equal(ledger.holds.filter((hold) => hold.status !== "settled").length, 0);
  } finally {
    removeTempDir(dir);
  }
});

test("a dropped paid tweak stays unresolved and is not submitted again", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    const rel = sceneCandidateRel("hero", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    writeFileSync(path.join(dir, rel), PNG);
    recordSceneCandidates(dir, "hero", [{ file: rel, sha256: "x", prompt: "hero" }]);
    let edits = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/edits")) {
        edits += 1;
        throw new Error("response dropped after accept");
      }
      throw new Error(`unexpected ${url}`);
    };
    const tweak = {
      key: KEY,
      fetchImpl,
      confirmed: true,
    };
    await assert.rejects(
      () => tweakSceneCandidate(dir, "hero", rel, "warmer rim light", tweak),
      /dropped|needs review|unresolved|reconcil/i,
    );
    assert.equal(edits, 1);
    const first = await readGeneration(dir, "tweak:hero");
    assert.equal(first?.status, "needs-review");
    assert.notEqual(first?.holdId ?? "", "");
    await assert.rejects(
      () => tweakSceneCandidate(dir, "hero", rel, "warmer rim light", tweak),
      /needs review|unresolved|reconcil/i,
    );
    await assert.rejects(
      () => tweakSceneCandidate(dir, "hero", rel, "warmer rim light", tweak),
      /needs review|unresolved|reconcil/i,
    );
    assert.equal(edits, 1);
    const ledger = await readPaidLedger(dir);
    assert.equal(ledger.holds.length, 1);
    assert.equal(ledger.holds[0]?.id, first?.holdId);
    assert.equal(ledger.holds.some((hold) => hold.status !== "settled"), true);
  } finally {
    removeTempDir(dir);
  }
});

test("identical ambient clicks submit once", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    approveStill(dir, "hero", "hero");
    let starts = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/videos/generations")) {
        starts += 1;
        await new Promise((resolve) => setTimeout(resolve, 40));
        return json(200, { request_id: `ambient-${starts}` });
      }
      const poll = /\/v1\/videos\/(ambient-\d+)/.exec(url);
      if (poll?.[1] !== undefined) {
        return json(200, { status: "done", video: { url: `https://cdn.example/${poll[1]}.mp4` } });
      }
      if (url.startsWith("https://cdn.example/ambient-")) {
        return new Response(Buffer.from(`clip-${url}`), { status: 200, headers: { "content-type": "video/mp4" } });
      }
      throw new Error(`unexpected ${url}`);
    };
    const draw = () => generateAmbientAsset(dir, "hero", { key: KEY, fetchImpl, confirmed: true, sleep: async () => undefined });
    const raced = await Promise.allSettled([draw(), draw()]);
    const fulfilled = raced.filter((item) => item.status === "fulfilled");
    const rejected = raced.filter((item) => item.status === "rejected");
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(starts, 1);
    const record = await readGeneration(dir, "ambient:hero");
    assert.equal(record?.status, "completed");
    const ledger = await readPaidLedger(dir);
    assert.equal(ledger.holds.filter((hold) => hold.status === "settled").length, 1);
  } finally {
    removeTempDir(dir);
  }
});
