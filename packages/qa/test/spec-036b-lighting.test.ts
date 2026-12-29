/**
 * Spec 036b Part 4. Lighting and continuity on synthetic frames.
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import {
  LIGHTING_SEPARATION_FLOOR,
  LIGHTING_SEPARATION_TARGET,
  LIGHTING_STEP_TOLERANCE,
} from "../src/scene-review-thresholds.ts";
import { closeSampleRuns, judgeKeyLight, judgeLightingSwitch, judgeSeparation, samplesByViewport } from "../src/lighting-review.ts";
import { removeTempDir } from "./remove-temp.ts";

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    const byte = buf[i] ?? 0;
    c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, sum]);
}

function png(width: number, height: number, paint: (x: number, y: number) => [number, number, number]): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = paint(x, y);
      const i = row + 1 + x * 3;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-036b-light-"));
}

test("separation thresholds keep floor below target", () => {
  assert.equal(LIGHTING_SEPARATION_FLOOR < LIGHTING_SEPARATION_TARGET, true);
  assert.equal(LIGHTING_STEP_TOLERANCE > 0, true);
});

test("a white subject on a white background fails separation", () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, "white.png");
    writeFileSync(file, png(80, 60, () => [250, 250, 250]));
    const result = judgeSeparation({
      frame: file,
      subject: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 },
      mainSubject: true,
    });
    assert.equal(result.status, "fail");
    assert.equal(result.blocking, true);
    assert.equal(result.measured < LIGHTING_SEPARATION_FLOOR, true);
    assert.equal(result.dimension, "lighting");
  } finally {
    removeTempDir(dir);
  }
});

test("a dark subject on a light field passes separation", () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, "contrast.png");
    writeFileSync(
      file,
      png(80, 60, (x, y) => (x > 24 && x < 56 && y > 16 && y < 44 ? [20, 20, 20] : [230, 230, 220])),
    );
    const result = judgeSeparation({
      frame: file,
      subject: { x: 0.3, y: 0.27, w: 0.4, h: 0.46 },
      mainSubject: true,
    });
    assert.equal(result.status, "pass");
  } finally {
    removeTempDir(dir);
  }
});

test("a hard brightness switch mid-transition fails", () => {
  const dir = tempDir();
  try {
    const a = path.join(dir, "a.png");
    const b = path.join(dir, "b.png");
    writeFileSync(a, png(40, 30, () => [30, 30, 30]));
    writeFileSync(b, png(40, 30, () => [230, 230, 230]));
    const result = judgeLightingSwitch({
      frames: [a, b],
      deliberateCut: false,
    });
    assert.equal(result.status, "fail");
    assert.equal(result.blocking, true);
  } finally {
    removeTempDir(dir);
  }
});

test("a blended transition passes lighting continuity", () => {
  const dir = tempDir();
  try {
    const frames = [40, 55, 70, 85].map((value, index) => {
      const file = path.join(dir, `b${index}.png`);
      writeFileSync(file, png(40, 30, () => [value, value, value]));
      return file;
    });
    const result = judgeLightingSwitch({ frames, deliberateCut: false });
    assert.equal(result.status, "pass");
  } finally {
    removeTempDir(dir);
  }
});

test("lighting continuity compares nearby samples and leaves a progress gap alone", () => {
  const runs = closeSampleRuns([
    "samples/1440x900/fwd-0.78.png",
    "samples/1440x900/fwd-0.80.png",
    "samples/1440x900/fwd-0.90.png",
    "samples/1440x900/fwd-1.00.png",
    "samples/1440x900/fwd-1.02.png",
  ]);
  assert.deepEqual(runs, [
    ["samples/1440x900/fwd-0.78.png", "samples/1440x900/fwd-0.80.png"],
    ["samples/1440x900/fwd-1.00.png", "samples/1440x900/fwd-1.02.png"],
  ]);
});

test("lighting samples stay grouped by viewport before continuity checks", () => {
  const grouped = samplesByViewport([
    ".hitchhiker/qa/review/rev/samples/1440x900/fwd-0.25.png",
    ".hitchhiker/qa/review/rev/samples/390x844/fwd-0.25.png",
    ".hitchhiker/qa/review/rev/samples/1440x900/fwd-0.27.png",
    ".hitchhiker/qa/review/rev/samples/390x844/fwd-0.27.png",
  ]);
  assert.deepEqual(grouped.get("1440x900"), [
    ".hitchhiker/qa/review/rev/samples/1440x900/fwd-0.25.png",
    ".hitchhiker/qa/review/rev/samples/1440x900/fwd-0.27.png",
  ]);
  assert.deepEqual(grouped.get("390x844"), [
    ".hitchhiker/qa/review/rev/samples/390x844/fwd-0.25.png",
    ".hitchhiker/qa/review/rev/samples/390x844/fwd-0.27.png",
  ]);
});

test("neighbouring scenes with disagreeing key light warn unless motivated", () => {
  const result = judgeKeyLight({
    previous: { azimuth: 40, elevation: 30 },
    current: { azimuth: 200, elevation: 10 },
    declared: { azimuth: 40, elevation: 30 },
    motivatedChange: false,
  });
  assert.equal(result.status, "warn");
  assert.equal(result.blocking, false);
});
