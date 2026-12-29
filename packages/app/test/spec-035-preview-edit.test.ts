/**
 * Spec 035. Desk preview inspector stays off the exported site.
 * Offline desk server, disposable project, no paid API.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  ELEMENT_EDITS_REL,
  outputDigest,
  readBuildRevision,
  readElementEditHistory,
  writeBuildRevision,
  writeDesignLock,
  writeSectionLineup,
  type BuildSpawn,
} from "@hitchhiker/engine";
import { renderBlueprintDesk } from "../src/server/blueprint-desk.ts";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-29T01:00:00.000Z";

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

function pageHtml(button: string): string {
  return `<!doctype html><html><body><section id="hero" data-section="hero"><h1>Still water</h1><button type="button" id="visit-toggle">${button}</button><a href="/about">About</a></section></body></html>\n`;
}

function seedBuilt(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  mkdirSync(path.join(dir, "dist"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [{ id: "hero", title: "Hero", purpose: "Open" }]);
  writeFileSync(path.join(dir, "index.html"), pageHtml("Visit hours"), "utf8");
  writeFileSync(path.join(dir, "dist", "index.html"), pageHtml("Visit hours"), "utf8");
  writeFileSync(path.join(dir, "dist", "site.css"), "button{min-height:44px}\n", "utf8");
  writeBuildRevision(dir, {
    exported: "rev-1",
    queued: "rev-1",
    built: "rev-1",
    verified: "rev-1",
    outputDigest: outputDigest(dir),
    outputDir: "dist",
    generation: 1,
    taskHashes: {},
    builtTaskHashes: {},
  });
}

function walkFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const abs = path.join(dir, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else out.push(abs);
    }
  };
  walk(root);
  return out;
}

function csrfFrom(html: string): string {
  const matched = /<meta name="hh-csrf" content="([0-9a-f]{64})"/.exec(html);
  if (matched?.[1] === undefined) throw new Error("The desk page is missing a CSRF token.");
  return matched[1];
}

function stubRunner(dir: string): BuildSpawn {
  return (request) => {
    const at = request.args.indexOf("--prompt-file");
    const promptPath = at >= 0 ? request.args[at + 1] : "";
    const prompt = typeof promptPath === "string" && promptPath !== "" ? readFileSync(promptPath, "utf8") : "";
    const instruction = /Owner instruction:\s*(.+)/.exec(prompt)?.[1] ?? prompt;
    const next = /Shorter hours/.test(instruction) ? "Shorter hours" : /Book a Call/.test(instruction) ? "Book a Call" : "Visit hours";
    writeFileSync(path.join(dir, "index.html"), pageHtml(next), "utf8");
    writeFileSync(path.join(dir, "dist", "index.html"), pageHtml(next), "utf8");
    return {
      pid: 35037,
      done: Promise.resolve({ code: 0, stdout: "edited", stderr: "", errorCode: null }),
    };
  };
}

test("the desk preview injects the inspector and the exported build stays clean", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-035-inject-"));
  seedBuilt(dir);
  let handle: ServerHandle | undefined;
  try {
    const desk = renderBlueprintDesk(dir, "token");
    assert.match(desk, /Select element/);
    assert.match(desk, /data-preview-select/);
    assert.match(desk, /aria-pressed=/);
    assert.match(desk, /<iframe[^>]*data-live-preview/);
    handle = await startServer({ projectDir: dir, open: false, buildSpawn: stubRunner(dir) });
    const preview = await request(handle.port, "GET", "/site-preview/");
    assert.equal(preview.status, 200);
    const html = preview.body.toString("utf8");
    assert.match(html, /preview-inspector/);
    assert.match(html, /Visit hours/);
    const disk = readFileSync(path.join(dir, "dist", "index.html"), "utf8");
    assert.equal(disk.includes("preview-inspector"), false);
    assert.equal(disk.includes("data-hh-preview-inspector"), false);
    for (const file of walkFiles(path.join(dir, "dist"))) {
      const text = readFileSync(file, "utf8");
      assert.equal(text.includes("preview-inspector"), false, file);
      assert.equal(text.includes("data-hh-preview-inspector"), false, file);
    }
  } finally {
    await handle?.close();
    removeTempDir(dir);
  }
});

test("apply, accept, and revert run through the desk without a paid API", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-035-api-"));
  seedBuilt(dir);
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false, buildSpawn: stubRunner(dir) });
    const approve = await request(handle.port, "GET", "/approve");
    assert.equal(approve.status, 200);
    const token = csrfFrom(approve.body.toString("utf8"));
    const applyBody = JSON.stringify({
      route: "/",
      selector: "#visit-toggle",
      tagName: "button",
      textSnippet: "Visit hours",
      outerHtmlSnippet: `<button type="button" id="visit-toggle">Visit hours</button>`,
      sectionId: "hero",
      boundingBox: { x: 8, y: 8, width: 110, height: 44 },
      instruction: "Change button text to Book a Call",
    });
    const applied = await request(
      handle.port,
      "POST",
      "/api/preview/element-edit",
      {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(applyBody)),
        "x-hh-csrf": token,
      },
      applyBody,
    );
    assert.equal(applied.status, 200, applied.body.toString("utf8"));
    const appliedJson = JSON.parse(applied.body.toString("utf8")) as { id?: string; status?: string };
    assert.equal(appliedJson.status, "applied");
    assert.equal(typeof appliedJson.id, "string");
    const preview = await request(handle.port, "GET", "/site-preview/");
    assert.match(preview.body.toString("utf8"), /Book a Call/);

    const acceptBody = JSON.stringify({ id: appliedJson.id });
    const accepted = await request(
      handle.port,
      "POST",
      "/api/preview/element-edit/accept",
      {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(acceptBody)),
        "x-hh-csrf": token,
      },
      acceptBody,
    );
    assert.equal(accepted.status, 200, accepted.body.toString("utf8"));
    assert.equal(readBuildRevision(dir).outputDigest, outputDigest(dir));

    const secondBody = JSON.stringify({
      route: "/",
      selector: "#visit-toggle",
      tagName: "button",
      textSnippet: "Book a Call",
      outerHtmlSnippet: `<button type="button" id="visit-toggle">Book a Call</button>`,
      sectionId: "hero",
      boundingBox: { x: 8, y: 8, width: 110, height: 44 },
      instruction: "Change button text to Shorter hours",
    });
    const second = await request(
      handle.port,
      "POST",
      "/api/preview/element-edit",
      {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(secondBody)),
        "x-hh-csrf": token,
      },
      secondBody,
    );
    assert.equal(second.status, 200, second.body.toString("utf8"));
    const secondJson = JSON.parse(second.body.toString("utf8")) as { id?: string };
    const sourceBeforeRevert = readFileSync(path.join(dir, "index.html"));
    assert.match(sourceBeforeRevert.toString("utf8"), /Shorter hours/);
    const revertBody = JSON.stringify({ id: secondJson.id });
    const reverted = await request(
      handle.port,
      "POST",
      "/api/preview/element-edit/revert",
      {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(revertBody)),
        "x-hh-csrf": token,
      },
      revertBody,
    );
    assert.equal(reverted.status, 200, reverted.body.toString("utf8"));
    assert.match(readFileSync(path.join(dir, "index.html"), "utf8"), /Book a Call/);
    assert.match(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), /Book a Call/);
    const history = readElementEditHistory(dir);
    assert.equal(history.length, 2);
    assert.equal(history[0]?.status, "accepted");
    assert.equal(history[1]?.status, "reverted");
    assert.equal(existsHistory(dir), true);
  } finally {
    await handle?.close();
    removeTempDir(dir);
  }
});

function existsHistory(dir: string): boolean {
  try {
    readFileSync(path.join(dir, ELEMENT_EDITS_REL), "utf8");
    return true;
  } catch {
    return false;
  }
}
