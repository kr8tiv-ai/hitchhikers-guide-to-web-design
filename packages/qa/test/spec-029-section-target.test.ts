/**
 * Spec 029. Section screenshots, live text, and motion stay on one visible target.
 * A missing or duplicate id is a fault. The page body is not a fallback.
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  chromiumReady,
  inspectLiveText,
  recordSectionMotion,
  shootBuiltView,
} from "../src/comp-compare.ts";
import { removeTempDir } from "./remove-temp.ts";

const MISSING = "Chromium is not installed. The compare cannot shoot the page.";

async function serve(html: string, status = 200): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((_req, res) => {
    res.writeHead(status, { "content-type": "text/html" });
    res.end(html);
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

test("a missing section is not captured from document.body", { skip: chromiumReady() ? false : MISSING, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-029-missing-"));
  const preview = await serve(
    `<!doctype html><html><body style="margin:0;background:#123"><h1>Whole page hero</h1><p>No section id here.</p></body></html>`,
  );
  try {
    await assert.rejects(
      () =>
        shootBuiltView({
          url: preview.url,
          viewport: { width: 800, height: 600 },
          fullPage: false,
          out: path.join(dir, "hero.png"),
          timeoutMs: 20_000,
          sectionId: "hero",
        }),
      /missing|hero|section/i,
    );
    const live = await inspectLiveText({ url: preview.url, timeoutMs: 20_000, sectionId: "hero" });
    assert.equal(live.hasLiveText, false);
    await assert.rejects(
      () =>
        recordSectionMotion({
          url: preview.url,
          seconds: 1,
          sectionId: "hero",
          longHeight: 600,
          outDir: path.join(dir, "record"),
          timeoutMs: 20_000,
        }),
      /missing|hero|section/i,
    );
  } finally {
    await preview.close();
    removeTempDir(dir);
  }
});

test("a duplicate section id is not captured from the first match", { skip: chromiumReady() ? false : MISSING, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-029-dup-"));
  const preview = await serve(
    `<!doctype html><html><body>
      <section id="hero"><h1>First hero</h1></section>
      <section id="hero"><h1>Second hero</h1></section>
    </body></html>`,
  );
  try {
    await assert.rejects(
      () =>
        shootBuiltView({
          url: preview.url,
          viewport: { width: 800, height: 600 },
          fullPage: false,
          out: path.join(dir, "hero.png"),
          timeoutMs: 20_000,
          sectionId: "hero",
        }),
      /duplicat|more than one|hero/i,
    );
  } finally {
    await preview.close();
    removeTempDir(dir);
  }
});

test("a non-200 page response fails before a whole-page screenshot pass", { skip: chromiumReady() ? false : MISSING, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-029-404-"));
  const preview = await serve(`<!doctype html><html><body><section id="hero"><h1>Missing route</h1></section></body></html>`, 404);
  try {
    await assert.rejects(
      () =>
        shootBuiltView({
          url: preview.url,
          viewport: { width: 800, height: 600 },
          fullPage: true,
          out: path.join(dir, "page.png"),
          timeoutMs: 20_000,
        }),
      /200|HTTP|status/i,
    );
  } finally {
    await preview.close();
    removeTempDir(dir);
  }
});

test("one visible section is cropped and whole-page capture stays intentional", { skip: chromiumReady() ? false : MISSING, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-029-crop-"));
  const preview = await serve(
    `<!doctype html><html><body style="margin:0">
      <section id="hero" style="height:120px;background:#245"><h1>Lake hero</h1></section>
      <section id="story" style="height:800px;background:#eee"><h1>Long story</h1></section>
    </body></html>`,
  );
  try {
    const crop = await shootBuiltView({
      url: preview.url,
      viewport: { width: 800, height: 600 },
      fullPage: false,
      out: path.join(dir, "hero.png"),
      timeoutMs: 20_000,
      sectionId: "hero",
    });
    assert.ok(crop.height < 400, `section crop should be shorter than the page, got ${crop.height}`);
    const page = await shootBuiltView({
      url: preview.url,
      viewport: { width: 800, height: 600 },
      fullPage: true,
      out: path.join(dir, "page.png"),
      timeoutMs: 20_000,
    });
    assert.ok(page.height > crop.height);
    const live = await inspectLiveText({ url: preview.url, timeoutMs: 20_000, sectionId: "hero" });
    assert.equal(live.hasLiveText, true);
    writeFileSync(path.join(dir, "ok.txt"), "ok");
  } finally {
    await preview.close();
    removeTempDir(dir);
  }
});
