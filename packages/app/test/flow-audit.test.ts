/**
 * Live-path checks for the gallery, logo, and section flow.
 * Imagine stays stubbed. The paid API stays off.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  applyFlowChoice,
  approvedRendererBlock,
  deterministicBrief,
  loadFacts,
  readSectionFlow,
  readSiteBrief,
  recordTailoredReaction,
  emptyTailored,
  seedSectionsFromAnswers,
  writeTailored,
} from "@hitchhiker/engine";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import {
  awaitFlowImagine,
  clearFlowImagineCalls,
  flowImagineCalls,
  scheduleFlowImagine,
  setFlowImagineProvider,
} from "../src/flow/flow-imagine.ts";
import { removeTempDir } from "./remove-temp.ts";

process.env.HH_CASSETTE = "replay";

const BAKERY = [
  ["Q-01", "Sunrise Bakery"],
  ["Q-02", "Sourdough bread for offices"],
  ["Q-04", "I do not have a logo"],
  ["Q-06", "Order a loaf"],
  ["Q-07", "A visitor reads the menu and orders"],
  ["Q-09", "Home, Menu, Order, About, Contact"],
  ["Q-10", "A menu and online orders"],
  ["Q-15", "Warm and plain"],
  ["Q-17", "Cream and brown"],
  ["Q-21", "Slow drift"],
  ["Q-22", "Make videos with Grok Imagine"],
].map(([id, value]) => ({ id, status: "ANSWERED", value }));

test("section and preview routes serve the real file type", async () => {
  const dir = projectWithBrief();
  let handle: ServerHandle | undefined;
  try {
    mkdirSync(path.join(dir, ".hitchhiker", "section-design"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "section-design", "opening-1-a.png"), Buffer.from("png-bytes"));
    handle = await startServer({ projectDir: dir, open: false });
    const image = await get(handle.port, "/section-design/opening-1-a.png");
    assert.equal(image.status, 200);
    assert.equal(image.type, "image/png");
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("logo upload and refine use the owner's file and words", async () => {
  const dir = projectWithBrief();
  let handle: ServerHandle | undefined;
  const prompts: string[] = [];
  try {
    approveThroughTaste(dir);
    setFlowImagineProvider(dir, {
      async generateImage(req) {
        prompts.push(req.prompt);
        return [{ b64: Buffer.from(`png:${req.prompt}`).toString("base64") }];
      },
    });
    handle = await startServer({ projectDir: dir, open: false });
    await get(handle.port, "/logo-ideas");
    await awaitFlowImagine(dir);
    const page = await get(handle.port, "/logo-ideas");
    assert.match(page.body, /enctype="multipart\/form-data"/);
    assert.match(page.body, /name="logo"/);
    assert.match(page.body, /name="note"/);
    assert.match(page.body, /\/logo-idea\/logo-1-1\.png/);
    const token = tokenFrom(page.body);
    const logoId = /name="action" value="pick"[\s\S]*?name="value" value="([^"]+)"/.exec(page.body)?.[1];
    assert.ok(logoId, page.body.slice(0, 500));
    await post(handle.port, "/flow/logo", token, "pick", logoId);
    clearFlowImagineCalls();
    prompts.length = 0;
    await post(handle.port, "/flow/logo", token, "refine", "", "use a wheat sheaf icon");
    await get(handle.port, "/logo-ideas");
    await awaitFlowImagine(dir);
    assert.equal(prompts.some((prompt) => prompt.includes("use a wheat sheaf icon")), true);
    const uploaded = await postMultipart(handle.port, token, Buffer.from("fake-png"), "mark.png");
    assert.equal(uploaded.status, 303);
    const added = await get(handle.port, "/logo-ideas");
    assert.match(added.body, /Added/);
    assert.equal(added.body.includes("Choose a logo file"), false);
  } finally {
    setFlowImagineProvider(dir, null);
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("a failed logo or section draw offers Retry and draws again", async () => {
  const dir = projectWithBrief();
  let handle: ServerHandle | undefined;
  let failDraw = true;
  try {
    approveThroughTaste(dir);
    setFlowImagineProvider(dir, {
      async generateImage(req) {
        if (failDraw) throw new Error("Grok Imagine could not draw this step.");
        return [{ b64: Buffer.from(`png:${req.prompt}`).toString("base64") }];
      },
    });
    handle = await startServer({ projectDir: dir, open: false });
    await get(handle.port, "/logo-ideas");
    await awaitFlowImagine(dir);
    const failedLogo = await get(handle.port, "/logo-ideas");
    assert.match(failedLogo.body, /Grok Imagine could not draw this step/);
    assert.match(failedLogo.body, /This logo did not draw/);
    assert.match(failedLogo.body, />Retry</);
    assert.equal(failedLogo.body.includes("Drawing this logo with Grok Imagine."), false);
    const token = tokenFrom(failedLogo.body);
    failDraw = false;
    const retriedLogo = await post(handle.port, "/flow/logo", token, "retry");
    assert.equal(retriedLogo.status, 303);
    await get(handle.port, "/logo-ideas");
    await awaitFlowImagine(dir);
    const readyLogo = await get(handle.port, "/logo-ideas");
    assert.match(readyLogo.body, /\/logo-idea\/logo-1-1\.png/);
    assert.equal(readyLogo.body.includes("This logo did not draw."), false);

    approveThroughBrand(dir);
    failDraw = true;
    await get(handle.port, "/sections");
    const choice = await get(handle.port, "/sections");
    const sectionToken = tokenFrom(choice.body);
    await post(handle.port, "/flow/sections", sectionToken, "design");
    await get(handle.port, "/sections");
    await awaitFlowImagine(dir);
    const failedSection = await get(handle.port, "/sections");
    assert.match(failedSection.body, /This design did not draw/);
    assert.match(failedSection.body, />Retry</);
    assert.equal(failedSection.body.includes("Drawing this design with Grok Imagine."), false);
    failDraw = false;
    const retriedSection = await post(handle.port, "/flow/sections", sectionToken, "retry");
    assert.equal(retriedSection.status, 303);
    await get(handle.port, "/sections");
    await awaitFlowImagine(dir);
    const readySection = await get(handle.port, "/sections");
    assert.match(readySection.body, /\/section-design\//);
    assert.equal(readySection.body.includes("This design did not draw."), false);
  } finally {
    setFlowImagineProvider(dir, null);
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("rejected gallery sites stay out of References and loved sites accumulate", () => {
  const dir = projectWithBrief();
  try {
    writeFileSync(path.join(dir, ".hitchhiker", "SITE-BRIEF.md"), "# Site Brief\n\n## References\n\nA quiet farm photograph.\n\n## Pages\n\nHome\n");
    let state = emptyTailored();
    state = recordTailoredReaction(state, "https://a.example/", "love");
    writeTailored(dir, state);
    applyFlowChoice(dir, "gallery-love", "https://a.example/");
    state = recordTailoredReaction(state, "https://b.example/", "love");
    writeTailored(dir, state);
    applyFlowChoice(dir, "gallery-love", "https://b.example/");
    state = recordTailoredReaction(state, "https://c.example/", "not-for-me");
    writeTailored(dir, state);
    applyFlowChoice(dir, "gallery-not-for-me", "https://c.example/");
    const brief = readSiteBrief(dir) ?? "";
    assert.match(brief, /https:\/\/a\.example\//);
    assert.match(brief, /https:\/\/b\.example\//);
    assert.equal(brief.includes("https://c.example/"), false);
  } finally {
    removeTempDir(dir);
  }
});

test("a bakery gets bakery sections and a locked sections page links back", async () => {
  const seeded = seedSectionsFromAnswers(BAKERY, "Sunrise Bakery");
  const text = seeded.map((section) => `${section.title} ${section.purpose}`).join(" ");
  assert.equal(/land|seller/i.test(text), false);
  assert.equal(seeded.some((section) => section.title === "Menu"), true);
  assert.equal(seeded.some((section) => section.title === "About"), true);
  assert.equal(seeded.some((section) => section.id === "listings"), false);
  assert.equal(seeded.some((section) => section.id === "accounts"), false);
  const dir = projectWithBrief();
  let handle: ServerHandle | undefined;
  try {
    handle = await startServer({ projectDir: dir, open: false });
    const locked = await get(handle.port, "/sections");
    assert.match(locked.body, /href="\/taste"/);
    const token = tokenFrom(locked.body);
    const posted = await post(handle.port, "/flow/sections", token, "design");
    assert.equal(posted.status, 303);
    assert.equal(posted.location, "/taste");
    assert.equal(existsSync(path.join(dir, ".hitchhiker", "section-design.json")), false);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("chosen sections land in the Site Brief pages", async () => {
  const dir = projectWithBrief();
  let handle: ServerHandle | undefined;
  try {
    approveThroughBrand(dir);
    handle = await startServer({ projectDir: dir, open: false });
    const page = await get(handle.port, "/sections");
    const token = tokenFrom(page.body);
    await post(handle.port, "/flow/sections", token, "toggle", "about");
    await post(handle.port, "/flow/sections", token, "add", "", "", "Menu");
    const brief = readFileSync(path.join(dir, ".hitchhiker", "SITE-BRIEF.md"), "utf8");
    const pages = /## Pages\n+([\s\S]*?)(?:\n## |$)/.exec(brief)?.[1] ?? "";
    assert.match(pages, /Menu/);
    assert.equal(pages.includes("About"), false);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("a font pairing is saved and taste cards do not call a still a video", async () => {
  const dir = projectWithBrief();
  let handle: ServerHandle | undefined;
  try {
    approveThroughTaste(dir);
    handle = await startServer({ projectDir: dir, open: false });
    const openTaste = projectWithBrief();
    const tasteServer = await startServer({ projectDir: openTaste, open: false });
    try {
      const taste = await get(tasteServer.port, "/taste");
      assert.match(taste.body, /Still image/);
      assert.equal(taste.body.includes("Short video"), false);
      assert.match(taste.body, /<img /);
      assert.equal(taste.body.includes("<video"), false);
    } finally {
      await tasteServer.close();
      removeTempDir(openTaste);
    }
    const logo = await get(handle.port, "/logo-ideas");
    const token = tokenFrom(logo.body);
    const pair = /name="action" value="font"[\s\S]*?name="value" value="([^"]+)"/.exec(logo.body)?.[1];
    assert.ok(pair);
    await post(handle.port, "/flow/logo", token, "font", pair);
    const saved = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "brand", "font-pairing.json"), "utf8")) as { sample: string };
    assert.equal(saved.sample.length > 0, true);
    const kit = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "brand", "brand-kit.json"), "utf8")) as { typeNames: string[] };
    assert.equal(kit.typeNames.length, 2);
    assert.match(approvedRendererBlock(dir), new RegExp(saved.sample.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});

test("transition video uses both neighbouring designs and the chosen transition", async () => {
  const dir = projectWithBrief();
  const videos: Array<{ image?: string; lastFrame?: string; referenceImages?: readonly string[]; seconds?: number; prompt: string }> = [];
  try {
    approveThroughBrand(dir);
    setFlowImagineProvider(dir, {
      async generateImage(req) {
        return [{ b64: Buffer.from(`png:${req.prompt}`).toString("base64") }];
      },
      async startVideo(req) {
        videos.push({ prompt: req.prompt, image: req.image, lastFrame: req.lastFrame, referenceImages: req.referenceImages, seconds: req.seconds });
        return { id: "clip" };
      },
      async pollVideo() {
        return { status: "done", bytes: Buffer.from("clip-bytes") };
      },
    });
    const { startSectionChoice, beginSectionDesign, pickSectionOption, chooseTransition } = await import("@hitchhiker/engine");
    startSectionChoice(dir, BAKERY, "Sunrise Bakery");
    const opening = beginSectionDesign(dir, "Sunrise Bakery", "Warm and plain", {
      brandName: "Sunrise Bakery",
      business: "Sourdough bread for offices",
      taste: "Warm and plain",
      logo: "",
      photos: "",
      earlier: "",
      changeNote: "",
    });
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    pickSectionOption(dir, opening.options[0]?.id ?? "");
    let guard = 0;
    while (!readSectionFlow(dir).awaitingTransition && guard < 20) {
      beginSectionDesign(dir, "Sunrise Bakery", "Warm and plain", {
        brandName: "Sunrise Bakery",
        business: "Sourdough bread for offices",
        taste: "Warm and plain",
        logo: "",
        photos: "",
        earlier: "Opening",
        changeNote: "",
      });
      scheduleFlowImagine(dir);
      await awaitFlowImagine(dir);
      pickSectionOption(dir, readSectionFlow(dir).options[0]?.id ?? "");
      guard += 1;
    }
    chooseTransition(dir, "slide-up", true);
    clearFlowImagineCalls();
    videos.length = 0;
    scheduleFlowImagine(dir);
    await awaitFlowImagine(dir);
    assert.equal(readSectionFlow(dir).seams.every((seam) => seam.transition === "slide-up"), true);
    assert.equal(videos.some((video) => (video.referenceImages?.length ?? 0) === 2 && video.seconds === 6 && video.prompt.includes("slide-up")), true);
    assert.equal(flowImagineCalls().some((call) => call.kind === "transition"), true);
  } finally {
    setFlowImagineProvider(dir, null);
    removeTempDir(dir);
  }
});

function projectWithBrief(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-audit-"));
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(
    path.join(dir, ".hitchhiker", "interview.json"),
    `${JSON.stringify({ version: 1, answers: BAKERY, cursor: BAKERY.length, pushedIds: [] }, null, 2)}\n`,
  );
  writeFileSync(
    path.join(dir, ".hitchhiker", "brief-pending.json"),
    `${JSON.stringify({ status: "pending", draft: deterministicBrief(loadFacts(dir), "en"), buildStarted: false, planApproved: false, error: "", fallback: true }, null, 2)}\n`,
  );
  writeFileSync(path.join(dir, ".hitchhiker", "SITE-BRIEF.md"), "# Site Brief\n\n## Pages\n\nHome\n\n## References\n\nNone yet.\n");
  return dir;
}

function approveThroughTaste(dir: string): void {
  writeFileSync(
    path.join(dir, ".hitchhiker", "design-flow.json"),
    `${JSON.stringify({ phase: "brand", chatStep: "brand", approved: ["connect", "project", "taste"], stale: [], assumed: [] }, null, 2)}\n`,
  );
  writeFileSync(path.join(dir, ".hitchhiker", "taste.json"), `${JSON.stringify({ rounds: [], index: 4, traits: ["warm"], done: true, assumed: false, skipped: true }, null, 2)}\n`);
  writeFileSync(
    path.join(dir, ".hitchhiker", "tailored-gallery.json"),
    `${JSON.stringify({ round: 1, shown: [], reactions: [], skipped: true, continued: false, picks: [] }, null, 2)}\n`,
  );
}

function approveThroughBrand(dir: string): void {
  approveThroughTaste(dir);
  writeFileSync(
    path.join(dir, ".hitchhiker", "design-flow.json"),
    `${JSON.stringify({ phase: "sections", chatStep: "sections", approved: ["connect", "project", "taste", "brand"], stale: [], assumed: [] }, null, 2)}\n`,
  );
}

function tokenFrom(html: string): string {
  const matched = /<meta name="hh-csrf" content="([0-9a-f]{64})"/.exec(html) ?? /name="csrf" value="([0-9a-f]{64})"/.exec(html);
  assert.ok(matched?.[1]);
  return matched[1];
}

function get(port: number, pathname: string): Promise<{ status: number; body: string; type: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method: "GET" }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8"), type: String(res.headers["content-type"] ?? "") }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

function post(port: number, pathname: string, csrf: string, action: string, value = "", note = "", title = ""): Promise<{ status: number; location: string }> {
  const body = new URLSearchParams({ csrf, action, value, note, title }).toString();
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: pathname,
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode ?? 0, location: String(res.headers.location ?? "") }));
      },
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function postMultipart(port: number, csrf: string, bytes: Buffer, filename: string): Promise<{ status: number }> {
  const boundary = "hhboundary";
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="csrf"\r\n\r\n${csrf}\r\n--${boundary}\r\nContent-Disposition: form-data; name="action"\r\n\r\nupload\r\n--${boundary}\r\nContent-Disposition: form-data; name="logo"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`;
  const tail = `\r\n--${boundary}--\r\n`;
  const body = Buffer.concat([Buffer.from(head), bytes, Buffer.from(tail)]);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/flow/logo",
        method: "POST",
        headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "content-length": body.length },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
      },
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}
