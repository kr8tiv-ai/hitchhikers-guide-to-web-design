/**
 * The console gate has to see requests Chrome starts after load.
 * A linked icon that 404s is a failed request, even when the document itself loaded.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, test } from "node:test";
import { runConsoleGate } from "../src/console-gate.ts";
import { startFixtureSite } from "../src/playwright-opener.ts";

async function serve(handler: (url: string) => { status: number; type: string; body: string }): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const server = createServer((req, res) => {
    const hit = handler(req.url ?? "/");
    res.writeHead(hit.status, { "content-type": hit.type });
    res.end(hit.body);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

describe("console gate", { concurrency: false }, () => {
  test("the starter fixture has no console errors or failed requests", { timeout: 60_000 }, async () => {
    const site = await startFixtureSite();
    try {
      const result = await runConsoleGate(`${site.url}/`);
      assert.equal(result.errors, 0, (result.details ?? []).join("\n"));
      assert.equal(result.failedRequests, 0, (result.details ?? []).join("\n"));
      assert.equal(result.pass, true);
    } finally {
      await site.close();
    }
  });

  test("a missing linked icon fails the console gate", { timeout: 60_000 }, async () => {
    const site = await serve((url) => {
      if (url === "/" || url === "/index.html") {
        return {
          status: 200,
          type: "text/html; charset=utf-8",
          body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Icon</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"></head><body><h1>Icon</h1></body></html>`,
        };
      }
      return { status: 404, type: "text/plain; charset=utf-8", body: "Not found" };
    });
    try {
      const result = await runConsoleGate(site.url);
      assert.equal(result.pass, false);
      assert.ok(result.failedRequests > 0, (result.details ?? []).join("\n"));
      assert.ok(
        (result.details ?? []).some((line) => line.includes("/favicon.svg")),
        (result.details ?? []).join("\n"),
      );
    } finally {
      await site.close();
    }
  });
});
