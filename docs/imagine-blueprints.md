# Imagine scene and transition blueprints

The pictures come before the code. After `DESIGN.md` is locked, Imagine draws scene options for each section, then short motion clips between those locked scenes. You pick. The build treats the picks as visual and motion blueprints. Words stay in the HTML. A blueprint is never dropped in as a page image or a background video.

Page sketches in [imagine-first.md](imagine-first.md) stay as they are. This path is the section lineup, the scene lock, the seam lock, and the Grok Build package.

## The flow

1. Lock `DESIGN.md`. Write or edit `sections.md`. Add owner pictures under `references/`, each marked inspiration or must appear. A JPEG, PNG, or WebP upload keeps its bytes.
2. Pick Quick, Studio, or Cinematic. The desk shows a pre-flight count of remaining hero candidates, later scene candidates, transition clips, and total outputs. Approved work is skipped. The signed-in Grok CLI stays the default. The summary shows the provider line and `$0 API cost (Grok subscription)` until paid API mode is opted in.
3. Ask for a scene quote. Confirm the spend. Quick draws 4 hero options, then 1 later scene. Studio draws the full option set. Cinematic draws 5 scene options and 720p clips. With no pictures Imagine uses `POST /v1/images/generations`. With pictures it uses `POST /v1/images/edits` and sends at most five. Later sections wait until the hero is locked, then send that hero first. Explore more expands one section or seam without changing the saved mode.
4. Pick one option, tweak one with the visual candidate picker and a written change, redraw the section, or import a hand-made Grok Imagine picture for any section. The import is recorded as imported, costs $0, and calls no provider. The desk shows Before and After pictures for that tweak. Nothing is approved until you say so. Approving the hero writes `.hitchhiker/visual-identity.json`. Later scene, seam, and export prompts carry that identity. A later hero swap or revert rewrites that file and marks later sections stale. Revert to previous version restores the prior approval.
5. When every scene is locked, ask for a transition quote. Confirm the spend. Each seam gets 1 clip in Quick and 3 clips in Studio or Cinematic from `grok-imagine-video-1.5`, about 6 seconds. The paid API path pins the first scene as `image` and the next scene as `last_frame`, then polls until the clip is saved. The signed-in Grok CLI cannot pin a last frame, so it refuses an unpinned video seam and offers a designed handover, a bring-your-own transition clip, or paid API generation after a separate opt-in. Transition Motion Style is Keep consistent animations, or Use different animations per seam, with an agency preset or a custom description.
6. Pick one clip, import a hand-made mp4 for any transition, change the motion words and redraw, swap a scene, revert a seam, or lock a designed handover. An imported clip uses the same approval, hash, revision, and QA path as a drawn option. When the signed-in Grok CLI cannot pin a last frame, import a hand-made transition clip for that seam.
7. Optional: open Production layers on an approved scene to turn on glass, a shader with a CSS fallback, an ambient clip, or a GLB. Blueprint pictures stay visual truth.
8. Click **Build my website**. The desk writes `spec/` and starts Grok Build. Grok Build reads `SPEC.md`, `DESIGN.md`, `STACK.md`, `LAYERS.json`, `LAYERS.md`, and the numbered prompts. Each prompt names the exact locked files, the visual identity, and the layer split. The numbered files under `.hitchhiker/prompts/` keep a sentinel-wrapped handoff block. A miss is a redo of that prompt. Unchanged inputs skip a second export.
9. After a section is built, the compare gate scores the locked scene at 1440×900 and 390×844 across composition, spacing, typography, lighting, colour, motion, and responsiveness. It checks live HTML text, colour against the blueprint and `visual-identity.json`, and motion against the locked seam clip. Mobile choreography, the reduced-motion handover, and the performance budget run on the built page. A miss repairs only that section, at most `design.compare.maxRepairRounds` times (default 2). Still off, the queue pauses with reason `comp-mismatch` and the desk shows the side-by-side pictures for owner review. **Repair this section** records the owner note, runs one targeted fix for that section and dimension on the signed-in Grok CLI, compares the section again at desktop and phone widths, and waits for Accept repair or Revert repair. Earlier repair requests stay on file. Saving the correction as a `DESIGN.md` rule stays optional and confirmed; when the lock already matched, the desk re-locks `DESIGN.md` in the same step. V1 scene blueprints cover the home page section lineup. Additional routes are verified via route-aware page comps. A visual pass is recorded only when the expected checks have evidence from the correct route, section, output, and revision. Motion with no locked video is not-applicable. Missing ffmpeg, a disconnected recording, or unreadable frames are a reasoned skip, never a pass.
10. After the site is built, the desk live preview can turn on **Select element**. Click one button, headline, paragraph, image, or card, write a plain-English change, and run one bounded Grok CLI edit on that element. Review before and after, then Accept or Revert. The inspector stays on the desk preview and is not written into the exported site.

