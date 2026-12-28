/**
 * Spec 026 S8. Browser Imagine waits for a newly rendered result, not a stale node.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createEmbeddedDriver } from "../src/server/imagine-browser.ts";
import { removeTempDir } from "./remove-temp.ts";

const STALE = Buffer.from("stale-image");
const FRESH = Buffer.from("fresh-image");

test("browser Imagine waits for a new result node after submit", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hh-imagine-browser-026-"));
  try {
    let freshReady = false;
    const srcReads: string[] = [];
    const driver = createEmbeddedDriver(dir, {
      chromium: {
        async launchPersistentContext() {
          const page = {
            async goto() {
              return undefined;
            },
            locator(selector: string) {
              return {
                async innerText() {
                  return "Imagine a still lake";
                },
                async count() {
                  if (selector === "textarea") return 1;
                  if (selector === "img") return freshReady ? 2 : 1;
                  if (selector === "video") return freshReady ? 1 : 0;
                  return 0;
                },
                first() {
                  return {
                    async fill() {
                      return undefined;
                    },
                    async press() {
                      setTimeout(() => {
                        freshReady = true;
                      }, 30);
                    },
                  };
                },
                last() {
                  return {
                    async waitFor() {
                      return undefined;
                    },
                    async getAttribute() {
                      const src = freshReady ? "https://cdn.example/fresh.png" : "https://cdn.example/stale.png";
                      srcReads.push(src);
                      return src;
                    },
                  };
                },
                nth(index: number) {
                  return {
                    async waitFor() {
                      return undefined;
                    },
                    async getAttribute() {
                      const src = selector === "img" && index === 0 ? "https://cdn.example/stale.png" : "https://cdn.example/fresh.png";
                      srcReads.push(src);
                      return src;
                    },
                  };
                },
              };
            },
            request: {
              async get(url: string) {
                return {
                  ok() {
                    return true;
                  },
                  async body() {
                    return url.includes("stale") ? STALE : FRESH;
                  },
                };
              },
            },
          };
          return {
            pages() {
              return [page];
            },
            async newPage() {
              return page;
            },
            async close() {
              return undefined;
            },
          };
        },
      },
    });
    const result = await driver.submitStill("a quiet lake");
    assert.equal("bytes" in result, true);
    if ("bytes" in result) assert.deepEqual(Buffer.from(result.bytes), FRESH);
    assert.equal(srcReads.includes("https://cdn.example/stale.png"), false);
  } finally {
    removeTempDir(dir);
  }
});
