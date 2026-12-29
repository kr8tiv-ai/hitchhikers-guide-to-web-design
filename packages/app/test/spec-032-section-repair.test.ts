/**
 * Spec 032. The Blueprint Desk repair button runs a targeted fix, shows
 * before and after, and a confirmed taste rule keeps the desk visible.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addSceneCandidateBytes,
  approveScene,
  approvedRevisionDigest,
  chooseHandoverFallback,
  designLockMatches,
  outputDigest,
  recordSectionRepair,
  saveQueue,
  sectionRepairSettled,
  writeBuildRevision,
  writeDesignLock,
  writeSectionLineup,
  type BuildSpawn,
} from "@hitchhiker/engine";
import { renderBlueprintDesk } from "../src/server/blueprint-desk.ts";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-29T01:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function request(
  port: number,
  method: string,
  pathname: string,
  body?: string,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: pathname,
        method,
        headers: {
          host: `127.0.0.1:${port}`,
          ...(body === undefined
            ? {}
            : { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") });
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

function writePrompt(dir: string, id: string, sectionId: string): void {
  mkdirSync(path.join(dir, ".hitchhiker", "prompts"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "prompts", `${id}.md`),
    [`# ${sectionId}`, "", `Scene blueprint: reference/scenes/${sectionId}/approved.png sha256:x`, ""].join("\n"),
    "utf8",
  );
}

function seedRepairProject(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  for (const id of ["hero", "path"]) {
    const uploaded = addSceneCandidateBytes(dir, id, PNG, ".png");
    approveScene(dir, id, uploaded.file, WHEN);
  }
  chooseHandoverFallback(dir, "hero", "path", WHEN);
  writePrompt(dir, "002", "hero");
  writePrompt(dir, "003", "path");
  mkdirSync(path.join(dir, "dist"), { recursive: true });
  writeFileSync(
    path.join(dir, "dist", "index.html"),
    `<!doctype html><html><body><section id="hero"><h1>Hero before</h1></section><section id="path"><h1>Path stays</h1></section></body></html>\n`,
    "utf8",
  );
  const digest = approvedRevisionDigest(dir);
  writeBuildRevision(dir, {
    exported: digest,
    queued: digest,
    built: digest,
    verified: "",
    outputDigest: outputDigest(dir),
    outputDir: "dist",
    generation: 1,
    taskHashes: {},
    builtTaskHashes: {},
  });
  mkdirSync(path.join(dir, ".hitchhiker", "qa"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "qa", "blueprint-compare-002.json"),
    `${JSON.stringify(
      {
        promptId: "002",
        clean: false,
        repairRounds: 2,
        dimensions: {
          composition: "fail",
          spacing: "pass",
          typography: "pass",
          lighting: "pass",
          color: "fail",
          motion: "not-applicable",
          responsiveness: "pass",
        },
        faults: [],
        composites: [],
        identity: null,
        ownerReview: "The built page does not match the locked blueprint.",
      },
      null,
      2,
    )}\n`,
  );
  mkdirSync(path.join(dir, "qa", "compare", "002"), { recursive: true });
  writeFileSync(path.join(dir, "qa", "compare", "002", "hero-desktop-shot.png"), PNG);
  writeFileSync(path.join(dir, "qa", "compare", "002", "hero-mobile-shot.png"), PNG);
}

function stubRepair(dir: string, seen: string[]): BuildSpawn {
  return (request) => {
    seen.push(request.promptId);
    writeFileSync(
      path.join(dir, "dist", "index.html"),
      `<!doctype html><html><body><section id="hero"><h1>Hero after</h1></section><section id="path"><h1>Path stays</h1></section></body></html>\n`,
      "utf8",
    );
    return { pid: 32002, done: Promise.resolve({ code: 0, stdout: "repaired", stderr: "", errorCode: null }) };
  };
}

test("the compare desk offers accept and revert after a targeted repair", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-032-desk-"));
  const seen: string[] = [];
  let handle: ServerHandle | undefined;
  try {
    seedRepairProject(dir);
    await saveQueue(dir, {
      items: [
        { id: "002", kind: "build", status: "paused" },
        { id: "003", kind: "build", status: "queued" },
      ],
      pause: { at: WHEN, after: "002", reason: "comp-mismatch" },
    });
    handle = await startServer({ projectDir: dir, open: false, buildSpawn: stubRepair(dir, seen) });
    const page = await request(handle.port, "GET", "/approve");
    const token = tokenFrom(page.body);
    const posted = await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${token}&action=blueprint-section-repair&section=hero&dimension=color&changes=${encodeURIComponent("Warm the lake light.")}`,
    );
    assert.equal(posted.status, 303, posted.body);
    await sectionRepairSettled(dir);
    assert.deepEqual(seen, ["002"]);
    const html = renderBlueprintDesk(dir, token);
    assert.match(html, /data-section-repair/);
    assert.match(html, /Before/);
    assert.match(html, /After/);
    assert.match(html, /Accept repair/);
    assert.match(html, /Revert repair/);
    assert.match(html, /color/);
    const latest = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "qa", "section-repair.json"), "utf8")) as {
      status?: string;
      sectionId?: string;
    };
    assert.equal(latest.sectionId, "hero");
    assert.equal(latest.status, "repaired");
    const accepted = await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${token}&action=blueprint-section-repair-accept&repair=${encodeURIComponent(
        (JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "qa", "section-repair.json"), "utf8")) as { id: string }).id,
      )}`,
    );
    assert.equal(accepted.status, 303, accepted.body);
    const afterAccept = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "qa", "section-repair.json"), "utf8")) as {
      status?: string;
    };
    assert.equal(afterAccept.status, "accepted");
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("confirming a taste rule keeps the Blueprint Desk visible and export working", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-032-taste-"));
  let handle: ServerHandle | undefined;
  try {
    seedRepairProject(dir);
    recordSectionRepair(dir, { sectionId: "hero", dimension: "color", note: "Warm the lake light." });
    handle = await startServer({ projectDir: dir, open: false });
    const page = await request(handle.port, "GET", "/approve");
    const token = tokenFrom(page.body);
    assert.match(renderBlueprintDesk(dir, token), /data-blueprint-desk/);
    const posted = await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${token}&action=learn-taste-confirm&confirm=yes`,
    );
    assert.equal(posted.status, 303, posted.body);
    assert.equal(designLockMatches(dir), true);
    assert.match(renderBlueprintDesk(dir, token), /data-blueprint-desk/);
    assert.match(readFileSync(path.join(dir, "DESIGN.md"), "utf8"), /Warm the lake light/);
    const exported = await request(handle.port, "POST", "/approve", `csrf=${token}&action=blueprint-export`);
    assert.equal(exported.status, 303, exported.body);
    assert.equal(existsSync(path.join(dir, "spec", "SPEC.md")), true);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("the desk shows a repair in progress, a failed repair, and a waiting review", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-032-status-"));
  try {
    seedRepairProject(dir);
    mkdirSync(path.join(dir, ".hitchhiker", "qa"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "queue.json"),
      `${JSON.stringify({ items: [{ id: "002", kind: "build", status: "paused" }], pause: { at: WHEN, after: "002", reason: "comp-mismatch" } }, null, 2)}\n`,
    );
    writeFileSync(
      path.join(dir, ".hitchhiker", "qa", "section-repair.json"),
      `${JSON.stringify({ id: "repair-1", sectionId: "hero", dimension: "color", note: "Warm.", at: WHEN, status: "running" }, null, 2)}\n`,
    );
    const running = renderBlueprintDesk(dir, "token");
    assert.match(running, /Repair in progress/);
    writeFileSync(
      path.join(dir, ".hitchhiker", "qa", "section-repair.json"),
      `${JSON.stringify({ id: "repair-1", sectionId: "hero", dimension: "color", note: "Warm.", at: WHEN, status: "failed" }, null, 2)}\n`,
    );
    const failed = renderBlueprintDesk(dir, "token");
    assert.match(failed, /Repair failed/);
    writeFileSync(
      path.join(dir, ".hitchhiker", "qa", "section-repair.json"),
      `${JSON.stringify({ id: "repair-1", sectionId: "hero", dimension: "color", note: "Warm.", at: WHEN, status: "repaired" }, null, 2)}\n`,
    );
    const waiting = renderBlueprintDesk(dir, "token");
    assert.match(waiting, /Accept repair/);
    assert.match(waiting, /Revert repair/);
  } finally {
    removeTempDir(dir);
  }
});
