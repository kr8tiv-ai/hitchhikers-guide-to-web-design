/**
 * Local fixture server and one Chromium borrow for Spec 036a gates.
 * Pages stay on 127.0.0.1. External hosts are not contacted.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser, Page } from "playwright";
import { withChromium } from "./playwright-opener.ts";

export interface ServedAsset {
  body: Buffer | string;
  type?: string;
}

export interface ServedSite {
  url: string;
  close: () => Promise<void>;
}

export function serveHtml(html: string, assets: Readonly<Record<string, Buffer | string>> = {}): Promise<ServedSite> {
  const files = new Map<string, ServedAsset>();
  files.set("/", { body: html, type: "text/html; charset=utf-8" });
  files.set("/index.html", { body: html, type: "text/html; charset=utf-8" });
  for (const [route, body] of Object.entries(assets)) {
    files.set(route.startsWith("/") ? route : `/${route}`, { body, type: typeFor(route) });
  }
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const host = req.headers.host ?? "127.0.0.1";
    const parsed = new URL(req.url ?? "/", `http://${host}`);
    const hit = files.get(parsed.pathname);
    if (hit === undefined) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("missing");
      return;
    }
    const body = typeof hit.body === "string" ? Buffer.from(hit.body, "utf8") : hit.body;
    res.writeHead(200, {
      "content-type": hit.type ?? "application/octet-stream",
      "content-length": String(body.byteLength),
      "cache-control": "no-store",
    });
    res.end(body);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${address.port}/`,
        close: () =>
          new Promise((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
          }),
      });
    });
  });
}

export async function withDesignBrowser<T>(run: (browser: Browser) => Promise<T>, browser?: Browser): Promise<T> {
  if (browser !== undefined) return run(browser);
  return withChromium(run);
}

export async function rawHtml(url: string): Promise<string> {
  const response = await fetch(url);
  return await response.text();
}

export function isExternalHttp(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost";
  } catch {
    return false;
  }
}

export async function blockExternal(page: Page): Promise<void> {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost") || url.startsWith("data:")) {
      return route.continue();
    }
    return route.abort();
  });
}

function typeFor(route: string): string {
  if (route.endsWith(".html")) return "text/html; charset=utf-8";
  if (route.endsWith(".css")) return "text/css; charset=utf-8";
  if (route.endsWith(".js") || route.endsWith(".mjs")) return "text/javascript; charset=utf-8";
  if (route.endsWith(".png")) return "image/png";
  if (route.endsWith(".jpg") || route.endsWith(".jpeg")) return "image/jpeg";
  if (route.endsWith(".webp")) return "image/webp";
  if (route.endsWith(".gif")) return "image/gif";
  if (route.endsWith(".mp4")) return "video/mp4";
  if (route.endsWith(".glb")) return "model/gltf-binary";
  return "application/octet-stream";
}
