import assert from "node:assert/strict";
import { test } from "node:test";
import { ADDED_LABEL, renderMotionVideoChoices } from "../src/motion-video/choices.ts";
import { renderBackendConnectForm } from "../src/accounts/connect-form.ts";
import { renderCard } from "../src/card.ts";
import type { Question } from "@hitchhiker/engine";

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
  const html = renderMotionVideoChoices({ added: ["opening.mp4"] });
  assert.match(html, new RegExp(ADDED_LABEL));
  assert.match(html, /opening\.mp4/);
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
  const video: Question = {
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
  const imagine = renderCard({ question: video, draft: "Make videos with Grok Imagine", pushback: null, error: null, done: false, pending: false });
  const upload = renderCard({ question: video, draft: "I will upload my own videos", pushback: null, error: null, done: false, pending: false });
  assert.match(imagine, /class="hh-upload" hidden/);
  assert.equal(upload.includes('class="hh-upload" hidden'), false);
  assert.match(upload, /data-motion-upload/);
});

test("backend connection stays separate from Grok and asks only for the public key", () => {
  const html = renderBackendConnectForm(false);
  assert.match(html, /separate from the Grok connection/);
  assert.match(html, /Public anon key/);
  assert.match(html, /Sign-in is not live yet/);
  assert.equal(/password/i.test(html), false);
  assert.equal(/service-role secret/.test(html), true);
});
