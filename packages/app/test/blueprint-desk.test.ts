import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addSceneCandidateBytes,
  approveScene,
  recordSceneCandidates,
  sceneCandidateRel,
  setBlueprintMode,
  writeDesignLock,
  writeSectionLineup,
} from "@hitchhiker/engine";
import { renderBlueprintDesk } from "../src/server/blueprint-desk.ts";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

test("the blueprint desk stays hidden until DESIGN.md is locked", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-blueprint-desk-"));
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n", "utf8");
  assert.equal(renderBlueprintDesk(dir, "token"), "");
  writeDesignLock(dir, "quiet", "2026-12-27T12:00:00.000Z");
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  const html = renderBlueprintDesk(dir, "token");
  assert.match(html, /data-blueprint-desk/);
  assert.match(html, /I confirm this spend/);
  assert.match(html, /Use this scene/);
  assert.match(html, /Draw hero options/);
  assert.match(html, /Explore more/);
  assert.match(html, /Build my website/);
  assert.match(html, /Signed-in Grok CLI/);
  assert.match(html, /Last-frame pins stay off/);
  assert.match(html, /Paid API generation stays off/);
  assert.match(html, /Quick/);
  assert.match(html, /Studio/);
  assert.match(html, /Cinematic/);
  assert.match(html, /Hero candidates: 4/);
  assert.match(html, /Dependent scene candidates: 1/);
  assert.match(html, /Transition clips: 1/);
  assert.match(html, /Total outputs: 6/);
  assert.match(html, /\$0 API cost \(Grok subscription\)/);
  assert.match(html, /data-blueprint-next/);
  assert.match(html, /hh-blueprint-next/);
  assert.match(html, /hh-lineup/);
  assert.match(html, /hh-preflight/);
  assert.match(html, /Next: Draw hero options/);
  assert.match(html, /Keep consistent animations/);
  assert.match(html, /Use different animations per seam/);
  assert.match(html, /Cinematic Camera Dolly/);
  assert.match(html, /Refractive Glass Wipe/);
  assert.match(html, /signed-in Grok CLI/);
  assert.match(html, /browser handoff off/);
  assert.match(html, /paid API off/);
  assert.match(html, /visual identity is written after the hero scene is approved/);
  assert.match(html, /Draw this section/);
  assert.match(html, /Add section/);
  assert.match(html, /Use a designed handover/);
  assert.match(html, /Draw this seam/);
  assert.match(html, /Export the build package/);
  assert.equal(html.includes("XAI_API_KEY"), false);
  assert.equal(html.includes("Quick Preview"), false);
  assert.equal(html.includes('type="text" name="candidate"'), false);
  assert.equal(html.includes("Option path"), false);
  assert.match(html, /data-tweak-hint/);
  assert.match(html, /Describe what to change, e.g. warmer rim light and cleaner headline space/);

  setBlueprintMode(dir, "studio");
  const studio = renderBlueprintDesk(dir, "token");
  assert.match(studio, /Mode: Studio/);
  assert.match(studio, /Dependent scene candidates: 4/);
  assert.match(studio, /Transition clips: 3/);
  assert.match(studio, /Total outputs: 11/);

  const uploaded = addSceneCandidateBytes(dir, "hero", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ".png");
  approveScene(dir, "hero", uploaded.file, "2026-12-27T12:00:00.000Z");
  const locked = renderBlueprintDesk(dir, "token");
  assert.match(locked, /data-visual-identity-hash/);
  assert.match(locked, /Palette:/);
  assert.match(locked, /Lighting:/);
  assert.match(locked, /Approved scenes skipped: 1/);
  assert.match(locked, /data-production-layers="hero"/);
  assert.match(locked, /Production layers/);
  assert.match(locked, /kind=glb&amp;section=hero/);
  assert.equal(locked.includes('data-production-layers="path"'), false);
});

