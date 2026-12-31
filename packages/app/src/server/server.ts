import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import {
  clearProjectBuildRunner,
  getBuildRunner,
  holdInterruptedQueue,
  installLiveBuildRunner,
  isInsideDeskRepo,
  recoverSiteBuild,
  setProjectBuildRunner,
  setBeautyRunner,
  setCompGateDeps,
  setPageRenderRunner,
  setReferenceCaptureRunner,
  setSectionStillRunner,
  setOpeningFilmGenerator,
  type BuildSpawn,
} from "@hitchhiker/engine";
import { bindGuidedSampleBuild, isGuidedSampleProject } from "../guided-sample.ts";
import { attachReferenceWork } from "./reference-capture-hook.ts";
import { attachSectionStills } from "./section-stills-hook.ts";
import { generateOpeningFilm } from "./opening-film.ts";
import { openBrowser, type BrowserSpawn } from "./open-browser.ts";
import type { DeskPreflight } from "./card.ts";
import { createDeskApp, type GuideThink, type TurnHandler } from "./routes.ts";
import { defaultGrokConnection, type GrokConnectionRuntime } from "./grok-connection-runtime.ts";
import type { ToolRuntime } from "./tool-desk.ts";

export type { TurnHandler } from "./routes.ts";
export { setDeskCompProvider } from "./comp-provider.ts";
export { setDeskDrawSpawn } from "./desk-imagine.ts";

const LOOPBACK = "127.0.0.1";

/** The default opener runs once per process. Injected openers stay per call so tests can count them. */
let defaultBrowserOpened = false;

export interface ServerHandle {
  url: string;
  port: number;
  boundHost: typeof LOOPBACK;
  opened: boolean;
  close(): Promise<void>;
}

export interface StartServerOptions {
  projectDir: string;
  port?: number;
  open?: boolean;
  /** Only loopback is accepted. Any other value throws before listen. */
  host?: typeof LOOPBACK;
  turnHandler?: TurnHandler;
  spawn?: BrowserSpawn;
  platform?: NodeJS.Platform;
  /** Shown on the desk status line when replay or record was explicitly allowed. */
  cassetteNotice?: string;
  /** Tests inject the Guide model. Omitted, the desk picks replay, quiet, or live. */
  guideThink?: GuideThink;
  /** Replaces the platform opener. Tests inject this so a refusal can prove it was not called. */
  openBrowser?: (url: string) => Promise<boolean>;
  /** PATH report from the CLI doctor probes. Omitted, the desk does not claim Ready from a guess. */
  preflight?: DeskPreflight;
  /** Replaces plan, run, and recheck. Omitted, the desk uses the real recipes. */
  tools?: ToolRuntime;
  /** Clock for the install confirm token. Tests move it to prove expiry. */
  toolNow?: () => number;
  /** Stub or live site-build spawn. Tests pass a stub that writes files and never calls grok. */
  buildSpawn?: BuildSpawn;
  /** Grok connection runtime. Omitted, the desk uses the real CLI check. */
  grokConnection?: GrokConnectionRuntime;
}

/**
 * True when the Host header is this process's loopback port.
 * `localhost` is allowed. Any other host, including a public address, is not.
 */
export function checkHost(hostHeader: string | undefined, port: number): boolean {
  if (hostHeader === undefined) return false;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  const host = hostHeader.trim().toLowerCase();
  if (host.length === 0 || host.includes(",") || host.includes(" ") || host.includes("\t")) {
    return false;
  }
  return host === `${LOOPBACK}:${port}` || host === `localhost:${port}`;
}

/**
 * Listen on 127.0.0.1. Port 0 picks a free port. `open` defaults to false so
 * tests do not launch a browser. A failed opener does not stop the desk.
 */
