/**
 * hh imagine: section lineup, owner references, scene and transition
 * blueprints, and the Grok Build spec package.
 * Paid draws print a quote and refuse until --yes.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  BlueprintError,
  OwnerReferenceError,
  SectionLineupError,
  addOwnerReference,
  addSceneCandidateBytes,
  addTransitionCandidateBytes,
  approveScene,
  approveTransition,
  blueprintStatusLines,
  chooseHandoverFallback,
  drawBlueprintScenes,
  drawBlueprintTransitions,
  ensureSectionLineup,
  exportBlueprintSpec,
  installBlueprintBuildQueue,
  resolveGrokCommand,
  spawnGrok,
  type SpawnLike,
  isBlueprintMode,
  isOwnerReferenceRole,
  listOwnerReferences,
  quoteBlueprintScenes,
  quoteBlueprintTransitions,
  quoteBlueprintTweak,
  blueprintNextAction,
  planBlueprintGeneration,
  validateBlueprintAction,
  setBlueprintMode,
  setSeamPrompt,
  tweakBlueprintScene,
  updateOwnerReference,
  writeSectionLineup,
  parseSectionLineup,
  readSectionLineup,
  type OwnerReferenceRole,
  type TransitionResolution,
} from "@hitchhiker/engine";

const USAGE = [
  "Usage: hh imagine <status|refs|lineup|mode|next|scenes|transitions|export> --project <dir>",
  "       hh imagine refs add --project <dir> --file <path> --role inspiration|verbatim [--notes <text>]",
  "       hh imagine mode --project <dir> --mode quick|studio|cinematic",
  "       hh imagine next quote|generate --project <dir>",
  "       hh imagine scenes quote|generate|approve|tweak|upload --project <dir> [--mode quick|studio|cinematic] [--explore]",
  "       hh imagine transitions quote|generate|approve|fallback|prompt|upload --project <dir> [--mode quick|studio|cinematic] [--explore]",
  "       Paid draws need --yes after the quote.",
  "       Paid API generation needs --paid as a separate confirmation.",
].join("\n");

export interface ImagineCommandDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  key?: string;
  cwd?: string;
  spawn?: SpawnLike;
}

export async function runImagineCommand(
  argv: readonly string[],
  deps: ImagineCommandDeps = {},
): Promise<{ exitCode: number; stdout: string; stderr?: string }> {
  if (argv.includes("--help") || argv.includes("-h") || argv.length === 0) {
    return { exitCode: argv.length === 0 ? 2 : 0, stdout: `${USAGE}\n` };
  }
  try {
    return await dispatch(argv, deps);
  } catch (error: unknown) {
    return { exitCode: 1, stdout: `${messageOf(error)}\n` };
  }
}

async function dispatch(
  argv: readonly string[],
  deps: ImagineCommandDeps,
): Promise<{ exitCode: number; stdout: string }> {
  const cwd = deps.cwd ?? process.cwd();
  const project = projectFrom(argv, cwd);
  const command = argv[0];
  if (command === "status") {
    ensureSectionLineup(project);
    return { exitCode: 0, stdout: `${blueprintStatusLines(project).join("\n")}\n` };
  }
  if (command === "refs") return refsCommand(argv.slice(1), project);
  if (command === "lineup") return lineupCommand(argv.slice(1), project);
  if (command === "mode") return modeCommand(argv.slice(1), project);
  if (command === "next") return nextCommand(argv.slice(1), project, deps);
  if (command === "scenes") return scenesCommand(argv.slice(1), project, deps);
  if (command === "transitions") return transitionsCommand(argv.slice(1), project, deps);
  if (command === "export") {
    const exported = exportBlueprintSpec(project);
    installBlueprintBuildQueue(project);
    return {
      exitCode: 0,
      stdout: `${[exported.spec, exported.design, exported.stack, ...exported.prompts].join("\n")}\n`,
    };
  }
  return { exitCode: 2, stdout: `${USAGE}\n` };
}

function refsCommand(argv: readonly string[], project: string): { exitCode: number; stdout: string } {
  const action = argv[0];
  if (action === undefined || action === "list") {
    const rows = listOwnerReferences(project);
    if (rows.length === 0) return { exitCode: 0, stdout: "No owner reference images yet.\n" };
    return {
      exitCode: 0,
      stdout: `${rows.map((row) => `${row.id} ${row.role} ${row.file}${row.notes === "" ? "" : ` ${row.notes}`}`).join("\n")}\n`,
    };
  }
  if (action === "add") {
    const file = flag(argv, "--file");
    const role = flag(argv, "--role");
    if (file === null || role === null || !isOwnerReferenceRole(role)) {
      return { exitCode: 2, stdout: `${USAGE}\n` };
    }
    const notes = flag(argv, "--notes") ?? "";
    const row = addOwnerReference(project, path.resolve(file), role, notes);
    return { exitCode: 0, stdout: `${row.id} ${row.role} ${row.file}\n` };
  }
  if (action === "update") {
    const id = flag(argv, "--id");
    if (id === null) return { exitCode: 2, stdout: `${USAGE}\n` };
    const role = flag(argv, "--role");
    const notes = flag(argv, "--notes");
    const patch: { role?: OwnerReferenceRole; notes?: string } = {};
    if (role !== null) {
      if (!isOwnerReferenceRole(role)) return { exitCode: 2, stdout: `${USAGE}\n` };
      patch.role = role;
    }
    if (notes !== null) patch.notes = notes;
    const row = updateOwnerReference(project, id, patch);
    return { exitCode: 0, stdout: `${row.id} ${row.role} ${row.file}\n` };
  }
  return { exitCode: 2, stdout: `${USAGE}\n` };
}

function lineupCommand(argv: readonly string[], project: string): { exitCode: number; stdout: string } {
  const action = argv[0];
  if (action === "write") {
    const file = flag(argv, "--file");
    if (file === null) return { exitCode: 2, stdout: `${USAGE}\n` };
    const markdown = readFileSync(path.resolve(file), "utf8");
    const sections = writeSectionLineup(project, parseSectionLineup(markdown));
    return { exitCode: 0, stdout: `${sections.map((section) => section.id).join("\n")}\n` };
  }
  const sections = ensureSectionLineup(project);
  const stored = readSectionLineup(project);
  const rows = stored.length > 0 ? stored : sections;
  if (rows.length === 0) return { exitCode: 0, stdout: "No section lineup yet.\n" };
  return {
    exitCode: 0,
    stdout: `${rows.map((section, index) => `${index + 1}. ${section.id} ${section.title}`).join("\n")}\n`,
  };
}

function modeCommand(argv: readonly string[], project: string): { exitCode: number; stdout: string } {
  const mode = flag(argv, "--mode") ?? argv[0] ?? "";
  if (!isBlueprintMode(mode)) return { exitCode: 2, stdout: `${USAGE}\n` };
  const saved = setBlueprintMode(project, mode);
  return { exitCode: 0, stdout: `Mode: ${saved.mode}\n` };
}

async function nextCommand(
  argv: readonly string[],
  project: string,
  deps: ImagineCommandDeps,
): Promise<{ exitCode: number; stdout: string }> {
  const action = argv[0];
  const next = blueprintNextAction(project);
  if (next.stage !== "imagine" || next.action === undefined) {
    return { exitCode: 1, stdout: `${next.detail}\n` };
  }
  validateBlueprintAction(project, next.action, { revision: next.revision });
  const plan = await planBlueprintGeneration(project, next.action);
  const lines = [
    plan.label,
    plan.costLine,
    ...plan.operations.map((item) => `${item.assetId}: ${item.work}`),
  ];
  if (action === "quote") {
    return { exitCode: 0, stdout: `${lines.join("\n")}\n` };
  }
  if (action === "generate") {
    if (!argv.includes("--yes")) {
      return { exitCode: 2, stdout: `${lines.join("\n")}\nPass --yes to draw.\n` };
    }
    if (next.action.kind === "scene") {
      await drawBlueprintScenes(
        project,
        drawDeps(deps, argv, { confirmed: true, sectionId: next.action.sectionId }, project),
      );
    } else if (next.action.kind === "transition") {
      await drawBlueprintTransitions(
        project,
        drawDeps(
          deps,
          argv,
          { confirmed: true, from: next.action.from, to: next.action.to, resolution: next.action.resolution },
          project,
        ),
      );
    } else {
      return { exitCode: 1, stdout: "The next Imagine action is not a named batch.\n" };
    }
    return { exitCode: 0, stdout: "The named Imagine options are ready to pick. Nothing was approved.\n" };
  }
  return { exitCode: 2, stdout: `${USAGE}\n` };
}

async function scenesCommand(
  argv: readonly string[],
  project: string,
  deps: ImagineCommandDeps,
): Promise<{ exitCode: number; stdout: string }> {
  const action = argv[0];
  const sectionId = flag(argv, "--section") ?? undefined;
  const sceneOptions = numberFlag(argv, "--options");
  applyModeFlag(argv, project);
  const explore = argv.includes("--explore");
  if (action === "quote") {
    const quoted = await quoteBlueprintScenes(project, {
      ...(sectionId === undefined ? {} : { sectionId }),
      ...(sceneOptions === undefined ? {} : { sceneOptions }),
      ...(explore ? { explore: true } : {}),
    });
    return { exitCode: 0, stdout: `${quoted.lines.join("\n")}\n${quoted.confirm}\n` };
  }
  if (action === "generate") {
    if (!argv.includes("--yes")) {
      const quoted = await quoteBlueprintScenes(project, {
        ...(sectionId === undefined ? {} : { sectionId }),
        ...(sceneOptions === undefined ? {} : { sceneOptions }),
        ...(explore ? { explore: true } : {}),
      });
      return { exitCode: 2, stdout: `${quoted.lines.join("\n")}\n${quoted.confirm}\n` };
    }
    await drawBlueprintScenes(
      project,
      drawDeps(deps, argv, {
        confirmed: true,
        ...(sectionId === undefined ? {} : { sectionId }),
        ...(sceneOptions === undefined ? {} : { sceneOptions }),
        ...(explore ? { explore: true } : {}),
      }, project),
    );
    return { exitCode: 0, stdout: "Scene options are ready to pick. Nothing was approved.\n" };
  }
  if (action === "approve") {
    const file = flag(argv, "--file");
    if (sectionId === undefined || file === null) return { exitCode: 2, stdout: `${USAGE}\n` };
    const approved = approveScene(project, sectionId, file);
    return { exitCode: 0, stdout: `${approved.file}\n` };
  }
  if (action === "upload") {
    const file = flag(argv, "--file");
    if (sectionId === undefined || file === null) return { exitCode: 2, stdout: `${USAGE}\n` };
    const abs = path.resolve(file);
    const ext = path.extname(abs).toLowerCase();
    const saved = addSceneCandidateBytes(project, sectionId, readFileSync(abs), ext);
    return { exitCode: 0, stdout: `${saved.file}\n` };
  }
  if (action === "tweak") {
    const file = flag(argv, "--file");
    const feedback = flag(argv, "--feedback");
    if (sectionId === undefined || file === null || feedback === null) return { exitCode: 2, stdout: `${USAGE}\n` };
    if (!argv.includes("--yes")) {
      const quoted = await quoteBlueprintTweak(project, sectionId, file);
      return { exitCode: 2, stdout: `${quoted.lines.join("\n")}\n${quoted.confirm}\n` };
    }
    const saved = await tweakBlueprintScene(project, sectionId, file, feedback, drawDeps(deps, argv, { confirmed: true }, project));
    return { exitCode: 0, stdout: `${saved}\n` };
  }
  return { exitCode: 2, stdout: `${USAGE}\n` };
}

async function transitionsCommand(
  argv: readonly string[],
  project: string,
  deps: ImagineCommandDeps,
): Promise<{ exitCode: number; stdout: string }> {
  const action = argv[0];
  const from = flag(argv, "--from") ?? undefined;
  const to = flag(argv, "--to") ?? undefined;
  const resolution = resolutionFlag(argv);
  applyModeFlag(argv, project);
  const explore = argv.includes("--explore");
  if (action === "quote") {
    const quoted = await quoteBlueprintTransitions(project, {
      ...(resolution === undefined ? {} : { resolution }),
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
      ...(explore ? { explore: true } : {}),
    });
    return { exitCode: 0, stdout: `${quoted.lines.join("\n")}\n${quoted.confirm}\n` };
  }
  if (action === "generate") {
    if (!argv.includes("--yes")) {
      const quoted = await quoteBlueprintTransitions(project, {
        ...(resolution === undefined ? {} : { resolution }),
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
        ...(explore ? { explore: true } : {}),
      });
      return { exitCode: 2, stdout: `${quoted.lines.join("\n")}\n${quoted.confirm}\n` };
    }
    await drawBlueprintTransitions(
      project,
      drawDeps(deps, argv, {
        confirmed: true,
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
        ...(resolution === undefined ? {} : { resolution }),
        ...(explore ? { explore: true } : {}),
      }, project),
    );
    return { exitCode: 0, stdout: "Transition options are ready to pick. Nothing was approved.\n" };
  }
  if (action === "approve") {
    const file = flag(argv, "--file");
    if (from === undefined || to === undefined || file === null) return { exitCode: 2, stdout: `${USAGE}\n` };
    const approved = approveTransition(project, from, to, file);
    return { exitCode: 0, stdout: `${approved.file}\n` };
  }
  if (action === "upload") {
    const file = flag(argv, "--file");
    if (from === undefined || to === undefined || file === null) return { exitCode: 2, stdout: `${USAGE}\n` };
    const abs = path.resolve(file);
    const saved = addTransitionCandidateBytes(project, from, to, readFileSync(abs));
    return { exitCode: 0, stdout: `${saved.file}\n` };
  }
  if (action === "fallback") {
    if (from === undefined || to === undefined) return { exitCode: 2, stdout: `${USAGE}\n` };
    const approved = chooseHandoverFallback(project, from, to);
    return { exitCode: 0, stdout: `${approved.file}\n` };
  }
  if (action === "prompt") {
    const text = flag(argv, "--feedback") ?? flag(argv, "--prompt");
    if (from === undefined || to === undefined || text === null) return { exitCode: 2, stdout: `${USAGE}\n` };
    setSeamPrompt(project, from, to, text);
    return { exitCode: 0, stdout: "Motion prompt saved. Generate again when you are ready to spend.\n" };
  }
  return { exitCode: 2, stdout: `${USAGE}\n` };
}

function drawDeps(
  deps: ImagineCommandDeps,
  argv: readonly string[],
  extra: {
    confirmed?: boolean;
    sectionId?: string;
    sceneOptions?: number;
    from?: string;
    to?: string;
    resolution?: TransitionResolution;
    explore?: boolean;
  },
  project?: string,
) {
  const spawn = deps.spawn ?? defaultImagineSpawn(deps.env, project);
  return {
    ...(deps.env === undefined ? {} : { env: deps.env }),
    ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }),
    ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
    ...(deps.key === undefined ? {} : { key: deps.key }),
    ...(argv.includes("--paid") ? { paidConfirmed: true } : spawn === undefined ? {} : { spawn }),
    ...(extra.confirmed === true ? { confirmed: true } : {}),
    ...(extra.sectionId === undefined ? {} : { sectionId: extra.sectionId }),
    ...(extra.sceneOptions === undefined ? {} : { sceneOptions: extra.sceneOptions }),
    ...(extra.from === undefined ? {} : { from: extra.from }),
    ...(extra.to === undefined ? {} : { to: extra.to }),
    ...(extra.resolution === undefined ? {} : { resolution: extra.resolution }),
    ...(extra.explore === undefined ? {} : { explore: extra.explore }),
    ...(argv.includes("--yes") ? { confirmed: true } : {}),
  };
}

function defaultImagineSpawn(
  env: Record<string, string | undefined> | undefined,
  project?: string,
): SpawnLike | undefined {
  let command: string | null = null;
  try {
    command = resolveGrokCommand((env ?? process.env) as NodeJS.ProcessEnv);
  } catch {
    command = null;
  }
  if (command === null && project !== undefined && browserImagineOn(project)) return undefined;
  const resolved = command ?? "grok";
  return (request) => spawnGrok({ ...request, command: resolved });
}

function browserImagineOn(projectDir: string): boolean {
  try {
    const raw = JSON.parse(readFileSync(path.join(projectDir, ".hitchhiker", "assets", "media.json"), "utf8")) as {
      browser?: unknown;
    };
    return raw.browser === true;
  } catch {
    return false;
  }
}

function projectFrom(argv: readonly string[], cwd: string): string {
  const value = flag(argv, "--project");
  if (value === null) throw new BlueprintError("Missing --project.");
  const dir = path.resolve(cwd, value);
  if (!existsSync(dir)) throw new BlueprintError("That project folder is missing.");
  return dir;
}

function flag(argv: readonly string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index < 0) return null;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("-")) return null;
  return value;
}

function numberFlag(argv: readonly string[], name: string): number | undefined {
  const value = flag(argv, name);
  if (value === null) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new BlueprintError("Scene options must be 4 or 5.");
  return parsed;
}

function applyModeFlag(argv: readonly string[], project: string): void {
  const mode = flag(argv, "--mode");
  if (mode === null) return;
  if (!isBlueprintMode(mode)) throw new BlueprintError("Choose Quick, Studio, or Cinematic.");
  setBlueprintMode(project, mode);
}

function resolutionFlag(argv: readonly string[]): TransitionResolution | undefined {
  const value = flag(argv, "--resolution");
  if (value === null) return undefined;
  if (value !== "480p" && value !== "720p") throw new BlueprintError("Transition resolution must be 480p or 720p.");
  return value;
}

function messageOf(error: unknown): string {
  if (
    error instanceof BlueprintError ||
    error instanceof OwnerReferenceError ||
    error instanceof SectionLineupError ||
    error instanceof Error
  ) {
    const text = error.message.trim();
    if (text !== "") return text;
  }
  return "Imagine command failed.";
}

