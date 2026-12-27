import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { quoteJob } from "../src/prices.ts";
import { readPaidLedger, reservePaid, settlePaid } from "../src/spend-reserve.ts";
import { removeTempDir } from "./remove-temp.ts";

function tempDir(): string {
  return mkdtempSync(path.join(os.tmpdir(), "hh-spend-004-"));
}

function writeBudget(dir: string, imagineBudgetUsd: number): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "config.json"), `${JSON.stringify({ imagineBudgetUsd })}\n`);
}

test("a $0.13 quote fails under $0.12 and fits exactly under $0.13", async () => {
  const quote = quoteJob({
    kind: "video",
    model: "grok-imagine-video-1.5-lite",
    resolution: "480p",
    seconds: 6,
    prompt: "motion",
    inputs: 1,
  });
  assert.equal(quote.usd, 0.13);

  const tight = tempDir();
  const exact = tempDir();
  try {
    writeBudget(tight, 0.12);
    await assert.rejects(() => reservePaid(tight, "clip-a", quote.usd), /Cap exceeded/);
    const refused = await readPaidLedger(tight);
    assert.equal(refused.heldUsd, 0);
    assert.equal(refused.spentUsd, 0);

    writeBudget(exact, 0.13);
    const held = await reservePaid(exact, "clip-a", quote.usd);
    assert.equal(held.fresh, true);
    const ledger = await readPaidLedger(exact);
    assert.equal(ledger.heldUsd, 0.13);
    assert.equal(ledger.spentUsd, 0);
  } finally {
    removeTempDir(tight);
    removeTempDir(exact);
  }
});

test("two simultaneous $0.13 submissions with $0.20 available let only one reach the provider", async () => {
  const dir = tempDir();
  writeBudget(dir, 0.2);
  let posts = 0;
  const submit = async (id: string): Promise<void> => {
    const held = await reservePaid(dir, id, 0.13);
    if (!held.fresh) return;
    posts += 1;
    await settlePaid(dir, id, 0.13, { slot: id, usd: 0.13, at: "2026-12-27T00:00:00.000Z" });
  };
  try {
    const results = await Promise.allSettled([submit("one"), submit("two")]);
    assert.equal(results.filter((item) => item.status === "rejected").length, 1);
    assert.equal(posts, 1);
    const ledger = await readPaidLedger(dir);
    assert.equal(ledger.spentUsd, 0.13);
    assert.equal(ledger.heldUsd, 0);
  } finally {
    removeTempDir(dir);
  }
});

test("an old spend ledger converts once and does not add the entries again", async () => {
  const dir = tempDir();
  writeBudget(dir, 1);
  const file = path.join(dir, ".hitchhiker", "assets", "spend.json");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify({
      spentUsd: 0.02,
      entries: [{ slot: "hero", usd: 0.02, at: "2026-10-06T00:00:00.000Z" }],
    })}\n`,
  );
  try {
    const held = await reservePaid(dir, "next", 0.02);
    assert.equal(held.fresh, true);
    await settlePaid(dir, "next", 0.02, { slot: "side", usd: 0.02, at: "2026-12-27T00:00:00.000Z" });
    const again = await readPaidLedger(dir);
    assert.equal(again.spentUsd, 0.04);
    assert.equal(again.entries.length, 2);
    const stored = JSON.parse(readFileSync(file, "utf8")) as { version?: number; entries: unknown[] };
    assert.equal(stored.version, 2);
    assert.equal(stored.entries.length, 2);
  } finally {
    removeTempDir(dir);
  }
});

test("a repeated submission id keeps the same hold and a different quote is rejected", async () => {
  const dir = tempDir();
  writeBudget(dir, 1);
  try {
    const first = await reservePaid(dir, "same", 0.13);
    const second = await reservePaid(dir, "same", 0.13);
    assert.equal(first.fresh, true);
    assert.equal(second.fresh, false);
    await assert.rejects(() => reservePaid(dir, "same", 0.02), /different quote/);
  } finally {
    removeTempDir(dir);
  }
});
