/**
 * Spec 022. The Mostly Towels guided sample stays local, isolated, and $0.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  approveScene,
  approveTransition,
  chooseHandoverFallback,
  designLockMatches,
  designReadyForBuild,
  readBlueprints,
  renderSiteBrief,
  setSeamMotionOverride,
  setTransitionMotionStyle,
  recordElementEdit,
  runElementEdit,
  setElementEditGateHook,
  setElementEditRepairHook,
  setProjectBuildRunner,
} from "@hitchhiker/engine";
import {
  GUIDED_SAMPLE_LABEL,
  GUIDED_SAMPLE_MODE,
  drawGuidedSampleScenes,
  drawGuidedSampleTransitions,
  guidedBrief,
  guidedPreviewFile,
  guidedSampleDir,
  isGuidedSampleProject,
  markGuidedDescribeDone,
  bindGuidedSampleBuild,
  seedGuidedSampleWorkspace,
  tweakGuidedSampleScene,
  writeGuidedCompareArtifacts,
  writeGuidedSampleSite,
} from "../src/guided-sample.ts";
import { renderBlueprintDesk } from "../src/server/blueprint-desk.ts";
import { renderGuidedSampleChrome } from "../src/server/guided-sample-desk.ts";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

process.env.HH_CASSETTE = "replay";
delete process.env.HH_LIVE;

test("seeding the guided sample stays isolated and ready for the V1 build gate", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-guided-seed-"));
  const user = mkdtempSync(path.join(tmpdir(), "hh-guided-user-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  try {
    mkdirSync(path.join(user, ".hitchhiker"), { recursive: true });
    const config = `${JSON.stringify({ tourSeen: true, interviewDepth: "standard" }, null, 2)}\n`;
    writeFileSync(path.join(user, ".hitchhiker", "config.json"), config, "utf8");
    writeFileSync(path.join(user, "DESIGN.md"), "# User design\n", "utf8");
    const dir = seedGuidedSampleWorkspace();
    assert.equal(dir, guidedSampleDir());
    assert.equal(isGuidedSampleProject(dir), true);
    assert.equal(designLockMatches(dir), true);
    assert.equal(readFileSync(path.join(dir, ".hitchhiker", "SITE-BRIEF.md"), "utf8").includes("Mostly Towels sells towels to hitchhikers"), true);
    assert.equal(existsSync(path.join(dir, "reference", "refs", "towel-0.png")), true);
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "guided-assets", "seam.mp4")), true);
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "blueprint-layers.json")), true);
    const media = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "assets", "media.json"), "utf8")) as {
      api?: boolean;
      browser?: boolean;
    };
    assert.equal(media.api, false);
    assert.equal(media.browser, false);
    const gate = designReadyForBuild(dir, renderSiteBrief(guidedBrief()));
    assert.equal(gate.ok, true, gate.reason);
    const html = renderBlueprintDesk(dir, "token");
    assert.match(html, new RegExp(GUIDED_SAMPLE_MODE.replace(/[()$]/g, "\\$&")));
    assert.match(html, /Continue to Imagine/);
    assert.equal(html.includes("I confirm this spend"), false);
    assert.match(html, /\$0, no credentials required/);
    seedGuidedSampleWorkspace();
    assert.equal(readFileSync(path.join(user, ".hitchhiker", "config.json"), "utf8"), config);
    assert.equal(readFileSync(path.join(user, "DESIGN.md"), "utf8"), "# User design\n");
    const occupied = guidedSampleDir();
    rmSync(occupied, { recursive: true, force: true });
    mkdirSync(occupied, { recursive: true });
    writeFileSync(path.join(occupied, "index.html"), "<p>Keep this site</p>\n", "utf8");
    assert.throws(() => seedGuidedSampleWorkspace(), /already used by another project/);
    assert.equal(readFileSync(path.join(occupied, "index.html"), "utf8"), "<p>Keep this site</p>\n");
  } finally {
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    removeTempDir(sandbox);
    removeTempDir(user);
  }
});

test("guided draws, tweaks, and transitions stay on bundled local files", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-guided-draw-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  try {
    const dir = seedGuidedSampleWorkspace();
    drawGuidedSampleScenes(dir);
    let doc = readBlueprints(dir);
    assert.equal(doc.sections[0]?.candidates.length, 4);
    const hero = doc.sections[0]?.candidates[0]?.file ?? "";
    approveScene(dir, "hero", hero);
    drawGuidedSampleScenes(dir);
    doc = readBlueprints(dir);
    const shop = doc.sections.find((section) => section.id === "shop")?.candidates[0]?.file ?? "";
    const tweaked = tweakGuidedSampleScene(dir, "shop", shop, "warmer rim light and cleaner headline space");
    doc = readBlueprints(dir);
    const tweak = doc.sections.find((section) => section.id === "shop")?.candidates.find((item) => item.file === tweaked);
    assert.equal(tweak?.parentFile, shop);
    assert.equal(tweak?.editNote, "warmer rim light and cleaner headline space");
    approveScene(dir, "shop", tweaked);
    drawGuidedSampleScenes(dir);
    doc = readBlueprints(dir);
    approveScene(dir, "visit", doc.sections.find((section) => section.id === "visit")?.candidates[0]?.file ?? "");
    drawGuidedSampleTransitions(dir);
    doc = readBlueprints(dir);
    approveTransition(dir, "hero", "shop", doc.seams[0]?.candidates[0]?.file ?? "");
    drawGuidedSampleTransitions(dir);
    doc = readBlueprints(dir);
    assert.equal(doc.seams.length, 2);
    for (const seam of doc.seams) {
      assert.equal(seam.candidates.length, 1);
      assert.equal(seam.candidates[0]?.file.endsWith(".mp4"), true);
      approveTransition(dir, seam.from, seam.to, seam.candidates[0]?.file ?? "");
    }
    writeGuidedSampleSite(dir);
    writeGuidedCompareArtifacts(dir);
    assert.equal(existsSync(path.join(dir, "dist", "index.html")), true);
    assert.equal(readFileSync(path.join(dir, "dist", "index.html"), "utf8").includes("Mostly Towels"), true);
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "qa", "blueprint-compare-002.json")), false);
  } finally {
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    removeTempDir(sandbox);
  }
});

test("the desk starts, walks, and leaves the guided sample without touching the open project", async () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-guided-http-"));
  const user = mkdtempSync(path.join(tmpdir(), "hh-guided-open-"));
  const previousE2e = process.env.HH_E2E_PROJECT;
  const previousHome = process.env.HH_PROJECT_HOME;
  const previousKey = process.env.XAI_API_KEY;
  process.env.HH_E2E_PROJECT = sandbox;
  process.env.HH_PROJECT_HOME = path.join(sandbox, "home");
  process.env.XAI_API_KEY = "";
  mkdirSync(path.join(user, ".hitchhiker"), { recursive: true });
  const config = `${JSON.stringify({ tourSeen: true }, null, 2)}\n`;
  writeFileSync(path.join(user, ".hitchhiker", "config.json"), config, "utf8");
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: user, open: false });
    const home = await request(handle.port, "GET", "/");
    assert.equal(home.status, 200);
    assert.match(home.body, new RegExp(GUIDED_SAMPLE_LABEL.replace(/[()]/g, "\\$&")));
    const token = tokenFrom(home.body);
    const started = await request(handle.port, "POST", "/api/project/guided-sample", `csrf=${token}`);
    assert.equal(started.status, 303);
    assert.equal(started.location, "/approve");
    const approve = await request(handle.port, "GET", "/approve");
    assert.equal(approve.status, 200);
    assert.match(approve.body, /Guided Sample Mode \(\$0, no credentials required\)/);
    assert.match(approve.body, /Continue to Imagine/);
    assert.match(approve.body, /data-guided-brief/);
    const described = await request(handle.port, "POST", "/approve", `csrf=${token}&action=guided-describe`);
    assert.equal(described.status, 303);
    const imagine = await request(handle.port, "GET", "/approve");
    assert.match(imagine.body, /Draw hero options/);
    assert.match(imagine.body, /data-guided-stage="imagine"/);
    const drawn = await request(handle.port, "POST", "/approve", `csrf=${token}&action=blueprint-next`);
    assert.equal(drawn.status, 303);
    const heroPage = await request(handle.port, "GET", "/approve");
    const hero = firstCandidate(heroPage.body, "hero");
    assert.notEqual(hero, "");
    await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${token}&action=scene-approve&section=hero&candidate=${encodeURIComponent(hero)}`,
    );
    const identity = await request(handle.port, "GET", "/approve");
    assert.match(identity.body, /data-visual-identity-hash/);
    assert.match(identity.body, /Hero visual identity extracted/);
    await request(handle.port, "POST", "/approve", `csrf=${token}&action=blueprint-next`);
    const scenes = await request(handle.port, "GET", "/approve");
    const shop = firstCandidate(scenes.body, "shop");
    assert.notEqual(shop, "");
    assert.equal(firstCandidate(scenes.body, "visit"), "");
    const tweaked = await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${token}&action=scene-tweak&section=shop&candidate=${encodeURIComponent(shop)}&changes=${encodeURIComponent("warmer rim light")}`,
    );
    assert.equal(tweaked.status, 303);
    const previewTweak = await request(handle.port, "GET", "/approve");
    assert.match(previewTweak.body, /data-tweak-preview="shop"/);
    const shopPick = lastCandidate(previewTweak.body, "shop");
    await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${token}&action=scene-approve&section=shop&candidate=${encodeURIComponent(shopPick)}`,
    );
    await request(handle.port, "POST", "/approve", `csrf=${token}&action=blueprint-next`);
    const visitPage = await request(handle.port, "GET", "/approve");
    const visit = firstCandidate(visitPage.body, "visit");
    assert.notEqual(visit, "");
    await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${token}&action=scene-approve&section=visit&candidate=${encodeURIComponent(visit)}`,
    );
    await request(handle.port, "POST", "/approve", `csrf=${token}&action=blueprint-next`);
    const firstSeamPage = await request(handle.port, "GET", "/approve");
    const firstClip = firstTransition(firstSeamPage.body, "hero-shop");
    assert.notEqual(firstClip, "");
    assert.equal(firstTransition(firstSeamPage.body, "shop-visit"), "");
    const firstApproved = await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${token}&action=transition-approve&from=hero&to=shop&candidate=${encodeURIComponent(firstClip)}`,
    );
    assert.equal(firstApproved.status, 303, firstApproved.body);
    await request(handle.port, "POST", "/approve", `csrf=${token}&action=blueprint-next`);
    const secondSeamPage = await request(handle.port, "GET", "/approve");
    const secondClip = firstTransition(secondSeamPage.body, "shop-visit");
    const secondApproved = await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${token}&action=transition-approve&from=shop&to=visit&candidate=${encodeURIComponent(secondClip)}`,
    );
    assert.equal(secondApproved.status, 303, secondApproved.body);
    const built = await request(handle.port, "POST", "/approve", `csrf=${token}&action=blueprint-build`);
    assert.equal(built.status, 303, built.body);
    const sample = guidedSampleDir();
    const ready = await waitFor(() => existsSync(path.join(sample, "dist", "index.html")));
    assert.equal(ready, true);
    const previewDesk = await request(handle.port, "GET", "/approve");
    assert.match(previewDesk.body, /data-guided-preview/);
    assert.match(previewDesk.body, /data-side-by-side="hero"/);
    assert.match(previewDesk.body, /Start my real project/);
    const preview = await request(handle.port, "GET", "/guided-sample/preview/");
    assert.equal(preview.status, 200);
    assert.match(preview.body, /Mostly Towels/);
    assert.match(String(preview.csp), /frame-ancestors 'self'/);
    const left = await request(handle.port, "POST", "/api/project/guided-sample-exit", `csrf=${token}`);
    assert.equal(left.status, 303);
    assert.equal(left.location, "/");
    assert.equal(readFileSync(path.join(user, ".hitchhiker", "config.json"), "utf8"), config);
    assert.equal(existsSync(path.join(user, "dist")), false);
  } finally {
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

test("hero A and hero B build different hero regions while shop and visit stay the same", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-guided-heroes-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  try {
    const first = buildLockedSample({ heroIndex: 0, shopTweak: false, seams: "clip" });
    const htmlA = readFileSync(path.join(first, "dist", "index.html"), "utf8");
    const second = buildLockedSample({ heroIndex: 1, shopTweak: false, seams: "clip" });
    const htmlB = readFileSync(path.join(second, "dist", "index.html"), "utf8");
    const heroA = sectionHtml(htmlA, "hero");
    const heroB = sectionHtml(htmlB, "hero");
    assert.notEqual(heroA, "");
    assert.notEqual(heroB, "");
    assert.notEqual(heroA, heroB);
    assert.equal(sectionHtml(htmlA, "shop"), sectionHtml(htmlB, "shop"));
    assert.equal(sectionHtml(htmlA, "visit"), sectionHtml(htmlB, "visit"));
    assert.match(htmlA, /<h1>Mostly Towels<\/h1>/);
    assert.match(htmlB, /<h1>Mostly Towels<\/h1>/);
    assert.match(htmlA, /id="shop"/);
    assert.match(htmlA, /Visit hours/);
  } finally {
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    removeTempDir(sandbox);
  }
});

test("an approved shop tweak changes the rebuilt shop, and a rejected tweak leaves it unchanged", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-guided-tweak-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  try {
    const dir = seedGuidedSampleWorkspace();
    lockSampleScenes(dir, { heroIndex: 0, shopTweak: false });
    lockSampleSeams(dir, "clip");
    writeGuidedSampleSite(dir);
    const before = sectionHtml(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), "shop");
    const shop = readBlueprints(dir).sections.find((section) => section.id === "shop")?.approved?.file ?? "";
    const tweaked = tweakGuidedSampleScene(dir, "shop", shop, `<script>alert(1)</script> warmer rim light`);
    writeGuidedSampleSite(dir);
    const rejected = sectionHtml(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), "shop");
    assert.equal(rejected, before);
    approveScene(dir, "shop", tweaked);
    writeGuidedSampleSite(dir);
    const html = readFileSync(path.join(dir, "dist", "index.html"), "utf8");
    const approved = sectionHtml(html, "shop");
    assert.notEqual(approved, before);
    assert.equal(html.includes("<script>alert(1)</script>"), false);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(approved, /note|tweak|warmer rim light/i);
  } finally {
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    removeTempDir(sandbox);
  }
});

test("Draw Shop, Draw Visit, and each named transition touch only that target", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-guided-targets-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  try {
    const dir = seedGuidedSampleWorkspace();
    drawGuidedSampleScenes(dir, "hero");
    let doc = readBlueprints(dir);
    assert.equal(doc.sections[0]?.candidates.length, 4);
    assert.equal(doc.sections.find((section) => section.id === "shop")?.candidates.length, 0);
    assert.equal(doc.sections.find((section) => section.id === "visit")?.candidates.length, 0);
    approveScene(dir, "hero", doc.sections[0]?.candidates[0]?.file ?? "");
    drawGuidedSampleScenes(dir, "shop");
    doc = readBlueprints(dir);
    assert.equal((doc.sections.find((section) => section.id === "shop")?.candidates.length ?? 0) > 0, true);
    assert.equal(doc.sections.find((section) => section.id === "visit")?.candidates.length, 0);
    approveScene(dir, "shop", doc.sections.find((section) => section.id === "shop")?.candidates[0]?.file ?? "");
    drawGuidedSampleScenes(dir, "visit");
    doc = readBlueprints(dir);
    assert.equal((doc.sections.find((section) => section.id === "visit")?.candidates.length ?? 0) > 0, true);
    approveScene(dir, "visit", doc.sections.find((section) => section.id === "visit")?.candidates[0]?.file ?? "");
    drawGuidedSampleTransitions(dir, "hero", "shop");
    doc = readBlueprints(dir);
    assert.equal(doc.seams.find((seam) => seam.from === "hero" && seam.to === "shop")?.candidates.length, 1);
    assert.equal(doc.seams.find((seam) => seam.from === "shop" && seam.to === "visit")?.candidates.length, 0);
    approveTransition(dir, "hero", "shop", doc.seams[0]?.candidates[0]?.file ?? "");
    drawGuidedSampleTransitions(dir, "shop", "visit");
    doc = readBlueprints(dir);
    assert.equal(doc.seams.find((seam) => seam.from === "shop" && seam.to === "visit")?.candidates.length, 1);
    approveTransition(dir, "shop", "visit", doc.seams.find((seam) => seam.from === "shop" && seam.to === "visit")?.candidates[0]?.file ?? "");
    writeGuidedSampleSite(dir);
    const before = readFileSync(path.join(dir, "dist", "index.html"), "utf8");
    for (const preset of ["cinematic-dolly", "refractive-glass", "perspective-morph", "kinetic-mask", "spatial-orbit"] as const) {
      setSeamMotionOverride(dir, "hero", "shop", { preset });
      writeGuidedSampleSite(dir);
      const html = readFileSync(path.join(dir, "dist", "index.html"), "utf8");
      const first = html.split('data-seam="hero-shop"')[1]?.split("data-seam=")[0] ?? "";
      const second = html.split('data-seam="shop-visit"')[1]?.split("</main>")[0] ?? "";
      assert.match(first, new RegExp(`data-motion-preset="${preset}"`));
      if (preset === "cinematic-dolly") assert.match(second, /data-motion-preset="cinematic-dolly"/);
      else {
        assert.equal(second.includes(`data-motion-preset="${preset}"`), false);
        assert.match(second, /data-motion-preset="cinematic-dolly"/);
      }
      assert.match(html, /id="hero"/);
      assert.match(html, /id="shop"/);
      assert.match(html, /id="visit"/);
      assert.equal(sectionHtml(html, "hero"), sectionHtml(before, "hero"));
      assert.equal(sectionHtml(html, "shop"), sectionHtml(before, "shop"));
      assert.equal(sectionHtml(html, "visit"), sectionHtml(before, "visit"));
    }
  } finally {
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    removeTempDir(sandbox);
  }
});

test("clip and handover seams, named motion, reduced motion, and missing assets stay usable", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-guided-motion-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  try {
    const clipDir = buildLockedSample({ heroIndex: 0, shopTweak: false, seams: "clip", preset: "refractive-glass" });
    const clipHtml = readFileSync(path.join(clipDir, "dist", "index.html"), "utf8");
    const clipCss = readFileSync(path.join(clipDir, "dist", "site.css"), "utf8");
    const clipJs = readFileSync(path.join(clipDir, "dist", "site.js"), "utf8");
    assert.match(clipHtml, /<video[\s\S]*seam/);
    assert.match(clipHtml, /data-seam-kind="video"/);
    assert.match(clipHtml, /id="shop"[\s\S]*class="section-still"/);
    assert.match(clipHtml, /id="visit"[\s\S]*class="section-still"/);
    assert.match(clipCss, /\.section-still \{ width: min\(100%, 28rem\)/);
    assert.match(clipHtml, /refractive-glass|Refractive Glass Wipe/);
    assert.match(clipCss, /prefers-reduced-motion/);
    assert.match(clipJs, /prefers-reduced-motion|reducedMotion/);
    assert.match(clipHtml, /poster=|still fallback|data-still-fallback/);
    const handoverDir = buildLockedSample({ heroIndex: 0, shopTweak: false, seams: "handover", preset: "kinetic-mask" });
    const handoverHtml = readFileSync(path.join(handoverDir, "dist", "index.html"), "utf8");
    assert.match(handoverHtml, /data-seam-kind="handover"/);
    assert.equal(/<video[\s\S]*hero-shop/.test(handoverHtml), false);
    assert.match(handoverHtml, /kinetic-mask|Kinetic Mask/);
    const missing = guidedPreviewFile(clipDir, "assets/missing-towel.png");
    assert.equal(missing === null || missing.type.startsWith("image/"), true);
    const traversal = guidedPreviewFile(clipDir, "../DESIGN.md");
    assert.equal(traversal, null);
    const encoded = guidedPreviewFile(clipDir, "%2e%2e/DESIGN.md");
    assert.equal(encoded, null);
  } finally {
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    removeTempDir(sandbox);
  }
});

test("preview MIME types cover html, css, javascript, images, and video", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-guided-mime-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  try {
    const dir = buildLockedSample({ heroIndex: 0, shopTweak: true, seams: "clip" });
    const html = guidedPreviewFile(dir, "index.html");
    const css = guidedPreviewFile(dir, "site.css");
    const js = guidedPreviewFile(dir, "site.js");
    assert.equal(html?.type, "text/html; charset=utf-8");
    assert.equal(css?.type, "text/css; charset=utf-8");
    assert.equal(js?.type, "text/javascript; charset=utf-8");
    const pngName = firstDistFile(dir, ".png");
    const mp4Name = firstDistFile(dir, ".mp4");
    assert.notEqual(pngName, "");
    assert.notEqual(mp4Name, "");
    assert.equal(guidedPreviewFile(dir, pngName)?.type, "image/png");
    assert.equal(guidedPreviewFile(dir, mp4Name)?.type, "video/mp4");
  } finally {
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    removeTempDir(sandbox);
  }
});

test("capture disabled labels the comparison illustrative and does not fabricate a pass", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-guided-honest-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  try {
    const dir = buildLockedSample({ heroIndex: 0, shopTweak: false, seams: "clip" });
    markGuidedDescribeDone(dir);
    writeGuidedCompareArtifacts(dir);
    const chrome = renderGuidedSampleChrome(dir, "token");
    assert.match(chrome, /Illustrative comparison|Open live preview/);
    assert.equal(chrome.includes(">Built section<"), false);
    assert.match(chrome, /simulated/i);
    assert.equal(chrome.includes("The built sections match the locked blueprints."), false);
    const reportFile = path.join(dir, ".hitchhiker", "qa", "blueprint-compare-002.json");
    if (existsSync(reportFile)) {
      const report = JSON.parse(readFileSync(reportFile, "utf8")) as {
        clean?: boolean;
        dimensions?: Record<string, string>;
      };
      assert.equal(report.clean, false);
      assert.equal(Object.values(report.dimensions ?? {}).every((value) => value === "pass"), false);
    }
    mkdirSync(path.join(dir, "qa", "compare", "002"), { recursive: true });
    writeFileSync(path.join(dir, "qa", "compare", "002", "hero-desktop-shot.png"), Buffer.from("old-shot"));
    writeFileSync(
      path.join(dir, ".hitchhiker", "guided-capture.json"),
      `${JSON.stringify({ revision: "stale-revision", kind: "real" })}\n`,
      "utf8",
    );
    const stale = renderGuidedSampleChrome(dir, "token");
    assert.equal(stale.includes("old-shot"), false);
    assert.match(stale, /Illustrative comparison|Open live preview|older/i);
  } finally {
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    removeTempDir(sandbox);
  }
});

test("the live sample preview keeps approvals across reload and rebuilds after a shop tweak", async () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-guided-reload-"));
  const user = mkdtempSync(path.join(tmpdir(), "hh-guided-reload-user-"));
  const previousE2e = process.env.HH_E2E_PROJECT;
  const previousHome = process.env.HH_PROJECT_HOME;
  const previousKey = process.env.XAI_API_KEY;
  process.env.HH_E2E_PROJECT = sandbox;
  process.env.HH_PROJECT_HOME = path.join(sandbox, "home");
  process.env.XAI_API_KEY = "";
  mkdirSync(path.join(user, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(user, ".hitchhiker", "config.json"), `${JSON.stringify({ tourSeen: true }, null, 2)}\n`, "utf8");
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: user, open: false });
    const walked = await walkSampleToPreview(handle.port, { heroIndex: 0, shopTweak: false, seams: "clip" });
    const first = await request(handle.port, "GET", "/guided-sample/preview/");
    assert.equal(first.status, 200);
    const shopBefore = sectionHtml(first.body, "shop");
    const reloaded = await request(handle.port, "GET", "/approve");
    assert.match(reloaded.body, /Approved/);
    const sample = guidedSampleDir();
    const shopApproved = readBlueprints(sample).sections.find((section) => section.id === "shop")?.approved?.file ?? "";
    const tweaked = await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${walked.token}&action=scene-tweak&section=shop&candidate=${encodeURIComponent(shopApproved)}&changes=${encodeURIComponent("warmer rim light")}`,
    );
    assert.equal(tweaked.status, 303);
    const tweakPage = await request(handle.port, "GET", "/approve");
    const shopPick = lastCandidate(tweakPage.body, "shop");
    await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${walked.token}&action=scene-approve&section=shop&candidate=${encodeURIComponent(shopPick)}`,
    );
    await request(handle.port, "POST", "/approve", `csrf=${walked.token}&action=blueprint-next`);
    let seamPage = await request(handle.port, "GET", "/approve");
    const firstClip = firstTransition(seamPage.body, "hero-shop");
    await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${walked.token}&action=transition-approve&from=hero&to=shop&candidate=${encodeURIComponent(firstClip)}`,
    );
    await request(handle.port, "POST", "/approve", `csrf=${walked.token}&action=blueprint-next`);
    seamPage = await request(handle.port, "GET", "/approve");
    const secondClip = firstTransition(seamPage.body, "shop-visit");
    await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${walked.token}&action=transition-approve&from=shop&to=visit&candidate=${encodeURIComponent(secondClip)}`,
    );
    const older = await request(handle.port, "GET", "/approve");
    assert.match(older.body, /older revision|Rebuild|Showing an older/i);
    const rebuilt = await request(handle.port, "POST", "/approve", `csrf=${walked.token}&action=blueprint-build`);
    assert.equal(rebuilt.status, 303, rebuilt.body);
    const preview = await request(handle.port, "GET", "/guided-sample/preview/");
    assert.notEqual(sectionHtml(preview.body, "shop"), shopBefore);
    const desk = await request(handle.port, "GET", "/approve");
    assert.match(desk.body, /data-guided-preview-frame[^>]*src="[^"]*rev=/);
    const css = await request(handle.port, "GET", "/guided-sample/preview/site.css");
    assert.equal(css.status, 200);
    assert.match(String(css.type), /text\/css/);
  } finally {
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

test("entering, finishing, and leaving the sample leaves the real project untouched", async () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-guided-iso-"));
  const user = mkdtempSync(path.join(tmpdir(), "hh-guided-iso-user-"));
  const previousE2e = process.env.HH_E2E_PROJECT;
  const previousHome = process.env.HH_PROJECT_HOME;
  const previousKey = process.env.XAI_API_KEY;
  process.env.HH_E2E_PROJECT = sandbox;
  process.env.HH_PROJECT_HOME = path.join(sandbox, "home");
  process.env.XAI_API_KEY = "xai-test-key-guided-031-do-not-leak";
  mkdirSync(path.join(user, ".hitchhiker", "assets"), { recursive: true });
  writeFileSync(path.join(user, ".hitchhiker", "config.json"), `${JSON.stringify({ tourSeen: true }, null, 2)}\n`, "utf8");
  writeFileSync(path.join(user, ".hitchhiker", "assets", "media.json"), `${JSON.stringify({ api: false, browser: false })}\n`, "utf8");
  writeFileSync(path.join(user, "DESIGN.md"), "# Real project\n", "utf8");
  writeFileSync(
    path.join(user, ".hitchhiker", "queue.json"),
    `${JSON.stringify({ items: [{ id: "001", kind: "build", status: "queued" }] }, null, 2)}\n`,
    "utf8",
  );
  writeFileSync(path.join(user, ".hitchhiker", "blueprints.json"), `${JSON.stringify({ version: 1, marker: "real-approvals" }, null, 2)}\n`, "utf8");
  writeFileSync(path.join(user, ".hitchhiker", "spend.json"), `${JSON.stringify({ usd: 0, calls: 0 }, null, 2)}\n`, "utf8");
  const before = snapshotTree(user);
  let paidPosts = 0;
  const priorFetch = globalThis.fetch;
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
    const walked = await walkSampleToPreview(handle.port, { heroIndex: 1, shopTweak: true, seams: "handover" });
    const preview = await request(handle.port, "GET", "/approve");
    assert.match(preview.body, /Start my real project/);
    assert.match(preview.body, /Illustrative comparison|Open live preview|simulated/i);
    const stale = {
      csrf: walked.token,
      action: "blueprint-next",
      projectSession: sessionFrom(preview.body),
    };
    const left = await request(handle.port, "POST", "/api/project/guided-sample-exit", `csrf=${walked.token}`);
    assert.equal(left.status, 303);
    assert.deepEqual(snapshotTree(user), before);
    const staleSubmit = await request(
      handle.port,
      "POST",
      "/approve",
      `csrf=${stale.csrf}&action=${stale.action}&projectSession=${encodeURIComponent(stale.projectSession)}`,
    );
    assert.equal(staleSubmit.status, 409);
    const again = await request(handle.port, "POST", "/api/project/guided-sample", `csrf=${walked.token}`);
    assert.equal(again.status, 303);
    const reset = await request(handle.port, "POST", "/api/project/guided-sample", `csrf=${walked.token}&reset=yes`);
    assert.equal(reset.status, 303);
    const fresh = await request(handle.port, "GET", "/approve");
    assert.match(fresh.body, /Continue to Imagine/);
    const exit = await request(handle.port, "POST", "/api/project/guided-sample-exit", `csrf=${walked.token}`);
    assert.equal(exit.status, 303);
    assert.deepEqual(snapshotTree(user), before);
    assert.equal(paidPosts, 0);
    assert.equal(readFileSync(path.join(user, ".hitchhiker", "spend.json"), "utf8").includes('"usd": 0'), true);
    const created = mkdtempSync(path.join(tmpdir(), "hh-guided-new-project-"));
    try {
      assert.equal(existsSync(path.join(created, ".hitchhiker", "guided-sample.json")), false);
      assert.equal(existsSync(path.join(created, "dist")), false);
    } finally {
      removeTempDir(created);
    }
  } finally {
    globalThis.fetch = priorFetch;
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

function tokenFrom(html: string): string {
  const matched = /name="csrf" value="([^"]+)"/.exec(html);
  assert.ok(matched?.[1], "csrf token");
  return matched[1];
}

function sessionFrom(html: string): string {
  const matched = /name="projectSession" value="([^"]+)"/.exec(html);
  assert.ok(matched?.[1], "project session");
  return matched[1];
}

function firstCandidate(html: string, section: string): string {
  const block = html.split(`data-scene-section="${section}"`)[1]?.split("</article>")[0] ?? "";
  return /data-scene-option="([^"]+)"/.exec(block)?.[1] ?? "";
}

function lastCandidate(html: string, section: string): string {
  const block = html.split(`data-scene-section="${section}"`)[1]?.split("</article>")[0] ?? "";
  const found = [...block.matchAll(/data-scene-option="([^"]+)"/g)].map((item) => item[1] ?? "");
  return found.at(-1) ?? "";
}

function firstTransition(html: string, seam: string): string {
  const block = html.split(`data-seam="${seam}"`)[1]?.split("</article>")[0] ?? "";
  return /data-transition-option="([^"]+)"/.exec(block)?.[1] ?? "";
}

async function waitFor(check: () => boolean): Promise<boolean> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return check();
}

function request(
  port: number,
  method: string,
  pathname: string,
  body?: string,
): Promise<{ status: number; body: string; location: string; csp: string; type: string }> {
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
        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            location: typeof res.headers.location === "string" ? res.headers.location : "",
            csp: typeof res.headers["content-security-policy"] === "string" ? res.headers["content-security-policy"] : "",
            type: typeof res.headers["content-type"] === "string" ? res.headers["content-type"] : "",
          });
        });
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function sectionHtml(html: string, id: string): string {
  const matched = new RegExp(`<section id="${id}"[\\s\\S]*?<\\/section>`).exec(html);
  return matched?.[0] ?? "";
}

function firstDistFile(dir: string, ext: string): string {
  const dist = path.join(dir, "dist");
  const stack = [dist];
  while (stack.length > 0) {
    const current = stack.pop() ?? "";
    let names: string[] = [];
    try {
      names = readdirSync(current);
    } catch {
      continue;
    }
    for (const name of names) {
      const abs = path.join(current, name);
      try {
        if (statSync(abs).isDirectory()) stack.push(abs);
        else if (name.endsWith(ext)) return path.relative(dist, abs).replaceAll("\\", "/");
      } catch {
        // Skip unreadable entries.
      }
    }
  }
  return "";
}

function lockSampleScenes(dir: string, opts: { heroIndex: number; shopTweak: boolean }): void {
  drawGuidedSampleScenes(dir, "hero");
  let doc = readBlueprints(dir);
  const hero = doc.sections[0]?.candidates[opts.heroIndex]?.file ?? doc.sections[0]?.candidates[0]?.file ?? "";
  approveScene(dir, "hero", hero);
  drawGuidedSampleScenes(dir, "shop");
  doc = readBlueprints(dir);
  let shop = doc.sections.find((section) => section.id === "shop")?.candidates[0]?.file ?? "";
  if (opts.shopTweak) {
    shop = tweakGuidedSampleScene(dir, "shop", shop, "warmer rim light and cleaner headline space");
  }
  approveScene(dir, "shop", shop);
  drawGuidedSampleScenes(dir, "visit");
  doc = readBlueprints(dir);
  approveScene(dir, "visit", doc.sections.find((section) => section.id === "visit")?.candidates[0]?.file ?? "");
}

function lockSampleSeams(dir: string, seams: "clip" | "handover"): void {
  if (seams === "handover") {
    chooseHandoverFallback(dir, "hero", "shop");
    chooseHandoverFallback(dir, "shop", "visit");
    return;
  }
  drawGuidedSampleTransitions(dir, "hero", "shop");
  drawGuidedSampleTransitions(dir, "shop", "visit");
  const doc = readBlueprints(dir);
  for (const seam of doc.seams) {
    approveTransition(dir, seam.from, seam.to, seam.candidates[0]?.file ?? "");
  }
}

function buildLockedSample(opts: {
  heroIndex: number;
  shopTweak: boolean;
  seams: "clip" | "handover";
  preset?: "cinematic-dolly" | "refractive-glass" | "perspective-morph" | "kinetic-mask" | "spatial-orbit";
}): string {
  const dir = seedGuidedSampleWorkspace();
  if (opts.preset !== undefined) {
    setTransitionMotionStyle(dir, { mode: "consistent", preset: opts.preset });
  }
  lockSampleScenes(dir, opts);
  lockSampleSeams(dir, opts.seams);
  writeGuidedSampleSite(dir);
  writeGuidedCompareArtifacts(dir);
  return dir;
}

async function walkSampleToPreview(
  port: number,
  opts: { heroIndex: number; shopTweak: boolean; seams: "clip" | "handover" },
): Promise<{ token: string }> {
  const home = await request(port, "GET", "/");
  const token = tokenFrom(home.body);
  const started = await request(port, "POST", "/api/project/guided-sample", `csrf=${token}`);
  assert.equal(started.status, 303);
  const described = await request(port, "POST", "/approve", `csrf=${token}&action=guided-describe`);
  assert.equal(described.status, 303);
  await request(port, "POST", "/approve", `csrf=${token}&action=blueprint-next`);
  const heroPage = await request(port, "GET", "/approve");
  const heroes = candidates(heroPage.body, "hero");
  const hero = heroes[opts.heroIndex] ?? heroes[0] ?? "";
  await request(port, "POST", "/approve", `csrf=${token}&action=scene-approve&section=hero&candidate=${encodeURIComponent(hero)}`);
  await request(port, "POST", "/approve", `csrf=${token}&action=blueprint-next`);
  let scenes = await request(port, "GET", "/approve");
  let shop = firstCandidate(scenes.body, "shop");
  if (opts.shopTweak) {
    await request(
      port,
      "POST",
      "/approve",
      `csrf=${token}&action=scene-tweak&section=shop&candidate=${encodeURIComponent(shop)}&changes=${encodeURIComponent("warmer rim light")}`,
    );
    scenes = await request(port, "GET", "/approve");
    shop = lastCandidate(scenes.body, "shop");
  }
  await request(port, "POST", "/approve", `csrf=${token}&action=scene-approve&section=shop&candidate=${encodeURIComponent(shop)}`);
  await request(port, "POST", "/approve", `csrf=${token}&action=scenes-generate&section=visit`);
  const visitPage = await request(port, "GET", "/approve");
  const visit = firstCandidate(visitPage.body, "visit");
  await request(port, "POST", "/approve", `csrf=${token}&action=scene-approve&section=visit&candidate=${encodeURIComponent(visit)}`);
  if (opts.seams === "handover") {
    await request(port, "POST", "/approve", `csrf=${token}&action=transition-fallback&from=hero&to=shop`);
    await request(port, "POST", "/approve", `csrf=${token}&action=transition-fallback&from=shop&to=visit`);
  } else {
    await request(port, "POST", "/approve", `csrf=${token}&action=blueprint-next`);
    let seamPage = await request(port, "GET", "/approve");
    const first = firstTransition(seamPage.body, "hero-shop");
    await request(
      port,
      "POST",
      "/approve",
      `csrf=${token}&action=transition-approve&from=hero&to=shop&candidate=${encodeURIComponent(first)}`,
    );
    await request(port, "POST", "/approve", `csrf=${token}&action=blueprint-next`);
    seamPage = await request(port, "GET", "/approve");
    const second = firstTransition(seamPage.body, "shop-visit");
    await request(
      port,
      "POST",
      "/approve",
      `csrf=${token}&action=transition-approve&from=shop&to=visit&candidate=${encodeURIComponent(second)}`,
    );
  }
  const built = await request(port, "POST", "/approve", `csrf=${token}&action=blueprint-build`);
  assert.equal(built.status, 303, built.body);
  const sample = guidedSampleDir();
  const ready = await waitFor(() => existsSync(path.join(sample, "dist", "index.html")));
  assert.equal(ready, true);
  return { token };
}

test("a guided sample click-to-edit changes the headline and keeps it", async () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "hh-guided-edit-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  const dir = seedGuidedSampleWorkspace();
  try {
    writeGuidedSampleSite(dir);
    bindGuidedSampleBuild(dir);
    setElementEditRepairHook(null);
    setElementEditGateHook(async () => undefined);
    const before = readFileSync(path.join(dir, "dist", "index.html"), "utf8");
    assert.match(before, /Mostly Towels/);
    const recorded = recordElementEdit(dir, {
      route: "/",
      selector: "h1",
      tagName: "h1",
      textSnippet: "Mostly Towels",
      outerHtmlSnippet: "<h1>Mostly Towels</h1>",
      sectionId: "hero",
      boundingBox: { x: 0, y: 0, width: 120, height: 40 },
      instruction: "Make the headline say Mostly Dry Towels.",
    });
    const result = await runElementEdit(dir, recorded.id);
    assert.equal(result.status, "applied", result.reason);
    const html = readFileSync(path.join(dir, "dist", "index.html"), "utf8");
    assert.match(html, /Mostly Dry Towels/);
    writeGuidedSampleSite(dir);
    assert.match(readFileSync(path.join(dir, "dist", "index.html"), "utf8"), /Mostly Dry Towels/);
  } finally {
    setProjectBuildRunner(dir, null);
    setElementEditGateHook(null);
    setElementEditRepairHook(null);
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    removeTempDir(sandbox);
  }
});

function candidates(html: string, section: string): string[] {
  const block = html.split(`data-scene-section="${section}"`)[1]?.split("</article>")[0] ?? "";
  return [...block.matchAll(/data-scene-option="([^"]+)"/g)].map((item) => item[1] ?? "");
}

function snapshotTree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const stack = [root];
  while (stack.length > 0) {
    const current = stack.pop() ?? "";
    let names: string[] = [];
    try {
      names = readdirSync(current);
    } catch {
      continue;
    }
    for (const name of names) {
      const abs = path.join(current, name);
      const rel = path.relative(root, abs).replaceAll("\\", "/");
      try {
        if (statSync(abs).isDirectory()) stack.push(abs);
        else out[rel] = readFileSync(abs).toString("base64");
      } catch {
        // Skip unreadable entries.
      }
    }
  }
  return out;
}
