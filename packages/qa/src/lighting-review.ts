/**
 * Spec 036b Part 4. Subject-background separation, key-light consistency, and lighting switches.
 * Results map to the lighting compare dimension.
 */

import { readFileSync } from "node:fs";
import {
  LIGHTING_KEY_ANGLE_TOLERANCE,
  LIGHTING_SEPARATION_FLOOR,
  LIGHTING_SEPARATION_TARGET,
  LIGHTING_STEP_TOLERANCE,
} from "./scene-review-thresholds.ts";
import { decodePng, lumaAt, meanLuma, pixelRgb, type RgbImage } from "./png-pixels.ts";

function sampleProgress(file: string): number {
  return Number(/fwd-(-?[0-9.]+)\.png$/.exec(file)?.[1] ?? "0");
}

/**
 * Nearby samples belong to one continuity stretch. A later stretch starts
 * when scroll progress jumps by more than 0.05, so the two ends of a
 * transition are not compared as one hard switch.
 */
export function closeSampleRuns(ordered: readonly string[]): string[][] {
  const runs: string[][] = [];
  let run: string[] = [];
  for (const current of ordered) {
    const previous = run[run.length - 1];
    if (previous !== undefined && Math.abs(sampleProgress(current) - sampleProgress(previous)) > 0.05) {
      if (run.length >= 2) runs.push(run);
      run = [current];
      continue;
    }
    run.push(current);
  }
  if (run.length >= 2) runs.push(run);
  return runs;
}

function sampleViewport(file: string): string {
  const match = /samples[\\/]([^\\/]+)[\\/]/.exec(file);
  return match?.[1] ?? "1440x900";
}

/** Keep desktop and phone samples apart so continuity is measured inside one viewport. */
export function samplesByViewport(samples: readonly string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const sample of samples) {
    const viewport = sampleViewport(sample);
    const list = groups.get(viewport) ?? [];
    list.push(sample);
    groups.set(viewport, list);
  }
  for (const [viewport, list] of groups) {
    groups.set(
      viewport,
      [...list].sort((left, right) => sampleProgress(left) - sampleProgress(right)),
    );
  }
  return groups;
}

export interface LightingJudgement {
  status: "pass" | "fail" | "warn";
  blocking: boolean;
  measured: number;
  expected: number;
  reason: string;
  dimension: "lighting";
}

export interface SubjectBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

function load(file: string): RgbImage {
  return decodePng(readFileSync(file));
}

function regionMean(image: RgbImage, x0: number, y0: number, x1: number, y1: number, skip?: SubjectBounds): number {
  let sum = 0;
  let count = 0;
  const left = Math.max(0, Math.floor(x0));
  const top = Math.max(0, Math.floor(y0));
  const right = Math.min(image.width - 1, Math.ceil(x1));
  const bottom = Math.min(image.height - 1, Math.ceil(y1));
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      if (
        skip !== undefined &&
        x >= skip.x &&
        x < skip.x + skip.w &&
        y >= skip.y &&
        y < skip.y + skip.h
      ) {
        continue;
      }
      sum += lumaAt(image, x, y);
      count += 1;
    }
  }
  return count === 0 ? 0 : sum / count;
}

function borderMedian(image: RgbImage): [number, number, number] {
  const samples: [number, number, number][] = [];
  for (let x = 0; x < image.width; x += 1) {
    samples.push(pixelRgb(image, x, 0));
    samples.push(pixelRgb(image, x, image.height - 1));
  }
  const channel = (index: 0 | 1 | 2): number => {
    const values = samples.map((item) => item[index]).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)] ?? 0;
  };
  return [channel(0), channel(1), channel(2)];
}

export function judgeFrameSeparation(frame: string, mainSubject: boolean): LightingJudgement {
  const image = load(frame);
  const border = borderMedian(image);
  let fg = 0;
  let fgCount = 0;
  let bg = 0;
  let bgCount = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const pixel = pixelRgb(image, x, y);
      const distance =
        Math.abs(pixel[0] - border[0]) + Math.abs(pixel[1] - border[1]) + Math.abs(pixel[2] - border[2]);
      const luma = lumaAt(image, x, y);
      if (distance > 48) {
        fg += luma;
        fgCount += 1;
      } else {
        bg += luma;
        bgCount += 1;
      }
    }
  }
  if (fgCount < image.width * image.height * 0.02 || bgCount === 0) {
    return judgeSeparation({
      frame,
      subject: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
      mainSubject,
    });
  }
  const measured = Math.abs(fg / fgCount - bg / bgCount);
  if (measured < LIGHTING_SEPARATION_FLOOR) {
    return {
      status: mainSubject ? "fail" : "warn",
      blocking: mainSubject,
      measured,
      expected: LIGHTING_SEPARATION_FLOOR,
      reason: "The subject does not separate from the background around it.",
      dimension: "lighting",
    };
  }
  if (measured < LIGHTING_SEPARATION_TARGET) {
    return {
      status: "warn",
      blocking: false,
      measured,
      expected: LIGHTING_SEPARATION_TARGET,
      reason: "Subject and background contrast is below the target.",
      dimension: "lighting",
    };
  }
  return {
    status: "pass",
    blocking: false,
    measured,
    expected: LIGHTING_SEPARATION_TARGET,
    reason: "",
    dimension: "lighting",
  };
}

