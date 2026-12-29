/**
 * Spec 036b Part 2. Clean-plate check for background images, ambient video, and transition clips.
 * Local glyph and edge heuristics. No network OCR and no paid API.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  CLEAN_PLATE_CARD_FILL_MIN,
  CLEAN_PLATE_SUBJECT_NCC_HARD,
  CLEAN_PLATE_TEXT_SCORE_HARD,
  CLEAN_PLATE_TEXT_SCORE_WARN,
} from "./scene-review-thresholds.ts";
import { decodePng, drawBoxes, encodePng, lumaAt, pixelRgb, type RgbImage } from "./png-pixels.ts";

export interface PlateBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlateFinding {
  kind: "text" | "card" | "subject";
  score: number;
  box: PlateBox;
  frame: string;
}

export interface CleanPlateResult {
  status: "pass" | "fail" | "warn" | "skipped";
  blocking: boolean;
  reason: string;
  detector: "glyph-edge";
  findings: PlateFinding[];
  evidence: string;
  textScore: number;
  subjectNcc: number;
}

export interface CleanPlateRequest {
  plate: string;
  subjectCrop?: string;
  evidenceDir: string;
}

interface Component {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  area: number;
}

function loadPng(file: string): RgbImage {
  return decodePng(readFileSync(file));
}

function connected(mask: Uint8Array, width: number, height: number): Component[] {
  const seen = new Uint8Array(mask.length);
  const found: Component[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] !== 1 || seen[start] === 1) continue;
    stack.push(start);
    seen[start] = 1;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    let area = 0;
    while (stack.length > 0) {
      const index = stack.pop() ?? 0;
      const x = index % width;
      const y = Math.floor(index / width);
      area += 1;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      const neighbors = [index - 1, index + 1, index - width, index + width];
      for (const next of neighbors) {
        if (next < 0 || next >= mask.length || seen[next] === 1 || mask[next] !== 1) continue;
        const nx = next % width;
        if (Math.abs(nx - x) + Math.abs(Math.floor(next / width) - y) !== 1) continue;
        seen[next] = 1;
        stack.push(next);
      }
    }
    found.push({ minX, minY, maxX, maxY, area });
  }
  return found;
}

function textScore(image: RgbImage): { score: number; boxes: PlateBox[] } {
  const mask = new Uint8Array(image.width * image.height);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      mask[y * image.width + x] = lumaAt(image, x, y) < 0.28 ? 1 : 0;
    }
  }
  const letters = connected(mask, image.width, image.height).filter((item) => {
    const w = item.maxX - item.minX + 1;
    const h = item.maxY - item.minY + 1;
    return h >= 8 && h <= 48 && w >= 3 && w <= 48 && item.area >= 12;
  });
  const boxes = letters.map((item) => ({
    x: item.minX,
    y: item.minY,
    w: item.maxX - item.minX + 1,
    h: item.maxY - item.minY + 1,
  }));
  if (letters.length === 0) return { score: 0, boxes };
  const groups = new Map<number, Component[]>();
  for (const letter of letters) {
    const key = Math.round(letter.maxY / 6);
    const group = groups.get(key) ?? [];
    group.push(letter);
    groups.set(key, group);
  }
  let best = 0;
  for (const group of groups.values()) {
    if (group.length > best) best = group.length;
  }
  const heights = letters.map((item) => item.maxY - item.minY + 1);
  const meanH = heights.reduce((sum, value) => sum + value, 0) / heights.length;
  const variance =
    heights.reduce((sum, value) => sum + (value - meanH) * (value - meanH), 0) / heights.length;
  if (best >= 4 && letters.length >= 4 && variance < 36) return { score: 1, boxes };
  if (letters.length >= 1) return { score: 0.45, boxes };
  return { score: 0, boxes };
}

function colorDistance(image: RgbImage, x: number, y: number, rgb: [number, number, number]): number {
  const pixel = pixelRgb(image, x, y);
  return Math.abs(pixel[0] - rgb[0]) + Math.abs(pixel[1] - rgb[1]) + Math.abs(pixel[2] - rgb[2]);
}

function borderMedian(image: RgbImage): [number, number, number] {
  const samples: [number, number, number][] = [];
  for (let x = 0; x < image.width; x += 1) {
    samples.push(pixelRgb(image, x, 0));
    samples.push(pixelRgb(image, x, image.height - 1));
  }
  for (let y = 0; y < image.height; y += 1) {
    samples.push(pixelRgb(image, 0, y));
    samples.push(pixelRgb(image, image.width - 1, y));
  }
  const channel = (index: 0 | 1 | 2): number => {
    const values = samples.map((item) => item[index]).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)] ?? 0;
  };
  return [channel(0), channel(1), channel(2)];
}

function cardFinding(image: RgbImage): PlateFinding | null {
  const border = borderMedian(image);
  const mask = new Uint8Array(image.width * image.height);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      mask[y * image.width + x] = colorDistance(image, x, y, border) > 80 ? 1 : 0;
    }
  }
  const components = connected(mask, image.width, image.height).sort((a, b) => b.area - a.area);
  const top = components[0];
  if (top === undefined) return null;
  const w = top.maxX - top.minX + 1;
  const h = top.maxY - top.minY + 1;
  const boxArea = w * h;
  const fill = boxArea === 0 ? 0 : top.area / boxArea;
  const share = top.area / (image.width * image.height);
  if (share < 0.15 || fill < CLEAN_PLATE_CARD_FILL_MIN || w < 40 || h < 30) return null;
  let dark = 0;
  let total = 0;
  for (let y = top.minY; y <= top.maxY; y += 1) {
    for (let x = top.minX; x <= top.maxX; x += 1) {
      total += 1;
      if (lumaAt(image, x, y) < 0.35) dark += 1;
    }
  }
  if (total === 0 || dark / total < 0.01) return null;
  return {
    kind: "card",
    score: fill,
    box: { x: top.minX, y: top.minY, w, h },
    frame: "",
  };
}

function grayPatch(image: RgbImage, x0: number, y0: number, w: number, h: number): Float64Array {
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      out[y * w + x] = lumaAt(image, x0 + x, y0 + y);
    }
  }
  return out;
}

function ncc(left: Float64Array, right: Float64Array): number {
  const n = Math.min(left.length, right.length);
  if (n === 0) return 0;
  let meanL = 0;
  let meanR = 0;
  for (let i = 0; i < n; i += 1) {
    meanL += left[i] ?? 0;
    meanR += right[i] ?? 0;
  }
  meanL /= n;
  meanR /= n;
  let num = 0;
  let denL = 0;
  let denR = 0;
  for (let i = 0; i < n; i += 1) {
    const a = (left[i] ?? 0) - meanL;
    const b = (right[i] ?? 0) - meanR;
    num += a * b;
    denL += a * a;
    denR += b * b;
  }
  const den = Math.sqrt(denL * denR);
  return den === 0 ? 0 : num / den;
}

function subjectMatch(plate: RgbImage, subject: RgbImage): { score: number; box: PlateBox } {
  if (subject.width > plate.width || subject.height > plate.height) {
    return { score: 0, box: { x: 0, y: 0, w: 0, h: 0 } };
  }
  const needle = grayPatch(subject, 0, 0, subject.width, subject.height);
  let best = -1;
  let box: PlateBox = { x: 0, y: 0, w: subject.width, h: subject.height };
  const step = subject.width > 32 ? 2 : 1;
  for (let y = 0; y <= plate.height - subject.height; y += step) {
    for (let x = 0; x <= plate.width - subject.width; x += step) {
      const score = ncc(needle, grayPatch(plate, x, y, subject.width, subject.height));
      if (score > best) {
        best = score;
        box = { x, y, w: subject.width, h: subject.height };
      }
    }
  }
  return { score: best, box };
}

function writeEvidence(image: RgbImage, findings: readonly PlateFinding[], evidenceDir: string, plate: string): string {
  mkdirSync(evidenceDir, { recursive: true });
  const drawn = drawBoxes(
    image,
    findings.map((item) => item.box),
  );
  const name = `${path.basename(plate, path.extname(plate))}-flagged.png`;
  const out = path.join(evidenceDir, name);
  writeFileSync(out, encodePng(drawn));
  return out;
}

export async function checkCleanPlate(req: CleanPlateRequest): Promise<CleanPlateResult> {
  const image = loadPng(req.plate);
  const findings: PlateFinding[] = [];
  let subjectNcc = 0;
  if (req.subjectCrop !== undefined && req.subjectCrop !== "") {
    const subject = loadPng(req.subjectCrop);
    const match = subjectMatch(image, subject);
    subjectNcc = match.score;
    if (match.score >= CLEAN_PLATE_SUBJECT_NCC_HARD) {
      findings.push({ kind: "subject", score: match.score, box: match.box, frame: req.plate });
    }
  }
  const card = cardFinding(image);
  if (card !== null) findings.push({ ...card, frame: req.plate });
  const text = textScore(image);
  if (text.score >= CLEAN_PLATE_TEXT_SCORE_WARN) {
    const box = text.boxes[0] ?? { x: 0, y: 0, w: image.width, h: image.height };
    const union = text.boxes.reduce(
      (acc, item) => ({
        x: Math.min(acc.x, item.x),
        y: Math.min(acc.y, item.y),
        w: Math.max(acc.x + acc.w, item.x + item.w) - Math.min(acc.x, item.x),
        h: Math.max(acc.y + acc.h, item.y + item.h) - Math.min(acc.y, item.y),
      }),
      box,
    );
    findings.push({ kind: "text", score: text.score, box: union, frame: req.plate });
  }
  const hardSubject = findings.some((item) => item.kind === "subject");
  const hardCard = findings.some((item) => item.kind === "card");
  const hardText = findings.some((item) => item.kind === "text" && item.score >= CLEAN_PLATE_TEXT_SCORE_HARD);
  const warn = findings.length > 0 && !hardSubject && !hardCard && !hardText;
  let status: CleanPlateResult["status"] = "pass";
  let reason = "";
  if (hardSubject) {
    status = "fail";
    reason = "The background plate contains a duplicate of the foreground subject.";
  } else if (hardCard) {
    status = "fail";
    reason = "The background plate contains a baked card or UI panel.";
  } else if (hardText) {
    status = "fail";
    reason = "The background plate contains baked text or letters.";
  } else if (warn) {
    status = "warn";
    reason = "Low-confidence marks on the background plate. Review the flagged frame.";
  }
  const evidence = findings.length === 0 ? "" : writeEvidence(image, findings, req.evidenceDir, req.plate);
  return {
    status,
    blocking: status === "fail",
    reason,
    detector: "glyph-edge",
    findings,
    evidence,
    textScore: text.score,
    subjectNcc,
  };
}
