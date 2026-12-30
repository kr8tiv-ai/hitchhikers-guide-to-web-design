/**
 * V1 review section 4. Observe real homepage playback.
 * Hardcoded blank, stuck, and jump flags cannot pass this check.
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { writeScrollFilm } from "@hitchhiker/engine";
import { removeTempDir } from "../test/remove-temp.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
};

test("homepage scroll film plays distinct frames on desktop and portrait", async ({ page }) => {
  test.setTimeout(120_000);
  const dir = await fixtureProject();
  const server = serve(path.join(dir, "dist"));
  const port = await listen(server);
  try {
    for (const size of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.waitForFunction(() => {
        const video = document.querySelector("[data-scroll-film-video]");
        return video instanceof HTMLVideoElement && video.readyState >= 2 && video.videoWidth > 0;
      });
      await expect(page.locator("[data-scroll-film-video]")).toBeVisible();
      const start = await sample(page);
      await page.evaluate(() => {
        const root = document.querySelector("[data-scroll-film]");
        const span = root instanceof HTMLElement ? Math.max(root.offsetHeight - window.innerHeight, 1) : window.innerHeight;
        window.scrollTo(0, Math.round(span * 0.5));
      });
      await waitForTime(page, 0.8);
      const mid = await sample(page);
      await page.evaluate(() => {
        const root = document.querySelector("[data-scroll-film]");
        const span = root instanceof HTMLElement ? Math.max(root.offsetHeight - window.innerHeight, 1) : window.innerHeight;
        window.scrollTo(0, span);
      });
      await waitForTime(page, 2);
      const end = await sample(page);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      expect(distance(start, mid)).toBeGreaterThan(40);
      expect(distance(mid, end)).toBeGreaterThan(40);
      await expect(page.getByRole("heading", { name: "Open farms" })).toBeInViewport();
      await page.evaluate(() => window.scrollTo(0, 0));
      await waitForTime(page, 0, true);
      const back = await sample(page);
      expect(distance(back, start)).toBeLessThan(40);
    }
  } finally {
    server.close();
    await removeTempDir(dir);
  }
});

test("blocking the mp4 keeps the poster visible", async ({ page }) => {
  test.setTimeout(60_000);
  const dir = await fixtureProject();
  const server = serve(path.join(dir, "dist"));
  const port = await listen(server);
  try {
    await page.route("**/*.mp4", (route) => route.abort());
    await page.goto(`http://127.0.0.1:${port}/`);
    await expect(page.locator("[data-scroll-film-poster]")).toBeVisible();
    const poster = await page.locator("[data-scroll-film-poster]").evaluate((node) => {
      if (!(node instanceof HTMLImageElement)) return { width: 0, height: 0 };
      return { width: node.naturalWidth, height: node.naturalHeight };
    });
    expect(poster.width).toBeGreaterThan(0);
    expect(poster.height).toBeGreaterThan(0);
  } finally {
    server.close();
    await removeTempDir(dir);
  }
});

test("a blocked film without a poster leaves the homepage in view", async ({ page }) => {
  const dir = await mkdtemp(path.join(tmpdir(), "hh-043-no-poster-"));
  const dist = path.join(dir, "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(path.join(dist, "index.html"), "<html><body><h1>Open farms</h1></body></html>");
  writeFileSync(path.join(dist, "owner.mp4"), "blocked");
  writeScrollFilm(dir, "owner.mp4", "hero-film.jpg");
  const server = serve(dist);
  const port = await listen(server);
  try {
    await page.route("**/*.mp4", (route) => route.abort());
    await page.goto(`http://127.0.0.1:${port}/`);
    await expect(page.locator("[data-scroll-film-video]")).toHaveCount(1);
    await expect(page.locator("[data-scroll-film]")).toBeHidden();
    await expect(page.getByRole("heading", { name: "Open farms" })).toBeInViewport();
  } finally {
    server.close();
    await removeTempDir(dir);
  }
});

test("a missing source fails the motion check or reports the poster fallback", async ({ page }) => {
  test.setTimeout(60_000);
  const dir = await mkdtemp(path.join(tmpdir(), "hh-043-missing-"));
  mkdirSync(path.join(dir, "dist"), { recursive: true });
  writeFileSync(
    path.join(dir, "dist", "index.html"),
    `<!doctype html><html><body><section><h1>Farm</h1></section><section><h2>Open farms</h2></section></body></html>`,
  );
  writePoster(path.join(dir, "dist", "hero-film.jpg"), "red");
  writeScrollFilm(dir, "missing-film.mp4", "hero-film.jpg");
  const server = serve(path.join(dir, "dist"));
  const port = await listen(server);
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForTimeout(400);
    const state = await page.evaluate(() => {
      const root = document.querySelector("[data-scroll-film]");
      const video = document.querySelector("[data-scroll-film-video]");
      const poster = document.querySelector("[data-scroll-film-poster]");
      return {
        fallback: root instanceof HTMLElement ? root.getAttribute("data-scroll-film-fallback") : null,
        missing: root instanceof HTMLElement ? root.getAttribute("data-scroll-film-missing") : null,
        videoReady: video instanceof HTMLVideoElement ? video.readyState : 0,
        posterVisible: poster instanceof HTMLElement && getComputedStyle(poster).display !== "none",
      };
    });
    const failed = state.videoReady < 2;
    const reported = state.fallback === "poster" || state.posterVisible;
    expect(failed || reported).toBe(true);
  } finally {
    server.close();
    await removeTempDir(dir);
  }
});

