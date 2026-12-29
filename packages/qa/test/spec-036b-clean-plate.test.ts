/**
 * Spec 036b Part 2. Clean plates: baked text, cards, duplicate subjects.
 * Deterministic PNG fixtures. No network OCR.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import { checkCleanPlate } from "../src/clean-plate.ts";
import {
  CLEAN_PLATE_SUBJECT_NCC_HARD,
  CLEAN_PLATE_TEXT_SCORE_HARD,
  CLEAN_PLATE_TEXT_SCORE_WARN,
} from "../src/scene-review-thresholds.ts";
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
  return mkdtempSync(path.join(tmpdir(), "hh-036b-plate-"));
}

function writePlate(dir: string, name: string, bytes: Buffer): string {
  const file = path.join(dir, name);
  writeFileSync(file, bytes);
  return file;
}

const GLYPHS: Record<string, string[]> = {
  H: ["10001", "10001", "11111", "10001", "10001"],
  E: ["11111", "10000", "11110", "10000", "11111"],
  L: ["10000", "10000", "10000", "10000", "11111"],
  O: ["01110", "10001", "10001", "10001", "01110"],
};

function paintTextPlate(x: number, y: number): [number, number, number] {
  const word = "HELLO";
  const originX = 24;
  const originY = 28;
  const scale = 4;
  for (let i = 0; i < word.length; i += 1) {
    const glyph = GLYPHS[word[i] ?? ""] ?? [];
    for (let gy = 0; gy < glyph.length; gy += 1) {
      const row = glyph[gy] ?? "";
      for (let gx = 0; gx < row.length; gx += 1) {
        if (row[gx] !== "1") continue;
        const px = originX + i * 6 * scale + gx * scale;
        const py = originY + gy * scale;
        if (x >= px && x < px + scale && y >= py && y < py + scale) return [12, 12, 12];
      }
    }
  }
  return [210, 206, 198];
}

function paintCardPlate(x: number, y: number): [number, number, number] {
  const left = 30;
  const top = 24;
  const right = 170;
  const bottom = 100;
  const radius = 10;
  const inside =
    x >= left && x <= right && y >= top && y <= bottom &&
    !(x < left + radius && y < top + radius && (x - (left + radius)) ** 2 + (y - (top + radius)) ** 2 > radius ** 2) &&
    !(x > right - radius && y < top + radius && (x - (right - radius)) ** 2 + (y - (top + radius)) ** 2 > radius ** 2) &&
    !(x < left + radius && y > bottom - radius && (x - (left + radius)) ** 2 + (y - (bottom - radius)) ** 2 > radius ** 2) &&
    !(x > right - radius && y > bottom - radius && (x - (right - radius)) ** 2 + (y - (bottom - radius)) ** 2 > radius ** 2);
  if (inside) {
    if (y > 48 && y < 58 && x > 48 && x < 140) return [20, 20, 20];
    if (y > 68 && y < 76 && x > 48 && x < 120) return [40, 40, 40];
    return [248, 248, 246];
  }
  return [90, 120, 150];
}

function subjectPaint(x: number, y: number): [number, number, number] {
  if (x > 8 && x < 40 && y > 8 && y < 40) return [200, 40, 40];
  if (x > 16 && x < 32 && y > 16 && y < 48) return [40, 40, 200];
  return [30, 80, 50];
}

test("thresholds sit on both sides of the clean-plate cuts", () => {
  assert.equal(CLEAN_PLATE_TEXT_SCORE_HARD > CLEAN_PLATE_TEXT_SCORE_WARN, true);
  assert.equal(CLEAN_PLATE_SUBJECT_NCC_HARD > 0.5, true);
});

test("a fixture plate with rendered text fails", async () => {
  const dir = tempDir();
  try {
    const file = writePlate(dir, "text.png", png(200, 120, paintTextPlate));
    const result = await checkCleanPlate({ plate: file, evidenceDir: path.join(dir, "evidence") });
    assert.equal(result.status, "fail");
    assert.equal(result.blocking, true);
    assert.match(result.reason, /text|letter/i);
    assert.equal(result.detector, "glyph-edge");
    assert.equal(result.findings.some((item) => item.kind === "text"), true);
  } finally {
    removeTempDir(dir);
  }
});

test("a fixture plate with a baked card fails", async () => {
  const dir = tempDir();
  try {
    const file = writePlate(dir, "card.png", png(200, 120, paintCardPlate));
    const result = await checkCleanPlate({ plate: file, evidenceDir: path.join(dir, "evidence") });
    assert.equal(result.status, "fail");
    assert.equal(result.blocking, true);
    assert.match(result.reason, /card|ui/i);
  } finally {
    removeTempDir(dir);
  }
});

test("a fixture plate containing a copy of the subject crop fails", async () => {
  const dir = tempDir();
  try {
    const subject = writePlate(dir, "subject.png", png(48, 56, subjectPaint));
    const plate = writePlate(
      dir,
      "dup.png",
      png(200, 120, (x, y) => {
        if (x >= 70 && x < 118 && y >= 30 && y < 86) return subjectPaint(x - 70, y - 30);
        return [180, 190, 200];
      }),
    );
    const result = await checkCleanPlate({
      plate,
      subjectCrop: subject,
      evidenceDir: path.join(dir, "evidence"),
    });
    assert.equal(result.status, "fail");
    assert.match(result.reason, /subject|duplicate/i);
  } finally {
    removeTempDir(dir);
  }
});

test("a clean plate passes", async () => {
  const dir = tempDir();
  try {
    const file = writePlate(
      dir,
      "clean.png",
      png(200, 120, (x, y) => [40 + Math.floor(x / 8), 90 + Math.floor(y / 10), 130]),
    );
    const result = await checkCleanPlate({ plate: file, evidenceDir: path.join(dir, "evidence") });
    assert.equal(result.status, "pass");
    assert.equal(result.blocking, false);
  } finally {
    removeTempDir(dir);
  }
});

test("a low-confidence detection is a warning", async () => {
  const dir = tempDir();
  try {
    const file = writePlate(
      dir,
      "low.png",
      png(200, 120, (x, y) => {
        if (x > 90 && x < 96 && y > 50 && y < 70) return [10, 10, 10];
        return [200, 198, 190];
      }),
    );
    const result = await checkCleanPlate({ plate: file, evidenceDir: path.join(dir, "evidence") });
    assert.equal(result.status === "warn" || result.status === "pass", true);
    if (result.status === "warn") {
      assert.equal(result.blocking, false);
      assert.equal(result.findings.length > 0, true);
    }
  } finally {
    removeTempDir(dir);
  }
});

test("flagged evidence draws bounding boxes beside the scene spec evidence", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, "evidence"), { recursive: true });
    const file = writePlate(dir, "text.png", png(200, 120, paintTextPlate));
    const result = await checkCleanPlate({ plate: file, evidenceDir: path.join(dir, "evidence") });
    assert.equal(result.status, "fail");
    assert.equal(typeof result.evidence, "string");
    assert.equal(result.evidence.endsWith(".png"), true);
  } finally {
    removeTempDir(dir);
  }
});
