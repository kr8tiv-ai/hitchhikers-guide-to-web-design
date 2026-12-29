/**
 * Confirmed publish. The app does not depend on the deploy package, so the
 * host client loads by file URL. With no connected host, deploy refuses and
 * nothing is sent.
 */

import { pathToFileURL } from "node:url";
import { packagedModule } from "@hitchhiker/engine";

const PUBLISH_HOSTS = new Set(["hostinger", "vercel", "netlify", "cloudflare"]);

type DeployHost = "hostinger" | "vercel" | "netlify" | "cloudflare";

type DeployFn = (
  host: DeployHost,
  dir: string,
  deps: { yes: () => Promise<boolean>; clients: Record<string, never> },
) => Promise<{ declined?: boolean; url?: string }>;

async function loadDeploy(): Promise<DeployFn> {
  const file = packagedModule("deploy", "src/dispatch.ts");
  const loaded: unknown = await import(pathToFileURL(file).href);
  if (typeof loaded !== "object" || loaded === null || !("deploy" in loaded)) {
    throw new Error("The publish step could not start. Nothing was sent.");
  }
  const deploy = (loaded as { deploy?: unknown }).deploy;
  if (typeof deploy !== "function") {
    throw new Error("The publish step could not start. Nothing was sent.");
  }
  return deploy as DeployFn;
}

export async function attemptConfirmedPublish(projectDir: string, hostId: string): Promise<string> {
  if (hostId === "github") return "GitHub Pages is not a connected publish host. Nothing was sent.";
  const host: DeployHost = PUBLISH_HOSTS.has(hostId) ? (hostId as DeployHost) : "hostinger";
  try {
    const deploy = await loadDeploy();
    const outcome = await deploy(host, projectDir, {
      yes: async () => true,
      clients: {},
    });
    if (outcome.declined === true) {
      return "The publish was not approved. Nothing was sent.";
    }
    if (typeof outcome.url === "string" && outcome.url.trim() !== "") {
      return `The site is published at ${outcome.url}.`;
    }
    return "The publish finished.";
  } catch (error) {
    const message = error instanceof Error ? error.message.trim() : "";
    if (message === "") return "The host is not connected yet. Nothing was sent.";
    if (/nothing was sent/i.test(message)) return message;
    return `${message} Nothing was sent.`;
  }
}
