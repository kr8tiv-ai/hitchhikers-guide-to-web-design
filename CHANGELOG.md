# Changelog

All notable changes to the Hitchhiker's Guide are written here.
The publishable package is `hitchhikers-guide` in `packages/cli`.
`hh --version` reads that file.
The private workspace root stays at `0.0.0` and is not the package npm would receive.

This file does not publish. Do not npm publish. Do not git push. Creating the `v0.1.0` tag is not a step in this file. The tag and the registry upload need Matt's explicit yes.

## Unreleased

### Added

- Spec 039 asks the user to connect Grok before the interview starts. The desk finds the Grok tools, offers Install the Grok tools only after a yes, starts the official `grok login` browser flow, and checks the subscription with a status command or one tiny CLI request. The status stays visible as Grok connected or Grok not connected, and Reconnect starts the same official flow. The guide never asks for a password and never reads or stores sign-in details. The guided sample can still open with no credentials.
- Spec 036b writes a scene spec for every generated scene, checks background plates for baked text, cards, and duplicate subjects, reviews motion in both scroll directions, checks lighting continuity, saves accepted corrections as regression lessons, and shows a four-pass review panel on the desk. Pass 4 reads the Spec 036a viewport, resilience, link, performance, and typography report. Compare serves the exported CSS and images with that report. Compare reuses the route design-gate report while the exported site and DESIGN.md stay unchanged. The zoom gate measures painted text and element edges after 200% zoom. Lighting continuity compares nearby samples inside one stretch of a transition. The offline pack sample wraps headings so that zoom stays inside a 320px phone. The Mostly Towels sample clip is checked on both sample seams. A seam repair prefers a hand-made clip import when the signed-in Grok CLI cannot pin a last frame. Missing ffmpeg is a reasoned skip.
- Spec 035 lets the owner turn on Select element in the desk live preview, click one element, and run a bounded Grok CLI edit with before-and-after review, Accept, and Revert. The inspector is injected only when the desk serves `/site-preview/` and never lands in the exported site. History stays in `.hitchhiker/qa/element-edits.json`. Paid per-call xAI APIs stay opt-in.
- Spec 034 lets `node scripts/start.mjs` start on Node 22 through the current release without requiring Corepack. The packed CLI ships the MIT LICENSE and README. A release waits for Playwright E2E and the audit on the same commit. The Blueprint Desk imports a hand-made scene image for any section and an mp4 clip for any transition, then approves them through the same hash and export path. Imports cost $0 and call no provider.
- Spec 032 makes **Repair this section** run one targeted Grok CLI fix for the named section and dimension, keep every repair request, compare that section at desktop and phone widths, and let the owner accept or revert. Confirming a taste rule re-locks `DESIGN.md` when the lock already matched, so the Blueprint Desk stays visible. Paid per-call xAI APIs stay opt-in.
- Spec 027 records the approved design revision separately from the exported, queued, built, and verified site. Export alone offers Build. After an edit, only the affected tasks rebuild, the last successful site stays on `/site-preview/` with an older-revision label, and Build my website, Start build, Rebuild, and `hh build --resume` share one path. The desk opens a live preview in a new tab. Paid per-call xAI APIs stay opt-in.

### Fixed

