import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  awaitGalleryMatch,
  loadGallery,
  openInterview,
  setGalleryMatchThink,
  sourceGalleryPool,
} from "@hitchhiker/engine";
import { openTailoredGallery } from "../src/flow/flow-desk.ts";
import { removeTempDir } from "./remove-temp.ts";

const packFile = path.resolve(import.meta.dirname, "..", "..", "knowledge", "galleries", "curated.json");

test("opening the gallery uses the Grok match started by the interview", async () => {
  const pack = loadGallery(packFile);
  const picks = sourceGalleryPool(pack).slice(0, 4);
  assert.equal(picks.length, 4);
  const ids = picks.map((entry) => entry.id ?? entry.name);
  let calls = 0;
  setGalleryMatchThink(async (req) => {
    calls += 1;
    assert.equal(req.task, "gallery-match");
    assert.equal(req.effort, "medium");
    assert.equal(req.maxTurns, 8);
    return { value: { ids }, raw: JSON.stringify({ ids }), durationMs: 1, cassette: "live" };
  });
  const dir = mkdtempSync(path.join(tmpdir(), "hh-gallery-desk-"));
  try {
    const session = await openInterview(dir, "standard");
    await session.command({ type: "answer", text: "Finca Directa" });
    await session.command({
      type: "answer",
      text: "A farmland listing marketplace for farmers and expats in Costa Rica.",
    });
    await awaitGalleryMatch(dir);
    assert.ok(calls >= 1);
    const html = openTailoredGallery(dir);
    for (const entry of picks) {
      assert.match(html, new RegExp(entry.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(html, new RegExp(`/gallery-preview/${entry.id ?? entry.name}\\.jpg`));
    }
    assert.equal(html.includes("hh-site__tile"), false);
  } finally {
    setGalleryMatchThink(null);
    removeTempDir(dir);
  }
});
