/**
 * V1 review section 5. Farmer, second account, and visitor use the listings page.
 * An invalid attachment must not create a published row. Retry keeps one public item.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { writeAccountsSite, writeBackendConnection } from "@hitchhiker/engine";
import { renderBackendConnectForm } from "../src/accounts/connect-form.ts";
import { removeTempDir } from "../test/remove-temp.ts";

interface Listing {
  id: string;
  owner: string;
  title: string;
  body: string;
  place: string;
  published: boolean;
  submission_id: string;
}

interface Media {
  listing_id: string;
  owner: string;
  path: string;
  kind: string;
}

test("marketplace save, retry, detail, ownership, and remove work on the listings page", async ({ page }) => {
  test.setTimeout(90_000);
  const backend = mockBackend();
  const backendPort = await listen(backend.server);
  const dir = await mkdtemp(path.join(tmpdir(), "hh-047-market-"));
  try {
    const origin = `http://127.0.0.1:${backendPort}`;
    const publishableKey = "sb_publishable_test";
    writeAccountsSite(dir, [{ id: "Q-10", value: "Listings and accounts for farmers." }], "Listings and accounts.");
    writeBackendConnection(dir, origin, publishableKey);
    const site = servePublic(path.join(dir, "public"));
    const sitePort = await listen(site);
    const browse = page.waitForResponse((res) => res.url().startsWith(origin + "/rest/v1/listings?") && res.request().method() === "GET");
    await page.goto(`http://127.0.0.1:${sitePort}/listings.html`);
    await expect(page.locator("[data-sign-in] button")).toBeEnabled();
    const browseRequest = (await browse).request();
    expect(await browseRequest.headerValue("apikey")).toBe(publishableKey);
    expect(await browseRequest.headerValue("authorization")).toBeNull();

    await page.locator("[data-sign-up] input[name=email]").fill("farmer@example.test");
    await page.locator("[data-sign-up] input[name=password]").fill("one-secret");
    const signup = page.waitForResponse((res) => res.url() === origin + "/auth/v1/signup" && res.request().method() === "POST");
    await page.locator("[data-sign-up] button").click();
    const signupRequest = (await signup).request();
    expect(await signupRequest.headerValue("apikey")).toBe(publishableKey);
    expect(await signupRequest.headerValue("authorization")).toBeNull();
    await page.locator("[data-sign-in] input[name=email]").fill("farmer@example.test");
    await page.locator("[data-sign-in] input[name=password]").fill("one-secret");
    const signIn = page.waitForResponse((res) => res.url().startsWith(origin + "/auth/v1/token?") && res.request().method() === "POST");
    await page.locator("[data-sign-in] button").click();
    const signInRequest = (await signIn).request();
    expect(await signInRequest.headerValue("apikey")).toBe(publishableKey);
    expect(await signInRequest.headerValue("authorization")).toBeNull();
    await expect(page.locator("[data-accounts-status]")).toContainText("Signed in");

    await page.locator("[data-listing] input[name=title]").fill("Hill farm");
    await page.locator("[data-listing] input[name=place]").fill("Turrialba");
    await page.locator("[data-listing] textarea[name=body]").fill("Goats and coffee.");
    await page.locator("[data-listing] input[name=media]").setInputFiles({
      name: "notes.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("not-a-photo"),
    });
    await page.locator("[data-listing] button").click();
    await expect(page.locator("[data-accounts-status]")).toContainText("JPEG, PNG, WebP, GIF, MP4, or WebM");
    expect(backend.listings.filter((row) => row.published).length).toBe(0);
    expect(backend.listings.length).toBe(0);

    backend.failNextUpload = true;
    await page.locator("[data-listing] input[name=media]").setInputFiles({
      name: "farm #1.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("jpeg-bytes"),
    });
    const draft = page.waitForResponse((res) => res.url().startsWith(origin + "/rest/v1/listings?") && res.request().method() === "POST");
    await page.locator("[data-listing] button").click();
    const draftRequest = (await draft).request();
    expect(await draftRequest.headerValue("apikey")).toBe(publishableKey);
    expect(await draftRequest.headerValue("authorization")).toBe("Bearer token-user-1");
    await expect(page.locator("[data-accounts-status]")).toContainText("did not upload");
    expect(backend.listings.filter((row) => row.published).length).toBe(0);

    await page.locator("[data-listing] button").click();
    await expect(page.locator("[data-accounts-status]")).toContainText("Listing saved");
    expect(backend.listings.filter((row) => row.published).length).toBe(1);

    page.once("dialog", (dialog) => dialog.accept("Hill farm north"));
    await page.getByRole("button", { name: "Edit listing" }).click();
    await expect(page.locator("[data-listings]")).toContainText("Hill farm north");

    await page.locator("[data-sign-out]").click();
    await expect(page.locator("[data-owner-action]")).toHaveCount(0);
    await page.locator("[data-sign-in] input[name=email]").fill("farmer@example.test");
    await page.locator("[data-sign-in] input[name=password]").fill("one-secret");
    await page.locator("[data-sign-in] button").click();
    await expect(page.locator("[data-listings]")).toContainText("Hill farm north");

    await page.locator("[data-sign-out]").click();
    await page.reload();
    await page.getByRole("button", { name: /Hill farm north/ }).click();
    await expect(page.locator("[data-listing-body]")).toHaveText("Goats and coffee.");
    await expect(page.locator("[data-listing-photo]")).toBeVisible();
    await expect(page.locator("[data-listing-photo]")).toHaveAttribute("src", /\/farm%20%231\.jpg\?token=fixture$/);
    expect(backend.uploads.has("user-1/listing-1/farm #1.jpg")).toBe(true);

    await page.locator("[data-sign-up] input[name=email]").fill("buyer@example.test");
    await page.locator("[data-sign-up] input[name=password]").fill("two-secret");
    await page.locator("[data-sign-up] button").click();
    await page.locator("[data-sign-in] input[name=email]").fill("buyer@example.test");
    await page.locator("[data-sign-in] input[name=password]").fill("two-secret");
    await page.locator("[data-sign-in] button").click();
    await expect(page.getByRole("button", { name: "Edit listing" })).toHaveCount(0);

    await page.locator("[data-sign-out]").click();
    await page.locator("[data-sign-in] input[name=email]").fill("farmer@example.test");
    await page.locator("[data-sign-in] input[name=password]").fill("one-secret");
    await page.locator("[data-sign-in] button").click();
    const remove = page.getByRole("button", { name: "Remove listing" });
    const foreign = "user-2/listing-2/other.jpg";
    backend.uploads.set(foreign, { bytes: Buffer.from("other"), type: "image/jpeg" });
    backend.failNextDelete = true;
    await remove.click();
    await expect(page.locator("[data-accounts-status]")).toContainText("try Remove listing again");
    expect(backend.listings).toHaveLength(1);
    expect(backend.media).toHaveLength(1);
    expect(backend.uploads.size).toBe(2);
    expect(backend.deleteRequests).toEqual([["user-1/listing-1/farm #1.jpg"]]);
    await remove.click();
    await expect(page.locator("[data-accounts-status]")).toHaveText("Listing removed.");
    expect(backend.listings).toHaveLength(0);
    expect(backend.media).toHaveLength(0);
    expect([...backend.uploads.keys()]).toEqual([foreign]);
    await page.reload();
    await expect(page.locator("[data-listings]")).not.toContainText("Hill farm north");
    site.close();
  } finally {
    backend.server.close();
    await removeTempDir(dir);
  }
});

test("a double submit and a lost upload confirmation leave one playable listing video", async ({ page }) => {
  const backend = mockBackend();
  const backendPort = await listen(backend.server);
  const dir = await mkdtemp(path.join(tmpdir(), "hh-047-video-"));
  const site = servePublic(path.join(dir, "public"));
  try {
    const origin = `http://127.0.0.1:${backendPort}`;
    writeAccountsSite(dir, [{ id: "Q-10", value: "Listings and accounts for farmers." }], "Listings and accounts.");
    writeBackendConnection(dir, origin, "public-anon-key");
    const sitePort = await listen(site);
    await page.goto(`http://127.0.0.1:${sitePort}/listings.html`);
    const status = page.locator("[data-accounts-status]");
    for (const action of ["sign-up", "sign-in"]) {
      const form = page.locator(`[data-${action}]`);
      await form.locator("input[name=email]").fill("grower@example.test");
      await form.locator("input[name=password]").fill("one-secret");
      await form.locator("button").click();
      await expect(status).toContainText(action === "sign-up" ? "Account created" : "Signed in");
    }
    const listing = page.locator("form[data-listing]");
    await listing.locator("input[name=title]").fill("Orchard tour");
    await listing.locator("input[name=media]").setInputFiles({
      name: "tour #2.mp4",
      mimeType: "video/mp4",
      buffer: readFileSync(new URL("./fixtures/blueprint-fidelity/v1/hero-story.mp4", import.meta.url)),
    });
    backend.loseMediaConfirmation = true;
    // Submit twice in one turn, before either request can resolve.
    await listing.evaluate((form) => {
      if (!(form instanceof HTMLFormElement)) throw new Error("Missing listing form.");
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect(status).toContainText("Media confirmation failed");
    expect(backend.draftPosts).toBe(1);
    expect(backend.uploadPosts).toBe(1);
    expect(backend.listings).toHaveLength(1);
    expect(backend.listings[0]?.published).toBe(false);
    expect(backend.media).toHaveLength(1);

    await listing.locator("input[name=title]").fill("Updated orchard tour");
    await listing.locator("button").click();
    await expect(status).toContainText("Listing saved");
    expect(backend.listings).toHaveLength(1);
    expect(backend.listings[0]?.published).toBe(true);
    expect(backend.uploads.size).toBe(1);
    expect(backend.media).toHaveLength(1);
    const [media] = backend.media;
    expect(media?.kind).toBe("video/mp4");
    expect(media?.path).toBe("user-1/listing-1/tour #2.mp4");
    expect(backend.uploads.has("user-1/listing-1/tour #2.mp4")).toBe(true);
    expect(media?.listing_id).toBe(backend.listings[0]?.id);
    await page.reload();
    await page.getByRole("button", { name: "Updated orchard tour" }).click();
    const video = page.locator("[data-listing-detail] video[data-listing-video]");
    await expect(video).toBeVisible();
    await expect(video).toHaveJSProperty("controls", true);
    await expect(video).toHaveAttribute("src", `${origin}/storage/v1/object/sign/listing-media/user-1/listing-1/tour%20%232.mp4?token=fixture`);
    await expect(page.locator("[data-listing-photo]")).toHaveCount(0);
  } finally {
    site.close();
    backend.server.close();
    await removeTempDir(dir);
  }
});

test("designed listings keep the built site layout and stay live after connect", async ({ page }) => {
  test.setTimeout(90_000);
  const backend = mockBackend();
  const backendPort = await listen(backend.server);
  const dir = await mkdtemp(path.join(tmpdir(), "hh-047-designed-"));
  try {
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    writeFileSync(path.join(dir, "dist", "site.css"), "body{font-family:Georgia,serif;background:#f4efe6} header{padding:16px}");
    writeFileSync(
      path.join(dir, "dist", "index.html"),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Finca Directa</title><link rel="stylesheet" href="site.css"></head><body><header><strong>Finca Directa</strong></header><main><h1>Find farmland</h1></main></body></html>`,
    );
    writeAccountsSite(dir, [{ id: "Q-10", value: "Listings and accounts for farmers." }], "Listings and accounts.");
    writeBackendConnection(dir, `http://127.0.0.1:${backendPort}`, "public-anon-key");
    const designed = readFileSync(path.join(dir, "dist", "listings.html"), "utf8");
    expect(designed).toContain('href="site.css"');
    expect(designed).toContain("<header><strong>Finca Directa</strong></header>");
    expect(designed).toContain('"live":true');
    const site = servePublic(path.join(dir, "dist"));
    const sitePort = await listen(site);
    await page.goto(`http://127.0.0.1:${sitePort}/listings.html`);
    await expect(page.locator("header")).toContainText("Finca Directa");
    await expect(page.locator("[data-sign-in] button")).toBeEnabled();
    await page.locator("[data-sign-up] input[name=email]").fill("farmer@example.test");
    await page.locator("[data-sign-up] input[name=password]").fill("one-secret");
    await page.locator("[data-sign-up] button").click();
    await page.locator("[data-sign-in] input[name=email]").fill("farmer@example.test");
    await page.locator("[data-sign-in] input[name=password]").fill("one-secret");
    await page.locator("[data-sign-in] button").click();
    await expect(page.locator("[data-accounts-status]")).toContainText("Signed in");
    await page.locator("[data-listing] input[name=title]").fill("Hill farm");
    await page.locator("[data-listing] input[name=place]").fill("Turrialba");
    await page.locator("[data-listing] textarea[name=body]").fill("Goats and coffee.");
    await page.locator("[data-listing] button").click();
    await expect(page.locator("[data-accounts-status]")).toContainText("Listing saved");
    expect(backend.listings.filter((row) => row.published).length).toBe(1);
    site.close();
  } finally {
    backend.server.close();
    await removeTempDir(dir);
  }
});

test("a listings recovery email opens a fresh page and changes the password", async ({ page, context }) => {
  const backend = mockBackend();
  const backendPort = await listen(backend.server);
  const dir = await mkdtemp(path.join(tmpdir(), "hh-047-reset-"));
  const site = servePublic(path.join(dir, "public"));
  try {
    const origin = `http://127.0.0.1:${backendPort}`;
    writeAccountsSite(dir, [{ id: "Q-10", value: "Listings and accounts for farmers." }], "Listings and accounts.");
    writeBackendConnection(dir, origin, "public-anon-key");
    const listings = `http://127.0.0.1:${await listen(site)}/listings.html`;
    await page.goto(listings);
    await page.locator("[data-reset] input[name=email]").fill("farmer@example.test");
    const recovery = page.waitForResponse((res) => res.url().startsWith(origin + "/auth/v1/recover") && res.request().method() === "POST");
    await page.locator("[data-reset] button").click();
    const request = (await recovery).request();
    expect(await request.headerValue("apikey")).toBe("public-anon-key");
    expect(await request.headerValue("authorization")).toBe("Bearer public-anon-key");
    expect(request.postDataJSON()).toMatchObject({ email: "farmer@example.test" });
    const redirect = new URL(request.url()).searchParams.get("redirect_to");
    expect(redirect).toBe(listings);

    const fresh = await context.newPage();
    await fresh.goto(`${redirect}#type=recovery&access_token=mock-token&refresh_token=mock-refresh`);
    await expect(fresh).toHaveURL(listings);
    const form = fresh.locator("[data-new-password]");
    await expect(form).toBeVisible();
    await form.locator("input[name=password]").fill("New-farm-42!");
    await form.locator("input[name=confirm]").fill("New-farm-42!");
    const update = fresh.waitForResponse((res) => res.url() === origin + "/auth/v1/user" && res.request().method() === "PUT");
    await form.locator("button").click();
    const change = (await update).request();
    expect(await change.headerValue("authorization")).toBe("Bearer mock-token");
    expect(change.postDataJSON()).toEqual({ password: "New-farm-42!" });
    await expect(fresh.locator("[data-accounts-status]")).toHaveText("Password changed. Sign in with your new password.");
    await expect(form).toBeHidden();
  } finally {
    site.close();
    backend.server.close();
    await removeTempDir(dir);
  }
});

test("publish connect form shows inline errors and asks only for the public key", () => {
  const html = renderBackendConnectForm(false, "tok", "Use the public anon key. Do not paste a service-role secret.");
  expect(html).toContain("data-backend-error");
  expect(html).toContain("Public anon key");
  expect(html).toContain("separate from the Grok connection");
  expect(html).not.toMatch(/service-role secret as the key/i);
  expect(html).not.toMatch(/name="service/i);
});

function mockBackend() {
  const users = new Map<string, { id: string; password: string }>();
  const listings: Listing[] = [];
  const media: Media[] = [];
  let nextUser = 1;
  let nextListing = 1;
  const state = {
    listings,
    media,
    uploads: new Map<string, { bytes: Buffer; type: string }>(),
    draftPosts: 0,
    uploadPosts: 0,
    loseMediaConfirmation: false,
    failNextDelete: false,
    deleteRequests: [] as string[][],
    failNextUpload: false,
    server: createServer((req, res) => {
      void handle(req, res, { users, listings, media, nextUser: () => nextUser++, nextListing: () => nextListing++, state });
    }),
  };
  return state;
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  store: {
    users: Map<string, { id: string; password: string }>;
    listings: Listing[];
    media: Media[];
    nextUser: () => number;
    nextListing: () => number;
    state: {
      uploads: Map<string, { bytes: Buffer; type: string }>;
      draftPosts: number;
      uploadPosts: number;
      loseMediaConfirmation: boolean;
      failNextDelete: boolean;
      deleteRequests: string[][];
      failNextUpload: boolean;
    };
  },
): Promise<void> {
  cors(res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const bytes = await readBody(req);
  const body = bytes.toString("utf8");
  if ((url.pathname === "/auth/v1/recover" && req.method === "POST") || (url.pathname === "/auth/v1/user" && req.method === "PUT")) {
    json(res, 200, {});
    return;
  }
  if (url.pathname === "/auth/v1/signup" && req.method === "POST") {
    const parsed = JSON.parse(body || "{}") as { email?: string; password?: string };
    const email = (parsed.email ?? "").toLowerCase();
    store.users.set(email, { id: `user-${store.nextUser()}`, password: parsed.password ?? "" });
    json(res, 200, {});
    return;
  }
  if (url.pathname === "/auth/v1/token" && req.method === "POST") {
    const parsed = JSON.parse(body || "{}") as { email?: string; password?: string };
    const user = store.users.get((parsed.email ?? "").toLowerCase());
    if (user === undefined || user.password !== parsed.password) {
      json(res, 400, { message: "The email or password did not match." });
      return;
    }
    json(res, 200, { access_token: `token-${user.id}`, user: { id: user.id } });
    return;
  }
  if (url.pathname === "/rest/v1/listings" && req.method === "POST") {
    store.state.draftPosts += 1;
    if (url.searchParams.get("on_conflict") !== "owner,submission_id") {
      json(res, 400, { message: "Missing listing conflict key." });
      return;
    }
    const parsed = JSON.parse(body || "{}") as Partial<Listing>;
    const existing = store.listings.find(
      (row) => row.owner === parsed.owner && row.submission_id !== "" && row.submission_id === parsed.submission_id,
    );
    if (existing !== undefined) {
      json(res, 201, [existing]);
      return;
    }
    const listing: Listing = {
      id: `listing-${store.nextListing()}`,
      owner: parsed.owner ?? "",
      title: parsed.title ?? "",
      body: parsed.body ?? "",
      place: parsed.place ?? "",
      published: parsed.published === true,
      submission_id: parsed.submission_id ?? "",
    };
    store.listings.push(listing);
    json(res, 201, [listing]);
    return;
  }
  if (url.pathname === "/rest/v1/listings" && req.method === "PATCH") {
    const id = url.searchParams.get("id")?.replace(/^eq\./, "");
    const listing = store.listings.find((row) => row.id === id);
    const parsed = JSON.parse(body || "{}") as Partial<Listing>;
    if (listing !== undefined) Object.assign(listing, parsed);
    json(res, 200, listing === undefined ? [] : [listing]);
    return;
  }
  if (url.pathname === "/rest/v1/listings" && req.method === "DELETE") {
    const id = url.searchParams.get("id")?.replace(/^eq\./, "");
    const owner = url.searchParams.get("owner")?.replace(/^eq\./, "");
    const index = store.listings.findIndex((row) => row.id === id && row.owner === owner);
    if (index >= 0 && req.headers.authorization === `Bearer token-${owner}`) {
      store.listings.splice(index, 1);
      for (let i = store.media.length - 1; i >= 0; i--) {
        if (store.media[i]?.listing_id === id) store.media.splice(i, 1);
      }
    }
    res.writeHead(204);
    res.end();
    return;
  }
  if (url.pathname === "/rest/v1/listings" && req.method === "GET") {
    const publishedOnly = url.searchParams.get("published") === "eq.true";
    json(
      res,
      200,
      store.listings.filter((row) => (publishedOnly ? row.published : true)),
    );
    return;
  }
  const storage = "/storage/v1/object/listing-media/";
  const signedStorage = "/storage/v1/object/sign/listing-media/";
  if (url.pathname === "/auth/v1/logout" && req.method === "POST") {
    json(res, 200, {});
    return;
  }
  if (url.pathname.startsWith(signedStorage) && req.method === "POST") {
    const key = decodeURIComponent(url.pathname.slice(signedStorage.length));
    const link = store.media.find((item) => item.path === key);
    const published = link && store.listings.some((row) => row.id === link.listing_id && row.published);
    if (!published || JSON.parse(body).expiresIn !== 300) {
      json(res, 403, { message: "Attachment unavailable." });
      return;
    }
    json(res, 200, { signedURL: url.pathname.slice("/storage/v1".length) + "?token=fixture" });
    return;
  }
  if (url.pathname === "/storage/v1/object/listing-media" && req.method === "DELETE") {
    const { prefixes } = JSON.parse(body) as { prefixes: string[] };
    store.state.deleteRequests.push(prefixes);
    if (req.headers.authorization !== "Bearer token-user-1") {
      json(res, 403, { message: "Wrong owner." });
      return;
    }
    if (store.state.failNextDelete) {
      store.state.failNextDelete = false;
      json(res, 500, { message: "Storage unavailable." });
      return;
    }
    for (const key of prefixes) store.state.uploads.delete(key);
    json(res, 200, prefixes.map((name) => ({ name })));
    return;
  }
  if (url.pathname.startsWith(storage) && req.method === "POST") {
    store.state.uploadPosts += 1;
    if (store.state.failNextUpload) {
      store.state.failNextUpload = false;
      json(res, 500, { message: "upload failed" });
      return;
    }
    const key = decodeURIComponent(url.pathname.slice(storage.length));
    if (store.state.uploads.has(key) && req.headers["x-upsert"] !== "true") {
      json(res, 409, { message: "Object already exists." });
      return;
    }
    store.state.uploads.set(key, { bytes, type: req.headers["content-type"] ?? "" });
    json(res, 200, {});
    return;
  }
  if (url.pathname.startsWith(signedStorage) && url.searchParams.get("token") === "fixture") {
    const file = store.state.uploads.get(decodeURIComponent(url.pathname.slice(signedStorage.length)));
    if (!file) {
      json(res, 404, { message: "Missing upload." });
      return;
    }
    res.writeHead(200, { "content-type": file.type, "content-length": file.bytes.length });
    res.end(file.bytes);
    return;
  }
  if (url.pathname === "/rest/v1/listing_media" && req.method === "POST") {
    const parsed = JSON.parse(body || "{}") as Media;
    if (url.searchParams.get("on_conflict") !== "listing_id,path") {
      json(res, 400, { message: "Missing media conflict key." });
      return;
    }
    const previous = store.media.find((item) => item.listing_id === parsed.listing_id && item.path === parsed.path);
    if (previous === undefined) store.media.push(parsed);
    else if (String(req.headers.prefer).includes("resolution=merge-duplicates")) Object.assign(previous, parsed);
    else if (!String(req.headers.prefer).includes("resolution=ignore-duplicates")) {
      json(res, 409, { message: "Media already exists." });
      return;
    }
    if (store.state.loseMediaConfirmation) {
      store.state.loseMediaConfirmation = false;
      json(res, 500, { message: "Media confirmation failed." });
      return;
    }
    json(res, 201, [parsed]);
    return;
  }
  if (url.pathname === "/rest/v1/listing_media" && req.method === "GET") {
    const id = url.searchParams.get("listing_id")?.replace(/^eq\./, "");
    const owner = url.searchParams.get("owner")?.replace(/^eq\./, "");
    if (owner && req.headers.authorization !== `Bearer token-${owner}`) {
      json(res, 403, { message: "Wrong owner." });
      return;
    }
    json(
      res,
      200,
      store.media.filter((row) => row.listing_id === id && (!owner || row.owner === owner)),
    );
    return;
  }
  json(res, 404, { message: "missing" });
}

function servePublic(root: string) {
  return createServer((req, res) => {
    const rel = (req.url ?? "/").split("?")[0]?.replace(/^\//, "") || "listings.html";
    try {
      const file = path.join(root, rel);
      const data = readFileSync(file);
      const type = rel.endsWith(".js") ? "text/javascript" : rel.endsWith(".css") ? "text/css" : "text/html";
      res.writeHead(200, { "content-type": type });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
}

function cors(res: ServerResponse): void {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "authorization, apikey, content-type, prefer, x-upsert");
  res.setHeader("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

function listen(server: ReturnType<typeof createServer>): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(typeof address === "object" && address !== null ? address.port : 0);
    });
  });
}
