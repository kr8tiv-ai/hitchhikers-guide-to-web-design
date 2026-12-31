/**
 * V1 review section 5. Scope, connection rewrite, draft publish, and the
 * publish probe. These checks fail on the old whole-answer regexes and
 * title-matched cleanup.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FakeAccountsBackend } from "../src/accounts/backend.ts";
import { writeBackendConnection } from "../src/accounts/connect.ts";
import { checkAccountsPublish } from "../src/accounts/publish-check.ts";
import { writeAccountsSite } from "../src/accounts/site.ts";
import { accountsScopeFromAnswers, featuresWithAccounts } from "../src/guide/accounts-scope.ts";
import { draftBriefPlan } from "../src/guide/site-build.ts";
import { removeTempDir } from "./remove-temp.ts";

test("no listings stays out of accounts scope and sign up brings accounts in", () => {
  const none = accountsScopeFromAnswers([{ id: "Q-10", value: "No listings" }]);
  assert.equal(none.needed, false);
  assert.equal(none.listings, false);
  assert.equal(featuresWithAccounts("No listings").includes("Accounts and listings are in scope."), false);

  const signUp = accountsScopeFromAnswers([{ id: "Q-10", value: "Let visitors sign up" }]);
  assert.equal(signUp.needed, true);
  assert.equal(signUp.accounts, true);

  const catalog = accountsScopeFromAnswers([{ id: "Q-10", value: "A catalog visitors can browse. No accounts." }]);
  assert.equal(catalog.needed, false);
  assert.equal(catalog.staticListings, true);
  assert.equal(catalog.managedListings, false);

  const managed = accountsScopeFromAnswers([
    { id: "Q-10", value: "Listings, accounts for farmers and buyers, photos and videos on each listing." },
  ]);
  assert.equal(managed.needed, true);
  assert.equal(managed.managedListings, true);
  assert.equal(managed.listedSubject.includes("land"), false);
});

test("a newsletter form needs no accounts backend, even when mentioned in the brief", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-newsletter-"));
  try {
    const answer = "A portfolio with a newsletter sign-up form.";
    const rows = [{ id: "Q-10", value: answer }];
    assert.equal(featuresWithAccounts(answer), answer);
    const result = await checkAccountsPublish(dir, rows, "Sign up for our newsletter", undefined, async () => {
      throw new Error("A static site should not contact a backend.");
    });
    assert.equal(result.needed, false);
    assert.equal(result.ok, true);
    assert.equal(accountsScopeFromAnswers([{ id: "Q-10", value: answer + " Members also log in." }]).needed, true);
  } finally {
    removeTempDir(dir);
  }
});

test("saving a backend connection rewrites the listings page", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-047-connect-"));
  try {
    const answers = [{ id: "Q-10", value: "Listings and accounts for farmers." }];
    writeAccountsSite(dir, answers, "Listings and accounts.");
    const before = readFileSync(path.join(dir, "public", "listings.html"), "utf8");
    assert.match(before, /"live":false/);
    writeBackendConnection(dir, "https://example.supabase.co", "public-anon-key");
    const after = readFileSync(path.join(dir, "public", "listings.html"), "utf8");
    assert.match(after, /"live":true/);
    assert.match(after, /https:\/\/example\.supabase\.co/);
    assert.match(after, /public-anon-key/);
    assert.match(after, /disabled/);
  } finally {
    removeTempDir(dir);
  }
});

test("an existing prompt plan rewrites listings after the backend is connected", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-047-rebuild-"));
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify({ answers: [{ id: "Q-10", value: "Listings and accounts for farmers." }] })}\n`,
    );
    const brief = "# Site Brief\n\n## Features\n\nListings and accounts for farmers.\n";
    await draftBriefPlan(dir, brief);
    writeBackendConnection(dir, "https://example.supabase.co", "public-anon-key");
    writeFileSync(
      path.join(dir, "public", "listings.html"),
      readFileSync(path.join(dir, "public", "listings.html"), "utf8").replace('"live":true', '"live":false'),
    );
    await draftBriefPlan(dir, brief);
    const html = readFileSync(path.join(dir, "public", "listings.html"), "utf8");
    assert.match(html, /"live":true/);
  } finally {
    removeTempDir(dir);
  }
});

test("farmer, second account, and visitor complete one listing without a duplicate retry", () => {
  const backend = new FakeAccountsBackend(true);
  backend.signUp("farmer@example.test", "one-secret");
  const draft = backend.createListing({
    title: "Hill farm",
    body: "Goats and coffee.",
    place: "Turrialba",
    published: false,
    submissionId: "op-1",
  });
  assert.equal(backend.browse().length, 0);
  backend.addMedia(draft.id, { name: "farm.jpg", type: "image/jpeg", size: 1200 });
  const retry = backend.createListing({
    title: "Hill farm",
    published: false,
    submissionId: "op-1",
  });
  assert.equal(retry.id, draft.id);
  backend.publishListing(draft.id);
  backend.editListing(draft.id, { title: "Hill farm north" });
  backend.signOut();
  backend.signIn("farmer@example.test", "one-secret");
  const again = backend.listingById(draft.id);
  assert.equal(again?.title, "Hill farm north");
  backend.signOut();

  const visitor = backend.browse("Turrialba");
  assert.equal(visitor.length, 1);
  assert.equal(visitor[0]?.body, "Goats and coffee.");
  assert.equal(visitor[0]?.media[0]?.name, "farm.jpg");

  backend.signUp("buyer@example.test", "two-secret");
  assert.throws(() => backend.editListing(draft.id, { title: "Taken" }), /own listing/);
  backend.signOut();
  backend.signIn("farmer@example.test", "one-secret");
  backend.removeListing(draft.id);
  backend.signOut();
  assert.equal(backend.browse().length, 0);
});

test("publish check matches the new listing id and reports a failed delete", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-047-probe-"));
  const listings: Array<{ id: string; title: string; published: boolean }> = [
    { id: "old-listing", title: "Publish check listing", published: true },
  ];
  const anonKey = "public-anon-key";
  const signupHeaders: Array<{ apikey: unknown; authorization: unknown }> = [];
  let deleteOk = true;
  const server = createServer((req, res) => {
    const url = req.url ?? "";
    if (url.startsWith("/auth/v1/signup")) {
      signupHeaders.push({ apikey: req.headers.apikey, authorization: req.headers.authorization });
    }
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
      listings.push({ id: "listing-new", title: "Publish check fresh", published: false });
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify([{ id: "listing-new" }]));
      return;
    }
    if (url.startsWith("/rest/v1/listings") && req.method === "PATCH") {
      const row = listings.find((item) => item.id === "listing-new");
      if (row) row.published = true;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify([{ id: "listing-new" }]));
      return;
    }
    if (url.startsWith("/rest/v1/listings") && req.method === "DELETE") {
      if (!deleteOk) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "delete failed" }));
        return;
      }
      const index = listings.findIndex((item) => item.id === "listing-new");
      if (index >= 0) listings.splice(index, 1);
      res.writeHead(204);
      res.end();
      return;
    }
    if (url.startsWith("/rest/v1/listings")) {
      const id = /id=eq\.([^&]+)/.exec(url)?.[1] ?? "";
      const rows = listings.filter((row) => row.published && (id === "" || row.id === decodeURIComponent(id)));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(rows));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  try {
    writeBackendConnection(dir, `http://127.0.0.1:${port}`, anonKey);
    const answers = [{ id: "Q-10", value: "Listings and accounts for farmers." }];
    const check = () => checkAccountsPublish(dir, answers, "Listings and accounts.", undefined, fetch, {});
    const ok = await check();
    assert.equal(ok.ok, true);
    assert.deepEqual(signupHeaders, [{ apikey: anonKey, authorization: `Bearer ${anonKey}` }]);
    assert.equal(listings.some((row) => row.id === "listing-new"), false);
    assert.equal(listings.some((row) => row.id === "old-listing"), true);

    deleteOk = false;
    const failed = await check();
    assert.equal(failed.ok, false);
    assert.match(failed.message, /could not be removed/);
  } finally {
    server.close();
    removeTempDir(dir);
  }
});

test("a confirmed test account can publish twice without new signups and only on its configured backend", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-047-verified-"));
  const answers = [{ id: "Q-10", value: "Accounts and listings" }];
  const origin = "https://listings.example.test";
  const publishableKey = "sb_publishable_test";
  const env = {
    HH_PUBLISH_CHECK_URL: origin + "/",
    HH_PUBLISH_CHECK_EMAIL: "review@example.test",
    HH_PUBLISH_CHECK_PASSWORD: "fixture-only",
  };
  const requests: string[] = [];
  const requestHeaders: Array<{ apikey: string | null; authorization: string | null }> = [];
  const bodies: unknown[] = [];
  const redirects: Array<RequestRedirect | undefined> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    requests.push(method + " " + url.pathname);
    const headers = new Headers(init?.headers);
    requestHeaders.push({ apikey: headers.get("apikey"), authorization: headers.get("authorization") });
    if (url.pathname === "/auth/v1/token") {
      bodies.push(JSON.parse(String(init?.body)));
      redirects.push(init?.redirect);
      return Response.json({ access_token: "test-session", user: { id: "owner" } });
    }
    if (url.pathname === "/rest/v1/listings") return Response.json([{ id: "check-id" }]);
    if (url.pathname === "/auth/v1/logout") return new Response(null, { status: 204 });
    return new Response(null, { status: 400 });
  };
  try {
    writeBackendConnection(dir, origin, publishableKey);
    const check = () => checkAccountsPublish(dir, answers, "", undefined, fakeFetch, env);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await check();
      assert.equal(result.ok, true, result.message);
    }
    const sequence = ["POST /auth/v1/token", "POST /rest/v1/listings", "PATCH /rest/v1/listings",
      "GET /rest/v1/listings", "DELETE /rest/v1/listings", "POST /auth/v1/logout"];
    assert.deepEqual(requests, [...sequence, ...sequence]);
    const anonymous = { apikey: publishableKey, authorization: null };
    const authenticated = { apikey: publishableKey, authorization: "Bearer test-session" };
    const expectedHeaders = [anonymous, authenticated, authenticated, anonymous, authenticated, authenticated];
    assert.deepEqual(requestHeaders, [...expectedHeaders, ...expectedHeaders]);
    assert.deepEqual(redirects, ["error", "error"]);
    assert.deepEqual(bodies[0], { email: env.HH_PUBLISH_CHECK_EMAIL, password: env.HH_PUBLISH_CHECK_PASSWORD });
    assert.equal(readFileSync(path.join(dir, ".hitchhiker", "backend.json"), "utf8").includes(env.HH_PUBLISH_CHECK_PASSWORD), false);
    writeBackendConnection(dir, "https://another.example.test", publishableKey);
    const mismatch = await check();
    assert.equal(mismatch.ok, false);
    assert.ok(!mismatch.message.includes(env.HH_PUBLISH_CHECK_PASSWORD));
    assert.equal(requests.length, 12);
  } finally {
    removeTempDir(dir);
  }
});

test("publish check reports email confirmation and still tries cleanup after a browse failure", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-047-confirm-"));
  let deleted = 0;
  const server = createServer((req, res) => {
    const url = req.url ?? "";
    if (url.startsWith("/auth/v1/signup")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ confirmation_sent_at: "now" }));
      return;
    }
    if (url.startsWith("/auth/v1/token")) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error_description: "Email not confirmed" }));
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
    const check = await checkAccountsPublish(
      dir,
      [{ id: "Q-10", value: "Listings and accounts for farmers." }],
      "Listings and accounts.",
    );
    assert.equal(check.ok, false);
    assert.match(check.message, /Confirm the email/);
  } finally {
    server.close();
    removeTempDir(dir);
  }

  const browseDir = mkdtempSync(path.join(tmpdir(), "hh-047-browse-"));
  const browseServer = createServer((req, res) => {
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
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify([{ id: "listing-browse" }]));
      return;
    }
    if (url.startsWith("/rest/v1/listings") && req.method === "PATCH") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("[]");
      return;
    }
    if (url.startsWith("/rest/v1/listings") && req.method === "DELETE") {
      deleted += 1;
      res.writeHead(204);
      res.end();
      return;
    }
    if (url.startsWith("/rest/v1/listings")) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "browse failed" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => browseServer.listen(0, "127.0.0.1", resolve));
  const browseAddress = browseServer.address();
  const browsePort = typeof browseAddress === "object" && browseAddress !== null ? browseAddress.port : 0;
  try {
    writeBackendConnection(browseDir, `http://127.0.0.1:${browsePort}`, "public-anon-key");
    const check = await checkAccountsPublish(
      browseDir,
      [{ id: "Q-10", value: "Listings and accounts for farmers." }],
      "Listings and accounts.",
    );
    assert.equal(check.ok, false);
    assert.equal(deleted, 1);
  } finally {
    browseServer.close();
    removeTempDir(browseDir);
  }
});
