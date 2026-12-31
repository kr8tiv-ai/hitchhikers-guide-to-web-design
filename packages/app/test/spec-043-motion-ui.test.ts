import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findOwnerVideo, resolveProjectMedia, type Question } from "@hitchhiker/engine";
import { ADDED_LABEL, renderMotionVideoChoices } from "../src/motion-video/choices.ts";
import { renderBackendConnectForm } from "../src/accounts/connect-form.ts";
import { renderCard } from "../src/card.ts";
import { connectedFixtureRuntime } from "../src/server/grok-connection-runtime.ts";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
const MP4 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x00, 0x00, 0x69, 0x73, 0x6f, 0x6d,
  0x6d, 0x70, 0x34, 0x31,
]);

const videoQuestion: Question = {
  id: "Q-22",
  module: "motion-and-video",
  depth: ["express", "standard", "deep"],
  ask: "Do you want videos?",
  why: "Video changes the opening.",
  input: ["choice", "text", "voice"],
  buttons: ["Make videos with Grok Imagine", "I will upload my own videos", "Photos only, no video"],
  skipDefault: "Photos only, no video.",
  suggest: "Photos only, no video.",
  followUps: [],
  writes: ["SITE-BRIEF.md#imagery"],
};

function cardHtml(draft: string): string {
  return renderCard({
    question: videoQuestion,
    draft,
    pushback: null,
    error: null,
    done: false,
    pending: false,
  });
}

function uploadHidden(html: string): boolean {
  return /class="hh-upload"[^>]*\shidden/.test(html) || /<label class="hh-upload" hidden/.test(html);
}

test("motion and video choices render preview buttons and the three video sources", () => {
  const html = renderMotionVideoChoices({ motion: "Slow drift", video: "Make videos with Grok Imagine" });
  assert.match(html, /How should the site move\?/);
  assert.match(html, /Still/);
  assert.match(html, /Gentle fade/);
  assert.match(html, /Slow drift/);
  assert.match(html, /Cinematic/);
  assert.match(html, /No movement/);
  assert.match(html, /Make videos with Grok Imagine/);
  assert.match(html, /I will upload my own videos/);
  assert.match(html, /Photos only, no video/);
  assert.match(html, /What should the opening video show\?/);
  assert.equal(/GSAP|Three\.js/.test(html), false);
  assert.equal(html.includes("Don't"), false);
});

test("added uploads are labeled Added", () => {
  const html = renderMotionVideoChoices({ video: "I will upload my own videos", added: ["opening.mp4"] });
  assert.match(html, new RegExp(ADDED_LABEL));
  assert.match(html, /opening\.mp4/);
  assert.equal(uploadHidden(html), false);
});

test("the chat card shows motion previews and video sources", () => {
  const motion: Question = {
    id: "Q-21",
    module: "motion-and-video",
    depth: ["express", "standard", "deep"],
    ask: "How should the site move?",
    why: "The motion style sets transition defaults.",
    input: ["choice", "text", "voice"],
    buttons: ["Still", "Gentle fade", "Slow drift", "Cinematic"],
    skipDefault: "Gentle fade.",
    suggest: "Still, Gentle fade, Slow drift, or Cinematic.",
    followUps: [],
    writes: ["SITE-BRIEF.md#motion"],
  };
  const html = renderCard({
    question: motion,
    draft: "",
    pushback: null,
    error: null,
    done: false,
    pending: false,
  });
  assert.match(html, /data-motion-style="Slow drift"/);
  assert.match(html, /data-motion-preview="Cinematic"/);
  assert.equal(html.includes("GSAP"), false);
});

test("the video card shows the upload field only for an owner upload", () => {
  const blank = cardHtml("");
  const imagine = cardHtml("Make videos with Grok Imagine");
  const photos = cardHtml("Photos only, no video");
  const upload = cardHtml("I will upload my own videos");
  assert.equal(uploadHidden(blank), true);
  assert.equal(uploadHidden(imagine), true);
  assert.equal(uploadHidden(photos), true);
  assert.equal(uploadHidden(upload), false);
  assert.match(upload, /data-motion-upload/);
  assert.equal(imagine.includes("data-attach-zone"), false);
  assert.equal(photos.includes("data-attach-zone"), false);
  assert.equal(upload.includes("data-attach-zone"), false);
});

