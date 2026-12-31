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
const ACCOUNT_LIMIT = "You've used all your credits\nResets Sat, Jan 2 at 10:19 PM. Increase usage to keep going.";
const GENERATION_LIMIT = "I wasn't able to generate the image — media generation credits are used up for now";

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
                async allInnerTexts() {
                  return selector.includes('[aria-label="Grok"]') ? [GENERATION_LIMIT] : [];
                },
                async innerText() {
                  return `Imagine a still lake\n${GENERATION_LIMIT}`;
                },
                async count() {
                  if (selector === "textarea:visible") return 1;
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
            getByRole() {
              return this.locator("missing textbox");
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

test("browser Imagine hands back before submit when its account status reports exhausted credits", async () => {
  const { driver, state } = creditLimitDriver({ initialStatus: ACCOUNT_LIMIT });
  const result = await driver.submitStill("a quiet lake");
  assert.deepEqual(result, { handsBack: "Grok Imagine is out of media generation credits. Wait for your credits to reset, then try again." });
  assert.equal(state.prompt, undefined);
  assert.equal(state.closed, true);
});

test("browser Imagine hands back when a new Grok reply reports exhausted credits beside a pending image", { timeout: 2_000 }, async () => {
  const { driver, state } = creditLimitDriver({ pendingReply: GENERATION_LIMIT });
  const result = await driver.submitStill("a quiet lake");
  assert.deepEqual(result, { handsBack: "Grok Imagine is out of media generation credits. Wait for your credits to reset, then try again." });
  assert.equal(state.prompt, "a quiet lake");
  assert.equal(state.closed, true);
});

function creditLimitDriver({ initialStatus, pendingReply }: { initialStatus?: string; pendingReply?: string }) {
  const state: { prompt?: string; closed: boolean } = { closed: false };
  let submitted = false;
  let checkedPendingImage = false;
  const page = {
    async goto() {},
    locator(selector: string) {
      return {
        async allInnerTexts() {
          if (selector.includes('[role="status"]') && initialStatus) return [initialStatus];
          if (selector.includes('[aria-label="Grok"]') && checkedPendingImage && pendingReply) return [pendingReply];
          return [];
        },
        async innerText() {
          return "Imagine a still lake";
        },
        async count() {
          return selector === "img" && submitted ? 1 : 0;
        },
        first() {
          assert.fail("The visible Grok textbox should take precedence over the fallback");
        },
        last() {
          return {
            async waitFor({ timeout }: { timeout: number }) {
              assert.ok(timeout <= 200);
              checkedPendingImage = true;
              throw new Error("Image is yet to become visible");
            },
            async getAttribute() {
              assert.fail("No generated image is available");
            },
          };
        },
      };
    },
    getByRole(role: string, options: { name: string; exact: boolean }) {
      assert.equal(role, "textbox");
      assert.deepEqual(options, { name: "Message Grok", exact: true });
      return {
        async count() {
          return 1;
        },
        first() {
          return {
            async fill(prompt: string) {
              state.prompt = prompt;
            },
            async press(key: string) {
              assert.equal(key, "Enter");
              submitted = true;
            },
          };
        },
      };
    },
    request: {
      async get() {
        assert.fail("No generated image should be fetched");
      },
    },
  };
  const driver = createEmbeddedDriver(".", {
    chromium: {
      async launchPersistentContext() {
        return {
          pages: () => [page],
          newPage: async () => page,
          async close() {
            state.closed = true;
          },
        };
      },
    },
  });
  return { driver, state };
}
