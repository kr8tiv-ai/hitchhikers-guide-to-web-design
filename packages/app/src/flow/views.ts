/**
 * Self-contained screens for taste, the tailored gallery, logo ideas, and sections.
 * Phase 2 places these same views in the chat.
 */

import {
  SECTION_TRANSITIONS,
  assumedLabel,
  clickToEditHint,
  currentTasteRound,
  readyForBuild,
  sampleFontPairings,
  sectionProgress,
  tasteSummary,
  tailoredCards,
  type FlowState,
  type GalleryEntry,
  type LogoState,
  type SectionFlowState,
  type TasteState,
  type TailoredState,
} from "@hitchhiker/engine";
import { galleryPreviewHref, previewIdOf } from "./preview-file.ts";

export function renderTasteView(taste: TasteState, flow: FlowState): string {
  const round = currentTasteRound(taste);
  if (round === null) {
    const label = assumedLabel({
      id: "taste",
      label: "Taste",
      value: tasteSummary(taste),
      assumed: taste.assumed,
    });
    return `<section id="hh-taste" data-phase="done">
  <p class="hh-kicker">Part 3 of 6 · Finding your taste</p>
  <h1 class="hh-headline">Taste is saved</h1>
  <p>${escapeHtml(label)}</p>
  ${taste.assumed ? `<p><a class="hh-btn" href="/taste?change=1">Change taste</a></p>` : ""}
  <p><a class="hh-btn hh-btn--primary" href="/gallery">See four sites picked for you</a></p>
  ${staleNote(flow, "taste")}
</section>`;
  }
  return `<section id="hh-taste" data-round="${round.index}">
  <p class="hh-kicker">Part 3 of 6 · Finding your taste</p>
  <h1 class="hh-headline">${escapeHtml(round.prompt)}</h1>
  <p>Round ${round.index} of 4. Pick the one that feels closer to your site. There is no wrong answer.</p>
  <div class="hh-taste__pair">
    ${tasteCard(round.left, "left")}
    ${tasteCard(round.right, "right")}
  </div>
  <div class="hh-taste__more">
    ${flowButton("taste", "both", "Both")}
    ${flowButton("taste", "neither", "Neither")}
    ${flowButton("taste", "skip", "Skip taste finding")}
  </div>
</section>`;
}

export function renderTailoredGallery(
  cards: readonly GalleryEntry[],
  state: TailoredState,
  taste: TasteState,
  matchPending = false,
): string {
  if (state.skipped) {
    return `<section id="hh-gallery" data-phase="skipped">
  <h1 class="hh-headline">Gallery skipped</h1>
  <p>You can open the gallery later and mark sites you like.</p>
  <p><a class="hh-btn hh-btn--primary" href="/logo-ideas">Continue to the logo</a></p>
</section>`;
  }
  if (state.continued) {
    return `<section id="hh-gallery" data-phase="done">
  <h1 class="hh-headline">These sites are saved</h1>
  <p><a class="hh-btn hh-btn--primary" href="/logo-ideas">Continue to the logo</a></p>
</section>`;
  }
  if (cards.length === 0) {
    return `<section id="hh-gallery" data-phase="empty">
  <h1 class="hh-headline">No sites matched</h1>
  <p>The pack has nothing left to show. Skip the gallery, or open it again after more answers.</p>
  ${flowButton("gallery", "skip", "Skip", "hh-btn")}
</section>`;
  }
  const models = tailoredCards(cards);
  const body = models
    .map((card) => {
      const id = previewIdOf(card.entry);
      const reaction = state.reactions.find((row) => row.url === card.entry.url)?.reaction ?? "";
      return `<article class="hh-site" data-url="${escapeHtml(card.href)}" data-preview="${escapeHtml(id)}">
  <a class="hh-site__open" href="${escapeHtml(card.href)}" target="_blank" rel="noopener noreferrer">Open site</a>
  <img class="hh-site__preview" src="${escapeHtml(galleryPreviewHref(id))}" alt="Preview of ${escapeHtml(card.title)}" width="640" height="400" />
  <h2 class="hh-site__title">${escapeHtml(card.title)}</h2>
  <p class="hh-site__note">${escapeHtml(card.description)}</p>
  <div class="hh-site__votes">
    ${flowButton("gallery", "love", reaction === "love" ? "Loved" : "Love", reaction === "love" ? "hh-btn hh-btn--primary" : "hh-btn", card.href)}
    ${flowButton("gallery", "not-for-me", "Not for me", "hh-btn", card.href)}
  </div>
</article>`;
    })
    .join("\n");
  const assumed = taste.assumed
    ? `<p class="hh-assumed">${escapeHtml(assumedLabel({ id: "taste", label: "Taste", value: tasteSummary(taste), assumed: true }))} <a href="/taste?change=1">Change</a></p>`
    : "";
  return `<section id="hh-gallery" data-phase="picking" data-round="${state.round}" data-match="${matchPending ? "pending" : "ready"}">
  <p class="hh-kicker">Part 3 of 6 · Four sites picked for you · Round ${Math.max(state.round, 1)}</p>
  <h1 class="hh-headline">I picked these four sites from what you described.</h1>
  <p>These are curated examples. Mark each one Love or Not for me. Your reactions choose the next four. Skip if you would rather not.</p>
  ${assumed}
  <div class="hh-sites">${body}</div>
  <div class="hh-taste__more">
    ${flowButton("gallery", "continue", "Continue with these", "hh-btn hh-btn--primary")}
    ${flowButton("gallery", "more", "Show four more like these")}
    ${flowButton("gallery", "skip", "Skip")}
  </div>
</section>`;
}