- Spec 029 records expected visual checks before the compare gate scores a page. A pass needs evidence from the correct route, section, output, and revision. Missing or duplicate section targets are reported instead of a whole-page fallback. Motion with no locked video is not-applicable. Missing ffmpeg is a reasoned skip, and `hh doctor` plus the Blueprint Desk say when motion is unverified. V1 scene blueprints cover the home page section lineup; additional routes use route-aware page comps. Compare serves the current stack output from an isolated candidate folder and leaves the last good `preview.zip` in place when a candidate fails.
- Spec 028 gives the desk, the guided sample, and `hh imagine next` one typed Imagine action. A button draws only the section or seam it names. Titles such as "How to order" stay scene draws. Remaining sections or seams stay available as an explicit batch. Subscription and guided draws show `$0 API cost (Grok subscription)` and the true output count. Paid quotes bill only new work, including every resubmitted source image.
- The console gate waits until the network is idle before it closes each review width. Chrome asks for the linked icon after load, and closing immediately could miss that request or cut one that was still in flight. A missing icon still fails the gate.
- Desk form posts stay accepted when Chromium sends `Origin: null` because the desk sets `Referrer-Policy: no-referrer`. The desk rejects a foreign Origin.
- The Blueprint Desk build button keeps the **Build my website** label for a first build. After the approvals change, the same button reads **Rebuild**.
- Spec 026 resumes only matching unfinished Imagine jobs and gives redraws fresh submissions. A finished clip is never relabelled as the output of a changed prompt. `generation.json` updates serialize across workers. Ambiguous paid submissions stay `needs-review` and are not resent. A paid tweak keeps its hold across a dropped response, and ambient draws lock per section before a new hold is allocated. The signed-in Grok CLI refuses an unpinned video seam, CLI timeouts and exit codes surface redacted stderr, and crash-safe writes keep the previous state file if replacement fails.
- Spec 025 binds every desk write to the project session on the page. A stale Mostly Towels tab gets HTTP 409 and does not draw on a real project. Sample forms no longer carry a hidden spend confirmation. A signed-in Grok CLI failure stays on the free path: the paid xAI REST API runs only after a separate confirmation, a fresh budget hold, and `media.json` `api: true`. A saved `XAI_API_KEY` alone still spends nothing. When the Grok CLI is not on PATH and browser Imagine is on, the desk draws with the browser instead of treating a missing CLI spawn as the only free path.

### Added

