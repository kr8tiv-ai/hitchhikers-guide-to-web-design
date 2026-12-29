/**
 * Offline desk for Spec 035 click-to-edit. The Grok CLI runner is stubbed.
 * Any paid provider URL fails the run.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export function startPreviewEditDesk(projectDir: string): ChildProcess {
  const serverFile = path.resolve(here, "../src/server/server.ts");
  const fixturesFile = path.resolve(here, "preview-click-to-edit-fixtures.ts");
  writeFileSync(path.join(projectDir, "e2e-paid.log"), "", "utf8");
  return spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource()], {
    env: {
      ...process.env,
      HH_E2E_PROJECT: projectDir,
      HH_E2E_SERVER: pathToFileURL(serverFile).href,
      HH_E2E_FIXTURES: pathToFileURL(fixturesFile).href,
      HH_LIVE: "",
      HH_CASSETTE: "replay",
      XAI_API_KEY: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

function childSource(): string {
  return `
    const fixtures = await import(process.env.HH_E2E_FIXTURES);
    await fixtures.bootPreviewEditDesk();
  `;
}

export async function bootPreviewEditDesk(): Promise<void> {
  const projectDir = process.env.HH_E2E_PROJECT ?? "";
  const specifier = process.env.HH_E2E_SERVER ?? "";
  if (projectDir === "" || specifier === "") throw new Error("The click-to-edit e2e desk is missing its project.");
  const priorFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("http://localhost:")) {
      writeFileSync(path.join(projectDir, "e2e-paid.log"), `${url}\n`, "utf8");
      throw new Error("The click-to-edit e2e desk must not call a paid provider.");
    }
    return priorFetch(input, init);
  }) as typeof fetch;

  const loaded = (await import(specifier)) as {
    startServer: (opts: { projectDir: string; open: boolean; buildSpawn: BuildSpawn }) => Promise<{ url: string }>;
  };
  const handle = await loaded.startServer({
    projectDir,
    open: false,
    buildSpawn: buildSpawn(projectDir),
  });
  process.stdout.write(`${handle.url}\n`);
  await new Promise(() => undefined);
}

type BuildSpawn = (request: { args: readonly string[]; promptId: string; onOutput?: (chunk: string) => void }) => {
  pid: number;
  done: Promise<{ code: number; stdout: string; stderr: string; errorCode: null }>;
};

function pageHtml(button: string): string {
  return `<!doctype html><html><body><section id="hero" data-section="hero"><h1>Still water</h1><a id="about-link" href="/about">About the lake</a><button type="button" id="visit-toggle">${button}</button></section></body></html>\n`;
}

function buildSpawn(projectDir: string): BuildSpawn {
  return (request) => {
    request.onOutput?.(`Editing ${request.promptId} from the preview instruction.`);
    const at = request.args.indexOf("--prompt-file");
    const promptPath = at >= 0 ? request.args[at + 1] : "";
    const prompt = typeof promptPath === "string" && promptPath !== "" && existsSync(promptPath) ? readFileSync(promptPath, "utf8") : "";
    mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
    writeFileSync(
      path.join(projectDir, ".hitchhiker", "e2e-element-edit.log"),
      `${existsSync(path.join(projectDir, ".hitchhiker", "e2e-element-edit.log")) ? readFileSync(path.join(projectDir, ".hitchhiker", "e2e-element-edit.log"), "utf8") : ""}${prompt}\n---\n`,
      "utf8",
    );
    const instruction = /Owner instruction:\s*(.+)/.exec(prompt)?.[1] ?? prompt;
    const next = /Shorter hours/.test(instruction) ? "Shorter hours" : /Book a Call/.test(instruction) ? "Book a Call" : "Visit hours";
    const html = pageHtml(next);
    writeFileSync(path.join(projectDir, "index.html"), html, "utf8");
    writeFileSync(path.join(projectDir, "dist", "index.html"), html, "utf8");
    return {
      pid: 35038,
      done: Promise.resolve({ code: 0, stdout: "edited", stderr: "", errorCode: null }),
    };
  };
}

export function readUrl(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`desk did not print a URL\n${stderr}`)), 20_000);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
      const line = stdout.split(/\n/).find((item) => item.startsWith("http://127.0.0.1:"));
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

export async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 5_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