export async function startServer(opts: StartServerOptions): Promise<ServerHandle> {
  const requested = (opts as { host?: string }).host ?? LOOPBACK;
  if (requested !== LOOPBACK) {
    throw new Error(`Refusing to bind ${requested}. The desk listens on 127.0.0.1 only.`);
  }
  const requestedPort = opts.port ?? 0;
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new Error("Port must be an integer from 0 to 65535.");
  }
  const projectDir = path.resolve(opts.projectDir);
  if (!existsSync(projectDir) || !statSync(projectDir).isDirectory()) {
    throw new Error(`Project directory does not exist: ${projectDir}`);
  }
  const holding = isInsideDeskRepo(projectDir);
  let runnerDir: string | null = null;
  const bindRunner = (dir: string): void => {
    if (runnerDir !== null && runnerDir !== path.resolve(dir)) {
      clearProjectBuildRunner(runnerDir);
      setSectionStillRunner(runnerDir, null);
      setBeautyRunner(runnerDir, null);
      setCompGateDeps(runnerDir, null);
    }
    bindBuildRunner(dir, opts);
    runnerDir = path.resolve(dir);
  };
  if (!holding) {
    bindRunner(projectDir);
    setOpeningFilmGenerator(generateOpeningFilm);
    await holdInterruptedQueue(projectDir);
    void recoverSiteBuild(projectDir);
  }

  const app = await createDeskApp({
    projectDir,
    bindRunner,
    ...(opts.turnHandler === undefined ? {} : { turnHandler: opts.turnHandler }),
    ...(opts.cassetteNotice === undefined ? {} : { cassetteNotice: opts.cassetteNotice }),
    ...(opts.guideThink === undefined ? {} : { guideThink: opts.guideThink }),
    ...(opts.preflight === undefined ? {} : { preflight: opts.preflight }),
    ...(opts.tools === undefined ? {} : { tools: opts.tools }),
    ...(opts.toolNow === undefined ? {} : { toolNow: opts.toolNow }),
    grokConnection: opts.grokConnection ?? defaultGrokConnection(),
  });
  let dispatch: (req: IncomingMessage, res: ServerResponse) => Promise<void> = async () => undefined;
  const server = createServer((req, res) => {
    void dispatch(req, res);
  });
  server.requestTimeout = 0;
  server.timeout = 0;

  dispatch = async (req, res) => {
    try {
      const bound = boundPort();
      const host = typeof req.headers.host === "string" ? req.headers.host : undefined;
      if (!checkHost(host, bound)) {
        sendFixed(req, res, 421, { error: "The desk only answers on localhost." });
        return;
      }
      if ((req.method ?? "GET") === "POST") {
        const origin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
        // Referrer-Policy: no-referrer makes Chromium send Origin: null on
        // same-origin form posts. Host is already checked as this desk.
        const loopback =
          origin === `http://127.0.0.1:${bound}` || origin === `http://localhost:${bound}` || origin === "null";
        if (origin !== "" && !loopback) {
          sendFixed(req, res, 403, { error: "The desk only accepts requests from this computer." });
          return;
        }
      }
      await app.handle(req, res);
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : "request failed";
      process.stderr.write(`Desk error: ${detail}\n`);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendFixed(req, res, 500, { error: "The desk could not finish that request." });
    }
  };

  const boundPort = (): number => {
    const address = server.address();
    if (address !== null && typeof address === "object") return address.port;
    return 0;
  };

  try {
    await listen(server, requestedPort);
  } catch (error: unknown) {
    if (runnerDir !== null) clearProjectBuildRunner(runnerDir);
    app.close();
    if (errorCode(error) === "EADDRINUSE") {
      throw new Error(
        `Port ${requestedPort} is already in use. Leave --port unset so the desk picks a free port, or stop the other process that has it. Doc: docs/dont-panic.md.`,
      );
    }
    throw error;
  }

  const address = server.address();
  if (address === null || typeof address === "string" || address.address !== LOOPBACK) {
    if (runnerDir !== null) clearProjectBuildRunner(runnerDir);
    app.close();
    await closeServer(server);
    throw new Error("The desk did not bind to 127.0.0.1.");
  }

  const port = address.port;
  const url = `http://${LOOPBACK}:${port}/`;
  let opened = false;
  if (opts.open === true) {
    const injected = opts.openBrowser !== undefined || opts.spawn !== undefined;
    if (!injected && defaultBrowserOpened) {
      opened = true;
    } else {
      try {
        opened =
          opts.openBrowser !== undefined
            ? await opts.openBrowser(url)
            : await openBrowser(url, {
                ...(opts.platform === undefined ? {} : { platform: opts.platform }),
                ...(opts.spawn === undefined ? {} : { spawn: opts.spawn }),
              });
      } catch {
        opened = false;
      }
      if (opened && !injected) defaultBrowserOpened = true;
    }
    if (!opened) process.stderr.write(`The browser did not open. Desk: ${url}\n`);
  }

  let closing: Promise<void> | null = null;
  return {
    url,
    port,
    boundHost: LOOPBACK,
    opened,
    close() {
      if (closing === null) {
        if (runnerDir !== null) {
          clearProjectBuildRunner(runnerDir);
          setSectionStillRunner(runnerDir, null);
          setBeautyRunner(runnerDir, null);
          setCompGateDeps(runnerDir, null);
          setReferenceCaptureRunner(runnerDir, null);
          setPageRenderRunner(runnerDir, null);
        }
        app.close();
        closing = closeServer(server);
      }
      return closing;
    },
  };
}

