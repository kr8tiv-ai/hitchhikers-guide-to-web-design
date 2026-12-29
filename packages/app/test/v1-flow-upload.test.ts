import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

function tokenFrom(html: string): string {
  const matched = /<meta name="hh-csrf" content="([0-9a-f]{64})"/.exec(html);
  assert.ok(matched?.[1]);
  return matched[1];
}

test("a multipart logo upload saves the file bytes and shows the logo before approval", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-logo-upload-"));
  let handle: ServerHandle | undefined;
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      JSON.stringify([{ id: "Q-01", value: "Finca Directa", status: "ANSWERED" }]),
    );
    writeFileSync(
      path.join(dir, ".hitchhiker", "design-flow.json"),
      JSON.stringify({ phase: "brand", approved: ["connect", "project", "taste"], stale: [], assumed: [], chatStep: "brand" }),
    );
    handle = await startServer({ projectDir: dir, open: false });
    const page = await fetch(`${handle.url}logo-ideas`);
    const html = await page.text();
    const csrf = tokenFrom(html);
    const svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"><text id=\"farm-mark\">Farm mark</text></svg>";
    const body = new FormData();
    body.set("csrf", csrf);
    body.set("action", "upload");
    body.set("logo", new Blob([svg], { type: "image/svg+xml" }), "owner-logo.svg");
    const posted = await fetch(`${handle.url}flow/logo`, { method: "POST", body, redirect: "manual" });
    assert.equal(posted.status, 303);
    const saved = readFileSync(path.join(dir, ".hitchhiker", "brand", "logo.svg"), "utf8");
    assert.match(saved, /farm-mark/);
    const again = await fetch(`${handle.url}logo-ideas`);
    const shown = await again.text();
    assert.match(shown, /Your logo is saved/);
    assert.match(shown, /farm-mark/);
    const flow = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "design-flow.json"), "utf8")) as { approved: string[] };
    assert.equal(flow.approved.includes("brand"), false);
  } finally {
    await handle?.close();
    removeTempDir(dir);
  }
});

test("a logo form with no file is refused as a missing file, not a CSRF failure", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-logo-empty-"));
  let handle: ServerHandle | undefined;
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      JSON.stringify([{ id: "Q-01", value: "Finca Directa", status: "ANSWERED" }]),
    );
    writeFileSync(
      path.join(dir, ".hitchhiker", "design-flow.json"),
      JSON.stringify({ phase: "brand", approved: ["connect", "project", "taste"], stale: [], assumed: [], chatStep: "brand" }),
    );
    handle = await startServer({ projectDir: dir, open: false });
    const page = await fetch(`${handle.url}logo-ideas`);
    const csrf = tokenFrom(await page.text());
    const body = new FormData();
    body.set("csrf", csrf);
    body.set("action", "upload");
    body.set("logo", new Blob([]), "");
    const posted = await fetch(`${handle.url}flow/logo`, { method: "POST", body, redirect: "manual" });
    assert.equal(posted.status, 400);
    assert.match(await posted.text(), /Choose a logo file/);
  } finally {
    await handle?.close();
    removeTempDir(dir);
  }
});
