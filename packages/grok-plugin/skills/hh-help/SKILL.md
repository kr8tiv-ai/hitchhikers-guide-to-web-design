---
name: hh-help
description: List the Guide commands and which ones the hh CLI can run today.
user-invocable: true
---

`hh help`, `hh --help`, and `hh -h` print one line for each command the hh CLI runs, then exit 0. This skill says what each one does. Commands with no CLI subcommand yet are not implemented.

The hh CLI can run these today:

- `hh install --project <dir>` copies skills, agents, hooks, and rules into `.grok/`.
- `hh app --project <dir>` opens the local Guide dashboard. Pass `--no-open` or `--port` only when the user asks.
- `hh assets <plan|run|diy|import> --project <dir>` plans, runs, writes prompts, or imports. `hh assets run` spends only with `--yes` after a yes. `hh assets import` needs `--file <path>`.
- `hh imagine <status|refs|lineup|mode|scenes|transitions|export> --project <dir>` keeps the section lineup, owner references, scene and transition blueprints, and the Grok Build spec package. `--mode quick|studio|cinematic` saves the Imagine mode. Paid draws print a quote and wait for `--yes`.
- `hh tools <search|install> --project <dir>` searches or installs. `hh tools install` needs `--yes`.
- `hh mostly-harmless --project <dir>` runs the gates and the jury. Do not pass `--yes`.
- `hh elevate --project <dir> [--rounds N] [--pick all|none|1,2]` plans Elevate rounds. `--pick` is the yes. Nothing is applied when the pick is `none`.
- `hh so-long --project <dir> [--host preview|hostinger|vercel|netlify|cloudflare] [--yes] [--rollback]` checks the quality record for this version, then asks before anything is sent. Leave `--host` off and it recommends Hostinger and offers a preview on this computer. Pass `--yes` only after the user says yes. Without that yes, nothing is written. After a publish, a connected checker writes a post-check section, and a failed check offers to send the last working publish again with `--rollback --yes`.
- `hh progress --project <dir>` shows phase, slice, prompt, and next action.
- `hh pause --project <dir> --message <text>` saves one next-action line.
- `hh save --project <dir>` writes the portable project file. `--to <path>` chooses the place.
- `hh resume <file>` restores a project from that file. `hh resume --project <dir>` shows the prompt id to continue from and does not rewrite state.
- `hh doctor` or `hh doctor --project <dir>` prints the environment report.
- `hh context` or `hh context --project <dir>` prints what the Guide knows. `--audit` prints the last call's packet sections.
- `hh next --status` or `hh next --status --project <dir>` prints the phase, open gates, and the next step. It does not change the project.
- `hh brief` or `hh brief --project <dir>` drafts the Site Brief when it is idle, or shows the one already on disk. `--approve` approves it and starts the next phase. Pass `--approve` only after the user says yes.
- `hh build --resume` or `hh build --resume --project <dir>` continues the site build from the first prompt that has not passed. A second call while a run is live does not start another. `hh next --resume` does the same.
- `hh improve` runs a bounded loop on an improve branch. A human merges. It refuses main and a dirty tree.
- `hh improve supervise` runs the standing loop on main. It pushes a kept commit with `git push origin main` and stops if origin/main does not contain that commit. It refuses a force push.

The other /hh commands are skills only. Say that plainly. Do not invent flags.

Never push. Never deploy. Never spend without the user's yes. Never create a GitHub repo. The one exception is the supervisor command above: a normal `git push origin main` after a keep, then stop if that commit is not on origin/main. Never force-push.
