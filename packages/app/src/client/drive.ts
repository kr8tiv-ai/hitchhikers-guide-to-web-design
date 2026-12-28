/**
 * Drive page. Polls the local queue, posts Pause and Resume with the CSRF token,
 * and repaints rows, progress, and cost. Importing this module from Node
 * does nothing: there is no document.
 */

import {
  DRIVE_MAX_ROWS,
  costText,
  driveQueueHeld,
  escalationsHtml,
  isDriveKind,
  isDriveStatus,
  progressHtml,
  queueBodyHtml,
  verdictsHtml,
  watchdogHtml,
} from "../drive-markup.ts";
import type { DriveItem, DrivePause, DriveRun } from "../drive-markup.ts";

const POLL_MS = 3_000;
const ID_PATTERN = /^[a-z0-9-]+$/;

interface DriveElement {
  innerHTML: string;
  textContent: string | null;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  parentElement: DriveElement | null;
}

interface DriveEvent {
  target: DriveElement | null;
  preventDefault?: () => void;
}

interface DriveDocument {
  querySelector(selector: string): DriveElement | null;
  addEventListener(type: string, listener: (event: DriveEvent) => void): void;
  removeEventListener(type: string, listener: (event: DriveEvent) => void): void;
  documentElement: { dataset: { theme?: string } };
}

export interface DriveEnv {
  document: DriveDocument;
  fetch: typeof fetch;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
  matchMedia: (query: string) => { matches: boolean };
}

export function parseDriveQueue(value: unknown): DriveItem[] | null {
  if (!isRecord(value) || !Array.isArray(value.items)) return null;
  if (value.items.length > DRIVE_MAX_ROWS) return null;
  const items: DriveItem[] = [];
  const seen = new Set<string>();
  for (const entry of value.items) {
    const item = parseItem(entry, seen);
    if (item === null) return null;
    items.push(item);
  }
  return items;
}

export function parseDrivePause(value: unknown): DrivePause | null {
  if (!isRecord(value) || !isRecord(value.pause)) return null;
  const at = value.pause.at;
  const after = value.pause.after;
  if (typeof at !== "string" || typeof after !== "string") return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(at)) return null;
  if (after !== "" && !/^[a-z0-9-]+$/.test(after)) return null;
  return { at, after };
}

export function paintDrive(
  document: DriveDocument,
  items: readonly DriveItem[],
  run: DriveRun | null = null,
  pause: DrivePause | null = null,
): void {
  const queue = document.querySelector("#drive-queue-body");
  if (queue !== null) queue.innerHTML = queueBodyHtml(items, run, pause);
  const progress = document.querySelector("#drive-progress");
  if (progress !== null) progress.innerHTML = progressHtml(items);
  const cost = document.querySelector("[data-cost-line]");
  if (cost !== null) cost.textContent = costText(items);
  const escalations = document.querySelector("#drive-escalations");
  if (escalations !== null) escalations.innerHTML = escalationsHtml(items, run);
  const section = document.querySelector("#queue");
  if (section !== null) {
    const paused = driveQueueHeld(items, run, pause);
    if (paused) section.setAttribute("data-queue-state", "paused");
    else section.removeAttribute("data-queue-state");
  }
  const verdicts = document.querySelector("#drive-verdicts");
  if (verdicts !== null) verdicts.innerHTML = verdictsHtml(items);
  const watchdog = document.querySelector("#drive-watchdog");
  if (watchdog !== null) watchdog.innerHTML = watchdogHtml(items);
  const empty = items.length === 0;
  syncLock(document.querySelector("#drive-pause"), empty);
  for (const action of ["approve", "elevate", "deploy"]) {
    syncLock(document.querySelector(`[data-action="${action}"]`), empty);
  }
  setNote(document, "");
}

function syncLock(node: DriveElement | null, empty: boolean): void {
  if (node === null) return;
  if (empty) {
    node.setAttribute("aria-disabled", "true");
    node.setAttribute("disabled", "");
  } else {
    node.removeAttribute("aria-disabled");
    node.removeAttribute("disabled");
  }
}

function gateLocked(node: DriveElement): boolean {
  return node.getAttribute("disabled") !== null || node.getAttribute("aria-disabled") === "true";
}

