import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { deterministicBrief, loadFacts } from "@hitchhiker/engine";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

test("taste, logo ideas, section choice, designs, and transitions are visible", async ({ page }) => {
  test.setTimeout(120_000);
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-flow-design-"));
  await mkdir(path.join(projectDir, ".hitchhiker"), { recursive: true });
  await writeFile(
    path.join(projectDir, ".hitchhiker", "interview.json"),
    JSON.stringify({
      version: 1,
      cursor: 33,
      pushedIds: [],
      answers: [
        ["Q-01", "Finca Directa"],
        ["Q-01a", "Use the name already given."],
        ["Q-02", "Farmland listings in Costa Rica"],
        ["Q-03", "A first site for this project."],
        ["Q-03a", "No earlier site."],
        ["Q-04", "I do not have a logo"],
        ["Q-04a", "No logo yet."],
        ["Q-05", "Local farmers and expats"],
        ["Q-05a", "People looking for farmland."],
        ["Q-06", "Browse and contact a seller"],
        ["Q-06a", "Contact a seller."],
        ["Q-07", "A visitor finds land and contacts a seller"],
        ["Q-08", "A calm visit."],
        ["Q-09", "Home, Listings, Contact"],
        ["Q-10", "Listings with photos and video, accounts"],
        ["Q-11", "Accounts for farmers and buyers."],
        ["Q-11a", "Sign in with email."],
        ["Q-12", "English and Spanish"],
        ["Q-12a", "Both languages on every page."],
        ["Q-13", "Photos and video on each listing."],
        ["Q-14", "Calm nature sites."],
        ["Q-14a", "Quiet and spacious."],
        ["Q-15", "Calm, natural, spacious"],
        ["Q-16", "Soft light and open space."],
        ["Q-17", "Warm greens and sand"],
        ["Q-18", "A quiet farm photograph."],
        ["Q-19", "Clean sans letters."],
        ["Q-20", "A simple farm photograph."],
        ["Q-21", "Slow drift"],
        ["Q-22", "Make videos with Grok Imagine"],
        ["Q-22a", "Short clips only."],
        ["Q-23", "A public farm photo."],
        ["Q-24", "Privacy, Terms"],
      ].map(([id, value]) => ({ id, status: "ANSWERED", value })),
    }),
  );
  await writeFile(
    path.join(projectDir, ".hitchhiker", "brief-pending.json"),
    JSON.stringify({
      status: "pending",
      draft: deterministicBrief(loadFacts(projectDir), "en"),
      buildStarted: false,
      planApproved: false,
      error: "",
      fallback: true,
    }),
  );
  const serverFile = path.resolve(here, "../src/server/server.ts");
  const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource()], {
    env: {
      ...process.env,
      HH_E2E_PROJECT: projectDir,
      HH_E2E_SERVER: pathToFileURL(serverFile).href,
      HH_CASSETTE: "replay",
      HH_GROK_CONNECTION_FIXTURE: "connected",
      HH_PLAYWRIGHT: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  try {
    const url = await readUrl(child);
    await page.goto(url);
    await expect(page.locator("[data-chat-shell]")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Do you like this one or this one?" })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("#hh-taste img")).toHaveCount(2);
    await page.getByRole("button", { name: "I like this one" }).first().click();
    await page.getByRole("button", { name: "Skip taste finding" }).click();
    await expect(page.locator("[data-chat-shell]")).toBeVisible();
    await expect(page.locator("#hh-gallery .hh-site")).toHaveCount(4);
    await expect(page.locator("#hh-gallery img.hh-site__preview")).toHaveCount(4);

    await page.getByRole("button", { name: "Skip" }).click();
    await expect(page.locator("[data-chat-shell]")).toBeVisible();
    await expect(page.getByRole("heading", { name: /three logo ideas/i })).toBeVisible();
    await expect(page.locator(".hh-logo img")).toHaveCount(3, { timeout: 30_000 });
    await page.getByRole("button", { name: "Pick this" }).first().click();
    await page.getByRole("button", { name: "Save this logo" }).click();

    await expect(page.locator("[data-chat-shell]")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Which sections should your site have?" })).toBeVisible();
    await page.getByRole("button", { name: "Design the opening section" }).click();
    await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "design");
    await expect(page.locator(".hh-design img")).toHaveCount(4, { timeout: 30_000 });
    await expect(page.getByText("Click any part of a design to change it.")).toBeVisible();
    await page.getByRole("button", { name: "Pick" }).first().click();
    await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "design");
    for (let step = 0; step < 12; step += 1) {
      const phase = await page.locator("#hh-sections").getAttribute("data-phase");
      if (phase === "transition" || phase === "ready") break;
      await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "design");
      await expect(page.locator(".hh-design img")).toHaveCount(4, { timeout: 30_000 });
      await page.getByRole("button", { name: "Pick" }).first().click();
    }
    await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "transition");
    await expect(page.locator(".hh-transition-pair img")).toHaveCount(2);
    await expect(page.getByRole("heading", { name: "Gentle fade" })).toBeVisible();
    await expect(page.locator(".hh-transition")).toHaveCount(4);
    await expect(page.locator(".hh-transition__clip, .hh-transition__stage")).toHaveCount(4, { timeout: 30_000 });
    await page.getByRole("button", { name: "Use this transition everywhere" }).first().click();
    await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "ready");
    await expect(page.getByRole("button", { name: "Build the site" })).toHaveCount(1);
    await page.reload();
    await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "ready");
    await expect(page.getByRole("button", { name: "Build the site" })).toHaveCount(1);
    await page.getByRole("button", { name: "Build the site" }).click();
    await expect(
      page
        .getByText("Building")
        .first()
        .or(page.getByRole("link", { name: "Open the built site" }))
        .or(page.getByRole("button", { name: "Edit this site" })),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Open the built site" }).or(page.getByRole("button", { name: "Edit this site" })),
    ).toBeVisible({
      timeout: 60_000,
    });
    await page.goto(url.replace(/\/$/, "") + "/site-preview/");
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Approved preview");
    await expect(page.locator('a[href="/approved-preview"]')).toHaveCount(0);
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

