import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createImagineClient } from "../src/imagine-http.ts";
import { runBatch } from "../src/imagine-run.ts";
import { apiMediaProvider } from "../src/section-generate.ts";
import { readPaidLedger } from "../src/spend-reserve.ts";
import type { AssetSlot } from "../src/slots.ts";
import { removeTempDir } from "./remove-temp.ts";

const KEY = "xai-test-key-006-do-not-leak";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function tempDir(): string {
  return mkdtempSync(path.join(os.tmpdir(), "hh-image-006-"));
}

function writeBudget(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "config.json"), `${JSON.stringify({ imagineBudgetUsd: 1 })}\n`);
}

function still(id: string, n = 1): AssetSlot {
  return {
    id,
    kind: "still",
    model: "grok-imagine-image",
    prompt: "a quiet still",
    aspect: "1:1",
    n,
    subjectIsReal: false,
    light: "north window",
  };
}

function png(tag: string): Buffer {
  return Buffer.concat([PNG, Buffer.from(tag)]);
}

test("a project-relative edit source becomes a data URI before the API POST", async () => {
  const dir = tempDir();
  writeBudget(dir);
  const rel = "reference/renders/home.png";
  mkdirSync(path.join(dir, "reference", "renders"), { recursive: true });
  writeFileSync(path.join(dir, rel), PNG);
  let posts = 0;
  let posted = "";
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    if (method === "POST") {
      posts += 1;
      posted = String(init?.body ?? "");
      return new Response(JSON.stringify({ data: [{ b64_json: PNG.toString("base64") }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    throw new Error(`unexpected ${url}`);
  };
  try {
    const provider = apiMediaProvider({ key: KEY, fetchImpl, projectDir: dir, client: createImagineClient() });
    await provider.editImage?.({
      model: "grok-imagine-image",
      prompt: "edit the home sketch",
      sources: [rel],
      n: 1,
      aspect: "16:9",
    });
    assert.equal(posts, 1);
    const body = JSON.parse(posted) as { image?: { url?: string } };
    assert.match(body.image?.url ?? "", /^data:image\/png;base64,/);
    await assert.rejects(
      () =>
        provider.editImage?.({
          model: "grok-imagine-image",
          prompt: "edit the home sketch",
          sources: ["../outside.png"],
          n: 1,
        }) ?? Promise.resolve(),
      /outside the project/,
    );
    assert.equal(posts, 1);
  } finally {
    removeTempDir(dir);
  }
});

test("transition video sends the chosen section images in order and validates before reserving", async () => {
  const dir = tempDir();
  try {
    writeBudget(dir);
    const folder = ".hitchhiker/section-design";
    mkdirSync(path.join(dir, folder), { recursive: true });
    const from = `${folder}/opening-1-a.png`;
    const to = `${folder}/footer-1-b.png`;
    writeFileSync(path.join(dir, from), png("from"));
    writeFileSync(path.join(dir, to), png("to"));
    const remote = "https://cdn.example/ref.png";
    const inline = `data:image/png;base64,${png("inline").toString("base64")}`;
    const posts: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      assert.equal(init?.method, "POST");
      posts.push(String(init?.body));
      return Response.json({ request_id: "transition-1" });
    };
    const { startVideo } = apiMediaProvider({ key: KEY, fetchImpl, projectDir: dir });
    assert.ok(startVideo);
    const request = {
      model: "grok-imagine-video-1.5",
      prompt: "Gentle fade between sections.",
      aspect: "16:9",
      seconds: 6,
      resolution: "480p",
      generateAudio: false,
    } as const;
    await assert.rejects(startVideo({ ...request, referenceImages: [from, "../outside.png"] }), /outside the project/);
    assert.equal((await readPaidLedger(dir)).holds.length, 0);
    assert.equal(posts.length, 0);
    const started = await startVideo({ ...request, referenceImages: [from, to, remote, inline] });
    assert.equal(started.id, "transition-1");
    assert.equal(posts.length, 1);
    const body = JSON.parse(posts[0] ?? "{}") as { reference_images?: { url: string }[]; generate_audio?: boolean };
    assert.deepEqual(body.reference_images, [
      { url: `data:image/png;base64,${png("from").toString("base64")}` },
      { url: `data:image/png;base64,${png("to").toString("base64")}` },
      { url: remote },
      { url: inline },
    ]);
    assert.equal(body.generate_audio, false);
  } finally {
    removeTempDir(dir);
  }
});

test("one URL result and two base64 results become three distinct decodable files", async () => {
  const dir = tempDir();
  writeBudget(dir);
  const one = png("one");
  const two = png("two");
  const three = png("three");
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    if (method === "POST") {
      return new Response(
        JSON.stringify({
          data: [
            { url: "https://cdn.example/one.png" },
            { b64_json: two.toString("base64") },
            { b64_json: three.toString("base64") },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    assert.equal(url, "https://cdn.example/one.png");
    const headers = init?.headers;
    const authorization =
      headers instanceof Headers
        ? headers.get("authorization")
        : headers !== undefined && !Array.isArray(headers)
          ? ((headers as Record<string, string>).Authorization ?? (headers as Record<string, string>).authorization ?? "")
          : "";
    assert.equal(authorization ?? "", "");
    return new Response(one, { status: 200, headers: { "content-type": "image/png" } });
  };
  try {
    const result = await runBatch([still("hero", 3)], {
      spent: 0,
      client: createImagineClient(),
      projectDir: dir,
      key: KEY,
      fetchImpl,
      sleep: async () => undefined,
    });
    assert.equal(result.done[0]?.status, "done");
    const files = ["hero.png", "hero-2.png", "hero-3.png"].map((name) =>
      path.join(dir, ".hitchhiker", "assets", "generated", name),
    );
    for (const file of files) assert.equal(existsSync(file), true);
    assert.deepEqual(readFileSync(files[0] ?? ""), one);
    assert.deepEqual(readFileSync(files[1] ?? ""), two);
    assert.deepEqual(readFileSync(files[2] ?? ""), three);
  } finally {
    removeTempDir(dir);
  }
});

test("an interrupted download retry does not POST another generation", async () => {
  const dir = tempDir();
  writeBudget(dir);
  let posts = 0;
  let downloads = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    if (method === "POST" && url.endsWith("/v1/images/generations")) {
      posts += 1;
      return new Response(JSON.stringify({ data: [{ url: "https://cdn.example/hero.png" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url === "https://cdn.example/hero.png") {
      downloads += 1;
      if (downloads === 1) throw new Error("download interrupted");
      return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
    }
    throw new Error(`unexpected ${url}`);
  };
  try {
    const result = await runBatch([still("hero")], {
      spent: 0,
      client: createImagineClient(),
      projectDir: dir,
      key: KEY,
      fetchImpl,
      sleep: async () => undefined,
    });
    assert.equal(posts, 1);
    assert.equal(downloads, 2);
    assert.equal(result.done[0]?.status, "done");
    assert.equal(existsSync(result.done[0]?.file ?? ""), true);
  } finally {
    removeTempDir(dir);
  }
});