export function renderLogoView(logo: LogoState, brandName: string, hasLogoAnswer: boolean, savedLogoHref = ""): string {
  const pairs = sampleFontPairings()
    .map((pair) => `<li>${escapeHtml(pair.sample)}</li>`)
    .join("");
  if (logo.uploaded) {
    const art =
      logo.options[0]?.svg !== undefined && logo.options[0].svg !== ""
        ? `<div class="hh-logo__art">${logo.options[0].svg}</div>`
        : savedLogoHref === ""
          ? ""
          : `<img class="hh-logo__saved" src="${escapeHtml(savedLogoHref)}" alt="Saved logo" />`;
    return `<section id="hh-logo" data-phase="added">
  <p class="hh-kicker">Part 4 of 6 · Brand and look</p>
  <h1 class="hh-headline">Your logo is saved</h1>
  <p>The branding kit uses this file. Check it before you continue.</p>
  ${art}
  <ul class="hh-fonts">${pairs}</ul>
  ${flowButton("logo", "save", "Use this logo", "hh-btn hh-btn--primary")}
</section>`;
  }
  if (hasLogoAnswer && logo.options.length === 0) {
    return `<section id="hh-logo" data-phase="upload">
  <h1 class="hh-headline">Upload your logo</h1>
  <form method="post" action="/flow/logo" enctype="multipart/form-data">
    <input type="hidden" name="csrf" value="{{csrf}}" />
    <input type="hidden" name="from" value="{{from}}" />
    <input type="hidden" name="action" value="upload" />
    <input type="file" name="logo" accept=".svg,.png,.jpg,.jpeg,.webp" />
    <button class="hh-btn hh-btn--primary" type="submit">Upload my own logo</button>
  </form>
</section>`;
  }
  const cards = logo.options
    .map((option) => {
      const picked = logo.pickedId === option.id;
      return `<article class="hh-logo${picked ? " is-picked" : ""}">
  <div class="hh-logo__art">${option.svg}</div>
  <h2>${escapeHtml(option.title)}</h2>
  <p>${escapeHtml(option.caption)}</p>
  ${flowButton("logo", "pick", picked ? "Picked" : "Pick this", picked ? "hh-btn hh-btn--primary" : "hh-btn", option.id)}
</article>`;
    })
    .join("\n");
  return `<section id="hh-logo" data-phase="ideas">
  <p class="hh-kicker">Part 4 of 6 · Brand and look</p>
  <h1 class="hh-headline">No problem. I made three logo ideas for ${escapeHtml(brandName)}.</h1>
  <p>Pick one, and I will refine it with you. It goes into your branding kit. Grok Imagine uses your Grok subscription. The paid API stays off unless you chose it.</p>
  <div class="hh-logos">${cards}</div>
  <div class="hh-taste__more">
    ${flowButton("logo", "refine", "Refine the one I picked", "hh-btn hh-btn--primary")}
    ${flowButton("logo", "more", "Show three more ideas")}
    ${flowButton("logo", "upload", "Upload my own logo")}
    ${logo.pickedId !== null ? flowButton("logo", "save", "Save this logo", "hh-btn hh-btn--primary") : ""}
  </div>
  <h2>Font pairings</h2>
  <ul class="hh-fonts">${pairs}</ul>
</section>`;
}

