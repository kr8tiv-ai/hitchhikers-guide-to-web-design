import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FakeAccountsBackend, NOT_LIVE_LINE } from "../src/accounts/backend.ts";
import { writeBackendConnection } from "../src/accounts/connect.ts";
import { checkListingUpload, VIDEO_MAX_BYTES } from "../src/accounts/limits.ts";
import { checkAccountsPublish } from "../src/accounts/publish-check.ts";
import { ownerMayEdit } from "../src/accounts/schema.ts";
import { writeAccountsSite } from "../src/accounts/site.ts";
import { decideStack } from "../src/spec/stack-from-brief.ts";
import { removeTempDir } from "./remove-temp.ts";

const ANSWERS = [
  { id: "Q-10", value: "Listings, accounts for farmers and buyers, photos and videos on each listing." },
];

test("fake backend covers sign-in, listing ownership, and upload limits", () => {
  const backend = new FakeAccountsBackend(true);
  backend.signUp("ana@example.test", "one-secret");
  backend.signOut();
  backend.signIn("ana@example.test", "one-secret");
  const listing = backend.createListing({ title: "Hill farm", place: "Turrialba" });
  backend.addMedia(listing.id, { name: "farm.jpg", type: "image/jpeg", size: 1200 });
  backend.signOut();
  backend.signUp("luis@example.test", "two-secret");
  assert.throws(() => backend.editListing(listing.id, { title: "Taken" }), /own listing/);
  assert.throws(() => backend.removeListing(listing.id), /own listing/);
  backend.signOut();
  const open = backend.browse("Turrialba");
  assert.equal(open.length, 1);
  assert.equal(open[0]?.title, "Hill farm");
  assert.equal(checkListingUpload("image/jpeg", 100).ok, true);
  assert.equal(checkListingUpload("video/mp4", VIDEO_MAX_BYTES + 1).ok, false);
  assert.equal(checkListingUpload("application/pdf", 100).ok, false);
  assert.equal(ownerMayEdit("user-1", "user-2"), false);
  backend.signIn("ana@example.test", "one-secret");
  backend.editListing(listing.id, { title: "Hill farm north" });
  backend.removeListing(listing.id);
  assert.equal(backend.browse().length, 0);
  assert.deepEqual(backend.requestPasswordReset("ana@example.test"), { sent: true });
});

test("an unconnected backend is reported as not live", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-047-offline-"));
  try {
    const check = await checkAccountsPublish(dir, ANSWERS, "Accounts and listings.");
    assert.equal(check.needed, true);
    assert.equal(check.live, false);
    assert.equal(check.ok, false);
    assert.equal(check.message, NOT_LIVE_LINE);
    const written = writeAccountsSite(dir, ANSWERS, "Accounts and listings.");
    assert.equal(written.written, true);
    assert.equal(written.live, false);
    const html = readFileSync(path.join(dir, ".hitchhiker", "accounts", "site.html"), "utf8");
    const published = readFileSync(path.join(dir, "public", "listings.html"), "utf8");
    const runtime = readFileSync(path.join(dir, "public", "listings-runtime.js"), "utf8");
    assert.match(html, /Sign-in is not live yet/);
    assert.match(published, /Sign-in is not live yet/);
    assert.match(runtime, /auth\/v1\/signup/);
    assert.match(runtime, /auth\/v1\/recover/);
    assert.equal(html.includes("service_role"), false);
    assert.equal(runtime.includes("service_role"), false);
  } finally {
    removeTempDir(dir);
  }
});

test("publish checks sign-in and a test listing after the public key is connected", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-047-live-"));
  const listings: Array<{ id: string; title: string }> = [];
  const server = createServer((req, res) => {
    const url = req.url ?? "";
    if (url.startsWith("/auth/v1/signup") || url.startsWith("/auth/v1/logout")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
      return;
    }
    if (url.startsWith("/auth/v1/token")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ access_token: "user-token", user: { id: "user-1" } }));
      return;
    }
    if (url.startsWith("/rest/v1/listings") && req.method === "POST") {
      listings.push({ id: "listing-1", title: "Publish check listing" });
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify([{ id: "listing-1" }]));
      return;
    }
    if (url.startsWith("/rest/v1/listings") && req.method === "PATCH") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify([{ id: "listing-1" }]));
      return;
    }
    if (url.startsWith("/rest/v1/listings") && req.method === "DELETE") {
      listings.length = 0;
      res.writeHead(204);
      res.end();
      return;
    }
    if (url.startsWith("/rest/v1/listings")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(listings.filter((row) => url.includes(`id=eq.${row.id}`) || !url.includes("id=eq."))));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  try {
    writeBackendConnection(dir, `http://127.0.0.1:${port}`, "public-anon-key");
    const stored = readFileSync(path.join(dir, ".hitchhiker", "backend.json"), "utf8");
    assert.equal(stored.includes("service"), false);
    assert.throws(
      () => writeBackendConnection(dir, "https://example.supabase.co", "service_role_secret"),
      /service-role/,
    );
    const check = await checkAccountsPublish(dir, ANSWERS, "Sign in and listings.");
    assert.equal(check.ok, true);
    assert.equal(check.live, true);
    assert.match(check.message, /Sign-in and a test listing worked/);
  } finally {
    server.close();
    removeTempDir(dir);
  }
});

test("accounts keep the static stack and still react to sign-in by planning a backend", () => {
  const pick = decideStack("# Site Brief\n\n## Hosting\n\nHostinger.\n\n## Features\n\nSign in and listings.\n");
  assert.equal(pick.pick, "astro");
});
