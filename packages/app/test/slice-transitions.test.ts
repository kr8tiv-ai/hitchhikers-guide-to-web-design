/**
 * First-time Grok Imagine video: transition clips use both neighbouring
 * section pictures, retry without a last frame when the provider cannot pin
 * one, and redraw after the next section is picked. Imagine stays stubbed.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  beginSectionDesign,
  chooseTransition,
  pickSectionOption,
  readSectionFlow,
  readyForBuild,
  startSectionChoice,
  transitionClipRel,
} from "@hitchhiker/engine";
import {
  awaitFlowImagine,
  clearFlowImagineCalls,
  flowImagineCalls,
  flowImaginePending,
  liveFlowImagineAllowed,
  scheduleFlowImagine,
  setFlowImagineProvider,
} from "../src/flow/flow-imagine.ts";
import { removeTempDir } from "./remove-temp.ts";

process.env.HH_CASSETTE = "replay";

const ANSWERS = [
  { id: "Q-01", value: "Northwind Bakery" },
  { id: "Q-02", value: "Sourdough bread for offices" },
  { id: "Q-06", value: "Order a loaf" },
  { id: "Q-09", value: "Home, Menu, Contact" },
  { id: "Q-10", value: "A menu and online orders" },
  { id: "Q-15", value: "Warm and plain" },
  { id: "Q-21", value: "Slow drift" },
  { id: "Q-22", value: "Make videos with Grok Imagine" },
];

const DESIGN = {
  brandName: "Northwind Bakery",
  business: "Sourdough bread for offices",
  taste: "Warm and plain",
  logo: "logo.png",
  photos: "Bread on a wooden board",
  earlier: "",
  changeNote: "",
};

interface VideoCall {
  prompt: string;
  image?: string;
  lastFrame?: string;
}

test("transition clips pin both neighbouring pictures once they exist", async () => {
  const dir = projectDir();
  const videos: VideoCall[] = [];
  try {
    installVideoStub(dir, videos);
    await drawOpening(dir);
    const opening = readSectionFlow(dir);
    pickSectionOption(dir, opening.options[0]?.id ?? "");
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    const startOnly = videos.filter((video) => video.prompt.includes("Motion:"));
    assert.equal(startOnly.length > 0, true);
    assert.equal(
      startOnly.every((video) => video.image !== undefined && video.lastFrame === undefined),
      true,
    );
    const fromImage = pickedImage(dir, "opening");
    assert.equal(startOnly.every((video) => sameImage(dir, video.image, fromImage)), true);

    chooseTransition(dir, "slide-up", true);
    await designAndPickRest(dir);
    const state = readSectionFlow(dir);
    assert.equal(state.seams.length > 0, true);
    assert.equal(state.seams.every((seam) => seam.transition === "slide-up"), true);
    assert.equal(state.useEverywhere, "slide-up");

    const paired = videos.filter(
      (video) => video.image !== undefined && video.lastFrame !== undefined && video.prompt.includes("slide-up"),
    );
    assert.equal(paired.length > 0, true);
    for (const seam of state.seams) {
      const from = pickedImage(dir, seam.from);
      const to = pickedImage(dir, seam.to);
      assert.equal(
        paired.some((video) => sameImage(dir, video.image, from) && sameImage(dir, video.lastFrame, to)),
        true,
      );
      const clip = path.join(dir, transitionClipRel(seam.from, seam.to, "slide-up"));
      assert.equal(existsSync(clip), true);
      const meta = JSON.parse(readFileSync(`${clip}.json`, "utf8")) as { image?: string; lastFrame?: string };
      assert.equal(sameImage(dir, meta.image, from), true);
      assert.equal(sameImage(dir, meta.lastFrame, to), true);
    }
    assert.equal(flowImagineCalls().some((call) => call.kind === "transition" && call.prompt.includes("slide-up")), true);
    assert.equal(liveFlowImagineAllowed(), false);
  } finally {
    setFlowImagineProvider(dir, null);
    removeTempDir(dir);
  }
});

test("finished transition clips do not start Imagine again on the next visit", async () => {
  const dir = projectDir();
  const videos: VideoCall[] = [];
  try {
    installVideoStub(dir, videos);
    await drawOpening(dir);
    const opening = readSectionFlow(dir);
    pickSectionOption(dir, opening.options[0]?.id ?? "");
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    const drawn = videos.length;
    assert.equal(drawn > 0, true);
    assert.equal(flowImaginePending(dir), false);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    assert.equal(videos.length, drawn);
    assert.equal(flowImaginePending(dir), false);
  } finally {
    setFlowImagineProvider(dir, null);
    removeTempDir(dir);
  }
});

test("a last-frame provider error retries with the start image only", async () => {
  const dir = projectDir();
  const videos: VideoCall[] = [];
  try {
    setFlowImagineProvider(dir, {
      async generateImage(req) {
        return [{ b64: Buffer.from(`png:${req.prompt}`).toString("base64") }];
      },
      async startVideo(req) {
        videos.push({ prompt: req.prompt, image: req.image, lastFrame: req.lastFrame });
        if (req.lastFrame !== undefined) throw new Error("Grok CLI cannot pin a last frame.");
        return { id: "clip" };
      },
      async pollVideo() {
        return { status: "done", bytes: Buffer.from("clip-bytes") };
      },
    });
    await drawOpening(dir);
    pickSectionOption(dir, readSectionFlow(dir).options[0]?.id ?? "");
    chooseTransition(dir, "slide-up", true);
    beginSectionDesign(dir, "Northwind Bakery", "Warm and plain", DESIGN);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    pickSectionOption(dir, readSectionFlow(dir).options[0]?.id ?? "");
    videos.length = 0;
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    const attempts = videos.filter((video) => video.prompt.includes("Motion:"));
    assert.equal(attempts.some((video) => video.lastFrame !== undefined), true);
    assert.equal(
      attempts.some((video) => video.image !== undefined && video.lastFrame === undefined),
      true,
    );
    const seam = readSectionFlow(dir).seams[0];
    assert.ok(seam);
    const from = pickedImage(dir, seam.from);
    const to = pickedImage(dir, seam.to);
    const openingRetries = attempts.filter(
      (video) => video.prompt.includes("Opening") && video.prompt.includes("Menu") && video.lastFrame === undefined,
    );
    assert.equal(openingRetries.length > 0, true);
    assert.equal(openingRetries.every((video) => sameImage(dir, video.image, from)), true);
    assert.equal(
      attempts.some((video) => sameImage(dir, video.image, from) && sameImage(dir, video.lastFrame, to)),
      true,
    );
  } finally {
    setFlowImagineProvider(dir, null);
    removeTempDir(dir);
  }
});

test("clips drawn before the next picture exists are redrawn with the last frame", async () => {
  const dir = projectDir();
  const videos: VideoCall[] = [];
  try {
    installVideoStub(dir, videos);
    await drawOpening(dir);
    pickSectionOption(dir, readSectionFlow(dir).options[0]?.id ?? "");
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    const before = videos.filter((video) => video.prompt.includes("slide-up"));
    assert.equal(before.length > 0, true);
    assert.equal(before.every((video) => video.lastFrame === undefined), true);

    chooseTransition(dir, "slide-up", false);
    beginSectionDesign(dir, "Northwind Bakery", "Warm and plain", DESIGN);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    pickSectionOption(dir, readSectionFlow(dir).options[0]?.id ?? "");
    videos.length = 0;
    clearFlowImagineCalls();
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);

    const seam = readSectionFlow(dir).seams[0];
    assert.ok(seam);
    const from = pickedImage(dir, seam.from);
    const to = pickedImage(dir, seam.to);
    const redrawn = videos.filter((video) => video.prompt.includes("slide-up"));
    assert.equal(redrawn.length > 0, true);
    assert.equal(
      redrawn.some((video) => sameImage(dir, video.image, from) && sameImage(dir, video.lastFrame, to)),
      true,
    );
    const clip = path.join(dir, transitionClipRel(seam.from, seam.to, "slide-up"));
    const meta = JSON.parse(readFileSync(`${clip}.json`, "utf8")) as { lastFrame?: string };
    assert.equal(sameImage(dir, meta.lastFrame, to), true);
  } finally {
    setFlowImagineProvider(dir, null);
    removeTempDir(dir);
  }
});

function projectDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-slice-transitions-"));
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "interview.json"),
    `${JSON.stringify({ version: 1, answers: ANSWERS.map((answer) => ({ ...answer, status: "ANSWERED" })), cursor: ANSWERS.length, pushedIds: [] }, null, 2)}\n`,
  );
  return dir;
}

function installVideoStub(dir: string, videos: VideoCall[]): void {
  setFlowImagineProvider(dir, {
    async generateImage(req) {
      return [{ b64: Buffer.from(`png:${req.prompt}`).toString("base64") }];
    },
    async startVideo(req) {
      videos.push({ prompt: req.prompt, image: req.image, lastFrame: req.lastFrame });
      return { id: "clip" };
    },
    async pollVideo() {
      return { status: "done", bytes: Buffer.from("clip-bytes") };
    },
  });
  clearFlowImagineCalls();
}

async function drawOpening(dir: string): Promise<void> {
  startSectionChoice(dir, ANSWERS, "Northwind Bakery");
  beginSectionDesign(dir, "Northwind Bakery", "Warm and plain", DESIGN);
  scheduleFlowImagine(dir);
  await awaitFlowImagine(dir);
}

async function designAndPickRest(dir: string): Promise<void> {
  let guard = 0;
  while (!readyForBuild(readSectionFlow(dir)) && guard < 20) {
    const state = beginSectionDesign(dir, "Northwind Bakery", "Warm and plain", DESIGN);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    if (state.options[0] !== undefined) pickSectionOption(dir, state.options[0].id);
    const next = readSectionFlow(dir);
    if (next.awaitingTransition) chooseTransition(dir, "slide-up", false);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    guard += 1;
  }
  assert.equal(readyForBuild(readSectionFlow(dir)), true);
}

function pickedImage(dir: string, sectionId: string): string {
  const pick = readSectionFlow(dir).picks.find((row) => row.sectionId === sectionId);
  assert.ok(pick);
  for (const ext of ["png", "jpg", "webp"]) {
    const rel = `.hitchhiker/section-design/${pick.optionId}.${ext}`;
    if (existsSync(path.join(dir, rel))) return rel;
  }
  throw new Error(`No picture for ${sectionId}.`);
}

function sameImage(dir: string, given: string | undefined, expectedRel: string): boolean {
  if (given === undefined || given === "") return false;
  const expected = path.resolve(dir, expectedRel);
  const actual = path.isAbsolute(given) ? path.resolve(given) : path.resolve(dir, given);
  return actual === expected;
}
