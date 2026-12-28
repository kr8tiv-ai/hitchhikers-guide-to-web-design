/**
 * Blueprint Imagine draws with a scripted fetch. No network and no real key.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addOwnerReferenceBytes,
  addSceneCandidateBytes,
  approveScene,
  approveTransition,
  readBlueprints,
  readVisualIdentity,
  recordSceneCandidates,
  recordSeamCandidates,
  sceneCandidateRel,
  transitionCandidateRel,
  writeDesignLock,
  writeSectionLineup,
} from "@hitchhiker/engine";
import { mkdirSync as mkdirSyncFs, writeFileSync as writeFileSyncFs } from "node:fs";
import {
  generateSceneBatch,
  generateTransitionBatch,
  quoteSceneBatch,
  quoteTransitionBatch,
  reportImagineCapabilities,
  scenePrompt,
  tweakSceneCandidate,
} from "../src/blueprint-generate.ts";
import { readGeneration } from "../src/generation-state.ts";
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

function paid(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: true })}\n`);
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
    paid(dir);
    const quote = quoteSceneBatch(dir, { sectionId: "hero" });
    assert.equal(quote.usd, 0.08);
    await assert.rejects(() => generateSceneBatch(dir, { key: KEY, sectionId: "hero" }), /Pass --yes/);
    let posts = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        posts += 1;
        const body = JSON.parse(String(init?.body ?? "{}")) as { n?: number };
        assert.equal(body.n, 1);
        return json(200, {
          data: [{ b64_json: pngB64(`img${posts}`) }],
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
    assert.equal(posts, 4);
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

test("an explicit scene option count is quoted and drawn", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    const quote = quoteSceneBatch(dir, { sectionId: "hero", sceneOptions: 5 });
    assert.equal(quote.usd, 0.1);
    let posts = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        posts += 1;
        return json(200, { data: [{ b64_json: pngB64(`five${posts}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    const drawn = await generateSceneBatch(dir, {
      key: KEY,
      fetchImpl,
      confirmed: true,
      sectionId: "hero",
      sceneOptions: 5,
    });
    assert.equal(posts, 5);
    assert.equal(drawn[0]?.files.length, 5);
    const saved = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "blueprints.json"), "utf8")) as {
      sceneOptions?: number;
    };
    assert.equal(saved.sceneOptions, 5);
  } finally {
    removeTempDir(dir);
  }
});

test("later scenes edit with the approved hero as the first source", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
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
          data: [{ b64_json: pngB64("p1") }],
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
    paid(dir);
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
    paid(dir);
    for (const id of ["hero", "path"]) {
      const rel = sceneCandidateRel(id, 1);
      mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
      writeFileSync(path.join(dir, rel), PNG);
      recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
      approveScene(dir, id, rel, WHEN);
    }
    const quote = quoteTransitionBatch(dir, { resolution: "480p" });
    assert.equal(quote.usd, 0.5);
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
    assert.equal(starts, 1);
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

test("a matching scene cache skips a second draw and leaves an owner upload in place", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    const uploaded = addSceneCandidateBytes(dir, "hero", PNG, ".png");
    let posts = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        posts += 1;
        return json(200, { data: [{ b64_json: pngB64(`img${posts}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "hero" });
    assert.equal(posts, 4);
    writeFileSync(path.join(dir, ".hitchhiker", "assets", "generation.json"), `${JSON.stringify({ assets: [] })}\n`);
    let again = 0;
    const idle: typeof fetch = async (input) => {
      again += 1;
      throw new Error(`duplicate draw ${String(input)}`);
    };
    await generateSceneBatch(dir, { key: KEY, fetchImpl: idle, confirmed: true, sectionId: "hero" });
    assert.equal(again, 0);
    assert.equal(existsSync(path.join(dir, uploaded.file)), true);
  } finally {
    removeTempDir(dir);
  }
});

test("later scene prompts carry the persisted visual identity", () => {
  const dir = tempDir();
  try {
    project(dir);
    const rel = sceneCandidateRel("hero", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    writeFileSync(path.join(dir, rel), PNG);
    recordSceneCandidates(dir, "hero", [{ file: rel, sha256: "x", prompt: "hero" }]);
    approveScene(dir, "hero", rel, WHEN);
    const identity = readVisualIdentity(dir);
    assert.equal(identity !== null, true);
    const prompt = scenePrompt(dir, "path");
    assert.match(prompt, /Visual identity/);
    assert.match(prompt, new RegExp(identity?.sha256 ?? "missing"));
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
      /Sign in to the Grok CLI/,
    );
  } finally {
    removeTempDir(dir);
  }
});

test("signed-in Grok CLI draws scenes and a CLI failure never calls the paid API", async () => {
  const dir = tempDir();
  try {
    project(dir);
    let fetches = 0;
    const fetchImpl: typeof fetch = async () => {
      fetches += 1;
      throw new Error("paid API must stay off");
    };
    const spawn = async (request: { args: readonly string[] }) => {
      const promptFlag = request.args.indexOf("--prompt-file");
      const promptFile = request.args[promptFlag + 1];
      assert.equal(typeof promptFile, "string");
      const text = readFileSync(promptFile ?? "", "utf8");
      const dest = /Save the image bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
      mkdirSyncFs(path.dirname(dest), { recursive: true });
      writeFileSyncFs(dest, PNG);
      return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
    };
    const drawn = await generateSceneBatch(dir, {
      confirmed: true,
      sectionId: "hero",
      spawn,
      fetchImpl,
      env: {},
    });
    assert.equal(drawn[0]?.files.length, 4);
    assert.equal(fetches, 0);
    const caps = await reportImagineCapabilities(dir, { spawn, env: {} });
    assert.equal(caps.provider, "grok-cli");
    assert.equal(caps.paid, false);
    assert.equal(caps.lastFrame, false);

    const failing = async () => ({ status: 1, stdout: "", stderr: "no", timedOut: false, errorCode: null });
    for (let index = 1; index <= 4; index += 1) {
      writeFileSync(path.join(dir, "reference", "scenes", "hero", `option-${index}.png`), Buffer.alloc(0));
    }
    writeFileSync(path.join(dir, ".hitchhiker", "assets", "generation.json"), `${JSON.stringify({ assets: [] })}\n`);
    await assert.rejects(
      () =>
        generateSceneBatch(dir, {
          confirmed: true,
          sectionId: "hero",
          spawn: failing,
          fetchImpl,
          env: {},
        }),
      /Grok CLI media generation/,
    );
    assert.equal(fetches, 0);
  } finally {
    removeTempDir(dir);
  }
});

test("a partial scene failure resumes unfinished options and does not redraw completed files", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    let posts = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        posts += 1;
        if (posts === 2) return json(500, { error: "later option failed" });
        return json(200, { data: [{ b64_json: pngB64(`img${posts}`) }] });
      }
      throw new Error(`unexpected ${url} ${String(init?.body ?? "")}`);
    };
    await assert.rejects(
      () => generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "hero" }),
      /later option failed|Imagine/,
    );
    const first = readFileSync(path.join(dir, "reference", "scenes", "hero", "option-1.png"));
    assert.equal(first.byteLength > 0, true);
    const done = await readGeneration(dir, "scene:hero:1");
    assert.equal(done?.status, "completed");
    const failed = await readGeneration(dir, "scene:hero:2");
    assert.equal(failed?.status, "needs-review");

    let resumePosts = 0;
    const resumeFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        resumePosts += 1;
        return json(200, { data: [{ b64_json: pngB64(`resume${resumePosts}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    await assert.rejects(
      () =>
        generateSceneBatch(dir, {
          key: KEY,
          fetchImpl: resumeFetch,
          confirmed: true,
          sectionId: "hero",
        }),
      /needs review|already has a paid reservation/,
    );
    assert.equal(resumePosts, 0);
    assert.equal(readFileSync(path.join(dir, "reference", "scenes", "hero", "option-1.png")).equals(first), true);

    let again = 0;
    const idle: typeof fetch = async (input) => {
      again += 1;
      throw new Error(`duplicate draw ${String(input)}`);
    };
    await assert.rejects(
      () => generateSceneBatch(dir, { key: KEY, fetchImpl: idle, confirmed: true, sectionId: "hero" }),
      /needs review|already has a paid reservation/,
    );
    assert.equal(again, 0);
  } finally {
    removeTempDir(dir);
  }
});

test("after hero approval a scene batch draws later sections and leaves the hero file", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    const hero = sceneCandidateRel("hero", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    writeFileSync(path.join(dir, hero), PNG);
    recordSceneCandidates(dir, "hero", [{ file: hero, sha256: "x", prompt: "hero" }]);
    approveScene(dir, "hero", hero, WHEN);
    const before = readFileSync(path.join(dir, "reference", "scenes", "hero", "approved.png"));
    let edits = 0;
    let generations = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        generations += 1;
        return json(200, { data: [{ b64_json: pngB64("hero-again") }] });
      }
      if (url.endsWith("/v1/images/edits")) {
        edits += 1;
        return json(200, { data: [{ b64_json: pngB64(`path${edits}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    const drawn = await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true });
    assert.equal(generations, 0);
    assert.equal(edits, 1);
    assert.deepEqual(
      drawn.map((item) => item.sectionId),
      ["path"],
    );
    assert.equal(readFileSync(path.join(dir, "reference", "scenes", "hero", "approved.png")).equals(before), true);
  } finally {
    removeTempDir(dir);
  }
});

test("a deferred image job resumes the same request id and does not post again", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    let posts = 0;
    let allowDone = false;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        posts += 1;
        if (posts === 1) return json(200, { request_id: "job-hero-1" });
        return json(200, { data: [{ b64_json: pngB64(`later${posts}`) }] });
      }
      if (url.includes("/v1/images/job-hero-1")) {
        if (!allowDone) return json(500, { error: "poll failed" });
        return json(200, { status: "done", data: [{ b64_json: pngB64("resumed") }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    await assert.rejects(
      () => generateSceneBatch(dir, { key: KEY, fetchImpl, sleep: async () => undefined, confirmed: true, sectionId: "hero" }),
      /poll failed|Imagine|failed|HTTP/,
    );
    allowDone = true;
    const failed = await readGeneration(dir, "scene:hero:1");
    assert.equal(failed?.requestId, "job-hero-1");
    assert.equal(failed?.status, "generating");
    const drawn = await generateSceneBatch(dir, {
      key: KEY,
      fetchImpl,
      sleep: async () => undefined,
      confirmed: true,
      sectionId: "hero",
    });
    assert.equal(posts, 4);
    assert.equal(drawn[0]?.files.length, 4);
    const done = await readGeneration(dir, "scene:hero:1");
    assert.equal(done?.status, "completed");
    assert.equal(done?.requestId, "job-hero-1");
  } finally {
    removeTempDir(dir);
  }
});

test("browser Imagine draws when the CLI is not attached, and a missing edit never calls the paid API", async () => {
  const dir = tempDir();
  try {
    project(dir);
    mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ browser: true, api: true })}\n`);
    let fetches = 0;
    const fetchImpl: typeof fetch = async () => {
      fetches += 1;
      throw new Error("paid API must stay off");
    };
    const drawn = await generateSceneBatch(dir, {
      confirmed: true,
      sectionId: "hero",
      fetchImpl,
      browserDriver: {
        async submitStill() {
          return { bytes: PNG };
        },
      },
    });
    assert.equal(drawn[0]?.files.length, 4);
    assert.equal(fetches, 0);
    const caps = await reportImagineCapabilities(dir, {
      fetchImpl,
      browserDriver: {
        async submitStill() {
          return { bytes: PNG };
        },
      },
    });
    assert.equal(caps.provider, "browser");
    assert.equal(caps.edit, false);
    assert.equal(caps.paid, false);

    const hero = sceneCandidateRel("hero", 1);
    approveScene(dir, "hero", hero, WHEN);
    await assert.rejects(
      () =>
        generateSceneBatch(dir, {
          confirmed: true,
          sectionId: "path",
          fetchImpl,
          browserDriver: {
            async submitStill() {
              return { bytes: PNG };
            },
          },
        }),
      /cannot edit|Paid API generation stays off/,
    );
    assert.equal(fetches, 0);
  } finally {
    removeTempDir(dir);
  }
});

test("an opted-in paid API stays unused while the signed-in CLI can draw", async () => {
  const dir = tempDir();
  try {
    project(dir);
    mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: true })}\n`);
    let fetches = 0;
    const fetchImpl: typeof fetch = async () => {
      fetches += 1;
      throw new Error("paid API must stay off while the CLI works");
    };
    const spawn = async (request: { args: readonly string[] }) => {
      const promptFlag = request.args.indexOf("--prompt-file");
      const promptFile = request.args[promptFlag + 1];
      const text = readFileSync(promptFile ?? "", "utf8");
      const dest = /Save the (?:image|video) bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
      mkdirSyncFs(path.dirname(dest), { recursive: true });
      writeFileSyncFs(dest, dest.endsWith(".mp4") ? Buffer.from("mp4-cli") : PNG);
      return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
    };
    await generateSceneBatch(dir, { confirmed: true, sectionId: "hero", spawn, fetchImpl, key: KEY, env: {} });
    assert.equal(fetches, 0);
    const caps = await reportImagineCapabilities(dir, { spawn, fetchImpl, key: KEY, env: {} });
    assert.equal(caps.provider, "grok-cli");
    assert.equal(caps.lastFrame, false);
    assert.equal(caps.paid, false);
  } finally {
    removeTempDir(dir);
  }
});

test("generateSceneBatch with sceneOptions 5 draws 5 candidates matching its quote", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    const quote = quoteSceneBatch(dir, { sectionId: "hero", sceneOptions: 5 });
    assert.match(quote.lines.join(" "), /5 stills/);
    let posts = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/generations")) {
        posts += 1;
        return json(200, { data: [{ b64_json: pngB64(`opt${posts}`) }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    const drawn = await generateSceneBatch(dir, {
      key: KEY,
      fetchImpl,
      confirmed: true,
      sectionId: "hero",
      sceneOptions: 5,
    });
    assert.equal(posts, 5);
    assert.equal(drawn[0]?.files.filter((file) => file.includes("/option-")).length, 5);
    assert.equal(readBlueprints(dir).sceneOptions, 5);
    assert.equal(existsSync(path.join(dir, "reference", "scenes", "hero", "option-5.png")), true);
  } finally {
    removeTempDir(dir);
  }
});

test("a scene tweak records the parent file and the owner edit note", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    const rel = sceneCandidateRel("hero", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    writeFileSync(path.join(dir, rel), PNG);
    recordSceneCandidates(dir, "hero", [{ file: rel, sha256: "x", prompt: "hero" }]);
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/edits")) {
        return json(200, { data: [{ b64_json: pngB64("tweak") }] });
      }
      throw new Error(`unexpected ${url}`);
    };
    const tweaked = await tweakSceneCandidate(dir, "hero", rel, "warmer rim light and cleaner headline space", {
      key: KEY,
      fetchImpl,
      confirmed: true,
    });
    const saved = readBlueprints(dir).sections[0]?.candidates.find((item) => item.file === tweaked);
    assert.equal(saved?.parentFile, rel);
    assert.equal(saved?.editNote, "warmer rim light and cleaner headline space");
    assert.equal(existsSync(path.join(dir, rel)), true);
  } finally {
    removeTempDir(dir);
  }
});

test("redrawing one section or seam leaves unrelated approved work and owner references", async () => {
  const dir = tempDir();
  try {
    project(dir);
    paid(dir);
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "path", title: "Path", purpose: "Walk" },
      { id: "shore", title: "Shore", purpose: "Arrive" },
    ]);
    addOwnerReferenceBytes(dir, "mood.png", PNG, "inspiration", "soft light");
    for (const id of ["hero", "path", "shore"]) {
      const rel = sceneCandidateRel(id, 1);
      mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
      writeFileSync(path.join(dir, rel), Buffer.concat([PNG, Buffer.from(id)]));
      recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
      approveScene(dir, id, rel, WHEN);
    }
    for (const [from, to] of [
      ["hero", "path"],
      ["path", "shore"],
    ] as const) {
      const clip = transitionCandidateRel(from, to, 1);
      mkdirSync(path.join(dir, "reference", "transitions", `${from}-${to}`), { recursive: true });
      writeFileSync(path.join(dir, clip), Buffer.from(`${from}-${to}-clip`));
      recordSeamCandidates(dir, from, to, [{ file: clip, sha256: "x", prompt: "move" }], "move");
      approveTransition(dir, from, to, clip, WHEN);
    }
    const heroApproved = readFileSync(path.join(dir, "reference", "scenes", "hero", "approved.png"));
    const shoreApproved = readFileSync(path.join(dir, "reference", "scenes", "shore", "approved.png"));
    const shoreSeam = readFileSync(path.join(dir, "reference", "transitions", "path-shore", "approved.mp4"));
    const owner = readFileSync(path.join(dir, "references", "mood.png"));
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/images/edits") || url.endsWith("/v1/images/generations")) {
        return json(200, { data: [{ b64_json: pngB64("redraw") }] });
      }
      if (url.endsWith("/v1/videos/generations")) return json(200, { request_id: "job-redraw" });
      if (url.includes("/v1/videos/job-redraw")) {
        return json(200, { status: "done", video: { url: "https://cdn.example/redraw.mp4" } });
      }
      if (url === "https://cdn.example/redraw.mp4") {
        return new Response(Buffer.from("redraw-clip"), { status: 200, headers: { "content-type": "video/mp4" } });
      }
      throw new Error(`unexpected ${url}`);
    };
    await generateSceneBatch(dir, { key: KEY, fetchImpl, confirmed: true, sectionId: "path" });
    await generateTransitionBatch(dir, {
      key: KEY,
      fetchImpl,
      sleep: async () => undefined,
      confirmed: true,
      from: "hero",
      to: "path",
    });
    assert.deepEqual(readFileSync(path.join(dir, "reference", "scenes", "hero", "approved.png")), heroApproved);
    assert.deepEqual(readFileSync(path.join(dir, "reference", "scenes", "shore", "approved.png")), shoreApproved);
    assert.deepEqual(readFileSync(path.join(dir, "reference", "transitions", "path-shore", "approved.mp4")), shoreSeam);
    assert.deepEqual(readFileSync(path.join(dir, "references", "mood.png")), owner);
    const state = readBlueprints(dir);
    assert.equal(state.sections.find((section) => section.id === "hero")?.approved?.file, "reference/scenes/hero/approved.png");
    assert.equal(state.sections.find((section) => section.id === "shore")?.approved?.file, "reference/scenes/shore/approved.png");
    assert.equal(state.seams.find((seam) => seam.from === "path")?.approved?.file, "reference/transitions/path-shore/approved.mp4");
  } finally {
    removeTempDir(dir);
  }
});