export function renderSectionView(
  state: SectionFlowState,
  brandName: string,
  buildError = "",
  jobId = "",
  siteReady = false,
  rebuildNeeded = false,
): string {
  if (!state.designing) {
    const rows = state.sections
      .map((section) => {
        const on = section.included;
        return `<div class="hh-section-row">
  <div><strong>${escapeHtml(section.title)}</strong><p>${escapeHtml(section.purpose)}</p></div>
  <span>${on ? "Included" : "Off"}</span>
  ${flowButton("sections", "toggle", on ? "Turn off" : "Turn on", "hh-btn", section.id)}
</div>`;
      })
      .join("\n");
    return `<section id="hh-sections" data-phase="choose">
  <p class="hh-kicker">Part 5 of 6 · Sections</p>
  <h1 class="hh-headline">Which sections should your site have?</h1>
  <p>I picked the ones your answers need. Turn any of them on or off, then we design them one at a time.</p>
  ${rows}
  <form method="post" action="/flow/sections">
    <input type="hidden" name="csrf" value="{{csrf}}" />
    <input type="hidden" name="from" value="{{from}}" />
    <input type="hidden" name="action" value="add" />
    <label>Add a section <input name="title" /></label>
    <button class="hh-btn" type="submit">Add a section</button>
  </form>
  ${flowButton("sections", "design", "Design the opening section", "hh-btn hh-btn--primary")}
</section>`;
  }
  const progress = sectionProgress(state);
  if (state.awaitingTransition) {
    const buttons = SECTION_TRANSITIONS.map(
      (item) => `<article class="hh-transition">
  <h2>${escapeHtml(item.label)}</h2>
  <p>${escapeHtml(item.caption)}</p>
  ${flowButton("sections", "transition", item.label, "hh-btn", item.id)}
</article>`,
    ).join("\n");
    return `<section id="hh-sections" data-phase="transition">
  <p class="hh-kicker">Between sections</p>
  <h1 class="hh-headline">How should the page move from ${escapeHtml(progress.title)} to the next section?</h1>
  <p>Pick a transition. Each button plays a short preview.</p>
  <div class="hh-transitions">${buttons}</div>
  ${flowButton("sections", "everywhere", "Use this transition everywhere")}
  ${flowButton("sections", "back", "Go back")}
</section>`;
  }
  if (readyForBuild(state)) {
    const review = state.picks
      .map((pick) => `<li data-section="${escapeHtml(pick.sectionId)}" data-design="${escapeHtml(pick.optionId)}">${escapeHtml(pick.title)}</li>`)
      .join("");
    const building = jobId !== "" && !siteReady && buildError === "" ? `<p data-job="${escapeHtml(jobId)}">Building</p>` : "";
    const error = buildError === "" ? "" : `<p class="hh-error">${escapeHtml(buildError)}</p>${flowButton("sections", "build", "Retry", "hh-btn hh-btn--primary")}`;
    const build =
      buildError === "" && (rebuildNeeded || (jobId === "" && !siteReady))
        ? flowButton("sections", "build", rebuildNeeded ? "Rebuild the site" : "Build the site", "hh-btn hh-btn--primary")
        : "";
    const preview = siteReady ? `<p><a class="hh-btn" href="/site-preview/">Open the preview</a></p>` : "";
    return `<section id="hh-sections" data-phase="ready">
  <h1 class="hh-headline">Every chosen section has a design</h1>
  <p>${escapeHtml(clickToEditHint())}</p>
  <ul class="hh-picked">${review}</ul>
  ${building}
  ${error}
  ${build}
  ${preview}
  ${flowButton("sections", "back", "Go back")}
</section>`;
  }
  const options = state.options
    .map((option) => {
      const picked = state.picks.some((pick) => pick.optionId === option.id);
      return `<article class="hh-design${picked ? " is-picked" : ""}">
  <img src="/section-design/${escapeHtml(pathName(option.imageRel))}" alt="${escapeHtml(option.title)}" />
  <h2>${escapeHtml(option.title)}</h2>
  <p>${escapeHtml(option.caption)}</p>
  ${flowButton("sections", "pick", picked ? "Picked" : "Pick", picked ? "hh-btn hh-btn--primary" : "hh-btn", option.id)}
  ${flowButton("sections", "edit", "Edit this design", "hh-btn", option.id)}
</article>`;
    })
    .join("\n");
  return `<section id="hh-sections" data-phase="design">
  <p class="hh-kicker">Section ${progress.current} of ${progress.total} · ${escapeHtml(progress.title)}</p>
  <h1 class="hh-headline">Here are four designs for your ${escapeHtml(progress.title.toLowerCase())} section.</h1>
  <p>Each one uses your logo, your taste and your photos. These are wireframes until a real preview exists. Pick one, or ask for changes.</p>
  <p class="hh-edit-hint">${escapeHtml(clickToEditHint())}</p>
  <div class="hh-designs">${options}</div>
  <div class="hh-taste__more">
    ${flowButton("sections", "more", "Show four more")}
    ${flowButton("sections", "change", "Change this design")}
    ${flowButton("sections", "back", "Go back")}
  </div>
  <p class="hh-muted">${escapeHtml(brandName)}</p>
</section>`;
}