The default path stays on the signed-in Grok CLI. Browser Imagine stays opt-in. If the Grok CLI is not on PATH and browser Imagine is on, that draw uses the browser. Paid per-call xAI APIs stay off unless `.hitchhiker/assets/media.json` sets `api: true`. A CLI failure does not start a paid call, and it does not switch that draw to the browser. Choosing the paid API is a separate confirmation, and `hh imagine` takes `--paid` for that choice.

## Guided sample

On the welcome desk, **Try the Guided Sample (Mostly Towels)** opens an isolated sample workspace. The run is labelled **Guided Sample Mode ($0, no credentials required)**. It needs no Grok CLI login, no xAI key, and no network. Bundled stills, seam clips, and a local Mostly Towels preview stand in for Imagine and Grok Build. Resetting or leaving the sample does not write a user project or user settings. **Start my real project** returns to the desk you left.

## Files

| Path | What it holds |
|---|---|
| `sections.md` | Ordered section lineup. |
| `references/` | Owner pictures and `index.json` roles. |
| `.hitchhiker/blueprints.json` | Candidates, notes, approvals, approval history, stale flags, the saved mode, Transition Motion Style, and Reflex waiver reasons. |
| `.hitchhiker/qa/blueprint-compare-<promptId>.json` | Seven-dimension compare report, faults, composites, and the owner-review summary. |
| `.hitchhiker/visual-identity.json` | Palette, lighting, materials, camera, motion, texture, and contrast from the locked hero. |
| `.hitchhiker/blueprint-cache.json` | Content hashes for scenes, seams, motion clips, and the export. |
| `.hitchhiker/blueprint-layers.json` | Per-section production layers and per-seam motion plans. |
| `reference/scenes/<section>/` | Scene options and the locked scene. |
| `reference/transitions/<from>-<to>/` | Transition options, the locked clip, or a handover note. |
| `assets/production/` | Optional ambient clips and GLB models. Never a copy of a blueprint. |
| `spec/SPEC.md` | Locked handoff. |
| `spec/DESIGN.md` | Copy of the locked style, plus motion grammar and photo direction. |
| `spec/STACK.md` | GSAP, ScrollTrigger, Lenis, optional Three.js, 60fps, Core Web Vitals ceilings, mobile choreography (`unpinBelowPx` 768, 44px taps, `webglOnMobile`, `gsap.ticker`, reduced-motion handover), asset weight budgets, motion grammar, and photo direction. |
| `spec/LAYERS.json` | Machine-readable production layer manifest, including the mobile choreography block on every scene and seam. |
| `spec/LAYERS.md` | Layer separation checklist for Grok Build. |
| `spec/prompts/` | Numbered section and seam prompts for `grok-4.7` at `xhigh`. |

## Cost and keys

A scene still on `grok-imagine-image` is $0.02. An edit bills the $0.02 output and $0.002 for each input. A `grok-imagine-video-1.5` clip is $0.08 a second at 480p and $0.14 a second at 720p, plus $0.01 for each starting image, last frame, and reference image. The desk and `hh imagine` show the batch total before any paid call. Until `media.json` sets `api: true`, the quote is `$0 API cost (Grok subscription)`. The signed-in Grok CLI stays the default and is not on this card.

The key is `XAI_API_KEY`, then the OS keychain. It travels only in the Authorization header. It is not written into the spec, the blueprint state, or the logs.

## Commands

`hh imagine status --project <dir>` prints where the project stopped.

`hh imagine mode --project <dir> --mode quick|studio|cinematic` saves the Imagine mode.

`hh imagine next quote --project <dir>` prints the typed next action, the output count, and the operation list. `hh imagine next generate --project <dir>` draws only that named section or seam. Add `--yes` to spend.

`hh imagine scenes generate --project <dir>` prints the quote and exits 2. Add `--yes` to spend. Pass `--explore` to expand that draw. With no `--section`, that command is the explicit remaining-section batch.

The same confirm applies to tweaks and transition draws.