const STUB_SHOT = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

const STUB_COMP_GATE = {
  preview: async () => ({ url: "http://127.0.0.1:4311/", port: 4311, close: async () => undefined }),
  shoot: async (req: { viewport: { width: number; height: number }; out?: string }) => {
    if (typeof req.out === "string" && req.out !== "") {
      mkdirSync(path.dirname(req.out), { recursive: true });
      writeFileSync(req.out, STUB_SHOT);
    }
    return {
      width: req.viewport.width,
      height: req.viewport.height,
    };
  },
  compare: async () => ({
    layout: 1,
    palette: 0,
    edge: [0, 0, 0, 0, 0, 0],
    width: 320,
    height: 68,
    shotWidth: 1440,
    leftInk: 40,
    rightInk: 40,
  }),
  think: async () => ({ faults: [] }),
};

function bindBuildRunner(projectDir: string, opts: StartServerOptions): void {
  if (isGuidedSampleProject(projectDir)) {
    bindGuidedSampleBuild(projectDir);
    return;
  }
  if (opts.buildSpawn !== undefined) {
    setProjectBuildRunner(projectDir, opts.buildSpawn);
    // A stub spawn never builds a real site. The compare gate still runs in
    // the close once sketches are approved, so these fakes keep it from
    // pausing the queue when the preview cannot start.
    setCompGateDeps(projectDir, STUB_COMP_GATE);
    return;
  }
  setCompGateDeps(projectDir, null);
  const underTest = process.env.NODE_TEST_CONTEXT !== undefined || process.execArgv.includes("--test");
  if (opts.guideThink !== undefined || underTest) {
    setProjectBuildRunner(projectDir, null);
    return;
  }
  if (getBuildRunner() === null) installLiveBuildRunner();
  const live = getBuildRunner();
  setProjectBuildRunner(projectDir, live);
  void attachSectionStills(projectDir);
  attachReferenceWork(projectDir);
}

function sendFixed(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  body: unknown,
): void {
  const payload = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": payload.length,
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  if (req.method === "HEAD") res.end();
  else res.end(payload);
}

function listen(server: ReturnType<typeof createServer>, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off("error", onError);
      reject(error);
    };
    server.once("error", onError);
    server.listen(port, LOOPBACK, () => {
      server.off("error", onError);
      resolve();
    });
  });
}

function closeServer(server: ReturnType<typeof createServer>): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    server.close((error) => {
      if (error !== undefined && errorCode(error) !== "ERR_SERVER_NOT_RUNNING") {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  const code = error.code;
  return typeof code === "string" ? code : undefined;
}
