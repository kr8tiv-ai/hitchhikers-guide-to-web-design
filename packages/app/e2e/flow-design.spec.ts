import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import {
  deterministicBrief, emptyFlow, emptySectionFlow, loadFacts, writeFlow, writeFlowBuildJob, writeSectionFlow,
} from "@hitchhiker/engine";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

function startDesk(projectDir: string): ChildProcess {
  const serverFile = path.resolve(here, "../src/server/server.ts");
  return spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource()], {
    env: {
      ...process.env,
      HH_E2E_PROJECT: projectDir,
      HH_E2E_SERVER: pathToFileURL(serverFile).href,
      HH_E2E_ENGINE: pathToFileURL(path.resolve(here, "../../engine/src/index.ts")).href,
      HH_CASSETTE: "replay",
      HH_GROK_CONNECTION_FIXTURE: "connected",
      HH_PLAYWRIGHT: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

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
  const child = startDesk(projectDir);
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
    await expect(page.getByText("Open Edit this design and describe the variation you want.")).toBeVisible();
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
    const pair = page.locator(".hh-transition-pair img");
    const second = await pair.nth(1).getAttribute("src");
    expect(second).toBeTruthy();
    await page.locator('.hh-transition[data-transition="gentle-fade"]').getByRole("button", { name: "Pick", exact: true }).click();
    await expect(pair).toHaveCount(2);
    await expect(pair.first()).toHaveAttribute("src", second!);
    await expect(pair.nth(1)).not.toHaveAttribute("src", second!);
    await page.locator("#hh-sections").getByRole("button", { name: "Go back" }).click();
    await expect(pair.nth(1)).toHaveAttribute("src", second!);
    await page.locator('.hh-transition[data-transition="gentle-fade"]').getByRole("button", { name: "Pick", exact: true }).click();
    await expect(pair.first()).toHaveAttribute("src", second!);
    await page.getByRole("button", { name: "Use this transition everywhere" }).first().click();
    await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "ready");
    await expect(page.getByRole("button", { name: "Build the site" })).toHaveCount(1);
    await page.reload();
    await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "ready");
    await expect(page.getByRole("button", { name: "Build the site" })).toHaveCount(1);
    await page.getByRole("button", { name: "Build the site" }).click();
    await expect(
      page
        .getByText("Preparing photos")
        .or(page.getByText("Building"))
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

test("a resumed project asks for missing motion and video choices exactly once before Build", async ({ page }) => {
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-flow-motion-"));
  writeFlow(projectDir, { ...emptyFlow(), phase: "sections", approved: ["connect", "project", "taste", "brand"] });
  await writeFile(path.join(projectDir, ".hitchhiker", "interview.json"), JSON.stringify({
    version: 1, cursor: 1, pushedIds: [], answers: [{ id: "Q-01", value: "Finca Directa", status: "ANSWERED" }],
  }));
  const ids = ["opening", "footer"];
  writeSectionFlow(projectDir, {
    ...emptySectionFlow(), designing: true, awaitingTransition: true,
    sections: ids.map(id => ({ id, title: id, purpose: id, included: true })),
    picks: ids.map(id => ({ sectionId: id, title: id, optionId: id + "-1-a", look: id })),
    transitionError: "Video previews are unavailable.",
  });
  const child = startDesk(projectDir);
  try {
    const url = await readUrl(child);
    await page.goto(url + "sections");
    const phase = page.locator("#hh-sections");
    const build = page.getByRole("button", { name: "Build the site" });
    await expect(page.locator("[data-transition-error]")).toContainText("Video previews are unavailable.");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await page.locator('.hh-transition[data-transition="gentle-fade"]').getByRole("button", { name: "Pick", exact: true }).click();
    await expect(phase).toHaveAttribute("data-phase", "motion");
    await expect(build).toHaveCount(0);
    await page.locator('[data-motion-style="Slow drift"]').click();
    await page.reload();
    await expect(phase).toHaveAttribute("data-phase", "video");
    await expect(build).toHaveCount(0);
    await page.getByRole("button", { name: "Photos only, no video" }).click();
    await expect(build).toHaveCount(1);
    await page.reload();
    await expect(phase).toHaveAttribute("data-phase", "ready");
    await expect(build).toHaveCount(1);
    const saved = loadFacts(projectDir).answers.filter(row => ["Q-21", "Q-22"].includes(row.id));
    expect(saved.map(row => row.value)).toEqual(["Slow drift.", "Photos only, no video"]);
    await phase.getByRole("button", { name: "Go back" }).click();
    await expect(phase).toHaveAttribute("data-phase", "transition");
    await page.locator('.hh-transition[data-transition="slide-up"]').getByRole("button", { name: "Pick", exact: true }).click();
    await expect(phase).toHaveAttribute("data-phase", "ready");
    await expect(build).toHaveCount(1);
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

test("the active build panel keeps updating after a transient error and desk repaint", async ({ page }) => {
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-live-progress-"));
  writeFlow(projectDir, { ...emptyFlow(), phase: "sections", approved: ["connect", "project", "taste", "brand"] });
  writeSectionFlow(projectDir, {
    ...emptySectionFlow(), designing: true,
    sections: [{ id: "opening", title: "Opening", purpose: "Welcome", included: true }],
    picks: [{ sectionId: "opening", title: "Opening", optionId: "opening-1-a", look: "Wide" }],
  });
  writeFlowBuildJob(projectDir, { jobId: "started", revision: "", preview: "", error: "" });
  await writeFile(path.join(projectDir, ".hitchhiker", "chat-build-progress.json"), JSON.stringify({
    promptId: "001", title: "Preparing", line: "Preparing the opening photos",
  }));
  const child = startDesk(projectDir);
  try {
    const url = await readUrl(child);
    let polls = 0;
    await page.route("**/api/flow-imagine", async (route) => {
      polls += 1;
      if (polls === 1) await route.fulfill({ status: 503 });
      else await route.fulfill({ json: { building: true, buildLine: "Building the opening section" } });
    });
    await page.goto(url + "sections");
    const panel = page.locator('[data-build="running"]');
    await expect(panel.getByRole("button", { name: "Go back" })).toHaveCount(0);
    const progress = panel.locator("[data-build-progress]");
    await expect(progress).toHaveText("Preparing the opening photos");
    await panel.evaluate(node => node.replaceWith(node.cloneNode(true)));
    await expect(progress).toHaveText("Building the opening section", { timeout: 10_000 });
    expect(polls).toBeGreaterThan(1);
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

function childSource(): string {
  return `
    import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
    import path from "node:path";
    const chatFile = (root, rel) => {
      const abs = path.join(root, rel);
      if (existsSync(abs)) {
        let text = readFileSync(abs, "utf8");
        if (rel.endsWith("Base.astro") && !text.includes("viewport-fit=cover")) {
          text = text.replace('content="width=device-width, initial-scale=1"', 'content="width=device-width, initial-scale=1, viewport-fit=cover"');
        }
        return text;
      }
      if (rel.includes("/Section") && rel.endsWith(".astro")) return rel.includes("Opening") ? "<section><h1>Find farmland</h1><p>Browse farms and contact a seller.</p></section>\\n" : "<section><h2>Farm listings</h2><p>Contact a seller about this land.</p></section>\\n";
      if (rel.endsWith("listings.astro")) return "<main><header><strong>Finca Directa</strong></header><section data-listings-page><h1>Open farms</h1><p>Listings stay on this site.</p></section></main>\\n";
      if (rel.endsWith(".astro")) return "<main><h2>Farm page</h2><p>Browse farms and contact a seller.</p></main>\\n";
      if (rel.endsWith("motion.ts")) return "export const motion = true;\\n";
      if (rel.endsWith("motion.css")) return "html { scroll-behavior: auto; }\\n";
      if (rel.endsWith("copy.ts")) return "export const copy = \\"Farm listings.\\";\\n";
      return "Farm listings.\\n";
    };
    const buildSpawn = (request) => {
      const root = request.cwd;
      let step = null;
      try {
        const plan = JSON.parse(readFileSync(path.join(root, ".hitchhiker", "chat-build-plan.json"), "utf8"));
        step = (plan.steps ?? []).find((row) => row.id === request.promptId) ?? null;
      } catch {}
      const files = (step?.files ?? []).map((rel) => ({ path: rel, content: chatFile(root, rel) }));
      const stdout = JSON.stringify({ files });
      request.onOutput?.(stdout + "\\n");
      return { pid: 4242, done: Promise.resolve({ code: 0, stdout, stderr: "", errorCode: null }) };
    };
    const specifier = process.env.HH_E2E_SERVER;
    const projectDir = process.env.HH_E2E_PROJECT;
    const loaded = await import(specifier);
    const engine = await import(process.env.HH_E2E_ENGINE);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    let photo = 0;
    const savePhoto = () => {
      photo += 1;
      const dest = path.join(projectDir, ".hitchhiker", "assets", "cli-out");
      mkdirSync(dest, { recursive: true });
      writeFileSync(path.join(dest, photo + ".png"), png);
    };
    engine.setChatImagineProvider(projectDir, {
      async generateImage() { savePhoto(); return [{}]; },
      async editImage() { savePhoto(); return { images: [{}] }; },
    });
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