export function judgeSeparation(req: {
  frame: string;
  subject: SubjectBounds;
  mainSubject: boolean;
}): LightingJudgement {
  const image = load(req.frame);
  const box = {
    x: req.subject.x * image.width,
    y: req.subject.y * image.height,
    w: req.subject.w * image.width,
    h: req.subject.h * image.height,
  };
  const subject = regionMean(image, box.x, box.y, box.x + box.w, box.y + box.h);
  const padX = Math.max(4, box.w * 0.2);
  const padY = Math.max(4, box.h * 0.2);
  const ring = regionMean(image, box.x - padX, box.y - padY, box.x + box.w + padX, box.y + box.h + padY, box);
  const measured = Math.abs(subject - ring);
  if (measured < LIGHTING_SEPARATION_FLOOR) {
    return {
      status: req.mainSubject ? "fail" : "warn",
      blocking: req.mainSubject,
      measured,
      expected: LIGHTING_SEPARATION_FLOOR,
      reason: "The subject does not separate from the background around it.",
      dimension: "lighting",
    };
  }
  if (measured < LIGHTING_SEPARATION_TARGET) {
    return {
      status: "warn",
      blocking: false,
      measured,
      expected: LIGHTING_SEPARATION_TARGET,
      reason: "Subject and background contrast is below the target.",
      dimension: "lighting",
    };
  }
  return {
    status: "pass",
    blocking: false,
    measured,
    expected: LIGHTING_SEPARATION_TARGET,
    reason: "",
    dimension: "lighting",
  };
}

export function judgeLightingSwitch(req: { frames: readonly string[]; deliberateCut: boolean }): LightingJudgement {
  let worst = 0;
  for (let index = 1; index < req.frames.length; index += 1) {
    const previous = req.frames[index - 1];
    const current = req.frames[index];
    if (previous === undefined || current === undefined) continue;
    const delta = Math.abs(meanLuma(load(previous)) - meanLuma(load(current)));
    if (delta > worst) worst = delta;
  }
  if (worst > LIGHTING_STEP_TOLERANCE) {
    const warn = req.deliberateCut;
    return {
      status: warn ? "warn" : "fail",
      blocking: !warn,
      measured: worst,
      expected: LIGHTING_STEP_TOLERANCE,
      reason: warn
        ? "A deliberate cut changes lighting across the seam."
        : "Lighting switches hard inside one transition.",
      dimension: "lighting",
    };
  }
  return {
    status: "pass",
    blocking: false,
    measured: worst,
    expected: LIGHTING_STEP_TOLERANCE,
    reason: "",
    dimension: "lighting",
  };
}

export function estimateKeyLight(frame: string): { azimuth: number; elevation: number } {
  const image = load(frame);
  let left = 0;
  let right = 0;
  let top = 0;
  let bottom = 0;
  let leftCount = 0;
  let rightCount = 0;
  let topCount = 0;
  let bottomCount = 0;
  const midX = image.width / 2;
  const midY = image.height / 2;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const luma = lumaAt(image, x, y);
      if (x < midX) {
        left += luma;
        leftCount += 1;
      } else {
        right += luma;
        rightCount += 1;
      }
      if (y < midY) {
        top += luma;
        topCount += 1;
      } else {
        bottom += luma;
        bottomCount += 1;
      }
    }
  }
  const dx = (rightCount === 0 ? 0 : right / rightCount) - (leftCount === 0 ? 0 : left / leftCount);
  const dy = (bottomCount === 0 ? 0 : bottom / bottomCount) - (topCount === 0 ? 0 : top / topCount);
  const azimuth = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
  const elevation = Math.max(0, Math.min(90, 45 + dy * 45));
  return { azimuth, elevation };
}

function angleDelta(left: number, right: number): number {
  const raw = Math.abs(left - right) % 360;
  return raw > 180 ? 360 - raw : raw;
}

export function judgeKeyLight(req: {
  previous: { azimuth: number; elevation: number };
  current: { azimuth: number; elevation: number };
  declared: { azimuth: number; elevation: number };
  motivatedChange: boolean;
}): LightingJudgement {
  const neighbor = Math.max(
    angleDelta(req.previous.azimuth, req.current.azimuth),
    angleDelta(req.previous.elevation, req.current.elevation),
  );
  const declared = Math.max(
    angleDelta(req.declared.azimuth, req.current.azimuth),
    angleDelta(req.declared.elevation, req.current.elevation),
  );
  const measured = Math.max(neighbor, declared);
  if (!req.motivatedChange && measured > LIGHTING_KEY_ANGLE_TOLERANCE) {
    return {
      status: "warn",
      blocking: false,
      measured,
      expected: LIGHTING_KEY_ANGLE_TOLERANCE,
      reason: "Neighbouring scenes disagree on key-light direction.",
      dimension: "lighting",
    };
  }
  return {
    status: "pass",
    blocking: false,
    measured,
    expected: LIGHTING_KEY_ANGLE_TOLERANCE,
    reason: "",
    dimension: "lighting",
  };
}
