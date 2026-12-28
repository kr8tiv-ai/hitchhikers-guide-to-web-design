/**
 * Spec 025. Desk writes stay bound to the project session on the page.
 * A stale Mostly Towels tab must not draw on a real project.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { renderSiteBrief, writeDesignLock, writeSectionLineup, type SiteBrief } from "@hitchhiker/engine";
import { markGuidedDescribeDone, seedGuidedSampleWorkspace } from "../src/guided-sample.ts";
import { renderBlueprintDesk } from "../src/server/blueprint-desk.ts";
import { setDeskDrawSpawn, startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-28T12:00:00.000Z";

test("guided sample forms do not carry a hidden spend confirmation", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-spec-025-sample-html-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  try {
    const dir = seedGuidedSampleWorkspace();
    markGuidedDescribeDone(dir);
    const html = renderBlueprintDesk(dir, "token");
    assert.match(html, /Draw hero options|Continue to Imagine|Mostly Towels/);
    assert.equal(/<input[^>]*type="hidden"[^>]*name="confirm"/.test(html), false);
    assert.equal(html.includes('name="confirm" value="yes"'), false);
    assert.equal(html.includes('name="paidConfirm"'), false);
  } finally {
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    removeTempDir(sandbox);
  }
});

test("a stale sample tab cannot draw on a real project after a switch, including away and back", async () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-spec-025-tabs-"));
  const user = mkdtempSync(path.join(tmpdir(), "hh-spec-025-real-"));
  const previousE2e = process.env.HH_E2E_PROJECT;
  const previousHome = process.env.HH_PROJECT_HOME;
  const previousKey = process.env.XAI_API_KEY;
  process.env.HH_E2E_PROJECT = sandbox;
  process.env.HH_PROJECT_HOME = path.join(sandbox, "home");
  process.env.XAI_API_KEY = "xai-test-key-spec-025-do-not-leak";
  seedDrawReadyProject(user);

  let providerCalls = 0;
  let paidPosts = 0;
  const priorFetch = globalThis.fetch;
  setDeskDrawSpawn(user, async () => {
    providerCalls += 1;
    return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
  });
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("http://127.0.0.1:")) {
      paidPosts += 1;
      throw new Error("paid API must stay unused");
    }
    return priorFetch(input, init);
  }) as typeof fetch;

  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: user, open: false });
    const home = await request(handle.port, "GET", "/");
    const token = tokenFrom(home.body);
    const started = await request(handle.port, "POST", "/api/project/guided-sample", formBody({ csrf: token, projectSession: sessionFrom(home.body) }));
    assert.equal(started.status, 303, started.body);
    const described = await request(
      handle.port,
      "POST",
      "/approve",
      formBody({ csrf: token, action: "guided-describe", projectSession: sessionFrom((await request(handle.port, "GET", "/approve")).body) }),
    );
    assert.equal(described.status, 303, described.body);
    const samplePage = await request(handle.port, "GET", "/approve");
    assert.match(samplePage.body, /Draw hero options/);
    const stale = {
      csrf: tokenFrom(samplePage.body),
      action: "blueprint-next",
      projectSession: sessionFrom(samplePage.body),
    };

    const left = await request(
      handle.port,
      "POST",
      "/api/project/guided-sample-exit",
      formBody({ csrf: token, projectSession: sessionFrom(samplePage.body) }),
    );
    assert.equal(left.status, 303, left.body);
    const realPage = await request(handle.port, "GET", "/approve");
    assert.match(realPage.body, /Draw hero options/);
    const before = snapshot(user);

    const staleSubmit = await request(handle.port, "POST", "/approve", formBody(stale));
    assert.equal(staleSubmit.status, 409, staleSubmit.body);
    assert.match(staleSubmit.body, /This page is for a different project\. Reload\./);
    assert.equal(providerCalls, 0);
    assert.equal(paidPosts, 0);
    assert.deepEqual(snapshot(user), before);

    const again = await request(
      handle.port,
      "POST",
      "/api/project/guided-sample",
      formBody({ csrf: token, projectSession: sessionFrom(realPage.body) }),
    );
    assert.equal(again.status, 303, again.body);
    const sampleAgain = await request(handle.port, "GET", "/approve");
    const back = await request(
      handle.port,
      "POST",
      "/api/project/guided-sample-exit",
      formBody({ csrf: token, projectSession: sessionFrom(sampleAgain.body) }),
    );
    assert.equal(back.status, 303, back.body);
    const beforeAgain = snapshot(user);
    const staleAgain = await request(handle.port, "POST", "/approve", formBody(stale));
    assert.equal(staleAgain.status, 409, staleAgain.body);
    assert.match(staleAgain.body, /This page is for a different project\. Reload\./);
    assert.equal(providerCalls, 0);
    assert.equal(paidPosts, 0);
    assert.deepEqual(snapshot(user), beforeAgain);
  } finally {
    globalThis.fetch = priorFetch;
    setDeskDrawSpawn(user, null);
    await handle?.close();
    if (previousE2e === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previousE2e;
    if (previousHome === undefined) delete process.env.HH_PROJECT_HOME;
    else process.env.HH_PROJECT_HOME = previousHome;
    if (previousKey === undefined) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previousKey;
    removeTempDir(sandbox);
    removeTempDir(user);
  }
});

function seedDrawReadyProject(dir: string): void {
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
  writeFileSync(path.join(hitch, "sitemap.md"), "# Sitemap\n\n## Primary\n\n- Home at /\n  - Hero\n  - Path\n", "utf8");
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
          sectionOrder: ["hero"],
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
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  writeFileSync(path.join(hitch, "assets", "media.json"), `${JSON.stringify({ api: true })}\n`);
}

function tokenFrom(html: string): string {
  const matched = /name="hh-csrf" content="([0-9a-f]{64})"/.exec(html) ?? /name="csrf" value="([^"]+)"/.exec(html);
  assert.ok(matched?.[1], "csrf token");
  return matched[1];
}

function sessionFrom(html: string): string {
  const matched =
    /name="hh-project-session" content="([^"]+)"/.exec(html) ?? /name="projectSession" value="([^"]+)"/.exec(html);
  return matched?.[1] ?? "";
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

