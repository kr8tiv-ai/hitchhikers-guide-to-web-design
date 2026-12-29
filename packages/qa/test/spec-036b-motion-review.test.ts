/**
 * Spec 036b Part 3. Motion review in both directions.
 * Fixture pages and synthetic frames. Missing ffmpeg is a reasoned skip.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import {
  DEAD_SCROLL_HARD_VIEWPORTS,
  REVERSIBILITY_PIXEL_TOLERANCE,
} from "../src/scene-review-thresholds.ts";
import {
  judgeDeadScroll,
  judgeFades,
  judgeReversibility,
  reviewRouteMotion,
  transitionSamplePoints,
} from "../src/motion-review.ts";
import { chromiumReady, ffmpegOnPath } from "../src/comp-compare.ts";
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
  return mkdtempSync(path.join(tmpdir(), "hh-036b-motion-"));
}

function solid(r: number, g: number, b: number): Buffer {
  return png(64, 36, () => [r, g, b]);
}

test("transition sampling covers before, start, midpoint, end, and after", () => {
  const points = transitionSamplePoints(0.4, 0.6);
  assert.equal(points.includes(0.38) || points.some((value) => Math.abs(value - 0.38) < 1e-9), true);
  assert.equal(points.some((value) => Math.abs(value - 0.4) < 1e-9), true);
  assert.equal(points.some((value) => Math.abs(value - 0.5) < 1e-9), true);
  assert.equal(points.some((value) => Math.abs(value - 0.6) < 1e-9), true);
  assert.equal(points.some((value) => Math.abs(value - 0.62) < 1e-9), true);
  assert.equal(points.every((value) => value >= 0 && value <= 1), true);
});

test("equal progress with different poses fails reversibility", () => {
  const dir = tempDir();
  try {
    const forward = path.join(dir, "fwd.png");
    const reverse = path.join(dir, "rev.png");
    writeFileSync(forward, solid(20, 20, 20));
    writeFileSync(reverse, solid(220, 220, 220));
    const result = judgeReversibility([
      { progress: 0.5, forward, reverse },
    ]);
    assert.equal(result.status, "fail");
    assert.equal(result.blocking, true);
    assert.equal(result.delta > REVERSIBILITY_PIXEL_TOLERANCE, true);
  } finally {
    removeTempDir(dir);
  }
});

test("matching settled poses pass reversibility", () => {
  const dir = tempDir();
  try {
    const forward = path.join(dir, "fwd.png");
    const reverse = path.join(dir, "rev.png");
    const bytes = solid(40, 80, 120);
    writeFileSync(forward, bytes);
    writeFileSync(reverse, bytes);
    const result = judgeReversibility([{ progress: 0.5, forward, reverse }]);
    assert.equal(result.status, "pass");
  } finally {
    removeTempDir(dir);
  }
});

test("a main subject that fades while on screen fails", () => {
  const result = judgeFades({
    mainSubject: true,
    samples: [
      { progress: 0.2, opacity: 1, onScreen: true, occluded: false },
      { progress: 0.5, opacity: 0.2, onScreen: true, occluded: false },
      { progress: 0.8, opacity: 0, onScreen: true, occluded: false },
    ],
    transitionKind: "motivated fade",
    durationMs: 800,
  });
  assert.equal(result.status, "fail");
  assert.equal(result.blocking, true);
});

test("a motivated camera exit passes", () => {
  const result = judgeFades({
    mainSubject: true,
    samples: [
      { progress: 0.2, opacity: 1, onScreen: true, occluded: false },
      { progress: 0.5, opacity: 1, onScreen: true, occluded: false },
      { progress: 0.8, opacity: 1, onScreen: false, occluded: false },
    ],
    transitionKind: "camera move",
    durationMs: 800,
  });
  assert.equal(result.status, "pass");
});

test("a long pinned stretch with no visible change is flagged as dead scroll", () => {
  const dir = tempDir();
  try {
    const frames = [0, 1, 2, 3, 4, 5].map((index) => {
      const file = path.join(dir, `f${index}.png`);
      writeFileSync(file, solid(30, 30, 30));
      return { progress: index / 5, file, scrollY: index * 900 };
    });
    const result = judgeDeadScroll({
      frames,
      viewportHeight: 900,
      sceneMoves: true,
      allowedPinViewports: 1,
    });
    assert.equal(result.status === "fail" || result.status === "warn", true);
    assert.equal(result.deadViewports > DEAD_SCROLL_HARD_VIEWPORTS, true);
    assert.equal(result.blocking, true);
  } finally {
    removeTempDir(dir);
  }
});

test("missing ffmpeg gives a reasoned skip", async () => {
  const dir = tempDir();
  const previous = process.env.PATH;
  process.env.PATH = path.join(dir, "no-ffmpeg");
  mkdirSync(process.env.PATH, { recursive: true });
  try {
    const result = await reviewRouteMotion({
      url: "http://127.0.0.1:9/",
      route: "/",
      revision: "rev",
      outDir: path.join(dir, "out"),
      ffmpeg: async () => false,
    });
    assert.equal(result.status, "skipped");
    assert.match(result.reason, /ffmpeg/i);
    assert.equal(result.blocking, true);
  } finally {
    process.env.PATH = previous;
    removeTempDir(dir);
  }
});

test("a reverse-scroll fixture page that lands on a different pose fails", { skip: chromiumReady() ? false : "Playwright Chromium is not installed.", timeout: 90_000 }, async () => {
  const html = `<!doctype html><html><body style="margin:0">
    <div style="height:2400px;background:#123">
      <div id="pose" style="position:sticky;top:0;height:100vh;background:#123"></div>
    </div>
    <script>
      let seen = 0;
      addEventListener("scroll", () => {
        seen += 1;
        const pose = document.getElementById("pose");
        if (scrollY > 400 && seen > 2) pose.style.background = "#eee";
      });
    </script>
  </body></html>`;
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  const dir = tempDir();
  try {
    if (!(await ffmpegOnPath())) {
      const skipped = await reviewRouteMotion({
        url: `http://127.0.0.1:${port}/`,
        route: "/",
        revision: "rev",
        outDir: path.join(dir, "out"),
      });
      assert.equal(skipped.status, "skipped");
      return;
    }
    const result = await reviewRouteMotion({
      url: `http://127.0.0.1:${port}/`,
      route: "/",
      revision: "rev",
      outDir: path.join(dir, "out"),
      transitions: [{ start: 0.2, end: 0.5, kind: "camera move" }],
    });
    assert.equal(result.reversibility?.status, "fail");
  } finally {
    server.close();
    removeTempDir(dir);
  }
});