/** Wire the current document. Returns a cleanup, or does nothing outside a browser. */
export function mountDrive(env: DriveEnv): () => void {
  const token = readToken(env.document);
  let generation = 0;
  let pausePending = false;
  paintTheme(env);

  const refresh = async (): Promise<void> => {
    if (pausePending) return;
    const ticket = generation;
    let response: Response;
    try {
      response = await env.fetch("/api/drive", { cache: "no-store" });
    } catch {
      return;
    }
    if (ticket !== generation || pausePending) return;
    if (!response.ok) {
      setNote(env.document, "The queue file could not be read.");
      return;
    }
    const payload = await readPayload(response);
    if (ticket !== generation || pausePending) return;
    const items = parseDriveQueue(payload);
    if (items === null) {
      setNote(env.document, "The queue came back in an unknown shape.");
      return;
    }
    const run = await readRun(env);
    if (ticket !== generation || pausePending) return;
    paintDrive(env.document, items, run, parseDrivePause(payload));
  };

  const onClick = (event: DriveEvent): void => {
    const target = event.target;
    if (target === null) return;
    if (findMarked(target, "data-theme-toggle") !== null) {
      toggleTheme(env);
      return;
    }
    const gate = findGate(target);
    if (gate !== null && gateLocked(gate)) {
      event.preventDefault?.();
      return;
    }
    const queueResume = findMarked(target, "data-action", "resume-queue");
    if (queueResume !== null) {
      event.preventDefault?.();
      if (gateLocked(queueResume)) return;
      void postResumeQueue();
      return;
    }
    const buildAction = findBuildAction(target);
    if (buildAction !== null) {
      event.preventDefault?.();
      if (gateLocked(buildAction)) return;
      const action = buildAction.getAttribute("data-action");
      const promptId = buildAction.getAttribute("data-prompt");
      if ((action === "retry" || action === "resume") && promptId !== null && promptId !== "") {
        void postBuildAction(action, promptId);
      }
      return;
    }
    if (findPause(target) === null) return;
    void postPause();
  };

  const postBuildAction = async (action: "retry" | "resume", promptId: string): Promise<void> => {
    if (token === null) {
      setNote(env.document, "Reload the page.");
      return;
    }
    if (pausePending) return;
    pausePending = true;
    generation += 1;
    const ticket = generation;
    setNote(env.document, "");
    try {
      const response = await env.fetch(`/api/drive/${action}`, {
        method: "POST",
        cache: "no-store",
        headers: {
          "content-type": "application/json",
          "x-hh-csrf": token,
          "x-hh-project": env.document.querySelector('meta[name="hh-project-session"]')?.getAttribute("content") ?? "",
        },
        body: JSON.stringify({ id: promptId }),
      });
      if (ticket !== generation) return;
      const payload = await readPayload(response);
      if (!response.ok) {
        setNote(env.document, pauseFailure(response.status, payload));
        return;
      }
      const items = parseDriveQueue(payload);
      if (items === null) {
        setNote(env.document, "The queue came back in an unknown shape.");
        return;
      }
      const run = await readRun(env);
      paintDrive(env.document, items, run, parseDrivePause(payload));
    } catch {
      if (ticket === generation) setNote(env.document, "The build did not reach the desk.");
    } finally {
      if (ticket === generation) pausePending = false;
    }
  };

  const postResumeQueue = async (): Promise<void> => {
    if (token === null) {
      setNote(env.document, "Reload the page.");
      return;
    }
    if (pausePending) return;
    pausePending = true;
    generation += 1;
    const ticket = generation;
    setNote(env.document, "");
    try {
      const response = await env.fetch("/api/drive/resume-queue", {
        method: "POST",
        cache: "no-store",
        headers: {
          "content-type": "application/json",
          "x-hh-csrf": token,
          "x-hh-project": env.document.querySelector('meta[name="hh-project-session"]')?.getAttribute("content") ?? "",
        },
        body: "{}",
      });
      if (ticket !== generation) return;
      const payload = await readPayload(response);
      if (!response.ok) {
        setNote(env.document, resumeFailure(response.status, payload));
        return;
      }
      const items = parseDriveQueue(payload);
      if (items === null) {
        setNote(env.document, "The queue came back in an unknown shape.");
        return;
      }
      const run = await readRun(env);
      paintDrive(env.document, items, run, parseDrivePause(payload));
    } catch {
      if (ticket === generation) setNote(env.document, "Resume did not reach the desk.");
    } finally {
      if (ticket === generation) pausePending = false;
    }
  };

  const postPause = async (): Promise<void> => {
    const button = env.document.querySelector("#drive-pause");
    if (button !== null && gateLocked(button)) return;
    if (token === null) {
      setNote(env.document, "Reload the page.");
      return;
    }
    if (pausePending) return;
    pausePending = true;
    generation += 1;
    const ticket = generation;
    setNote(env.document, "");
    try {
      const response = await env.fetch("/api/drive/pause", {
        method: "POST",
        cache: "no-store",
        headers: {
          "content-type": "application/json",
          "x-hh-csrf": token,
          "x-hh-project": env.document.querySelector('meta[name="hh-project-session"]')?.getAttribute("content") ?? "",
        },
        body: "{}",
      });
      if (ticket !== generation) return;
      const payload = await readPayload(response);
      if (!response.ok) {
        setNote(env.document, pauseFailure(response.status, payload));
        return;
      }
      const items = parseDriveQueue(payload);
      if (items === null) {
        setNote(env.document, "The queue came back in an unknown shape.");
        return;
      }
      const run = await readRun(env);
      paintDrive(env.document, items, run, parseDrivePause(payload));
    } catch {
      if (ticket === generation) setNote(env.document, "Pause did not reach the desk.");
    } finally {
      if (ticket === generation) pausePending = false;
    }
  };

  env.document.addEventListener("click", onClick);
  void refresh();
  const timer = env.setInterval(() => {
    void refresh();
  }, POLL_MS);
  return () => {
    generation += 1;
    env.clearInterval(timer);
    env.document.removeEventListener("click", onClick);
  };
}

