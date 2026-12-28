/**
 * Spec 027. One-click live preview, /site-preview/, MIME types, and Origin checks.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addSceneCandidateBytes,
  approveScene,
  chooseHandoverFallback,
  recordSceneCandidates,
  sceneCandidateRel,
  writeDesignLock,
  writeSectionLineup,
} from "@hitchhiker/engine";
import { renderBlueprintDesk } from "../src/server/blueprint-desk.ts";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-28T12:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function request(
  port: number,
  method: string,
  pathname: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: pathname,
        method,
        headers: { host: `127.0.0.1:${port}`, ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
        });
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function seedLocked(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  for (const id of ["hero", "path"]) {
    const rel = sceneCandidateRel(id, 1);
    mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
    writeFileSync(path.join(dir, rel), PNG);
    recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
    approveScene(dir, id, rel, WHEN);
  }
  chooseHandoverFallback(dir, "hero", "path", WHEN);
}

function writeOutput(dir: string, folder: string, marker: string): void {
  const root = path.join(dir, folder);
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, "index.html"), `<!doctype html><html><body><h1>${marker}</h1><link rel="stylesheet" href="site.css"><script src="site.js"></script></body></html>\n`, "utf8");
  writeFileSync(path.join(root, "site.css"), "body{color:#111}\n", "utf8");
  writeFileSync(path.join(root, "site.js"), "console.log('ok')\n", "utf8");
  writeFileSync(path.join(root, "hero.png"), PNG);
  writeFileSync(path.join(root, "clip.mp4"), Buffer.from("mp4"));
  writeFileSync(path.join(root, "clip.webm"), Buffer.from("webm"));
}

test("the desk hides Open live preview until a built output exists", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-027-desk-"));
  try {
    seedLocked(dir);
    const before = renderBlueprintDesk(dir, "token");
    assert.equal(before.includes("Open live preview"), false);
    assert.match(before, /Build my website|Build/);
    writeOutput(dir, "dist", "Revision A");
    const after = renderBlueprintDesk(dir, "token");
    assert.match(after, /<a[^>]*href="\/site-preview\/"[^>]*>Open live preview<\/a>/);
    assert.equal(/<p[^>]*>Preview the build<\/p>/.test(after), false);
  } finally {
    removeTempDir(dir);
  }
});

test("GET /site-preview/ serves the built site, assets, and rejects path traversal", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-027-preview-"));
  seedLocked(dir);
  writeOutput(dir, "dist", "Revision A");
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false });
    const page = await request(handle.port, "GET", "/site-preview/");
    assert.equal(page.status, 200);
    assert.match(String(page.headers["content-type"]), /text\/html/);
    assert.match(page.body.toString("utf8"), /Revision A/);
    const css = await request(handle.port, "GET", "/site-preview/site.css");
    assert.equal(css.status, 200);
    assert.match(String(css.headers["content-type"]), /text\/css/);
    const js = await request(handle.port, "GET", "/site-preview/site.js");
    assert.equal(js.status, 200);
    assert.match(String(js.headers["content-type"]), /javascript/);
    const png = await request(handle.port, "GET", "/site-preview/hero.png");
    assert.equal(png.status, 200);
    assert.equal(png.headers["content-type"], "image/png");
    const mp4 = await request(handle.port, "GET", "/site-preview/clip.mp4");
    assert.equal(mp4.status, 200);
    assert.equal(mp4.headers["content-type"], "video/mp4");
    const webm = await request(handle.port, "GET", "/site-preview/clip.webm");
    assert.equal(webm.status, 200);
    assert.equal(webm.headers["content-type"], "video/webm");
    const escaped = await request(handle.port, "GET", "/site-preview/../DESIGN.md");
    assert.equal(escaped.status === 403 || escaped.status === 404, true);
    const encoded = await request(handle.port, "GET", "/site-preview/%2e%2e/DESIGN.md");
    assert.equal(encoded.status === 403 || encoded.status === 404, true);

    writeOutput(dir, "dist", "Revision B");
    const rebuilt = await request(handle.port, "GET", "/site-preview/");
    assert.equal(rebuilt.status, 200);
    assert.match(rebuilt.body.toString("utf8"), /Revision B/);
  } finally {
    await handle?.close();
    removeTempDir(dir);
  }
});

test("Next.js out/ is served on /site-preview/ even when a stale dist/ remains", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-027-out-"));
  seedLocked(dir);
  mkdirSync(path.join(dir, ".hitchhiker", "research"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "research", "STACK-DECISION.md"), "# STACK-DECISION\n\n## Pick\n\nnext\n", "utf8");
  writeOutput(dir, "dist", "stale dist");
  writeOutput(dir, "out", "fresh out");
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false });
    const page = await request(handle.port, "GET", "/site-preview/");
    assert.equal(page.status, 200);
    assert.match(page.body.toString("utf8"), /fresh out/);
    assert.equal(page.body.toString("utf8").includes("stale dist"), false);
    const css = await request(handle.port, "GET", "/site-preview/site.css");
    assert.equal(css.status, 200);
    assert.match(String(css.headers["content-type"]), /text\/css/);
  } finally {
    await handle?.close();
    removeTempDir(dir);
  }
});

test("an older revision is labelled beside Open live preview", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-027-older-"));
  try {
    seedLocked(dir);
    writeOutput(dir, "dist", "Revision A");
    const replacement = addSceneCandidateBytes(dir, "path", Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 9]), ".png");
    approveScene(dir, "path", replacement.file, WHEN);
    chooseHandoverFallback(dir, "hero", "path", WHEN);
    const html = renderBlueprintDesk(dir, "token");
    assert.match(html, /older revision/i);
    assert.match(html, /Open live preview/);
    assert.match(html, /Rebuild/);
  } finally {
    removeTempDir(dir);
  }
});

test("Open live preview keeps root-relative pages, assets, and inline styles", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-027-root-"));
  seedLocked(dir);
  const root = path.join(dir, "dist");
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, "index.html"),
    `<!doctype html><html><head><link rel="icon" href="/favicon.svg"><style>body{color:#123}</style></head><body><a href="/credits">Credits</a><img src="/hero-still.webp" alt=""></body></html>\n`,
    "utf8",
  );
  writeFileSync(path.join(root, "credits.html"), `<!doctype html><html><body><a href="/">Home</a><p>Credits page</p></body></html>\n`, "utf8");
  writeFileSync(path.join(root, "favicon.svg"), `<svg xmlns="http://www.w3.org/2000/svg"></svg>\n`, "utf8");
  writeFileSync(path.join(root, "hero-still.webp"), Buffer.from("webp"));
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false });
    const page = await request(handle.port, "GET", "/site-preview/");
    assert.equal(page.status, 200);
    const html = page.body.toString("utf8");
    assert.match(html, /href="\/site-preview\/credits"/);
    assert.match(html, /href="\/site-preview\/favicon\.svg"/);
    assert.match(html, /src="\/site-preview\/hero-still\.webp"/);
    assert.equal(html.includes('href="/credits"'), false);
    const policy = String(page.headers["content-security-policy"] ?? "");
    assert.match(policy, /style-src[^;]*'unsafe-inline'/);
    const credits = await request(handle.port, "GET", "/site-preview/credits");
    assert.equal(credits.status, 200);
    assert.match(credits.body.toString("utf8"), /Credits page/);
    const icon = await request(handle.port, "GET", "/site-preview/favicon.svg");
    assert.equal(icon.status, 200);
    const fromPreview = await request(handle.port, "GET", "/credits", {
      referer: `http://127.0.0.1:${handle.port}/site-preview/`,
    });
    assert.equal(fromPreview.status, 200);
    assert.match(fromPreview.body.toString("utf8"), /Credits page/);
  } finally {
    await handle?.close();
    removeTempDir(dir);
  }
});

test("live preview keeps the last successful site while a candidate is unverified", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-027-last-good-"));
  seedLocked(dir);
  writeOutput(dir, "dist", "Revision A");
  const lastGood = path.join(dir, ".hitchhiker", "last-good-output");
  mkdirSync(lastGood, { recursive: true });
  writeFileSync(path.join(lastGood, "index.html"), `<!doctype html><html><body><h1>Revision A</h1></body></html>\n`, "utf8");
  writeFileSync(
    path.join(dir, ".hitchhiker", "build-revision.json"),
    `${JSON.stringify({
      exported: "aaa",
      queued: "bbb",
      built: "aaa",
      verified: "",
      outputDigest: "old",
      outputDir: "dist",
      generation: 2,
      taskHashes: {},
      builtTaskHashes: {},
    })}\n`,
    "utf8",
  );
  writeOutput(dir, "dist", "Revision B candidate");
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false });
    const page = await request(handle.port, "GET", "/site-preview/");
    assert.equal(page.status, 200);
    assert.match(page.body.toString("utf8"), /Revision A/);
    assert.equal(page.body.toString("utf8").includes("Revision B candidate"), false);
  } finally {
    await handle?.close();
    removeTempDir(dir);
  }
});

test("POST with a mismatched Origin is rejected and same-origin or absent Origin still works", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-027-origin-"));
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n", "utf8");
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false });
    const home = await request(handle.port, "GET", "/");
    const token = /<meta name="hh-csrf" content="([0-9a-f]{64})"/.exec(home.body.toString("utf8"))?.[1];
    assert.ok(token);
    const blocked = await request(
      handle.port,
      "POST",
      "/approve",
      {
        "content-type": "application/x-www-form-urlencoded",
        origin: "http://evil.example",
      },
      `csrf=${token}&action=start-build`,
    );
    assert.equal(blocked.status, 403);
    const absent = await request(
      handle.port,
      "POST",
      "/approve",
      { "content-type": "application/x-www-form-urlencoded" },
      `csrf=${token}&action=change&correction=`,
    );
    assert.notEqual(absent.status, 403);
    const same = await request(
      handle.port,
      "POST",
      "/approve",
      {
        "content-type": "application/x-www-form-urlencoded",
        origin: `http://127.0.0.1:${handle.port}`,
      },
      `csrf=${token}&action=change&correction=`,
    );
    assert.notEqual(same.status, 403);
    const opaque = await request(
      handle.port,
      "POST",
      "/approve",
      {
        "content-type": "application/x-www-form-urlencoded",
        origin: "null",
      },
      `csrf=${token}&action=change&correction=`,
    );
    assert.notEqual(opaque.status, 403);
  } finally {
    await handle?.close();
    removeTempDir(dir);
  }
});
