/**
 * Self-contained screens for taste, the tailored gallery, logo ideas, and sections.
 * Phase 2 places these same views in the chat.
 */

import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import path from "node:path";
import {
  MOTION_COPY,
  MOTION_STYLES,
  SECTION_TRANSITIONS,
  VIDEO_CHOICES,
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
import { clipHasFrames, imageRel } from "./transition-clips.ts";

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
  <a class="hh-btn hh-btn--secondary hh-site__open" href="${escapeHtml(card.href)}" target="_blank" rel="noopener noreferrer">Open site</a>
  <img class="hh-site__preview" src="${escapeHtml(galleryPreviewHref(id))}" alt="Preview of ${escapeHtml(card.title)}" width="640" height="400" />
  <h2 class="hh-site__title">${escapeHtml(card.title)}</h2>
  <p class="hh-site__note">${escapeHtml(card.description)}</p>
  <div class="hh-site__votes">
    ${flowButton("gallery", "love", reaction === "love" ? "Loved" : "Love", reaction === "love" ? "hh-btn hh-btn--primary" : "hh-btn hh-btn--secondary", card.href)}
    ${flowButton("gallery", "not-for-me", "Not for me", "hh-btn hh-btn--secondary", card.href)}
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

export function renderLogoView(
  logo: LogoState,
  brandName: string,
  hasLogoAnswer: boolean,
  savedLogoHref = "",
  chosenFont = "",
  notice = "",
): string {
  const pairs = fontPairingChoices(chosenFont);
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
  <p>Added. The branding kit uses this file. Check it before you continue.</p>
  ${notice === "" ? "" : `<p class="hh-error">${escapeHtml(notice)}</p>`}
  ${art}
  <h2>Font pairings</h2>
  <div class="hh-fonts">${pairs}</div>
  ${flowButton("logo", "save", "Use this logo", "hh-btn hh-btn--primary")}
</section>`;
  }
  if (hasLogoAnswer && logo.options.length === 0) {
    return `<section id="hh-logo" data-phase="upload">
  <h1 class="hh-headline">Upload your logo</h1>
  ${notice === "" ? "" : `<p class="hh-error">${escapeHtml(notice)}</p>`}
  <form method="post" action="/flow/logo" enctype="multipart/form-data">
    <input type="hidden" name="csrf" value="{{csrf}}" />
    <input type="hidden" name="from" value="{{from}}" />
    <input type="hidden" name="action" value="upload" />
    <input type="file" name="logo" accept=".svg,.png,.jpg,.jpeg,.webp" required />
    <button class="hh-btn hh-btn--primary" type="submit">Upload my own logo</button>
  </form>
</section>`;
  }
  const pending = logo.options.some((option) => option.status === "loading");
  const failed = logo.imagineError !== "" || logo.options.some((option) => option.status === "failed");
  const cards = logo.options
    .map((option) => {
      const picked = logo.pickedId === option.id;
      const art =
        option.status === "ready" && option.imageRel !== ""
          ? `<img class="hh-logo__saved" src="/logo-idea/${escapeHtml(pathName(option.imageRel))}" alt="${escapeHtml(option.title)}" />`
          : option.svg !== ""
            ? `<div class="hh-logo__art">${option.svg}</div>`
            : option.status === "failed"
              ? `<p class="hh-error">This logo did not draw.</p>`
              : `<p class="hh-loading">Drawing this logo with Grok Imagine.</p>`;
      return `<article class="hh-logo${picked ? " is-picked" : ""}" data-status="${escapeHtml(option.status)}">
  ${art}
  <h2>${escapeHtml(option.title)}</h2>
  <p>${escapeHtml(option.caption)}</p>
  ${option.status === "ready" ? flowButton("logo", "pick", picked ? "Picked" : "Pick this", picked ? "hh-btn hh-btn--primary" : "hh-btn", option.id) : ""}
</article>`;
    })
    .join("\n");
  const error = logo.imagineError === "" ? "" : `<p class="hh-error">${escapeHtml(logo.imagineError)}</p>`;
  return `<section id="hh-logo" data-phase="ideas" data-imagine="${pending ? "pending" : "ready"}">
  <p class="hh-kicker">Part 4 of 6 · Brand and look</p>
  <h1 class="hh-headline">No problem. I made three logo ideas for ${escapeHtml(brandName)}.</h1>
  <p>Pick one, and I will refine it with you. It goes into your branding kit. Grok Imagine uses your Grok subscription. The paid API stays off unless you chose it.</p>
  ${pending ? `<p class="hh-loading" data-imagine-loading>Drawing the logo ideas with Grok Imagine.</p>` : ""}
  ${notice === "" ? "" : `<p class="hh-error">${escapeHtml(notice)}</p>`}
  ${error}
  ${failed && !pending ? flowButton("logo", "retry", "Retry", "hh-btn hh-btn--primary") : ""}
  <div class="hh-logos">${cards}</div>
  <form method="post" action="/flow/logo" class="hh-flow-form">
    <input type="hidden" name="csrf" value="{{csrf}}" />
    <input type="hidden" name="from" value="{{from}}" />
    <input type="hidden" name="action" value="refine" />
    <label>What should change? <input name="note" /></label>
    <button class="hh-btn hh-btn--primary" type="submit">Refine the one I picked</button>
  </form>
  <div class="hh-taste__more">
    ${flowButton("logo", "more", "Show three more ideas")}
    ${logo.pickedId !== null ? flowButton("logo", "save", "Save this logo", "hh-btn hh-btn--primary") : ""}
  </div>
  <form method="post" action="/flow/logo" enctype="multipart/form-data" class="hh-flow-form">
    <input type="hidden" name="csrf" value="{{csrf}}" />
    <input type="hidden" name="from" value="{{from}}" />
    <input type="hidden" name="action" value="upload" />
    <label>Upload my own logo <input type="file" name="logo" accept=".svg,.png,.jpg,.jpeg,.webp" required /></label>
    <button class="hh-btn" type="submit">Upload my own logo</button>
  </form>
  <h2>Font pairings</h2>
  <div class="hh-fonts">${pairs}</div>
</section>`;
}

export function renderSectionView(
  state: SectionFlowState,
  brandName: string,
  buildError = "",
  jobId = "",
  buildLine = "",
  siteReady = false,
  projectDir = "",
  transitionPending = false,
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
    const included = state.sections.filter((section) => section.included);
    const from = included[state.index];
    const to = included[state.index + 1];
    const fromPick = state.picks.find((pick) => pick.sectionId === from?.id);
    const toPick = state.picks.find((pick) => pick.sectionId === to?.id);
    const fromFile = pickImage(state, from?.id ?? "", projectDir);
    const toFile = pickImage(state, to?.id ?? "", projectDir);
    const fromImage = fromFile ? `/section-design/${escapeHtml(pathName(fromFile))}` : "";
    const toImage = toFile ? `/section-design/${escapeHtml(pathName(toFile))}` : "";
    const fromLook = (fromPick?.look ?? "").trim() || fromPick?.title || from?.title || "This section";
    const toLook = (toPick?.look ?? "").trim() || toPick?.title || to?.title || "Next section";
    const pairTotal = Math.max(included.length - 1, 1);
    const buttons = SECTION_TRANSITIONS.map((item) => {
      const clipRel =
        from !== undefined && to !== undefined ? `.hitchhiker/section-design/transition-${from.id}-${to.id}-${item.id}.mp4` : "";
      const file = path.join(projectDir, clipRel);
      const clipReady = projectDir !== "" && clipRel !== "" && clipIsPlayable(file) && clipHasFrames(file, fromFile, toFile);
      const clip = clipReady ? `/section-design/${path.basename(clipRel)}` : "";
      const preview =
        clip !== ""
          ? `<video class="hh-transition__clip" src="${escapeHtml(clip)}" muted loop playsinline autoplay></video>`
          : transitionPending
            ? `<p class="hh-loading" data-transition-loading>Making this transition preview.</p>`
            : `<div class="hh-transition__stage hh-transition__stage--${escapeHtml(item.id)}" data-from="${escapeHtml(fromPick?.optionId ?? "")}" data-to="${escapeHtml(toPick?.optionId ?? "")}">
    ${fromImage === "" ? "" : `<img class="hh-transition__from" src="${fromImage}" alt="${escapeHtml(from?.title ?? "This section")}" />`}
    ${toImage === "" ? "" : `<img class="hh-transition__to-image" src="${toImage}" alt="${escapeHtml(to?.title ?? "Next section")}" />`}
  </div>`;
      return `<article class="hh-transition" data-transition="${escapeHtml(item.id)}">
  ${preview}
  <h2>${escapeHtml(item.label)}</h2>
  <p>${escapeHtml(item.caption)}</p>
  <div class="hh-transition__actions">
    ${flowButton("sections", "transition", "Pick", "hh-btn hh-btn--primary", item.id)}
    ${flowButton("sections", "everywhere", "Use this transition everywhere", "hh-btn hh-btn--secondary", item.id)}
  </div>
</article>`;
    }).join("\n");
    const transitionError =
      state.transitionError.trim() === ""
        ? ""
        : `<p class="hh-error" data-transition-error>${escapeHtml(state.transitionError)}</p>
  ${flowButton("sections", "transition-retry", "Retry", "hh-btn hh-btn--primary")}`;
    return `<section id="hh-sections" data-phase="transition" data-imagine="${transitionPending ? "pending" : "ready"}">
  <p class="hh-kicker">Between sections · ${state.index + 1} of ${pairTotal}</p>
  <h1 class="hh-headline">How should the page move from ${escapeHtml(from?.title ?? progress.title)} to ${escapeHtml(to?.title ?? "the next section")}?</h1>
  <p>Pick a transition. Each preview moves the way that choice will move.</p>
  <div class="hh-transition-pair">
    <figure>
      ${fromImage === "" ? "" : `<img src="${fromImage}" alt="${escapeHtml(from?.title ?? "This section")}" />`}
      <figcaption><strong>${escapeHtml(from?.title ?? "This section")}</strong><span>${escapeHtml(fromLook)}</span></figcaption>
    </figure>
    <figure>
      ${toImage === "" ? "" : `<img src="${toImage}" alt="${escapeHtml(to?.title ?? "Next section")}" />`}
      <figcaption><strong>${escapeHtml(to?.title ?? "Next section")}</strong><span>${escapeHtml(toLook)}</span></figcaption>
    </figure>
  </div>
  ${transitionError}
  ${transitionPending ? `<p class="hh-loading" data-imagine-loading>Drawing the transition previews with Grok Imagine.</p>` : ""}
  <form method="post" action="/flow/sections" class="hh-flow-form">
    <input type="hidden" name="csrf" value="{{csrf}}" />
    <input type="hidden" name="from" value="{{from}}" />
    <input type="hidden" name="action" value="transition-note" />
    <label>How should this move? <input name="note" value="${escapeHtml(state.transitionNote ?? "")}" /></label>
    <button class="hh-btn" type="submit">Use these words</button>
  </form>
  <div class="hh-transitions">${buttons}</div>
  ${flowButton("sections", "back", "Go back")}
</section>`;
  }
  if (readyForBuild(state)) {
    const review = state.picks
      .map((pick) => {
        const section = state.sections.find((item) => item.id === pick.sectionId);
        const selectedFile = pickImage(state, pick.sectionId, projectDir);
        const sectionName = section?.title ?? pick.sectionId;
        const look = (pick.look ?? "").trim() || pick.title;
        return `<figure class="hh-picked__card" data-section="${escapeHtml(pick.sectionId)}" data-design="${escapeHtml(pick.optionId)}">
  <img src="/section-design/${escapeHtml(pathName(selectedFile))}" alt="${escapeHtml(sectionName)}" />
  <figcaption><strong>${escapeHtml(sectionName)}</strong><span>${escapeHtml(look)}</span></figcaption>
</figure>`;
      })
      .join("");
    const running = buildLine !== "" && buildError === "" && !siteReady;
    const building = running
      ? `<p${jobId === "" ? "" : ` data-job="${escapeHtml(jobId)}"`} data-build-progress>${escapeHtml(buildLine)}</p>`
      : "";
    const error = buildError === "" ? "" : `<p class="hh-error">${escapeHtml(buildError)}</p>${flowButton("sections", "build", "Retry", "hh-btn hh-btn--primary")}`;
    const build =
      !running && buildError === "" && (rebuildNeeded || !siteReady)
        ? flowButton("sections", "build", rebuildNeeded ? "Rebuild the site" : "Build the site", "hh-btn hh-btn--primary")
        : "";
    const preview = siteReady ? `<p><a class="hh-btn hh-btn--primary" href="/site-preview/">Open the built site</a></p>` : "";
    return `<section id="hh-sections" data-phase="ready"${running ? ' data-build="running"' : ""}>
  <h1 class="hh-headline">Every chosen section has a design</h1>
  <p>Review your choices. Go back to change a design.</p>
  <div class="hh-picked">${review}</div>
  ${building}
  ${error}
  ${build}
  ${preview}
  ${running ? "" : flowButton("sections", "back", "Go back")}
</section>`;
  }
  const pending = state.options.some((option) => option.status === "loading");
  const failed = state.imagineError !== "" || state.options.some((option) => option.status === "failed");
  const options = state.options
    .map((option) => {
      const picked = state.picks.some((pick) => pick.optionId === option.id);
      const picture =
        option.status === "ready"
          ? `<img src="/section-design/${escapeHtml(pathName(option.imageRel))}" alt="${escapeHtml(option.title)}" />`
          : option.status === "failed"
            ? `<p class="hh-error">This design did not draw.</p>`
            : `<p class="hh-loading">Drawing this design with Grok Imagine.</p>`;
      return `<article class="hh-design${picked ? " is-picked" : ""}" data-status="${escapeHtml(option.status)}">
  ${picture}
  <h2>${escapeHtml(option.title)}</h2>
  <p>${escapeHtml(option.caption)}</p>
  ${option.status === "ready" ? flowButton("sections", "pick", picked ? "Picked" : "Pick", "hh-btn hh-btn--primary", option.id) : ""}
  <details class="hh-design__edit">
    <summary>Edit this design</summary>
    <form method="post" action="/flow/sections" class="hh-flow-form hh-design__edit-form">
      <input type="hidden" name="csrf" value="{{csrf}}" />
      <input type="hidden" name="from" value="{{from}}" />
      <input type="hidden" name="action" value="edit" />
      <input type="hidden" name="value" value="${escapeHtml(option.id)}" />
      <label>What should change? <input name="note" /></label>
      <button class="hh-btn hh-btn--secondary" type="submit">Edit this design</button>
    </form>
  </details>
</article>`;
    })
    .join("\n");
  const error = state.imagineError === "" ? "" : `<p class="hh-error">${escapeHtml(state.imagineError)}</p>`;
  const currentId = state.sections.filter((section) => section.included)[state.index]?.id ?? "";
  const changeNote =
    state.changeNoteSection === currentId && state.changeNote.trim() !== ""
      ? `<p data-change-note>${escapeHtml(state.changeNote)}</p>`
      : "";
  return `<section id="hh-sections" data-phase="design" data-imagine="${pending ? "pending" : "ready"}">
  <p class="hh-kicker">Section ${progress.current} of ${progress.total} · ${escapeHtml(progress.title)}</p>
  <h1 class="hh-headline">Here are four designs for your ${escapeHtml(progress.title.toLowerCase())} section.</h1>
  <p>These variations use your brief and style preferences. Pick one, or ask for changes.</p>
  ${changeNote}
  ${pending ? `<p class="hh-loading" data-imagine-loading>Drawing these designs with Grok Imagine.</p>` : ""}
  ${error}
  ${failed && !pending ? flowButton("sections", "retry", "Retry", "hh-btn hh-btn--primary") : ""}
  <p class="hh-edit-hint">${escapeHtml(clickToEditHint())}</p>
  <div class="hh-designs">${options}</div>
  <div class="hh-taste__more">
    ${flowButton("sections", "more", "Show four more")}
    ${flowButton("sections", "back", "Go back")}
  </div>
  <p class="hh-muted">${escapeHtml(brandName)}</p>
</section>`;
}

export function renderMotionVideoStep(step: "motion" | "video" | "opening"): string {
  if (step === "motion") {
    const tiles = MOTION_STYLES.map((style) => {
      const copy = MOTION_COPY[style];
      return `<form method="post" action="/flow/sections" class="hh-flow-form">
  <input type="hidden" name="csrf" value="{{csrf}}" />
  <input type="hidden" name="from" value="{{from}}" />
  <input type="hidden" name="action" value="motion" />
  <input type="hidden" name="value" value="${escapeHtml(style)}" />
  <button type="submit" class="hh-motion-tile" data-motion-style="${escapeHtml(style)}">
    <span class="hh-motion-tile__preview" data-motion-preview="${escapeHtml(style)}"></span>
    <span class="hh-motion-tile__title">${escapeHtml(copy.title)}</span>
    <span class="hh-motion-tile__detail">${escapeHtml(copy.detail)}</span>
  </button>
</form>`;
    }).join("\n");
    return `<section id="hh-sections" class="hh-motion-video" data-phase="motion" data-motion-video>
  <p class="hh-kicker">Part 5 of 6 · Motion and video</p>
  <h1 class="hh-headline">How should the site move?</h1>
  <p>Each button plays a short preview. Pick one.</p>
  <div class="hh-motion-grid">${tiles}</div>
</section>`;
  }
  if (step === "video") {
    const chips = VIDEO_CHOICES.map(
      (choice) => `<form method="post" action="/flow/sections" class="hh-flow-form">
  <input type="hidden" name="csrf" value="{{csrf}}" />
  <input type="hidden" name="from" value="{{from}}" />
  <input type="hidden" name="action" value="video" />
  <input type="hidden" name="value" value="${escapeHtml(choice)}" />
  <button type="submit" class="hh-video-chip">${escapeHtml(choice)}</button>
</form>`,
    ).join("\n");
    return `<section id="hh-sections" class="hh-motion-video" data-phase="video" data-motion-video>
  <p class="hh-kicker">Part 5 of 6 · Motion and video</p>
  <h1 class="hh-headline">Where should video come from?</h1>
  <div class="hh-video-chips">${chips}</div>
</section>`;
  }
  return `<section id="hh-sections" class="hh-motion-video" data-phase="opening" data-motion-video>
  <p class="hh-kicker">Part 5 of 6 · Motion and video</p>
  <h1 class="hh-headline">What should the opening video show?</h1>
  <form method="post" action="/flow/sections" class="hh-flow-form">
    <input type="hidden" name="csrf" value="{{csrf}}" />
    <input type="hidden" name="from" value="{{from}}" />
    <input type="hidden" name="action" value="opening" />
    <label class="hh-opening">What should the opening video show?<input name="note" type="text" data-opening-video /></label>
    <button class="hh-btn hh-btn--primary" type="submit">Use these words</button>
  </form>
</section>`;
}

export function renderLocked(phase: string, href = "/taste", label = "Go back to the unfinished step"): string {
  return `<section id="hh-locked"><h1 class="hh-headline">Finish the earlier step first</h1><p>The ${escapeHtml(phase)} step stays closed until the step before it is approved.</p><p><a class="hh-btn hh-btn--primary" href="${escapeHtml(href)}">${escapeHtml(label)}</a></p></section>`;
}

function fontPairingChoices(chosenFont: string): string {
  return sampleFontPairings()
    .map((pair) => {
      const picked = chosenFont === pair.sample;
      return `<form method="post" action="/flow/logo" class="hh-flow-form">
  <input type="hidden" name="csrf" value="{{csrf}}" />
  <input type="hidden" name="from" value="{{from}}" />
  <input type="hidden" name="action" value="font" />
  <input type="hidden" name="value" value="${escapeHtml(String(pair.id))}" />
  <button class="${picked ? "hh-btn hh-btn--primary" : "hh-btn"}" type="submit">${picked ? "Picked: " : ""}${escapeHtml(pair.sample)}</button>
</form>`;
    })
    .join("\n");
}

function tasteCard(side: { label: string; caption: string; kind: string; previewId: string }, choice: string): string {
  return `<article class="hh-taste__card">
  <p class="hh-kicker">Still image</p>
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

function clipIsPlayable(file: string): boolean {
  if (!existsSync(file)) return false;
  let fd = -1;
  try {
    if (statSync(file).size < 32) return false;
    fd = openSync(file, "r");
    const buf = Buffer.alloc(12);
    const n = readSync(fd, buf, 0, 12, 0);
    return n >= 8 && buf.subarray(4, 8).toString("ascii") === "ftyp";
  } catch {
    return false;
  } finally {
    if (fd >= 0) closeSync(fd);
  }
}

function pickImage(state: SectionFlowState, sectionId: string, projectDir: string): string {
  if (sectionId === "") return "";
  const pick = state.picks.find((item) => item.sectionId === sectionId);
  if (pick === undefined) return "";
  const option = state.options.find((item) => item.id === pick.optionId);
  return option?.imageRel || imageRel(projectDir, pick.optionId) || `${pick.optionId}.png`;
}

function pathName(rel: string): string {
  return rel.split("/").pop() ?? rel;
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
