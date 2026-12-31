/**
 * Spec 039. The connection screen blocks the interview until a fake CLI reports connected.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

test("the connection screen blocks the interview and offers official sign-in", async ({ page }) => {
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-grok-e2e-"));
  const serverFile = path.resolve(here, "../src/server/server.ts");
  const runtimeFile = path.resolve(here, "../src/server/grok-connection-runtime.ts");
  const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource()], {
    env: {
      ...process.env,
      HH_E2E_PROJECT: projectDir,
      HH_E2E_SERVER: pathToFileURL(serverFile).href,
      HH_E2E_RUNTIME: pathToFileURL(runtimeFile).href,
      HH_GROK_CONNECTION_FIXTURE: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  try {
    const url = await readUrl(child);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(url);
    await expect(page.getByRole("heading", { name: "Connect your Grok account" })).toBeVisible();
    await expect(page.getByText("Grok not connected")).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in to Grok" })).toBeVisible();
    await expect(page.getByText("Your password stays with Grok.")).toBeVisible();
    await expect(page.locator("[data-question-id='Q-01']")).toHaveCount(0);
    await page.getByRole("button", { name: "Check connection" }).click();
    await expect(page.locator("[data-grok-live]")).toContainText("Grok is not signed in.");
    await expect(page.locator("[data-question-id='Q-01']")).toHaveCount(0);
    await page.getByRole("button", { name: "Sign in to Grok" }).click();
    await expect(page.locator("[data-question-id='Q-01']")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Grok connected")).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

function childSource(): string {
  return `
    const server = await import(process.env.HH_E2E_SERVER);
    const runtimeMod = await import(process.env.HH_E2E_RUNTIME);
    let mode = "signed-out";
    const help = [
      "Usage: grok [OPTIONS] [COMMAND]",
      "",
      "      --auth-status",
      "          Show the current authentication state and exit.",
      "",
      "Commands:",
      "  login          Sign in to Grok",
    ].join("\\n");
    const runner = {
      run(command, args) {
        if (command !== "grok") return { status: null, stdout: "", stderr: "", errorCode: "ENOENT" };
        if (args[0] === "--version") return { status: 0, stdout: "grok 1.2.3\\n", stderr: "", errorCode: null };
        if (args[0] === "--help") return { status: 0, stdout: help + "\\n", stderr: "", errorCode: null };
        if (args[0] === "--auth-status") {
          if (mode === "signed-in") return { status: 0, stdout: "signed in\\n", stderr: "", errorCode: null };
          return { status: 1, stdout: "signed out\\n", stderr: "", errorCode: null };
        }
        return { status: 2, stdout: "", stderr: "unknown\\n", errorCode: null };
      },
      async startLogin() {
        mode = "signed-in";
      },
    };
    const handle = await server.startServer({
      projectDir: process.env.HH_E2E_PROJECT,
      open: false,
      grokConnection: runtimeMod.createGrokConnectionRuntime({ runner }),
    });
    process.stdout.write(handle.url + "\\n");
  `;
}

function readUrl(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      reject(new Error(`desk did not print a URL\n${stderr}`));
    }, 20_000);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
      const line = stdout.split("\n").find((item) => item.startsWith("http://127.0.0.1:"));
      if (line !== undefined) {
        clearTimeout(timer);
        resolve(line.trim());
      }
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`desk exited ${code ?? "null"}\n${stderr}\n${stdout}`));
    });
  });
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
      resolve();
    }, 2_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
