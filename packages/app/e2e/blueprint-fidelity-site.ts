/**
 * Frozen still-lake site used only to mint the Spec 030 fixture assets.
 * Tests never call this writer to refresh expected pictures.
 */
export const FIDELITY_COPY = {
  heroA: {
    heading: "Still water at the lake",
    body: "A quiet first screen for the shoreline visit, with live type and a glass panel.",
  },
  heroB: {
    heading: "Dusk settles on the lake",
    body: "The second approved hero keeps live type and changes the first-screen field.",
  },
  story: {
    heading: "The path keeps the same light",
    body: "Walk the quiet path beside the lake and keep the copy readable on a phone.",
  },
  offer: {
    heading: "Book a shoreline hour",
    body: "Choose a still hour by the water. The words stay in the page, not in a picture.",
  },
} as const;

export type HeroRevision = "A" | "B";

export interface FidelitySiteOptions {
  hero: HeroRevision;
  layoutMiss?: boolean;
  swapIds?: boolean;
  staleHero?: boolean;
  endFrameMiss?: boolean;
  clips?: { heroStory: string; storyOffer: string };
}

const PALETTE = {
  paper: "#f4f1ea",
  ink: "#1a1a1a",
  lake: "#1f6b4a",
  gold: "#c4a35a",
  rust: "#8c3a2f",
  navy: "#1a2744",
  amber: "#d4a017",
  dusk: "#1b3a4b",
  copper: "#c46b4a",
  miss: "#ff00aa",
} as const;

