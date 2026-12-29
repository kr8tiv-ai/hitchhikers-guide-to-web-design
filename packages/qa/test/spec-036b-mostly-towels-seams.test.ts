/**
 * Spec 036b. Dogfood the Mostly Towels seam clip on every sample video seam.
 * ffmpeg on PATH samples the clip. Missing ffmpeg is a reasoned skip.
 */
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { checkCleanPlate } from "../src/clean-plate.ts";
import { ffmpegOnPath } from "../src/comp-compare.ts";
import { plateFrames, plateOwnerSection } from "../src/scene-review.ts";
import { removeTempDir } from "./remove-temp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const SEAM_CLIP = path.resolve(here, "../../../samples/mostly-towels/seam.mp4");
const SAMPLE_SEAMS = ["hero-shop", "shop-visit"] as const;

test("Mostly Towels seam clips are checked on every sample seam", async () => {
  assert.equal(existsSync(SEAM_CLIP), true);
  const dir = mkdtempSync(path.join(tmpdir(), "hh-036b-towels-"));
  try {
    for (const seam of SAMPLE_SEAMS) {
      const destDir = path.join(dir, "reference", "transitions", seam);
      mkdirSync(destDir, { recursive: true });
      const clip = path.join(destDir, "approved.mp4");
      copyFileSync(SEAM_CLIP, clip);
      assert.equal(plateOwnerSection(clip, "hero"), seam.split("-")[0]);
      const sampled = await plateFrames(clip, path.join(dir, "evidence", seam), ffmpegOnPath);
      if (!(await ffmpegOnPath())) {
        assert.equal(sampled.frames.length, 0);
        assert.match(sampled.skipped, /ffmpeg is missing/);
        continue;
      }
      assert.equal(sampled.skipped, "");
      assert.equal(sampled.frames.length, 4);
      assert.equal(existsSync(sampled.frames[sampled.frames.length - 1] ?? ""), true);
      for (const frame of sampled.frames) {
        const result = await checkCleanPlate({
          plate: frame,
          evidenceDir: path.join(dir, "evidence", seam),
        });
        assert.equal(result.status, "pass", `${seam} ${path.basename(frame)}: ${result.reason}`);
      }
    }
  } finally {
    removeTempDir(dir);
  }
});
