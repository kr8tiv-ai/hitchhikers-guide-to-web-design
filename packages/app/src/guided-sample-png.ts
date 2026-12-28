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
    hero: { width: 320, height: 180, paper: [244, 236, 220], ink: [42, 32, 24], accent: [168, 122, 78], band: 48 + variant * 6 },
    shop: { width: 320, height: 180, paper: [236, 226, 208], ink: [36, 28, 22], accent: [122, 86, 54], band: 64 + variant * 4 },
    visit: { width: 320, height: 180, paper: [248, 242, 230], ink: [32, 26, 20], accent: [92, 74, 52], band: 40 + variant * 5 },
    reference: { width: 240, height: 160, paper: [242, 232, 214], ink: [40, 30, 22], accent: [176, 128, 82], band: 52 },
    "hero-tweak": { width: 320, height: 180, paper: [248, 230, 204], ink: [42, 32, 24], accent: [188, 132, 72], band: 56 },
    "shop-tweak": { width: 320, height: 180, paper: [240, 220, 192], ink: [36, 28, 22], accent: [150, 98, 58], band: 72 },
    "visit-tweak": { width: 320, height: 180, paper: [250, 236, 214], ink: [32, 26, 20], accent: [120, 88, 58], band: 46 },
    "hero-built": { width: 320, height: 180, paper: [244, 236, 220], ink: [42, 32, 24], accent: [168, 122, 78], band: 28 },
    "shop-built": { width: 320, height: 180, paper: [236, 226, 208], ink: [36, 28, 22], accent: [122, 86, 54], band: 32 },
    "visit-built": { width: 320, height: 180, paper: [248, 242, 230], ink: [32, 26, 20], accent: [92, 74, 52], band: 24 },
  };
  const still = palettes[kind];
  if (still === undefined) throw new Error("Unknown sample still.");
  return encodeSamplePng(still);
}

function pixel(still: SampleStill, x: number, y: number): readonly [number, number, number] {
  if (y < still.band) return still.accent;
  if (y > still.height - 18) return still.ink;
  if (x < 16 || x > still.width - 17) return still.ink;
  return still.paper;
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