- Spec 024 cleaned up the desk UI after a read-only pass over the studio, blueprint, seam, compare, and Mostly Towels screens. The blueprint desk uses the wide board, scene and seam options sit in a comparison grid, compare pairs sit side by side, and the guided sample has a step rail. A tweak's before-and-after preview keeps its desktop side-by-side layout. None of the seven candidate UI libraries were adopted. The subscription-first Grok CLI and Grok Imagine base is unchanged.
- Spec 023 inspected [open-gsd/gsd-core](https://github.com/open-gsd/gsd-core) at 1.26.0 and the `next` branch. No orchestration change was imported. The README now describes the finished V1 workflow, including the subscription-first Grok CLI and Grok Imagine base, Quick, Studio, and Cinematic, visual identity, production layers, consistent or per-seam transitions, reversible visual edits, bounded compare, mobile choreography, the Mostly Towels guided sample, and [ATTRIBUTION.md](ATTRIBUTION.md).


- [docs/imagine-first.md](docs/imagine-first.md) describes the sketch flow: draw, pick, change, approve, motion clips, build to the approved sketch, and the compare that can pause the queue. It lists the files, the `design.comps`, `design.motionRefs`, and `design.compare` defaults, the provider order, and the API-path cost of one 5-page site.
- `hh doctor` names the Imagine path that would draw comps. The default sentence is the Grok sign-in. A key in `XAI_API_KEY` or the OS keychain adds that the API is ready, and the key is not printed.
- [docs/secrets.md](docs/secrets.md) says where that key lives, and that the desk settings checkbox does not turn the API path on. The switch is `"api": true` in `.hitchhiker/assets/media.json`.
- [docs/imagine-blueprints.md](docs/imagine-blueprints.md) describes scene options, transition clips, and the `spec/` package for Grok Build. `hh imagine` quotes a paid batch and waits for `--yes`.
- The blueprint desk and `hh imagine` offer Quick, Studio, and Cinematic, with a pre-flight count and a subscription or opted-in API cost. Explore more still expands one section or seam.
- Motion clips, transition previews, and the exported build package reuse content hashes when their inputs are unchanged. Cache invalidation never deletes owner uploads or approved candidates.
- Approving the hero writes `.hitchhiker/visual-identity.json`. Later scene, seam, motion, and export prompts carry that identity.
- The blueprint desk picks a scene thumbnail and a written change, then shows the original and the tweak side by side. A single section or seam redraw leaves the other approved work in place. Paid API quotes on a seam or section form match that redraw, including Explore more.
- The Grok Build handoff replaces only its own block, lists the exported prompts, and the export cache checks `spec/SPEC.md`, `spec/DESIGN.md`, `spec/STACK.md`, and at least one `spec/prompts/*.md`. A seam motion note is part of that cache key.
- Locked scenes export a production layer manifest at `.hitchhiker/blueprint-layers.json`, `spec/LAYERS.json`, and `spec/LAYERS.md`. Words stay live HTML. Optional glass, ambient clips, GLB models, and shaders keep fallbacks. Blueprint pictures and clips stay visual truth, not page assets.
- Paid xAI REST draws stay off unless `.hitchhiker/assets/media.json` sets `api: true`. A saved key alone does not start a paid call.
- Scene and seam draws take a lock, recover interrupted jobs on restart, and keep approved files. Quotes match the draw counts. Subscription mode shows `$0 API cost (Grok subscription)`.
- Owner JPEG, PNG, and WebP uploads keep their bytes and sniffed format. Generated stills use the format Imagine returned.
- A hero swap or revert rewrites `.hitchhiker/visual-identity.json` and marks later sections stale. Each scene and seam keeps an approval history with Revert to previous version.
- Blueprint Desk shows one next action, a Transition Motion Style selector, and agency seam presets. Export writes motion grammar into `spec/DESIGN.md` and `spec/STACK.md`, checks locked hashes, and rewrites only changed prompts.
- [ATTRIBUTION.md](ATTRIBUTION.md) credits Hallmark, Impeccable, Taste Skill, Emil Kowalski's Skills, Jakub Krehel's Skills, and Google DESIGN.md.
- Built sections compare against locked scene and seam blueprints across composition, spacing, typography, lighting, colour, motion, and responsiveness. A miss repairs only the failing section, at most `design.compare.maxRepairRounds` times, then pauses for owner review with the side-by-side composite and `.hitchhiker/qa/blueprint-compare-<promptId>.json`. Setup prompts skip that compare. Typography reads the rendered section. Seam recordings stay on the named transition. The desk shows the paused prompt's report and serves the compare pictures.
- Locked scenes and seams export a mobile choreography block: unpin below 768px, 44px tap targets, WebGL fallback on phones, one `gsap.ticker` loop, and a reduced-motion handover. `spec/STACK.md` and each numbered prompt carry those rules plus Core Web Vitals and asset-weight ceilings. QA checks 390x844 overflow, tap size, pinned spacers, WebGL fallbacks, reduced-motion handovers, between-breakpoint awkward layout, built-file budgets, and extra `requestAnimationFrame` loops beside GSAP.
- The Playwright suite `packages/app/e2e/blueprint-end-to-end.spec.ts` walks the Imagine blueprint loop from a JPEG owner reference through **Build my website**, then checks the built page against the locked blueprints, mobile choreography, reduced motion, and the performance budget. Imagine and Grok Build stay stubbed. Paid API spend stays at $0.
- **Try the Guided Sample (Mostly Towels)** walks Describe, Imagine, Approve, Build, and Preview in an isolated workspace. The run needs no credentials, no network, and $0. Bundled stills and seam clips stand in for Imagine. A local preview serves the built towel page.

## 0.1.0

Alpha, prepared 2026-10-22. The local desk, the six phases, the quality gates, Elevate, and launch-behind-a-yes are in the tree. The CLI can be packed on this computer. It is not on npm until a person publishes it.

### Added

- `packages/cli` is `0.1.0`. `hh --version` prints `0.1.0`, then a newline, with no leading `v`.
- This changelog.
- [docs/RELEASE-v0.1.md](docs/RELEASE-v0.1.md), the checklist for Specs 01, 02, and 03. It names each acceptance test by file. It also names the two human steps, the `v0.1.0` tag and the registry upload, and both need Matt's explicit yes.
- The README status is alpha. [Try it](README.md#try-it) names `npx hitchhikers-guide` as the package entry, and says the registry copy is still waiting. The clone command `node scripts/start.mjs` is the door that opens today.

### Unchanged on purpose

- The 242f hero at the top of the README (the picture, `docs/assets/hero.gif`, and `docs/assets/hero.png`) is the same picture.
- The root `package.json` stays private at `0.0.0`.
- No tag was created. No registry upload was run. No site was deployed.

### Not in this version

- The registry upload for `0.1.0` has not happened.
- The `v0.1.0` tag does not exist yet.
- Cloud mode, and the other items still open on the roadmap.

## 0.0.0

Everything before this alpha: the private workspace, and the CLI while its own version field was still `0.0.0`. Those commits are the history. They are not a release.
