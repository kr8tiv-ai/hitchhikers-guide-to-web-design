#!/usr/bin/env node
/**
 * Offline Grok CLI stand-in for Spec 039. It never asks for a password and
 * never writes a token. The mode lives in HH_FAKE_GROK_STATE.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const stateFile = process.env.HH_FAKE_GROK_STATE ?? "";
const logFile = process.env.HH_FAKE_GROK_LOG ?? "";

if (logFile !== "") {
  appendFileSync(logFile, `${args.join(" ")}\n`);
}

function mode() {
  if (stateFile === "") return process.env.HH_FAKE_GROK_MODE ?? "signed-out";
  try {
    return readFileSync(stateFile, "utf8").trim() || "signed-out";
  } catch {
    return "signed-out";
  }
}

function setMode(next) {
  if (stateFile !== "") writeFileSync(stateFile, `${next}\n`);
}

const current = mode();
const helpWithStatus = [
  "Usage: grok [OPTIONS] [COMMAND]",
  "",
  "  -s, --session-id <UUID>",
  "          Use a UUID for a new session.",
  "",
  "      --auth-status",
  "          Show the current authentication state and exit.",
  "",
  "      --effort <LEVEL>",
  "          Reasoning effort.",
  "",
  "  -p, --print <PROMPT>",
  "          Ask one question and print the answer.",
  "",
  "Commands:",
  "  login          Sign in to Grok",
].join("\n");

const helpWithoutStatus = [
  "Usage: grok [OPTIONS] [COMMAND]",
  "",
  "  -s, --session-id <UUID>",
  "          Use a UUID for a new session.",
  "",
  "      --effort <LEVEL>",
  "          Reasoning effort.",
  "",
  "  -p, --print <PROMPT>",
  "          Ask one question and print the answer.",
  "",
  "Commands:",
  "  login          Sign in to Grok",
].join("\n");

if (args[0] === "--version") {
  process.stdout.write("grok 1.2.3\n");
  process.exit(0);
}

if (args[0] === "--help") {
  process.stdout.write(`${current.startsWith("no-flag") ? helpWithoutStatus : helpWithStatus}\n`);
  process.exit(0);
}

if (args[0] === "--auth-status") {
  if (current === "signed-in") {
    process.stdout.write("signed in\n");
    process.exit(0);
  }
  process.stdout.write("signed out\n");
  process.exit(1);
}

if (args[0] === "login") {
  const next = process.env.HH_FAKE_GROK_LOGIN_RESULT ?? "signed-in";
  setMode(next);
  process.stdout.write("Open the Grok page in your browser and sign in there.\n");
  process.exit(0);
}

if (args.includes("-p") || args.includes("--print") || args.includes("--prompt-file")) {
  if (current === "no-flag-ok" || current === "signed-in") {
    process.stdout.write("ready\n");
    process.exit(0);
  }
  process.stderr.write("Not signed in. Run grok login.\n");
  process.exit(1);
}

process.stderr.write("unknown command\n");
process.exit(2);
