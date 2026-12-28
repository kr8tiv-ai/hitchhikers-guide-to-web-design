/**
 * 260f: coarse compare metrics on fixture pictures, plus a labelled composite.
 * Chromium is the one already cached. This test does not download a browser.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  beginCompareRun,
  chromiumReady,
  compareBrowserLaunches,
  compareToComp,
  endCompareRun,
  extractFrames,
  ffmpegOnPath,
  inspectLiveText,
  recordSectionMotion,
  resetCompareBrowserLaunches,
  shootBuiltView,
  writeMotionSheet,
} from "../src/comp-compare.ts";

const execFileAsync = promisify(execFile);

const WIDTH = 160;
const HEIGHT = 36;
const MISSING = "Chromium is not installed. The compare cannot shoot the page.";
const NO_FFMPEG = (await ffmpegOnPath()) ? false : "ffmpeg is not on PATH. The motion frames cannot be read.";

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

function png(paint: (x: number, y: number) => [number, number, number]): Buffer {
  const raw = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    const row = y * (WIDTH * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < WIDTH; x += 1) {
      const [r, g, b] = paint(x, y);
      const i = row + 1 + x * 3;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(WIDTH, 0);
  ihdr.writeUInt32BE(HEIGHT, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function split(
  left: [number, number, number],
  right: [number, number, number],
): (x: number, y: number) => [number, number, number] {
  return (x) => (x < WIDTH / 2 ? left : right);
}

function jpegSize(bytes: Buffer): { width: number; height: number } {
  let i = 2;
  while (i + 8 < bytes.length) {
    if (bytes[i] !== 0xff) break;
    while (bytes[i] === 0xff) i += 1;
    const marker = bytes[i] ?? 0;
    i += 1;
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (i + 1 >= bytes.length) break;
    const length = bytes.readUInt16BE(i);
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return { height: bytes.readUInt16BE(i + 3), width: bytes.readUInt16BE(i + 5) };
    }
    i += length;
  }
  throw new Error("The composite is not a JPEG.");
}

test("identical pictures score 1, a mirror fails layout, and a recolour fails the palette", { skip: chromiumReady() ? false : MISSING, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-260f-compare-"));
  try {
    const same = png(split([0, 0, 0], [255, 255, 255]));
    const flipped = png(split([255, 255, 255], [0, 0, 0]));
    const red = png(split([220, 30, 30], [250, 210, 210]));
    const blue = png(split([30, 40, 220], [190, 210, 250]));
    const comp = path.join(dir, "comp.png");
    const shot = path.join(dir, "shot.png");
    const mirror = path.join(dir, "mirror.png");
    const other = path.join(dir, "other.png");
    const out = path.join(dir, "desktop.jpg");
    writeFileSync(comp, same);
    writeFileSync(shot, same);
    writeFileSync(mirror, flipped);
    writeFileSync(other, blue);
    writeFileSync(path.join(dir, "red.png"), red);

    const identical = await compareToComp({ shot, comp, view: "desktop", out });
    assert.equal(identical.layout, 1);
    assert.equal(identical.palette, 0);
    assert.equal(identical.edge.length, 6);
    assert.equal(identical.edge.every((value) => value === 0), true);
    assert.equal(identical.width, 320);
    assert.equal(identical.height, 68);
    assert.equal(identical.shotWidth, WIDTH);
    assert.ok(identical.leftInk > 10);
    assert.ok(identical.rightInk > 10);
    const jpeg = readFileSync(out);
    const size = jpegSize(jpeg);
    assert.equal(size.width, identical.width);
    assert.equal(size.height, identical.height);

    const mirrored = await compareToComp({
      shot: mirror,
      comp,
      view: "desktop",
      out: path.join(dir, "mirror.jpg"),
    });
    assert.ok(mirrored.layout < 0.55);

    const recoloured = await compareToComp({
      shot: other,
      comp: path.join(dir, "red.png"),
      view: "desktop",
      out: path.join(dir, "colour.jpg"),
    });
    assert.ok(recoloured.layout >= 0.55);
    assert.ok(recoloured.palette > 18);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function servePage(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<!doctype html><title>page</title><body style=\"margin:0;background:#245\"></body>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("The preview did not start.");
  return {
    url: `http://127.0.0.1:${address.port}/`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

test("one comparison run of three views launches Chromium once", { skip: chromiumReady() ? false : MISSING, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-260f-run-"));
  const preview = await servePage();
  resetCompareBrowserLaunches();
  await beginCompareRun();
  try {
    const views = [
      { view: "desktop", width: 1440, height: 810, fullPage: false },
      { view: "desktop-long", width: 1440, height: 1200, fullPage: true },
      { view: "mobile", width: 390, height: 845, fullPage: false },
    ];
    for (const view of views) {
      const shot = path.join(dir, `${view.view}.png`);
      await shootBuiltView({
        url: preview.url,
        viewport: { width: view.width, height: view.height },
        fullPage: view.fullPage,
        out: shot,
        timeoutMs: 20_000,
      });
      await compareToComp({ shot, comp: shot, view: view.view, out: path.join(dir, `${view.view}.jpg`) });
    }
    assert.equal(compareBrowserLaunches(), 1);
  } finally {
    await endCompareRun();
    await preview.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one gate run reuses Chromium across desktop, mobile, and motion", { skip: chromiumReady() ? false : MISSING, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-018-browser-"));
  const preview = await servePage();
  resetCompareBrowserLaunches();
  await beginCompareRun();
  try {
    const desktop = path.join(dir, "desktop.png");
    const mobile = path.join(dir, "mobile.png");
    await shootBuiltView({
      url: preview.url,
      viewport: { width: 1440, height: 900 },
      fullPage: false,
      out: desktop,
      timeoutMs: 20_000,
    });
    await shootBuiltView({
      url: preview.url,
      viewport: { width: 390, height: 844 },
      fullPage: false,
      out: mobile,
      timeoutMs: 20_000,
    });
    await compareToComp({ shot: desktop, comp: desktop, view: "desktop", out: path.join(dir, "desktop.jpg") });
    await compareToComp({
      shot: mobile,
      comp: desktop,
      view: "mobile",
      out: path.join(dir, "mobile.jpg"),
      identityPalette: ["#224455"],
    });
    const live = await inspectLiveText({ url: preview.url, timeoutMs: 20_000 });
    assert.equal(live.hasLiveText, false);
    const recorded = await recordSectionMotion({
      url: preview.url,
      seconds: 1,
      longHeight: 900,
      outDir: path.join(dir, "record"),
      timeoutMs: 20_000,
    });
    assert.equal(existsSync(recorded.video), true);
    assert.equal(compareBrowserLaunches(), 1);
  } finally {
    await endCompareRun();
    await preview.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a defect near the end of a clip longer than 6 seconds appears on that clip's own sheet", { skip: chromiumReady() ? NO_FFMPEG : MISSING, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-260f-motion-"));
  try {
    const video = path.join(dir, "clip.mp4");
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=64x64:d=7",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=64x64:d=1",
        "-filter_complex",
        "[0:v][1:v]concat=n=2:v=1:a=0",
        "-pix_fmt",
        "yuv420p",
        video,
      ],
      { timeout: 30_000 },
    );
    const frames = await extractFrames(video, path.join(dir, "frames"), 12);
    const last = frames[frames.length - 1];
    assert.ok(last);
    const raw = await execFileAsync("ffmpeg", ["-v", "error", "-i", last, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], {
      timeout: 15_000,
      encoding: "buffer",
      maxBuffer: 1024 * 1024,
    });
    const pixels = raw.stdout;
    assert.equal((pixels[2] ?? 0) > (pixels[0] ?? 0), true);
    const sheet = path.join(dir, "qa", "compare", "003", "home", "hero", "motion.jpg");
    await writeMotionSheet(frames, sheet);
    assert.equal(existsSync(sheet), true);
    const painted = await execFileAsync("ffmpeg", ["-v", "error", "-i", sheet, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], {
      timeout: 15_000,
      encoding: "buffer",
      maxBuffer: 8 * 1024 * 1024,
    });
    let blue = 0;
    for (let i = 0; i + 2 < painted.stdout.length; i += 3) {
      const red = painted.stdout[i] ?? 0;
      const channel = painted.stdout[i + 2] ?? 0;
      if (channel > red + 40) blue += 1;
    }
    assert.equal(blue > 20, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a second run does not include frames left by the first run", { skip: NO_FFMPEG, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-260f-frames-"));
  try {
    const video = path.join(dir, "clip.mp4");
    await execFileAsync(
      "ffmpeg",
      ["-y", "-f", "lavfi", "-i", "color=c=green:s=32x32:d=2", "-pix_fmt", "yuv420p", video],
      { timeout: 20_000 },
    );
    const outDir = path.join(dir, "frames");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, "frame-99.png"), "stale");
    const first = await extractFrames(video, outDir, 4);
    assert.equal(first.some((file) => file.endsWith("frame-99.png")), false);
    writeFileSync(path.join(outDir, "frame-99.png"), "stale-again");
    const second = await extractFrames(video, outDir, 4);
    assert.equal(second.some((file) => file.endsWith("frame-99.png")), false);
    assert.equal(existsSync(path.join(outDir, "frame-99.png")), false);
    assert.equal(second.length > 0, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