function childSource(): string {
  return `
    import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
    import path from "node:path";
    const buildSpawn = (request) => {
      const root = request.cwd;
      const promptPath = path.join(root, ".hitchhiker", "prompts", request.promptId + ".md");
      let prompt = "";
      try { prompt = readFileSync(promptPath, "utf8"); } catch { prompt = ""; }
      const files = /^Files:\\s*(.+)$/m.exec(prompt)?.[1] ?? "";
      for (const part of files.split(",")) {
        const rel = part.trim();
        if (rel === "" || rel.toLowerCase() === "none") continue;
        const abs = path.join(root, rel);
        mkdirSync(path.dirname(abs), { recursive: true });
        if (!existsSync(abs)) writeFileSync(abs, "Built file.\\n");
      }
      mkdirSync(path.join(root, "dist"), { recursive: true });
      let variant = "statement";
      try {
        const ranking = JSON.parse(readFileSync(path.join(root, ".hitchhiker", "design", "variants.json"), "utf8"));
        const rows = Array.isArray(ranking) ? ranking : ranking.variants ?? ranking.rows ?? [];
        const hero = rows.find((row) => row.section === "hero");
        if (hero && typeof hero.variant === "string" && hero.variant !== "") variant = hero.variant;
      } catch {}
      writeFileSync(path.join(root, "dist", "index.html"), "<!doctype html><html lang=\\"en\\"><head><meta charset=\\"utf-8\\"><title>Finca Directa</title><meta name=\\"description\\" content=\\"Farm listings for farmers and expats.\\"></head><body><section data-section=\\"hero\\" data-variant=\\"" + variant + "\\" class=\\"hh-hero hh-hero--" + variant + "\\"><div data-slot=\\"media\\" style=\\"height:100vh;width:100%\\"></div><h1 data-slot=\\"title\\">Find farmland</h1><p data-slot=\\"body\\">Browse farms and contact a seller.</p></section></body></html>");
      request.onOutput?.('{"type":"end","stopReason":"end_turn"}\\n');
      return { pid: 4242, done: Promise.resolve({ code: 0, stdout: '{"type":"end","stopReason":"end_turn"}\\n', stderr: "", errorCode: null }) };
    };
    const specifier = process.env.HH_E2E_SERVER;
    const projectDir = process.env.HH_E2E_PROJECT;
    const loaded = await import(specifier);
    const handle = await loaded.startServer({ projectDir, open: false, buildSpawn });
    process.stdout.write(handle.url + "\\n");
  `;
}

function readUrl(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`desk did not print a URL\n${stderr}`)), 30_000);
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