function parseItem(value: unknown, seen: Set<string>): DriveItem | null {
  if (!isRecord(value)) return null;
  const id = value.id;
  const kind = value.kind;
  const status = value.status;
  if (typeof id !== "string" || !ID_PATTERN.test(id) || seen.has(id)) return null;
  if (typeof kind !== "string" || !isDriveKind(kind)) return null;
  if (typeof status !== "string" || !isDriveStatus(status)) return null;
  seen.add(id);
  return { id, kind, status };
}

function setNote(document: DriveDocument, message: string): void {
  const note = document.querySelector("#drive-pause-note");
  if (note === null) return;
  note.textContent = message;
  if (message.length === 0) note.setAttribute("hidden", "");
  else note.removeAttribute("hidden");
}

function plainFailure(payload: unknown): string | null {
  const message = isRecord(payload) && typeof payload.error === "string" ? payload.error : "";
  if (
    message.length > 0 &&
    message.length < 200 &&
    !message.includes("/") &&
    !message.includes("\\") &&
    !message.includes("!") &&
    !message.includes("<")
  ) {
    return message;
  }
  return null;
}

function resumeFailure(status: number, payload: unknown): string {
  const message = plainFailure(payload);
  if (message !== null) return message;
  if (status === 403) return "The desk refused this request. Reload the page.";
  return "Resume did not save.";
}

function pauseFailure(status: number, payload: unknown): string {
  const message = plainFailure(payload);
  if (message !== null) return message;
  if (status === 409) return "No queue file is on disk.";
  if (status === 403) return "The desk refused this request. Reload the page.";
  return "Pause did not save.";
}