test("paid API preflight shows an estimated API cost only after opt-in", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-blueprint-desk-paid-"));
  mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n", "utf8");
  writeDesignLock(dir, "quiet", "2026-12-27T12:00:00.000Z");
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: true })}\n`);
  const html = renderBlueprintDesk(dir, "token");
  assert.match(html, /Estimated API cost: \$/);
  assert.match(html, /paid API opted in/);
  assert.equal(html.includes("$0 API cost (Grok subscription)"), false);
});

test("paid API seam forms quote that seam and its explore mode", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-blueprint-desk-seam-cost-"));
  mkdirSync(path.join(dir, ".hitchhiker", "assets"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n", "utf8");
  writeDesignLock(dir, "quiet", "2026-12-27T12:00:00.000Z");
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
    { id: "shore", title: "Shore", purpose: "Arrive" },
  ]);
  writeFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: true })}\n`);
  const html = renderBlueprintDesk(dir, "token");
  const seam = html.split('data-seam="hero-path"')[1]?.split("</article>")[0] ?? "";
  assert.match(seam, /Draw this seam/);
  assert.match(seam, /Estimated API cost: \$0\.50/);
  assert.match(seam, /hero to path: 1 clips/);
  assert.equal(seam.includes("path to shore"), false);
  assert.match(seam, /Estimated API cost: \$1\.50/);
  assert.match(seam, /hero to path: 3 clips/);
  assert.match(html, /data-transition-quote[^>]*>Estimated API cost: \$1\.00/);
});

test("the blueprint desk picks a scene thumbnail and shows a before and after tweak", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-blueprint-desk-tweak-"));
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n", "utf8");
  writeDesignLock(dir, "quiet", "2026-12-27T12:00:00.000Z");
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  const first = sceneCandidateRel("hero", 1);
  const tweaked = "reference/scenes/hero/upload-1.png";
  mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
  writeFileSync(path.join(dir, first), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  writeFileSync(path.join(dir, tweaked), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]));
  recordSceneCandidates(dir, "hero", [
    { file: first, sha256: "x", prompt: "hero" },
    {
      file: tweaked,
      sha256: "y",
      prompt: "tweak",
      parentFile: first,
      editNote: "warmer rim light and cleaner headline space",
    },
  ]);
  const html = renderBlueprintDesk(dir, "token");
  assert.equal(html.includes('type="text" name="candidate"'), false);
  assert.match(html, /data-tweak-option="/);
  assert.match(html, /<textarea name="changes"/);
  assert.match(html, /data-tweak-preview="hero"/);
  assert.match(html, /Before/);
  assert.match(html, /After/);
  assert.match(html, /warmer rim light and cleaner headline space/);
  assert.match(html, /Use this scene/);
  assert.match(html, /\$0 API cost \(Grok subscription\)/);
  assert.match(html, /I confirm this tweak spend/);
});

test("the desk offers revert after a second scene approval", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-blueprint-desk-revert-"));
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n", "utf8");
  writeDesignLock(dir, "quiet", "2026-12-27T12:00:00.000Z");
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  const first = sceneCandidateRel("hero", 1);
  const second = sceneCandidateRel("hero", 2);
  mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
  writeFileSync(path.join(dir, first), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  writeFileSync(path.join(dir, second), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 2]));
  recordSceneCandidates(dir, "hero", [
    { file: first, sha256: "x", prompt: "hero" },
    { file: second, sha256: "y", prompt: "hero-2" },
  ]);
  approveScene(dir, "hero", first, "2026-12-27T12:00:00.000Z");
  approveScene(dir, "hero", second, "2026-12-27T12:00:01.000Z");
  const html = renderBlueprintDesk(dir, "token");
  assert.match(html, /Revert to previous version/);
  assert.match(html, /scene-revert/);
});

