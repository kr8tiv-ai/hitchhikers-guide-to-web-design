/**
 * GLB uploads must name a real lineup section before any bytes are written.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  approveScene,
  recordSceneCandidates,
  renderSiteBrief,
  sceneCandidateRel,
  writeDesignLock,
  writeSectionLineup,
  type SiteBrief,
} from "@hitchhiker/engine";
import { createDeskApp } from "../src/server/routes.ts";
import { removeTempDir } from "./remove-temp.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const WHEN = "2026-12-27T12:00:00.000Z";
const GLB = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../assets/test/fixtures/three-d/triangle.glb",
);

function briefDraft(): SiteBrief {
  const line = "The site helps a visitor book a visit.";
  return {
    goal: line,
    visitor: line,
    action: line,
    offer: line,
    vibe: line,
    references: line,
    exists: line,
    protected: line,
    motion: line,
    limits: line,
    hosting: line,
    pages: line,
    features: line,
    maintainer: line,
    cadence: line,
    languages: line,
    imagery: line,
    budget: line,
    session: line,
    logo: line,
    palette: line,
    coverage: line,
  };
}

function seed(projectDir: string): void {
  const hitch = path.join(projectDir, ".hitchhiker");
  mkdirSync(hitch, { recursive: true });
  writeFileSync(path.join(hitch, "sitemap.md"), "# Sitemap\n\n## Primary\n\n- Home at /\n  - Hero\n  - Path\n", "utf8");
  writeFileSync(path.join(hitch, "wireframe.md"), "# Wireframe\n\n## Home\n", "utf8");
  writeFileSync(path.join(hitch, "SITE-BRIEF.md"), renderSiteBrief(briefDraft()));
  writeFileSync(path.join(projectDir, "DESIGN.md"), "# Design\n\nA quiet page.\n", "utf8");
  writeFileSync(
    path.join(hitch, "design-stages.json"),
    `${JSON.stringify({
      sitemap: "Approved.",
      wireframe: "Approved.",
      styleGuide: "Approved.",
      direction: "Approved.",
    })}\n`,
  );
  writeFileSync(
    path.join(hitch, "brief-pending.json"),
    `${JSON.stringify({
      status: "approved",
      draft: briefDraft(),
      buildStarted: false,
      planApproved: true,
      error: "",
      note: "",
      fallback: false,
    })}\n`,
  );
  writeDesignLock(projectDir, "quiet", WHEN);
  writeSectionLineup(projectDir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  const rel = sceneCandidateRel("hero", 1);
  mkdirSync(path.join(projectDir, "reference", "scenes", "hero"), { recursive: true });
  writeFileSync(path.join(projectDir, rel), PNG);
  recordSceneCandidates(projectDir, "hero", [{ file: rel, sha256: "x", prompt: "hero" }]);
  approveScene(projectDir, "hero", rel, WHEN);
}

function multipart(filename: string, data: Buffer): { body: Buffer; type: string } {
  const boundary = "hhglb";
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: model/gltf-binary\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat([head, data, tail]), type: `multipart/form-data; boundary=${boundary}` };
}

test("a GLB upload rejects a traversal section before writing outside the upload folder", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-blueprint-glb-upload-"));
  seed(dir);
  const app = await createDeskApp({ projectDir: dir });
  const server = createServer((req, res) => {
    void app.handle(req, res);
  });
  try {
    const production = path.join(dir, "assets", "production");
    mkdirSync(production, { recursive: true });
    const sentinel = path.join(production, "hero.glb");
    writeFileSync(sentinel, "keep-me");
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const payload = multipart("hero.glb", readFileSync(GLB));
    const traversal = await fetch(
      `http://127.0.0.1:${address.port}/api/blueprint-upload?kind=glb&section=${encodeURIComponent("../../assets/production/hero")}&csrf=${encodeURIComponent(app.token)}`,
      { method: "POST", headers: { "content-type": payload.type }, body: payload.body },
    );
    assert.equal(traversal.status, 400);
    assert.match(await traversal.text(), /not in the lineup/);
    assert.equal(readFileSync(sentinel, "utf8"), "keep-me");
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "uploads", "hero.glb")), false);

    const missing = await fetch(
      `http://127.0.0.1:${address.port}/api/blueprint-upload?kind=glb&section=missing&csrf=${encodeURIComponent(app.token)}`,
      { method: "POST", headers: { "content-type": payload.type }, body: payload.body },
    );
    assert.equal(missing.status, 400);
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "uploads", "missing.glb")), false);

    const ok = await fetch(
      `http://127.0.0.1:${address.port}/api/blueprint-upload?kind=glb&section=hero&csrf=${encodeURIComponent(app.token)}`,
      { method: "POST", headers: { "content-type": payload.type }, body: payload.body, redirect: "manual" },
    );
    assert.equal(ok.status, 303);
    assert.equal(existsSync(path.join(dir, "assets", "production", "hero.glb")), true);
    assert.notEqual(readFileSync(path.join(dir, "assets", "production", "hero.glb"), "utf8"), "keep-me");
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    app.close();
    removeTempDir(dir);
  }
});
