/**
 * Spec 030 offline harness. Independent fixture assets stay in
 * e2e/fixtures/blueprint-fidelity/v1. The builder never reads that manifest.
 */
import { type ChildProcess, spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";
import {
  approveComp,
  approveRequiredSketches,
  compCandidateRel,
  defaultConfig,
  generateBriefPlan,
  renderSiteBrief,
  readBlueprintCompareReport,
  writeDesignLock,
  writeDesignMd,
  writeSectionLineup,
  type SiteBrief,
} from "@hitchhiker/engine";
import {
  fidelitySiteCss,
  fidelitySiteHtml,
  fidelitySiteJs,
  type HeroRevision,
} from "./blueprint-fidelity-site.ts";
import { readUrl, sha256File, stopChild } from "./blueprint-e2e-fixtures.ts";

export { readUrl, sha256File, stopChild };

export async function serveFidelityDist(projectDir: string): Promise<{ url: string; close: () => Promise<void> }> {
  const dist = path.join(projectDir, "dist");
  const sockets = new Set<Socket>();
  const server: Server = createServer((req, res) => {
    const raw = req.url === undefined || req.url === "/" ? "/index.html" : (req.url.split("?")[0] ?? "/index.html");
    const rel = raw.replace(/^\/+/, "");
    const file = path.resolve(dist, rel);
    if (!file.startsWith(dist)) {
      res.writeHead(403);
      res.end();
      return;
    }
    try {
      const bytes = readFileSync(file);
      res.writeHead(200, { "content-type": contentType(file) });
      res.end(bytes);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("The fidelity preview did not bind.");
  return {
    url: `http://127.0.0.1:${address.port}/`,
    close: () =>
      new Promise((resolve, reject) => {
        for (const socket of sockets) socket.destroy();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

function contentType(file: string): string {
  const ext = path.extname(file);
  if (ext === ".css") return "text/css";
  if (ext === ".js") return "text/javascript";
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".png") return "image/png";
  return "text/html; charset=utf-8";
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURE_DIR = path.join(here, "fixtures", "blueprint-fidelity", "v1");
export const IMAGINE_LOG = "e2e-imagine.log";
export const BUILD_LOG = "e2e-build.log";
export const EXTERNAL_LOG = "e2e-external.log";
const REPAIR_STATE = "e2e-fidelity-repair.json";

export const BLUEPRINT_SECTIONS = [
  { id: "hero", title: "Hero", purpose: "Open the still-lake visit." },
  { id: "story", title: "Story", purpose: "Walk the quiet path beside the lake." },
  { id: "offer", title: "Offer", purpose: "Invite the visitor to book a shoreline hour." },
] as const;

export type FidelityFault =
  | "none"
  | "layout"
  | "endframe"
  | "persistent"
  | "drop-handoff"
  | "swap-ids"
  | "stale-hero";

export interface FidelityManifest {
  version: number;
  tolerances: { landmark: number; frame: number; layout: number };
  landmarks: Record<string, { field: string; mark: string }>;
  files: Record<string, string>;
}

interface RepairState {
  layout: boolean;
  endframe: boolean;
}

export function fixturePath(name: string): string {
  return path.join(FIXTURE_DIR, name);
}

export function readManifest(): FidelityManifest {
  return JSON.parse(readFileSync(fixturePath("manifest.json"), "utf8")) as FidelityManifest;
}

export function assertFixtureDigests(): void {
  const manifest = readManifest();
  for (const [name, digest] of Object.entries(manifest.files)) {
    const actual = sha256File(fixturePath(name));
    if (actual !== digest) {
      throw new Error(`Fixture ${name} digest ${actual} does not match the frozen manifest.`);
    }
  }
}

export function briefDraft(): SiteBrief {
  const line = "The still-lake site helps a visitor book a shoreline hour.";
  return {
    goal: "Help a visitor book a shoreline hour beside the still lake.",
    visitor: "A first-time visitor who wants a quiet hour by the water.",
    action: "Book a shoreline hour from the offer section.",
    offer: "One shoreline hour, booked from the lake page.",
    vibe: "Still water, warm paper, and a deep green glass panel.",
    references: "Owner JPEG of the lake edge, marked must appear.",
    exists: "No live site yet. The owner has one JPEG of the lake.",
    protected: "Never invent a phone number or a street address.",
    motion: "Quiet fades only. Motion score 3. Reduced motion hands over.",
    limits: "No 3D scene. No paid Imagine API. Words stay live HTML.",
    hosting: "A static folder on this computer.",
    pages: "Home.",
    features: "A visit note the owner can read.",
    maintainer: "The owner updates the visit note.",
    cadence: "Once a month.",
    languages: "English.",
    imagery: "Owner JPEG first. Blueprint stills stay visual truth.",
    budget: "Keep the first load small. Hero image budget stays under 200KB.",
    session: "One sitting on the desk.",
    logo: "A wordmark in live type.",
    palette: "Paper #f4f1ea, ink #1a1a1a, lake green #1f6b4a.",
    coverage: line,
  };
}

export function seedFidelityProject(projectDir: string): void {
  assertFixtureDigests();
  const hitch = path.join(projectDir, ".hitchhiker");
  mkdirSync(hitch, { recursive: true });
  mkdirSync(path.join(hitch, "assets"), { recursive: true });
  mkdirSync(path.join(hitch, "prompts"), { recursive: true });
  const draft = briefDraft();
  const brief = renderSiteBrief(draft);
  writeFileSync(path.join(hitch, "SITE-BRIEF.md"), brief);
  writeFileSync(
    path.join(hitch, "sitemap.md"),
    "# Sitemap\n\n## Primary\n\n- Home at /\n  - Hero\n  - Story\n  - Offer\n",
    "utf8",
  );
  writeFileSync(path.join(hitch, "wireframe.md"), "# Wireframe\n\n## Home\n\nHero, story, then offer.\n", "utf8");
  // The first planner pass rewrites DESIGN.md. Seed the same file the planner
  // writes so the design lock still holds when numbered tasks are generated.
  writeDesignMd(projectDir, brief);
  writeFileSync(
    path.join(hitch, "directions.json"),
    `${JSON.stringify({
      pickedId: "dir-sample",
      directions: [
        {
          id: "dir-sample",
          name: "Still lake",
          description: "A quiet lake direction.",
          citationId: "sample",
          title: "Still lake",
          url: "https://example.com/still-lake",
          display: "Fraunces",
          body: "Instrument Sans",
          sectionOrder: ["hero", "story", "offer"],
          hue: "#1f6b4a",
        },
      ],
    })}\n`,
  );
  writeFileSync(
    path.join(hitch, "design-stages.json"),
    `${JSON.stringify({
      sitemap: "Approved.",
      wireframe: "Approved.",
      styleGuide: "Approved.",
      direction: "Approved.",
      prebuild: "Approved.",
      warningsAck: true,
    })}\n`,
  );
  writeFileSync(
    path.join(hitch, "brief-pending.json"),
    `${JSON.stringify({
      status: "approved",
      draft,
      buildStarted: false,
      planApproved: true,
      error: "",
      note: "",
      fallback: false,
    })}\n`,
  );
  writeFileSync(path.join(hitch, "assets", "media.json"), `${JSON.stringify({ api: false, browser: false })}\n`);
  const config = defaultConfig();
  config.design.compare.motionBlocking = ffmpegAvailable();
  config.design.compare.maxRepairRounds = 2;
  config.design.motionRefs.seconds = 2;
  writeFileSync(path.join(hitch, "config.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8");
  const refs = path.join(projectDir, "reference", "refs");
  mkdirSync(refs, { recursive: true });
  const stills = ["hero-A-desktop.png", "story-desktop.png", "offer-desktop.png", "hero-A-phone.png", "story-phone.png", "offer-phone.png"];
  stills.forEach((name, index) => {
    writeFileSync(path.join(refs, `shot-${index}.png`), readFileSync(fixturePath(name)));
  });
  writeDesignLock(projectDir, "dir-sample");
  writeSectionLineup(projectDir, [...BLUEPRINT_SECTIONS]);
  approvePageComps(projectDir);
  writePlannerPrompts(projectDir, brief);
}

function writePlannerPrompts(projectDir: string, brief: string): void {
  const planned = generateBriefPlan(brief, "astro");
  const dir = path.join(projectDir, ".hitchhiker", "prompts");
  mkdirSync(dir, { recursive: true });
  for (const prompt of planned.prompts) {
    const sectionId = sectionIdFromRequirements(prompt.requirements);
    const lines = [
      "---",
      `id: ${prompt.id}`,
      `title: ${prompt.title}`,
      "---",
      "",
      `# ${prompt.title}`,
      "",
      "## Task",
      "",
      `Prompt ${prompt.id}. ${prompt.title}`,
      ...(prompt.route === undefined || prompt.route === "" ? [] : [`Route: ${prompt.route}`]),
      `Requirements: ${prompt.requirements.join(", ")}`,
    ];
    if (sectionId !== "") {
      lines.push(`Scene blueprint: reference/scenes/${sectionId}/approved.png sha256:pending`);
    }
    if (/transition|seam|scroll/i.test(prompt.title) && /hero|story|offer/.test(prompt.title)) {
      lines.push("Build the scroll transition between these two locked scenes.");
    }
    lines.push("", `Build ${prompt.title} from the locked blueprint export.`, "");
    writeFileSync(path.join(dir, `${prompt.id}.md`), lines.join("\n"), "utf8");
  }
}

function sectionIdFromRequirements(requirements: readonly string[]): string {
  for (const requirement of requirements) {
    const match = /^REQ-(?:STRUCT|COPY|IMAGE|ART)-(.+)$/.exec(requirement);
    const sectionId = match?.[1] ?? "";
    if (sectionId === "hero" || sectionId === "story" || sectionId === "offer") return sectionId;
  }
  return "";
}

function approvePageComps(projectDir: string): void {
  const desktop = readFileSync(fixturePath("desktop-hero-A.png"));
  const phone = readFileSync(fixturePath("phone-hero-A.png"));
  for (const [view, bytes] of [
    ["desktop", desktop],
    ["mobile", phone],
  ] as const) {
    const rel = compCandidateRel("/", view, 1);
    mkdirSync(path.dirname(path.join(projectDir, rel)), { recursive: true });
    writeFileSync(path.join(projectDir, rel), bytes);
    approveComp(projectDir, "/", view, rel);
  }
  approveRequiredSketches(projectDir, desktop);
}

export function startFidelityDesk(projectDir: string, fault: FidelityFault = "none"): ChildProcess {
  const serverFile = path.resolve(here, "../src/server/server.ts");
  const fixturesFile = path.resolve(here, "blueprint-fidelity-fixtures.ts");
  return spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource()], {
    env: {
      ...process.env,
      HH_E2E_PROJECT: projectDir,
      HH_E2E_SERVER: pathToFileURL(serverFile).href,
      HH_E2E_FIXTURES: pathToFileURL(fixturesFile).href,
      HH_E2E_FIDELITY_FAULT: fault,
      HH_CASSETTE: "replay",
      HH_LIVE: "",
      XAI_API_KEY: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

function childSource(): string {
  return `
    const fixtures = await import(process.env.HH_E2E_FIXTURES);
    await fixtures.bootFidelityDesk();
  `;
}

export async function bootFidelityDesk(): Promise<void> {
  const projectDir = process.env.HH_E2E_PROJECT ?? "";
  const specifier = process.env.HH_E2E_SERVER ?? "";
  const fault = (process.env.HH_E2E_FIDELITY_FAULT ?? "none") as FidelityFault;
  if (projectDir === "" || specifier === "") throw new Error("The fidelity e2e desk is missing its project.");
  const priorFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("http://localhost:")) {
      appendLog(projectDir, EXTERNAL_LOG, url);
      throw new Error("The fidelity e2e desk must not call the network.");
    }
    return priorFetch(input, init);
  }) as typeof fetch;

  const loaded = (await import(specifier)) as {
    startServer: (opts: { projectDir: string; open: boolean; buildSpawn: BuildSpawn }) => Promise<{ url: string }>;
    setDeskDrawSpawn: (projectDir: string, spawn: ImagineSpawn) => void;
  };
  const engine = (await import("@hitchhiker/engine")) as {
    setCompGateDeps: (projectDir: string, deps: Record<string, unknown>) => void;
  };

  loaded.setDeskDrawSpawn(projectDir, imagineSpawn(projectDir));
  const handle = await loaded.startServer({
    projectDir,
    open: false,
    buildSpawn: buildSpawn(projectDir, fault),
  });
  engine.setCompGateDeps(projectDir, {
    preview: async () => {
      const served = await serveFidelityDist(projectDir);
      const port = Number(new URL(served.url).port);
      return { url: served.url, port, close: served.close };
    },
    think: (req: ThinkRequest) => evidenceThink(projectDir, req),
    heroReview: async (req: { shot: string }) => evidenceHeroReview(req.shot),
  });
  process.stdout.write(`${handle.url}\n`);
  await new Promise(() => undefined);
}

type ImagineSpawn = (request: {
  args: readonly string[];
  env: NodeJS.ProcessEnv;
}) => Promise<{ status: number; stdout: string; stderr: string; timedOut: boolean; errorCode: string | null }>;

type BuildSpawn = (request: {
  args: readonly string[];
  promptId: string;
  onOutput?: (chunk: string) => void;
}) => {
  pid: number;
  done: Promise<{ code: number; stdout: string; stderr: string; errorCode: null }>;
};

interface ThinkRequest {
  view: string;
  comp: string;
  shot: string;
  sectionId?: string;
}

function imagineSpawn(projectDir: string): ImagineSpawn {
  return async (request) => {
    if (request.env.XAI_API_KEY !== undefined && request.env.XAI_API_KEY !== "") {
      throw new Error("The stubbed Grok CLI must not receive a paid API key.");
    }
    const promptAt = request.args.indexOf("--prompt-file");
    const promptFile = promptAt >= 0 ? request.args[promptAt + 1] : undefined;
    if (typeof promptFile !== "string") throw new Error("The Imagine stub needs a prompt file.");
    const text = readFileSync(promptFile, "utf8");
    appendLog(projectDir, IMAGINE_LOG, text);
    const imageDest = /Save the image bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
    const videoDest = /Save the video bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
    if (videoDest !== "") {
      throw new Error("The fidelity stub refuses an unpinned video draw. Use the owned transition clips.");
    }
    if (imageDest === "") throw new Error("The Imagine stub did not find a save path.");
    mkdirSync(path.dirname(imageDest), { recursive: true });
    writeFileSync(imageDest, stillForPrompt(text));
    return { status: 0, stdout: "", stderr: "", timedOut: false, errorCode: null };
  };
}

function stillForPrompt(text: string): Buffer {
  const section = sectionFromPrompt(text);
  const phone = /phone|mobile|390/i.test(text) && /variant|viewport|aspect/i.test(text);
  if (section === "hero") return readFileSync(fixturePath(phone ? "hero-A-phone.png" : "hero-A-desktop.png"));
  if (section === "story") return readFileSync(fixturePath(phone ? "story-phone.png" : "story-desktop.png"));
  if (section === "offer") return readFileSync(fixturePath(phone ? "offer-phone.png" : "offer-desktop.png"));
  throw new Error(`The Imagine stub has no still for ${section}.`);
}

function sectionFromPrompt(text: string): string {
  const named = /Section:\s*([A-Za-z0-9-]+)/.exec(text)?.[1]?.trim() ?? "";
  const folded = named.toLowerCase();
  if (folded === "hero" || folded === "story" || folded === "offer") return folded;
  throw new Error("The Imagine stub needs an exact Section line.");
}

function buildSpawn(projectDir: string, fault: FidelityFault): BuildSpawn {
  return (request) => {
    request.onOutput?.(`Building ${request.promptId} from the locked spec.`);
    appendLog(projectDir, BUILD_LOG, request.promptId);
    try {
      consumeExportAndBuild(projectDir, request.promptId, fault, request.args ?? []);
      return {
        pid: 20030,
        done: Promise.resolve({ code: 0, stdout: "built", stderr: "", errorCode: null }),
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "The local builder rejected the export.";
      appendLog(projectDir, BUILD_LOG, message);
      return {
        pid: 20030,
        done: Promise.resolve({ code: 1, stdout: "", stderr: message, errorCode: null }),
      };
    }
  };
}

export function consumeExportAndBuild(
  projectDir: string,
  promptId: string,
  fault: FidelityFault,
  args: readonly string[] = [],
): void {
  if (existsSync(path.join(projectDir, "manifest.json")) || existsSync(path.join(projectDir, "expected-manifest.json"))) {
    throw new Error("The expected manifest must not be readable by the builder.");
  }
  const prompt = readPrompt(projectDir, promptId, args);
  if (fault === "drop-handoff" || !prompt.includes("<!-- hh:blueprint-handoff:start -->")) {
    throw new Error("dropped handoff");
  }
  const spec = readRequired(projectDir, "spec/SPEC.md");
  assertExportLocks(projectDir, spec);
  const revision = currentHeroRevision(projectDir, spec);
  const recovery = repairText(prompt, readRecovery(projectDir, promptId));
  const repairedSection = /Repair only section ([a-z0-9-]+)/.exec(recovery)?.[1] ?? "";
  const state = readRepairState(projectDir);
  if (fault !== "persistent" && repairedSection !== "" && /composition|layout|does not match|colours/i.test(recovery)) {
    state.layout = true;
  }
  if (fault !== "persistent" && /Repair only section/.test(recovery) && /motion|ending|last frame/i.test(recovery)) {
    state.endframe = true;
  }
  writeRepairState(projectDir, state);
  const layoutMiss = (fault === "layout" || fault === "persistent") && !state.layout;
  const endFrameMiss = (fault === "endframe" || fault === "persistent") && !state.endframe;
  writeBuiltSite(projectDir, {
    hero: revision,
    layoutMiss,
    swapIds: fault === "swap-ids",
    staleHero: fault === "stale-hero" && revision === "B",
    endFrameMiss,
  });
  assertBuiltLocks(projectDir, revision, fault);
}

function assertExportLocks(projectDir: string, spec: string): void {
  for (const id of ["hero", "story", "offer"] as const) {
    const row = new RegExp(`-\\s*${id}:\\s+(\\S+)\\s+sha256:([a-f0-9]{64})`).exec(spec);
    if (row?.[1] === undefined || row[2] === undefined) throw new Error(`missing ${id} id`);
    const abs = path.join(projectDir, row[1]);
    if (!existsSync(abs)) throw new Error(`missing ${id} digest file`);
    if (sha256File(abs) !== row[2]) throw new Error(`wrong ${id} digest`);
  }
  for (const seam of ["hero to story", "story to offer"] as const) {
    const row = new RegExp(`-\\s*${seam}:\\s+video\\s+(\\S+)\\s+sha256:([a-f0-9]{64})`).exec(spec);
    if (row?.[1] === undefined || row[2] === undefined) throw new Error(`missing ${seam} clip`);
    const abs = path.join(projectDir, row[1]);
    if (!existsSync(abs)) throw new Error(`missing ${seam} digest file`);
    if (sha256File(abs) !== row[2]) throw new Error(`wrong ${seam} digest`);
  }
}

function assertBuiltLocks(projectDir: string, revision: HeroRevision, fault: FidelityFault): void {
  const html = readRequired(projectDir, "dist/index.html");
  const heroId = /<section id="([^"]+)"[^>]*data-hero-revision="([AB])"/.exec(html);
  const storyId = /<section id="([^"]+)"[^>]*data-section="([^"]+)"[^>]*--field:#f4f1ea/.exec(html);
  if (heroId?.[1] !== "hero" || storyId?.[1] !== "story") {
    throw new Error("swapped section ids");
  }
  if (fault === "stale-hero" && revision === "B" && heroId?.[2] !== "B") {
    throw new Error("revision A hero substituted for B");
  }
  if (revision === "B" && heroId?.[2] !== "B") {
    throw new Error("revision A hero substituted for B");
  }
}

function readPrompt(projectDir: string, promptId: string, args: readonly string[]): string {
  const promptAt = args.indexOf("--prompt-file");
  const fromArgs = promptAt >= 0 ? args[promptAt + 1] : undefined;
  const file =
    typeof fromArgs === "string" && existsSync(fromArgs)
      ? fromArgs
      : path.join(projectDir, ".hitchhiker", "prompts", `${promptId}.md`);
  return readFileSync(file, "utf8");
}

function currentHeroRevision(projectDir: string, spec: string): HeroRevision {
  const hero = /-\s*hero:\s+(\S+)\s+sha256:([a-f0-9]{64})/.exec(spec);
  if (hero?.[1] === undefined || hero[2] === undefined) throw new Error("missing hero id");
  const abs = path.join(projectDir, hero[1]);
  if (!existsSync(abs)) throw new Error("missing hero digest file");
  const digest = sha256File(abs);
  if (digest !== hero[2]) throw new Error("wrong hero digest");
  return digest === sha256File(fixturePath("hero-B-desktop.png")) ? "B" : "A";
}

function repairText(prompt: string, recovery: string): string {
  const fromPrompt = /Comp compare failed\.[\s\S]*/.exec(prompt)?.[0] ?? "";
  return `${fromPrompt}\n${recovery}`;
}

function readRecovery(projectDir: string, promptId: string): string {
  const file = path.join(projectDir, ".hitchhiker", "run.json");
  if (!existsSync(file)) return "";
  try {
    const run = JSON.parse(readFileSync(file, "utf8")) as { promptId?: string; recovery?: string; reason?: string };
    if (run.promptId !== promptId) return "";
    return `${run.recovery ?? ""}\n${run.reason ?? ""}`;
  } catch {
    return "";
  }
}

function readRepairState(projectDir: string): RepairState {
  const file = path.join(projectDir, ".hitchhiker", REPAIR_STATE);
  if (!existsSync(file)) return { layout: false, endframe: false };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<RepairState>;
    return { layout: parsed.layout === true, endframe: parsed.endframe === true };
  } catch {
    return { layout: false, endframe: false };
  }
}

function writeRepairState(projectDir: string, state: RepairState): void {
  writeFileSync(path.join(projectDir, ".hitchhiker", REPAIR_STATE), `${JSON.stringify(state)}\n`, "utf8");
}

function writeBuiltSite(
  projectDir: string,
  options: { hero: HeroRevision; layoutMiss?: boolean; swapIds?: boolean; staleHero?: boolean; endFrameMiss?: boolean },
): void {
  const dist = path.join(projectDir, "dist");
  mkdirSync(dist, { recursive: true });
  const heroStory = options.endFrameMiss === true ? "hero-story-damaged.mp4" : "hero-story.mp4";
  writeFileSync(path.join(dist, "hero-story.mp4"), readFileSync(fixturePath(heroStory)));
  writeFileSync(path.join(dist, "story-offer.mp4"), readFileSync(fixturePath("story-offer.mp4")));
  writeFileSync(path.join(dist, "hero-story-end.png"), readFileSync(fixturePath("hero-story-end.png")));
  writeFileSync(path.join(dist, "story-offer-end.png"), readFileSync(fixturePath("story-offer-end.png")));
  const html = fidelitySiteHtml({
    hero: options.hero,
    layoutMiss: options.layoutMiss === true,
    swapIds: options.swapIds === true,
    staleHero: options.staleHero === true,
    endFrameMiss: options.endFrameMiss === true,
  });
  writeFileSync(path.join(dist, "index.html"), html, "utf8");
  writeFileSync(path.join(projectDir, "index.html"), html, "utf8");
  writeFileSync(path.join(dist, "site.css"), fidelitySiteCss(), "utf8");
  writeFileSync(path.join(dist, "site.js"), fidelitySiteJs(), "utf8");
}

async function evidenceThink(projectDir: string, req: ThinkRequest): Promise<{ faults: unknown[] }> {
  if (req.view === "motion") return { faults: motionFaults(projectDir, req) };
  return { faults: stillFaults(req) };
}

function stillFaults(req: ThinkRequest): unknown[] {
  if (!existsSync(req.shot) || !existsSync(req.comp)) {
    return [fault(req.view, req.sectionId ?? "page", "The compare pictures are missing.", "composition")];
  }
  const shot = readFileSync(req.shot);
  const comp = readFileSync(req.comp);
  if (shot.byteLength < 1000 || comp.byteLength < 1000) {
    return [fault(req.view, req.sectionId ?? "page", "A one-pixel reference cannot stand in for a blueprint.", "composition")];
  }
  const sectionId = req.sectionId ?? "hero";
  const expected = expectedStill(sectionId, req.view, req.comp);
  const fieldDelta = landmarkDelta(req.shot, expected, "field");
  const markDelta = landmarkDelta(req.shot, expected, "mark");
  const limit = readManifest().tolerances.landmark;
  if (fieldDelta > limit || markDelta > limit) {
    return [
      fault(
        req.view,
        sectionId,
        "The built section does not match the independent approved still.",
        req.view === "mobile" ? "responsiveness" : "composition",
      ),
    ];
  }
  return [];
}

function expectedStill(sectionId: string, view: string, comp: string): string {
  const phone = view === "mobile";
  if (sectionId === "hero") {
    const heroB = existsSync(comp) && sha256File(comp) === sha256File(fixturePath("hero-B-desktop.png"));
    if (heroB) return fixturePath(phone ? "hero-B-phone.png" : "hero-B-desktop.png");
    return fixturePath(phone ? "hero-A-phone.png" : "hero-A-desktop.png");
  }
  if (sectionId === "story") return fixturePath(phone ? "story-phone.png" : "story-desktop.png");
  return fixturePath(phone ? "offer-phone.png" : "offer-desktop.png");
}

function landmarkDelta(shot: string, expected: string, kind: "field" | "mark"): number {
  const left = sampleLandmark(shot, kind);
  const right = sampleLandmark(expected, kind);
  return (Math.abs(left[0] - right[0]) + Math.abs(left[1] - right[1]) + Math.abs(left[2] - right[2])) / 3;
}

function sampleLandmark(file: string, kind: "field" | "mark"): [number, number, number] {
  const image = decodePng(file);
  const x = Math.floor(image.width / 2);
  const y = kind === "mark" ? Math.min(image.height - 1, 12) : Math.floor(image.height * 0.62);
  const i = (y * image.width + x) * 3;
  return [image.rgb[i] ?? 0, image.rgb[i + 1] ?? 0, image.rgb[i + 2] ?? 0];
}

function motionFaults(projectDir: string, req: ThinkRequest): unknown[] {
  if (!ffmpegAvailable()) {
    return [fault("motion", req.sectionId ?? "seam", "motion unverified: ffmpeg missing", "motion")];
  }
  const seamId = seamIdFromComp(req.comp);
  const builtClip = path.join(projectDir, "dist", `${seamId}.mp4`);
  if (!existsSync(builtClip) || !existsSync(req.comp)) {
    return [fault("motion", req.sectionId ?? "seam", "Decoded motion frames are missing.", "motion")];
  }
  const decoded = decodeClipFrames(builtClip, path.join(projectDir, ".hitchhiker", "decode", `qa-${seamId}`));
  const faults: unknown[] = [];
  const limit = readManifest().tolerances.frame;
  for (const label of ["first", "middle", "last"] as const) {
    const expected = fixturePath(`${seamId}-${label}.png`);
    if (meanPngDelta(decoded[label], expected) > limit) {
      faults.push(
        fault(
          "motion",
          req.sectionId ?? "seam",
          label === "last"
            ? "The transition ending does not match the approved clip."
            : `The ${label} frame does not match the approved clip.`,
          "motion",
        ),
      );
    }
  }
  const recorded = recordedBuiltFrames(req.shot);
  if (recorded.length < 2) {
    faults.push(fault("motion", req.sectionId ?? "seam", "The Chromium motion recording is missing.", "motion"));
  } else {
    const first = recorded[0] ?? "";
    const last = recorded[recorded.length - 1] ?? "";
    if (meanPngDelta(first, last) < 2) {
      faults.push(fault("motion", req.sectionId ?? "seam", "The recorded transition never changed frames.", "motion"));
    }
    if (frameMostlyMiss(last)) {
      faults.push(fault("motion", req.sectionId ?? "seam", "The recorded transition ending does not match the approved clip.", "motion"));
    }
  }
  return faults;
}

function recordedBuiltFrames(shot: string): string[] {
  const dir = path.join(path.dirname(shot), "record", "built");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.startsWith("frame-") && name.endsWith(".png"))
    .sort()
    .map((name) => path.join(dir, name));
}

function frameMostlyMiss(file: string): boolean {
  const image = decodePng(file);
  const pixels = image.width * image.height;
  if (pixels === 0) return true;
  let miss = 0;
  for (let i = 0; i < pixels; i += 1) {
    const r = image.rgb[i * 3] ?? 0;
    const g = image.rgb[i * 3 + 1] ?? 0;
    const b = image.rgb[i * 3 + 2] ?? 0;
    if (r > 200 && g < 40 && b > 120) miss += 1;
  }
  return miss / pixels > 0.2;
}

function seamIdFromComp(comp: string): "hero-story" | "story-offer" {
  if (comp.includes("story-offer")) return "story-offer";
  return "hero-story";
}

function evidenceHeroReview(shot: string): { verdict: "ship" | "fix"; findings: Array<{ check: string; detail: string }> } {
  if (shot === "" || !existsSync(shot) || readFileSync(shot).byteLength < 1000) {
    return { verdict: "fix", findings: [{ check: "layout", detail: "The hero shot is missing." }] };
  }
  return { verdict: "ship", findings: [] };
}

function fault(view: string, area: string, message: string, dimension: string): Record<string, unknown> {
  return {
    view,
    area,
    fault: message,
    expected: "The built evidence matches the independent approved fixture.",
    fix: "Rebuild the named section or seam from the locked export.",
    blocking: true,
    dimension,
    sectionId: area === "seam" ? "hero" : area,
  };
}

export function meanPngDelta(left: string, right: string): number {
  const a = decodePng(left);
  const b = decodePng(right);
  const n = Math.min(a.rgb.length, b.rgb.length);
  if (n === 0) return 255;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs((a.rgb[i] ?? 0) - (b.rgb[i] ?? 0));
  return sum / n;
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function decodePng(file: string): { width: number; height: number; rgb: number[] } {
  const bytes = readFileSync(file);
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`PNG signature is missing in ${file}.`);
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const crcEnd = dataEnd + 4;
    if (dataEnd < dataStart || crcEnd > bytes.length) throw new Error(`PNG chunk is truncated in ${file}.`);
    const data = bytes.subarray(dataStart, dataEnd);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const depth = data[8];
      const color = data[9];
      if (depth !== 8 || data[10] !== 0 || data[11] !== 0 || data[12] !== 0) {
        throw new Error(`PNG bit depth, compression, or interlace is not supported in ${file}.`);
      }
      channels = color === 0 ? 1 : color === 2 ? 3 : color === 4 ? 2 : color === 6 ? 4 : 0;
      if (channels === 0 || width < 1 || height < 1) throw new Error(`PNG color type or size is not supported in ${file}.`);
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    offset = crcEnd;
  }
  if (width < 1 || height < 1 || channels === 0 || idat.length === 0) {
    throw new Error(`PNG is missing image data in ${file}.`);
  }
  const inflated = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (inflated.length < height * (stride + 1)) throw new Error(`PNG pixel data is short in ${file}.`);
  const pixels = unfilterPng(inflated, height, stride, channels);
  const rgb: number[] = [];
  for (let i = 0; i < width * height; i += 1) {
    const src = i * channels;
    if (channels <= 2) {
      const gray = pixels[src] ?? 0;
      rgb.push(gray, gray, gray);
    } else {
      rgb.push(pixels[src] ?? 0, pixels[src + 1] ?? 0, pixels[src + 2] ?? 0);
    }
  }
  return { width, height, rgb };
}

function unfilterPng(data: Buffer, height: number, stride: number, channels: number): Buffer {
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = data[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    const prevStart = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const filtered = data[rowStart + x] ?? 0;
      const left = x >= channels ? (out[outStart + x - channels] ?? 0) : 0;
      const up = y > 0 ? (out[prevStart + x] ?? 0) : 0;
      const upLeft = y > 0 && x >= channels ? (out[prevStart + x - channels] ?? 0) : 0;
      let value = filtered;
      if (filter === 1) value = (filtered + left) & 255;
      else if (filter === 2) value = (filtered + up) & 255;
      else if (filter === 3) value = (filtered + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) value = (filtered + paeth(left, up, upLeft)) & 255;
      else if (filter !== 0) throw new Error("PNG filter is not supported.");
      out[outStart + x] = value;
    }
  }
  return out;
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const leftDelta = Math.abs(estimate - left);
  const upDelta = Math.abs(estimate - up);
  const diagonal = Math.abs(estimate - upLeft);
  if (leftDelta <= upDelta && leftDelta <= diagonal) return left;
  if (upDelta <= diagonal) return up;
  return upLeft;
}

export function ffmpegAvailable(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

export function decodeClipFrames(clip: string, outDir: string): { first: string; middle: string; last: string } {
  mkdirSync(outDir, { recursive: true });
  const stamps = [
    ["first", "0"],
    ["middle", "0.9"],
    ["last", "1.7"],
  ] as const;
  const written: Record<string, string> = {};
  for (const [label, stamp] of stamps) {
    const dest = path.join(outDir, `${label}.png`);
    execFileSync("ffmpeg", ["-y", "-i", clip, "-ss", stamp, "-frames:v", "1", dest], { stdio: "pipe" });
    written[label] = dest;
  }
  return { first: written.first ?? "", middle: written.middle ?? "", last: written.last ?? "" };
}

export function queueFinished(projectDir: string): boolean {
  const file = path.join(projectDir, ".hitchhiker", "queue.json");
  if (!existsSync(file)) return false;
  const queue = JSON.parse(readFileSync(file, "utf8")) as {
    items?: Array<{ status?: string }>;
    pause?: unknown;
  };
  if (queue.pause !== undefined) return false;
  const items = queue.items ?? [];
  return items.length > 0 && items.every((item) => item.status === "passed");
}

export function queuePaused(projectDir: string): boolean {
  const file = path.join(projectDir, ".hitchhiker", "queue.json");
  if (!existsSync(file)) return false;
  const queue = JSON.parse(readFileSync(file, "utf8")) as { pause?: { reason?: string } };
  return queue.pause !== undefined;
}

export function queueFailed(projectDir: string): boolean {
  const file = path.join(projectDir, ".hitchhiker", "queue.json");
  if (!existsSync(file)) return false;
  const queue = JSON.parse(readFileSync(file, "utf8")) as { items?: Array<{ status?: string }> };
  return (queue.items ?? []).some((item) => item.status === "failed");
}

export function failedDetail(projectDir: string): string {
  const file = path.join(projectDir, ".hitchhiker", "build-run.json");
  if (!existsSync(file)) return "a queue item failed";
  const run = JSON.parse(readFileSync(file, "utf8")) as { promptId?: string; reason?: string };
  return `${run.promptId ?? "unknown"} ${run.reason ?? "a queue item failed"}`.trim();
}

export function readQueue(projectDir: string): { pause?: { reason?: string }; items?: Array<{ id?: string; status?: string }> } {
  return JSON.parse(readFileSync(path.join(projectDir, ".hitchhiker", "queue.json"), "utf8")) as {
    pause?: { reason?: string };
    items?: Array<{ id?: string; status?: string }>;
  };
}

export function comparePromptIds(projectDir: string): string[] {
  const dir = path.join(projectDir, ".hitchhiker", "qa");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /^blueprint-compare-.+\.json$/.test(name))
    .map((name) => name.slice("blueprint-compare-".length, -".json".length))
    .sort();
}

export function repairRounds(projectDir: string): number {
  let total = 0;
  for (const promptId of comparePromptIds(projectDir)) {
    total += readBlueprintCompareReport(projectDir, promptId)?.repairRounds ?? 0;
  }
  return total;
}

export function evidenceDigest(projectDir: string): string {
  const hash = createHash("sha256");
  for (const promptId of comparePromptIds(projectDir)) {
    const report = readBlueprintCompareReport(projectDir, promptId);
    if (report === null) continue;
    hash.update(promptId);
    hash.update(
      JSON.stringify({
        clean: report.clean,
        ready: report.ready,
        repairRounds: report.repairRounds,
        revision: report.revision,
        outputDigest: report.outputDigest,
        dimensions: report.dimensions,
        checks: (report.checks ?? []).map((check) => ({
          dimension: check.dimension,
          status: check.status,
          revision: check.revision,
          outputDigest: check.outputDigest,
        })),
      }),
    );
  }
  return hash.digest("hex");
}

export function assertNoPaidSpend(projectDir: string): void {
  const media = JSON.parse(readFileSync(path.join(projectDir, ".hitchhiker", "assets", "media.json"), "utf8")) as {
    api?: unknown;
  };
  if (media.api === true) throw new Error("Paid API must stay off.");
  const spend = path.join(projectDir, ".hitchhiker", "assets", "spend.json");
  if (existsSync(spend)) {
    const ledger = JSON.parse(readFileSync(spend, "utf8")) as { spentUsd?: number; holds?: unknown[]; entries?: unknown[] };
    if ((ledger.spentUsd ?? 0) !== 0) throw new Error("The spend ledger is not $0.");
    if ((ledger.holds ?? []).length > 0) throw new Error("The spend ledger has holds.");
  }
  const external = path.join(projectDir, ".hitchhiker", EXTERNAL_LOG);
  if (existsSync(external) && readFileSync(external, "utf8").trim() !== "") {
    throw new Error("The fidelity desk made an external call.");
  }
}

export function landmarkDeltaForTest(shot: string, expected: string): number {
  return Math.max(landmarkDelta(shot, expected, "field"), landmarkDelta(shot, expected, "mark"));
}

function readRequired(projectDir: string, rel: string): string {
  const file = path.join(projectDir, rel);
  if (!existsSync(file)) throw new Error(`missing ${rel}`);
  return readFileSync(file, "utf8");
}

function appendLog(projectDir: string, name: string, text: string): void {
  const file = path.join(projectDir, ".hitchhiker", name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${existsSync(file) ? readFileSync(file, "utf8") : ""}${text}\n---\n`, "utf8");
}
