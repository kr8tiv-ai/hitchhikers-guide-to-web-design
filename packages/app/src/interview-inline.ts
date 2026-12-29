/**
 * Inline taste pairs and gallery cards for interview Q-14 and Q-18.
 * Browser-safe markup lives here. Disk reads stay behind a Node guard.
 */

import type { Question } from "@hitchhiker/engine";

export interface InlineTasteSide {
  label: string;
  caption: string;
  kind: "still" | "video";
  previewId: string;
}

export interface InlineTasteRound {
  index: number;
  prompt: string;
  left: InlineTasteSide;
  right: InlineTasteSide;
}

export interface InlineGalleryCard {
  title: string;
  description: string;
  previewId: string;
  href: string;
}

/** Same four rounds renderTasteView uses. Kept here so the browser card can draw them. */
export const INLINE_TASTE_ROUNDS: readonly InlineTasteRound[] = [
  {
    index: 1,
    prompt: "Do you like this one or this one?",
    left: {
      label: "A · Quiet and spacious",
      caption: "Soft light, lots of open space, calm type",
      kind: "still",
      previewId: "olson-kundig",
    },
    right: {
      label: "B · Bold and lively",
      caption: "Strong color, big type, more movement",
      kind: "video",
      previewId: "poolsuite",
    },
  },
  {
    index: 2,
    prompt: "Do you like this one or this one?",
    left: {
      label: "A · Bright and airy",
      caption: "Paper white, open margins, quiet contrast",
      kind: "still",
      previewId: "kinfolk",
    },
    right: {
      label: "B · Dark and moody",
      caption: "Deep ground, one bright accent, night light",
      kind: "still",
      previewId: "lando-norris",
    },
  },
  {
    index: 3,
    prompt: "Do you like this one or this one?",
    left: {
      label: "A · Photo led",
      caption: "A full picture carries the first screen",
      kind: "still",
      previewId: "synchronized-studio",
    },
    right: {
      label: "B · Type led",
      caption: "The headline is the picture",
      kind: "still",
      previewId: "pangram-pangram",
    },
  },
  {
    index: 4,
    prompt: "Do you like this one or this one?",
    left: {
      label: "A · Still and quiet",
      caption: "The page holds still after it appears",
      kind: "still",
      previewId: "aeon",
    },
    right: {
      label: "B · Slow movement",
      caption: "Pictures drift and the page keeps a gentle pace",
      kind: "video",
      previewId: "lusion",
    },
  },
];

export const INLINE_GALLERY_FALLBACK: readonly InlineGalleryCard[] = [
  {
    title: "Olson Kundig",
    description: "Space is shown as a sequence of openings, and the copy stays shorter than the view.",
    previewId: "olson-kundig",
    href: "https://olsonkundig.com/",
  },
  {
    title: "Kinfolk",
    description: "A quiet magazine layout with paper white space and a slow reading pace.",
    previewId: "kinfolk",
    href: "https://www.kinfolk.com/",
  },
  {
    title: "Poolsuite",
    description: "Bright color and a lively first screen with more movement.",
    previewId: "poolsuite",
    href: "https://poolsuite.net/",
  },
  {
    title: "Lando Norris",
    description: "Depth and a single object do the explaining, and the rest of the page stays out of the way.",
    previewId: "lando-norris",
    href: "https://landonorris.com/",
  },
];

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function previewHref(id: string): string {
  return `/gallery-preview/${encodeURIComponent(id)}.jpg`;
}

function treeButton(label: string, pressed: boolean, variant: "primary" | "secondary" | "ghost"): string {
  return `<button type="button" class="hh-btn hh-btn--${variant}" data-tree-button="${escapeHtml(label)}" aria-pressed="${pressed ? "true" : "false"}">${escapeHtml(label)}</button>`;
}

function tasteSide(side: InlineTasteSide, pick: string, field: string): string {
  const kind = side.kind === "video" ? "Short video · 4s" : "Still image";
  const on = field.trim().toLowerCase() === pick.toLowerCase();
  return `<article class="hh-taste__card" data-taste-side="${pick === "I like A" ? "left" : "right"}">
  <p class="hh-kicker">${escapeHtml(kind)}</p>
  <img src="${escapeHtml(previewHref(side.previewId))}" alt="${escapeHtml(side.label)}" width="640" height="400" />
  <h2>${escapeHtml(side.label)}</h2>
  <p>${escapeHtml(side.caption)}</p>
  ${treeButton(pick, on, "primary")}
</article>`;
}

export function renderInlineTaste(round: InlineTasteRound, field: string): string {
  const selected = field.trim().toLowerCase();
  return `  <div class="hh-interview-inline" data-interview-inline="taste" data-taste-round="${round.index}" data-tree-buttons data-tree-multi="false" role="group" aria-label="Taste pair">
  <p>Round ${round.index} of 4. Pick the one that feels closer to your site. There is no wrong answer.</p>
  <div class="hh-taste__pair">
    ${tasteSide(round.left, "I like A", field)}
    ${tasteSide(round.right, "I like B", field)}
  </div>
  <div class="hh-taste__more">
    ${treeButton("Both", selected === "both", "secondary")}
    ${treeButton("Neither", selected === "neither", "secondary")}
    ${treeButton("Skip taste finding", selected === "skip taste finding", "ghost")}
  </div>
</div>
`;
}