export function fidelitySiteHtml(options: FidelitySiteOptions): string {
  const hero = options.staleHero === true ? "A" : options.hero;
  const heroCopy = hero === "B" ? FIDELITY_COPY.heroB : FIDELITY_COPY.heroA;
  const heroField = options.layoutMiss === true ? PALETTE.miss : hero === "B" ? PALETTE.dusk : PALETTE.lake;
  const heroMark = hero === "B" ? PALETTE.copper : PALETTE.gold;
  const heroId = options.swapIds === true ? "story" : "hero";
  const storyId = options.swapIds === true ? "hero" : "story";
  const clips = options.clips ?? {
    heroStory: "./hero-story.mp4",
    storyOffer: "./story-offer.mp4",
  };
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="description" content="A quiet shoreline hour beside the still lake.">
  <title>Site still lake visit</title>
  <link rel="stylesheet" href="./site.css">
</head>
<body>
  <a class="skip" href="#hero">Skip to the lake</a>
  <header>
    <nav aria-label="Lake sections">
      <a href="#hero">Hero</a>
      <a href="#story">Story</a>
      <a href="#offer">Offer</a>
      <button type="button" id="visit-toggle" aria-expanded="false" aria-controls="visit-panel">Visit hours</button>
    </nav>
    <div id="visit-panel" hidden>Shoreline hours stay open from morning until the last still light.</div>
  </header>
  <main>
    <section id="${heroId}" data-section="${heroId}" data-hero-revision="${hero}" tabindex="-1" style="--field:${heroField};--mark:${heroMark}">
      <div class="identity" aria-hidden="true"><span></span><span></span><span></span></div>
      <div class="mark" aria-hidden="true"></div>
      <img class="poster" data-poster data-main-subject src="./hero-story-end.png" alt="" width="120" height="68">
      <div class="glass">
        <h1>${heroCopy.heading}</h1>
        <p data-pitch>${heroCopy.body}</p>
        <a class="cta" data-primary href="./#offer">Book a shoreline hour</a>
      </div>
    </section>
    ${seamHtml("hero-story", clips.heroStory, options.endFrameMiss === true)}
    <section id="${storyId}" data-section="${storyId}" style="--field:${PALETTE.paper};--mark:${PALETTE.rust};--ink:${PALETTE.ink}">
      <div class="identity" aria-hidden="true"><span></span><span></span><span></span></div>
      <div class="mark" aria-hidden="true"></div>
      <div class="glass glass-ink">
        <h2>${FIDELITY_COPY.story.heading}</h2>
        <p>${FIDELITY_COPY.story.body}</p>
      </div>
    </section>
    ${seamHtml("story-offer", clips.storyOffer, false)}
    <section id="offer" data-section="offer" style="--field:${PALETTE.navy};--mark:${PALETTE.amber}">
      <div class="identity" aria-hidden="true"><span></span><span></span><span></span></div>
      <div class="mark" aria-hidden="true"></div>
      <div class="glass">
        <h2>${FIDELITY_COPY.offer.heading}</h2>
        <p>${FIDELITY_COPY.offer.body}</p>
      </div>
    </section>
  </main>
  <footer>Still-lake shoreline hours.</footer>
  <script src="./site.js"></script>
</body>
</html>
`;
}

function seamHtml(id: string, src: string, damagedEnd: boolean): string {
  return `<div class="seam" data-seam="${id}">
      <video class="seam-clip" data-seam-clip="${id}" src="${src}" muted playsinline preload="none"></video>
      <img class="seam-fallback" data-seam-fallback="${id}" alt="" src="./${id}-end.png" width="640" height="360">
      ${damagedEnd ? `<div class="seam-damage" data-damaged-end="${id}"></div>` : ""}
    </div>`;
}

export function fidelitySiteCss(): string {
  return `html, body { margin: 0; background: ${PALETTE.paper}; color: ${PALETTE.ink}; font-family: Georgia, serif; font-size: 16px; }
.skip { position: absolute; left: 8px; top: 8px; transform: translateY(-150%); min-width: 44px; min-height: 44px; padding: 0 12px; background: ${PALETTE.paper}; color: ${PALETTE.ink}; }
.skip:focus { transform: none; }
header { padding: 12px 16px; background: ${PALETTE.paper}; }
nav { display: flex; flex-wrap: wrap; gap: 8px; }
nav a, button, .cta { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; padding: 0 12px; }
a:focus-visible, button:focus-visible, section:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
section { position: relative; min-height: 100vh; padding: 72px 20px 32px; box-sizing: border-box; background: var(--field); color: ${PALETTE.paper}; }
.poster { position: absolute; top: 64px; right: 16px; width: 120px; height: 68px; object-fit: cover; }
.cta { margin-top: 16px; background: ${PALETTE.paper}; color: ${PALETTE.ink}; text-decoration: none; }
footer { padding: 16px; background: ${PALETTE.paper}; color: ${PALETTE.ink}; }
#story, [data-section="story"] { color: ${PALETTE.ink}; }
.identity { position: absolute; top: 16px; left: 16px; display: flex; gap: 8px; }
.identity span { width: 28px; height: 28px; border-radius: 4px; }
.identity span:nth-child(1) { background: ${PALETTE.paper}; }
.identity span:nth-child(2) { background: ${PALETTE.ink}; }
.identity span:nth-child(3) { background: ${PALETTE.lake}; }
.mark { position: absolute; top: 0; left: 0; right: 0; height: 48px; background: var(--mark); }
.glass { max-width: 36rem; margin-top: 24px; padding: 24px; border: 1px solid rgba(244, 241, 234, 0.45); background: rgba(244, 241, 234, 0.16); }
.glass-ink { border-color: rgba(26, 26, 26, 0.35); background: rgba(244, 241, 234, 0.72); }
h1, h2 { margin: 0 0 12px; line-height: 1.2; }
p { margin: 0; max-width: 38rem; line-height: 1.5; }
.seam { position: relative; min-height: 70vh; background: ${PALETTE.ink}; }
.seam-clip, .seam-fallback { display: block; width: 100%; height: 70vh; object-fit: cover; background: ${PALETTE.ink}; touch-action: pan-y; }
.seam-fallback { display: none; }
.seam-damage { position: absolute; inset: 0; background: ${PALETTE.miss}; }
@media (max-width: 767px) {
  section { min-height: 70vh; }
  .seam, .seam-clip, .seam-fallback { min-height: 50vh; height: 50vh; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
  .seam-clip { display: none; }
  .seam-fallback { display: block; }
}
`;
}

export function fidelitySiteJs(): string {
  return `const toggle = document.getElementById("visit-toggle");
const panel = document.getElementById("visit-panel");
if (toggle && panel) {
  const setOpen = (open) => {
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    panel.hidden = !open;
  };
  toggle.addEventListener("click", () => setOpen(toggle.getAttribute("aria-expanded") !== "true"));
  toggle.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setOpen(toggle.getAttribute("aria-expanded") !== "true");
    }
  });
}
const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
for (const clip of document.querySelectorAll("[data-seam-clip]")) {
  if (!(clip instanceof HTMLVideoElement)) continue;
  const sync = () => {
    if (reduce.matches) {
      clip.pause();
      clip.removeAttribute("autoplay");
      return;
    }
    const seam = clip.closest("[data-seam]");
    if (!(seam instanceof HTMLElement) || !Number.isFinite(clip.duration) || clip.duration <= 0) return;
    const rect = seam.getBoundingClientRect();
    const span = Math.max(1, rect.height + window.innerHeight);
    const progress = Math.min(1, Math.max(0, (window.innerHeight - rect.top) / span));
    clip.currentTime = progress * Math.max(0, clip.duration - 0.05);
  };
  clip.addEventListener("loadedmetadata", sync);
  window.addEventListener("scroll", sync, { passive: true });
  sync();
}
`;
}
