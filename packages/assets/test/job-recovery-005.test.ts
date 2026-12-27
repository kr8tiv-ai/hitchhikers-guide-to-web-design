import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createImagineClient, pollImage } from "../src/imagine-http.ts";
import { readSpend, runBatch } from "../src/imagine-run.ts";
import {
  ImagineHandsBack,
  chainProvider,
  grokCliProvider,
  type MediaProvider,
} from "../src/section-generate.ts";
import type { AssetSlot } from "../src/slots.ts";
import { removeTempDir } from "./remove-temp.ts";

const KEY = "xai-test-key-005-do-not-leak";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function tempDir(): string {
  return mkdtempSync(path.join(os.tmpdir(), "hh-job-005-"));
}

function writeBudget(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "config.json"), `${JSON.stringify({ imagineBudgetUsd: 1 })}\n`);
}

function still(id: string): AssetSlot {
  return {
    id,
    kind: "still",
    model: "grok-imagine-image",
    prompt: "a quiet still",
    aspect: "1:1",
    n: 1,
    subjectIsReal: false,
    light: "north window",
  };
}

test("repeated 429 and 5xx on one still stay inside the single retry budget", async () => {
  const statuses = [429, 429, 500, 500, 502, 502, 429, 500, 503];
  let posts = 0;
  const fetchImpl: typeof fetch = async () => {
    const status = statuses[posts] ?? 500;
    posts += 1;
    return new Response("no", { status });
  };
  await assert.rejects(() =>
    createImagineClient().generateImage(
      { model: "grok-imagine-image", prompt: "still", aspect: "1:1", n: 1 },
      { key: KEY, fetchImpl, sleep: async () => undefined },
    ),
  );
  assert.equal(posts <= 2, true);
  assert.equal(posts, 2);
});

test("a deferred still resumes by polling the saved id", async () => {
  const dir = tempDir();
  writeBudget(dir);
  let posts = 0;
  let allowPoll = false;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    if (method === "POST" && url.endsWith("/v1/images/generations")) {
      posts += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as { deferred?: boolean; response_format?: string };
      assert.equal(body.deferred, true);
      assert.equal(body.response_format, "url");
      return new Response(JSON.stringify({ request_id: "img005" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/v1/images/img005")) {
      if (!allowPoll) throw new Error("stopped after acceptance");
      return new Response(
        JSON.stringify({ status: "done", data: [{ url: "https://cdn.example/hero.png" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url === "https://cdn.example/hero.png") {
      return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
    }
    throw new Error(`unexpected ${url}`);
  };
  const slot = still("hero");
  try {
    const first = await runBatch([slot], {
      spent: 0,
      client: createImagineClient(),
      projectDir: dir,
      key: KEY,
      fetchImpl,
      sleep: async () => undefined,
    });
    assert.equal(first.done[0]?.status, "failed");
    assert.equal(first.done[0]?.jobId, "img005");
    assert.equal(posts, 1);
    allowPoll = true;
    const resumedSlot = first.done[0];
    assert.ok(resumedSlot);
    const second = await runBatch([resumedSlot], {
      spent: first.spent,
      client: createImagineClient(),
      projectDir: dir,
      key: KEY,
      fetchImpl,
      sleep: async () => undefined,
    });
    assert.equal(posts, 1);
    assert.equal(second.done[0]?.status, "done");
    assert.equal(existsSync(second.done[0]?.file ?? ""), true);
    const ledger = await readSpend(dir);
    assert.equal(ledger.entries.length, 1);
    assert.equal(ledger.spentUsd, 0.02);
  } finally {
    removeTempDir(dir);
  }
});

test("a 200 poll body with error stops the image poller", async () => {
  let polls = 0;
  const fetchImpl: typeof fetch = async () => {
    polls += 1;
    return new Response(JSON.stringify({ status: "failed", error: { code: "internal_error", message: "no image" } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  await assert.rejects(
    () => pollImage("imgfail", { key: KEY, fetchImpl, sleep: async () => undefined }),
    /failed: no image/,
  );
  assert.equal(polls, 1);
});

test("two overlapping video jobs poll their own providers", async () => {
  const polls: string[] = [];
  const first: MediaProvider = {
    async generateImage() {
      return [];
    },
    async startVideo() {
      if (polls.includes("started-a")) throw new Error("first provider is busy");
      polls.push("started-a");
      return { id: "job-a" };
    },
    async pollVideo(id) {
      polls.push(`a:${id}`);
      return { bytes: Uint8Array.from([1]) };
    },
  };
  const second: MediaProvider = {
    async generateImage() {
      return [];
    },
    async startVideo() {
      return { id: "job-b" };
    },
    async pollVideo(id) {
      polls.push(`b:${id}`);
      return { bytes: Uint8Array.from([2]) };
    },
  };
  const provider = chainProvider([first, second]);
  void ImagineHandsBack;
  try {
    const a = await provider.startVideo?.({
      model: "grok-imagine-video-1.5-lite",
      prompt: "one",
      seconds: 6,
      resolution: "480p",
    });
    const b = await provider.startVideo?.({
      model: "grok-imagine-video-1.5-lite",
      prompt: "two",
      seconds: 6,
      resolution: "480p",
    });
    assert.ok(a && b);
    assert.notEqual(a.id, b.id);
    const polledA = await provider.pollVideo?.(a.id);
    const polledB = await provider.pollVideo?.(b.id);
    assert.equal(polledA?.bytes?.[0], 1);
    assert.equal(polledB?.bytes?.[0], 2);
    assert.deepEqual(
      polls.filter((item) => item.includes(":")),
      ["a:job-a", "b:job-b"],
    );
  } finally {
    // Providers are in memory.
  }
});

test("CLI destinations stay unique across providers", async () => {
  const dir = tempDir();
  const seen: string[] = [];
  const spawn = async (request: { args: readonly string[] }) => {
    const promptFile = request.args[request.args.indexOf("--prompt-file") + 1] ?? "";
    const text = readFileSync(promptFile, "utf8");
    const dest = text.split("\n").find((line) => line.startsWith("Save the image bytes to ")) ?? "";
    const file = dest.replace("Save the image bytes to ", "");
    seen.push(file);
    writeFileSync(file, PNG);
    return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
  };
  try {
    const left = grokCliProvider(dir, spawn);
    const right = grokCliProvider(dir, spawn);
    await left.generateImage({ model: "grok-imagine-image", prompt: "one", aspect: "1:1", n: 1 });
    await right.generateImage({ model: "grok-imagine-image", prompt: "two", aspect: "1:1", n: 1 });
    assert.equal(seen.length, 2);
    assert.notEqual(seen[0], seen[1]);
  } finally {
    removeTempDir(dir);
  }
});
