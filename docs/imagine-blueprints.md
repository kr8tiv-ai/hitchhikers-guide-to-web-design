# Imagine scene and transition blueprints

The pictures come before the code. After `DESIGN.md` is locked, Imagine draws scene options for each section, then short motion clips between those locked scenes. You pick. The build treats the picks as visual and motion blueprints. Words stay in the HTML. A blueprint is never dropped in as a page image or a background video.

Page sketches in [imagine-first.md](imagine-first.md) stay as they are. This path is the section lineup, the scene lock, the seam lock, and the Grok Build package.

## The flow

1. Lock `DESIGN.md`. Write or edit `sections.md`. Add owner pictures under `references/`, each marked inspiration or must appear.
2. Ask for a scene quote. Confirm the spend. Imagine draws 4 or 5 options for the hero first. With no pictures it uses `POST /v1/images/generations`. With pictures it uses `POST /v1/images/edits` and sends at most five. Later sections wait until the hero is locked, then send that hero first.
3. Pick one option, tweak one with feedback, redraw the section, or upload your own. Nothing is approved until you say so.
4. When every scene is locked, ask for a transition quote. Confirm the spend. Each seam gets 3 clips from `grok-imagine-video-1.5`, about 6 seconds, 480p or 720p. The request pins the first scene as `image` and the next scene as `last_frame`, then polls until the clip is saved.
5. Pick one clip, change the motion words and redraw, swap a scene, or lock a designed handover.
6. Export `spec/`. Grok Build reads `SPEC.md`, `DESIGN.md`, `STACK.md`, and the numbered prompts. Each prompt names the exact locked files. A miss is a redo of that prompt.

## Files

| Path | What it holds |
|---|---|
| `sections.md` | Ordered section lineup. |
| `references/` | Owner pictures and `index.json` roles. |
| `.hitchhiker/blueprints.json` | Candidates, notes, and approvals. |
| `reference/scenes/<section>/` | Scene options and the locked scene. |
| `reference/transitions/<from>-<to>/` | Transition options, the locked clip, or a handover note. |
| `spec/SPEC.md` | Locked handoff. |
| `spec/DESIGN.md` | Copy of the locked style. |
| `spec/STACK.md` | GSAP, ScrollTrigger, Lenis, optional Three.js, 60fps, Core Web Vitals, mobile, reduced motion. |
| `spec/prompts/` | Numbered section and seam prompts for `grok-4.7` at `xhigh`. |

## Cost and keys

A scene still on `grok-imagine-image` is $0.02. An edit bills the $0.02 output and $0.002 for each input. A `grok-imagine-video-1.5` clip is $0.08 a second at 480p and $0.14 a second at 720p, plus $0.01 for each starting image, last frame, and reference image. The desk and `hh imagine` show the batch total before any paid call. The signed-in Grok CLI stays the default and is not on this card.

The key is `XAI_API_KEY`, then the OS keychain. It travels only in the Authorization header. It is not written into the spec, the blueprint state, or the logs.

## Commands

`hh imagine status --project <dir>` prints where the project stopped.

`hh imagine scenes generate --project <dir>` prints the quote and exits 2. Add `--yes` to spend.

The same confirm applies to tweaks and transition draws.