test("standalone motion choices hide the upload field unless the owner uploads", () => {
  const imagine = renderMotionVideoChoices({ video: "Make videos with Grok Imagine" });
  const photos = renderMotionVideoChoices({ video: "Photos only, no video" });
  const blank = renderMotionVideoChoices({});
  const upload = renderMotionVideoChoices({ video: "I will upload my own videos" });
  assert.equal(uploadHidden(imagine), true);
  assert.equal(uploadHidden(photos), true);
  assert.equal(uploadHidden(blank), true);
  assert.equal(uploadHidden(upload), false);
  assert.match(upload, /data-motion-upload/);
});

test("motion cards keep gallery-white sans-serif chrome", () => {
  const css = readFileSync(path.join(SRC, "motion-video", "choices.css"), "utf8");
  assert.match(css, /font-family:\s*Inter,\s*"Segoe UI",\s*sans-serif/);
  assert.equal(/tan|rust|#a87a4e|#c4a07a|#8b5a2b/i.test(css), false);
});

test("the desk saves a motion upload through /api/attach/Q-22 and labels it Added", () => {
  const desk = readFileSync(path.join(SRC, "client", "desk.ts"), "utf8");
  const start = desk.indexOf("async function uploadMotionFile");
  const end = desk.indexOf("async function uploadLogo");
  assert.ok(start >= 0 && end > start);
  const upload = desk.slice(start, end);
  assert.match(upload, /\/api\/attach\/Q-22/);
  assert.match(upload, /<strong>Added<\/strong>/);
  assert.equal(upload.includes("/api/attach/${"), false);
});

test("a Q-22 upload lands in .hitchhiker/uploads/Q-22 and the build finds it", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-043-q22-"));
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false, grokConnection: connectedFixtureRuntime() });
    const html = await (await fetch(handle.url)).text();
    const token = /<meta name="hh-csrf" content="([0-9a-f]{64})"/.exec(html)?.[1];
    const session = /<meta name="hh-project-session" content="([^"]+)"/.exec(html)?.[1];
    assert.ok(token);
    assert.ok(session);
    const boundary = "hhboundary";
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="opening.mp4"\r\nContent-Type: video/mp4\r\n\r\n`,
      ),
      MP4,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const response = await fetch(new URL("/api/attach/Q-22", handle.url), {
      method: "POST",
      headers: {
        "content-type": `multipart/form-data; boundary=${boundary}`,
        "x-hh-csrf": token,
        "x-hh-project": session,
      },
      body: new Uint8Array(body),
    });
    const payload = (await response.json()) as { files?: Array<{ ok?: boolean; path?: string }> };
    assert.equal(response.status, 200);
    assert.equal(payload.files?.[0]?.ok, true);
    assert.equal(payload.files?.[0]?.path, ".hitchhiker/uploads/Q-22/opening.mp4");
    const saved = path.join(dir, ".hitchhiker", "uploads", "Q-22", "opening.mp4");
    assert.equal(existsSync(saved), true);
    assert.equal(readFileSync(saved).equals(MP4), true);
    assert.equal(findOwnerVideo(dir), ".hitchhiker/uploads/Q-22/opening.mp4");
    const resolved = resolveProjectMedia(dir, [{ id: "Q-22", value: "I will upload my own videos" }]);
    assert.equal(resolved.resolved.kind, "video");
    if (resolved.resolved.kind === "video") {
      assert.equal(resolved.resolved.asset, ".hitchhiker/uploads/Q-22/opening.mp4");
    }
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("backend connection stays separate from Grok and asks only for the public key", () => {
  const saved = renderBackendConnectForm(true);
  assert.match(saved, /have not been verified/);
  assert.match(saved, /Replace settings/);
  assert.doesNotMatch(saved, /are connected/);
  const html = renderBackendConnectForm(false);
  assert.match(html, /separate from the Grok connection/);
  assert.match(html, /Public anon key/);
  assert.match(html, /Sign-in is not live yet/);
  assert.equal(/password/i.test(html), false);
  assert.equal(/service-role secret/.test(html), true);
});
