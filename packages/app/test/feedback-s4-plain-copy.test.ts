/**
 * Slice S4. Older pages reached from Settings use plain copy.
 * Offline desk only. No live model calls.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { renderApproveCards, renderElevatePickCards } from "../src/brand/approve-cards.ts";
import { EMPTY_BRAND_ACTION, renderEmptyBrand } from "../src/server/card.ts";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { removeTempDir } from "./remove-temp.ts";

process.env.HH_CASSETTE = "replay";
delete process.env.HH_LIVE;

const OLD_COPY = [
  "plate",
  "waiting for a yes",
  "print the kit",
  "for a yes",
  "after a yes",
] as const;

const SETTINGS_PAGES = [
  "/settings",
  "/gates",
  "/context",
  "/brand",
  "/approve",
  "/approve/picks",
  "/hh-dashboard",
  "/gallery",
  "/motion",
  "/tools",
] as const;

const CONTRACTION =
  /\b(?:it's|don't|can't|won't|you're|we're|they're|isn't|aren't|wasn't|weren't|hasn't|haven't|hadn't|doesn't|didn't|couldn't|shouldn't|wouldn't|that's|there's|here's|let's)\b/i;

function tempProject(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-s4-plain-copy-"));
}

async function withDesk(run: (handle: ServerHandle) => Promise<void>): Promise<void> {
  const dir = tempProject();
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({
      projectDir: dir,
      open: false,
      turnHandler: async () => ({ next: null, events: [] }),
      spawn() {
        throw new Error("browser spawn was not expected");
      },
    });
    await run(handle);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
}

function visibleText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function primaryHref(html: string): string {
  const match = /<a\b[^>]*class="[^"]*\bhh-btn--primary\b[^"]*"[^>]*>/.exec(html);
  assert.ok(match, "primary action");
  const href = /href="([^"]*)"/.exec(match[0]);
  return href?.[1] ?? "";
}

function assertPlainCopy(label: string, text: string): void {
  const lower = text.toLowerCase();
  for (const phrase of OLD_COPY) {
    assert.equal(lower.includes(phrase), false, `${label} still says "${phrase}"`);
  }
  const withoutPanic = text.replaceAll("DON'T PANIC", " ").replaceAll("Don't Panic", " ");
  assert.equal(CONTRACTION.test(withoutPanic), false, `${label} uses a contraction`);
}

test("approval cards and the empty brand kit use plain copy", () => {
  const cards = renderApproveCards([]);
  const picks = renderElevatePickCards([]);
  const brand = renderEmptyBrand("Q-01");
  assert.match(cards, /Nothing needs your approval right now/);
  assert.match(picks, /Nothing needs your approval right now/);
  assert.match(brand, /Your brand kit appears here after the brand step/);
  assert.match(brand, new RegExp(`>${EMPTY_BRAND_ACTION}</a>`));
  assert.equal(EMPTY_BRAND_ACTION, "Back to the chat");
  assert.match(brand, /class="hh-btn hh-btn--primary" href="\/"/);
  assertPlainCopy("approve cards", visibleText(cards));
  assertPlainCopy("pick cards", visibleText(picks));
  assertPlainCopy("empty brand", visibleText(brand));
});

test("/approve and /brand drop the old empty-state wording", async () => {
  await withDesk(async (handle) => {
    const approve = await (await fetch(new URL("/approve", handle.url))).text();
    const brand = await (await fetch(new URL("/brand", handle.url))).text();
    assertPlainCopy("/approve html", approve);
    assertPlainCopy("/brand html", brand);
    assert.match(approve, /Nothing needs your approval right now/);
    assert.match(approve, /A brief or a prompt appears here when it is ready for a decision/);
    assert.match(brand, /Your brand kit appears here after the brand step/);
    assert.match(brand, /Back to the chat/);
    assert.equal(approve.toLowerCase().includes("plate"), false);
    assert.equal(brand.toLowerCase().includes("plate"), false);
    assert.equal(approve.toLowerCase().includes("waiting for a yes"), false);
    assert.equal(brand.toLowerCase().includes("waiting for a yes"), false);
    assert.equal(approve.toLowerCase().includes("print the kit"), false);
    assert.equal(brand.toLowerCase().includes("print the kit"), false);
  });
});

test("Back to the chat on /brand opens the chat", async () => {
  await withDesk(async (handle) => {
    const brand = await (await fetch(new URL("/brand", handle.url))).text();
    const href = primaryHref(brand);
    assert.equal(href, "/");
    assert.match(brand, />Back to the chat</);
    const chat = await fetch(new URL(href, handle.url));
    const html = await chat.text();
    assert.equal(chat.status, 200);
    assert.match(html, /data-chat-shell/);
    assert.match(html, /data-interview/);
  });
});

test("pages linked from Settings drop the same old wording", async () => {
  await withDesk(async (handle) => {
    for (const pathname of SETTINGS_PAGES) {
      const response = await fetch(new URL(pathname, handle.url));
      const html = await response.text();
      assert.equal(response.status, 200, pathname);
      assertPlainCopy(pathname, visibleText(html));
    }
  });
});
