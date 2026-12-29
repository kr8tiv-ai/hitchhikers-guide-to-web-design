/**
 * BUG-031: approving the brief starts one runner. A failed stub surfaces Retry.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { approveRequiredSketches, loadQueue, saveQueue, siteBuildSettled, withStateLock, type BuildSpawn, type ThinkRequest, type ThinkResult } from "@hitchhiker/engine";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { startLivePid } from "./live-pid.ts";
import { removeTempDir } from "./remove-temp.ts";

const LINE = "The site helps a visitor book a visit.";

function sample(): Record<string, string> {
  return {
    goal: LINE,
    visitor: LINE,
    action: LINE,
    offer: LINE,
    vibe: LINE,
    references: LINE,
    exists: LINE,
    protected: LINE,
    motion: LINE,
    limits: LINE,
    hosting: LINE,
    pages: LINE,
    features: LINE,
    coverage: LINE,
  };
}

const GATE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function seed(dir: string): void {
  mkdirSync(path.join(dir, "interview"), { recursive: true });
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  const refs = path.join(dir, "reference", "refs");
  mkdirSync(refs, { recursive: true });
  for (let index = 0; index < 6; index += 1) {
    writeFileSync(path.join(refs, `shot-${index}.png`), GATE_PNG);
  }
  writeFileSync(
    path.join(dir, "interview", "tree.yaml"),
    `questions:
  - id: DP-2.1
    module: the-question
    depth: [express, standard, deep]
    ask: "What should the site do?"
    why: "The job of the site."
    input: [text]
    skip_default: "Site why not stated."
    writes:
      - "SITE-BRIEF.md"
`,
  );
}

function raw(
  port: number,
  method: string,
  pathname: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<{ status: number; body: string; reused: boolean }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: pathname,
        method,
        // Node 22 keeps the global agent alive. The desk closes an idle socket
        // after keepAliveTimeout, and a reused socket can reset on Windows.
        agent: false,
        headers: { host: `127.0.0.1:${port}`, connection: "close", ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            reused: req.reusedSocket,
          });
        });
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function waitForDriveStatus(port: number): Promise<string> {
  const deadline = Date.now() + 30_000;
  let progress = "";
  while (Date.now() < deadline) {
    const next = await raw(port, "GET", "/api/drive/progress");
    progress = next.body;
    if (progress.includes('"status":"running"') || progress.includes('"status":"failed"')) return progress;
    await new Promise((resolve) => {
      setTimeout(resolve, 25);
    });
  }
  return progress;
}

function tokenFrom(html: string): string {
  const matched = /<meta name="hh-csrf" content="([0-9a-f]{64})"/.exec(html);
  assert.ok(matched?.[1]);
  return matched[1];
}

/** Brief approval drafts the plan. Start build is the click that starts the runner. */
async function approveBriefThenPlan(port: number, token: string, dir: string): Promise<void> {
  const form = { "content-type": "application/x-www-form-urlencoded" };
  const drafted = await raw(port, "POST", "/approve", form, `csrf=${token}&action=approve`);
  assert.equal(drafted.status, 303);
  const page = await raw(port, "GET", "/approve");
  assert.match(page.body, /Approve plan/);
  assert.equal(page.body.includes('value="approve" disabled'), false);
  const planned = await raw(port, "POST", "/approve", form, `csrf=${token}&action=approve`);
  assert.equal(planned.status, 303);
  for (const stage of ["sitemap", "wireframe", "style-guide"]) {
    const step = await raw(port, "POST", "/approve", form, `csrf=${token}&action=stage&stage=${stage}&commit=approve`);
    assert.equal(step.status, 303, stage);
  }
  const directionPage = await raw(port, "GET", "/approve");
  const id = /data-pick-direction="([^"]+)"/.exec(directionPage.body)?.[1];
  assert.ok(id);
  const picked = await raw(
    port,
    "POST",
    "/api/direction",
    { "content-type": "application/json", "x-hh-csrf": token },
    JSON.stringify({ id, reason: "This direction matches the visit." }),
  );
  assert.equal(picked.status, 200);
  const afterPick = await raw(port, "GET", "/approve");
  assert.match(afterPick.body, /data-design-stage="style-guide"/);
  const styled = await raw(port, "POST", "/approve", form, `csrf=${token}&action=stage&stage=style-guide&commit=approve`);
  assert.equal(styled.status, 303);
  for (const stage of ["direction", "prebuild"]) {
    const step = await raw(port, "POST", "/approve", form, `csrf=${token}&action=stage&stage=${stage}&commit=approve`);
    assert.equal(step.status, 303, stage);
  }
  approveRequiredSketches(dir, GATE_PNG);
  const started = await raw(port, "POST", "/approve", form, `csrf=${token}&action=start-build`);
  assert.equal(started.status, 303);
}