export function renderInlineGallery(cards: readonly InlineGalleryCard[], field: string): string {
  const selected = new Set(
    field
      .split(/,| and /i)
      .map((part) => part.trim().toLowerCase())
      .filter((part) => part !== ""),
  );
  const body = cards
    .map((card) => {
      const love = `Love ${card.title}`;
      const reject = `Not for me ${card.title}`;
      return `<article class="hh-site" data-url="${escapeHtml(card.href)}" data-preview="${escapeHtml(card.previewId)}">
  <a class="hh-site__open" href="${escapeHtml(card.href)}" target="_blank" rel="noopener noreferrer">Open site</a>
  <img class="hh-site__preview" src="${escapeHtml(previewHref(card.previewId))}" alt="Preview of ${escapeHtml(card.title)}" width="640" height="400" />
  <h2 class="hh-site__title">${escapeHtml(card.title)}</h2>
  <p class="hh-site__note">${escapeHtml(card.description)}</p>
  <div class="hh-site__votes">
    <button type="button" class="hh-btn ${selected.has(love.toLowerCase()) ? "hh-btn--primary" : "hh-btn--secondary"}" data-tree-button="${escapeHtml(love)}" aria-pressed="${selected.has(love.toLowerCase()) ? "true" : "false"}">Love</button>
    <button type="button" class="hh-btn hh-btn--secondary" data-tree-button="${escapeHtml(reject)}" aria-pressed="${selected.has(reject.toLowerCase()) ? "true" : "false"}">Not for me</button>
  </div>
</article>`;
    })
    .join("\n");
  return `  <div class="hh-interview-inline" data-interview-inline="gallery" data-tree-buttons data-tree-multi="true" role="group" aria-label="Gallery sites">
  <p>These are curated examples. Mark each one Love or Not for me. Skip if you would rather not.</p>
  <div class="hh-sites">
${body}
  </div>
  <div class="hh-taste__more">
    ${treeButton("Show me more", selected.has("show me more"), "secondary")}
    ${treeButton("Skip", selected.has("skip"), "ghost")}
  </div>
</div>
`;
}

export function currentInlineTasteRound(roundIndex: number): InlineTasteRound {
  return INLINE_TASTE_ROUNDS.find((round) => round.index === roundIndex) ?? INLINE_TASTE_ROUNDS[0]!;
}

/** Markup for Q-14 or Q-18. Empty for every other question. */
export function interviewInlineMarkup(
  question: Question,
  field: string,
  model?: { tasteRound?: InlineTasteRound | null; galleryCards?: readonly InlineGalleryCard[] },
): string {
  if (question.id === "Q-14") {
    const round = model?.tasteRound === undefined ? currentInlineTasteRound(1) : model.tasteRound;
    if (round === null) return "";
    return renderInlineTaste(round, field);
  }
  if (question.id === "Q-18") {
    const cards = model?.galleryCards !== undefined && model.galleryCards.length > 0 ? model.galleryCards : INLINE_GALLERY_FALLBACK;
    return renderInlineGallery(cards, field);
  }
  return "";
}

function isNodeRuntime(): boolean {
  return typeof process !== "undefined" && typeof process.versions?.node === "string";
}

function deskProjectDir(): string | null {
  if (!isNodeRuntime()) return null;
  const fromEnv = process.env.HH_E2E_PROJECT?.trim() || process.env.HH_DESK_PROJECT?.trim() || "";
  return fromEnv === "" ? null : fromEnv;
}

/** Server-only. Reads the current taste round and four gallery cards when the desk project is known. */
export function loadInterviewInlineModel(questionId: string): {
  tasteRound?: InlineTasteRound | null;
  galleryCards?: InlineGalleryCard[];
} {
  if (!isNodeRuntime()) return {};
  try {
    const require = process.getBuiltinModule?.("node:module")?.createRequire(import.meta.url);
    if (require === undefined) return {};
    const engine = require("@hitchhiker/engine") as typeof import("@hitchhiker/engine");
    const projectDir = deskProjectDir();
    if (questionId === "Q-14") {
      const taste = projectDir === null ? engine.emptyTaste() : engine.readTaste(projectDir);
      const round = engine.currentTasteRound(taste);
      if (round === null) return { tasteRound: currentInlineTasteRound(taste.round) };
      return {
        tasteRound: {
          index: round.index,
          prompt: round.prompt,
          left: {
            label: round.left.label,
            caption: round.left.caption,
            kind: round.left.kind,
            previewId: round.left.previewId,
          },
          right: {
            label: round.right.label,
            caption: round.right.caption,
            kind: round.right.kind,
            previewId: round.right.previewId,
          },
        },
      };
    }
    if (questionId === "Q-18") {
      const packFile =
        process.env.HH_GALLERY_FILE !== undefined && process.env.HH_GALLERY_FILE.trim() !== ""
          ? process.env.HH_GALLERY_FILE
          : `${engine.packagedPackage("knowledge")}/galleries/curated.json`;
      const pack = engine.loadGallery(packFile);
      const answers = projectDir === null ? [] : engine.loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
      const traits = projectDir === null ? [] : engine.readTaste(projectDir).traits;
      const picked =
        projectDir === null
          ? engine.pickTailoredFour(pack, { answers, traits })
          : engine.prepareTailoredGallery(projectDir, pack, answers).cards;
      const cards = engine.tailoredCards(picked).map((card) => ({
        title: card.title,
        description: card.description,
        previewId: card.previewId,
        href: card.href,
      }));
      return { galleryCards: cards.length > 0 ? cards : [...INLINE_GALLERY_FALLBACK] };
    }
  } catch {
    return {};
  }
  return {};
}

/** Server card hook. Browser callers get the default round and fallback sites. */
export function interviewInlineForQuestion(question: Question, field: string): string {
  if (question.id !== "Q-14" && question.id !== "Q-18") return "";
  const model = isNodeRuntime() ? loadInterviewInlineModel(question.id) : {};
  return interviewInlineMarkup(question, field, model);
}