test("a compare pause shows the owner review, side-by-side pictures, and a targeted repair", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-blueprint-desk-compare-"));
  mkdirSync(path.join(dir, ".hitchhiker", "qa"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n", "utf8");
  writeDesignLock(dir, "quiet", "2026-12-27T12:00:00.000Z");
  writeSectionLineup(dir, [{ id: "hero", title: "Hero", purpose: "Open" }]);
  const uploaded = addSceneCandidateBytes(dir, "hero", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ".png");
  approveScene(dir, "hero", uploaded.file, "2026-12-27T12:00:00.000Z");
  writeFileSync(
    path.join(dir, ".hitchhiker", "queue.json"),
    `${JSON.stringify({ items: [{ id: "003", kind: "build", status: "passed" }, { id: "004", kind: "build", status: "paused" }], pause: { at: "2026-12-28T12:00:00.000Z", after: "003", reason: "comp-mismatch" } }, null, 2)}\n`,
  );
  writeFileSync(
    path.join(dir, ".hitchhiker", "qa", "blueprint-compare-003.json"),
    `${JSON.stringify({
      promptId: "003",
      clean: true,
      repairRounds: 0,
      dimensions: { composition: "pass", spacing: "pass", typography: "pass", lighting: "pass", color: "pass", motion: "pass", responsiveness: "pass" },
      faults: [],
      composites: [],
      identity: null,
      ownerReview: "The built sections match the locked blueprints.",
    }, null, 2)}\n`,
  );
  writeFileSync(
    path.join(dir, ".hitchhiker", "qa", "blueprint-compare-004.json"),
    `${JSON.stringify({
      promptId: "004",
      clean: false,
      repairRounds: 2,
      dimensions: { composition: "fail", spacing: "pass", typography: "pass", lighting: "pass", color: "fail", motion: "pass", responsiveness: "fail" },
      faults: [],
      composites: ["qa/compare/004/hero-desktop.jpg"],
      identity: null,
      ownerReview: "The built page does not match the locked blueprint. Failing dimensions: color, composition, responsiveness.",
    }, null, 2)}\n`,
  );
  mkdirSync(path.join(dir, "qa", "compare", "004"), { recursive: true });
  writeFileSync(path.join(dir, "qa", "compare", "004", "hero-desktop-shot.png"), Buffer.from("shot"));
  writeFileSync(path.join(dir, "qa", "compare", "004", "hero-desktop.jpg"), Buffer.from("pair"));
  const html = renderBlueprintDesk(dir, "token");
  assert.match(html, /data-blueprint-compare/);
  assert.match(html, /data-comp-mismatch/);
  assert.match(html, /does not match the locked blueprint/);
  assert.doesNotMatch(html, /The built sections match the locked blueprints/);
  assert.match(html, /qa%2Fcompare%2F004%2Fhero-desktop-shot.png/);
  assert.match(html, /data-side-by-side="hero"/);
  assert.match(html, /hh-compare-pair/);
  assert.match(html, /Approved blueprint/);
  assert.match(html, /Built section/);
  assert.match(html, /Repair this section/);
  assert.match(html, /blueprint-section-repair/);
  assert.match(html, /composition/);
});

test("the desk serves compare screenshots and refuses a path that leaves that folder", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-blueprint-desk-shot-"));
  let handle: ServerHandle | undefined;
  try {
    mkdirSync(path.join(dir, "qa", "compare", "004"), { recursive: true });
    writeFileSync(path.join(dir, "qa", "compare", "004", "hero-desktop-shot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(path.join(dir, "secret.txt"), "TOP-SECRET\n");
    handle = await startServer({ projectDir: dir, open: false });
    const ok = await fetch(
      `http://127.0.0.1:${handle.port}/desk/sketch?file=${encodeURIComponent("qa/compare/004/hero-desktop-shot.png")}`,
    );
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("content-type"), "image/png");
    const refused = await fetch(
      `http://127.0.0.1:${handle.port}/desk/sketch?file=${encodeURIComponent("qa/compare/../secret.txt")}`,
    );
    assert.equal(refused.status, 404);
    assert.equal((await refused.text()).includes("TOP-SECRET"), false);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});
