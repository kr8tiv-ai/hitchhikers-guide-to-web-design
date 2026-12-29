/**
 * Spec 036b. Dogfood the built Mostly Towels sample on both video seams.
 * ffmpeg on PATH runs the plate and scroll checks. Missing ffmpeg is a reasoned skip.
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import {
  approveScene,
  approveTransition,
  packagedModule,
  readBlueprints,
} from "@hitchhiker/engine";
import {
  drawGuidedSampleScenes,
  drawGuidedSampleTransitions,
  seedGuidedSampleWorkspace,
  writeGuidedSampleSite,
} from "../src/guided-sample.ts";
import { removeTempDir } from "../test/remove-temp.ts";

const SEAMS = ["hero-shop", "shop-visit"] as const;
const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".png": "image/png",
  ".mp4": "video/mp4",
};

test("Mostly Towels scene review covers both sample seams", async () => {
  test.setTimeout(120_000);
  const sandbox = await mkdtemp(path.join(tmpdir(), "hh-036b-towels-e2e-"));
  const previous = process.env.HH_E2E_PROJECT;
  process.env.HH_E2E_PROJECT = sandbox;
  let server: ReturnType<typeof createServer> | undefined;
  try {
    const dir = seedGuidedSampleWorkspace();
    drawGuidedSampleScenes(dir, "hero");
    let doc = readBlueprints(dir);
    approveScene(dir, "hero", doc.sections[0]?.candidates[0]?.file ?? "");
    drawGuidedSampleScenes(dir, "shop");
    doc = readBlueprints(dir);
    approveScene(dir, "shop", doc.sections.find((section) => section.id === "shop")?.candidates[0]?.file ?? "");
    drawGuidedSampleScenes(dir, "visit");
    doc = readBlueprints(dir);
    approveScene(dir, "visit", doc.sections.find((section) => section.id === "visit")?.candidates[0]?.file ?? "");
    drawGuidedSampleTransitions(dir, "hero", "shop");
    drawGuidedSampleTransitions(dir, "shop", "visit");
    doc = readBlueprints(dir);
    for (const seam of doc.seams) {
      approveTransition(dir, seam.from, seam.to, seam.candidates[0]?.file ?? "");
    }
    writeGuidedSampleSite(dir);
    for (const seam of SEAMS) {
      expect(existsSync(path.join(dir, "reference", "transitions", seam, "approved.mp4"))).toBe(true);
    }

    const dist = path.join(dir, "dist");
    server = createServer((req, res) => {
      const rel = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
      const file = path.join(dist, rel === "/" ? "index.html" : rel.replace(/^\/+/, ""));
      if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) {
        res.writeHead(404);
        res.end("missing");
        return;
      }
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
      res.end(readFileSync(file));
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;

    const qa = (await import(pathToFileURL(packagedModule("qa", "src/scene-review.ts")).href)) as {
      runSceneReview(req: {
        projectDir: string;
        url: string;
        route: string;
        revision: string;
        outputDigest: string;
      }): Promise<{ checks: { ruleId: string; status: string; sectionId: string; reason: string; blocking: boolean }[] }>;
      plateOwnerSection(file: string, fallback: string): string;
    };
    const compare = (await import(pathToFileURL(packagedModule("qa", "src/comp-compare.ts")).href)) as {
      ffmpegOnPath(): Promise<boolean>;
    };
    expect(qa.plateOwnerSection(path.join(dir, "reference", "transitions", "hero-shop", "approved.mp4"), "visit")).toBe("hero");
    expect(qa.plateOwnerSection(path.join(dir, "reference", "transitions", "shop-visit", "approved.mp4"), "visit")).toBe("shop");

    const report = await qa.runSceneReview({
      projectDir: dir,
      url: `http://127.0.0.1:${port}/`,
      route: "/",
      revision: "towels",
      outputDigest: "towels",
    });
    const ffmpeg = await compare.ffmpegOnPath();
    if (!ffmpeg) {
      const skipped = report.checks.filter((item) => item.status === "skipped");
      expect(skipped.length).toBeGreaterThan(0);
      for (const item of skipped) expect(item.reason).toMatch(/ffmpeg is missing/);
      return;
    }
    const blocked = report.checks.filter((item) => item.blocking || item.status === "fail" || item.status === "skipped");
    expect(blocked, blocked.map((item) => `${item.ruleId} ${item.sectionId} ${item.status} ${item.reason}`).join("\n")).toEqual([]);
    expect(report.checks.some((item) => item.ruleId === "plate.baked-text" && item.sectionId === "hero" && item.status === "pass")).toBe(true);
    expect(report.checks.some((item) => item.ruleId === "plate.baked-text" && item.sectionId === "shop" && item.status === "pass")).toBe(true);
    expect(report.checks.some((item) => item.ruleId === "motion.recording" && item.status === "pass")).toBe(true);
    expect(report.checks.some((item) => item.ruleId === "motion.reversibility" && item.status === "pass")).toBe(true);
  } finally {
    server?.close();
    if (previous === undefined) delete process.env.HH_E2E_PROJECT;
    else process.env.HH_E2E_PROJECT = previous;
    await removeTempDir(sandbox);
  }
});
