/**
 * Spec 032. Owner "Repair this section" runs one targeted fix, compares
 * before and after, and keeps the DESIGN.md lock when a taste rule is saved.
 * Offline: stub spawn, fake compare deps, no paid API.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  acceptSectionRepair,
  addSceneCandidateBytes,
  approveScene,
  approvedRevisionDigest,
  chooseHandoverFallback,
  clearProjectBuildRunner,
  confirmTasteRule,
  designLockMatches,
  exportBlueprintSpec,
  loadQueue,
  outputDigest,
  readBlueprintCompareReport,
  readBuildRevision,
  readBuildRun,
  readSectionRepairHistory,
  readSectionRepairLatest,
  recordSectionRepair,
  revertSectionRepair,
  runOwnerSectionRepair,
  saveQueue,
  SECTION_REPAIR_HISTORY_REL,
  SECTION_REPAIR_REL,
  setCompGateDeps,
  setProjectBuildRunner,
  writeBuildRevision,
  writeDesignLock,
  writeSectionLineup,
  type BuildSpawn,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-29T01:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-032-repair-"));
}

function writePrompt(dir: string, id: string, sectionId: string): void {
  const folder = path.join(dir, ".hitchhiker", "prompts");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, `${id}.md`),
    [
      `# ${sectionId}`,
      "",
      "Build this section as live HTML, CSS, and motion.",
      `Scene blueprint: reference/scenes/${sectionId}/approved.png sha256:x`,
      "",
    ].join("\n"),
    "utf8",
  );
}

function writeSite(dir: string, hero: string, pathCopy: string): void {
  mkdirSync(path.join(dir, "dist"), { recursive: true });
  writeFileSync(
    path.join(dir, "dist", "index.html"),
    `<!doctype html><html><body>
<section id="hero"><h1>${hero}</h1><p>Open the visit.</p></section>
<section id="path"><h1>${pathCopy}</h1><p>Walk the quiet path.</p></section>
</body></html>\n`,
    "utf8",
  );
}

function lockTwoSections(dir: string): void {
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
  writeSite(dir, "Hero before", "Path stays");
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
}

function cleanScores() {
  return {
    layout: 1,
    palette: 0,
    identityDelta: 0,
    edge: [0, 0, 0, 0, 0, 0],
    width: 320,
    height: 68,
    shotWidth: 1440,
    leftInk: 40,
    rightInk: 40,
  };
}

function passCompare(dir: string, viewports: string[]): void {
  setCompGateDeps(dir, {
    preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
    shoot: async (req) => {
      viewports.push(`${req.sectionId ?? ""}:${req.viewport.width}x${req.viewport.height}`);
      mkdirSync(path.dirname(req.out), { recursive: true });
      writeFileSync(req.out, PNG);
      return { width: req.viewport.width, height: req.viewport.height };
    },
    compare: async (req) => {
      mkdirSync(path.dirname(req.out), { recursive: true });
      writeFileSync(req.out, Buffer.from("sheet"));
      return cleanScores();
    },
    think: async () => ({ faults: [] }),
    inspectText: async () => ({ hasLiveText: true, bakedOnly: false }),
    heroReview: async () => ({ verdict: "ship", findings: [] }),
    ffmpeg: async () => false,
  });
}

function stubRepair(dir: string, seen: Array<{ promptId: string; text: string }>, nextHero: string): BuildSpawn {
  return (request) => {
    const promptFlag = request.args.indexOf("--prompt-file");
    const promptFile = promptFlag >= 0 ? request.args[promptFlag + 1] : "";
    const text = promptFile !== undefined && promptFile !== "" && existsSync(promptFile) ? readFileSync(promptFile, "utf8") : "";
    seen.push({ promptId: request.promptId, text });
    const current = readFileSync(path.join(dir, "dist", "index.html"), "utf8");
    const pathBlock = /<section id="path">[\s\S]*?<\/section>/.exec(current)?.[0] ?? "";
    writeSite(dir, nextHero, "Path stays");
    if (pathBlock !== "") {
      const rewritten = readFileSync(path.join(dir, "dist", "index.html"), "utf8").replace(
        /<section id="path">[\s\S]*?<\/section>/,
        pathBlock,
      );
      writeFileSync(path.join(dir, "dist", "index.html"), rewritten, "utf8");
    }
    return { pid: 32001, done: Promise.resolve({ code: 0, stdout: "repaired", stderr: "", errorCode: null }) };
  };
}

async function pauseForReview(dir: string): Promise<void> {
  await saveQueue(dir, {
    items: [
      { id: "002", kind: "build", status: "paused" },
      { id: "003", kind: "build", status: "queued" },
    ],
    pause: { at: WHEN, after: "002", reason: "comp-mismatch" },
  });
}

test("two section repair requests are both kept and the latest alias stays readable", () => {
  const dir = tempDir();
  try {
    lockTwoSections(dir);
    const first = recordSectionRepair(dir, { sectionId: "hero", dimension: "color", note: "Warm the lake light." }, WHEN);
    const second = recordSectionRepair(
      dir,
      { sectionId: "hero", dimension: "spacing", note: "Give the headline more air." },
      "2026-12-29T01:01:00.000Z",
    );
    const history = readSectionRepairHistory(dir);
    assert.equal(history.length, 2);
    assert.equal(history[0]?.id, first.id);
    assert.equal(history[1]?.id, second.id);
    assert.equal(history[0]?.note, "Warm the lake light.");
    assert.equal(history[1]?.note, "Give the headline more air.");
    assert.equal(history[0]?.status, "requested");
    assert.notEqual(first.id, second.id);
    assert.equal(first.revision, approvedRevisionDigest(dir));
    assert.equal(first.outputDigest, outputDigest(dir));
    const latest = JSON.parse(readFileSync(path.join(dir, SECTION_REPAIR_REL), "utf8")) as {
      id?: string;
      sectionId?: string;
      note?: string;
    };
    assert.equal(latest.id, second.id);
    assert.equal(latest.sectionId, "hero");
    assert.equal(latest.note, "Give the headline more air.");
    assert.equal(readSectionRepairLatest(dir)?.id, second.id);
    assert.equal(existsSync(path.join(dir, SECTION_REPAIR_HISTORY_REL)), true);
  } finally {
    removeTempDir(dir);
  }
});

test("Repair this section runs one targeted fix, compares desktop and phone, and leaves other sections unchanged", async () => {
  const dir = tempDir();
  const seen: Array<{ promptId: string; text: string }> = [];
  const viewports: string[] = [];
  const paid: string[] = [];
  const priorFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("api.x.ai")) paid.push(url);
    return priorFetch(input, init);
  }) as typeof fetch;
  try {
    lockTwoSections(dir);
    await pauseForReview(dir);
    mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: false }, null, 2)}\n`);
    const beforePath = /<section id="path">[\s\S]*?<\/section>/.exec(readFileSync(path.join(dir, "dist", "index.html"), "utf8"))?.[0];
    const beforeBytes = readFileSync(path.join(dir, "dist", "index.html"));
    setProjectBuildRunner(dir, stubRepair(dir, seen, "Hero after"));
    passCompare(dir, viewports);
    const recorded = recordSectionRepair(dir, {
      sectionId: "hero",
      dimension: "color",
      note: "Warm the lake light.",
    });
    const result = await runOwnerSectionRepair(dir, recorded.id);
    assert.equal(result.status, "repaired");
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.promptId, "002");
    assert.match(seen[0]?.text ?? "", /Repair only section hero/);
    assert.match(seen[0]?.text ?? "", /color/);
    assert.match(seen[0]?.text ?? "", /Warm the lake light/);
    assert.doesNotMatch(seen[0]?.text ?? "", /Repair only section path/);
    assert.equal(viewports.includes("hero:1440x900"), true);
    assert.equal(viewports.includes("hero:390x844"), true);
    assert.equal(viewports.some((item) => item.startsWith("path:")), false);
    const afterHtml = readFileSync(path.join(dir, "dist", "index.html"), "utf8");
    assert.match(afterHtml, /Hero after/);
    assert.equal(/<section id="path">[\s\S]*?<\/section>/.exec(afterHtml)?.[0], beforePath);
    assert.equal(readFileSync(path.join(dir, "dist", "index.html")).equals(beforeBytes), false);
    const latest = readSectionRepairLatest(dir);
    assert.equal(latest?.status, "repaired");
    assert.ok(latest?.before?.desktopShot);
    assert.ok(latest?.after?.desktopShot);
    assert.ok(latest?.before?.mobileShot);
    assert.ok(latest?.after?.mobileShot);
    assert.equal(typeof latest?.before?.dimensions.color, "string");
    assert.equal(typeof latest?.after?.dimensions.color, "string");
    const report = readBlueprintCompareReport(dir, "002");
    assert.ok(report);
    assert.equal(paid.length, 0);
    const revision = readBuildRevision(dir);
    assert.equal(revision.outputDigest, outputDigest(dir));
    const queue = await loadQueue(dir);
    assert.equal(queue?.pause?.reason, "comp-mismatch");
  } finally {
    globalThis.fetch = priorFetch;
    clearProjectBuildRunner(dir);
    setCompGateDeps(dir, null);
    removeTempDir(dir);
  }
});

test("two corrections stay in history and revert restores the previous output bytes", async () => {
  const dir = tempDir();
  const seen: Array<{ promptId: string; text: string }> = [];
  try {
    lockTwoSections(dir);
    await pauseForReview(dir);
    const original = readFileSync(path.join(dir, "dist", "index.html"));
    setProjectBuildRunner(dir, stubRepair(dir, seen, "Hero first"));
    passCompare(dir, []);
    const first = recordSectionRepair(dir, { sectionId: "hero", dimension: "color", note: "Warm the lake light." });
    await runOwnerSectionRepair(dir, first.id);
    const afterFirst = readFileSync(path.join(dir, "dist", "index.html"));
    assert.match(afterFirst.toString("utf8"), /Hero first/);
    setProjectBuildRunner(dir, stubRepair(dir, seen, "Hero second"));
    const second = recordSectionRepair(dir, { sectionId: "hero", dimension: "spacing", note: "Give the headline more air." });
    await runOwnerSectionRepair(dir, second.id);
    const history = readSectionRepairHistory(dir);
    assert.equal(history.length, 2);
    assert.equal(history[0]?.note, "Warm the lake light.");
    assert.equal(history[1]?.note, "Give the headline more air.");
    assert.match(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), /Hero second/);
    const reverted = await revertSectionRepair(dir, second.id);
    assert.equal(reverted.status, "reverted");
    assert.equal(readFileSync(path.join(dir, "dist", "index.html")).equals(afterFirst), true);
    assert.equal(readFileSync(path.join(dir, "dist", "index.html")).equals(original), false);
    const approvals = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "blueprints.json"), "utf8")) as {
      sections: Array<{ id: string; approved?: { file?: string }; history?: unknown[] }>;
    };
    assert.equal(approvals.sections.find((section) => section.id === "hero")?.approved?.file !== undefined, true);
    await revertSectionRepair(dir, first.id);
    assert.equal(readFileSync(path.join(dir, "dist", "index.html")).equals(original), true);
  } finally {
    clearProjectBuildRunner(dir);
    setCompGateDeps(dir, null);
    removeTempDir(dir);
  }
});

test("accepting a repair keeps the new output and records the revision digest", async () => {
  const dir = tempDir();
  try {
    lockTwoSections(dir);
    await pauseForReview(dir);
    setProjectBuildRunner(dir, stubRepair(dir, [], "Hero accepted"));
    passCompare(dir, []);
    const recorded = recordSectionRepair(dir, { sectionId: "hero", dimension: "typography", note: "Tighten the title." });
    await runOwnerSectionRepair(dir, recorded.id);
    const accepted = await acceptSectionRepair(dir, recorded.id);
    assert.equal(accepted.status, "accepted");
    assert.match(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), /Hero accepted/);
    assert.equal(readBuildRevision(dir).outputDigest, outputDigest(dir));
  } finally {
    clearProjectBuildRunner(dir);
    setCompGateDeps(dir, null);
    removeTempDir(dir);
  }
});

test("confirming a taste rule on a locked project re-locks DESIGN.md and export still works", () => {
  const dir = tempDir();
  try {
    lockTwoSections(dir);
    recordSectionRepair(dir, { sectionId: "hero", dimension: "color", note: "Warm the lake light." });
    assert.equal(designLockMatches(dir), true);
    const line = confirmTasteRule(dir, true);
    assert.match(line, /Warm the lake light/);
    assert.match(readFileSync(path.join(dir, "DESIGN.md"), "utf8"), /Warm the lake light/);
    assert.equal(designLockMatches(dir), true);
    const lock = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "design-lock.json"), "utf8")) as {
      source?: string;
      pickedId?: string;
    };
    assert.equal(lock.pickedId, "quiet");
    assert.equal(lock.source, "owner-correction");
    const exported = exportBlueprintSpec(dir);
    assert.equal(exported.design, "spec/DESIGN.md");
    assert.equal(existsSync(path.join(dir, "spec", "DESIGN.md")), true);
  } finally {
    removeTempDir(dir);
  }
});

test("confirming a taste rule does not invent a lock when DESIGN.md was already unlocked", () => {
  const dir = tempDir();
  try {
    lockTwoSections(dir);
    recordSectionRepair(dir, { sectionId: "hero", dimension: "color", note: "Warm the lake light." });
    writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\nChanged by hand.\n", "utf8");
    assert.equal(designLockMatches(dir), false);
    confirmTasteRule(dir, true);
    assert.equal(designLockMatches(dir), false);
    assert.match(readFileSync(path.join(dir, "DESIGN.md"), "utf8"), /Warm the lake light/);
  } finally {
    removeTempDir(dir);
  }
});

test("accepting a repair restores an unpaused queue", async () => {
  const dir = tempDir();
  try {
    lockTwoSections(dir);
    await saveQueue(dir, {
      items: [
        { id: "002", kind: "build", status: "passed" },
        { id: "003", kind: "build", status: "queued" },
      ],
    });
    setProjectBuildRunner(dir, stubRepair(dir, [], "Hero unpaused"));
    passCompare(dir, []);
    const recorded = recordSectionRepair(dir, { sectionId: "hero", dimension: "color", note: "Warm the lake light." });
    await runOwnerSectionRepair(dir, recorded.id);
    const waiting = await loadQueue(dir);
    assert.equal(waiting?.pause?.reason, "section-repair");
    await acceptSectionRepair(dir, recorded.id);
    const queue = await loadQueue(dir);
    assert.equal(queue?.pause, undefined);
    assert.equal(queue?.items.find((item) => item.id === "003")?.status, "queued");
    assert.match(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), /Hero unpaused/);
  } finally {
    clearProjectBuildRunner(dir);
    setCompGateDeps(dir, null);
    removeTempDir(dir);
  }
});

test("a finished repair does not leave the build run marked running", async () => {
  const dir = tempDir();
  try {
    lockTwoSections(dir);
    await pauseForReview(dir);
    setProjectBuildRunner(dir, stubRepair(dir, [], "Hero settled"));
    passCompare(dir, []);
    const recorded = recordSectionRepair(dir, { sectionId: "hero", dimension: "color", note: "Warm the lake light." });
    await runOwnerSectionRepair(dir, recorded.id);
    const run = readBuildRun(dir);
    assert.notEqual(run?.status, "running");
    assert.equal(run?.pid ?? null, null);
    const queue = await loadQueue(dir);
    assert.notEqual(queue?.items.find((item) => item.id === "002")?.status, "running");
    await acceptSectionRepair(dir, recorded.id);
    assert.notEqual(readBuildRun(dir)?.status, "running");
    assert.equal((await loadQueue(dir))?.pause?.reason, "comp-mismatch");
  } finally {
    clearProjectBuildRunner(dir);
    setCompGateDeps(dir, null);
    removeTempDir(dir);
  }
});

test("a compare that cannot capture pictures fails the repair", async () => {
  const dir = tempDir();
  try {
    lockTwoSections(dir);
    await pauseForReview(dir);
    mkdirSync(path.join(dir, "qa", "compare", "002"), { recursive: true });
    writeFileSync(path.join(dir, "qa", "compare", "002", "hero-desktop-shot.png"), PNG);
    writeFileSync(path.join(dir, "qa", "compare", "002", "hero-mobile-shot.png"), PNG);
    setProjectBuildRunner(dir, stubRepair(dir, [], "Hero unseen"));
    setCompGateDeps(dir, {
      preview: async () => {
        throw new Error("Preview timed out.");
      },
      shoot: async (req) => ({ width: req.viewport.width, height: req.viewport.height }),
      compare: async () => cleanScores(),
      think: async () => ({ faults: [] }),
    });
    const recorded = recordSectionRepair(dir, { sectionId: "hero", dimension: "color", note: "Warm the lake light." });
    const result = await runOwnerSectionRepair(dir, recorded.id);
    assert.equal(result.status, "failed");
    assert.match(result.reason ?? "", /compare|Preview|picture/i);
    assert.match(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), /Hero before/);
  } finally {
    clearProjectBuildRunner(dir);
    setCompGateDeps(dir, null);
    removeTempDir(dir);
  }
});

test("a manual queue pause stays in place across a section repair", async () => {
  const dir = tempDir();
  try {
    lockTwoSections(dir);
    await saveQueue(dir, {
      items: [
        { id: "002", kind: "build", status: "paused" },
        { id: "003", kind: "build", status: "queued" },
      ],
      pause: { at: WHEN, after: "002" },
    });
    setProjectBuildRunner(dir, stubRepair(dir, [], "Hero manual"));
    passCompare(dir, []);
    const recorded = recordSectionRepair(dir, { sectionId: "hero", dimension: "composition", note: "Center the title." });
    await runOwnerSectionRepair(dir, recorded.id);
    const queue = await loadQueue(dir);
    assert.equal(queue?.pause?.at, WHEN);
    assert.equal(queue?.pause?.reason, undefined);
    assert.equal(queue?.pause?.after, "002");
  } finally {
    clearProjectBuildRunner(dir);
    setCompGateDeps(dir, null);
    removeTempDir(dir);
  }
});

test("an old section-repair.json without an id still reads as the latest request", () => {
  const dir = tempDir();
  try {
    lockTwoSections(dir);
    mkdirSync(path.join(dir, ".hitchhiker", "qa"), { recursive: true });
    writeFileSync(
      path.join(dir, SECTION_REPAIR_REL),
      `${JSON.stringify({ sectionId: "hero", dimension: "color", note: "Old note.", at: WHEN }, null, 2)}\n`,
    );
    const latest = readSectionRepairLatest(dir);
    assert.equal(latest?.sectionId, "hero");
    assert.equal(latest?.note, "Old note.");
    const next = recordSectionRepair(dir, { sectionId: "path", dimension: "spacing", note: "Open the path." });
    const history = readSectionRepairHistory(dir);
    assert.equal(history.length, 2);
    assert.equal(history[0]?.note, "Old note.");
    assert.equal(history[1]?.id, next.id);
  } finally {
    removeTempDir(dir);
  }
});

test("repair history files stay inside the project qa folder", () => {
  const dir = tempDir();
  try {
    lockTwoSections(dir);
    recordSectionRepair(dir, { sectionId: "hero", dimension: "color", note: "Warm the lake light." });
    const names = readdirSync(path.join(dir, ".hitchhiker", "qa"));
    assert.equal(names.includes("section-repair.json"), true);
    assert.equal(names.includes("section-repairs.json"), true);
  } finally {
    removeTempDir(dir);
  }
});
