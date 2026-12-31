/**
 * Phase 2. Taste, gallery, logo, and sections run inside the Spec 041 chat.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { deterministicBrief, loadFacts } from "@hitchhiker/engine";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { awaitFlowImagine } from "../src/flow/flow-imagine.ts";
import { removeTempDir } from "./remove-temp.ts";

process.env.HH_CASSETTE = "replay";
delete process.env.HH_LIVE;

const ANSWERS = [
  ["Q-01", "Finca Directa"],
  ["Q-01a", "Use the name already given."],
  ["Q-02", "Farmland listings in Costa Rica"],
  ["Q-03", "A first site for this project."],
  ["Q-03a", "No earlier site."],
  ["Q-04", "I do not have a logo"],
  ["Q-04a", "No logo yet."],
  ["Q-05", "Local farmers and expats"],
  ["Q-05a", "People looking for farmland."],
  ["Q-06", "Browse and contact a seller"],
  ["Q-06a", "Contact a seller."],
  ["Q-07", "A visitor finds land and contacts a seller"],
  ["Q-08", "A calm visit."],
  ["Q-09", "Home, Listings, Contact"],
  ["Q-10", "Listings with photos and video, accounts"],
  ["Q-11", "Accounts for farmers and buyers."],
  ["Q-11a", "Sign in with email."],
  ["Q-12", "English and Spanish"],
  ["Q-12a", "Both languages on every page."],
  ["Q-13", "Photos and video on each listing."],
  ["Q-14", "Calm nature sites."],
  ["Q-14a", "Quiet and spacious."],
  ["Q-15", "Calm, natural, spacious"],
  ["Q-16", "Soft light and open space."],
  ["Q-17", "Warm greens and sand"],
  ["Q-18", "A quiet farm photograph."],
  ["Q-19", "Clean sans letters."],
  ["Q-20", "A simple farm photograph."],
  ["Q-21", "Slow drift"],
  ["Q-22", "Make videos with Grok Imagine"],
  ["Q-22a", "Short clips only."],
  ["Q-23", "A public farm photo."],
  ["Q-24", "Privacy, Terms"],
].map(([id, value]) => ({ id, status: "ANSWERED", value }));

test("the chat walks taste, four gallery sites, logo ideas, and section design", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-chat-flow-"));
  let handle: ServerHandle | undefined;
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify({ version: 1, answers: ANSWERS, cursor: ANSWERS.length, pushedIds: [] }, null, 2)}\n`,
    );
    writePendingBrief(dir);
    handle = await startServer({ projectDir: dir, open: false });
    const first = await get(handle.port, "/");
    assert.equal(first.status, 200);
    assert.match(first.body, /data-chat-shell/);
    assert.match(first.body, /data-step-bar/);
    assert.match(first.body, /Do you like this one or this one\?/);
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "flow.json")), false);
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "design-flow.json")), true);
    assert.equal(first.body.includes("{{csrf}}"), false);
    assert.equal(first.body.includes("{{from}}"), false);
    assert.match(first.body, /name="from" value="\/"/);
    assert.match(first.body, /data-interview-summary|data-project-summary/);
    assert.match(first.body, /data-summary-edit|Edit/);
    assert.equal((first.body.match(/id="hh-taste"[\s\S]*?<img /g) ?? []).length > 0 || first.body.includes("hh-taste__card"), true);
    const token = tokenFrom(first.body);

    await post(handle.port, "/flow/taste", token, "skip");
    const gallery = await get(handle.port, "/");
    assert.match(gallery.body, /data-chat-shell/);
    assert.match(gallery.body, /id="hh-gallery"/);
    assert.equal((gallery.body.match(/class="hh-site"/g) ?? []).length, 4);
    assert.match(gallery.body, /\/gallery-preview\/[a-z0-9-]+\.jpg/);
    assert.equal(gallery.body.includes("hh-site__tile"), false);

    await post(handle.port, "/flow/gallery", token, "skip");
    await get(handle.port, "/");
    await awaitFlowImagine(dir);
    const logo = await get(handle.port, "/");
    assert.match(logo.body, /data-chat-shell/);
    assert.match(logo.body, /three logo ideas/i);
    assert.equal((logo.body.match(/<article class="hh-logo/g) ?? []).length, 3);
    assert.match(logo.body, /\/logo-idea\/logo-1-1\.png/);
    assert.equal(logo.body.includes("{{csrf}}"), false);
    const logoId = /name="value" value="([^"]+)"/.exec(logo.body)?.[1];
    assert.ok(logoId);
    await post(handle.port, "/flow/logo", token, "pick", logoId);
    await post(handle.port, "/flow/logo", token, "save");

    const sections = await get(handle.port, "/");
    assert.match(sections.body, /data-chat-shell/);
    assert.match(sections.body, /Which sections should your site have\?/);
    await post(handle.port, "/flow/sections", token, "design");
    await get(handle.port, "/");
    await awaitFlowImagine(dir);
    const designs = await get(handle.port, "/");
    assert.match(designs.body, /Section 1 of/);
    assert.equal((designs.body.match(/<article class="hh-design/g) ?? []).length, 4);
    assert.match(designs.body, /\/section-design\/opening-1-a\.png/);
    assert.match(designs.body, /Open Edit this design and describe the variation/);
    const option = /name="value" value="([^"]+)"/.exec(designs.body)?.[1];
    assert.ok(option);
    await post(handle.port, "/flow/sections", token, "pick", option);
    for (let step = 0; step < 12; step += 1) {
      await get(handle.port, "/");
      await awaitFlowImagine(dir);
      const page = await get(handle.port, "/");
      if (page.body.includes("Gentle fade") || page.body.includes('data-phase="ready"')) break;
      assert.equal(page.body.includes("Gentle fade"), false);
      const next = /name="action" value="pick"[\s\S]*?name="value" value="([^"]+)"/.exec(page.body)?.[1]
        ?? /name="value" value="([^"]+)"/.exec(page.body)?.[1];
      assert.ok(next);
      await post(handle.port, "/flow/sections", token, "pick", next);
    }
    const transition = await get(handle.port, "/");
    assert.match(transition.body, /Gentle fade/);
    await post(handle.port, "/flow/sections", token, "everywhere", "gentle-fade");
    for (let step = 0; step < 12; step += 1) {
      await get(handle.port, "/");
      await awaitFlowImagine(dir);
      const page = await get(handle.port, "/");
      if (page.body.includes('data-phase="ready"')) break;
      const next = /name="action" value="pick"[\s\S]*?name="value" value="([^"]+)"/.exec(page.body)?.[1]
        ?? /name="value" value="([^"]+)"/.exec(page.body)?.[1];
      assert.ok(next);
      await post(handle.port, "/flow/sections", token, "pick", next);
    }
    const ready = await get(handle.port, "/");
    assert.match(ready.body, /data-phase="ready"/);
    assert.match(ready.body, /Build the site/);
    assert.match(ready.body, /data-chat-shell/);

    const reloaded = await get(handle.port, "/");
    assert.match(reloaded.body, /data-phase="ready"/);
    assert.match(reloaded.body, /Build the site/);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

function writePendingBrief(dir: string): void {
  const draft = deterministicBrief(loadFacts(dir), "en");
  writeFileSync(
    path.join(dir, ".hitchhiker", "brief-pending.json"),
    `${JSON.stringify({ status: "pending", draft, buildStarted: false, planApproved: false, error: "", fallback: true }, null, 2)}\n`,
  );
}

function tokenFrom(html: string): string {
  const matched = /<meta name="hh-csrf" content="([0-9a-f]{64})"/.exec(html);
  assert.ok(matched?.[1]);
  return matched[1];
}

function get(port: number, pathname: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method: "GET" }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}

function post(port: number, pathname: string, csrf: string, action: string, value = ""): Promise<void> {
  const body = new URLSearchParams({ csrf, action, value, from: "/" }).toString();
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: pathname,
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) },
      },
      (res) => {
        res.resume();
        res.on("end", () => {
          if ((res.statusCode ?? 0) >= 400) reject(new Error(`POST ${pathname} failed with ${res.statusCode}`));
          else resolve();
        });
      },
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}
