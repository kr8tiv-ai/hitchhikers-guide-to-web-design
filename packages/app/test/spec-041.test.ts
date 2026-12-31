/**
 * Spec 041. Chat UI, one next step, and back to edit.
 * Offline desk only. No live Grok, no paid voice, no publish.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";
import { settleRaw } from "./settle-guide-job.ts";

process.env.HH_CASSETTE = "replay";
delete process.env.HH_LIVE;

const here = path.dirname(fileURLToPath(import.meta.url));

function raw(
  port: number,
  method: string,
  pathname: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<{ status: number; body: string; location: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: "127.0.0.1", port, path: pathname, method, headers: { host: `127.0.0.1:${port}`, ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            location: String(res.headers.location ?? ""),
          });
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

async function withDesk(run: (handle: ServerHandle, dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-041-"));
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false });
    await run(handle, dir);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
}

test("the desk is a chat with answers, steps, and a microphone composer", async () => {
  await withDesk(async (handle) => {
    const page = await raw(handle.port, "GET", "/");
    assert.equal(page.status, 200);
    assert.match(page.body, /data-chat-shell/);
    assert.match(page.body, /data-answers-list/);
    assert.match(page.body, /Your answers/);
    assert.match(page.body, /data-step-bar/);
    assert.match(page.body, /Your project/);
    assert.match(page.body, /data-chat-composer/);
    assert.match(page.body, /data-action="talk"|aria-label="[^"]*[Mm]icrophone/);
    assert.match(page.body, /data-interview-part/);
    assert.match(page.body, /Part 1 of 6/);
    assert.equal(page.body.includes("data-splash"), false);
    assert.equal(page.body.includes("Enter the Guide"), false);
    assert.equal(page.body.includes("Babel Fish"), false);
    assert.equal(page.body.includes("Improbability Drive"), false);
  });
});

test("every earlier answer has Edit, and changing one marks later steps for review", async () => {
  await withDesk(async (handle, dir) => {
    const page = await raw(handle.port, "GET", "/");
    const token = tokenFrom(page.body);
    const first = await settleRaw(
      handle.port,
      await raw(
        handle.port,
        "POST",
        "/api/answer",
        { "content-type": "application/json", "x-hh-csrf": token },
        JSON.stringify({ questionId: "Q-01", text: "Finca Directa" }),
      ),
    );
    assert.equal(first.status, 200, first.body);
    const second = await settleRaw(
      handle.port,
      await raw(
        handle.port,
        "POST",
        "/api/answer",
        { "content-type": "application/json", "x-hh-csrf": token },
        JSON.stringify({ questionId: "Q-02", text: "Farmland listings in Costa Rica for local farmers and expats." }),
      ),
    );
    assert.equal(second.status, 200, second.body);
    const desk = await raw(handle.port, "GET", "/");
    assert.match(desk.body, /data-answers-list/);
    assert.match(desk.body, /Finca Directa/);
    assert.match(desk.body, /data-edit="Q-01"/);
    assert.match(desk.body, />Edit</);
    const edited = await settleRaw(
      handle.port,
      await raw(
        handle.port,
        "POST",
        "/api/answer",
        { "content-type": "application/json", "x-hh-csrf": token },
        JSON.stringify({ questionId: "Q-01", text: "Finca Directa Market" }),
      ),
    );
    assert.equal(edited.status, 200, edited.body);
    const after = await raw(handle.port, "GET", "/");
    assert.match(after.body, /Finca Directa Market/);
    assert.match(after.body, /data-answer-review/);
    assert.match(after.body, /later answer may need a look/i);
    const review = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "answer-review.json"), "utf8")) as {
      changedId: string;
      ids: string[];
    };
    assert.equal(review.changedId, "Q-01");
    assert.ok(review.ids.length > 0);
  });
});

test("added links show Added and the project summary is one card with Edit", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-041-summary-"));
  let handle: ServerHandle | undefined;
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    const answers = [
      ["Q-01", "Finca Directa"],
      ["Q-01a", "Use the name already given."],
      ["Q-02", "Farmland listings in Costa Rica"],
      ["Q-03", "A first site for this project."],
      ["Q-03a", "No earlier site."],
      ["Q-04", "tabacon.com, artvillas.com, dirt.baby"],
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
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify({ version: 1, answers, cursor: answers.length, pushedIds: [] }, null, 2)}\n`,
      "utf8",
    );
    handle = await startServer({ projectDir: dir, open: false });
    const page = await raw(handle.port, "GET", "/");
    assert.match(page.body, /data-interview-summary|data-project-summary/);
    assert.match(page.body, /data-chat-shell/);
    assert.match(page.body, /Do you like this one or this one\?/);
    assert.doesNotMatch(page.body, /data-action="draft-brief"/);
    assert.doesNotMatch(page.body, /data-chat-next[^>]*href="\/approve"/);
    assert.match(page.body, /data-summary-edit|Edit/);
    const card = readFileSync(path.join(here, "../src/card.ts"), "utf8");
    assert.match(card, /Added/);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("a built site shows the preview actions and Publish site leads to a host confirmation", async () => {
  await withDesk(async (handle, dir) => {
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    writeFileSync(path.join(dir, "dist", "index.html"), "<!doctype html><title>Site</title><h1>Farmland</h1>\n", "utf8");
    const home = await raw(handle.port, "GET", "/");
    assert.match(home.body, /data-live-preview|data-built-site/);
    assert.match(home.body, /data-live-preview-panel/);
    assert.match(home.body, /data-preview-select/);
    assert.match(home.body, /preview-edit\.js/);
    assert.match(home.body, /Edit this site/);
    assert.doesNotMatch(home.body, /<a\b[^>]*data-edit-site/);
    assert.match(home.body, /Change a section/);
    assert.match(home.body, /Publish site/);
    const approve = await raw(handle.port, "GET", "/approve");
    assert.match(approve.body, /Publish site/);
    assert.equal(approve.body.includes("Yes recorded"), false);
    assert.equal(approve.body.includes("Nothing has been sent"), false);
    const token = tokenFrom(approve.body);
    const posted = await raw(
      handle.port,
      "POST",
      "/approve",
      { "content-type": "application/x-www-form-urlencoded" },
      `csrf=${token}&action=launch`,
    );
    const landed = posted.status === 303 ? await raw(handle.port, "GET", posted.location || "/approve") : posted;
    assert.match(landed.body, /confirm/i);
    assert.match(landed.body, /host/i);
    assert.equal(landed.body.includes("Yes recorded. Nothing has been sent."), false);
    assert.match(landed.body, /Download preview ZIP/);
    const submit = (action: string) => raw(handle.port, "POST", "/approve",
      { "content-type": "application/x-www-form-urlencoded" },
      `csrf=${tokenFrom(landed.body)}&action=${action}&confirmHost=yes`);
    const choice = await submit("publish");
    assert.match(choice.body, /Your site is still local\. Nothing was sent/);
    assert.match(choice.body, /Finish the brief before publishing/);
    writeFileSync(path.join(dir, ".hitchhiker", "private.txt"), "private-project-marker");
    const download = await submit("download-site");
    assert.equal(download.status, 200);
    assert.ok(download.body.startsWith("PK"));
    assert.match(download.body, /index\.html/);
    assert.match(download.body, /Farmland/);
    assert.doesNotMatch(download.body, /private-project-marker|launch-yes/);
    const { markSiteNeedsRebuild } = await import("@hitchhiker/engine");
    markSiteNeedsRebuild(dir);
    assert.equal((await submit("download-site")).status, 409);
  });
});

test("voice settings use a free default and keep paid voice off until opt-in", async () => {
  await withDesk(async (handle, dir) => {
    const html = await raw(handle.port, "GET", "/settings");
    assert.equal(html.status, 200);
    assert.match(html.body, /data-settings="voice"/);
    assert.match(html.body, /name="voice" value="browser" checked|name="voice" value="local" checked/);
    assert.doesNotMatch(html.body, /name="voice" value="xai" checked/);
    assert.equal(html.body.includes("I accept these rates"), false);
    assert.match(html.body, /free/i);
    assert.match(html.body, /paid|cost|billed/i);
    const token = tokenFrom(html.body);
    const refused = await fetch(new URL("/settings", handle.url), {
      method: "POST",
      headers: { "content-type": "application/json", "x-hh-csrf": token },
      body: JSON.stringify({ voice: "xai", model: "grok-4.7", effort: "high", acceptQuote: false }),
    });
    assert.equal(refused.status, 409);
    const { loadConfig } = await import("@hitchhiker/engine");
    assert.notEqual(loadConfig(dir).voiceEngine, "xai");
  });
});

test("signed-out copy offers Connect or Reconnect instead of a terminal login command", async () => {
  const card = readFileSync(path.join(here, "../src/server/card.ts"), "utf8");
  const routes = readFileSync(path.join(here, "../src/server/routes.ts"), "utf8");
  const brief = readFileSync(path.join(here, "../../engine/src/guide/brief-loop.ts"), "utf8");
  for (const source of [card, routes, brief]) {
    assert.equal(/Run grok login/i.test(source), false, "user-facing signed-out copy still names grok login");
  }
  assert.match(card + routes, /Reconnect|Sign in to Grok|Connect/);
});

test("app chrome uses a quiet sans-serif palette and no tan, rust, or serif", () => {
  const tokens = readFileSync(path.join(here, "../src/design/tokens.css"), "utf8");
  const type = readFileSync(path.join(here, "../src/design/type.css"), "utf8");
  const shell = readFileSync(path.join(here, "../src/shell.css"), "utf8");
  const chat = readFileSync(path.join(here, "../src/chat.css"), "utf8");
  for (const css of [tokens, type, shell, chat]) {
    assert.equal(/Literata|serif/i.test(css) && !/sans-serif/i.test(css), false);
    assert.equal(css.includes("#f3ebdd"), false);
    assert.equal(css.includes("#8e2f1a"), false);
  }
  assert.match(type, /sans-serif/);
  assert.doesNotMatch(type, /Literata/);
  assert.match(tokens, /#f6f6f4|#ffffff|#fff\b/);
});

test("reloading an in-progress project opens the saved current step without the splash", async () => {
  await withDesk(async (handle) => {
    const page = await raw(handle.port, "GET", "/");
    const token = tokenFrom(page.body);
    const answered = await settleRaw(
      handle.port,
      await raw(
        handle.port,
        "POST",
        "/api/answer",
        { "content-type": "application/json", "x-hh-csrf": token },
        JSON.stringify({ questionId: "Q-01", text: "Finca Directa" }),
      ),
    );
    assert.equal(answered.status, 200, answered.body);
    const reload = await raw(handle.port, "GET", "/");
    assert.equal(reload.body.includes("data-splash"), false);
    assert.match(reload.body, /data-question-id="Q-02"/);
    assert.match(reload.body, /data-chat-shell/);
    assert.match(reload.body, /Finca Directa/);
  });
});

test("quality checks stay connected to saved reports and settings keep sample, export, and save", async () => {
  await withDesk(async (handle, dir) => {
    const qa = path.join(dir, ".hitchhiker", "qa");
    mkdirSync(qa, { recursive: true });
    writeFileSync(
      path.join(qa, "SITE-DESIGN-GATES.json"),
      `${JSON.stringify({
        hold: true,
        checks: [{ id: "layout", status: "fail", level: "hard", required: true, reason: "The page overflows at 200 percent text size." }],
      })}\n`,
      "utf8",
    );
    const gates = await raw(handle.port, "GET", "/gates");
    assert.equal(gates.status, 200);
    assert.match(gates.body, /overflows at 200 percent/);
    const home = await raw(handle.port, "GET", "/");
    assert.match(home.body, /data-settings-menu|Settings/);
    assert.match(home.body, /Try a sample project|Guided Sample|Mostly Towels/);
    assert.match(home.body, /Download the site|Export/);
    assert.match(home.body, /Save/);
    assert.match(home.body, /href="\/settings"/);
    assert.match(home.body, /href="\/gates"/);
  });
});