function guideThink(): (req: ThinkRequest<unknown>) => Promise<ThinkResult<unknown>> {
  return async (req) => {
    if (req.task === "brief-draft" || req.task === "brief-revise") {
      return { value: sample(), raw: "{}", durationMs: 0, cassette: "live" };
    }
    throw new Error(req.task);
  };
}

test("approve starts one build and the drive shows model, effort, and files", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-app-build-"));
  seed(dir);
  let calls = 0;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const live = startLivePid();
  const buildSpawn: BuildSpawn = (request) => {
    calls += 1;
    assert.ok(request.args.includes("grok-4.7-build-fast"));
    assert.ok(request.args.includes("xhigh"));
    request.onOutput?.("Writing the home page");
    if (request.promptId === "001") {
      return {
        pid: live.pid,
        done: gate.then(() => {
          writeFileSync(path.join(dir, "index.html"), "<p>Home</p>\n", "utf8");
          return { code: 0, stdout: "", stderr: "", errorCode: null };
        }),
      };
    }
    return { pid: 424242, done: Promise.resolve({ code: 0, stdout: "", stderr: "", errorCode: null }) };
  };
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false, guideThink: guideThink() as never, buildSpawn });
    const home = await raw(handle.port, "GET", "/approve");
    const token = tokenFrom(home.body);
    await approveBriefThenPlan(handle.port, token, dir);
    const progress = await waitForDriveStatus(handle.port);
    assert.match(progress, /"status":"running"/);
    assert.match(progress, /grok-4\.7-build-fast/);
    assert.match(progress, /xhigh/);
    assert.match(progress, /Writing the home page/);
    assert.equal(calls, 1);
    const again = await raw(
      handle.port,
      "POST",
      "/approve",
      { "content-type": "application/x-www-form-urlencoded" },
      `csrf=${token}&action=approve`,
    );
    assert.equal(again.status, 303);
    assert.equal(calls, 1);
    const listed = await raw(handle.port, "GET", "/api/drive");
    const queue = JSON.parse(listed.body) as { items: unknown[] };
    assert.deepEqual(Object.keys(queue).sort(), ["items"]);
    const page = await raw(handle.port, "GET", "/hh-dashboard");
    assert.match(page.body, /data-build-model="grok-4\.7-build-fast"/);
    assert.match(page.body, /data-build-effort="xhigh"/);
    assert.equal(page.body.includes("Model, effort, and duration are not on the queue."), false);
    assert.equal(page.body.replace("<!DOCTYPE html>", "").includes("!"), false);
    release();
    await siteBuildSettled(dir);
    assert.equal(existsSync(path.join(dir, "index.html")), true);
    assert.equal((await loadQueue(dir))?.items[0]?.status, "passed");
  } finally {
    release();
    live.stop();
    await siteBuildSettled(dir);
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("a desk request after the keep-alive idle close still returns the drive progress", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-app-build-idle-"));
  seed(dir);
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false, guideThink: guideThink() as never });
    const first = await raw(handle.port, "GET", "/api/drive/progress");
    assert.equal(first.status, 200);
    // Default keepAliveTimeout is 5s, plus the Node 22 idle buffer.
    await new Promise((resolve) => {
      setTimeout(resolve, 8_000);
    });
    const second = await raw(handle.port, "GET", "/api/drive/progress");
    assert.equal(second.status, 200);
    assert.equal(second.reused, false);
    assert.match(second.body, /"run":/);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("drive read and retry wait while this process holds the state lock", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-app-build-lock-"));
  seed(dir);
  mkdirSync(path.join(dir, ".hitchhiker", "prompts"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "prompts", "001.md"), "Write the home page.\n", "utf8");
  await saveQueue(dir, { items: [{ id: "001", kind: "build", status: "failed" }] });
  const buildSpawn: BuildSpawn = () => ({
    pid: 424242,
    done: Promise.resolve({ code: 0, stdout: "", stderr: "", errorCode: null }),
  });
  let releaseHold: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    releaseHold = resolve;
  });
  let holding = false;
  let held: Promise<void> = Promise.resolve();
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false, guideThink: guideThink() as never, buildSpawn });
    const home = await raw(handle.port, "GET", "/approve");
    const token = tokenFrom(home.body);
    held = withStateLock(dir, async () => {
      holding = true;
      await gate;
    });
    while (!holding) await new Promise((resolve) => setTimeout(resolve, 5));
    let driveStatus: number | undefined;
    let retryStatus: number | undefined;
    const driveDone = raw(handle.port, "GET", "/api/drive").then((result) => {
      driveStatus = result.status;
      return result;
    });
    const retryDone = raw(
      handle.port,
      "POST",
      "/api/drive/retry",
      { "content-type": "application/json", "x-hh-csrf": token },
      JSON.stringify({ id: "001" }),
    ).then((result) => {
      retryStatus = result.status;
      return result;
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(driveStatus, undefined);
    assert.equal(retryStatus, undefined);
    releaseHold();
    const listed = await driveDone;
    const retry = await retryDone;
    assert.equal(listed.status, 200);
    const queue = JSON.parse(listed.body) as { items?: unknown };
    assert.deepEqual(Object.keys(queue).sort(), ["items"]);
    assert.equal(retry.status, 200);
    await held;
  } finally {
    releaseHold();
    await held;
    await siteBuildSettled(dir);
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("a failing stub shows the failure and Retry starts the same prompt again", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-app-build-fail-"));
  seed(dir);
  let calls = 0;
  const buildSpawn: BuildSpawn = (request) => {
    calls += 1;
    if (calls === 1) {
      return { pid: 424242, done: Promise.resolve({ code: 1, stdout: "", stderr: "usage limit", errorCode: null }) };
    }
    if (request.promptId === "001") {
      writeFileSync(path.join(dir, "index.html"), "<p>Home</p>\n", "utf8");
    }
    return { pid: 424242, done: Promise.resolve({ code: 0, stdout: "", stderr: "", errorCode: null }) };
  };
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false, guideThink: guideThink() as never, buildSpawn });
    const home = await raw(handle.port, "GET", "/approve");
    const token = tokenFrom(home.body);
    await approveBriefThenPlan(handle.port, token, dir);
    let page = "";
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const next = await raw(handle.port, "GET", "/hh-dashboard");
      page = next.body;
      if (page.includes('data-status="failed"')) break;
      await new Promise((resolve) => {
        setTimeout(resolve, 25);
      });
    }
    assert.match(page, /data-status="failed"/);
    assert.match(page, /data-action="retry"/);
    assert.match(page, /usage limit/);
    assert.equal(page.replace("<!DOCTYPE html>", "").includes("!"), false);
    const retry = await raw(
      handle.port,
      "POST",
      "/api/drive/retry",
      { "content-type": "application/json", "x-hh-csrf": tokenFrom(page) },
      JSON.stringify({ id: "001" }),
    );
    assert.equal(retry.status, 200);
    await siteBuildSettled(dir);
    assert.ok(calls > 1);
    assert.equal(readFileSync(path.join(dir, "index.html"), "utf8").includes("Home"), true);
    assert.equal((await loadQueue(dir))?.items[0]?.status, "passed");
  } finally {
    await siteBuildSettled(dir);
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});
