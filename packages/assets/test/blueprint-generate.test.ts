/**
 * Blueprint Imagine draws with a scripted fetch. No network and no real key.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addOwnerReferenceBytes,
  addSceneCandidateBytes,
  approveScene,
  recordSceneCandidates,
  sceneCandidateRel,
  writeDesignLock,
  writeSectionLineup,
} from "@hitchhiker/engine";
import {
  generateSceneBatch,
  generateTransitionBatch,
  quoteSceneBatch,
  quoteTransitionBatch,
  scenePrompt,
} from "../src/blueprint-generate.ts";
import { fileToDataUri, startVideo } from "../src/imagine-http.ts";
import { removeTempDir } from "./remove-temp.ts";

const KEY = "xai-test-key-blueprints-do-not-leak";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const WHEN = "2026-12-27T12:00:00.000Z";

function pngB64(tag: string): string {
  return Buffer.concat([PNG, Buffer.from(tag)]).toString("base64");
}

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-blueprint-draw-"));
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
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

test("last_frame posts with the first frame and does not put the key in the body", async () => {
  const calls: { url: string; body: string; authorization: string }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const body = typeof init?.body === "string" ? init.body : "";
    const headers = init?.headers as Record<string, string>;
    calls.push({ url, body, authorization: headers.Authorization ?? "" });
    return json(200, { request_id: "job-seam" });
  };
  const started = await startVideo(
    {
      model: "grok-imagine-video-1.5",
      prompt: "Move from the lake to the path.",
      image: "https://cdn.example/a.png",
      lastFrame: "https://cdn.example/b.png",
      seconds: 6,
      resolution: "480p",
      aspect: "16:9",
      generateAudio: false,
    },
    { fetchImpl, key: KEY },
  );
  assert.equal(started.id, "job-seam");
  const body = JSON.parse(calls[0]?.body ?? "{}") as Record<string, unknown>;
  assert.deepEqual(body.image, { url: "https://cdn.example/a.png" });
  assert.deepEqual(body.last_frame, { url: "https://cdn.example/b.png" });
  assert.equal(calls[0]?.authorization, `Bearer ${KEY}`);
  assert.equal((calls[0]?.body ?? "").includes(KEY), false);
});

test("scene generate refuses without confirm, then draws four options and does not approve", async () => {
  const dir = tempDir();
  try {
    project(dir);
    const quote = quoteSceneBatch(dir, { sectionId: "hero" });
    assert.equal(quote.usd, 0.08);
    await assert.rejects(() => generateSceneBatch(dir, { key: KEY, sectionId: "hero" }), /Pass --yes/);
    let posts = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        posts += 1;
        const body = JSON.parse(String(init?.body ?? "{}")) as { n?: number };
        assert.equal(body.n, 4);
        return json(200, {
          data: [1, 2, 3, 4].map((n) => ({ b64_json: pngB64(`img${n}`) })),
        });
      }
      throw new Error(`unexpected ${url}`);
    };
    const drawn = await generateSceneBatch(dir, {
      key: KEY,
      fetchImpl,
      confirmed: true,
      sectionId: "hero",
    });
    assert.equal(posts, 1);
    assert.equal(drawn[0]?.files.length, 4);
    const state = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "blueprints.json"), "utf8")) as {
      sections: { approved?: unknown; candidates?: { sha256?: string }[] }[];
    };
    assert.equal(state.sections[0]?.approved, undefined);
    assert.match(state.sections[0]?.candidates?.[0]?.sha256 ?? "", /^[a-f0-9]{64}$/);
    const saved = readFileSync(path.join(dir, "reference", "scenes", "hero", "option-1.png"));
    assert.equal(saved.byteLength > 0, true);
    assert.equal(readFileSync(path.join(dir, ".hitchhiker", "blueprints.json"), "utf8").includes(KEY), false);
  } finally {
    removeTempDir(dir);
  }
});

test("later scenes edit with the approved hero as the first source", async () => {
  const dir = tempDir();
  try {
    project(dir);
    const rel = sceneCandidateRel("hero", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    writeFileSync(path.join(dir, rel), PNG);
    recordSceneCandidates(dir, "hero", [{ file: rel, sha256: "x", prompt: "hero" }]);
    approveScene(dir, "hero", rel, WHEN);
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/edits")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { image?: { url?: string }; images?: unknown };
        assert.equal(typeof body.image?.url, "string");
        assert.equal(body.images, undefined);
        return json(200, {
          data: [1, 2, 3, 4].map((n) => ({ b64_json: pngB64(`p${n}`) })),
        });
      }
      throw new Error(`unexpected ${url}`);
    };
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "path" });
  } finally {
    removeTempDir(dir);
  }
});

test("later scenes refuse until the hero is approved", async () => {
  const dir = tempDir();
  try {
    project(dir);
    await assert.rejects(
      () => generateSceneBatch(dir, { key: KEY, confirmed: true, sectionId: "path" }),
      /Approve the hero scene/,
    );
  } finally {
    removeTempDir(dir);
  }
});

test("transition generate polls, saves clips, and stays unapproved", async () => {
  const dir = tempDir();
  try {
    project(dir);
    for (const id of ["hero", "path"]) {
      const rel = sceneCandidateRel(id, 1);
      mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
      writeFileSync(path.join(dir, rel), PNG);
      recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
      approveScene(dir, id, rel, WHEN);
    }
    const quote = quoteTransitionBatch(dir, { resolution: "480p" });
    assert.equal(quote.usd, 1.5);
    await assert.rejects(() => generateTransitionBatch(dir, { key: KEY }), /Pass --yes/);
    let starts = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/videos/generations")) {
        starts += 1;
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          image?: { url?: string };
          last_frame?: { url?: string };
          duration?: number;
        };
        assert.equal(typeof body.image?.url, "string");
        assert.equal(typeof body.last_frame?.url, "string");
        assert.equal(body.duration, 6);
        return json(200, { request_id: `job${starts}` });
      }
      if (url.includes("/v1/videos/job")) {
        return json(200, { status: "done", video: { url: "https://cdn.example/clip.mp4" } });
      }
      if (url === "https://cdn.example/clip.mp4") {
        return new Response(Buffer.from("mp4-bytes"), { status: 200, headers: { "content-type": "video/mp4" } });
      }
      throw new Error(`unexpected ${url}`);
    };
    await generateTransitionBatch(dir, {
      key: KEY,
      fetchImpl,
      sleep: async () => undefined,
      confirmed: true,
      resolution: "480p",
    });
    assert.equal(starts, 3);
    const clip = readFileSync(path.join(dir, "reference", "transitions", "hero-path", "option-1.mp4"), "utf8");
    assert.equal(clip, "mp4-bytes");
    const state = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "blueprints.json"), "utf8")) as {
      seams: { approved?: unknown }[];
    };
    assert.equal(state.seams[0]?.approved, undefined);
  } finally {
    removeTempDir(dir);
  }
});

test("scene prompt names each attached picture role and notes", () => {
  const dir = tempDir();
  try {
    project(dir);
    addOwnerReferenceBytes(dir, "bottle.png", PNG, "verbatim", "the real bottle");
    addOwnerReferenceBytes(dir, "mood.png", PNG, "inspiration", "soft light");
    const prompt = scenePrompt(dir, "hero");
    assert.match(prompt, /Picture 1 is must appear\. Notes: the real bottle/);
    assert.match(prompt, /Picture 2 is inspiration\. Notes: soft light/);
  } finally {
    removeTempDir(dir);
  }
});

test("an approved jpeg hero can be read back as a later scene source", async () => {
  const dir = tempDir();
  try {
    project(dir);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const uploaded = addSceneCandidateBytes(dir, "hero", jpeg, ".jpg");
    approveScene(dir, "hero", uploaded.file, WHEN);
    const uri = await fileToDataUri(path.join(dir, "reference", "scenes", "hero", "approved.jpg"));
    assert.match(uri, /^data:image\/jpeg;base64,/);
  } finally {
    removeTempDir(dir);
  }
});

test("a missing key is a plain refusal", async () => {
  const dir = tempDir();
  try {
    project(dir);
    await assert.rejects(
      () => generateSceneBatch(dir, { confirmed: true, env: {}, sectionId: "hero" }),
      /No xAI API key/,
    );
  } finally {
    removeTempDir(dir);
  }
});
