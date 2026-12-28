/**
 * Spec 022. The Mostly Towels guided sample stays local, isolated, and $0.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  approveScene,
  approveTransition,
  designLockMatches,
  designReadyForBuild,
  readBlueprints,
  renderSiteBrief,
} from "@hitchhiker/engine";
import {
  GUIDED_SAMPLE_LABEL,
  GUIDED_SAMPLE_MODE,
  drawGuidedSampleScenes,
  drawGuidedSampleTransitions,
  guidedBrief,
  guidedSampleDir,
  isGuidedSampleProject,
  seedGuidedSampleWorkspace,
  tweakGuidedSampleScene,
  writeGuidedCompareArtifacts,
  writeGuidedSampleSite,
} from "../src/guided-sample.ts";
import { renderBlueprintDesk } from "../src/server/blueprint-desk.ts";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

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
    for (const section of doc.sections) {
      if (section.approved === undefined) {
        const pick = section.id === "shop" ? tweaked : (section.candidates[0]?.file ?? "");
        approveScene(dir, section.id, pick);
      }
    }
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
    const heroApproved = readBlueprints(dir).sections[0]?.approved?.file ?? "";
    const heroShot = readFileSync(path.join(dir, "qa", "compare", "002", "hero-desktop-shot.png"));
    assert.equal(heroShot.equals(readFileSync(path.join(dir, heroApproved))), false);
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

function tokenFrom(html: string): string {
  const matched = /name="csrf" value="([^"]+)"/.exec(html);
  assert.ok(matched?.[1], "csrf token");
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
): Promise<{ status: number; body: string; location: string; csp: string }> {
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
          });
        });
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
