/**
 * Spec 028. CLI and desk share one typed operation plan.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  approveScene,
  blueprintNextAction,
  planBlueprintGeneration,
  recordSceneCandidates,
  sceneCandidateRel,
  setBlueprintMode,
  writeDesignLock,
  writeSectionLineup,
} from "@hitchhiker/engine";
import { runImagineCommand } from "../src/commands/imagine.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-28T12:00:00.000Z";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-spec-028-cli-"));
}

test("CLI next quote matches the desk plan for Draw Shop", async () => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
    writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nLake.\n", "utf8");
    writeDesignLock(dir, "quiet", WHEN);
    writeSectionLineup(dir, [
      { id: "hero", title: "Hero", purpose: "Open" },
      { id: "shop", title: "Shop", purpose: "Buy" },
      { id: "visit", title: "Visit", purpose: "Hours" },
    ]);
    setBlueprintMode(dir, "quick");
    const hero = sceneCandidateRel("hero", 1);
    mkdirSync(path.join(dir, "reference", "scenes", "hero"), { recursive: true });
    writeFileSync(path.join(dir, hero), PNG);
    recordSceneCandidates(dir, "hero", [{ file: hero, sha256: "x", prompt: "hero" }]);
    approveScene(dir, "hero", hero, WHEN);

    const next = blueprintNextAction(dir);
    assert.equal(next.action?.kind, "scene");
    const deskPlan = await planBlueprintGeneration(dir, next.action!);
    const quoted = await runImagineCommand(["next", "quote", "--project", dir]);
    assert.equal(quoted.exitCode, 0, quoted.stdout);
    assert.match(quoted.stdout, /\$0 API cost \(Grok subscription\)/);
    assert.match(quoted.stdout, /scene:shop:1/);
    assert.equal(quoted.stdout.includes("scene:visit:"), false);
    for (const operation of deskPlan.operations) {
      assert.match(quoted.stdout, new RegExp(operation.assetId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
    assert.equal(deskPlan.operations.length, 1);
  } finally {
    removeTempDir(dir);
  }
});