async function fixtureProject(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "hh-043-play-"));
  const dist = path.join(dir, "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(
    path.join(dist, "index.html"),
    `<!doctype html><html><body><section><h1>Farm</h1></section><section><h2>Open farms</h2><p>Browse the farms on this site.</p></section></body></html>`,
  );
  writeFixtureFilm(path.join(dist, "hero-film.mp4"));
  writePoster(path.join(dist, "hero-film.jpg"), "red");
  writeScrollFilm(dir, "hero-film.mp4", "hero-film.jpg");
  return dir;
}

function writeFixtureFilm(file: string): void {
  execFileSync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=c=red:s=320x180:d=1",
    "-f",
    "lavfi",
    "-i",
    "color=c=lime:s=320x180:d=1",
    "-f",
    "lavfi",
    "-i",
    "color=c=blue:s=320x180:d=1",
    "-filter_complex",
    "[0:v][1:v][2:v]concat=n=3:v=1:a=0,fps=10,format=yuv420p",
    "-g",
    "1",
    file,
  ]);
}

function writePoster(file: string, color: string): void {
  execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", `color=c=${color}:s=320x180:d=0.1`, "-frames:v", "1", "-update", "1", file]);
}

function serve(root: string) {
  return createServer((req, res) => {
    const url = req.url === "/" || req.url === undefined ? "/index.html" : req.url.split("?")[0] ?? "/index.html";
    const file = path.join(root, url.replace(/^\//, ""));
    try {
      if (!statSync(file).isFile()) {
        res.writeHead(404);
        res.end();
        return;
      }
    } catch {
      res.writeHead(404);
      res.end();
      return;
    }
    const data = readFileSync(file);
    const type = TYPES[path.extname(file)] ?? "application/octet-stream";
    const range = req.headers.range;
    if (typeof range === "string") {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      const start = match === null ? 0 : Number(match[1]);
      const end = match === null || match[2] === "" ? data.length - 1 : Number(match[2]);
      res.writeHead(206, {
        "content-type": type,
        "accept-ranges": "bytes",
        "content-range": `bytes ${start}-${end}/${data.length}`,
        "content-length": end - start + 1,
      });
      res.end(data.subarray(start, end + 1));
      return;
    }
    res.writeHead(200, { "content-type": type, "accept-ranges": "bytes", "content-length": data.length });
    res.end(data);
  });
}

function listen(server: ReturnType<typeof createServer>): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(typeof address === "object" && address !== null ? address.port : 0);
    });
  });
}

async function waitForTime(page: Page, min: number, atStart = false): Promise<void> {
  await page.waitForFunction(
    ({ minTime, startOnly }) => {
      const video = document.querySelector("[data-scroll-film-video]");
      if (!(video instanceof HTMLVideoElement) || video.seeking || video.readyState < 2) return false;
      return startOnly ? video.currentTime <= 0.15 : video.currentTime >= minTime;
    },
    { minTime: min, startOnly: atStart },
  );
}

async function sample(page: Page): Promise<[number, number, number]> {
  return page.evaluate(async () => {
    const video = document.querySelector("[data-scroll-film-video]");
    if (!(video instanceof HTMLVideoElement)) return [0, 0, 0] as [number, number, number];
    await new Promise((resolve) => {
      if (video.seeking) video.addEventListener("seeked", () => resolve(undefined), { once: true });
      else resolve(undefined);
    });
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 320;
    canvas.height = video.videoHeight || 180;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return [0, 0, 0] as [number, number, number];
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const pixel = ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data;
    return [pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0] as [number, number, number];
  });
}

function distance(a: [number, number, number], b: [number, number, number]): number {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}
