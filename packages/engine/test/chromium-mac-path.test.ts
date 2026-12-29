/**
 * Playwright 1.49 and later installs Chrome for Testing on macOS.
 * The build gate must see that binary, or a standalone install reports
 * that Playwright Chromium is missing.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { chromiumBinaryRelatives, chromiumInstalled } from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

test("the Chromium probe lists Chrome for Testing on macOS", () => {
  const relatives = chromiumBinaryRelatives();
  assert.equal(
    relatives.includes("chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
    true,
  );
  assert.equal(
    relatives.includes("chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
    true,
  );
});

test("a Chrome for Testing cache counts as Playwright Chromium installed", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-chrome-cft-"));
  const previous = process.env.PLAYWRIGHT_BROWSERS_PATH;
  try {
    const binary = path.join(
      dir,
      "chromium-1243",
      "chrome-mac-arm64",
      "Google Chrome for Testing.app",
      "Contents",
      "MacOS",
    );
    mkdirSync(binary, { recursive: true });
    writeFileSync(path.join(binary, "Google Chrome for Testing"), "");
    process.env.PLAYWRIGHT_BROWSERS_PATH = dir;
    assert.equal(chromiumInstalled(), true);
  } finally {
    if (previous === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    else process.env.PLAYWRIGHT_BROWSERS_PATH = previous;
    removeTempDir(dir);
  }
});
