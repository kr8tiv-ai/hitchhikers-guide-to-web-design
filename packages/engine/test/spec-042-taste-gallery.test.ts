import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  applyTasteChoice,
  dealTailored,
  emptyTaste,
  emptyTailored,
  loadGallery,
  pickTailoredFour,
  recordTailoredReaction,
  tasteRounds,
  tailoredCards,
  writeTaste,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const packFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "knowledge", "galleries", "curated.json");

test("taste finding has four rounds of two looks", () => {
  const rounds = tasteRounds();
  assert.equal(rounds.length, 4);
  for (const round of rounds) {
    assert.equal(round.prompt, "Do you like this one or this one?");
    assert.ok(round.left.previewId.length > 0);
    assert.ok(round.right.previewId.length > 0);
  }
});

test("a taste choice writes traits the gallery can read", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-taste-"));
  try {
    let state = emptyTaste();
    state = applyTasteChoice(state, "left");
    assert.ok(state.traits.includes("calm"));
    writeTaste(dir, state);
    const saved = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "taste.json"), "utf8")) as { traits: string[] };
    assert.ok(saved.traits.includes("calm"));
  } finally {
    removeTempDir(dir);
  }
});

test("interview answers change which four sites are chosen", () => {
  const pack = loadGallery(packFile);
  assert.ok(pack.length > 16);
  const farm = pickTailoredFour(pack, {
    answers: [{ id: "Q-02", value: "Farmland listings in Costa Rica" }],
    traits: ["calm", "natural", "spacious"],
  });
  const shop = pickTailoredFour(pack, {
    answers: [{ id: "Q-02", value: "A fashion shop for evening wear" }],
    traits: ["bold", "lively"],
  });
  assert.equal(farm.length, 4);
  assert.equal(shop.length, 4);
  const farmUrls = farm.map((entry) => entry.url).join("|");
  const shopUrls = shop.map((entry) => entry.url).join("|");
  assert.notEqual(farmUrls, shopUrls);
});

test("a Love or Not for me reaction changes the next four", () => {
  const pack = loadGallery(packFile);
  const first = pickTailoredFour(pack, {
    answers: [{ id: "Q-02", value: "Farmland listings in Costa Rica" }],
    traits: ["calm", "natural"],
  });
  const reactions = first.map((entry, index) =>
    recordTailoredReaction(emptyTailored(), entry.url, index === 0 ? "love" : "not-for-me"),
  );
  const merged = reactions.reduce((state, next) => ({ ...state, reactions: [...state.reactions, ...next.reactions] }), emptyTailored());
  const second = pickTailoredFour(pack, {
    answers: [{ id: "Q-02", value: "Farmland listings in Costa Rica" }],
    traits: ["calm", "natural"],
    reactions: merged.reactions,
    seen: first.map((entry) => entry.url),
  });
  assert.equal(second.length, 4);
  for (const entry of first) {
    assert.equal(second.some((item) => item.url === entry.url), false);
  }
});

test("each tailored card links to that site and keeps title and description apart", () => {
  const pack = loadGallery(packFile);
  const cards = tailoredCards(pickTailoredFour(pack, { answers: [{ id: "Q-02", value: "Farmland listings" }] }));
  assert.equal(cards.length, 4);
  for (const card of cards) {
    assert.equal(card.href, card.entry.url);
    assert.notEqual(card.title.trim().toLowerCase(), card.description.trim().toLowerCase());
    assert.equal(card.href.startsWith("https://") || card.href.startsWith("http://"), true);
  }
});

test("too few matches still returns four sites from the broad pool", () => {
  const pack = loadGallery(packFile);
  const picks = pickTailoredFour(pack, {
    answers: [{ id: "Q-02", value: "zzzz-no-such-industry-qqq" }],
    traits: ["no-such-trait"],
  });
  assert.equal(picks.length, 4);
});

test("show four more deals a new set", () => {
  const pack = loadGallery(packFile);
  const first = dealTailored(emptyTailored(), pack, {
    answers: [{ id: "Q-02", value: "Farmland listings in Costa Rica" }],
    traits: ["calm"],
  });
  const second = dealTailored(first.state, pack, {
    answers: [{ id: "Q-02", value: "Farmland listings in Costa Rica" }],
    traits: ["calm"],
  });
  assert.equal(first.cards.length, 4);
  assert.equal(second.cards.length, 4);
  assert.notEqual(
    first.cards.map((card) => card.url).join("|"),
    second.cards.map((card) => card.url).join("|"),
  );
});
