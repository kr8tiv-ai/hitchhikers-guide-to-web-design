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
  path: string;
  kind: string;
}

test("marketplace save, retry, detail, ownership, and remove work on the listings page", async ({ page }) => {
  test.setTimeout(90_000);
  const backend = mockBackend();
  const backendPort = await listen(backend.server);
  const dir = await mkdtemp(path.join(tmpdir(), "hh-047-market-"));
  try {
    writeAccountsSite(dir, [{ id: "Q-10", value: "Listings and accounts for farmers." }], "Listings and accounts.");
    writeBackendConnection(dir, `http://127.0.0.1:${backendPort}`, "public-anon-key");
    const site = servePublic(path.join(dir, "public"));
    const sitePort = await listen(site);
    await page.goto(`http://127.0.0.1:${sitePort}/listings.html`);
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
      name: "farm.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("jpeg-bytes"),
    });
    await page.locator("[data-listing] button").click();
    await expect(page.locator("[data-accounts-status]")).toContainText("did not upload");
    expect(backend.listings.filter((row) => row.published).length).toBe(0);

    await page.locator("[data-listing] button").click();
    await expect(page.locator("[data-accounts-status]")).toContainText("Listing saved");
    expect(backend.listings.filter((row) => row.published).length).toBe(1);

    page.once("dialog", (dialog) => dialog.accept("Hill farm north"));
    await page.getByRole("button", { name: "Edit listing" }).click();
    await expect(page.locator("[data-listings]")).toContainText("Hill farm north");

    await page.locator("[data-sign-out]").click();
    await page.locator("[data-sign-in] input[name=email]").fill("farmer@example.test");
    await page.locator("[data-sign-in] input[name=password]").fill("one-secret");
    await page.locator("[data-sign-in] button").click();
    await expect(page.locator("[data-listings]")).toContainText("Hill farm north");

    await page.locator("[data-sign-out]").click();
    await page.reload();
    await page.getByRole("button", { name: /Hill farm north/ }).click();
    await expect(page.locator("[data-listing-body]")).toHaveText("Goats and coffee.");
    await expect(page.locator("[data-listing-photo]")).toBeVisible();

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
    await page.getByRole("button", { name: "Remove listing" }).click();
    await page.reload();
    await expect(page.locator("[data-listings]")).not.toContainText("Hill farm north");
    site.close();
  } finally {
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
    state: { failNextUpload: boolean };
  },
): Promise<void> {
  cors(res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  const url = req.url ?? "";
  const body = await readBody(req);
  if (url.startsWith("/auth/v1/signup") && req.method === "POST") {
    const parsed = JSON.parse(body || "{}") as { email?: string; password?: string };
    const email = (parsed.email ?? "").toLowerCase();
    store.users.set(email, { id: `user-${store.nextUser()}`, password: parsed.password ?? "" });
    json(res, 200, {});
    return;
  }
  if (url.startsWith("/auth/v1/token") && req.method === "POST") {
    const parsed = JSON.parse(body || "{}") as { email?: string; password?: string };
    const user = store.users.get((parsed.email ?? "").toLowerCase());
    if (user === undefined || user.password !== parsed.password) {
      json(res, 400, { message: "The email or password did not match." });
      return;
    }
    json(res, 200, { access_token: `token-${user.id}`, user: { id: user.id } });
    return;
  }
  if (url.startsWith("/rest/v1/listings") && req.method === "POST") {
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
  if (url.startsWith("/rest/v1/listings") && req.method === "PATCH") {
    const id = /id=eq\.([^&]+)/.exec(url)?.[1] ?? "";
    const listing = store.listings.find((row) => row.id === decodeURIComponent(id));
    const parsed = JSON.parse(body || "{}") as Partial<Listing>;
    if (listing !== undefined) Object.assign(listing, parsed);
    json(res, 200, listing === undefined ? [] : [listing]);
    return;
  }
  if (url.startsWith("/rest/v1/listings") && req.method === "DELETE") {
    const id = decodeURIComponent(/id=eq\.([^&]+)/.exec(url)?.[1] ?? "");
    const index = store.listings.findIndex((row) => row.id === id);
    if (index >= 0) store.listings.splice(index, 1);
    res.writeHead(204);
    res.end();
    return;
  }
  if (url.startsWith("/rest/v1/listings") && req.method === "GET") {
    const publishedOnly = url.includes("published=eq.true");
    json(
      res,
      200,
      store.listings.filter((row) => (publishedOnly ? row.published : true)),
    );
    return;
  }
  if (url.startsWith("/storage/v1/object/listing-media/") && req.method === "POST") {
    if (store.state.failNextUpload) {
      store.state.failNextUpload = false;
      json(res, 500, { message: "upload failed" });
      return;
    }
    res.writeHead(200);
    res.end("{}");
    return;
  }
  if (url.startsWith("/storage/v1/object/public/listing-media/")) {
    res.writeHead(200, { "content-type": "image/jpeg", "access-control-allow-origin": "*" });
    res.end(Buffer.from("jpeg-bytes"));
    return;
  }
  if (url.startsWith("/rest/v1/listing_media") && req.method === "POST") {
    const parsed = JSON.parse(body || "{}") as Media;
    store.media.push(parsed);
    json(res, 201, [parsed]);
    return;
  }
  if (url.startsWith("/rest/v1/listing_media") && req.method === "GET") {
    const id = decodeURIComponent(/listing_id=eq\.([^&]+)/.exec(url)?.[1] ?? "");
    json(
      res,
      200,
      store.media.filter((row) => row.listing_id === id),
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
  res.setHeader("access-control-allow-headers", "*");
  res.setHeader("access-control-allow-methods", "GET,POST,PATCH,DELETE,OPTIONS");
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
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
