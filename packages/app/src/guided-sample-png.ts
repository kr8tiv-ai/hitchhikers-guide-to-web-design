/**
 * Deterministic PNG stills for the Mostly Towels guided sample.
 * No network, no image library, and no credentials.
 */

import { deflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface SampleStill {
  width: number;
  height: number;
  paper: readonly [number, number, number];
  ink: readonly [number, number, number];
  accent: readonly [number, number, number];
  band: number;
}

export function encodeSamplePng(still: SampleStill): Buffer {
  const { width, height } = still;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const i = row + 1 + x * 4;
      const color = pixel(still, x, y);
      raw[i] = color[0];
      raw[i + 1] = color[1];
      raw[i + 2] = color[2];
      raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

export function towelStill(
  kind: "hero" | "shop" | "visit" | "reference" | "hero-tweak" | "shop-tweak" | "visit-tweak" | "hero-built" | "shop-built" | "visit-built",
  variant = 0,
): Buffer {
  const palettes: Record<string, SampleStill> = {
    hero: { width: 640, height: 360, paper: [244, 236, 220], ink: [42, 32, 24], accent: [168, 122, 78], band: 48 + variant * 6 },
    shop: { width: 640, height: 360, paper: [236, 226, 208], ink: [36, 28, 22], accent: [122, 86, 54], band: 64 + variant * 4 },
    visit: { width: 640, height: 360, paper: [248, 242, 230], ink: [32, 26, 20], accent: [92, 74, 52], band: 40 + variant * 5 },
    reference: { width: 320, height: 200, paper: [242, 232, 214], ink: [40, 30, 22], accent: [176, 128, 82], band: 52 },
    "hero-tweak": { width: 640, height: 360, paper: [248, 230, 204], ink: [42, 32, 24], accent: [188, 132, 72], band: 56 },
    "shop-tweak": { width: 640, height: 360, paper: [240, 220, 192], ink: [36, 28, 22], accent: [150, 98, 58], band: 72 },
    "visit-tweak": { width: 640, height: 360, paper: [250, 236, 214], ink: [32, 26, 20], accent: [120, 88, 58], band: 46 },
    "hero-built": { width: 640, height: 360, paper: [244, 236, 220], ink: [42, 32, 24], accent: [168, 122, 78], band: 28 },
    "shop-built": { width: 640, height: 360, paper: [236, 226, 208], ink: [36, 28, 22], accent: [122, 86, 54], band: 32 },
    "visit-built": { width: 640, height: 360, paper: [248, 242, 230], ink: [32, 26, 20], accent: [92, 74, 52], band: 24 },
  };
  const still = palettes[kind];
  if (still === undefined) throw new Error("Unknown sample still.");
  return encodeSamplePng(still);
}

function pixel(still: SampleStill, x: number, y: number): readonly [number, number, number] {
  const left = Math.round(still.width * 0.16);
  const right = Math.round(still.width * 0.84);
  const top = Math.round(still.height * 0.22);
  const bottom = Math.round(still.height * 0.78);
  if (x < left || x > right || y < top || y > bottom) {
    if (y > bottom && y < bottom + 10 && x > left + 8 && x < right + 8) return shade(still.ink, 0.35);
    return still.paper;
  }
  if (x === left || x === right || y === top || y === bottom) return still.ink;
  const fold = Math.floor(((y - top) / Math.max(1, bottom - top)) * 6);
  const crease = Math.abs(x - Math.round(still.width / 2)) < 2;
  if (crease) return shade(still.accent, 0.72);
  if (y > bottom - 14) return still.accent;
  if (fold % 2 === 0) return mix(still.paper, still.accent, 0.28);
  return mix(still.paper, still.ink, 0.08);
}

function mix(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  amount: number,
): readonly [number, number, number] {
  return [
    Math.round(a[0] + (b[0] - a[0]) * amount),
    Math.round(a[1] + (b[1] - a[1]) * amount),
    Math.round(a[2] + (b[2] - a[2]) * amount),
  ];
}

function shade(color: readonly [number, number, number], amount: number): readonly [number, number, number] {
  return [Math.round(color[0] * amount), Math.round(color[1] * amount), Math.round(color[2] * amount)];
}

function chunk(type: string, data: Buffer): Buffer {
  const name = Buffer.from(type, "ascii");
  const body = Buffer.concat([name, data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
