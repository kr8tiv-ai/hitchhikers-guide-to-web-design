import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { writeDesignLock, writeSectionLineup } from "@hitchhiker/engine";
import { renderBlueprintDesk } from "../src/server/blueprint-desk.ts";

test("the blueprint desk stays hidden until DESIGN.md is locked", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-blueprint-desk-"));
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n", "utf8");
  assert.equal(renderBlueprintDesk(dir, "token"), "");
  writeDesignLock(dir, "quiet", "2026-12-27T12:00:00.000Z");
  writeSectionLineup(dir, [
    { id: "hero", title: "Hero", purpose: "Open" },
    { id: "path", title: "Path", purpose: "Walk" },
  ]);
  const html = renderBlueprintDesk(dir, "token");
  assert.match(html, /data-blueprint-desk/);
  assert.match(html, /I confirm this spend/);
  assert.match(html, /Use this scene/);
  assert.match(html, /Draw hero options/);
  assert.match(html, /Explore more/);
  assert.match(html, /Build my website/);
  assert.match(html, /Signed-in Grok CLI/);
  assert.match(html, /Last-frame pins stay off/);
  assert.match(html, /Paid API generation stays off/);
  assert.match(html, /Quick Preview/);
  assert.match(html, /Draw this section/);
  assert.match(html, /Add section/);
  assert.match(html, /Use a designed handover/);
  assert.match(html, /Draw this seam/);
  assert.match(html, /Export the build package/);
  assert.equal(html.includes("XAI_API_KEY"), false);
});
