/**
 * Spec 034. The Blueprint Desk imports a hand-made scene and a transition
 * clip, then approves and exports them with matching hashes and no provider call.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  readBlueprints,
  renderSiteBrief,
  writeDesignLock,
  writeSectionLineup,
  type SiteBrief,
} from "@hitchhiker/engine";
import { renderBlueprintDesk } from "../src/server/blueprint-desk.ts";
import { createDeskApp } from "../src/server/routes.ts";
import { removeTempDir } from "./remove-temp.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const MP4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 9, 8, 7, 6]);
const WHEN = "2026-12-27T12:00:00.000Z";

function hashFile(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function sessionFrom(html: string): string {
  const matched = /name="projectSession" value="([^"]+)"/.exec(html);
  return matched?.[1] ?? "";
}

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
}

function multipart(filename: string, mime: string, data: Buffer): { body: Buffer; type: string } {
  const boundary = "hh034";
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat([head, data, tail]), type: `multipart/form-data; boundary=${boundary}` };
}

test("the blueprint desk offers a hand-made scene upload and a transition clip upload", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-spec-034-desk-html-"));
  try {
    seed(dir);
    const html = renderBlueprintDesk(dir, "token");
    assert.match(html, /kind=scene&amp;section=hero/);
    assert.match(html, /kind=scene&amp;section=path/);
    assert.match(html, /Upload my own|Import a hand-made|Grok Imagine/);
    assert.match(html, /kind=transition/);
    assert.match(html, /accept="video\/mp4/);
    assert.match(html, /\$0/);
  } finally {
    removeTempDir(dir);
  }
});

test("imported scene and clip approve, export, and call no provider", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-spec-034-desk-"));
  seed(dir);
  const app = await createDeskApp({ projectDir: dir });
  const server = createServer((req, res) => {
    void app.handle(req, res);
  });
  const providerCalls: string[] = [];
  const originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("http://localhost:")) {
      providerCalls.push(url);
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  try {
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    const csrf = encodeURIComponent(app.token);
    const page = await fetch(`${origin}/approve`);
    const html = await page.text();
    const session = sessionFrom(html);
    assert.notEqual(session, "");

    for (const section of ["hero", "path"]) {
      const payload = multipart(`${section}.png`, "image/png", PNG);
      const uploaded = await fetch(`${origin}/api/blueprint-upload?kind=scene&section=${section}&csrf=${csrf}&projectSession=${encodeURIComponent(session)}`, {
        method: "POST",
        headers: { "content-type": payload.type },
        body: payload.body,
        redirect: "manual",
      });
      assert.equal(uploaded.status, 303, await uploaded.text());
      const candidate = readBlueprints(dir).sections.find((item) => item.id === section)?.candidates.at(-1);
      assert.ok(candidate, `missing imported scene for ${section}`);
      assert.equal(candidate.provenance, "imported");
      const approved = await fetch(`${origin}/approve`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          csrf: app.token,
          action: "scene-approve",
          section,
          candidate: candidate.file,
          projectSession: session,
        }).toString(),
        redirect: "manual",
      });
      assert.equal(approved.status, 303, await approved.text());
    }

    const clipPayload = multipart("handoff.mp4", "video/mp4", MP4);
    const clipUpload = await fetch(
      `${origin}/api/blueprint-upload?kind=transition&from=hero&to=path&csrf=${csrf}&projectSession=${encodeURIComponent(session)}`,
      {
        method: "POST",
        headers: { "content-type": clipPayload.type },
        body: clipPayload.body,
        redirect: "manual",
      },
    );
    assert.equal(clipUpload.status, 303, await clipUpload.text());
    const clip = readBlueprints(dir).seams[0]?.candidates.at(-1);
    assert.ok(clip, "missing imported clip");
    assert.equal(clip.provenance, "imported");
    const clipApproved = await fetch(`${origin}/approve`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        csrf: app.token,
        action: "transition-approve",
        from: "hero",
        to: "path",
        candidate: clip.file,
        projectSession: session,
      }).toString(),
      redirect: "manual",
    });
    assert.equal(clipApproved.status, 303, await clipApproved.text());

    const exported = await fetch(`${origin}/approve`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ csrf: app.token, action: "blueprint-export", projectSession: session }).toString(),
      redirect: "manual",
    });
    assert.equal(exported.status, 303, await exported.text());
    assert.equal(existsSync(path.join(dir, "spec", "SPEC.md")), true);
    const spec = readFileSync(path.join(dir, "spec", "SPEC.md"), "utf8");
    const doc = readBlueprints(dir);
    for (const section of doc.sections) {
      const approved = section.approved;
      assert.ok(approved);
      assert.equal(approved.sha256, hashFile(path.join(dir, approved.file)));
      assert.match(spec, new RegExp(`${section.id}: .* sha256:${approved.sha256}`));
    }
    const seam = doc.seams[0]?.approved;
    assert.ok(seam);
    assert.equal(seam.sha256, hashFile(path.join(dir, seam.file)));
    assert.match(spec, new RegExp(`hero to path: video .* sha256:${seam.sha256}`));
    assert.deepEqual(providerCalls, []);
    const media = path.join(dir, ".hitchhiker", "assets", "media.json");
    if (existsSync(media)) {
      const raw = JSON.parse(readFileSync(media, "utf8")) as { api?: unknown };
      assert.notEqual(raw.api, true);
    }
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    app.close();
    removeTempDir(dir);
  }
});