async function readPayload(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function readToken(document: DriveDocument): string | null {
  const meta = document.querySelector('meta[name="hh-csrf"]');
  const token = meta?.getAttribute("content") ?? "";
  return /^[0-9a-f]{64}$/.test(token) ? token : null;
}

const GATE_ACTIONS = new Set(["pause", "approve", "elevate", "deploy"]);

function findPause(start: DriveElement): DriveElement | null {
  return findMarked(start, "data-action", "pause");
}

function findBuildAction(start: DriveElement): DriveElement | null {
  const retry = findMarked(start, "data-action", "retry");
  if (retry !== null) return retry;
  return findMarked(start, "data-action", "resume");
}

export function parseDriveRun(value: unknown): DriveRun | null {
  if (!isRecord(value) || !isRecord(value.run)) return null;
  const run = value.run;
  if (typeof run.promptId !== "string" || typeof run.model !== "string" || typeof run.effort !== "string") {
    return null;
  }
  if (typeof run.status !== "string" || typeof run.reason !== "string" || typeof run.elapsedMs !== "number") {
    return null;
  }
  if (!Array.isArray(run.lastLines) || !Array.isArray(run.filesWritten)) return null;
  const lastLines = run.lastLines.filter((line): line is string => typeof line === "string");
  const filesWritten = run.filesWritten.filter((file): file is string => typeof file === "string");
  if (lastLines.length !== run.lastLines.length || filesWritten.length !== run.filesWritten.length) return null;
  const recovery = typeof run.recovery === "string" ? run.recovery : "";
  const escalation = typeof run.escalation === "string" ? run.escalation : "";
  const view: DriveRun = {
    promptId: run.promptId,
    status: run.status,
    model: run.model,
    effort: run.effort,
    elapsedMs: run.elapsedMs,
    lastLines,
    filesWritten,
    reason: run.reason,
    recovery,
    paused: run.paused === true,
    escalation,
  };
  if (run.turnLimited === true) view.turnLimited = true;
  if (typeof run.stopReason === "string" && run.stopReason !== "") view.stopReason = run.stopReason;
  // A refresh must keep a dead process as not live. Dropping false makes a
  // restart hold look like the prompt is still running.
  if (typeof run.live === "boolean") view.live = run.live;
  return view;
}

async function readRun(env: DriveEnv): Promise<DriveRun | null> {
  try {
    const response = await env.fetch("/api/drive/progress", { cache: "no-store" });
    if (!response.ok) return null;
    return parseDriveRun(await readPayload(response));
  } catch {
    return null;
  }
}

function findGate(start: DriveElement): DriveElement | null {
  let node: DriveElement | null = start;
  const seen = new Set<DriveElement>();
  while (node !== null && !seen.has(node)) {
    seen.add(node);
    const action = node.getAttribute("data-action");
    if (action !== null && GATE_ACTIONS.has(action)) return node;
    node = node.parentElement;
  }
  return null;
}

function findMarked(start: DriveElement, attr: string, expected?: string): DriveElement | null {
  let node: DriveElement | null = start;
  const seen = new Set<DriveElement>();
  while (node !== null && !seen.has(node)) {
    seen.add(node);
    const value = node.getAttribute(attr);
    if (value !== null && (expected === undefined || value === expected)) return node;
    node = node.parentElement;
  }
  return null;
}

function isNight(env: DriveEnv): boolean {
  const theme = env.document.documentElement.dataset.theme;
  if (theme === "dark") return true;
  if (theme === "light") return false;
  try {
    return env.matchMedia("(prefers-color-scheme: dark)").matches === true;
  } catch {
    return false;
  }
}

function paintTheme(env: DriveEnv): void {
  const toggle = env.document.querySelector("[data-theme-toggle]");
  if (toggle === null) return;
  toggle.textContent = isNight(env) ? "Day desk" : "Night desk";
}

function toggleTheme(env: DriveEnv): void {
  env.document.documentElement.dataset.theme = isNight(env) ? "light" : "dark";
  paintTheme(env);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * `matchMedia` throws Illegal invocation when it is pulled off the window
 * and called as a bare function. Always call it on the host.
 */
export function hostMatchMedia(query: string): { matches: boolean } {
  const media = (globalThis as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia;
  if (typeof media !== "function") return { matches: false };
  return media.call(globalThis, query);
}

function browserEnv(): DriveEnv | null {
  const root = globalThis as {
    document?: DriveDocument;
  };
  const document = root.document;
  if (document === undefined || typeof document.querySelector !== "function") return null;
  if (document.documentElement === undefined) return null;
  if (typeof globalThis.fetch !== "function") return null;
  if (typeof globalThis.setInterval !== "function" || typeof globalThis.clearInterval !== "function") return null;
  const boundFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);
  return {
    document,
    fetch: boundFetch,
    setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
    clearInterval: (id) => {
      if (typeof id !== "number" && (typeof id !== "object" || id === null)) return;
      globalThis.clearInterval(id as ReturnType<typeof setInterval>);
    },
    matchMedia: hostMatchMedia,
  };
}

const detected = browserEnv();
if (detected !== null) mountDrive(detected);
