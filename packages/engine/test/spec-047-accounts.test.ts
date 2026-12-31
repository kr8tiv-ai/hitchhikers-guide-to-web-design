import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FakeAccountsBackend, NOT_LIVE_LINE } from "../src/accounts/backend.ts";
import { writeBackendConnection } from "../src/accounts/connect.ts";
import { checkListingUpload, VIDEO_MAX_BYTES } from "../src/accounts/limits.ts";
import { checkAccountsPublish } from "../src/accounts/publish-check.ts";
import { LISTINGS_SCHEMA_SQL, ownerMayEdit } from "../src/accounts/schema.ts";
import { writeAccountsSite } from "../src/accounts/site.ts";
import { decideStack } from "../src/spec/stack-from-brief.ts";
import { removeTempDir } from "./remove-temp.ts";

const ANSWERS = [
  { id: "Q-10", value: "Listings, accounts for farmers and buyers, photos and videos on each listing." },
];

test("the generated schema binds writes to the parent owner and keys retries per owner and path", () => {
  const policy = LISTINGS_SCHEMA_SQL.split("create policy listing_media_owner_write on listing_media")[1]?.split(";")[0] ?? "";
  const [before, after] = policy.split("with check");
  for (const clause of [before, after]) {
    assert.match(clause ?? "", /auth\.uid\(\) = owner/);
    assert.match(clause ?? "", /listings\.id = listing_media\.listing_id and listings\.owner = auth\.uid\(\)/);
  }
  assert.match(LISTINGS_SCHEMA_SQL, /create unique index .* on listings \(owner, submission_id\)/);
  assert.match(LISTINGS_SCHEMA_SQL, /create unique index .* on listing_media \(listing_id, path\)/);
});

test("listing storage keeps drafts private on initial setup and schema upgrades", () => {
  assert.match(LISTINGS_SCHEMA_SQL, /'listing-media', 'listing-media', false/);
  assert.match(LISTINGS_SCHEMA_SQL, /on conflict \(id\) do update set public = false/);
  const policy = LISTINGS_SCHEMA_SQL.split("create policy listing_media_public_objects on storage.objects")[1]?.split(";")[0] ?? "";
  assert.match(policy, /l\.published = true and m\.path = storage\.objects\.name/);
  assert.match(policy, /l\.id = m\.listing_id and l\.owner = m\.owner/);
  assert.match(policy, /m\.owner::text = .*\[1\]/);
  assert.match(policy, /m\.listing_id::text = .*\[2\]/);
});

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
  assert.throws(() => backend.addMedia(listing.id, { name: "crop.jpg", type: "image/jpeg", size: 40 }), /own listing/);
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
    assert.match(html, /Sign-in is not connected yet/);
    assert.match(published, /Sign-in is not connected yet/);
    assert.equal(html.includes("The connected service is saved"), false);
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
    const serviceJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url")}.sig`;
    assert.throws(
      () => writeBackendConnection(dir, "https://example.supabase.co", serviceJwt),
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

test("listings join the designed site and a connection bakes live into that output page", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-047-designed-"));
  try {
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    writeFileSync(
      path.join(dir, "dist", "site.css"),
      "body{font-family:Georgia,serif;background:#f4efe6;color:#1b1b1b} header{padding:16px}",
      "utf8",
    );
    writeFileSync(
      path.join(dir, "dist", "index.html"),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Finca Directa</title><link rel="stylesheet" href="site.css"><style>header strong{letter-spacing:.04em}</style></head><body data-site="farm"><header><strong>Finca Directa</strong></header><main><h1>Find farmland</h1></main></body></html>`,
      "utf8",
    );
    const written = writeAccountsSite(dir, ANSWERS, "Accounts and listings.");
    assert.equal(written.written, true);
    assert.equal(written.live, false);
    const designed = readFileSync(path.join(dir, "dist", "listings.html"), "utf8");
    const designedCss = readFileSync(path.join(dir, "dist", "listings.css"), "utf8");
    const published = readFileSync(path.join(dir, "public", "listings.html"), "utf8");
    assert.match(designed, /href="site\.css"/);
    assert.match(designed, /<header><strong>Finca Directa<\/strong><\/header>/);
    assert.match(designedCss, /letter-spacing:\.04em/);
    assert.match(designed, /data-listings-page/);
    assert.match(designed, /<body data-site="farm">/);
    assert.match(designed, /"live":false/);
    assert.equal(designedCss.includes("background: #fff"), false);
    assert.equal(designed.includes("The connected service is saved"), false);
    assert.match(published, /Sign-in is not connected yet/);
    writeBackendConnection(dir, "https://example.supabase.co", "public-anon-key");
    const liveDesigned = readFileSync(path.join(dir, "dist", "listings.html"), "utf8");
    const livePublic = readFileSync(path.join(dir, "public", "listings.html"), "utf8");
    assert.match(liveDesigned, /"live":true/);
    assert.match(liveDesigned, /href="site\.css"/);
    assert.match(liveDesigned, /Finca Directa/);
    assert.match(livePublic, /"live":true/);
  } finally {
    removeTempDir(dir);
  }
});
