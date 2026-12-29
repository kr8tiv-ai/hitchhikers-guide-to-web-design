/**
 * Spec 038. Sample open, approval errors, and the launch card.
 * Offline desk only. No publish and no paid calls.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createSiteProject } from "@hitchhiker/engine";
import { sampleProjectFile } from "../src/sample.ts";
import {
  guidedSampleDir,
  seedGuidedSampleWorkspace,
  writeGuidedSampleSite,
} from "../src/guided-sample.ts";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

process.env.HH_CASSETTE = "replay";
delete process.env.HH_LIVE;

const MARK = "REAL-PROJECT-ONLY";

function raw(
  port: number,
  method: string,
  pathname: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<{ status: number; body: string; location: string; type: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: "127.0.0.1", port, path: pathname, method, headers: { host: `127.0.0.1:${port}`, ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            location: String(res.headers.location ?? ""),
            type: String(res.headers["content-type"] ?? ""),
          });
        });
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function tokenFrom(html: string): string {
  const matched = /<meta name="hh-csrf" content="([0-9a-f]{64})"/.exec(html);
  assert.ok(matched?.[1]);
  return matched[1];
}

function darkDraft(): Record<string, string> {
  const line = "A quiet towel shop.";
  return {
    goal: line,
    visitor: line,
    action: line,
    offer: line,
    vibe: "dark ink, dark greens, and dark mode",
    references: "dark greens and a quiet magazine",
    exists: line,
    protected: line,
    motion: "none",
    limits: line,
    hosting: "Hostinger.",
    pages: "Home.",
    features: line,
    coverage: line,
  };
}

function writePending(dir: string, draft: Record<string, string>, fallback: boolean, error = ""): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "brief-pending.json"),
    `${JSON.stringify({ status: "pending", draft, buildStarted: false, error, note: "", fallback })}\n`,
    "utf8",
  );
  writeFileSync(path.join(dir, ".hitchhiker", "SITE-BRIEF.md"), `# Site Brief\n\n## Vibe\n\n${draft.vibe}\n\n## Motion\n\n${draft.motion}\n`, "utf8");
}

test("Open the sample loads Mostly Towels while another project stays open", async () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-038-sample-"));
  const home = path.join(sandbox, "home");
  const priorHome = process.env.HH_PROJECT_HOME;
  const priorE2e = process.env.HH_E2E_PROJECT;
  process.env.HH_PROJECT_HOME = home;
  process.env.HH_E2E_PROJECT = sandbox;
  let handle: ServerHandle | undefined;
  try {
    const real = path.join(sandbox, "sites", "real-shop");
    await createSiteProject({ name: "Real Shop", dir: real, homeDir: home });
    writeFileSync(path.join(real, ".hitchhiker", "SITE-BRIEF.md"), `# Brief\n\n${MARK}\n`, "utf8");
    handle = await startServer({ projectDir: real, open: false });
    const page = await raw(handle.port, "GET", "/");
    const opened = await raw(
      handle.port,
      "POST",
      "/api/project/open",
      { "content-type": "application/x-www-form-urlencoded" },
      `csrf=${tokenFrom(page.body)}&path=${encodeURIComponent(sampleProjectFile())}&prefer=file`,
    );
    assert.equal(opened.status, 303, opened.body);
    assert.equal(opened.body.includes("The saved folder is not on this machine"), false);
    assert.equal(readFileSync(path.join(real, ".hitchhiker", "SITE-BRIEF.md"), "utf8").includes(MARK), true);
    const desk = await raw(handle.port, "GET", opened.location || "/");
    assert.match(desk.body, /For a client who sells towels\./);
    assert.equal(desk.body.includes(MARK), false);
  } finally {
    if (handle !== undefined) await handle.close();
    if (priorHome === undefined) delete process.env.HH_PROJECT_HOME;
    else process.env.HH_PROJECT_HOME = priorHome;
    if (priorE2e === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = priorE2e;
    removeTempDir(sandbox);
  }
});

test("Open project folder restores a built guided sample without resetting it", async () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-038-reopen-"));
  const home = path.join(sandbox, "home");
  const priorHome = process.env.HH_PROJECT_HOME;
  const priorE2e = process.env.HH_E2E_PROJECT;
  process.env.HH_PROJECT_HOME = home;
  process.env.HH_E2E_PROJECT = sandbox;
  let handle: ServerHandle | undefined;
  try {
    const real = path.join(sandbox, "sites", "real-shop");
    await createSiteProject({ name: "Real Shop", dir: real, homeDir: home });
    const sample = seedGuidedSampleWorkspace(path.join(sandbox, "saved-sample"));
    writeGuidedSampleSite(sample);
    const before = readFileSync(path.join(sample, "dist", "index.html"), "utf8");
    handle = await startServer({ projectDir: real, open: false });
    const page = await raw(handle.port, "GET", "/");
    const opened = await raw(
      handle.port,
      "POST",
      "/api/project/open",
      { "content-type": "application/x-www-form-urlencoded" },
      `csrf=${tokenFrom(page.body)}&path=${encodeURIComponent(sample)}`,
    );
    assert.equal(opened.status, 303, opened.body);
    assert.equal(opened.location, "/approve");
    const approve = await raw(handle.port, "GET", "/approve");
    assert.equal(approve.status, 200);
    assert.match(approve.body, /Guided Sample Mode/);
    assert.equal(approve.body.includes("data-question-id=\"DP-0.1\""), false);
    const preview = await raw(handle.port, "GET", "/guided-sample/preview/");
    assert.equal(preview.status, 200);
    assert.match(preview.body, /Mostly Towels/);
    assert.equal(readFileSync(path.join(sample, "dist", "index.html"), "utf8"), before);
    assert.equal(existsSync(path.join(sample, ".hitchhiker", "guided-sample.json")), true);
  } finally {
    if (handle !== undefined) await handle.close();
    if (priorHome === undefined) delete process.env.HH_PROJECT_HOME;
    else process.env.HH_PROJECT_HOME = priorHome;
    if (priorE2e === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = priorE2e;
    removeTempDir(sandbox);
  }
});

test("a refused approval form stays on the approval page", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-038-approve-"));
  let handle: ServerHandle | undefined;
  try {
    writePending(dir, darkDraft(), true, "These fields stay filled from the interview.");
    handle = await startServer({ projectDir: dir, open: false });
    const page = await raw(handle.port, "GET", "/approve");
    assert.equal(page.status, 200);
    assert.equal(page.body.includes("data-launch-card"), false);
    const token = tokenFrom(page.body);
    const missing = await raw(
      handle.port,
      "POST",
      "/approve",
      { "content-type": "application/x-www-form-urlencoded" },
      `csrf=${token}&action=approve`,
    );
    assert.equal(missing.status, 409, missing.body);
    assert.match(missing.type, /text\/html/);
    assert.equal(missing.body.trim().startsWith("{"), false);
    assert.match(missing.body, /Confirm the interview fallback before approving/);
    const refused = await raw(
      handle.port,
      "POST",
      "/approve",
      { "content-type": "application/x-www-form-urlencoded" },
      `csrf=${token}&action=change&correction=`,
    );
    assert.equal(refused.status, 400, refused.body);
    assert.match(refused.type, /text\/html/);
    assert.match(refused.body, /Write the change/);
    const approved = await raw(
      handle.port,
      "POST",
      "/approve",
      { "content-type": "application/x-www-form-urlencoded" },
      `csrf=${token}&action=approve&confirmFallback=yes`,
    );
    assert.equal(approved.status, 303, approved.body);
    assert.equal(approved.body.includes("WebGL"), false);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("the launch card appears only after a site exists", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-038-launch-"));
  let handle: ServerHandle | undefined;
  try {
    writePending(dir, darkDraft(), false);
    handle = await startServer({ projectDir: dir, open: false });
    const before = await raw(handle.port, "GET", "/approve");
    assert.equal(before.body.includes("Yes, record the launch"), false);
    assert.equal(before.body.includes("data-launch-card"), false);
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    writeFileSync(path.join(dir, "dist", "index.html"), "<!doctype html><title>Site</title>\n", "utf8");
    const after = await raw(handle.port, "GET", "/approve");
    assert.match(after.body, /data-launch-card/);
    assert.match(after.body, /Open preview/);
    assert.match(after.body, /Publish site/);
    assert.equal(after.body.includes("Yes, record the launch"), false);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("the built guided sample uses finished towel stills and a moving clip", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-038-built-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  try {
    const dir = seedGuidedSampleWorkspace();
    writeGuidedSampleSite(dir);
    const html = readFileSync(path.join(dir, "dist", "index.html"), "utf8");
    const css = readFileSync(path.join(dir, "dist", "site.css"), "utf8");
    assert.match(html, /Hero towel still/);
    assert.match(html, /Shop towel still/);
    assert.match(html, /Visit towel still/);
    assert.equal(css.includes("min-height: 100vh"), false);
    assert.equal(css.includes("min-height:100vh"), false);
    assert.equal(existsSync(path.join(dir, "dist", "assets", "hero.png")), true);
    const clip = readFileSync(path.join(dir, ".hitchhiker", "guided-assets", "seam.mp4"));
    assert.ok(clip.length > 20_000, `seam clip is ${clip.length} bytes`);
    assert.equal(guidedSampleDir().startsWith(sandbox), true);
  } finally {
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    removeTempDir(sandbox);
  }
});
