/**
 * First-time Grok Imagine video: all included sections are designed first,
 * then transition clips use both neighbouring pictures through reference_to_video.
 * "No transition" needs no video. Imagine stays stubbed.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  beginSectionDesign,
  chooseTransition,
  clearTransitionError,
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
import { renderSectionView } from "../src/flow/views.ts";
import { transitionClipsNeeded } from "../src/flow/transition-clips.ts";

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
  seconds?: number;
  referenceImages?: readonly string[];
  image?: string;
  lastFrame?: string;
}

test("transition clips use both neighbouring pictures after every section is picked", async () => {
  const dir = projectDir();
  const videos: VideoCall[] = [];
  try {
    installVideoStub(dir, videos);
    await designAndPickAll(dir);
    const waiting = readSectionFlow(dir);
    assert.equal(waiting.awaitingTransition, true);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    const drawn = videos.filter((video) => video.prompt.includes("Motion:"));
    assert.equal(drawn.length, 3, "only the three alternatives for the visible pair");
    assert.equal(
      drawn.every((video) => (video.referenceImages?.length ?? 0) === 2 && video.seconds === 6),
      true,
    );
    assert.equal(drawn.every((video) => video.lastFrame === undefined), true);
    const fromImage = pickedImage(dir, waiting.sections.filter((section) => section.included)[0]?.id ?? "opening");
    const toId = waiting.sections.filter((section) => section.included)[1]?.id ?? "";
    const toImage = pickedImage(dir, toId);
    assert.equal(
      drawn.some(
        (video) =>
          sameImage(dir, video.referenceImages?.[0], fromImage) && sameImage(dir, video.referenceImages?.[1], toImage),
      ),
      true,
    );

    chooseTransition(dir, "slide-up", true);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    const state = readSectionFlow(dir);
    assert.equal(state.seams.length > 0, true);
    assert.equal(videos.length, 3 + state.seams.length - 1, "only the chosen style for remaining pairs");
    assert.equal(state.seams.every((seam) => seam.transition === "slide-up"), true);
    for (const seam of state.seams) {
      const clip = path.join(dir, transitionClipRel(seam.from, seam.to, "slide-up"));
      assert.equal(existsSync(clip), true);
      const meta = JSON.parse(readFileSync(`${clip}.json`, "utf8")) as { references?: string[] };
      assert.equal(sameImage(dir, meta.references?.[0], pickedImage(dir, seam.from)), true);
      assert.equal(sameImage(dir, meta.references?.[1], pickedImage(dir, seam.to)), true);
    }
    assert.equal(flowImagineCalls().some((call) => call.kind === "transition" && call.prompt.includes("slide-up")), true);
    assert.equal(liveFlowImagineAllowed(), false);
    assert.equal(readyForBuild(state), true);
  } finally {
    setFlowImagineProvider(dir, null);
    removeTempDir(dir);
  }
});

test("JPEG designs keep their extension in the pair, video references and review", async () => {
  const dir = projectDir();
  const videos: VideoCall[] = [];
  try {
    installVideoStub(dir, videos, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    await designAndPickAll(dir);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    const waiting = readSectionFlow(dir);
    const pair = renderSectionView(waiting, "Bakery", "", "", "", false, dir);
    const file = waiting.picks[0]?.optionId + ".jpg";
    assert.ok(pair.includes("/section-design/" + file));
    assert.ok(videos.some(call => call.referenceImages?.[0]?.endsWith(file)));
    const ready = chooseTransition(dir, "slide-up", true);
    const review = renderSectionView(ready, "Bakery", "", "", "", false, dir);
    assert.ok(review.includes("/section-design/" + file));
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
    await designAndPickAll(dir);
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

test("transition cache expires when source bytes or prompt motion changes", async () => {
  const dir = projectDir();
  const videos: VideoCall[] = [];
  try {
    installVideoStub(dir, videos);
    await designAndPickAll(dir);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    assert.equal(transitionClipsNeeded(dir), false);

    const image = pickedImage(dir, readSectionFlow(dir).picks[0]?.sectionId ?? "");
    const original = readFileSync(path.join(dir, image));
    writeFileSync(path.join(dir, image), "edited source image bytes");
    assert.equal(transitionClipsNeeded(dir), true);
    writeFileSync(path.join(dir, image), original);
    assert.equal(transitionClipsNeeded(dir), false);

    const interviewFile = path.join(dir, ".hitchhiker", "interview.json");
    const interview = JSON.parse(readFileSync(interviewFile, "utf8")) as {
      answers: Array<{ id: string; value: string; status: string }>;
    };
    const motion = interview.answers.find((answer) => answer.id === "Q-21");
    assert.ok(motion);
    motion.value = "Gentle fade";
    writeFileSync(interviewFile, `${JSON.stringify(interview)}\n`);
    assert.equal(transitionClipsNeeded(dir), true);
    const updated = readSectionFlow(dir);
    const review = renderSectionView(updated, "Bakery", "", "", "", false, dir);
    assert.doesNotMatch(review, /hh-transition__clip/);
  } finally {
    setFlowImagineProvider(dir, null);
    removeTempDir(dir);
  }
});

test("no transition needs no video", async () => {
  const dir = projectDir();
  const videos: VideoCall[] = [];
  try {
    installVideoStub(dir, videos);
    await designAndPickAll(dir);
    videos.length = 0;
    chooseTransition(dir, "none", true);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    assert.equal(videos.length, 0);
    assert.equal(readSectionFlow(dir).seams.every((seam) => seam.transition === "none"), true);
  } finally {
    setFlowImagineProvider(dir, null);
    removeTempDir(dir);
  }
});

test("a failed transition clip saves the real error", async () => {
  const dir = projectDir();
  try {
    setFlowImagineProvider(dir, {
      async generateImage(req) {
        return [{ b64: Buffer.from(`png:${req.prompt}`).toString("base64") }];
      },
      async startVideo() {
        throw new Error("zero data retention is on");
      },
      async pollVideo() {
        return { status: "done", bytes: Buffer.from("clip-bytes") };
      },
    });
    await designAndPickAll(dir);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    const state = readSectionFlow(dir);
    assert.match(state.transitionError, /privacy mode/);
    assert.match(state.transitionError, /storage bucket/);
    assert.equal(flowImaginePending(dir), false);
    const retried: VideoCall[] = [];
    installVideoStub(dir, retried);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    assert.equal(retried.length, 0, "refreshing the page must not retry a failed generation");
    clearTransitionError(dir);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    assert.ok(retried.length > 0);
    assert.equal(readSectionFlow(dir).transitionError, "");
    assert.equal(flowImaginePending(dir), false);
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

function installVideoStub(dir: string, videos: VideoCall[], image?: Buffer): void {
  setFlowImagineProvider(dir, {
    async generateImage(req) {
      return [{ b64: (image ?? Buffer.from(`png:${req.prompt}`)).toString("base64") }];
    },
    async startVideo(req) {
      videos.push({
        prompt: req.prompt,
        seconds: req.seconds,
        referenceImages: req.referenceImages,
        image: req.image,
        lastFrame: req.lastFrame,
      });
      return { id: "clip" };
    },
    async pollVideo() {
      return { status: "done", bytes: Buffer.from("clip-bytes") };
    },
  });
  clearFlowImagineCalls();
}

async function designAndPickAll(dir: string): Promise<void> {
  startSectionChoice(dir, ANSWERS, "Northwind Bakery");
  let guard = 0;
  while (!readSectionFlow(dir).awaitingTransition && guard < 20) {
    beginSectionDesign(dir, "Northwind Bakery", "Warm and plain", DESIGN);
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    const option = readSectionFlow(dir).options[0];
    if (option !== undefined) pickSectionOption(dir, option.id);
    guard += 1;
  }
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