export function renderLocked(phase: string): string {
  return `<section id="hh-locked"><h1 class="hh-headline">Finish the earlier step first</h1><p>The ${escapeHtml(phase)} step stays closed until the step before it is approved.</p></section>`;
}

function tasteCard(side: { label: string; caption: string; kind: string; previewId: string }, choice: string): string {
  const kind = side.kind === "video" ? "Short video · 4s" : "Still image";
  return `<article class="hh-taste__card">
  <p class="hh-kicker">${escapeHtml(kind)}</p>
  <img src="${escapeHtml(galleryPreviewHref(side.previewId))}" alt="${escapeHtml(side.label)}" width="640" height="400" />
  <h2>${escapeHtml(side.label)}</h2>
  <p>${escapeHtml(side.caption)}</p>
  ${flowButton("taste", choice, "I like this one", "hh-btn hh-btn--primary")}
</article>`;
}

function flowButton(scope: string, action: string, label: string, klass = "hh-btn", value = ""): string {
  return `<form method="post" action="/flow/${scope}" class="hh-flow-form">
  <input type="hidden" name="csrf" value="{{csrf}}" />
  <input type="hidden" name="from" value="{{from}}" />
  <input type="hidden" name="action" value="${escapeHtml(action)}" />
  ${value === "" ? "" : `<input type="hidden" name="value" value="${escapeHtml(value)}" />`}
  <button class="${klass}" type="submit">${escapeHtml(label)}</button>
</form>`;
}

function staleNote(flow: FlowState, phase: string): string {
  if (!flow.stale.includes(phase as FlowState["phase"])) return "";
  return `<p class="hh-assumed">This step needs an update because an earlier answer changed.</p>`;
}

function pathName(rel: string): string {
  return rel.split("/").pop() ?? rel;
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
