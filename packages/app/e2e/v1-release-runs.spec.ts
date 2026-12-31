/**
 * V1 review section 7. Three release runs through the chat.
 * Offline cassette replay. No paid generation.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { removeTempDir } from "../test/remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");

const TOWEL_REST: Record<string, string> = {
  "Q-13": "Photos",
  "Q-14": "Skip taste finding",
  "Q-15": "Calm",
  "Q-16": "Clean like paper",
  "Q-17": "Suggest colors for me",
  "Q-18": "Skip",
  "Q-19": "Use this pairing",
  "Q-20": "Suggest one",
  "Q-21": "Gentle fade",
  "Q-22": "Photos only, no video",
  "Q-23": "Write them for me",
  "Q-24": "Privacy, Terms",
};

const FARM: Record<string, string> = {
  "Q-01": "Finca Directa",
  "Q-02": "A farmland listing marketplace for farmers and expats.",
  "Q-03": "A first site for this project.",
  "Q-04": "I have a logo",
  "Q-04a": "I will upload my own logo",
  "Q-05": "Local farmers and expats",
  "Q-05a": "Each group gets its own path",
  "Q-06": "Browse",
  "Q-06a": "Contact a seller.",
  "Q-07": "A visitor finds land and contacts a seller",
  "Q-08": "A calm visit.",
  "Q-09": "Home, Listings, Contact",
  "Q-10": "Listings with photos and video, accounts for farmers.",
  "Q-11": "No",
  "Q-12": "English, Spanish",
  "Q-12a": "Yes",
  "Q-13": "Photos, Videos, Listings",
  "Q-14": "Skip taste finding",
  "Q-15": "Calm, Natural",
  "Q-16": "Clean like paper",
  "Q-17": "Warm greens and sand",
  "Q-18": "Skip",
  "Q-19": "Use this pairing",
  "Q-20": "A simple farm photograph.",
  "Q-21": "Slow drift",
  "Q-22": "Make videos with Grok Imagine",
  "Q-22a": "A farmer opening a gate at dawn",
  "Q-23": "Write them for me",
  "Q-24": "Privacy, Terms",
};

test("run 1 new user walks Mostly Towels through the chat without a Grok login", async ({ page }) => {
  test.setTimeout(180_000);
  const sandbox = await mkdtemp(path.join(tmpdir(), "hh-v1-run1-"));
  let child = startHoldingDesk(sandbox, { signedOut: true });
  try {
    let url = await readUrl(child);
    await page.goto(url);
    await expect(page.getByRole("heading", { name: "Connect your Grok account" })).toBeVisible();
    await page.getByRole("button", { name: "Try the Guided Sample (Mostly Towels)" }).click();
    await page.goto(url.replace(/\/$/, "") + "/");
    await expect(page.locator("[data-chat-shell]")).toBeVisible();
    await expect(page.locator("[data-answers-list]")).toContainText("Mostly Towels");
    await page.reload();
    await expect(page.locator("[data-answers-list]")).toContainText("Mostly Towels");
    await walkInterview(page, TOWEL_REST);
    await finishChatFlow(page, { uploadLogo: false, rejectGallery: false });
    await expect(page.getByRole("link", { name: "Edit this site" }).or(page.getByRole("button", { name: "Edit this site" }))).toBeVisible();
    const sample = path.join(sandbox, "Hitchhiker Sites", "mostly-towels-guided-sample");
    await expect.poll(() => existsSync(path.join(sample, "dist", "index.html"))).toBe(true);
    await page.goto(url.replace(/\/$/, "") + "/guided-sample/preview/");
    await expect(page.getByRole("heading", { name: "Mostly Towels" })).toBeVisible();
    await page.goto(url.replace(/\/$/, "") + "/");
    await page.locator("[data-preview-select]").click();
    const frame = page.frameLocator("[data-live-preview]").last();
    await frame.locator("h1").click();
    await page.locator("[data-preview-instruction]").fill("say Fresh towels for the road");
    await page.locator("[data-preview-apply]").click();
    await expect(page.locator("[data-preview-edit-state]")).toContainText(/Ready to review|Accepted|Updated/i, { timeout: 20_000 });
    await page.reload();
    await page.goto(url.replace(/\/$/, "") + "/guided-sample/preview/");
    await expect(page.getByRole("heading", { name: "Fresh towels for the road" })).toBeVisible();
    await page.goto(url.replace(/\/$/, "") + "/");
    await page.locator("[data-preview-revert]").click();
    await page.goto(url.replace(/\/$/, "") + "/guided-sample/preview/");
    await expect(page.getByRole("heading", { name: "Mostly Towels" })).toBeVisible();
    await page.screenshot({ path: path.join(sandbox, "run1-reload.png"), fullPage: true });
  } finally {
    await stopChild(child);
    await removeTempDir(sandbox);
  }
});

test("run 2 farmers and expats reach a real build and keep the revision after an earlier change", async ({ page }) => {
  test.setTimeout(240_000);
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-v1-run2-"));
  const child = startProjectDesk(projectDir);
  try {
    const url = await readUrl(child);
    await page.goto(url);
    await expect(page.locator("[data-question-id='Q-01']")).toBeVisible();
    await walkInterview(page, FARM);
    await finishChatFlow(page, { uploadLogo: true, rejectGallery: true });
    await expect.poll(() => builtHomepage(projectDir), { timeout: 90_000 }).toBe(true);
    const inputs = JSON.parse(readFileSync(path.join(projectDir, ".hitchhiker", "approved-build-inputs.json"), "utf8")) as {
      audienceRouting: { mode: string };
      media: { source: string };
      capabilities: { needed: boolean };
      logo: { assetId: string };
    };
    expect(inputs.audienceRouting.mode).toBe("separate");
    expect(inputs.media.source).toBe("imagine");
    expect(inputs.capabilities.needed).toBe(true);
    expect(inputs.logo.assetId).not.toBe("");
    const pageHtml = readFileSync(path.join(projectDir, "dist", "index.html"), "utf8");
    assertRealHomepage(pageHtml);
    expect(pageHtml).toMatch(/data-motion="Slow drift"/);
    expect(existsSync(path.join(projectDir, "dist", "hero-film.mp4"))).toBe(true);
    expect(pageHtml).toMatch(/data-scroll-film/);
    expect(pageHtml).not.toMatch(/The section after the opening film/);
    expect(pageHtml).not.toMatch(/Choose a video file for the opening/);
    const listings = readFileSync(path.join(projectDir, "dist", "listings.html"), "utf8");
    expect(listings).toMatch(/listings\.css|site\.css|hh-listings/);
    expect(listings).toMatch(/<header[\s>]/);
    expect(listings).toMatch(/data-listings-page/);
    const homepageBefore = pageHtml;
    await page.goto(url);
    await page.locator("[data-edit='Q-21']").first().click();
    await expect(page.locator("[data-edit-field='Q-21']")).toBeVisible();
    await page.locator("[data-edit-field='Q-21']").fill("Still");
    await page.locator("[data-edit-save='Q-21']").click();
    await expect(page.locator("[data-answers-list]")).toContainText("Still");
    await page.goto(url);
    const after = JSON.parse(readFileSync(path.join(projectDir, ".hitchhiker", "approved-build-inputs.json"), "utf8")) as {
      media: { motion: string };
    };
    expect(after.media.motion).toBe("Still");
    const afterHtml = readFileSync(path.join(projectDir, "dist", "index.html"), "utf8");
    expect(afterHtml).toBe(homepageBefore);
    assertRealHomepage(afterHtml);
    await expect(page.locator("[data-site-rebuild]")).toBeVisible();
    await page.goto(url.replace(/\/$/, "") + "/site-preview/");
    await expect(page.locator("h1")).toBeVisible();
    expect(readFileSync(path.join(projectDir, "dist", "index.html"), "utf8")).toBe(homepageBefore);
    await page.screenshot({ path: path.join(projectDir, "run2-page.png"), fullPage: true });
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

test("run 3 interrupt, reconnect, photos, retry, and a failed listing upload keep one result", async ({ page }) => {
  test.setTimeout(240_000);
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-v1-run3-"));
  let child = startProjectDesk(projectDir, { signedOut: true });
  const backend = mockBackend();
  const backendPort = await listen(backend.server);
  try {
    let url = await readUrl(child);
    await page.goto(url);
    await expect(page.getByRole("heading", { name: "Connect your Grok account" })).toBeVisible();
    await page.getByRole("button", { name: "Sign in to Grok" }).click();
    await expect(page.locator("[data-question-id='Q-01']")).toBeVisible({ timeout: 15_000 });
    await walkInterview(page, { ...FARM, "Q-04": "I am starting from nothing", "Q-04a": "No, use a wordmark for now" });
    await expect(page.locator("[data-answers-list]")).toContainText("Make videos with Grok Imagine");
    await stopChild(child);
    child = startProjectDesk(projectDir);
    url = await readUrl(child);
    await page.goto(url);
    await expect(page.locator("[data-answers-list]")).toContainText("Finca Directa");
    await page.locator("[data-edit='Q-22']").first().click();
    await expect(page.locator("[data-edit-field='Q-22']")).toBeVisible();
    await page.locator("[data-edit-field='Q-22']").fill("Photos only, no video");
    await page.locator("[data-edit-save='Q-22']").click();
    await expect(page.locator("[data-answers-list]")).toContainText("Photos only, no video");
    await finishChatFlow(page, { uploadLogo: false, rejectGallery: false, skipBuild: true });
    writeFileSync(path.join(projectDir, "dist"), "blocked");
    await page.getByRole("button", { name: "Build the site" }).click();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible({ timeout: 15_000 });
    expect(existsSync(path.join(projectDir, "dist", "index.html"))).toBe(false);
    rmSync(path.join(projectDir, "dist"), { force: true });
    mkdirSync(path.join(projectDir, "dist"), { recursive: true });
    await page.getByRole("button", { name: "Retry" }).click();
    await expect.poll(() => builtHomepage(projectDir), { timeout: 90_000 }).toBe(true);
    const media = JSON.parse(readFileSync(path.join(projectDir, ".hitchhiker", "approved-build-inputs.json"), "utf8")) as {
      media: { source: string };
    };
    expect(media.media.source).toBe("photos");
    assertRealHomepage(readFileSync(path.join(projectDir, "dist", "index.html"), "utf8"));
    expect(readFileSync(path.join(projectDir, "dist", "index.html"), "utf8")).not.toMatch(/data-scroll-film/);
    await page.goto(`${url.replace(/\/$/, "")}/approve?publish=confirm`);
    await expect(page.locator("[data-backend-connect]")).toBeVisible();
    await expect(page.locator("body")).toContainText("Sign-in is not live yet");
    await page.locator("[data-backend-form] input[name=url]").fill(`http://127.0.0.1:${backendPort}`);
    await page.locator("[data-backend-form] input[name=anonKey]").fill("public-anon-key");
    await page.locator("[data-backend-form] input[name=anonKey]").fill("service_role_secret");
    await page.locator("[data-backend-form]").getByRole("button", { name: "Save settings" }).click();
    await expect(page.locator("[data-backend-error]")).toBeVisible();
    await page.locator("[data-backend-form] input[name=url]").fill(`http://127.0.0.1:${backendPort}`);
    await page.locator("[data-backend-form] input[name=anonKey]").fill("public-anon-key");
    await page.locator("[data-backend-form]").getByRole("button", { name: "Save settings" }).click();
    await expect(page.locator("[data-backend-connect]")).toContainText("Settings saved. Sign-in, database access and uploads have not been verified.");
    await expect(page.locator("body")).not.toContainText("Sign-in is not live yet");
    const listings = readFileSync(path.join(projectDir, "dist", "listings.html"), "utf8");
    expect(listings).toMatch(/hh-listings/);
    expect(listings).toMatch(/"live":true/);
    await page.goto(`${url.replace(/\/$/, "")}/site-preview/listings.html`);
    await page.locator("[data-sign-up] input[name=email]").fill("farmer@example.test");
    await page.locator("[data-sign-up] input[name=password]").fill("one-secret");
    await page.locator("[data-sign-up] button").click();
    await page.locator("[data-sign-in] input[name=email]").fill("farmer@example.test");
    await page.locator("[data-sign-in] input[name=password]").fill("one-secret");
    await page.locator("[data-sign-in] button").click();
    backend.failNextUpload = true;
    await page.locator("[data-listing] input[name=title]").fill("Hill farm");
    await page.locator("[data-listing] input[name=place]").fill("Turrialba");
    await page.locator("[data-listing] textarea[name=body]").fill("Goats and coffee.");
    await page.locator("[data-listing] input[name=media]").setInputFiles({
      name: "farm.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("jpeg-bytes"),
    });
    await page.locator("[data-listing] button").click();
    await expect(page.locator("[data-accounts-status]")).toContainText("did not upload");
    expect(backend.listings.filter((row) => row.published).length).toBe(0);
    await page.locator("[data-listing] button").click();
    await expect(page.locator("[data-accounts-status]")).toContainText("Listing saved");
    expect(backend.listings.filter((row) => row.published).length).toBe(1);
    await page.reload();
    await expect(page.locator("[data-listings]")).toContainText("Hill farm");
    expect(backend.listings.filter((row) => row.published).length).toBe(1);
  } finally {
    backend.server.close();
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

function builtHomepage(projectDir: string): boolean {
  const file = path.join(projectDir, "dist", "index.html");
  if (!existsSync(file)) return false;
  const html = readFileSync(file, "utf8");
  return html.includes("Find farmland") && html.includes("data-motion=");
}

function assertRealHomepage(html: string): void {
  expect(html).not.toMatch(/Approved preview/);
  expect(html).not.toMatch(/opening-1-[a-d]/);
  expect(html).not.toMatch(/data-revision="/);
  expect(html).not.toMatch(/The section after the opening film/);
  expect(html).toMatch(/Find farmland/);
}

async function walkInterview(page: Page, answers: Record<string, string>): Promise<void> {
  for (let step = 0; step < 40; step += 1) {
    const card = page.locator("[data-question-id]").first();
    if ((await card.count()) === 0) return;
    const id = (await card.getAttribute("data-question-id")) ?? "";
    if (id === "") return;
    if ((await page.locator("#hh-taste, #hh-gallery, #hh-logo, #hh-sections").count()) > 0 && id === "") return;
    const text = answers[id];
    if (text === undefined) {
      if ((await page.locator("#hh-taste").count()) > 0) return;
      await page.locator('[data-action="skip"]').click();
    } else {
      await answerCard(page, id, text);
    }
    await expect(page.locator("[data-guide-notes]")).not.toContainText("could not finish checking");
    await expect
      .poll(async () => {
        const next = page.locator("[data-question-id]").first();
        if ((await next.count()) === 0) return "";
        return (await next.getAttribute("data-question-id")) ?? "";
      })
      .not.toBe(id);
  }
}

async function answerCard(page: Page, id: string, text: string): Promise<void> {
  const labels = text.split(/,| and /i).map((part) => part.trim()).filter((part) => part !== "");
  let clicked = false;
  for (const label of labels) {
    const button = page.locator(`[data-tree-button="${label}"]`);
    if ((await button.count()) > 0) {
      const pressed = await button.first().getAttribute("aria-pressed");
      if (pressed !== "true") await button.first().click();
      clicked = true;
    }
  }
  if (!clicked) {
    const draft = page.locator("#hh-card-draft");
    await draft.fill(text);
    await draft.dispatchEvent("input");
  }
  if (id === "Q-22a") {
    const opening = page.locator("[data-opening-video]");
    if ((await opening.count()) > 0) {
      await opening.fill(text);
      await opening.dispatchEvent("input");
    }
  }
  await expect(page.locator('[data-action="answer"]')).toBeEnabled();
  await page.locator('[data-action="answer"]').click();
}

async function finishChatFlow(
  page: Page,
  opts: { uploadLogo: boolean; rejectGallery: boolean; skipBuild?: boolean },
): Promise<void> {
  await expect(page.locator("#hh-taste, #hh-gallery, #hh-logo, #hh-sections, [data-built-site]").first()).toBeVisible({
    timeout: 30_000,
  });
  if ((await page.locator("#hh-taste").count()) > 0) {
    if ((await page.getByRole("button", { name: "I like this one" }).count()) > 0) {
      await page.getByRole("button", { name: "I like this one" }).first().click();
    }
    if ((await page.getByRole("button", { name: "Skip taste finding" }).count()) > 0) {
      await page.getByRole("button", { name: "Skip taste finding" }).click();
    }
    await expect(page.locator("#hh-gallery, #hh-logo, #hh-sections").first()).toBeVisible({ timeout: 30_000 });
  }
  if ((await page.locator("#hh-gallery").count()) > 0) {
    if (opts.rejectGallery) {
      for (let round = 0; round < 8; round += 1) {
        const reject = page.getByRole("button", { name: "Not for me" });
        const count = await reject.count();
        if (count === 0) break;
        for (let index = 0; index < count; index += 1) {
          await page.getByRole("button", { name: "Not for me" }).first().click();
        }
      }
    }
    if ((await page.getByRole("button", { name: "Skip" }).count()) > 0) {
      await page.getByRole("button", { name: "Skip" }).click();
    } else if ((await page.getByRole("button", { name: "Continue with these" }).count()) > 0) {
      await page.getByRole("button", { name: "Continue with these" }).click();
    }
    await expect(page.locator("#hh-logo, #hh-sections").first()).toBeVisible({ timeout: 30_000 });
  }
  if ((await page.locator("#hh-logo").count()) > 0) {
    if (opts.uploadLogo) {
      await page.locator('input[type="file"][name="logo"]').setInputFiles({
        name: "farm-mark.svg",
        mimeType: "image/svg+xml",
        buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#1d4d2b"/><text x="12" y="48" fill="#fff">FARM</text></svg>'),
      });
      await expect(page.locator('input[type="file"][name="logo"]')).toHaveValue(/farm-mark\.svg$/);
      await page.getByRole("button", { name: "Upload my own logo" }).click();
      await expect(page.getByRole("button", { name: "Use this logo" })).toBeVisible({ timeout: 15_000 });
      await page.getByRole("button", { name: "Use this logo" }).click();
    } else {
      await expect(page.getByRole("button", { name: "Pick this" }).first()).toBeVisible({ timeout: 30_000 });
      await page.getByRole("button", { name: "Pick this" }).first().click();
      await expect(page.getByRole("button", { name: "Save this logo" })).toBeVisible({ timeout: 15_000 });
      await page.getByRole("button", { name: "Save this logo" }).click();
    }
    await expect(page.locator("#hh-sections")).toBeVisible({ timeout: 30_000 });
  }
  if ((await page.locator("#hh-sections").count()) > 0) {
    if ((await page.getByRole("button", { name: "Design the opening section" }).count()) > 0) {
      await page.getByRole("button", { name: "Design the opening section" }).click();
    }
    for (let step = 0; step < 16; step += 1) {
      const phase = await page.locator("#hh-sections").getAttribute("data-phase");
      if (phase === "ready") break;
      if (phase === "transition") {
        await page.getByRole("button", { name: "Use this transition everywhere" }).first().click();
        continue;
      }
      await expect(page.locator(".hh-design img").first()).toBeVisible({ timeout: 30_000 });
      await page.getByRole("button", { name: "Pick" }).first().click();
    }
    await expect(page.locator("#hh-sections")).toHaveAttribute("data-phase", "ready");
    if (opts.skipBuild === true) return;
    await page.getByRole("button", { name: "Build the site" }).click();
    await expect(
      page.getByRole("button", { name: "Edit this site" }).or(page.getByRole("link", { name: "Edit this site" })),
    ).toBeVisible({ timeout: 60_000 });
  }
}

function startProjectDesk(projectDir: string, opts: { signedOut?: boolean } = {}): ChildProcess {
  const serverFile = path.resolve(here, "../src/server/server.ts");
  const runtimeFile = path.resolve(here, "../src/server/grok-connection-runtime.ts");
  const env = {
    ...process.env,
    HH_E2E_PROJECT: projectDir,
    HH_E2E_SERVER: pathToFileURL(serverFile).href,
    HH_E2E_ENGINE: pathToFileURL(path.resolve(here, "../../engine/src/index.ts")).href,
    HH_E2E_RUNTIME: pathToFileURL(runtimeFile).href,
    HH_CASSETTE: "replay",
    HH_GROK_CONNECTION_FIXTURE: opts.signedOut === true ? "" : "connected",
  };
  return spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource(opts.signedOut === true)], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

function startHoldingDesk(sandbox: string, opts: { signedOut?: boolean } = {}): ChildProcess {
  const serverFile = path.resolve(here, "../src/server/server.ts");
  const runtimeFile = path.resolve(here, "../src/server/grok-connection-runtime.ts");
  const env = {
    ...process.env,
    HH_DESK_DIR: repo,
    HH_E2E_PROJECT: sandbox,
    HH_PROJECT_HOME: path.join(sandbox, ".hh-save-home"),
    HH_E2E_SERVER: pathToFileURL(serverFile).href,
    HH_E2E_ENGINE: pathToFileURL(path.resolve(here, "../../engine/src/index.ts")).href,
    HH_E2E_RUNTIME: pathToFileURL(runtimeFile).href,
    HH_CASSETTE: "replay",
    HH_GROK_CONNECTION_FIXTURE: opts.signedOut === true ? "" : "connected",
    XAI_API_KEY: "",
  };
  return spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", holdingSource()], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

function buildSpawnSource(): string {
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
        mkdirSync(path.join(root, ".hitchhiker", "assets", "generated"), { recursive: true });
        writeFileSync(path.join(root, ".hitchhiker", "assets", "generated", "hero-film.mp4"), "generated-film");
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
  `;
}

function childSource(signedOut: boolean): string {
  if (!signedOut) {
    return `
      ${buildSpawnSource()}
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
      const guideThink = async (req) => {
        if (req.task === "pushback-judge") {
          return { value: { vague: false, quote: "", sharperChoice: "" }, raw: "{}", durationMs: 0, cassette: "hit" };
        }
        return { value: { message: "What is the site for, and who is it for?", explanationLevel: "beginner", joke: false }, raw: "{}", durationMs: 0, cassette: "hit" };
      };
      const handle = await loaded.startServer({ projectDir, open: false, guideThink, buildSpawn });
      process.stdout.write(handle.url + "\\n");
    `;
  }
  return `
    ${buildSpawnSource()}
    const server = await import(process.env.HH_E2E_SERVER);
    const runtimeMod = await import(process.env.HH_E2E_RUNTIME);
    let mode = "signed-out";
    const runner = {
      run(command, args) {
        if (command !== "grok") return { status: null, stdout: "", stderr: "", errorCode: "ENOENT" };
        if (args[0] === "--version") return { status: 0, stdout: "grok 1.2.3\\n", stderr: "", errorCode: null };
        if (args[0] === "--help") return { status: 0, stdout: "Usage: grok [OPTIONS] [COMMAND]\\n      --auth-status\\n          Show the current authentication state and exit.\\n  login          Sign in to Grok\\n", stderr: "", errorCode: null };
        if (args[0] === "--auth-status") {
          if (mode === "signed-in") return { status: 0, stdout: "signed in\\n", stderr: "", errorCode: null };
          return { status: 1, stdout: "signed out\\n", stderr: "", errorCode: null };
        }
        if (args[0] === "-p" || args[0] === "--print") return { status: 0, stdout: "ok\\n", stderr: "", errorCode: null };
        return { status: 2, stdout: "", stderr: "unknown\\n", errorCode: null };
      },
      async startLogin() { mode = "signed-in"; },
    };
    const guideThink = async (req) => {
      if (req.task === "pushback-judge") {
        return { value: { vague: false, quote: "", sharperChoice: "" }, raw: "{}", durationMs: 0, cassette: "hit" };
      }
      return { value: { message: "What is the site for, and who is it for?", explanationLevel: "beginner", joke: false }, raw: "{}", durationMs: 0, cassette: "hit" };
    };
    const engine = await import(process.env.HH_E2E_ENGINE);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    let photo = 0;
    const savePhoto = () => {
      photo += 1;
      const dest = path.join(process.env.HH_E2E_PROJECT, ".hitchhiker", "assets", "cli-out");
      mkdirSync(dest, { recursive: true });
      writeFileSync(path.join(dest, photo + ".png"), png);
    };
    engine.setChatImagineProvider(process.env.HH_E2E_PROJECT, {
      async generateImage() { savePhoto(); return [{}]; },
      async editImage() { savePhoto(); return { images: [{}] }; },
    });
    const handle = await server.startServer({
      projectDir: process.env.HH_E2E_PROJECT,
      open: false,
      guideThink,
      buildSpawn,
      grokConnection: runtimeMod.createGrokConnectionRuntime({ runner }),
    });
    process.stdout.write(handle.url + "\\n");
  `;
}

function holdingSource(): string {
  return `
    const server = await import(process.env.HH_E2E_SERVER);
    const runtimeMod = await import(process.env.HH_E2E_RUNTIME);
    const runner = {
      run(command, args) {
        if (command !== "grok") return { status: null, stdout: "", stderr: "", errorCode: "ENOENT" };
        if (args[0] === "--version") return { status: 0, stdout: "grok 1.2.3\\n", stderr: "", errorCode: null };
        if (args[0] === "--help") return { status: 0, stdout: "Usage: grok [OPTIONS] [COMMAND]\\n      --auth-status\\n          Show the current authentication state and exit.\\n  login          Sign in to Grok\\n", stderr: "", errorCode: null };
        if (args[0] === "--auth-status") return { status: 1, stdout: "signed out\\n", stderr: "", errorCode: null };
        return { status: 2, stdout: "", stderr: "unknown\\n", errorCode: null };
      },
      async startLogin() {},
    };
    const handle = await server.startServer({
      projectDir: process.env.HH_DESK_DIR,
      open: false,
      grokConnection: runtimeMod.createGrokConnectionRuntime({ runner }),
    });
    process.stdout.write(handle.url + "\\n");
    await new Promise(() => {});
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

function listen(server: ReturnType<typeof createServer>): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(typeof address === "object" && address !== null ? address.port : 0);
    });
  });
}

function mockBackend() {
  const users = new Map<string, { id: string; password: string }>();
  const listings: Array<{ id: string; owner: string; title: string; body: string; place: string; published: boolean; submission_id: string }> = [];
  const media: Array<{ listing_id: string; path: string; kind: string }> = [];
  const state = { failNextUpload: false, listings };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void handleMock(req, res, users, listings, media, state);
  });
  return Object.assign(state, { server });
}

async function handleMock(
  req: IncomingMessage,
  res: ServerResponse,
  users: Map<string, { id: string; password: string }>,
  listings: Array<{ id: string; owner: string; title: string; body: string; place: string; published: boolean; submission_id: string }>,
  media: Array<{ listing_id: string; path: string; kind: string }>,
  state: { failNextUpload: boolean },
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const raw = Buffer.concat(chunks);
  const send = (status: number, body: unknown): void => {
    res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*" });
    res.end(JSON.stringify(body));
  };
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    });
    res.end();
    return;
  }
  if (url.pathname === "/auth/v1/signup" && req.method === "POST") {
    const body = JSON.parse(raw.toString("utf8") || "{}") as { email?: string; password?: string };
    const email = body.email ?? "";
    const id = `user-${users.size + 1}`;
    users.set(email, { id, password: body.password ?? "" });
    send(200, { user: { id }, access_token: `tok-${id}` });
    return;
  }
  if (url.pathname === "/auth/v1/token" && req.method === "POST") {
    const body = JSON.parse(raw.toString("utf8") || "{}") as { email?: string; password?: string };
    const user = users.get(body.email ?? "");
    if (user === undefined || user.password !== body.password) {
      send(400, { error: "invalid" });
      return;
    }
    send(200, { access_token: `tok-${user.id}`, user: { id: user.id } });
    return;
  }
  if (url.pathname === "/auth/v1/logout") {
    send(200, {});
    return;
  }
  const token = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const owner = token.startsWith("tok-") ? token.slice(4) : "";
  if (url.pathname === "/rest/v1/listings" && req.method === "POST") {
    const body = JSON.parse(raw.toString("utf8") || "{}") as { title?: string; place?: string; body?: string; published?: boolean; submission_id?: string };
    const row = {
      id: `listing-${listings.length + 1}`,
      owner,
      title: body.title ?? "",
      body: body.body ?? "",
      place: body.place ?? "",
      published: body.published === true,
      submission_id: body.submission_id ?? "",
    };
    listings.push(row);
    send(201, [row]);
    return;
  }
  if (url.pathname === "/rest/v1/listings" && req.method === "GET") {
    const id = url.searchParams.get("id")?.replace(/^eq\./, "") ?? "";
    const published = url.searchParams.get("published");
    const rows = listings.filter((row) => (id === "" || row.id === id) && (published !== "eq.true" || row.published));
    send(200, rows);
    return;
  }
  if (url.pathname === "/rest/v1/listings" && req.method === "DELETE") {
    const id = url.searchParams.get("id")?.replace(/^eq\./, "") ?? "";
    const index = listings.findIndex((item) => item.id === id);
    if (index >= 0) listings.splice(index, 1);
    send(200, []);
    return;
  }
  if (url.pathname === "/rest/v1/listings" && req.method === "PATCH") {
    const id = url.searchParams.get("id")?.replace(/^eq\./, "") ?? "";
    const body = JSON.parse(raw.toString("utf8") || "{}") as { published?: boolean; title?: string };
    const row = listings.find((item) => item.id === id);
    if (row === undefined) {
      send(404, {});
      return;
    }
    if (body.published !== undefined) row.published = body.published;
    if (body.title !== undefined) row.title = body.title;
    send(200, [row]);
    return;
  }
  if (url.pathname.startsWith("/storage/v1/object/sign/listing-media/") && req.method === "POST") {
    send(200, { signedURL: url.pathname.slice("/storage/v1".length) + "?token=fixture" });
    return;
  }
  if (url.pathname.startsWith("/storage/v1/object/") && req.method === "POST") {
    if (state.failNextUpload) {
      state.failNextUpload = false;
      send(500, { error: "upload failed" });
      return;
    }
    send(200, { Key: url.pathname });
    return;
  }
  if (url.pathname === "/rest/v1/listing_media" && req.method === "POST") {
    const body = JSON.parse(raw.toString("utf8") || "{}") as { listing_id?: string; path?: string; kind?: string };
    media.push({ listing_id: body.listing_id ?? "", path: body.path ?? "", kind: body.kind ?? "" });
    send(201, [body]);
    return;
  }
  if (url.pathname === "/rest/v1/listing_media" && req.method === "GET") {
    const id = url.searchParams.get("listing_id")?.replace(/^eq\./, "") ?? "";
    send(
      200,
      media.filter((row) => id === "" || row.listing_id === id),
    );
    return;
  }
  send(404, { error: url.pathname });
}
