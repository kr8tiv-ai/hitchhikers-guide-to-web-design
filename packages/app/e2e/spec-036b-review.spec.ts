/**
 * Spec 036b Part 12. Playwright desk test for the four-pass review panel.
 * The exported site must not contain review or preview scripts.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { packagedModule } from "@hitchhiker/engine";
import {
  addSceneCandidateBytes,
  approveScene,
  chooseHandoverFallback,
  writeReviewProtocol,
} from "@hitchhiker/engine";
import { removeTempDir } from "../test/remove-temp.ts";
import { readUrl, seedBlueprintProject, startBlueprintDesk, stopChild } from "./blueprint-e2e-fixtures.ts";

const WHEN = "2026-12-29T01:00:00.000Z";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("the desk review panel shows four passes and both recordings", async ({ page }) => {
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-036b-e2e-"));
  seedBlueprintProject(projectDir);
  for (const id of ["hero", "story", "offer"]) {
    const uploaded = addSceneCandidateBytes(projectDir, id, PNG, ".png");
    approveScene(projectDir, id, uploaded.file, WHEN);
  }
  chooseHandoverFallback(projectDir, "hero", "story", WHEN);
  chooseHandoverFallback(projectDir, "story", "offer", WHEN);
  mkdirSync(path.join(projectDir, ".hitchhiker", "qa", "review", "rev-1"), { recursive: true });
  writeFileSync(path.join(projectDir, ".hitchhiker", "qa", "review", "rev-1", "forward.webm"), Buffer.from("fwd"));
  writeFileSync(path.join(projectDir, ".hitchhiker", "qa", "review", "rev-1", "reverse.webm"), Buffer.from("rev"));
  writeReviewProtocol(projectDir, {
    revision: "rev-1",
    motionRequired: true,
    recordings: {
      forward: ".hitchhiker/qa/review/rev-1/forward.webm",
      reverse: ".hitchhiker/qa/review/rev-1/reverse.webm",
    },
    passes: {
      movement: { status: "pending", reason: "Confirm the movement reads before polish." },
      composition: { status: "pending", reason: "Compare the built scene with the approved reference." },
      comprehension: { status: "pending", reason: "Answer the five-second questions." },
      resilience: { status: "pass", reason: "Viewport, scroll, resilience, link, performance, and type gates hold." },
    },
  });
  mkdirSync(path.join(projectDir, "dist"), { recursive: true });
  writeFileSync(
    path.join(projectDir, "dist", "index.html"),
    `<!doctype html><html><body><h1>Still water</h1><p>Book a visit.</p></body></html>`,
    "utf8",
  );
  const child = startBlueprintDesk(projectDir, false);
  try {
    const url = await readUrl(child);
    await page.goto(`${url.replace(/\/$/, "")}/approve`);
    const skip = page.getByRole("button", { name: "Skip tour" });
    if (await skip.count()) await skip.click();
    await expect(page.locator("[data-review-panel]")).toBeVisible();
    await expect(page.locator('[data-review-pass="movement"]')).toBeVisible();
    await expect(page.locator('[data-review-pass="composition"]')).toBeVisible();
    await expect(page.locator('[data-review-pass="comprehension"]')).toBeVisible();
    await expect(page.locator('[data-review-pass="resilience"]')).toBeVisible();
    await expect(page.locator("[data-review-forward]")).toBeVisible();
    await expect(page.locator("[data-review-reverse]")).toBeVisible();
    await expect(page.locator("[data-preview-review-recordings]").first()).toBeAttached();
    const exported = await page.request.get(`${url.replace(/\/$/, "")}/site-preview/`);
    const body = await exported.text();
    expect(body).not.toMatch(/data-review-panel|review-protocol|preview-only/i);
    const built = readFileSync(path.join(projectDir, "dist", "index.html"), "utf8");
    expect(built).not.toMatch(/data-review-panel|review-protocol|preview-inspector|preview-edit|preview-only/i);
  } finally {
    await stopChild(child);
    await removeTempDir(projectDir);
  }
});

test("a reverse-scroll fixture page that lands on a different pose fails", async () => {
  test.setTimeout(90_000);
  const html = `<!doctype html><html><body style="margin:0">
    <div style="height:2400px;background:#123">
      <div id="pose" style="position:sticky;top:0;height:100vh;background:#123"></div>
    </div>
    <script>
      let seen = 0;
      addEventListener("scroll", () => {
        seen += 1;
        const pose = document.getElementById("pose");
        if (scrollY > 400 && seen > 2) pose.style.background = "#eee";
      });
    </script>
  </body></html>`;
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  const projectDir = await mkdtemp(path.join(tmpdir(), "hh-036b-rev-"));
  try {
    const href = pathToFileURL(packagedModule("qa", "src/motion-review.ts")).href;
    const motion = (await import(href)) as {
      reviewRouteMotion(req: {
        url: string;
        route: string;
        revision: string;
        outDir: string;
        transitions?: readonly { start: number; end: number; kind: string }[];
      }): Promise<{ reversibility?: { status: string } }>;
    };
    const result = await motion.reviewRouteMotion({
      url: `http://127.0.0.1:${port}/`,
      route: "/",
      revision: "rev",
      outDir: path.join(projectDir, "out"),
      transitions: [{ start: 0.2, end: 0.5, kind: "camera move" }],
    });
    expect(result.reversibility?.status).toBe("fail");
  } finally {
    server.close();
    await removeTempDir(projectDir);
  }
});
