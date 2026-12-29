/**
 * One-shot mint for Spec 030 fixture v1. Tests must not run this file.
 * It writes original stills, clips, decoded frames, and the expected manifest.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { fidelitySiteCss, fidelitySiteHtml, fidelitySiteJs } from "../../blueprint-fidelity-site.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "v1");

function sha256(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function writeSite(hero: "A" | "B"): string {
  const dir = path.join(out, `.mint-${hero}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "index.html"), fidelitySiteHtml({ hero }), "utf8");
  writeFileSync(path.join(dir, "site.css"), fidelitySiteCss(), "utf8");
  writeFileSync(path.join(dir, "site.js"), fidelitySiteJs(), "utf8");
  return dir;
}

async function shoot(hero: "A" | "B"): Promise<void> {
  const dir = writeSite(hero);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await page.goto(`file://${path.join(dir, "index.html")}`, { waitUntil: "load" });
    await page.screenshot({ path: path.join(out, `desktop-hero-${hero}.png`), animations: "disabled" });
    for (const id of hero === "A" ? ["hero", "story", "offer"] : ["hero"]) {
      await page.locator(`#${id}`).screenshot({
        path: path.join(out, `${id === "hero" ? `hero-${hero}` : id}-desktop.png`),
        animations: "disabled",
      });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`file://${path.join(dir, "index.html")}`, { waitUntil: "load" });
    await page.screenshot({ path: path.join(out, `phone-hero-${hero}.png`), animations: "disabled" });
    for (const id of hero === "A" ? ["hero", "story", "offer"] : ["hero"]) {
      await page.locator(`#${id}`).screenshot({
        path: path.join(out, `${id === "hero" ? `hero-${hero}` : id}-phone.png`),
        animations: "disabled",
      });
    }
    await page.close();
  } finally {
    await browser.close();
  }
}

function mintClip(name: string, colors: readonly string[], damaged = false): void {
  const dest = path.join(out, `${name}.mp4`);
  const inputs: string[] = [];
  for (const color of colors) {
    inputs.push("-f", "lavfi", "-i", `color=c=${color}:s=640x360:d=0.6:r=10`);
  }
  const concat = `${colors.map((_, index) => `[${index}:v]`).join("")}concat=n=${colors.length}:v=1:a=0,format=yuv420p`;
  execFileSync("ffmpeg", ["-y", ...inputs, "-filter_complex", concat, dest], { stdio: "pipe" });
  if (damaged) return;
  for (const [label, stamp] of [
    ["first", "0"],
    ["middle", "0.9"],
    ["last", "1.7"],
  ] as const) {
    execFileSync(
      "ffmpeg",
      ["-y", "-i", dest, "-ss", stamp, "-frames:v", "1", path.join(out, `${name}-${label}.png`)],
      { stdio: "pipe" },
    );
  }
}

async function main(): Promise<void> {
  mkdirSync(out, { recursive: true });
  await shoot("A");
  await shoot("B");
  mintClip("hero-story", ["0x1F6B4A", "0xF4F1EA", "0x8C3A2F"]);
  mintClip("story-offer", ["0xF4F1EA", "0x1A2744", "0xD4A017"]);
  mintClip("hero-story-damaged", ["0x1F6B4A", "0xF4F1EA", "0xFF00AA"], true);
  writeFileSync(path.join(out, "hero-story-end.png"), readFileSync(path.join(out, "hero-story-last.png")));
  writeFileSync(path.join(out, "story-offer-end.png"), readFileSync(path.join(out, "story-offer-last.png")));

  const files = [
    "hero-A-desktop.png",
    "hero-A-phone.png",
    "hero-B-desktop.png",
    "hero-B-phone.png",
    "story-desktop.png",
    "story-phone.png",
    "offer-desktop.png",
    "offer-phone.png",
    "desktop-hero-A.png",
    "phone-hero-A.png",
    "desktop-hero-B.png",
    "phone-hero-B.png",
    "hero-story.mp4",
    "story-offer.mp4",
    "hero-story-damaged.mp4",
    "hero-story-first.png",
    "hero-story-middle.png",
    "hero-story-last.png",
    "story-offer-first.png",
    "story-offer-middle.png",
    "story-offer-last.png",
    "hero-story-end.png",
    "story-offer-end.png",
  ];
  const manifest = {
    version: 1,
    minted: "offline-original",
    tolerances: { landmark: 36, frame: 42, layout: 0.55 },
    landmarks: {
      heroA: { field: "#1f6b4a", mark: "#c4a35a" },
      heroB: { field: "#1b3a4b", mark: "#c46b4a" },
      story: { field: "#f4f1ea", mark: "#8c3a2f" },
      offer: { field: "#1a2744", mark: "#d4a017" },
    },
    files: Object.fromEntries(files.map((name) => [name, sha256(path.join(out, name))])),
  };
  writeFileSync(path.join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

await main();
