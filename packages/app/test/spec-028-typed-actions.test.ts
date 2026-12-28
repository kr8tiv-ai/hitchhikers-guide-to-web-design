/**
 * Spec 028. Desk draws the typed action the button names.
 * Offline: stubbed Grok CLI, fake credentials, no paid API.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  approveScene,
  readBlueprints,
  recordSceneCandidates,
  renderSiteBrief,
  sceneCandidateRel,
  setBlueprintMode,
  writeDesignLock,
  writeSectionLineup,
  type SiteBrief,
} from "@hitchhiker/engine";
import { guidedSampleDir } from "../src/guided-sample.ts";
import { resolveTypedDrawAction } from "../src/server/blueprint-dispatch.ts";
import { setDeskDrawSpawn, startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-28T12:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

test("Draw How to order stays a scene draw and does not start transitions", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-spec-028-order-"));
  seedReady(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "order", title: "How to order", purpose: "Buy" },
    { id: "later", title: "Intro → Outro", purpose: "Walk" },
  ]);
  approveStill(dir, "hero", "hero");
  const drawn: string[] = [];
  setDeskDrawSpawn(dir, stubSpawn(drawn));
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false });
    const page = await request(handle.port, "GET", "/approve");
    assert.match(page.body, /How to order/);
    const token = tokenFrom(page.body);
    const posted = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({ csrf: token, action: "blueprint-next", confirm: "yes" }),
    );
    assert.equal(posted.status, 303, posted.body);
    const doc = readBlueprints(dir);
    assert.equal((doc.sections.find((section) => section.id === "order")?.candidates.length ?? 0) > 0, true);
    assert.equal(doc.sections.find((section) => section.id === "later")?.candidates.length ?? 0, 0);
    assert.equal(doc.seams.every((seam) => seam.candidates.length === 0), true);
    assert.equal(drawn.some((prompt) => /transition|clip/i.test(prompt)), false);
  } finally {
    setDeskDrawSpawn(dir, null);
    await handle?.close();
    removeTempDir(dir);
  }
});

test("Draw Shop leaves Visit empty, one seam stays one seam, and the explicit batch draws both", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-spec-028-shop-"));
  seedReady(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "shop", title: "Shop", purpose: "Buy" },
    { id: "visit", title: "Visit", purpose: "Hours" },
  ]);
  setBlueprintMode(dir, "quick");
  approveStill(dir, "hero", "hero");
  const drawn: string[] = [];
  setDeskDrawSpawn(dir, stubSpawn(drawn));
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false });
    let page = await request(handle.port, "GET", "/approve");
    const token = tokenFrom(page.body);
    assert.match(page.body, /Draw Shop/);
    assert.match(page.body, /Draw all remaining sections \(2\)/);
    const shopDraw = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({ csrf: token, action: "blueprint-next", confirm: "yes" }),
    );
    assert.equal(shopDraw.status, 303, shopDraw.body);
    let doc = readBlueprints(dir);
    assert.equal((doc.sections.find((section) => section.id === "shop")?.candidates.length ?? 0) > 0, true);
    assert.equal(doc.sections.find((section) => section.id === "visit")?.candidates.length ?? 0, 0);

    page = await request(handle.port, "GET", "/approve");
    const batch = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({
        csrf: tokenFrom(page.body),
        action: "blueprint-next",
        confirm: "yes",
        kind: "batch",
        targets: "scene:visit",
      }),
    );
    assert.equal(batch.status, 400, batch.body);

    const remaining = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({
        csrf: tokenFrom(page.body),
        action: "scenes-generate",
        confirm: "yes",
      }),
    );
    assert.equal(remaining.status, 303, remaining.body);
    doc = readBlueprints(dir);
    assert.equal((doc.sections.find((section) => section.id === "visit")?.candidates.length ?? 0) > 0, true);

    approveStill(dir, "shop", "shop");
    approveStill(dir, "visit", "visit");
    page = await request(handle.port, "GET", "/approve");
    assert.match(page.body, /name="kind" value="transition"/);
    assert.match(page.body, /name="from" value="hero"/);
    assert.match(page.body, /name="to" value="shop"/);
    assert.match(page.body, /Draw all remaining transitions \(2\)/);
  } finally {
    setDeskDrawSpawn(dir, null);
    await handle?.close();
    removeTempDir(dir);
  }
});

test("malformed and stale typed submissions are rejected without mutation", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-spec-028-stale-"));
  seedReady(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "shop", title: "Shop", purpose: "Buy" },
    { id: "visit", title: "Visit", purpose: "Hours" },
  ]);
  approveStill(dir, "hero", "hero");
  const drawn: string[] = [];
  setDeskDrawSpawn(dir, stubSpawn(drawn));
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false });
    const page = await request(handle.port, "GET", "/approve");
    const token = tokenFrom(page.body);
    const before = snapshot(dir);
    const unknown = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({
        csrf: token,
        action: "blueprint-next",
        confirm: "yes",
        kind: "scene",
        section: "missing",
        mode: "quick",
        variants: "1",
        resolution: "480p",
      }),
    );
    assert.equal(unknown.status, 400, unknown.body);
    const skip = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({
        csrf: token,
        action: "blueprint-next",
        confirm: "yes",
        kind: "transition",
        from: "hero",
        to: "visit",
        mode: "quick",
        variants: "1",
        resolution: "480p",
      }),
    );
    assert.equal(skip.status, 400, skip.body);
    approveStill(dir, "shop", "shop");
    const stale = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({
        csrf: token,
        action: "blueprint-next",
        confirm: "yes",
        kind: "scene",
        section: "shop",
        mode: "quick",
        variants: "1",
        resolution: "480p",
        revision: "deadbeef",
      }),
    );
    assert.equal(stale.status, 400, stale.body);
    assert.equal(drawn.length, 0);
    const after = snapshot(dir);
    assert.equal(after["reference/scenes/visit/option-1.png"], before["reference/scenes/visit/option-1.png"]);
    assert.equal(existsSync(path.join(dir, "reference", "scenes", "visit")), false);
  } finally {
    setDeskDrawSpawn(dir, null);
    await handle?.close();
    removeTempDir(dir);
  }
});

test("the legacy transition form keeps the selected resolution", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-spec-028-resolution-"));
  try {
    seedReady(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "shop", title: "Shop", purpose: "Buy" },
      { id: "visit", title: "Visit", purpose: "Hours" },
    ]);
    setBlueprintMode(dir, "quick");
    approveStill(dir, "hero", "hero");
    approveStill(dir, "shop", "shop");
    approveStill(dir, "visit", "visit");
    assert.equal(readBlueprints(dir).transitionResolution, "480p");
    const seam = resolveTypedDrawAction(dir, { from: "hero", to: "shop", resolution: "720p" }, "transitions");
    assert.equal(seam.kind, "transition");
    assert.equal(seam.resolution, "720p");
    const batch = resolveTypedDrawAction(dir, { resolution: "720p" }, "transitions");
    assert.equal(batch.kind, "batch");
    assert.equal(batch.resolution, "720p");
    assert.equal(readBlueprints(dir).transitionResolution, "480p");
  } finally {
    removeTempDir(dir);
  }
});

test("guided sample next action draws only the named section and seam", async () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-spec-028-guided-"));
  const user = mkdtempSync(path.join(tmpdir(), "hh-spec-028-guided-user-"));
  const previous = process.env.HH_E2E_PROJECT;
  const previousHome = process.env.HH_PROJECT_HOME;
  process.env.HH_E2E_PROJECT = sandbox;
  process.env.HH_PROJECT_HOME = path.join(sandbox, "home");
  mkdirSync(path.join(user, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(user, ".hitchhiker", "config.json"), `${JSON.stringify({ tourSeen: true })}\n`);
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: user, open: false });
    const home = await request(handle.port, "GET", "/");
    const token = tokenFrom(home.body);
    const started = await request(handle.port, "POST", "/api/project/guided-sample", formBody({ csrf: token }));
    assert.equal(started.status, 303, started.body);
    const described = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({ csrf: token, action: "guided-describe" }),
    );
    assert.equal(described.status, 303, described.body);
    let page = await request(handle.port, "GET", "/approve");
    assert.match(page.body, /name="kind"/);
    const heroDraw = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({ csrf: tokenFrom(page.body), action: "blueprint-next" }),
    );
    assert.equal(heroDraw.status, 303, heroDraw.body);
    page = await request(handle.port, "GET", "/approve");
    const hero = firstCandidate(page.body, "hero");
    await request(
      handle.port,
      "POST",
      "/approve",
      formBody({ csrf: tokenFrom(page.body), action: "scene-approve", section: "hero", candidate: hero }),
    );
    page = await request(handle.port, "GET", "/approve");
    const shopDraw = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({ csrf: tokenFrom(page.body), action: "blueprint-next" }),
    );
    assert.equal(shopDraw.status, 303, shopDraw.body);
    page = await request(handle.port, "GET", "/approve");
    assert.notEqual(firstCandidate(page.body, "shop"), "");
    assert.equal(firstCandidate(page.body, "visit"), "");
    const visitDraw = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({ csrf: tokenFrom(page.body), action: "blueprint-next" }),
    );
    assert.equal(visitDraw.status, 400, visitDraw.body);
    const shop = firstCandidate(page.body, "shop");
    await request(
      handle.port,
      "POST",
      "/approve",
      formBody({ csrf: tokenFrom(page.body), action: "scene-approve", section: "shop", candidate: shop }),
    );
    page = await request(handle.port, "GET", "/approve");
    const visitNext = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({ csrf: tokenFrom(page.body), action: "blueprint-next" }),
    );
    assert.equal(visitNext.status, 303, visitNext.body);
    page = await request(handle.port, "GET", "/approve");
    const visit = firstCandidate(page.body, "visit");
    await request(
      handle.port,
      "POST",
      "/approve",
      formBody({ csrf: tokenFrom(page.body), action: "scene-approve", section: "visit", candidate: visit }),
    );
    page = await request(handle.port, "GET", "/approve");
    const seamDraw = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({ csrf: tokenFrom(page.body), action: "blueprint-next" }),
    );
    assert.equal(seamDraw.status, 303, seamDraw.body);
    const doc = readBlueprints(guidedSampleDir());
    const first = doc.seams.find((seam) => seam.from === "hero" && seam.to === "shop");
    const second = doc.seams.find((seam) => seam.from === "shop" && seam.to === "visit");
    assert.equal((first?.candidates.length ?? 0) > 0, true);
    assert.equal(second?.candidates.length ?? 0, 0);
  } finally {
    await handle?.close();
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    if (previousHome === undefined) delete process.env.HH_PROJECT_HOME;
    else process.env.HH_PROJECT_HOME = previousHome;
    removeTempDir(sandbox);
    removeTempDir(user);
  }
});

function seedReady(dir: string, sections: { id: string; title: string; purpose: string }[]): void {
  const line = "The site helps a visitor book a visit.";
  const brief: SiteBrief = {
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
  const hitch = path.join(dir, ".hitchhiker");
  mkdirSync(path.join(hitch, "assets"), { recursive: true });
  writeFileSync(path.join(hitch, "config.json"), `${JSON.stringify({ tourSeen: true, imagineBudgetUsd: 5 })}\n`);
  writeFileSync(path.join(hitch, "sitemap.md"), "# Sitemap\n\n## Primary\n\n- Home at /\n  - Hero\n  - Shop\n", "utf8");
  writeFileSync(path.join(hitch, "wireframe.md"), "# Wireframe\n\n## Home\n", "utf8");
  writeFileSync(path.join(hitch, "SITE-BRIEF.md"), renderSiteBrief(brief));
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeFileSync(
    path.join(hitch, "directions.json"),
    `${JSON.stringify({
      pickedId: "dir-sample",
      directions: [
        {
          id: "dir-sample",
          name: "Sample",
          description: "A quiet direction.",
          citationId: "sample",
          title: "Sample",
          url: "https://example.com/sample",
          display: "General Sans",
          body: "General Sans",
          sectionOrder: sections.map((section) => section.id),
          hue: "#1f6b4a",
        },
      ],
    })}\n`,
  );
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
      draft: brief,
      buildStarted: false,
      planApproved: true,
      error: "",
      note: "",
      fallback: false,
    })}\n`,
  );
  writeDesignLock(dir, "dir-sample", WHEN);
  writeSectionLineup(dir, sections);
}

function approveStill(dir: string, id: string, tag: string): void {
  const rel = sceneCandidateRel(id, 1);
  mkdirSync(path.join(dir, "reference", "scenes", id), { recursive: true });
  writeFileSync(path.join(dir, rel), Buffer.concat([PNG, Buffer.from(tag)]));
  recordSceneCandidates(dir, id, [{ file: rel, sha256: "x", prompt: id }]);
  approveScene(dir, id, rel, WHEN);
}

function stubSpawn(drawn: string[]) {
  return async (request: { args: readonly string[] }) => {
    const promptFile = request.args[request.args.indexOf("--prompt-file") + 1] ?? "";
    const text = readFileSync(promptFile, "utf8");
    drawn.push(text);
    const dest = /Save the (?:image|video) bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, Buffer.concat([PNG, Buffer.from(String(drawn.length))]));
    return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
  };
}

function firstCandidate(html: string, section: string): string {
  const block = html.split(`data-scene-section="${section}"`)[1]?.split("</article>")[0] ?? "";
  return /data-scene-option="([^"]+)"/.exec(block)?.[1] ?? "";
}

function tokenFrom(html: string): string {
  const matched = /name="hh-csrf" content="([0-9a-f]{64})"/.exec(html) ?? /name="csrf" value="([^"]+)"/.exec(html);
  assert.ok(matched?.[1], "csrf token");
  return matched[1];
}

function formBody(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString();
}

function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  walk(root, root, files);
  return files;
}

function walk(root: string, dir: string, files: Record<string, string>): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name);
    const rel = path.relative(root, abs).split(path.sep).join("/");
    const stat = statSync(abs);
    if (stat.isDirectory()) {
      walk(root, abs, files);
      continue;
    }
    files[rel] = createHash("sha256").update(readFileSync(abs)).digest("hex");
  }
}

function request(
  port: number,
  method: string,
  pathname: string,
  body?: string,
): Promise<{ status: number; body: string; location: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: pathname,
        method,
        headers:
          body === undefined
            ? {}
            : {
                "content-type": "application/x-www-form-urlencoded",
                "content-length": Buffer.byteLength(body),
              },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            location: typeof res.headers.location === "string" ? res.headers.location : "",
          });
        });
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
