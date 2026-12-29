/**
 * Spec 039. Guided Grok connection setup.
 * Fake CLI fixtures only. No live login, no paid calls, no tokens.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import {
  CONNECTED_LABEL,
  NOT_CONNECTED_LABEL,
  PASSWORD_LINE,
  TINY_TIMEOUT_MS,
  createGrokConnectionRuntime,
  findAuthStatusFlag,
  tinyArgs,
  type GrokCliRunner,
} from "../src/server/grok-connection-runtime.ts";
import {
  connectionPageAllowed,
  connectionPostBlocked,
} from "../src/server/grok-connection-desk.ts";
import { removeTempDir } from "./remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, "fixtures", "fake-grok.mjs");

const HELP_STATUS = [
  "Usage: grok [OPTIONS] [COMMAND]",
  "",
  "      --auth-status",
  "          Show the current authentication state and exit.",
  "",
  "  -p, --print <PROMPT>",
  "          Ask one question and print the answer.",
  "",
  "Commands:",
  "  login          Sign in to Grok",
].join("\n");

const HELP_NO_STATUS = [
  "Usage: grok [OPTIONS] [COMMAND]",
  "",
  "  -p, --print <PROMPT>",
  "          Ask one question and print the answer.",
  "",
  "Commands:",
  "  login          Sign in to Grok",
].join("\n");

interface Scripted {
  runner: GrokCliRunner;
  calls: string[];
  logs: string[];
  setMode(mode: string): void;
}

function scripted(initial: string): Scripted {
  let mode = initial;
  const calls: string[] = [];
  const logs: string[] = [];
  const runner: GrokCliRunner = {
    run(command, args) {
      const line = `${command} ${args.join(" ")}`.trim();
      calls.push(line);
      logs.push(line);
      if (command !== "grok") {
        return { status: null, stdout: "", stderr: "", errorCode: "ENOENT" };
      }
      if (mode === "missing") {
        return { status: null, stdout: "", stderr: "", errorCode: "ENOENT" };
      }
      if (args[0] === "--version") return { status: 0, stdout: "grok 1.2.3\n", stderr: "", errorCode: null };
      if (args[0] === "--help") {
        const help = mode.startsWith("no-flag") ? HELP_NO_STATUS : HELP_STATUS;
        return { status: 0, stdout: `${help}\n`, stderr: "", errorCode: null };
      }
      if (args[0] === "--auth-status") {
        if (mode === "signed-in") return { status: 0, stdout: "signed in\n", stderr: "", errorCode: null };
        return { status: 1, stdout: "signed out\n", stderr: "", errorCode: null };
      }
      if (args[0] === "login") {
        mode = mode.startsWith("no-flag") ? "no-flag-ok" : "signed-in";
        return { status: 0, stdout: "Open the Grok page in your browser and sign in there.\n", stderr: "", errorCode: null };
      }
      if (args.includes("-p") || args.includes("--print") || args.includes("--prompt-file")) {
        if (mode === "no-flag-ok" || mode === "signed-in") {
          return { status: 0, stdout: "ready\n", stderr: "", errorCode: null };
        }
        return { status: 1, stdout: "", stderr: "Not signed in. Run grok login.\n", errorCode: null };
      }
      return { status: 2, stdout: "", stderr: "unknown\n", errorCode: null };
    },
    startLogin() {
      calls.push("grok login");
      logs.push("grok login");
      mode = mode.startsWith("no-flag") ? "no-flag-ok" : "signed-in";
      return Promise.resolve();
    },
  };
  return {
    runner,
    calls,
    logs,
    setMode(next) {
      mode = next;
    },
  };
}

function tempProject(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-grok-connect-"));
}

async function withDesk(
  runtime: ReturnType<typeof createGrokConnectionRuntime>,
  run: (handle: ServerHandle, dir: string) => Promise<void>,
): Promise<void> {
  const dir = tempProject();
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({
      projectDir: dir,
      open: false,
      grokConnection: runtime,
      turnHandler: async () => ({ next: null, events: [] }),
    });
    await run(handle, dir);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
}

function tokenFrom(html: string): string {
  const matched = /<meta name="hh-csrf" content="([0-9a-f]{64})"/.exec(html);
  assert.ok(matched?.[1]);
  return matched[1];
}

function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) found.push(...walkFiles(full));
    else found.push(full);
  }
  return found;
}

test("missing CLI is explained in one sentence and the interview stays blocked", async () => {
  const fake = scripted("missing");
  const runtime = createGrokConnectionRuntime({ runner: fake.runner });
  const snap = await runtime.snapshot();
  assert.equal(snap.cli, "missing");
  assert.equal(snap.label, NOT_CONNECTED_LABEL);
  assert.equal(snap.canInterview, false);
  assert.equal(snap.missingCliSentence, "The Grok tools are not installed on this computer.");
  assert.equal(fake.calls.includes("grok login"), false);

  await runtime.snapshot();
  await withDesk(runtime, async (handle) => {
    const page = await fetch(handle.url);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /Connect your Grok account/);
    assert.match(html, /The Grok tools are not installed on this computer\./);
    assert.match(html, /Install the Grok tools/);
    assert.match(html, /Grok not connected/);
    assert.match(html, /Your password stays with Grok\./);
    assert.match(html, /The guide never asks for your password, and it never sees or stores your sign-in details\./);
    assert.equal(PASSWORD_LINE.includes("Your password stays with Grok."), true);
    assert.equal(html.includes("data-question-id"), false);
    assert.equal(html.includes("Start the interview"), false);
    const token = tokenFrom(html);
    const blocked = await fetch(new URL("/api/answer", handle.url), {
      method: "POST",
      headers: { "content-type": "application/json", "x-hh-csrf": token },
      body: JSON.stringify({ questionId: "DP-0.1", text: "For myself." }),
    });
    assert.equal(blocked.status, 409);
    const body = (await blocked.json()) as { error?: string };
    assert.match(body.error ?? "", /Grok is not connected/);
  });
});

test("signed out shows Sign in to Grok and does not claim connected", async () => {
  const fake = scripted("signed-out");
  const runtime = createGrokConnectionRuntime({ runner: fake.runner });
  const snap = await runtime.snapshot();
  assert.equal(snap.cli, "found");
  assert.equal(snap.label, NOT_CONNECTED_LABEL);
  assert.equal(snap.canInterview, false);
  assert.equal(fake.calls.some((call) => call.includes("--auth-status")), true);
  assert.equal(fake.calls.includes("grok login"), false);

  await runtime.snapshot();
  await withDesk(runtime, async (handle) => {
    const html = await (await fetch(handle.url)).text();
    assert.match(html, /Sign in to Grok/);
    assert.match(html, /Grok not connected/);
    assert.equal(html.includes("Grok connected"), false);
    assert.equal(html.includes('data-question-id="Q-01"'), false);
  });
});

test("signed in with a status flag is connected after the status check", async () => {
  const fake = scripted("signed-in");
  const runtime = createGrokConnectionRuntime({ runner: fake.runner });
  const snap = await runtime.snapshot();
  assert.equal(snap.label, CONNECTED_LABEL);
  assert.equal(snap.canInterview, true);
  assert.equal(snap.check, "passed");
  assert.equal(fake.calls.some((call) => call.includes("--auth-status")), true);
  assert.equal(fake.calls.some((call) => call.includes(" -p") || call.includes("--print")), false);

  await runtime.snapshot();
  await withDesk(runtime, async (handle) => {
    const html = await (await fetch(handle.url)).text();
    assert.match(html, /Grok connected/);
    assert.match(html, /data-question-id="Q-01"/);
    assert.match(html, /Check the Grok connection/);
    const approvals = await (await fetch(new URL("/approve", handle.url))).text();
    assert.match(approvals, /Grok connected/);
    assert.match(approvals, /data-grok-status="on"/);
    const headerEnd = approvals.indexOf("</header>");
    const statusAt = approvals.indexOf("data-grok-status");
    assert.equal(statusAt > 0 && headerEnd > statusAt, true);
  });
});

test("a CLI with no status flag is connected only after a tiny official request succeeds", async () => {
  const fake = scripted("no-flag-ok");
  const runtime = createGrokConnectionRuntime({ runner: fake.runner });
  const snap = await runtime.snapshot();
  assert.equal(snap.label, CONNECTED_LABEL);
  assert.equal(snap.check, "passed");
  assert.equal(fake.calls.some((call) => call.startsWith("grok ") && (call.includes(" -p") || call.includes("--print") || call.includes("--prompt-file"))), true);
  assert.equal(fake.calls.includes("grok login"), false);
});

test("overlapping status checks share one tiny request", async () => {
  const fake = scripted("no-flag-ok");
  let tinyCalls = 0;
  const inner = fake.runner.run.bind(fake.runner);
  fake.runner.run = async (command, args) => {
    if (args.includes("-p") || args.includes("--print")) {
      tinyCalls += 1;
      await new Promise((resolve) => {
        setTimeout(resolve, 40);
      });
    }
    return inner(command, args);
  };
  const runtime = createGrokConnectionRuntime({ runner: fake.runner });
  const [first, second] = await Promise.all([runtime.snapshot(), runtime.snapshot()]);
  assert.equal(first.label, CONNECTED_LABEL);
  assert.equal(second.label, CONNECTED_LABEL);
  assert.equal(tinyCalls, 1);
});

test("a CLI with no status flag stays not connected when the tiny request fails", async () => {
  const fake = scripted("no-flag-fail");
  const runtime = createGrokConnectionRuntime({ runner: fake.runner });
  const snap = await runtime.snapshot();
  assert.equal(snap.label, NOT_CONNECTED_LABEL);
  assert.equal(snap.canInterview, false);
  assert.match(snap.checkDetail, /could not confirm|not signed in|Sign in/i);
});

test("an expired session shows not connected and Reconnect starts grok login", async () => {
  const fake = scripted("signed-in");
  const runtime = createGrokConnectionRuntime({ runner: fake.runner });
  assert.equal((await runtime.snapshot()).label, CONNECTED_LABEL);
  fake.setMode("signed-out");
  const expired = await runtime.recheck();
  assert.equal(expired.label, NOT_CONNECTED_LABEL);
  assert.equal(expired.canInterview, false);

  await runtime.recheck();
  await withDesk(runtime, async (handle) => {
    const html = await (await fetch(handle.url)).text();
    assert.match(html, /Grok not connected/);
    assert.match(html, /Reconnect/);
    const approvals = await fetch(new URL("/approve", handle.url), { redirect: "manual" });
    assert.equal(approvals.status, 303);
    const token = tokenFrom(html);
    const started = await fetch(new URL("/api/grok/login", handle.url), {
      method: "POST",
      headers: { "content-type": "application/json", "x-hh-csrf": token },
      body: JSON.stringify({}),
    });
    assert.equal(started.status, 200);
    assert.equal(fake.calls.includes("grok login"), true);
    const after = await runtime.recheck();
    assert.equal(after.label, CONNECTED_LABEL);
  });
});

test("Sign in to Grok starts the official grok login flow", async () => {
  const fake = scripted("signed-out");
  const runtime = createGrokConnectionRuntime({ runner: fake.runner });
  await runtime.startLogin();
  assert.equal(fake.calls.includes("grok login"), true);
  assert.equal(fake.calls.some((call) => /password|token|cookie/i.test(call)), false);
  const snap = await runtime.recheck();
  assert.equal(snap.label, CONNECTED_LABEL);
});

test("the documented offline sample opens without a Grok connection", async () => {
  const fake = scripted("signed-out");
  const runtime = createGrokConnectionRuntime({ runner: fake.runner });
  await runtime.snapshot();
  await withDesk(runtime, async (handle) => {
    const html = await (await fetch(handle.url)).text();
    assert.match(html, /Try the Guided Sample \(Mostly Towels\)/);
    const token = tokenFrom(html);
    const started = await fetch(new URL("/api/project/guided-sample", handle.url), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `csrf=${token}`,
      redirect: "manual",
    });
    assert.equal(started.status, 303);
    const opened = await fetch(handle.url);
    const sampleHtml = await opened.text();
    assert.equal(opened.status, 200);
    assert.match(sampleHtml, /Mostly Towels|Guided Sample|guided sample/i);
    assert.equal(sampleHtml.includes("Connect your Grok account"), false);
    const status = (await (await fetch(new URL("/api/grok/status", handle.url))).json()) as {
      canInterview?: boolean;
      guidedSample?: boolean;
    };
    assert.equal(status.canInterview, false);
    assert.equal(status.guidedSample, true);
    const client = readFileSync(path.join(here, "..", "src", "client", "grok-connection.ts"), "utf8");
    assert.match(client, /guidedSample !== true/);
  });
});

test("no password or token is written to project files or logs", async () => {
  const fake = scripted("signed-out");
  const runtime = createGrokConnectionRuntime({
    runner: fake.runner,
    log(line) {
      fake.logs.push(line);
    },
  });
  const dir = tempProject();
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({
      projectDir: dir,
      open: false,
      grokConnection: runtime,
      turnHandler: async () => ({ next: null, events: [] }),
    });
    await runtime.snapshot();
    const html = await (await fetch(handle.url)).text();
    const token = tokenFrom(html);
    await fetch(new URL("/api/grok/login", handle.url), {
      method: "POST",
      headers: { "content-type": "application/json", "x-hh-csrf": token },
      body: JSON.stringify({ password: "should-never-be-read", token: "secret-token-value" }),
    });
    await runtime.recheck();
    const haystack = [
      ...walkFiles(dir).map((file) => readFileSync(file, "utf8")),
      ...fake.logs,
      html,
    ].join("\n");
    assert.equal(haystack.includes("should-never-be-read"), false);
    assert.equal(haystack.includes("secret-token-value"), false);
    assert.equal(/\bpassword\b\s*[:=]/i.test(haystack), false);
    assert.equal(/access[_-]?token/i.test(haystack), false);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("connection source never reads cookie or token files and never installs silently", () => {
  const files = [
    path.join(here, "..", "src", "server", "grok-connection-runtime.ts"),
    path.join(here, "..", "src", "server", "grok-connection-desk.ts"),
    path.join(here, "..", "src", "client", "grok-connection.ts"),
  ];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    assert.equal(/cookies?\.sqlite|Login Data|auth\.json|credentials\.json|\.grok[\\/]/i.test(source), false);
    assert.equal(source.includes("npm install"), false);
  }
  const desk = readFileSync(path.join(here, "..", "src", "server", "grok-connection-desk.ts"), "utf8");
  assert.match(desk, /Install the Grok tools/);
  assert.match(desk, /\/api\/tools\/plan/);
});

test("the fake CLI fixture answers version, status, login, and a tiny request offline", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-fake-grok-"));
  try {
    const state = path.join(dir, "mode.txt");
    const log = path.join(dir, "calls.log");
    writeFileSync(state, "signed-out\n");
    const env = { ...process.env, HH_FAKE_GROK_STATE: state, HH_FAKE_GROK_LOG: log };
    const version = spawnSync(process.execPath, [fixture, "--version"], { encoding: "utf8", env });
    assert.equal(version.status, 0);
    const status = spawnSync(process.execPath, [fixture, "--auth-status"], { encoding: "utf8", env });
    assert.equal(status.status, 1);
    const login = spawnSync(process.execPath, [fixture, "login"], { encoding: "utf8", env });
    assert.equal(login.status, 0);
    const signed = spawnSync(process.execPath, [fixture, "--auth-status"], { encoding: "utf8", env });
    assert.equal(signed.status, 0);
    const calls = readFileSync(log, "utf8");
    assert.match(calls, /^login$/m);
    assert.equal(calls.includes("password"), false);
  } finally {
    removeTempDir(dir);
  }
});

test("UI copy on the connection screen uses no contractions", async () => {
  const fake = scripted("signed-out");
  const runtime = createGrokConnectionRuntime({ runner: fake.runner });
  await runtime.snapshot();
  await withDesk(runtime, async (handle) => {
    const html = await (await fetch(handle.url)).text();
    assert.match(html, /Check the Grok connection/);
    const text = html.replace(/<[^>]+>/g, " ");
    assert.equal(/\b(?:it's|don't|can't|won't|you're|we're|they're|isn't|aren't|wasn't|weren't|hasn't|haven't|hadn't|doesn't|didn't|couldn't|shouldn't|wouldn't|that's|there's|here's|let's)\b/i.test(text), false);
    assert.match(html, /Your password stays with Grok/);
    assert.match(html, /The guide never asks for your password, and it never sees or stores your sign-in details/);
  });
});

// Keep the fixture executable bit honest on Unix. Windows ignores the mode.
test("the fake CLI fixture file is present", () => {
  assert.equal(existsSync(fixture), true);
  try {
    chmodSync(fixture, 0o755);
  } catch {
    // Windows does not need the executable bit for node to run the file.
  }
  mkdirSync(path.join(here, "fixtures"), { recursive: true });
});

const REAL_HELP = readFileSync(path.join(here, "fixtures", "grok-help-1.0.77.txt"), "utf8");

test("Grok CLI 1.0.77 help has no status flag and the tiny test stays confined", async () => {
  assert.equal(findAuthStatusFlag(REAL_HELP), null);
  const planned = tinyArgs(REAL_HELP, "/tmp/hh-empty");
  assert.ok(planned);
  assert.equal(planned.includes("-p"), true);
  assert.equal(planned.includes("--disable-web-search"), true);
  assert.equal(planned.includes("--disallowed-tools"), true);
  assert.equal(planned.includes("--cwd"), true);
  assert.equal(planned.includes("--max-turns"), true);
  assert.equal(planned.includes("login"), false);
  assert.equal(TINY_TIMEOUT_MS < 120_000, true);
  assert.equal(TINY_TIMEOUT_MS <= 45_000, true);

  const calls: Array<{ args: string[]; cwd?: string; timeoutMs?: number }> = [];
  let tinyCwd = "";
  const runner: GrokCliRunner = {
    run(_command, args, options) {
      calls.push({ args: [...args], cwd: options?.cwd, timeoutMs: options?.timeoutMs });
      if (args[0] === "--version") return { status: 0, stdout: "grok 1.0.77\n", stderr: "", errorCode: null };
      if (args[0] === "--help") return { status: 0, stdout: REAL_HELP, stderr: "", errorCode: null };
      if (args.includes("-p") || args.includes("--single")) {
        tinyCwd = options?.cwd ?? "";
        assert.equal(existsSync(tinyCwd), true);
        assert.deepEqual(readdirSync(tinyCwd), []);
        return { status: 0, stdout: "ready\n", stderr: "", errorCode: null };
      }
      return { status: 2, stdout: "", stderr: "unknown\n", errorCode: null };
    },
    startLogin() {
      return Promise.resolve();
    },
  };
  const runtime = createGrokConnectionRuntime({ runner });
  const snap = await runtime.snapshot();
  assert.equal(snap.label, CONNECTED_LABEL);
  assert.equal(snap.canInterview, true);
  const tiny = calls.find((call) => call.args.includes("-p"));
  assert.ok(tiny);
  assert.equal(tiny.args.includes("--disable-web-search"), true);
  assert.equal(tiny.args.includes("--disallowed-tools"), true);
  assert.equal(tiny.timeoutMs, TINY_TIMEOUT_MS);
  assert.equal(tiny.cwd, tinyCwd);
  assert.equal(tinyCwd.includes("hh-grok-tiny-"), true);
});

test("the tiny check times out instead of hanging for two minutes", async () => {
  const runner: GrokCliRunner = {
    run(_command, args) {
      if (args[0] === "--version") return { status: 0, stdout: "grok 1.0.77\n", stderr: "", errorCode: null };
      if (args[0] === "--help") return { status: 0, stdout: REAL_HELP, stderr: "", errorCode: null };
      if (args.includes("-p")) {
        return { status: null, stdout: "", stderr: "", errorCode: "ETIMEDOUT" };
      }
      return { status: 2, stdout: "", stderr: "unknown\n", errorCode: null };
    },
    startLogin() {
      return Promise.resolve();
    },
  };
  const runtime = createGrokConnectionRuntime({ runner, tinyTimeoutMs: 200 });
  const snap = await runtime.snapshot();
  assert.equal(snap.canInterview, false);
  assert.equal(snap.check, "unconfirmed");
  assert.match(snap.checkDetail, /did not answer in time/);
  assert.match(snap.checkDetail, /Check the Grok connection again/);
});

test("the first page load shows a checking state without waiting for the CLI", async () => {
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const runner: GrokCliRunner = {
    async run(_command, args) {
      await held;
      if (args[0] === "--version") return { status: 0, stdout: "grok 1.0.77\n", stderr: "", errorCode: null };
      if (args[0] === "--help") return { status: 0, stdout: REAL_HELP, stderr: "", errorCode: null };
      return { status: 0, stdout: "ready\n", stderr: "", errorCode: null };
    },
    startLogin() {
      return Promise.resolve();
    },
  };
  const runtime = createGrokConnectionRuntime({ runner });
  const started = Date.now();
  await withDesk(runtime, async (handle) => {
    const html = await (await fetch(handle.url)).text();
    assert.equal(Date.now() - started < 3000, true);
    assert.match(html, /Checking the Grok connection/);
    assert.match(html, /Check the Grok connection/);
    assert.equal(html.includes("Grok connected"), false);
  });
  release?.();
  await runtime.snapshot();
});

test("status polling reuses the CLI probe and does not spend a new tiny test while idle", async () => {
  const fakeCalls: string[] = [];
  const runner: GrokCliRunner = {
    run(_command, args) {
      fakeCalls.push(args.join(" "));
      if (args[0] === "--version") return { status: 0, stdout: "grok 1.0.77\n", stderr: "", errorCode: null };
      if (args[0] === "--help") return { status: 0, stdout: REAL_HELP, stderr: "", errorCode: null };
      if (args.includes("-p")) return { status: 0, stdout: "ready\n", stderr: "", errorCode: null };
      return { status: 2, stdout: "", stderr: "unknown\n", errorCode: null };
    },
    startLogin() {
      return Promise.resolve();
    },
  };
  let clock = 1_000;
  const runtime = createGrokConnectionRuntime({ runner, now: () => clock });
  assert.equal((await runtime.snapshot()).canInterview, true);
  const afterFirst = fakeCalls.length;
  clock += 8_000;
  assert.equal((await runtime.snapshot()).canInterview, true);
  clock += 6 * 60 * 1000;
  assert.equal((await runtime.snapshot()).canInterview, true);
  assert.equal(fakeCalls.length, afterFirst);
  assert.equal(fakeCalls.filter((line) => line.includes("-p")).length, 1);
  runtime.noteAuthFailure();
  await runtime.snapshot();
  assert.equal(fakeCalls.filter((line) => line.includes("-p")).length, 2);
});

test("taste, logo, sections, and flow posts stay gated like the interview", async () => {
  assert.equal(connectionPageAllowed("/taste"), false);
  assert.equal(connectionPageAllowed("/logo-ideas"), false);
  assert.equal(connectionPageAllowed("/sections"), false);
  const blocked = {
    state: "not-connected" as const,
    label: NOT_CONNECTED_LABEL,
    cli: "found" as const,
    cliDetail: "Installed on this computer.",
    signIn: "needed" as const,
    check: "waiting" as const,
    checkDetail: "Grok is not signed in.",
    canInterview: false,
    loginRunning: false,
    missingCliSentence: null,
    reconnect: false,
    checking: false,
  };
  assert.equal(connectionPostBlocked("/flow/taste", blocked, false), true);
  assert.equal(connectionPostBlocked("/flow/logo", blocked, false), true);
  assert.equal(connectionPostBlocked("/flow/sections", blocked, false), true);

  const fake = scripted("signed-out");
  const runtime = createGrokConnectionRuntime({ runner: fake.runner });
  await runtime.snapshot();
  await withDesk(runtime, async (handle) => {
    const html = await (await fetch(handle.url)).text();
    const token = tokenFrom(html);
    for (const route of ["/taste", "/logo-ideas", "/sections"]) {
      const page = await fetch(new URL(route, handle.url), { redirect: "manual" });
      assert.equal(page.status, 303);
    }
    const posted = await fetch(new URL("/flow/taste", handle.url), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `csrf=${token}&action=skip`,
      redirect: "manual",
    });
    assert.equal(posted.status, 303);
  });
});

test("Settings shows the connection check and the last result", async () => {
  const fake = scripted("signed-in");
  const runtime = createGrokConnectionRuntime({ runner: fake.runner });
  await runtime.snapshot();
  await withDesk(runtime, async (handle) => {
    const html = await (await fetch(new URL("/settings", handle.url))).text();
    assert.match(html, /Check the Grok connection/);
    assert.match(html, /Grok tools: installed/);
    assert.match(html, /Signed in: yes/);
    assert.match(html, /Test answered: yes/);
    const settingsAt = html.indexOf("data-grok-settings");
    const menuAt = html.indexOf("data-settings-menu");
    const mainEnd = html.indexOf("</main>");
    assert.equal(settingsAt > 0 && settingsAt < mainEnd, true);
    assert.equal(menuAt === -1 || settingsAt > html.indexOf("</details>"), true);
  });
});
