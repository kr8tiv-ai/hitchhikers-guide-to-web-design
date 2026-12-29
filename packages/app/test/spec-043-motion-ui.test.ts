import assert from "node:assert/strict";
import { test } from "node:test";
import { ADDED_LABEL, renderMotionVideoChoices } from "../src/motion-video/choices.ts";
import { renderBackendConnectForm } from "../src/accounts/connect-form.ts";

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

test("backend connection stays separate from Grok and asks only for the public key", () => {
  const html = renderBackendConnectForm(false);
  assert.match(html, /separate from the Grok connection/);
  assert.match(html, /Public anon key/);
  assert.match(html, /Sign-in is not live yet/);
  assert.equal(/password/i.test(html), false);
  assert.equal(/service-role secret/.test(html), true);
});
